// Wave 8 ops services, shared by API + agent + worker so the Ops page,
// chat and the periodic tick can never disagree about whether the box is
// healthy. Boundaries, stated once:
//  - The API never shells out. A backup is a queued request row (+ marker
//    file) a host script consumes; a worker restart is a Redis signal that
//    only exists when a supervisor will bring the worker back.
//  - No external fetch for updates, ever. The only outbound network call
//    in this file is the TLS certificate read of the owner's OWN configured
//    public host, and only outside demo.
//  - Unknown stays unknown: unreadable backup dir, missing heartbeat,
//    unmeasured demo bounces are words, not zeroes or green ticks.
//  - Secrets never leave: env is reported as booleans/flags, logs and the
//    export bundle are redacted again on the way out.
const _hostTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone; // once: throwaway ICU formatters bloat native RSS (see analytics.ts)
import { cachedDateTimeFormat } from "./analytics.ts";
import { existsSync, readFileSync } from "node:fs";
import { readdir, stat, statfs, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import { fileURLToPath } from "node:url";
import IORedis from "ioredis";
import { and, desc, eq, gte, isNotNull, lt, sql } from "drizzle-orm";
import { agentBriefs, alertChannels, alertEvents, automationActions, db, deadLetters,
  errorEvents, events, mailboxes, metricsSnapshots, notifications, operatorState,
  opsJobs, ownerProfile, pool, sessions, twoFactor } from "@ces/db";
import { QUEUES, config } from "@ces/shared";
import { logAction, queues } from "./index.ts";
import { PilotError, notify } from "./campaigns.ts";
import { hasAppSecret } from "./secrets.ts";
import { parseTrustProxy, resolveMailPublicBase } from "./deploy-config.ts";
import { getSettings } from "./app-settings.ts";
import { mustId } from "./wave6-db.ts";
import { DEFAULT_OPS_CONFIG, WHERE_TO_RUN, alertNotificationDecision, backupVerdict,
  certificateVerdict, cookieSecure, evaluateAlertRules, humanBytes, opsConfig,
  percentUsed, redactLogDeep, redactLogText, retentionPlan, securityPosture,
  tlsHostVerdict, updateVerdict, weeklyOpsReportText, type OpsConfig,
  type OpsSignals } from "./wave8-pure.ts";

const demo = () => config.sendingMode === "demo";
const withTimeout = <T>(p: Promise<T>, ms: number, fallback: T): Promise<T> =>
  Promise.race([p.catch(() => fallback), new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);
let _redis: IORedis | undefined;
const redis = () => {
  if (!_redis) { _redis = new IORedis(config.redisUrl, { maxRetriesPerRequest: 2, connectTimeout: 1500 });
    _redis.on("error", () => {}); }
  return _redis;
};

// --- Version / install identity ----------------------------------------------
function findRoot(): string | null {
  const starts = [process.cwd(), path.dirname(fileURLToPath(import.meta.url))];
  for (const start of starts) {
    let dir = start;
    for (let i = 0; i < 8; i++) {
      try {
        const pkg = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
        if (pkg.name === "mailnex") return dir;
      } catch {}
      const up = path.dirname(dir); if (up === dir) break; dir = up;
    }
  }
  return null;
}
let _version: any;
export function mailnexVersion(env = process.env) {
  if (_version && env === process.env) return _version;
  const root = findRoot();
  let pkgVersion: string | null = null;
  if (root) try { pkgVersion = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version ?? null; } catch {}
  const current = env.MAILNEX_VERSION?.trim() || pkgVersion;
  let latest = env.MAILNEX_LATEST_VERSION?.trim() || null;
  let source = latest ? "MAILNEX_LATEST_VERSION env (written by the deploy script)" : null;
  const file = env.MAILNEX_LATEST_VERSION_FILE?.trim()
    || (root ? path.join(root, ".local", "latest-version.txt") : null);
  if (!latest && file) try {
    const v = readFileSync(file, "utf8").trim().split(/\s+/)[0];
    if (v) { latest = v; source = `local version file (${path.basename(file)})`; }
  } catch {}
  const deps = ["fastify", "drizzle-orm", "bullmq", "ioredis", "pg", "zod", "next", "react", "tsx", "typescript"]
    .map((name) => {
      if (!root) return { name, version: null };
      try { return { name, version: JSON.parse(readFileSync(path.join(root, "node_modules", name, "package.json"), "utf8")).version ?? null }; }
      catch { return { name, version: null, note: "not installed at the root (web-only or absent)" }; }
    });
  const out = { name: "MailNex", version: current, versionSource: env.MAILNEX_VERSION?.trim() ? "MAILNEX_VERSION env" : pkgVersion ? "package.json" : null,
    update: updateVerdict(current, latest, source),
    runtime: { node: process.version, platform: `${os.platform()} ${os.arch()}`, osRelease: os.release(),
      cpus: os.cpus().length, timezone: _hostTimezone,
      operatorTimezone: "Asia/Dhaka" },
    dependencies: deps,
    note: "Installed versions read from node_modules on this box. No registry, GitHub or update server is contacted — ever." };
  if (env === process.env) _version = out;
  return out;
}
export function installIdentity(env = process.env) {
  const declared = env.MAILNEX_INSTALL?.trim().toLowerCase();
  const inDocker = existsSync("/.dockerenv") || env.MAILNEX_IN_DOCKER === "true";
  const kind = declared && ["pc", "vps", "muse_vm", "docker"].includes(declared) ? declared
    : inDocker ? "docker" : demo() ? "demo_loopback_unknown_host" : "unknown";
  return { kind, inDocker, declared: declared ?? null,
    note: declared ? "Declared by MAILNEX_INSTALL." : inDocker ? "Docker detected (/.dockerenv); whether that is the PC or a VPS is not knowable from inside."
      : "Not declared and not guessable from inside the process. Set MAILNEX_INSTALL=pc|vps|muse_vm|docker and MailNex will stop shrugging." };
}
export function whereToRun() {
  return { current: { ...installIdentity(), sendingMode: config.sendingMode,
      publicUrl: process.env.PUBLIC_URL ?? process.env.PUBLIC_BASE_URL ?? null,
      workerSupervised: process.env.WORKER_SUPERVISED === "true" },
    options: WHERE_TO_RUN,
    recommendation: demo()
      ? "Stay exactly here for building. The pilot decision is one small always-on box the owner chooses and signs up for himself — MailNex prepares the compose files and runbooks, it does not pick a provider or spend money."
      : "Already outside demo: keep the worker supervised, backups off-box, and 2FA on. Moving boxes is a backup/restore drill, not a copy-paste." };
}

// --- Config (operator_state, clamped) -----------------------------------------
export async function getOpsConfig(): Promise<OpsConfig> {
  const [row] = await db.select().from(operatorState).where(eq(operatorState.key, "ops_config")).catch(() => [undefined]);
  return opsConfig(row?.data ?? {});
}
export async function saveOpsConfig(patch: any, actor = "owner") {
  const next = opsConfig({ ...(await getOpsConfig()), ...(patch ?? {}) });
  await db.insert(operatorState).values({ key: "ops_config", data: next as any, updatedAt: new Date() })
    .onConflictDoUpdate({ target: operatorState.key, set: { data: next as any, updatedAt: new Date() } });
  await logAction("ops.config_saved", { config: next }, actor);
  return { config: next, defaults: DEFAULT_OPS_CONFIG,
    note: "Ops thresholds only — no send gate, cap or safety floor reads these numbers. Values are clamped to sane ranges." };
}

// --- Backup + certificate ------------------------------------------------------
export const backupDir = () => process.env.BACKUP_DIR?.trim()
  || path.join(findRoot() ?? process.cwd(), ".local", "backups");
export async function opsBackupStatus(cfg?: OpsConfig) {
  const c = cfg ?? await getOpsConfig().catch(() => DEFAULT_OPS_CONFIG);
  const dir = backupDir();
  let files: { file: string; bytes: number; at: string }[] | null = null;
  try {
    const names = (await readdir(dir)).filter((f) => /\.(dump|sql|sql\.gz|gz|json|tar|tgz|age|gpg)$/i.test(f) && !f.startsWith("."));
    files = (await Promise.all(names.map(async (f) => {
      const s = await stat(path.join(dir, f)).catch(() => null);
      return s?.isFile() ? { file: f, bytes: s.size, at: s.mtime.toISOString() } : null;
    }))).filter(Boolean) as any[];
  } catch { files = null; }
  const v = backupVerdict({ readable: files !== null, files: files ?? [], staleHours: c.backupStaleHours, demo: demo() });
  const [open] = await db.select().from(opsJobs)
    .where(and(eq(opsJobs.kind, "backup"), sql`${opsJobs.status} in ('queued','running')`)).catch(() => [undefined]);
  return { ...v, dir, staleAfterHours: c.backupStaleHours, pendingRequest: open ?? null,
    files: v.files.map((f) => ({ ...f, human: humanBytes(f.bytes) })),
    how: "POST /api/ops/actions/backup-request queues a request row + marker file; the host backup script (cron/systemd/compose sidecar) does the actual pg_dump and marks the job done. The API process never shells out and never claims a dump it did not see." };
}
let _certCache: { at: number; value: any } | undefined;
export async function certificateStatus(cfg?: OpsConfig, opts: { fresh?: boolean } = {}) {
  const c = cfg ?? DEFAULT_OPS_CONFIG;
  const fromUrl = (() => { try { return new URL(process.env.PUBLIC_URL ?? process.env.PUBLIC_BASE_URL ?? "").hostname; } catch { return null; } })();
  const verdict = tlsHostVerdict(process.env.TLS_CHECK_HOST?.trim() || fromUrl);
  if (demo()) return { ...certificateVerdict({ host: verdict.host, demo: true }), configured: verdict.ok };
  if (!verdict.ok) return { ...certificateVerdict({ host: null }), configured: false, reason: verdict.reason };
  if (_certCache && !opts.fresh && Date.now() - _certCache.at < 3600e3) return { ..._certCache.value, cached: true };
  const host = verdict.host!;
  const read = await new Promise<{ validTo?: string; validFrom?: string; issuer?: string; subject?: string; authorized?: boolean; error?: string }>((resolve) => {
    // rejectUnauthorized:false ON PURPOSE and only here: the point is to
    // READ an expired/self-signed certificate and report it. No data is
    // sent over this socket; it is closed the moment the cert is read.
    const socket = tls.connect({ host, port: 443, servername: host, timeout: 5000, rejectUnauthorized: false }, () => {
      const cert: any = socket.getPeerCertificate();
      const out = { validTo: cert?.valid_to, validFrom: cert?.valid_from,
        issuer: cert?.issuer?.O ?? cert?.issuer?.CN ?? null, subject: cert?.subject?.CN ?? null,
        authorized: socket.authorized };
      socket.end(); resolve(out);
    });
    socket.on("timeout", () => { socket.destroy(); resolve({ error: "timed out after 5s" }); });
    socket.on("error", (e: any) => resolve({ error: String(e?.code ?? e?.message ?? "connect failed").slice(0, 120) }));
  });
  const value = { ...certificateVerdict({ host, validTo: read.validTo ?? null, warnDays: c.certWarnDays, error: read.error ?? null }),
    configured: true, validFrom: read.validFrom ?? null, issuer: read.issuer ?? null,
    subject: read.subject ?? null, chainAuthorized: read.authorized ?? null, cached: false,
    untestedLive: true, note2: "Code-complete TLS read; first real proof is the owner's pilot host. Demo never calls it." };
  _certCache = { at: Date.now(), value };
  return value;
}

// --- Signal collection -----------------------------------------------------------
async function dbSignals(now: Date) {
  const h1 = new Date(+now - 3600e3), h24 = new Date(+now - 86400e3);
  const [rows]: any = await pool.query(`
    select (select coalesce(sum(data_length+index_length),0) from information_schema.tables where table_schema=database()) as db_bytes,
      @@version as pg_version,
      (select count(*) from dead_letters where created_at >= ?) as dead_24h,
      (select count(*) from dead_letters) as dead_total,
      (select count(*) from outbox where dispatched_at is null) as outbox_pending,
      (select min(created_at) from outbox where dispatched_at is null) as outbox_oldest,
      (select count(*) from error_events where created_at >= ?) as errors_1h,
      (select count(*) from error_events where created_at >= ?) as errors_24h,
      (select count(*) from error_events where resolved_at is null) as errors_unresolved,
      (select count(*) from messages where direction='outbound' and kind in ('cold','followup') and created_at >= $2) as cold_24h,
      (select count(*) from messages where direction='inbound' and created_at >= $2) as inbound_24h,
      (select count(*) from events where created_at >= ? and type like '%bounce%') as bounces_24h,
      (select count(*) from alert_events where status='active') as active_alerts,
      (select count(*) from sessions where expires_at > utc_timestamp(3)) as live_sessions,
      (select count(*) from leads) as leads,
      (select count(*) from messages) as messages_total`, [h24, h1, h24, h24, h24, h24]);
  const r = rows[0];
  const [boxes, profile, tf] = await Promise.all([
    db.select({ email: mailboxes.email, status: mailboxes.status, provider: mailboxes.provider }).from(mailboxes),
    db.select({ paused: ownerProfile.paused, externalSendingEnabled: ownerProfile.externalSendingEnabled }).from(ownerProfile).then((x) => x[0]),
    db.select({ enabled: twoFactor.enabled }).from(twoFactor).then((x) => x[0])]);
  return { ...r, dbBytes: Number(r.db_bytes), boxes, profile, twoFactorEnabled: !!tf?.enabled };
}
async function queueDepths() {
  return withTimeout(Promise.all(Object.values(QUEUES).map(async (name) => {
    const c: any = await withTimeout(queues()[name].getJobCounts("waiting", "active", "failed", "delayed", "completed"), 1200, null as any);
    return c ? { name, waiting: (c.waiting ?? 0) + (c.delayed ?? 0), delayed: c.delayed ?? 0,
        active: c.active ?? 0, failed: c.failed ?? 0, completed: c.completed ?? 0 }
      : { name, waiting: null, delayed: null, active: null, failed: null, completed: null };
  })), 3000, Object.values(QUEUES).map((name) => ({ name, waiting: null, delayed: null, active: null, failed: null, completed: null })));
}
async function hostSignals() {
  const root = findRoot() ?? process.cwd();
  const disk = await statfs(process.env.OPS_DISK_PATH?.trim() || root).then((s) => {
    const total = Number(s.blocks) * Number(s.bsize), free = Number(s.bavail) * Number(s.bsize);
    return { path: process.env.OPS_DISK_PATH?.trim() || root, totalBytes: total, freeBytes: free,
      usedPercent: percentUsed(total, free), human: { total: humanBytes(total), free: humanBytes(free) },
      note: "Filesystem holding the app (OPS_DISK_PATH overrides). In Docker this is the container's view — mount/point it at the data volume to watch the disk that matters." };
  }).catch(() => null);
  const total = os.totalmem(), mem = process.memoryUsage();
  // Linux: MemAvailable, not MemFree. os.freemem() excludes reclaimable
  // cache, so a healthy box reads 94% "used" and the alert cries wolf
  // forever (seen live in the wave-8 smoke). Fall back to freemem elsewhere.
  let free = os.freemem(), memoryBasis = "os.freemem";
  try { const m = readFileSync("/proc/meminfo", "utf8").match(/MemAvailable:\s+(\d+) kB/);
    if (m) { free = Number(m[1]) * 1024; memoryBasis = "Linux MemAvailable"; } } catch {}
  return { disk,
    memory: { totalBytes: total, freeBytes: free, usedPercent: percentUsed(total, free),
      human: { total: humanBytes(total), free: humanBytes(free) },
      basis: memoryBasis,
      note: "Used% is against available memory (cache counts as available on Linux), so the warning line means real pressure. Still watch the trend and process RSS, not one number." },
    process: { pid: process.pid, rssBytes: mem.rss, heapUsedBytes: mem.heapUsed, heapTotalBytes: mem.heapTotal, externalBytes: mem.external, arrayBuffersBytes: mem.arrayBuffers,
      rssHuman: humanBytes(mem.rss), uptimeSeconds: Math.round(process.uptime()),
      startedAt: new Date(Date.now() - process.uptime() * 1000).toISOString() },
    host: { hostname: os.hostname(), uptimeSeconds: Math.round(os.uptime()),
      loadAverage: os.loadavg().map((n) => Math.round(n * 100) / 100), cpus: os.cpus().length } };
}

/** One honest snapshot of everything, each section allowed to fail alone.
 *  Read-only: collecting signals never notifies, emits a webhook, or
 *  writes a row (evaluateAlerts/takeMetricsSnapshot do that, on purpose). */
export async function collectOps(now = new Date()) {
  const cfg = await getOpsConfig().catch(() => DEFAULT_OPS_CONFIG);
  const [dbPart, redisOk, heartbeat, host] = await Promise.all([
    dbSignals(now).catch(() => null),
    withTimeout(redis().ping().then((r) => r === "PONG"), 1200, false),
    withTimeout(redis().get("worker:heartbeat"), 1200, null as string | null),
    hostSignals()]);
  const q = redisOk ? await queueDepths() : Object.values(QUEUES).map((name) =>
    ({ name, waiting: null, delayed: null, active: null, failed: null, completed: null }));
  const [backup, certificate] = await Promise.all([
    opsBackupStatus(cfg).catch(() => null), certificateStatus(cfg).catch(() => null)]);
  const publicUrl = process.env.PUBLIC_URL ?? process.env.PUBLIC_BASE_URL ?? null;
  // Deployment facts the send gate and Fastify actually use, read the same
  // way they read them — so Ops cannot show green while sends are refused.
  const proxyTrust = (() => { try { return parseTrustProxy(); }
    catch (e: any) { return { description: "INVALID — the API refuses to start with this value", warning: e.message as string }; } })();
  const mailBase = resolveMailPublicBase(config.sendingMode,
    (await getSettings().catch(() => null))?.tracking ?? {});
  const security = securityPosture({ demo: demo(), sendingMode: config.sendingMode, publicUrl,
    trustProxyDescription: proxyTrust.description, trustProxyWarning: proxyTrust.warning,
    mailPublicUrlProblem: mailBase.problem, mailPublicBase: mailBase.base, mailWebBase: mailBase.webBase,
    nodeEnv: process.env.NODE_ENV ?? null, authRequired: process.env.AUTH_REQUIRED === "true",
    twoFactorEnabled: !!dbPart?.twoFactorEnabled, cookieSecureNow: cookieSecure(process.env),
    appSecretSet: hasAppSecret(),
    externalSendingEnabled: config.externalSendingEnabled && !!dbPart?.profile?.externalSendingEnabled,
    apiHost: process.env.API_HOST ?? "127.0.0.1", webOriginSet: !!process.env.WEB_ORIGIN?.trim() });
  const bounce = dbPart ? { sent24h: dbPart.cold_24h, bounces24h: dbPart.bounces_24h,
    measured: !demo(),
    spike: !demo() && dbPart.cold_24h >= 20 && dbPart.bounces_24h >= 3 && dbPart.bounces_24h / dbPart.cold_24h > 0.05,
    rate: demo() || !dbPart.cold_24h ? null : Math.round((dbPart.bounces_24h / dbPart.cold_24h) * 1000) / 1000,
    note: demo() ? "Demo Mailpit never bounces: not measured, not a clean bill of health." : "Line: ≥20 sends, ≥3 bounces, >5% in 24h (same line as the wave-7 bounce check)." } : null;
  const signals: OpsSignals = { now, demo: demo(), dbOk: !!dbPart, redisOk,
    workerHeartbeatAt: heartbeat, queues: q as any,
    deadLetters24h: dbPart?.dead_24h ?? null, deadLettersTotal: dbPart?.dead_total ?? null,
    outboxPending: dbPart?.outbox_pending ?? null, outboxOldestAt: dbPart?.outbox_oldest ?? null,
    diskUsedPercent: host.disk?.usedPercent ?? null, memoryUsedPercent: host.memory.usedPercent,
    errors1h: dbPart?.errors_1h ?? null, errors24h: dbPart?.errors_24h ?? null, bounce,
    disconnectedMailboxes: dbPart ? dbPart.boxes.filter((b: any) => b.status === "disconnected") : null,
    backup: backup ? { state: backup.state, latestAt: backup.latest?.at ?? null, ageHours: backup.ageHours } : null,
    certificate: certificate ? { state: certificate.state, daysLeft: certificate.daysLeft, host: certificate.host } : null,
    securityWarnings: security.warnings };
  return { cfg, dbPart, redisOk, heartbeat, host, queues: q, backup, certificate, security, bounce, signals, now };
}

export async function opsOverview(now = new Date()) {
  const c = await collectOps(now);
  const evaluation = evaluateAlertRules(c.signals, c.cfg);
  const active = c.dbPart ? await db.select().from(alertEvents).where(eq(alertEvents.status, "active"))
    .orderBy(desc(alertEvents.lastSeenAt)).limit(50).catch(() => []) : [];
  const heartbeatAge = c.heartbeat ? Math.round((+now - +new Date(c.heartbeat)) / 1000) : null;
  const lastSnapshot = c.dbPart ? (await db.select().from(metricsSnapshots)
    .orderBy(desc(metricsSnapshots.takenAt)).limit(1).catch(() => []))[0] ?? null : null;
  return {
    at: now.toISOString(), timezone: "Asia/Dhaka", demo: demo(), sendingMode: config.sendingMode,
    state: evaluation.state,
    plain: evaluation.state === "ok" ? "Everything measured is inside its lines. Unmeasured items are named below, not hidden."
      : (() => { const n = evaluation.firing.filter((f) => f.severity !== "info").length; const worst = evaluation.firing.find((f) => f.severity !== "info"); return `${n} ${n === 1 ? "thing needs" : "things need"} attention, worst first below${worst ? ` — start with: ${worst.title}` : ""}.`; })(),
    version: mailnexVersion(), install: installIdentity(),
    uptime: { apiProcessSeconds: c.host.process.uptimeSeconds, apiStartedAt: c.host.process.startedAt,
      hostSeconds: c.host.host.uptimeSeconds },
    services: {
      database: c.dbPart ? { ok: true, version: c.dbPart.pg_version, bytes: c.dbPart.dbBytes,
          human: humanBytes(c.dbPart.dbBytes), leads: c.dbPart.leads, messages: c.dbPart.messages_total,
          liveSessions: c.dbPart.live_sessions }
        : { ok: false, note: "Postgres did not answer the ops query. Counts are absent, not zero." },
      redis: { ok: c.redisOk },
      worker: { heartbeatAt: c.heartbeat, heartbeatAgeSeconds: heartbeatAge,
        stale: !c.heartbeat || (heartbeatAge ?? 0) > c.cfg.workerStaleMinutes * 60,
        staleAfterMinutes: c.cfg.workerStaleMinutes, supervised: process.env.WORKER_SUPERVISED === "true",
        note: "Heartbeat key has a 180s TTL and the worker refreshes it every 30s, so a missing key means down (or Redis flushed), not \"quiet\"." },
      queues: c.queues,
      queueWaitingTotal: c.queues.every((x: any) => x.waiting != null)
        ? c.queues.reduce((s: number, x: any) => s + x.waiting, 0) : null,
      deadLetters: { last24h: c.dbPart?.dead_24h ?? null, total: c.dbPart?.dead_total ?? null },
      outbox: { pending: c.dbPart?.outbox_pending ?? null, oldestAt: c.dbPart?.outbox_oldest ?? null },
      mailpit: demo() ? { demo: true, note: "Demo mail sink; the dashboard probe checks it. Ops does not treat Mailpit as production infrastructure." } : null,
    },
    host: c.host,
    errors: { last1h: c.dbPart?.errors_1h ?? null, last24h: c.dbPart?.errors_24h ?? null,
      unresolved: c.dbPart?.errors_unresolved ?? null,
      perHour24h: c.dbPart ? Math.round((c.dbPart.errors_24h / 24) * 100) / 100 : null,
      note: "In-app recorded errors only (API 5xx + web reports), secrets redacted at write and again at read. No external error service." },
    sending: { externalSendingEnabled: config.externalSendingEnabled && !!c.dbPart?.profile?.externalSendingEnabled,
      envFlag: config.externalSendingEnabled, profileFlag: !!c.dbPart?.profile?.externalSendingEnabled,
      killSwitchPaused: !!c.dbPart?.profile?.paused, coldSent24h: c.dbPart?.cold_24h ?? null,
      inbound24h: c.dbPart?.inbound_24h ?? null, bounce: c.bounce,
      mailboxes: c.dbPart ? c.dbPart.boxes.map((b: any) => ({ email: b.email, status: b.status, provider: b.provider })) : null,
      disconnected: c.signals.disconnectedMailboxes },
    backup: c.backup, certificate: c.certificate, security: c.security,
    alerts: { state: evaluation.state, firingNow: evaluation.firing, unmeasured: evaluation.unmeasured,
      storedActive: active, storedActiveCount: c.dbPart?.active_alerts ?? null,
      note: "firingNow is this instant, read-only. POST /api/ops/alerts/evaluate (or the worker tick) persists, dedupes, notifies and resolves." },
    metrics: { lastSnapshotAt: lastSnapshot?.takenAt ?? null, intervalMinutes: c.cfg.snapshotIntervalMinutes,
      retentionDays: c.cfg.metricsRetentionDays },
    config: c.cfg,
    environment: { nodeEnv: process.env.NODE_ENV ?? null, publicUrl: process.env.PUBLIC_URL ?? process.env.PUBLIC_BASE_URL ?? null,
      apiHost: process.env.API_HOST ?? "127.0.0.1", authRequired: process.env.AUTH_REQUIRED === "true",
      appSecretSet: hasAppSecret(), backupDirConfigured: !!process.env.BACKUP_DIR?.trim(),
      note: "Flags and public facts only. No environment VALUE that could be a secret is ever in this response." },
  };
}

// --- Metrics snapshots -------------------------------------------------------------
export async function takeMetricsSnapshot(source = "api", actor = "system") {
  const c = await collectOps();
  if (!c.dbPart) throw new PilotError("Database is unreachable, so a snapshot cannot be stored. The overview still reports what it can see.", 503, "DB_DOWN");
  const evaluation = evaluateAlertRules(c.signals, c.cfg);
  const [row] = await db.insert(metricsSnapshots).values({
    takenAt: c.now, source, demo: demo(), dbOk: true, redisOk: c.redisOk,
    workerHeartbeatAgeSeconds: c.heartbeat ? Math.round((+c.now - +new Date(c.heartbeat)) / 1000) : null,
    diskUsedPercent: c.host.disk?.usedPercent ?? null, diskFreeBytes: c.host.disk?.freeBytes ?? null,
    memoryUsedPercent: c.host.memory.usedPercent, memoryTotalBytes: c.host.memory.totalBytes,
    processRssBytes: c.host.process.rssBytes, dbBytes: c.dbPart.dbBytes, queues: c.queues as any,
    queueWaitingTotal: c.queues.every((x: any) => x.waiting != null) ? c.queues.reduce((s: number, x: any) => s + x.waiting, 0) : null,
    deadLetters24h: c.dbPart.dead_24h, outboxPending: c.dbPart.outbox_pending,
    errors1h: c.dbPart.errors_1h, errors24h: c.dbPart.errors_24h, coldSent24h: c.dbPart.cold_24h,
    activeAlerts: c.dbPart.active_alerts,
    data: { state: evaluation.state, firing: evaluation.firing.map((f) => f.fingerprint),
      unmeasured: evaluation.unmeasured, backupState: c.backup?.state ?? "unknown",
      backupAgeHours: c.backup?.ageHours ?? null, certState: c.certificate?.state ?? "unknown",
      loadAverage: c.host.host.loadAverage, version: mailnexVersion().version },
  }).returning();
  if (source !== "worker") await logAction("ops.snapshot_taken", { snapshotId: row.id, source, state: evaluation.state }, actor).catch(() => {});
  return { snapshot: row, state: evaluation.state };
}
export async function metricsSeries(opts: { hours?: number; days?: number; limit?: number } = {}) {
  const hours = Math.min(24 * 90, Math.max(1, opts.days ? opts.days * 24 : opts.hours ?? 24));
  const limit = Math.min(2000, Math.max(1, opts.limit ?? 1000));
  const since = new Date(Date.now() - hours * 3600e3);
  const rows = (await db.select().from(metricsSnapshots).where(gte(metricsSnapshots.takenAt, since))
    .orderBy(desc(metricsSnapshots.takenAt)).limit(limit)).reverse();
  const series = (key: string) => rows.map((r: any) => ({ at: r.takenAt, value: r[key] ?? null }));
  return { hours, since: since.toISOString(), count: rows.length, demo: demo(),
    truncated: rows.length >= limit,
    snapshots: rows,
    series: { diskUsedPercent: series("diskUsedPercent"), memoryUsedPercent: series("memoryUsedPercent"),
      processRssBytes: series("processRssBytes"), dbBytes: series("dbBytes"),
      queueWaitingTotal: series("queueWaitingTotal"), errors1h: series("errors1h"),
      errors24h: series("errors24h"), coldSent24h: series("coldSent24h"),
      deadLetters24h: series("deadLetters24h"), outboxPending: series("outboxPending"),
      workerHeartbeatAgeSeconds: series("workerHeartbeatAgeSeconds"), activeAlerts: series("activeAlerts") },
    note: rows.length < 2
      ? "Not enough snapshots for a graph yet — that is the truth, so the UI should say it instead of drawing a line through one dot. The worker snapshots on its interval; POST /api/ops/metrics/snapshot takes one now."
      : "Nulls are gaps (not measured at that instant). Render gaps as gaps, never as zero. coldSent24h/errors24h are rolling 24h counts at snapshot time, not per-interval deltas." };
}

// --- Alerts: persist, dedupe, notify, resolve --------------------------------------
export async function evaluateAlerts(actor = "system") {
  const c = await collectOps();
  const evaluation = evaluateAlertRules(c.signals, c.cfg);
  if (!c.dbPart) return { ...evaluation, stored: false, at: c.now.toISOString(),
    note: "Database down: alerts are reported in this response only, because there is nowhere honest to store them." };
  const now = c.now;
  const activeRows = await db.select().from(alertEvents).where(eq(alertEvents.status, "active"));
  const byFingerprint = new Map(activeRows.map((r) => [r.fingerprint, r]));
  const channels = (await db.select().from(alertChannels).where(eq(alertChannels.active, true)))
    .filter((ch) => ((ch.events as string[]) ?? []).includes("ops_alert"));
  const opened: any[] = [], updated: any[] = [], notified: any[] = [];
  for (const f of evaluation.firing) {
    let row = byFingerprint.get(f.fingerprint);
    const decision = alertNotificationDecision({ existing: row ?? null, severity: f.severity,
      now, cooldownHours: c.cfg.alertCooldownHours });
    const shouldNotify = decision.notify && f.severity !== "info";
    const channelResults: any[] = f.severity === "info"
      ? [{ channel: "in_app", status: "recorded_only_info", note: "Info alerts are recorded and shown, never paged." }]
      : !shouldNotify ? [{ channel: "all", status: `quiet_${decision.reason}` }] : [];
    if (shouldNotify) {
      await notify("ops", `[${f.severity}] ${f.title}`, `${f.message}\n\nRunbook: ${f.runbook}`, "alert", row?.id).catch(() => {});
      channelResults.push({ channel: "in_app", status: "notified" });
      for (const ch of channels) {
        const { sendAlert } = await import("./wave7-more.ts");
        const r: any = await sendAlert(ch.id,
          `MailNex ops [${f.severity}] ${f.title}\n${f.message}\nRunbook: ${f.runbook}\n(No prospect data in this alert.)`)
          .catch((e: any) => ({ sent: false, status: "error", note: redactLogText(e.message).slice(0, 200) }));
        channelResults.push({ channel: ch.kind, label: ch.label, status: r.status ?? (r.sent ? "sent" : "not_sent"),
          ...(r.note ? { note: r.note } : {}) });
      }
      if (!channels.length) channelResults.push({ channel: "external", status: "none_configured_for_ops_alert",
        note: "No active Telegram/Discord/email channel has the ops_alert event enabled. In-app only until the owner opts a channel in." });
      notified.push({ fingerprint: f.fingerprint, reason: decision.reason, channels: channelResults });
    }
    if (row) {
      [row] = await db.update(alertEvents).set({ severity: f.severity, title: f.title, message: f.message,
        runbook: f.runbook, data: f.data as any, occurrences: row.occurrences + 1, lastSeenAt: now,
        ...(shouldNotify ? { lastNotifiedAt: now, channels: channelResults } : {}) })
        .where(eq(alertEvents.id, row.id)).returning();
      updated.push(row);
    } else {
      const inserted = await db.insert(alertEvents).values({ ruleId: f.ruleId, fingerprint: f.fingerprint,
        severity: f.severity, title: f.title, message: f.message, runbook: f.runbook, data: f.data as any,
        channels: channelResults, firstSeenAt: now, lastSeenAt: now,
        lastNotifiedAt: shouldNotify ? now : null }).onConflictDoNothing().returning();
      if (inserted[0]) { row = inserted[0]; opened.push(row); }
      else { // lost a race with the worker tick; the partial unique index did its job
        [row] = await db.select().from(alertEvents)
          .where(and(eq(alertEvents.fingerprint, f.fingerprint), eq(alertEvents.status, "active")));
        if (row) updated.push(row);
      }
    }
  }
  const firingPrints = new Set(evaluation.firing.map((f) => f.fingerprint));
  const resolved: any[] = [];
  for (const row of activeRows) {
    if (firingPrints.has(row.fingerprint)) continue;
    // A rule that became UNMEASURED must not auto-resolve: "we stopped
    // being able to see it" is not "it got better".
    if (evaluation.unmeasured.some((u) => u.startsWith(row.ruleId))) continue;
    const [r] = await db.update(alertEvents).set({ status: "resolved", resolvedAt: now })
      .where(eq(alertEvents.id, row.id)).returning();
    resolved.push(r);
    if (row.lastNotifiedAt && row.severity !== "info")
      await notify("ops", `Resolved: ${row.title}`, "The rule is back inside its line at the latest evaluation.", "alert", row.id).catch(() => {});
  }
  await logAction("ops.alerts_evaluated", { state: evaluation.state, firing: evaluation.firing.length,
    opened: opened.length, resolved: resolved.length, notified: notified.map((n) => n.fingerprint),
    externalChannels: notified.flatMap((n) => n.channels.map((x: any) => `${x.channel}:${x.status}`)) }, actor).catch(() => {});
  return { at: now.toISOString(), state: evaluation.state, stored: true, demo: demo(),
    firing: evaluation.firing, unmeasured: evaluation.unmeasured,
    opened, updated: updated.length, resolved, notified,
    active: await db.select().from(alertEvents).where(eq(alertEvents.status, "active")).orderBy(desc(alertEvents.lastSeenAt)),
    cooldownHours: c.cfg.alertCooldownHours,
    note: demo() ? "Demo: external channels are refused and the refusal is recorded on the alert — no Telegram/Discord/email leaves this machine."
      : "In-app always; external only to channels the owner enabled for ops_alert, at most once per cooldown per fingerprint unless it escalates." };
}
export async function listAlerts(opts: { status?: string; limit?: number } = {}) {
  const limit = Math.min(300, Math.max(1, opts.limit ?? 100));
  const rows = await db.select().from(alertEvents)
    .where(opts.status && opts.status !== "all" ? eq(alertEvents.status, opts.status) : undefined)
    .orderBy(desc(alertEvents.lastSeenAt)).limit(limit);
  const cfg = await getOpsConfig();
  return { alerts: rows, config: cfg,
    counts: { active: rows.filter((r) => r.status === "active").length,
      critical: rows.filter((r) => r.status === "active" && r.severity === "critical").length,
      warning: rows.filter((r) => r.status === "active" && r.severity === "warning").length,
      info: rows.filter((r) => r.status === "active" && r.severity === "info").length },
    note: "One active row per fingerprint (database-enforced). Acknowledging quiets re-notification until it resolves or escalates; it never hides the alert." };
}
export async function acknowledgeAlert(id: string, actor = "owner", ack = true) {
  const [row] = await db.update(alertEvents)
    .set({ acknowledgedAt: ack ? new Date() : null, acknowledgedBy: ack ? actor : null })
    .where(eq(alertEvents.id, mustId(id, "alert"))).returning();
  if (!row) throw new PilotError("No such alert.", 404, "NOT_FOUND");
  await logAction(ack ? "ops.alert_acknowledged" : "ops.alert_unacknowledged",
    { alertId: row.id, fingerprint: row.fingerprint }, actor);
  return { alert: row, note: ack ? "Quiet until it resolves or escalates. Still listed, still counted." : "Acknowledgement cleared; cooldown rules apply again." };
}

// --- Logs (database rows, redacted; no filesystem tails) ------------------------------
export async function opsLogs(opts: { source?: string; limit?: number; q?: string } = {}) {
  const limit = Math.min(500, Math.max(1, opts.limit ?? 100));
  const want = (s: string) => !opts.source || opts.source === "all" || opts.source === s;
  const [errs, actions, evts, dead] = await Promise.all([
    want("errors") ? db.select().from(errorEvents).orderBy(desc(errorEvents.createdAt)).limit(limit) : [],
    want("actions") ? db.select().from(automationActions).orderBy(desc(automationActions.createdAt)).limit(limit) : [],
    want("events") ? db.select().from(events).orderBy(desc(events.createdAt)).limit(limit) : [],
    want("dead_letters") ? db.select().from(deadLetters).orderBy(desc(deadLetters.createdAt)).limit(limit) : []]);
  let rows: any[] = [
    ...errs.map((e) => ({ at: e.createdAt, source: "errors", level: e.resolvedAt ? "info" : "error",
      type: e.code ?? e.source, actor: e.source, message: redactLogText(e.message),
      data: redactLogDeep({ path: e.path, resolvedAt: e.resolvedAt, ...(e.data as any) }) })),
    ...actions.map((a) => ({ at: a.createdAt, source: "actions",
      level: /blocked|failed|refused|alert|paused/.test(a.action) ? "warning" : "info",
      type: a.action, actor: a.actor, message: redactLogText((a.data as any)?.message ?? (a.data as any)?.note ?? a.action),
      data: redactLogDeep(a.data ?? {}) })),
    ...evts.map((e) => ({ at: e.createdAt, source: "events", level: "info", type: e.type,
      actor: "system", message: redactLogText((e.data as any)?.message ?? (e.data as any)?.note ?? e.type),
      data: redactLogDeep(e.data ?? {}) })),
    ...dead.map((d) => ({ at: d.createdAt, source: "dead_letters", level: "error",
      type: `dead_letter:${d.queue}`, actor: "worker",
      message: redactLogText(d.error ?? "Job failed every retry."),
      data: redactLogDeep({ queue: d.queue, jobId: d.jobId, attempts: d.attempts,
        payloadKeys: Object.keys((d.payload as any) ?? {}),
        note: "Payload keys only — a dead send job's body and recipient do not belong in a log viewer." }) })),
  ].sort((a, b) => +new Date(b.at) - +new Date(a.at));
  if (opts.q) { const q = opts.q.toLowerCase();
    rows = rows.filter((r) => JSON.stringify(r).toLowerCase().includes(q)); }
  return { logs: rows.slice(0, limit), sources: ["errors", "actions", "events", "dead_letters"],
    note: "Database rows only, redacted on the way out (connection strings, tokens, session cookies, webhook URLs, keys). Raw filesystem log tails are deliberately not an endpoint: container/host logs stay a host operation (docker compose logs), which is also where a dead API's last words are." };
}

// --- Safe actions ---------------------------------------------------------------------
export async function pruneOps(opts: { confirm?: boolean } = {}, actor = "owner") {
  const cfg = await getOpsConfig(); const plan = retentionPlan(cfg);
  const count = async (q: string, p: any[]) => Number(((await pool.query(q, p))[0] as any)[0].n);
  const counts = {
    metricsSnapshots: await count("select count(*) n from metrics_snapshots where taken_at < ?", [plan.metricsSnapshotsBefore]),
    resolvedErrors: await count("select count(*) n from error_events where resolved_at is not null and resolved_at < $1", [plan.resolvedErrorsBefore]),
    resolvedAlerts: await count("select count(*) n from alert_events where status='resolved' and resolved_at < $1", [plan.resolvedAlertsBefore]),
    readNotifications: await count("select count(*) n from notifications where read_at is not null and read_at < $1", [plan.readNotificationsBefore]),
    expiredSessions: await count("select count(*) n from sessions where expires_at < ?", [plan.expiredSessionsBefore]),
  };
  if (!opts.confirm) return { dryRun: true, plan, wouldDelete: counts,
    note: "Dry run — nothing deleted. POST again with {confirm:true} to prune exactly these categories. Audit, suppressions, messages and anything unresolved are never in scope." };
  const deleted = {
    metricsSnapshots: (await db.delete(metricsSnapshots).where(lt(metricsSnapshots.takenAt, new Date(plan.metricsSnapshotsBefore))).returning({ id: metricsSnapshots.id })).length,
    resolvedErrors: (await db.delete(errorEvents).where(and(isNotNull(errorEvents.resolvedAt), lt(errorEvents.resolvedAt, new Date(plan.resolvedErrorsBefore)))).returning({ id: errorEvents.id })).length,
    resolvedAlerts: (await db.delete(alertEvents).where(and(eq(alertEvents.status, "resolved"), lt(alertEvents.resolvedAt, new Date(plan.resolvedAlertsBefore)))).returning({ id: alertEvents.id })).length,
    readNotifications: (await db.delete(notifications).where(and(isNotNull(notifications.readAt), lt(notifications.readAt, new Date(plan.readNotificationsBefore)))).returning({ id: notifications.id })).length,
    expiredSessions: (await db.delete(sessions).where(lt(sessions.expiresAt, new Date(plan.expiredSessionsBefore))).returning({ id: sessions.id })).length,
  };
  await logAction("ops.pruned", { deleted, plan: { ...plan, audit: plan.audit.retentionDays } }, actor);
  return { dryRun: false, plan, deleted, note: "Only aged metrics/resolved/read/expired rows. The audit trail is append-only in Postgres and was not touched — it cannot be, by trigger." };
}
export async function requestBackup(actor = "owner", note?: string) {
  const inserted = await db.insert(opsJobs).values({ kind: "backup", requestedBy: actor,
    note: note?.slice(0, 500) ?? "Backup requested from MailNex. Host script: dump, verify non-empty, mark this job done." })
    .onConflictDoNothing().returning();
  const job = inserted[0] ?? (await db.select().from(opsJobs)
    .where(and(eq(opsJobs.kind, "backup"), sql`${opsJobs.status} in ('queued','running')`)))[0];
  let marker: string | null = null;
  try {
    const dir = backupDir();
    if (existsSync(dir)) { marker = path.join(dir, ".backup-requested.json");
      await writeFile(marker, JSON.stringify({ jobId: job.id, requestedAt: new Date().toISOString(), requestedBy: actor }, null, 2)); }
  } catch { marker = null; }
  await logAction("ops.backup_requested", { jobId: job.id, alreadyQueued: !inserted[0], marker: !!marker }, actor).catch(() => {});
  return { job, alreadyQueued: !inserted[0], markerFile: marker,
    consumerContract: "Host script polls ops_jobs for kind='backup' AND status='queued' (or watches .backup-requested.json in BACKUP_DIR), sets running, runs the dump, then done/failed with result {file,bytes} — via SQL or PATCH /api/ops/jobs/:id. One open backup job at a time, database-enforced.",
    note: inserted[0]
      ? "Request recorded. This is NOT a backup yet — the API never shells out to pg_dump. If no host consumer is installed, run the backup script by hand and the status listing will show the file."
      : "A backup request is already open; a second one would only race the first." };
}
export async function listOpsJobs(limit = 50) {
  return { jobs: await db.select().from(opsJobs).orderBy(desc(opsJobs.createdAt)).limit(Math.min(200, Math.max(1, limit))),
    note: "Requests to the host (backup today). Queued means requested, not done — the status only changes when the consumer says so." };
}
export async function updateOpsJob(id: string, input: any, actor = "owner") {
  const status = String(input?.status ?? "");
  if (!["queued", "running", "done", "failed", "cancelled"].includes(status))
    throw new PilotError("Job status is queued, running, done, failed or cancelled.", 400, "INVALID");
  const [job] = await db.update(opsJobs).set({ status, updatedAt: new Date(),
    completedAt: ["done", "failed", "cancelled"].includes(status) ? new Date() : null,
    ...(input.note ? { note: String(input.note).slice(0, 1000) } : {}),
    ...(input.result && typeof input.result === "object" ? { result: redactLogDeep(input.result) } : {}) })
    .where(eq(opsJobs.id, mustId(id, "ops job"))).returning();
  if (!job) throw new PilotError("No such ops job.", 404, "NOT_FOUND");
  if (job.kind === "backup" && ["done", "failed", "cancelled"].includes(status)) {
    // A stale marker would make the host consumer run a backup nobody asked
    // for. Remove only OUR marker (matching job id), never someone else's.
    const marker = path.join(backupDir(), ".backup-requested.json");
    try { if (JSON.parse(readFileSync(marker, "utf8")).jobId === job.id) await unlink(marker); } catch {}
  }
  await logAction("ops.job_updated", { jobId: job.id, kind: job.kind, status }, actor);
  return { job };
}
export async function restartWorker(opts: { confirm?: boolean } = {}, actor = "owner") {
  const supervised = process.env.WORKER_SUPERVISED === "true";
  const install = installIdentity();
  const manual = install.inDocker
    ? "docker compose restart worker   (then: docker compose logs worker --tail 100)"
    : "Stop the worker process and start it again with the same command that launched it (locally: bash scripts/run.sh npx tsx apps/worker/src/index.ts). Check Ops → worker heartbeat after 30s.";
  if (!supervised) return { available: false, restarted: false, supervised, manual,
    note: "No supervisor is declared (WORKER_SUPERVISED is not true), so MailNex will NOT tell the worker to exit — on an unsupervised box that is not a restart, it is just a stop. Run the manual command, or set WORKER_SUPERVISED=true where Docker/systemd really does restart it (restart: unless-stopped)." };
  if (!opts.confirm) throw new PilotError("Restarting the worker pauses sending, reply sync and reminders for a few seconds. Send {confirm:true} if that is what you mean.", 422, "CONFIRM_REQUIRED");
  const ok = await withTimeout(redis().set("worker:restart-requested",
    JSON.stringify({ at: new Date().toISOString(), by: actor }), "EX", 300).then(() => true), 1500, false);
  if (!ok) throw new PilotError("Redis did not accept the restart signal. Use the manual command.", 503, "REDIS_DOWN");
  await logAction("ops.worker_restart_requested", { supervised: true }, actor);
  return { available: true, restarted: false, signalled: true, supervised, manual,
    note: "Signal set in Redis. The worker checks every 15s, closes its queues cleanly and exits; the supervisor brings it back. Watch the heartbeat age reset — that, not this response, is the proof." };
}
export async function opsExportBundle(actor = "owner") {
  const [overview, alerts, logs, jobs, metrics] = await Promise.all([
    opsOverview(), listAlerts({ status: "all", limit: 100 }), opsLogs({ limit: 100 }),
    listOpsJobs(20), metricsSeries({ hours: 24 * 7, limit: 500 }).catch(() => null)]);
  await logAction("ops.export_taken", { alerts: alerts.alerts.length, logs: logs.logs.length }, actor).catch(() => {});
  return redactLogDeep({
    bundle: "mailnex-ops", generatedAt: new Date().toISOString(), demo: demo(),
    purpose: "Hand this to whoever is helping debug the box. It contains measurements, alerts, redacted log rows and configuration FLAGS — no secrets, no prospect list, no email bodies, no tokens.",
    overview, alerts: alerts.alerts, logs: logs.logs, jobs: jobs.jobs,
    metrics: metrics ? { count: metrics.count, snapshots: metrics.snapshots } : null,
  });
}

// --- Weekly ops report + brief warnings + worker tick ----------------------------------
const dhakaDay = (d = new Date()) => cachedDateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(d);
export async function generateWeeklyOpsReport(actor = "system", opts: { force?: boolean } = {}) {
  const now = new Date(), dateKey = dhakaDay(now), since = new Date(+now - 7 * 86400e3);
  if (!opts.force) {
    const [existing] = await db.select().from(agentBriefs)
      .where(and(eq(agentBriefs.kind, "weekly_ops"), eq(agentBriefs.dateKey, dateKey)));
    if (existing) return { report: existing, fresh: false };
  }
  const cfg = await getOpsConfig();
  const [snaps, alertRows, backup, cert] = await Promise.all([
    db.select().from(metricsSnapshots).where(gte(metricsSnapshots.takenAt, since)).orderBy(metricsSnapshots.takenAt),
    db.select().from(alertEvents), opsBackupStatus(cfg), certificateStatus(cfg)]);
  const n = async (q: string) => Number(((await pool.query(q, [since]))[0] as any)[0].n);
  const [errors, dead, cold] = await Promise.all([
    n("select count(*) n from error_events where created_at >= ?"),
    n("select count(*) n from dead_letters where created_at >= ?"),
    n("select count(*) n from messages where direction='outbound' and kind in ('cold','followup') and created_at >= $1")]);
  const max = (xs: (number | null)[]) => xs.filter((x): x is number => x != null).length
    ? Math.max(...xs.filter((x): x is number => x != null)) : null;
  const m = { weekOf: dateKey, demo: demo(), version: mailnexVersion().version, snapshots: snaps.length,
    diskFirst: snaps[0]?.diskUsedPercent ?? null, diskLast: snaps.at(-1)?.diskUsedPercent ?? null,
    memoryMax: max(snaps.map((s) => s.memoryUsedPercent)),
    dbBytesFirst: snaps[0]?.dbBytes ?? null, dbBytesLast: snaps.at(-1)?.dbBytes ?? null,
    queueMax: max(snaps.map((s) => s.queueWaitingTotal)), errors, deadLetters: dead, coldSent: cold,
    alertsOpened: alertRows.filter((a) => a.firstSeenAt >= since).length,
    alertsResolved: alertRows.filter((a) => a.resolvedAt && a.resolvedAt >= since).length,
    alertsActive: alertRows.filter((a) => a.status === "active" && a.severity !== "info")
      .map((a) => ({ severity: a.severity, title: a.title })),
    backupState: backup.state, backupAgeHours: backup.ageHours, certState: cert.state,
    workerStaleSnapshots: snaps.filter((s) => s.workerHeartbeatAgeSeconds == null
      || s.workerHeartbeatAgeSeconds > cfg.workerStaleMinutes * 60).length,
    updateState: mailnexVersion().update.state };
  const text = weeklyOpsReportText(m);
  const [saved] = await db.insert(agentBriefs).values({ kind: "weekly_ops", dateKey,
    title: text.title, body: text.body, data: { ...m, note: text.note } as any })
    .onConflictDoUpdate({ target: [agentBriefs.kind, agentBriefs.dateKey],
      set: { title: text.title, body: text.body, data: { ...m, note: text.note } as any, createdAt: new Date() } }).returning();
  await notify("ops", text.title, "Stored in Ops → Reports. Nothing was emailed anywhere.", "brief", saved.id).catch(() => {});
  await logAction("ops.weekly_report", { dateKey, snapshots: snaps.length, errors, deadLetters: dead }, actor).catch(() => {});
  return { report: saved, fresh: true, metrics: m, note: text.note };
}
export async function latestWeeklyOpsReport() {
  const [row] = await db.select().from(agentBriefs).where(eq(agentBriefs.kind, "weekly_ops"))
    .orderBy(desc(agentBriefs.createdAt)).limit(1);
  return { report: row ?? null,
    note: row ? "Latest stored weekly ops report (rules wording, real rows, in-app only)."
      : "No weekly ops report yet. POST /api/ops/reports/weekly makes one from whatever history exists and says how thin it is." };
}
/** For the morning brief: worst-first plain lines, read-only, never throws
 *  into the brief. Info stays out — a brief that cries wolf gets ignored. */
export async function opsWarningsForBrief(): Promise<string[]> {
  try {
    const c = await collectOps();
    const { firing, unmeasured } = evaluateAlertRules(c.signals, c.cfg);
    const lines = firing.filter((f) => f.severity !== "info")
      .map((f) => `Ops [${f.severity}]: ${f.title} — ${f.message}`);
    if (!lines.length && unmeasured.length)
      lines.push(`Ops: everything measured is inside its lines (not measured: ${unmeasured.slice(0, 4).join("; ")}).`);
    return lines.slice(0, 6);
  } catch { return ["Ops: the health check itself failed this morning — open Ops and look, that is the alert."]; }
}
/** Worker tick: snapshot when due, evaluate alerts with it, weekly report
 *  when the last one is a week old, prune aged metrics monthly-ish (the
 *  delete is bounded by retention and categories, and logged). */
export async function wave8Tick() {
  const cfg = await getOpsConfig();
  const [last] = await db.select().from(metricsSnapshots).orderBy(desc(metricsSnapshots.takenAt)).limit(1);
  const due = !last || Date.now() - +new Date(last.takenAt) >= cfg.snapshotIntervalMinutes * 60e3;
  let snapshot: any = { due: false, lastAt: last?.takenAt ?? null }, alerts: any = null;
  if (due) {
    snapshot = await takeMetricsSnapshot("worker").then((r) => ({ due: true, id: r.snapshot.id, state: r.state }))
      .catch((e: any) => ({ due: true, error: redactLogText(e.message).slice(0, 200) }));
    alerts = await evaluateAlerts("worker").then((r: any) => ({ state: r.state, firing: r.firing?.length ?? 0,
      opened: r.opened?.length ?? 0, resolved: r.resolved?.length ?? 0 }))
      .catch((e: any) => ({ error: redactLogText(e.message).slice(0, 200) }));
  }
  const [report] = await db.select().from(agentBriefs).where(eq(agentBriefs.kind, "weekly_ops"))
    .orderBy(desc(agentBriefs.createdAt)).limit(1);
  let weekly: any = { due: false };
  if (!report || Date.now() - +new Date(report.createdAt) >= 7 * 86400e3)
    weekly = await generateWeeklyOpsReport("worker").then((r) => ({ due: true, fresh: r.fresh }))
      .catch((e: any) => ({ due: true, error: redactLogText(e.message).slice(0, 200) }));
  // Metrics-only retention on the tick (bounded, logged when it bites).
  // Everything else waits for the owner's confirmed prune.
  let prunedSnapshots = 0;
  if (due) {
    const plan = retentionPlan(cfg);
    prunedSnapshots = (await db.delete(metricsSnapshots)
      .where(lt(metricsSnapshots.takenAt, new Date(plan.metricsSnapshotsBefore)))
      .returning({ id: metricsSnapshots.id }).catch(() => [])).length;
    if (prunedSnapshots) await logAction("ops.metrics_retention_pruned",
      { deleted: prunedSnapshots, retentionDays: cfg.metricsRetentionDays }, "worker").catch(() => {});
  }
  return { snapshot, alerts, weekly, prunedSnapshots };
}
