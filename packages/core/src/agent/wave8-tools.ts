// Wave 8 ops tools. The agent can SEE the box and, with the owner's approval
// card, take the safe actions (snapshot, evaluate alerts, prune aged rows,
// request a backup). Walls: no tool restarts anything, shells out, reads a
// filesystem log, changes thresholds, or returns a secret/env value —
// restart and threshold tuning are UI/host acts, and logs arrive redacted.
import { acknowledgeAlert, certificateStatus, evaluateAlerts, generateWeeklyOpsReport,
  getOpsConfig, latestWeeklyOpsReport, listAlerts, mailnexVersion, metricsSeries,
  opsBackupStatus, opsLogs, opsOverview, pruneOps, requestBackup, takeMetricsSnapshot,
  whereToRun } from "../wave8-db.ts";
import { bool, num, obj, str, type AgentTool } from "./types.ts";

/** Overview trimmed for a model context: the numbers that decide, the
 *  firing list, and what is NOT measured (never silently dropped). */
async function compactHealth() {
  const o: any = await opsOverview();
  return { at: o.at, demo: o.demo, state: o.state, plain: o.plain,
    version: o.version.version, update: o.version.update.state, install: o.install.kind,
    services: { database: o.services.database, redis: o.services.redis, worker: o.services.worker,
      queues: o.services.queues, deadLetters: o.services.deadLetters, outbox: o.services.outbox },
    disk: o.host.disk && { usedPercent: o.host.disk.usedPercent, free: o.host.disk.human.free },
    memory: { usedPercent: o.host.memory.usedPercent, note: o.host.memory.note },
    processRss: o.host.process.rssHuman, apiUptimeSeconds: o.uptime.apiProcessSeconds,
    errors: o.errors, bounce: o.sending.bounce, disconnected: o.sending.disconnected,
    backup: o.backup && { state: o.backup.state, ageHours: o.backup.ageHours, latest: o.backup.latest, note: o.backup.note },
    certificate: o.certificate, securityWarnings: o.security.warnings,
    firingNow: o.alerts.firingNow, unmeasured: o.alerts.unmeasured,
    note: "Read-only instant. Unmeasured is not fine and demo is not production — say both when they apply." };
}

export const WAVE8_READ_TOOLS: AgentTool[] = [
  { name: "get_ops_health", tier: "read", parameters: obj({}),
    description: "Whole-box health: database/Redis/worker heartbeat/queues/dead letters/outbox, disk, memory, error rates, bounce line, disconnected mailboxes, backup, certificate, security warnings, firing rules and what is NOT measured. Answer 'is MailNex okay?' from this, worst first.",
    handler: async () => compactHealth() },
  { name: "get_ops_metrics", tier: "read",
    parameters: obj({ hours: num("Window in hours (default 24)"), days: num("Window in days instead") }),
    description: "Stored metrics snapshots and series (disk/memory/DB size/queues/errors/sends). Thin history is thin evidence — say how many snapshots exist before calling anything a trend. Nulls are gaps, not zeroes.",
    handler: async (a) => { const m: any = await metricsSeries({ hours: a.hours, days: a.days, limit: 200 });
      return { hours: m.hours, count: m.count, demo: m.demo, note: m.note,
        first: m.snapshots[0] ?? null, last: m.snapshots.at(-1) ?? null,
        series: { diskUsedPercent: m.series.diskUsedPercent.slice(-48),
          memoryUsedPercent: m.series.memoryUsedPercent.slice(-48),
          queueWaitingTotal: m.series.queueWaitingTotal.slice(-48),
          errors1h: m.series.errors1h.slice(-48) } }; } },
  { name: "get_ops_alerts", tier: "read",
    parameters: obj({ status: str("active|resolved|all (default active)") }),
    description: "Stored ops alerts with severity, runbook, occurrences, acknowledgement and which channels were notified or refused (demo refuses external). One active row per problem.",
    handler: async (a) => listAlerts({ status: a.status ?? "active", limit: 50 }) },
  { name: "get_backup_status", tier: "read", parameters: obj({}),
    description: "Backup files actually seen (name/size/age), pending request, and the honest limits: a listing is not a restore proof, an unreadable directory is unknown, not fine.",
    handler: async () => opsBackupStatus() },
  { name: "get_version_and_updates", tier: "read", parameters: obj({}),
    description: "MailNex version, staged-update status (local marker only — MailNex never phones home), Node/platform and installed dependency versions.",
    handler: async () => mailnexVersion() },
  { name: "get_ops_logs", tier: "read",
    parameters: obj({ source: str("all|errors|actions|events|dead_letters"), q: str("Search words"), limit: num("Rows (default 50)") }),
    description: "Redacted log rows from the database (errors, automation actions, events, dead letters). No filesystem tails exist; secrets and tokens are redacted before you see them and you must never try to reconstruct one.",
    handler: async (a) => opsLogs({ source: a.source, q: a.q, limit: Math.min(100, a.limit ?? 50) }) },
  { name: "get_certificate_and_security", tier: "read", parameters: obj({}),
    description: "TLS certificate state of the owner's own public host (unavailable in demo, plainly) plus production security posture: auth, 2FA-before-public, Secure cookie, headers, rate limits, audit retention. Flags only, never values.",
    handler: async () => { const o: any = await opsOverview();
      return { certificate: await certificateStatus(await getOpsConfig()), security: o.security,
        environment: o.environment, install: o.install }; } },
  { name: "where_should_mailnex_run", tier: "read", parameters: obj({}),
    description: "PC vs small VPS vs this Muse VM, with the current install detected honestly. Recommend, never sign up for anything or spend money — provider choice is the owner's.",
    handler: async () => whereToRun() },
  { name: "get_weekly_ops_report", tier: "read", parameters: obj({}),
    description: "Latest stored weekly ops report (rules wording over real rows). If none exists, say so and offer to generate one.",
    handler: async () => latestWeeklyOpsReport() },
];

export const WAVE8_WRITE_TOOLS: AgentTool[] = [
  { name: "acknowledge_ops_alert", tier: "write_safe",
    parameters: obj({ alertId: str("Alert id from get_ops_alerts"), acknowledged: bool("True to acknowledge, false to clear") }, ["alertId"]),
    description: "Acknowledge an alert so it stops re-notifying until it resolves or escalates. It stays listed and counted — acknowledgement is not a fix and you must not present it as one.",
    handler: async (a) => acknowledgeAlert(a.alertId, "agent", a.acknowledged !== false) },
  { name: "generate_weekly_ops_report", tier: "write_safe",
    parameters: obj({ regenerate: bool("Regenerate even if today's exists") }),
    description: "Generate and store the weekly ops report from real rows. In-app only; nothing is emailed or posted.",
    handler: async (a) => generateWeeklyOpsReport("agent", { force: a.regenerate === true }) },
];

export const WAVE8_CONFIRM_TOOLS: AgentTool[] = [
  { name: "take_metrics_snapshot", tier: "confirm", parameters: obj({}),
    description: "Take a metrics snapshot now instead of waiting for the worker interval. Read-only measurement plus one stored row.",
    summary: async () => "Take a metrics snapshot now (disk, memory, queues, errors, DB size) and store it.",
    handler: async () => takeMetricsSnapshot("agent", "agent") },
  { name: "evaluate_ops_alerts", tier: "confirm", parameters: obj({}),
    description: "Run alert evaluation now: persist/dedupe firing rules, notify in-app (external only to ops_alert channels, refused in demo), resolve what recovered. Cooldowns still apply.",
    summary: async () => "Evaluate ops alerts now — store, dedupe, notify inside cooldown rules, resolve recovered ones.",
    handler: async () => { const r: any = await evaluateAlerts("agent");
      return { at: r.at, state: r.state, stored: r.stored, firing: r.firing, unmeasured: r.unmeasured,
        opened: r.opened?.length ?? 0, resolved: r.resolved?.length ?? 0, notified: r.notified, note: r.note }; } },
  { name: "prune_ops_rows", tier: "confirm",
    parameters: obj({ dryRun: bool("True = only report what would go (default true)") }),
    description: "Prune aged metrics/resolved errors/resolved alerts/read notifications/expired sessions past retention. Audit, suppressions, messages and anything unresolved are never in scope. Prefer the dry run first and show the owner the counts.",
    summary: async (a) => a.dryRun === false
      ? "DELETE aged ops rows past retention (metrics, resolved errors/alerts, read notifications, expired sessions). Audit and unresolved rows are untouched."
      : "Dry-run the ops prune: report counts, delete nothing.",
    handler: async (a) => pruneOps({ confirm: a.dryRun === false }, "agent") },
  { name: "request_backup", tier: "confirm",
    parameters: obj({ note: str("Why now (optional)") }),
    description: "Queue a backup REQUEST for the host script. This is not a backup and you must say so: the API never shells out to pg_dump, and proof is the file appearing plus a tested restore.",
    summary: async () => "Queue a backup request for the host script (a request row + marker file — not a dump by itself).",
    handler: async (a) => requestBackup("agent", a.note) },
];
