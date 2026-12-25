// Wave 8 backend smoke: ops monitoring/metrics/alerts/actions + agent tools.
// Lives in tests/ (scripts/ belongs to the infra half of wave 8); coordinator
// may fold it into scripts/smoke-backend.ts or wire an npm script.
//   bash scripts/run.sh npx tsx tests/wave8-smoke.ts
// Demo only: it creates one snapshot, one synthetic error row, one alert
// channel (deleted after), one backup REQUEST (cancelled after) and a weekly
// report. No external call leaves the machine — that is one of the asserts.
import { existsSync, readFileSync } from "node:fs";

const API = process.env.API_URL ?? "http://127.0.0.1:54000";
let pass = 0, fail = 0, token = "";
const ok = (cond: any, label: string, extra = "") => { cond ? pass++ : fail++;
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${extra ? " — " + extra : ""}`); };
async function call(method: string, path: string, body?: any, auth = true) {
  const r = await fetch(API + path, { method, headers: { "content-type": "application/json",
    ...(auth && token ? { authorization: `Bearer ${token}`, cookie: `ces_session=${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json: any = {}; try { json = JSON.parse(text); } catch { json = { text }; }
  return { status: r.status, json, headers: r.headers };
}
const noSecrets = (v: any) => !/postgres:\/\/[^\s"']*:[^\s"']*@|redis:\/\/[^\s"']*@|ces_session=[A-Za-z0-9_-]{8,}|hunter2|abcsecretwave8/.test(JSON.stringify(v));

// Public health: boring on purpose
const health = await call("GET", "/health", undefined, false);
ok(health.status === 200 && health.json.ok === true, "public health ok");
ok(Object.keys(health.json).sort().join(",") === "ok,status,time",
  "public health is minimal (no version/services/mode/owner)", JSON.stringify(health.json));
for (const p of ["/api/ops/overview", "/api/ops/alerts", "/api/ops/logs", "/api/ops/metrics",
  "/api/ops/export", "/api/ops/security", "/api/ops/version"])
  ok((await call("GET", p, undefined, false)).status === 401, `unauth ${p} 401`);

if (existsSync(".local/demo-password.txt")) {
  const r = await call("POST", "/api/auth/login",
    { password: readFileSync(".local/demo-password.txt", "utf8").trim() }, false);
  token = r.json.token ?? "";
}
ok(!!token, "login");

const t0 = Date.now();
const ov = (await call("GET", "/api/ops/overview")).json;
const ovMs = Date.now() - t0;
ok(ov.demo === true && ov.services?.database?.ok === true && ov.services?.redis?.ok === true,
  "overview: DB+Redis real", `${ovMs}ms`);
ok(typeof ov.services.database.bytes === "number" && ov.services.database.bytes > 0
  && !!ov.services.database.version, "DB size + Postgres version", ov.services.database.human);
ok(Array.isArray(ov.services.queues) && ov.services.queues.length === 7
  && ov.services.queues.every((q: any) => "waiting" in q), "all 7 queues with depths");
ok("heartbeatAt" in ov.services.worker && "stale" in ov.services.worker, "worker heartbeat state",
  `age=${ov.services.worker.heartbeatAgeSeconds}s stale=${ov.services.worker.stale}`);
ok(typeof ov.host.disk?.usedPercent === "number" && typeof ov.host.memory.usedPercent === "number"
  && ov.host.process.rssBytes > 0, "disk/RAM/RSS measured",
  `disk=${ov.host.disk?.usedPercent}% mem=${ov.host.memory.usedPercent}%`);
ok(ov.sending.externalSendingEnabled === false, "external sending still OFF");
ok(ov.sending.bounce.measured === false && ov.sending.bounce.rate === null,
  "demo bounce not measured, never a fake rate");
ok(ov.certificate.state === "unavailable_demo", "certificate honest in demo (no network call)");
ok(Array.isArray(ov.alerts.firingNow) && Array.isArray(ov.alerts.unmeasured)
  && ov.alerts.unmeasured.some((u: string) => u.startsWith("bounce_spike")), "firing + unmeasured named");
ok(ov.backup && ["ok", "stale", "none", "unknown", "suspicious"].includes(ov.backup.state),
  "backup status from real directory", ov.backup.state);
ok(noSecrets(ov) && !JSON.stringify(ov).includes("DATABASE_URL"), "overview carries no secrets/env values");
ok(ovMs < 5000, "overview is one bounded call", `${ovMs}ms`);

const ver = (await call("GET", "/api/ops/version")).json;
ok(!!ver.version && ver.runtime.node.startsWith("v")
  && ver.dependencies.find((d: any) => d.name === "fastify")?.version,
  "version + runtime + installed deps", `${ver.version} node ${ver.runtime.node}`);
ok(["not_configured", "current", "update_available", "unknown"].includes(ver.update.state)
  && /never|local|staged|env|file/i.test(ver.update.note + (ver.update.source ?? "")),
  "update check is local-marker only", ver.update.state);

const sec = (await call("GET", "/api/ops/security")).json;
ok(sec.controls.some((c: any) => c.id === "2fa") && sec.rateLimits.globalPerMinutePerIp === 1200
  && sec.auditRetention.prunable === false, "security posture: 2FA/rate limits/audit retention");
ok((await call("GET", "/api/ops/certificate")).json.state === "unavailable_demo", "certificate endpoint demo");
const wtr = (await call("GET", "/api/ops/where-to-run")).json;
ok(wtr.options.length === 3 && /never/i.test(JSON.stringify(wtr.options)), "where-to-run PC/VPS/VM, no signup");

// Metrics snapshot + series
const snap = (await call("POST", "/api/ops/metrics/snapshot", {})).json;
ok(!!snap.snapshot?.id && snap.snapshot.dbOk === true && typeof snap.snapshot.diskUsedPercent === "number",
  "snapshot stored with real measurements");
const metrics = (await call("GET", "/api/ops/metrics?hours=24")).json;
ok(metrics.count >= 1 && Array.isArray(metrics.series.diskUsedPercent)
  && Array.isArray(metrics.series.queueWaitingTotal) && Array.isArray(metrics.series.coldSent24h),
  "metrics time series for graphs", `${metrics.count} snapshot(s)`);

// Alerts: force a real rule over a lowered line, prove dedupe/cooldown/resolve
const original = (await call("GET", "/api/ops/config")).json.config;
let channelId = "";
if (ov.environment.appSecretSet) {
  const ch = (await call("POST", "/api/integrations/alert-channels", { kind: "discord",
    label: "wave8 smoke ops", events: ["ops_alert"],
    secret: "https://discord.com/api/webhooks/000/wave8-smoke-not-real" })).json;
  channelId = ch.channel?.id ?? "";
  ok(!!channelId && ch.channel.events.includes("ops_alert") && !JSON.stringify(ch).includes("wave8-smoke-not-real"),
    "ops_alert channel opt-in, secret write-only");
} else ok(true, "ops_alert channel skipped (no APP_SECRET on this box)");

await call("PATCH", "/api/ops/alert-rules", { config: { errorsPerHourWarn: 1 } });
await call("POST", "/api/ops/errors", { source: "wave8-smoke",
  message: "wave8 smoke synthetic error postgres://u:hunter2@h/db token=abcsecretwave8" });
const ev1 = (await call("POST", "/api/ops/alerts/evaluate", {})).json;
const firing = ev1.firing?.find((f: any) => f.ruleId === "error_rate");
ok(!!firing && firing.severity === "warning" && !!firing.runbook, "error_rate fires with runbook");
const active1 = ev1.active.filter((a: any) => a.fingerprint === "error_rate");
ok(active1.length === 1, "one active row per fingerprint");
const notified1 = ev1.notified.find((n: any) => n.fingerprint === "error_rate");
ok(!notified1 || notified1.channels.some((c: any) => c.channel === "in_app"),
  "in-app notification on first fire (or already in cooldown from the worker tick)",
  notified1 ? JSON.stringify(notified1.channels.map((c: any) => `${c.channel}:${c.status}`)) : "cooldown");
if (channelId && notified1)
  ok(notified1.channels.some((c: any) => c.channel === "discord" && c.status === "refused_demo"),
    "demo REFUSES the external channel and records the refusal");
const ev2 = (await call("POST", "/api/ops/alerts/evaluate", {})).json;
const active2 = ev2.active.filter((a: any) => a.fingerprint === "error_rate");
ok(active2.length === 1 && active2[0].id === active1[0].id
  && active2[0].occurrences > active1[0].occurrences, "dedupe: same row, occurrences grow");
ok(!ev2.notified.some((n: any) => n.fingerprint === "error_rate"), "cooldown: no second page");
const ack = (await call("PATCH", `/api/ops/alerts/${active2[0].id}/acknowledge`, {})).json;
ok(!!ack.alert.acknowledgedAt, "acknowledge quiets without hiding");
await call("PATCH", "/api/ops/alert-rules", { config: { errorsPerHourWarn: 100000 } });
const ev3 = (await call("POST", "/api/ops/alerts/evaluate", {})).json;
ok(ev3.resolved.some((a: any) => a.fingerprint === "error_rate")
  && !ev3.active.some((a: any) => a.fingerprint === "error_rate"), "recovered rule resolves");
await call("PATCH", "/api/ops/alert-rules", { config: original });
ok((await call("GET", "/api/ops/config")).json.config.errorsPerHourWarn === original.errorsPerHourWarn,
  "ops config restored");
if (channelId) await call("DELETE", `/api/integrations/alert-channels/${channelId}`);
const rules = (await call("GET", "/api/ops/alert-rules")).json;
ok(rules.rules.length === 14 && rules.config.alertCooldownHours > 0, "14 alert rules + thresholds");

// Logs redacted
const logs = (await call("GET", "/api/ops/logs?source=errors&q=wave8&limit=20")).json;
ok(logs.logs.length >= 1 && noSecrets(logs), "log viewer redacts connection string + token",
  logs.logs[0]?.message?.slice(0, 90));
const allLogs = (await call("GET", "/api/ops/logs?limit=30")).json;
ok(allLogs.logs.length > 0 && allLogs.sources.includes("dead_letters") && noSecrets(allLogs),
  "unified logs (errors/actions/events/dead letters), no filesystem");

// Safe actions
const dry = (await call("POST", "/api/ops/actions/prune", {})).json;
ok(dry.dryRun === true && dry.plan.audit.prunable === false
  && dry.plan.neverPruned.includes("suppressions"), "prune dry run; audit/suppressions never in scope");
const pruned = (await call("POST", "/api/ops/actions/prune", { confirm: true })).json;
ok(pruned.dryRun === false && typeof pruned.deleted.metricsSnapshots === "number",
  "confirmed prune bounded to aged categories", JSON.stringify(pruned.deleted));
const jobsBefore = (await call("GET", "/api/ops/jobs")).json.jobs;
const openBefore = jobsBefore.find((j: any) => j.kind === "backup" && ["queued", "running"].includes(j.status));
const b1 = (await call("POST", "/api/ops/actions/backup-request", { note: "wave8 smoke" })).json;
const b2 = (await call("POST", "/api/ops/actions/backup-request", {})).json;
ok(b1.job.id === b2.job.id && b2.alreadyQueued === true, "backup request deduped (one open job)");
ok(/NOT a backup|already open/.test(b1.note) && !!b1.consumerContract,
  "backup request is honest: queued row + host consumer contract, no shell-out");
if (!openBefore) {
  const cancelled = (await call("PATCH", `/api/ops/jobs/${b1.job.id}`,
    { status: "cancelled", note: "wave8 smoke cleanup" })).json;
  ok(cancelled.job.status === "cancelled", "ops job lifecycle update");
} else ok(true, "pre-existing backup job left alone");
const restart = (await call("POST", "/api/ops/actions/restart-worker", { confirm: true })).json;
ok(restart.restarted === false && (restart.available === false ? !!restart.manual : restart.signalled === true),
  "worker restart: supervised-only signal or exact manual command, never a blind stop",
  restart.available ? "signalled" : "unavailable unsupervised");

const report = (await call("POST", "/api/ops/reports/weekly", { force: true })).json;
ok(!!report.report?.body && /Weekly ops report/.test(report.report.body)
  && /nothing was emailed/.test(report.note), "weekly ops report stored in-app only");
ok((await call("GET", "/api/ops/reports/weekly")).json.report?.id === report.report.id, "latest report readable");
const bundle = (await call("GET", "/api/ops/export")).json;
ok(bundle.bundle === "mailnex-ops" && !!bundle.overview && Array.isArray(bundle.logs) && noSecrets(bundle),
  "redacted ops export bundle (no secrets, no prospect data)");

// Agent tools
const caps = (await call("GET", "/api/agent/capabilities")).json;
const names = caps.tools.map((t: any) => t.name);
ok(["get_ops_health", "get_ops_metrics", "get_ops_alerts", "get_backup_status",
  "get_version_and_updates", "where_should_mailnex_run"].every((n) => caps.byTier.read.includes(n))
  && ["take_metrics_snapshot", "evaluate_ops_alerts", "prune_ops_rows", "request_backup"]
    .every((n) => caps.byTier.confirm.includes(n)),
  "agent ops tools with tiers (actions are approval cards)", `${caps.tools.length} tools`);
ok(!names.some((n: string) => /restart_worker|shell|exec_command|read_log_file|set_ops_threshold/.test(n)),
  "no agent restart/shell/file-tail/threshold tool exists");
const { executeTool } = await import("../packages/core/src/index.ts");
const readTool = await executeTool("get_ops_health", {});
ok(readTool.status === "done" && !!readTool.result?.state && Array.isArray(readTool.result.unmeasured),
  "agent get_ops_health runs on real numbers", readTool.result?.state);
const confirmTool = await executeTool("prune_ops_rows", { dryRun: false });
ok(confirmTool.status === "awaiting_approval" && !!confirmTool.approvalId,
  "agent prune stops at an approval card");
if (confirmTool.approvalId)
  await call("POST", `/api/agent/approvals/${confirmTool.approvalId}/reject`, {});

// Morning brief carries ops
const brief = (await call("POST", "/api/agent/briefs", { kind: "morning", force: true })).json;
ok(Array.isArray(brief.brief?.data?.opsWarnings) && /Box health/.test(brief.brief.body),
  "morning brief includes ops warnings");

console.log(`\nWave 8 backend smoke: ${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
