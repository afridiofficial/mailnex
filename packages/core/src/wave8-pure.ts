// Wave 8 ops, pure half: alert rules, cooldown/dedupe, log redaction,
// retention, cookie/security posture, certificate + backup + update
// verdicts, weekly ops report wording. No I/O here so every line is unit
// tested without a database. Honesty rules from earlier waves hold:
// unknown is said as unknown (never 0, never green), demo is named, and
// a rule that cannot be measured does not fire and does not pass either.
import { redactSecrets } from "./secrets.ts";

export interface OpsConfig {
  workerStaleMinutes: number;      // heartbeat older than this = stale
  diskWarnPercent: number;         // used %
  diskCriticalPercent: number;
  memoryWarnPercent: number;
  queueWaitingWarn: number;        // any one queue
  deadLettersWarn: number;         // unresolved dead letters in 24h
  outboxStuckMinutes: number;
  errorsPerHourWarn: number;
  backupStaleHours: number;
  certWarnDays: number;
  certCriticalDays: number;
  alertCooldownHours: number;      // same fingerprint re-notifies at most this often
  metricsRetentionDays: number;
  resolvedRetentionDays: number;   // resolved errors/alerts, read notifications
  auditRetentionDays: number;      // CONFIG ONLY: events/actions are append-only in Postgres
  snapshotIntervalMinutes: number;
}
export const DEFAULT_OPS_CONFIG: OpsConfig = {
  workerStaleMinutes: 5, diskWarnPercent: 80, diskCriticalPercent: 92,
  memoryWarnPercent: 90, queueWaitingWarn: 200, deadLettersWarn: 1,
  outboxStuckMinutes: 10, errorsPerHourWarn: 10, backupStaleHours: 36,
  certWarnDays: 21, certCriticalDays: 7, alertCooldownHours: 6,
  metricsRetentionDays: 90, resolvedRetentionDays: 180, auditRetentionDays: 730,
  snapshotIntervalMinutes: 15,
};
/** Clamp operator-supplied thresholds into sane ranges; unknown keys drop.
 *  Thresholds are ops tuning, not safety floors — no send gate reads them. */
export function opsConfig(raw: any = {}): OpsConfig {
  const ranges: Record<keyof OpsConfig, [number, number]> = {
    workerStaleMinutes: [1, 120], diskWarnPercent: [50, 99], diskCriticalPercent: [60, 100],
    memoryWarnPercent: [50, 100], queueWaitingWarn: [1, 100000], deadLettersWarn: [1, 10000],
    outboxStuckMinutes: [1, 1440], errorsPerHourWarn: [1, 100000], backupStaleHours: [1, 24 * 60],
    certWarnDays: [1, 365], certCriticalDays: [0, 365], alertCooldownHours: [0.25, 24 * 14],
    metricsRetentionDays: [7, 730], resolvedRetentionDays: [30, 1825],
    auditRetentionDays: [90, 3650], snapshotIntervalMinutes: [5, 1440],
  };
  const out = { ...DEFAULT_OPS_CONFIG };
  for (const k of Object.keys(ranges) as (keyof OpsConfig)[]) {
    const v = Number(raw?.[k]);
    if (Number.isFinite(v)) out[k] = Math.min(ranges[k][1], Math.max(ranges[k][0], v));
  }
  if (out.diskCriticalPercent < out.diskWarnPercent) out.diskCriticalPercent = out.diskWarnPercent;
  if (out.certCriticalDays > out.certWarnDays) out.certCriticalDays = out.certWarnDays;
  return out;
}

export type Severity = "info" | "warning" | "critical";
export interface OpsSignals {
  now?: Date; demo?: boolean;
  dbOk: boolean; redisOk: boolean;
  workerHeartbeatAt?: string | Date | null;   // null = missing/expired key
  queues?: { name: string; waiting: number | null; active?: number | null; failed?: number | null }[];
  deadLetters24h?: number | null; deadLettersTotal?: number | null;
  outboxPending?: number | null; outboxOldestAt?: string | Date | null;
  diskUsedPercent?: number | null; memoryUsedPercent?: number | null;
  errors1h?: number | null; errors24h?: number | null;
  bounce?: { sent24h: number; bounces24h: number; spike: boolean; measured: boolean } | null;
  disconnectedMailboxes?: { email: string; status: string }[] | null;
  backup?: { state: string; latestAt?: string | null; ageHours?: number | null } | null;
  certificate?: { state: string; daysLeft?: number | null; host?: string | null } | null;
  securityWarnings?: { id: string; severity: Severity; message: string }[];
}
export interface FiringAlert {
  ruleId: string; fingerprint: string; severity: Severity; title: string;
  message: string; runbook: string; data: Record<string, unknown>;
}
export const ALERT_RULES = [
  { id: "db_down", label: "Database unreachable", severity: "critical" },
  { id: "redis_down", label: "Redis unreachable", severity: "critical" },
  { id: "worker_stale", label: "Worker heartbeat stale or missing", severity: "critical" },
  { id: "dead_letters", label: "Jobs dead-lettered in 24h", severity: "warning" },
  { id: "queue_backlog", label: "Queue backlog over the line", severity: "warning" },
  { id: "outbox_stuck", label: "Outbox row undispatched too long", severity: "warning" },
  { id: "disk_low", label: "Disk filling up", severity: "warning" },
  { id: "memory_high", label: "Memory pressure", severity: "warning" },
  { id: "error_rate", label: "Error rate spike", severity: "warning" },
  { id: "bounce_spike", label: "Bounce spike (real sends only)", severity: "critical" },
  { id: "mailbox_disconnected", label: "Mailbox disconnected", severity: "warning" },
  { id: "backup_stale", label: "Backup missing or stale", severity: "warning" },
  { id: "cert_expiry", label: "TLS certificate expiring", severity: "warning" },
  { id: "security_posture", label: "Production security warning", severity: "warning" },
] as const;

/** Evaluate every rule against one signal set. Unmeasured signals (null)
 *  neither fire nor clear — they are listed in `unmeasured` so the UI can
 *  say "not measured" instead of painting green. Demo specifics: Mailpit
 *  bounce data is not measured, demo probe mailboxes that were never
 *  connected do not page anyone, and a demo box with no backup schedule
 *  gets info, not a 3 a.m. warning. */
export function evaluateAlertRules(s: OpsSignals, cfg: OpsConfig = DEFAULT_OPS_CONFIG) {
  const now = s.now ?? new Date(); const firing: FiringAlert[] = []; const unmeasured: string[] = [];
  const add = (ruleId: string, severity: Severity, title: string, message: string,
    runbook: string, data: Record<string, unknown> = {}, fingerprint = ruleId) =>
    firing.push({ ruleId, fingerprint, severity, title, message, runbook, data });
  const ageMin = (d: string | Date) => (+now - +new Date(d)) / 60e3;

  if (!s.dbOk) add("db_down", "critical", "Database unreachable",
    "Postgres did not answer. Nothing sends, nothing is lost from the queue's point of view, but MailNex cannot record anything — including this alert.",
    "Check the database process/container first, then disk space. Do not delete data files to make room.");
  if (!s.redisOk) add("redis_down", "critical", "Redis unreachable",
    "Redis did not answer, so queues and the worker heartbeat cannot be read. Sends wait in the database outbox; they are not lost.",
    "Restart Redis, then watch the outbox drain. Caps are re-checked at send time, so a backlog cannot burst past them.");
  if (s.redisOk) {
    if (!s.workerHeartbeatAt) add("worker_stale", "critical", "Worker heartbeat missing",
      "No worker heartbeat in Redis. Sending, reply sync, reminders and the sweeper are paused until it is back.",
      "Start/restart the worker (see Ops → actions for the exact command for this install), then check its log tail.");
    else if (ageMin(s.workerHeartbeatAt) > cfg.workerStaleMinutes)
      add("worker_stale", "critical", "Worker heartbeat stale",
        `Last heartbeat ${Math.round(ageMin(s.workerHeartbeatAt))} min ago (line: ${cfg.workerStaleMinutes} min).`,
        "Restart the worker; if it dies again, read the newest error before anything else.",
        { heartbeatAt: new Date(s.workerHeartbeatAt).toISOString(), ageMinutes: Math.round(ageMin(s.workerHeartbeatAt)) });
  } else unmeasured.push("worker_stale (Redis down)");

  if (s.deadLetters24h == null) unmeasured.push("dead_letters");
  else if (s.deadLetters24h >= cfg.deadLettersWarn)
    add("dead_letters", s.deadLetters24h >= 5 ? "critical" : "warning", "Dead-lettered jobs",
      `${s.deadLetters24h} job(s) dead-lettered in 24h (${s.deadLettersTotal ?? "?"} total). Something failed every retry.`,
      "Read the newest dead letter in Ops → Logs. Fix the cause; never bulk-requeue sends blind — that is how double-sends happen.",
      { deadLetters24h: s.deadLetters24h, deadLettersTotal: s.deadLettersTotal ?? null });
  for (const q of s.queues ?? []) {
    if (q.waiting == null) { unmeasured.push(`queue ${q.name}`); continue; }
    if (q.waiting > cfg.queueWaitingWarn)
      add("queue_backlog", "warning", `Queue ${q.name} is backed up`,
        `${q.waiting} waiting (line: ${cfg.queueWaitingWarn}). Caps still decide what actually sends.`,
        "Check the worker is alive and not stuck on one job. A backlog after downtime is normal; a growing one is not.",
        { queue: q.name, waiting: q.waiting }, `queue_backlog:${q.name}`);
  }
  if (s.outboxPending == null) unmeasured.push("outbox_stuck");
  else if (s.outboxPending > 0 && s.outboxOldestAt && ageMin(s.outboxOldestAt) > cfg.outboxStuckMinutes)
    add("outbox_stuck", "warning", "Outbox not draining",
      `${s.outboxPending} row(s) undispatched, oldest ${Math.round(ageMin(s.outboxOldestAt))} min (relay runs every 5s when the worker is up).`,
      "Almost always the worker or Redis. Fix those; the relay is idempotent by dedupe key.",
      { pending: s.outboxPending, oldestAt: new Date(s.outboxOldestAt).toISOString() });

  if (s.diskUsedPercent == null) unmeasured.push("disk_low");
  else if (s.diskUsedPercent >= cfg.diskWarnPercent)
    add("disk_low", s.diskUsedPercent >= cfg.diskCriticalPercent ? "critical" : "warning", "Disk filling up",
      `Disk is ${s.diskUsedPercent}% used (warn ${cfg.diskWarnPercent}%, critical ${cfg.diskCriticalPercent}%). Postgres stops writing at 100%, and it does not do so politely.`,
      "Old backups and logs first, then grow the disk. Never hand-delete database files.",
      { usedPercent: s.diskUsedPercent });
  if (s.memoryUsedPercent == null) unmeasured.push("memory_high");
  else if (s.memoryUsedPercent >= cfg.memoryWarnPercent)
    add("memory_high", "warning", "Memory pressure",
      `Memory is ${s.memoryUsedPercent}% used. On a small box the audit fetcher and Postgres compete first.`,
      "Check what grew (Ops → metrics graph). Restarting the worker frees its heap; more RAM is the real fix.",
      { usedPercent: s.memoryUsedPercent });
  if (s.errors1h == null) unmeasured.push("error_rate");
  else if (s.errors1h >= cfg.errorsPerHourWarn)
    add("error_rate", "warning", "Error rate spike",
      `${s.errors1h} recorded error(s) in the last hour (${s.errors24h ?? "?"} in 24h, line ${cfg.errorsPerHourWarn}/h).`,
      "Ops → Logs, newest first. One repeating error is one bug, not ten problems.",
      { errors1h: s.errors1h, errors24h: s.errors24h ?? null });

  if (!s.bounce || !s.bounce.measured) unmeasured.push("bounce_spike (demo Mailpit never bounces)");
  else if (s.bounce.spike)
    add("bounce_spike", "critical", "Bounce spike",
      `${s.bounce.bounces24h} bounces on ${s.bounce.sent24h} cold sends in 24h. The floors may already have paused things.`,
      "List quality first, then DNS. Re-verify before resuming; do not raise caps to compensate.",
      { ...s.bounce });

  if (s.disconnectedMailboxes == null) unmeasured.push("mailbox_disconnected");
  else for (const m of s.disconnectedMailboxes)
    add("mailbox_disconnected", s.demo ? "info" : "warning", `Mailbox disconnected: ${m.email}`,
      s.demo ? "Demo probe mailbox that was never really connected. Listed so the shape is visible; it pages nobody."
        : "The provider rejected or lost the login. Its sequences wait (threads stay intact); nothing sends from it.",
      "New app password at the provider, then Mailboxes → reconnect → test. A good health score cannot reconnect it.",
      { email: m.email, status: m.status }, `mailbox_disconnected:${m.email.toLowerCase()}`);

  if (!s.backup || s.backup.state === "unknown") unmeasured.push("backup_stale (no backup location configured/readable)");
  else if (s.backup.state === "none")
    add("backup_stale", s.demo ? "info" : "critical", "No backup exists",
      "The backup directory is readable and empty. One disk failure is the whole business history.",
      "Run a backup now (Ops → actions records the request; the host script does the dump), then schedule it daily and test a restore.");
  else if (s.backup.ageHours != null && s.backup.ageHours > cfg.backupStaleHours)
    add("backup_stale", s.demo ? "info" : "warning", "Backup is stale",
      `Newest backup is ${Math.round(s.backup.ageHours)}h old (line: ${cfg.backupStaleHours}h).`,
      "Check the host cron/systemd timer actually ran, and that the target has space. A schedule on paper is not a backup.",
      { latestAt: s.backup.latestAt ?? null, ageHours: Math.round(s.backup.ageHours) });

  if (!s.certificate || !["ok", "expiring", "expired", "unreachable"].includes(s.certificate.state))
    unmeasured.push(`cert_expiry (${s.certificate?.state ?? "not configured"})`);
  else if (s.certificate.state === "expired" || (s.certificate.daysLeft != null && s.certificate.daysLeft <= cfg.certWarnDays))
    add("cert_expiry", (s.certificate.daysLeft ?? 0) <= cfg.certCriticalDays ? "critical" : "warning",
      "TLS certificate expiring",
      `${s.certificate.host ?? "Public host"} certificate has ${s.certificate.daysLeft ?? "?"} day(s) left. Booking, audit and unsubscribe pages break in browsers when it lapses.`,
      "Caddy/Let's Encrypt normally renews alone — if it has not, check DNS still points here and ports 80/443 are open.",
      { host: s.certificate.host ?? null, daysLeft: s.certificate.daysLeft ?? null });
  else if (s.certificate.state === "unreachable")
    add("cert_expiry", "warning", "TLS check could not reach the public host",
      `The certificate check for ${s.certificate.host ?? "the public host"} could not connect. That may be DNS, firewall, or the proxy being down.`,
      "Open the public URL from outside the box. Fix reachability before trusting any expiry number.",
      { host: s.certificate.host ?? null });

  for (const w of s.securityWarnings ?? [])
    add("security_posture", w.severity, "Production security warning", w.message,
      "Ops → Security lists each item and the fix. None of these need a code change — they are environment choices.",
      { id: w.id }, `security_posture:${w.id}`);

  const rank: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };
  firing.sort((a, b) => rank[a.severity] - rank[b.severity] || a.ruleId.localeCompare(b.ruleId));
  return { firing, unmeasured: [...new Set(unmeasured)],
    state: firing.some((f) => f.severity === "critical") ? "critical"
      : firing.some((f) => f.severity === "warning") ? "warning" : "ok" as const };
}

/** Dedupe + cooldown, decided purely: one active row per fingerprint,
 *  re-notify only when new, escalated, or the cooldown has passed.
 *  Acknowledged alerts stay quiet until they resolve or escalate. */
export function alertNotificationDecision(input: {
  existing?: { severity: string; lastNotifiedAt?: string | Date | null; acknowledgedAt?: string | Date | null } | null;
  severity: Severity; now?: Date; cooldownHours?: number;
}) {
  const now = input.now ?? new Date();
  const rank: Record<string, number> = { info: 0, warning: 1, critical: 2 };
  if (!input.existing) return { notify: true, reason: "new" as const };
  if ((rank[input.severity] ?? 0) > (rank[input.existing.severity] ?? 0))
    return { notify: true, reason: "escalated" as const };
  if (input.existing.acknowledgedAt) return { notify: false, reason: "acknowledged" as const };
  if (!input.existing.lastNotifiedAt) return { notify: true, reason: "never_notified" as const };
  const due = +now - +new Date(input.existing.lastNotifiedAt) >= (input.cooldownHours ?? 6) * 3600e3;
  return { notify: due, reason: due ? "cooldown_passed" as const : "cooldown" as const };
}

// --- Log redaction -----------------------------------------------------------
// Ops logs come from database rows (errors/actions/events), never raw
// filesystem tails: a file tail endpoint is a path-traversal hobby and the
// rows already carry what matters. Redaction runs AGAIN on the way out,
// because an error message can quote a connection string verbatim.
const LOG_PATTERNS: [RegExp, string][] = [
  [/\b(postgres(?:ql)?|redis|mysql|mongodb|amqp):\/\/[^\s"']+/gi, "$1://[redacted]"],
  [/\/(proposal|audit|unsubscribe|manage|invoice|a|u|i)\/[A-Za-z0-9._-]{8,}/g, "/$1/[token]"],
  [/\/t\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+/g, "/t/[token]"],
  [/([?&](?:token|key|secret|password|api[_-]?key|code|signature|sig)=)[^&\s"']+/gi, "$1[redacted]"],
  [/\bces_session=[^;\s"']+/g, "ces_session=[redacted]"],
  [/\bmnx_[A-Za-z0-9_-]{8,}\b/g, "[redacted-api-key]"],
  [/https:\/\/(?:discord\.com|discordapp\.com)\/api\/webhooks\/\S+/gi, "https://discord.com/api/webhooks/[redacted]"],
  [/https:\/\/api\.telegram\.org\/bot[^/\s"']+/gi, "https://api.telegram.org/bot[redacted]"],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/g, "[redacted-jwt]"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, "[redacted-private-key]"],
];
export function redactLogText(text: unknown): string {
  let out = String(text ?? "");
  for (const [re, sub] of LOG_PATTERNS) out = out.replace(re, sub);
  return redactSecrets(out).text;
}
export function redactLogDeep<T>(value: T): T {
  if (typeof value === "string") return redactLogText(value) as T;
  if (Array.isArray(value)) return value.map(redactLogDeep) as T;
  if (value && typeof value === "object" && !(value instanceof Date))
    return Object.fromEntries(Object.entries(value as any).map(([k, v]) =>
      [k, /key|secret|password|token|hash|credential|authorization|cookie/i.test(k) && typeof v === "string" && v
        ? "[redacted]" : redactLogDeep(v)])) as T;
  return value;
}

// --- Versions / updates -------------------------------------------------------
export function compareVersions(a: string, b: string): number | null {
  const parse = (v: string) => {
    const m = String(v ?? "").trim().replace(/^v/i, "").match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/);
    return m ? { n: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ?? null } : null;
  };
  const x = parse(a), y = parse(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x.n[i] !== y.n[i]) return x.n[i] < y.n[i] ? -1 : 1;
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1; if (!y.pre) return -1;      // 0.8.0 > 0.8.0-dev
  return x.pre < y.pre ? -1 : 1;
}
/** Update status WITHOUT phoning home: the "latest" version is whatever
 *  the owner/the deploy script wrote locally (env or a file). No external
 *  fetch exists in this path, by design — a private box stays private. */
export function updateVerdict(current: string | null, latest: string | null, source: string | null) {
  if (!current) return { state: "unknown" as const, current, latest, source,
    note: "This build does not know its own version (no MAILNEX_VERSION and no package.json found). Said plainly instead of guessed." };
  if (!latest) return { state: "not_configured" as const, current, latest: null, source: null,
    note: "No latest-version marker configured, and MailNex never checks the internet for one. The deploy script can write MAILNEX_LATEST_VERSION (or a version file) when a newer release is staged." };
  const c = compareVersions(current, latest);
  if (c == null) return { state: "unknown" as const, current, latest, source,
    note: `Could not compare "${current}" with "${latest}" as versions.` };
  return c < 0
    ? { state: "update_available" as const, current, latest, source,
        note: `MailNex ${latest} is staged; this box runs ${current}. Backup first, migrate, then restart — in that order, never during a send window you care about.` }
    : { state: "current" as const, current, latest, source,
        note: c === 0 ? "Running the staged version." : "Running something newer than the staged marker (a dev build, most likely)." };
}

// --- Certificate / backup verdicts ---------------------------------------------
export function certificateVerdict(input: { host?: string | null; validTo?: string | Date | null;
  now?: Date; warnDays?: number; demo?: boolean; error?: string | null }) {
  const now = input.now ?? new Date();
  if (input.demo) return { state: "unavailable_demo" as const, host: input.host ?? null, daysLeft: null,
    validTo: null, note: "Demo runs on loopback HTTP; there is no certificate to check and no network call is made. In pilot/live this reads the real TLS certificate of the public host." };
  if (!input.host) return { state: "not_configured" as const, host: null, daysLeft: null, validTo: null,
    note: "Set PUBLIC_URL (https://…) or TLS_CHECK_HOST so MailNex knows which certificate is yours." };
  if (input.error || !input.validTo) return { state: "unreachable" as const, host: input.host, daysLeft: null,
    validTo: null, note: `Could not read a certificate from ${input.host}:443${input.error ? ` (${input.error})` : ""}. Unreachable is reported, never dressed up as fine.` };
  const daysLeft = Math.floor((+new Date(input.validTo) - +now) / 86400e3);
  return { state: daysLeft < 0 ? "expired" as const : daysLeft <= (input.warnDays ?? 21) ? "expiring" as const : "ok" as const,
    host: input.host, daysLeft, validTo: new Date(input.validTo).toISOString(),
    note: daysLeft < 0 ? "Expired. Browsers are already warning prospects off the booking page."
      : daysLeft <= (input.warnDays ?? 21) ? "Inside the warning window. Auto-renewal should have happened by now — check the proxy."
      : "Certificate read live over TLS at request time (cached briefly)." };
}
/** Hostname line for the TLS check: a real public hostname only. This is
 *  config, not user input, but a typo'd env must not turn MailNex into a
 *  port scanner for the LAN. */
export function tlsHostVerdict(host: string | null | undefined) {
  const h = String(host ?? "").trim().toLowerCase().replace(/\.$/, "");
  if (!h) return { ok: false, host: null, reason: "not configured" };
  if (!/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(h))
    return { ok: false, host: null, reason: "not a public hostname" };
  if (/(^|\.)(local|localhost|internal|lan|home|test|example)$/.test(h) || h.endsWith(".local"))
    return { ok: false, host: null, reason: "local/test name, not checked" };
  return { ok: true, host: h, reason: null as string | null };
}
export function backupVerdict(input: { readable: boolean; files?: { file: string; bytes: number; at: string }[];
  now?: Date; staleHours?: number; demo?: boolean }) {
  const now = input.now ?? new Date(); const files = [...(input.files ?? [])]
    .sort((a, b) => +new Date(b.at) - +new Date(a.at));
  if (!input.readable) return { state: "unknown" as const, latest: null, ageHours: null, count: 0, files: [],
    note: "Backup directory is not readable from the API process, so backup state is UNKNOWN — not \"no backup\" and certainly not \"fine\". Point BACKUP_DIR at the real location (read-only mount is enough)." };
  if (!files.length) return { state: "none" as const, latest: null, ageHours: null, count: 0, files: [],
    note: input.demo ? "No demo backup yet. Harmless here, a habit worth starting before pilot."
      : "No backup exists in the configured directory." };
  const ageHours = Math.round(((+now - +new Date(files[0].at)) / 3600e3) * 10) / 10;
  const empty = files[0].bytes < 1024; // 0 or stub-sized: seen live, a 331 B "backup" read as fresh
  return { state: empty ? "suspicious" as const : ageHours > (input.staleHours ?? 36) ? "stale" as const : "ok" as const,
    latest: files[0], ageHours, count: files.length, files: files.slice(0, 10),
    note: empty ? `The newest backup is ${files[0].bytes} bytes — under 1 KB is an error message wearing a filename, not a database. Run a real one and test the restore.`
      : ageHours > (input.staleHours ?? 36) ? "Newest backup is older than the line. Check the host timer actually ran."
      : "File metadata only (name/size/time). Whether it RESTORES is proven by the restore drill, not by this listing." };
}

// --- Security posture -----------------------------------------------------------
/** Secure-cookie decision, one place: explicit COOKIE_SECURE wins, then a
 *  https PUBLIC_URL, then production, then a trusted https proxy hop.
 *  Loopback demo stays non-Secure so http://127.0.0.1 login keeps working. */
export function cookieSecure(env: Record<string, string | undefined> = {}, forwardedProto?: string) {
  if (env.COOKIE_SECURE === "true") return true;
  if (env.COOKIE_SECURE === "false") return false;
  if (/^https:\/\//i.test(env.PUBLIC_URL ?? env.PUBLIC_BASE_URL ?? "")) return true;
  if (env.NODE_ENV === "production" && !/^http:\/\/(127\.0\.0\.1|localhost)/i.test(env.PUBLIC_URL ?? "")) return true;
  return forwardedProto === "https";
}
export function securityPosture(input: {
  demo: boolean; sendingMode: string; publicUrl?: string | null; nodeEnv?: string | null;
  authRequired: boolean; twoFactorEnabled: boolean; cookieSecureNow: boolean;
  appSecretSet: boolean; externalSendingEnabled: boolean; apiHost?: string | null;
  trustProxy?: boolean; webOriginSet?: boolean;
  /** deploy-config.ts parseTrustProxy() — who may set forwarded headers. */
  trustProxyDescription?: string | null; trustProxyWarning?: string | null;
  /** resolveMailPublicBase(): the refusal real mail would hit, or null. */
  mailPublicUrlProblem?: string | null; mailPublicBase?: string | null;
  mailWebBase?: string | null;
}) {
  const isPublic = !!input.publicUrl && !/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])/i.test(input.publicUrl);
  const https = /^https:\/\//i.test(input.publicUrl ?? "");
  const warnings: { id: string; severity: Severity; message: string; fix: string }[] = [];
  const w = (id: string, severity: Severity, message: string, fix: string) => warnings.push({ id, severity, message, fix });
  if (isPublic && !input.authRequired)
    w("auth_off_public", "critical", "A public URL is configured but AUTH_REQUIRED is not true. That is an open dashboard.",
      "Set AUTH_REQUIRED=true, set a real password, restart — before the URL resolves anywhere.");
  if (isPublic && https && !input.twoFactorEnabled)
    w("2fa_off_public", "warning", "Public HTTPS dashboard with 2FA off. One password is the whole wall between the internet and your prospect data.",
      "Ops/Security → enrol TOTP, keep recovery codes offline. Required-in-spirit before live; MailNex warns rather than locking you out of your own box.");
  if (isPublic && !https)
    w("public_http", "critical", "PUBLIC_URL is plain HTTP. Sessions and prospect data would cross the network readable.",
      "Put Caddy (or any TLS proxy) in front and use https:// everywhere.");
  if (isPublic && !input.cookieSecureNow)
    w("cookie_not_secure", "warning", "Session cookie would not be marked Secure in this configuration.",
      "Use an https PUBLIC_URL or COOKIE_SECURE=true.");
  if (!input.appSecretSet)
    w("no_app_secret", input.demo ? "info" : "warning", "APP_SECRET is not set (32+ chars), so stored keys and signed tracking tokens cannot work.",
      "Generate one locally (openssl rand -hex 32) into the private .env. Never chat, never git.");
  if (!input.demo && input.apiHost === "0.0.0.0" && !isPublic)
    w("api_all_interfaces", "warning", "API binds 0.0.0.0 with no public URL/proxy named. Make sure a firewall, not hope, decides who reaches it.",
      "Bind loopback behind the proxy, or firewall the port.");
  if (isPublic && !input.webOriginSet)
    w("web_origin_unset", "info", "WEB_ORIGIN is not set, so CORS only allows loopback origins. Safe, but the deployed web app may be refused.",
      "Set WEB_ORIGIN to the exact dashboard origin(s), comma separated.");
  if (input.trustProxyWarning)
    w("trust_proxy_all", isPublic ? "critical" : "warning", input.trustProxyWarning,
      "Unset TRUST_PROXY for the default (loopback + private network), or name the CIDRs of your own proxy.");
  if (!input.demo && input.mailPublicUrlProblem)
    w("no_public_unsubscribe_url", "critical",
      "Real email is currently refused at the send gate: " + input.mailPublicUrlProblem,
      "Set WEB_BASE_URL (and ideally TRACKING_BASE_URL) to public HTTPS in the private .env, restart the worker, click both links in a test send.");
  return { public: isPublic, https, warnings,
    trustProxy: input.trustProxyDescription ?? null,
    mailPublicUrl: { base: input.mailPublicBase ?? null, webBase: input.mailWebBase ?? null,
      problem: input.mailPublicUrlProblem ?? null,
      note: input.demo ? "Demo: loopback is the correct address inside Mailpit. Pilot/live refuse to send without a public HTTPS web address — no dead opt-out ever ships."
        : "Header/pixel/clicks use base (tracking host when usable); the page a person clicks uses webBase. Both validated at send time, not just shown here." },
    controls: [
      { id: "auth", label: "Login required", state: input.authRequired ? "on" : input.demo ? "demo_loopback" : "off" },
      { id: "2fa", label: "Two-factor (TOTP)", state: input.twoFactorEnabled ? "on" : "off" },
      { id: "cookie", label: "Secure/HttpOnly/SameSite=Lax session cookie", state: input.cookieSecureNow ? "secure" : "loopback_http" },
      { id: "headers", label: "Security headers (nosniff, DENY framing, CSP none, no-referrer, no-store)", state: "on" },
      { id: "csrf", label: "CSRF origin + fetch-site check on mutations", state: "on" },
      { id: "cors", label: "CORS allowlist (never reflect-any with credentials)", state: "on" },
      { id: "rate_limits", label: "Rate limits: 1200/min/IP global, 60/min on auth+public+booking, login lockout 5→15min", state: "on" },
      { id: "secrets", label: "Secrets encrypted/hashed, write-only, redacted in logs and exports", state: input.appSecretSet ? "on" : "app_secret_missing" },
      { id: "external_sending", label: "External sending", state: input.externalSendingEnabled ? "enabled_by_env_and_profile" : "off" },
      { id: "audit", label: "Append-only audit (Postgres triggers refuse UPDATE/DELETE)", state: "on" },
      { id: "trust_proxy", label: `Forwarded headers believed from: ${input.trustProxyDescription ?? "loopback + private network only (default)"}`, state: input.trustProxyWarning ? "trusts_everyone" : "scoped" },
      { id: "unsubscribe_url", label: "Working public unsubscribe required before any real send", state: input.demo ? "demo_loopback" : input.mailPublicUrlProblem ? "blocking_sends" : "on" },
    ],
    note: input.demo && !isPublic
      ? "Demo on loopback: the warnings that matter appear when a public URL exists. Controls listed are the real code paths, checked in smoke tests."
      : "Posture read from this process's real configuration at request time. Values of secrets are never part of it." };
}

// --- Retention ------------------------------------------------------------------
/** What prune may touch. Events + automation_actions are append-only at
 *  the Postgres trigger level: retention for them is a documented config
 *  and an export-then-archive decision for the owner, never a DELETE this
 *  code pretends it can run. */
export function retentionPlan(cfg: OpsConfig, now = new Date()) {
  const cut = (days: number) => new Date(+now - days * 86400e3).toISOString();
  return {
    metricsSnapshotsBefore: cut(cfg.metricsRetentionDays),
    resolvedErrorsBefore: cut(cfg.resolvedRetentionDays),
    resolvedAlertsBefore: cut(cfg.resolvedRetentionDays),
    readNotificationsBefore: cut(cfg.resolvedRetentionDays),
    expiredSessionsBefore: now.toISOString(),
    audit: { retentionDays: cfg.auditRetentionDays, prunable: false,
      note: "events + automation_actions are append-only (database triggers refuse DELETE). Past the retention line the honest move is export + archive the whole database era, decided by the owner — MailNex will not saw through its own audit trail." },
    neverPruned: ["suppressions", "messages", "leads", "bookings", "invoices", "events", "automation_actions", "unresolved errors/alerts", "unread notifications"],
  };
}

export const percentUsed = (total?: number | null, free?: number | null) =>
  total && free != null && total > 0 ? Math.round(((total - free) / total) * 1000) / 10 : null;
export const humanBytes = (n?: number | null) => {
  if (n == null || !Number.isFinite(n)) return null;
  const u = ["B", "KB", "MB", "GB", "TB"]; let v = n, i = 0;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v >= 100 ? Math.round(v) : Math.round(v * 10) / 10} ${u[i]}`;
};

/** Weekly ops report: rules wording over real stored numbers. No AI call,
 *  no forecast, gaps named as gaps (a week with 3 snapshots says so). */
export function weeklyOpsReportText(m: {
  weekOf: string; demo: boolean; version: string | null; snapshots: number;
  diskFirst?: number | null; diskLast?: number | null; memoryMax?: number | null;
  dbBytesFirst?: number | null; dbBytesLast?: number | null; queueMax?: number | null;
  errors: number; deadLetters: number; coldSent: number; alertsOpened: number;
  alertsResolved: number; alertsActive: { severity: string; title: string }[];
  backupState: string; backupAgeHours?: number | null; certState: string;
  workerStaleSnapshots: number; updateState: string;
}) {
  const lines = [
    `Weekly ops report — week ending ${m.weekOf} (Asia/Dhaka)${m.demo ? " · DEMO box, Mailpit only" : ""}`,
    `Version ${m.version ?? "unknown"} · updates: ${m.updateState} · certificate: ${m.certState}`,
    m.snapshots < 10
      ? `Only ${m.snapshots} metrics snapshot(s) this week, so trends below are thin evidence, not a curve. The worker snapshots on its interval once it is running steadily.`
      : `${m.snapshots} metrics snapshots this week.`,
    `Disk ${m.diskFirst ?? "?"}% → ${m.diskLast ?? "?"}% used · memory peak ${m.memoryMax ?? "?"}% · database ${humanBytes(m.dbBytesFirst) ?? "?"} → ${humanBytes(m.dbBytesLast) ?? "?"} · deepest queue seen ${m.queueMax ?? "?"}`,
    `Errors recorded ${m.errors} · dead letters ${m.deadLetters} · snapshots with a stale/missing worker ${m.workerStaleSnapshots}`,
    `Cold sends ${m.coldSent}${m.demo ? " (Mailpit — plumbing, not performance)" : ""} · alerts opened ${m.alertsOpened}, resolved ${m.alertsResolved}`,
    `Backup: ${m.backupState}${m.backupAgeHours != null ? ` (newest ${Math.round(m.backupAgeHours)}h old)` : ""}. Restore drills, not listings, prove backups.`,
    ...(m.alertsActive.length
      ? ["Still active:", ...m.alertsActive.slice(0, 10).map((a) => `- [${a.severity}] ${a.title}`)]
      : ["Nothing is actively alerting. Boring is the goal."]),
    m.alertsActive.some((a) => a.severity === "critical")
      ? "One honest next move: the critical alert above, before any feature or campaign work."
      : m.backupState !== "ok" ? "One honest next move: get one backup taken and one restore tested. Everything else can wait a day."
      : "One honest next move: leave the box alone and spend the hour on the list and the offer.",
  ];
  return { title: `Weekly ops report ${m.weekOf}`, body: lines.join("\n"), lines,
    note: "Rules wording over real rows (no AI call, no forecast). Stored in-app only; nothing was emailed or posted anywhere." };
}

/** Where MailNex can run, stated without selling anything. The current
 *  box is detected in the DB layer; these are the standing trade-offs. */
export const WHERE_TO_RUN = [
  { id: "pc", label: "the owner's PC (Docker or local services)",
    good: "Free, private, data never leaves the house, perfect for demo and building.",
    bad: "Sleeps when the PC sleeps: US/UK send windows, reply sync, reminders and public booking pages need it awake and reachable. Home IP + tunnel is workable, not sturdy.",
    verdict: "Right for now. Wrong for a pilot that promises a booking page at 2 a.m. Dhaka time." },
  { id: "vps", label: "Small VPS (2 vCPU / 4 GB / 60 GB, Docker Compose + Caddy)",
    good: "Always on, real HTTPS for /book, audit and unsubscribe pages, boring backups off-box, worker heartbeats mean something.",
    bad: "A monthly bill and a box the owner owns patching for. 2FA and backups stop being optional.",
    verdict: "The pilot/live home when the owner chooses one. No provider is picked or signed up for by MailNex." },
  { id: "muse_vm", label: "This Muse VM",
    good: "Where the demo is built and tested; loopback only, Mailpit only.",
    bad: "Not the owner's server: no public URL, no Docker, egress limits, and it must never hold real prospect sending.",
    verdict: "Build and rehearse here. Never run the business here." },
] as const;
