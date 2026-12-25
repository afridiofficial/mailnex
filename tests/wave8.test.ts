// Wave 8 ops unit tests: alert rules (firing vs unmeasured vs demo honesty),
// dedupe/cooldown, log redaction, retention boundaries, cookie/security
// posture, certificate/backup/update verdicts, weekly report wording.
import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_OPS_CONFIG, alertNotificationDecision, backupVerdict,
  certificateVerdict, compareVersions, cookieSecure, evaluateAlertRules,
  humanBytes, opsConfig, percentUsed, redactLogDeep, redactLogText,
  retentionPlan, securityPosture, tlsHostVerdict, updateVerdict,
  weeklyOpsReportText, type OpsSignals } from "../packages/core/src/wave8-pure.ts";
import { alertChannelEventsForPatch } from "../packages/core/src/wave7-pure.ts";
import { cachedDateTimeFormat, tzDayKey } from "../packages/core/src/analytics.ts";

const NOW = new Date("2026-12-12T06:00:00Z");
const healthy = (patch: Partial<OpsSignals> = {}): OpsSignals => ({
  now: NOW, demo: false, dbOk: true, redisOk: true,
  workerHeartbeatAt: new Date(+NOW - 30e3).toISOString(),
  queues: [{ name: "sender", waiting: 3, active: 1, failed: 0 }],
  deadLetters24h: 0, deadLettersTotal: 2, outboxPending: 0, outboxOldestAt: null,
  diskUsedPercent: 41, memoryUsedPercent: 55, errors1h: 0, errors24h: 1,
  bounce: { sent24h: 120, bounces24h: 1, spike: false, measured: true },
  disconnectedMailboxes: [], backup: { state: "ok", ageHours: 5, latestAt: NOW.toISOString() },
  certificate: { state: "ok", daysLeft: 60, host: "app.example.com" },
  securityWarnings: [], ...patch });

test("healthy box: nothing fires, nothing unmeasured, state ok", () => {
  const r = evaluateAlertRules(healthy());
  assert.deepEqual(r.firing, []); assert.deepEqual(r.unmeasured, []); assert.equal(r.state, "ok");
});

test("db/redis/worker: criticals, and Redis down makes the worker unmeasured, not stale-guessed", () => {
  const db = evaluateAlertRules(healthy({ dbOk: false }));
  assert.equal(db.firing[0].ruleId, "db_down"); assert.equal(db.state, "critical");
  const redis = evaluateAlertRules(healthy({ redisOk: false, workerHeartbeatAt: null }));
  assert.ok(redis.firing.some((f) => f.ruleId === "redis_down"));
  assert.ok(!redis.firing.some((f) => f.ruleId === "worker_stale"), "cannot see the heartbeat = do not invent its state");
  assert.ok(redis.unmeasured.some((u) => u.startsWith("worker_stale")));
  const missing = evaluateAlertRules(healthy({ workerHeartbeatAt: null }));
  assert.match(missing.firing[0].message, /No worker heartbeat/);
  const stale = evaluateAlertRules(healthy({ workerHeartbeatAt: new Date(+NOW - 20 * 60e3).toISOString() }));
  assert.equal(stale.firing[0].severity, "critical"); assert.match(stale.firing[0].message, /20 min/);
  assert.ok(stale.firing[0].runbook.length > 20, "every alert carries a runbook");
});

test("queues, dead letters, outbox, disk, memory, errors cross stated lines only", () => {
  const r = evaluateAlertRules(healthy({
    queues: [{ name: "sender", waiting: 500 }, { name: "audit", waiting: null }],
    deadLetters24h: 6, outboxPending: 4, outboxOldestAt: new Date(+NOW - 45 * 60e3).toISOString(),
    diskUsedPercent: 95, memoryUsedPercent: 93, errors1h: 25, errors24h: 40 }));
  const by = Object.fromEntries(r.firing.map((f) => [f.ruleId, f]));
  assert.equal(by.dead_letters.severity, "critical", "5+ dead letters escalates");
  assert.equal(by.disk_low.severity, "critical");
  assert.equal(by.queue_backlog.fingerprint, "queue_backlog:sender", "per-queue fingerprint dedupes per queue");
  assert.ok(by.outbox_stuck && by.memory_high && by.error_rate);
  assert.ok(r.unmeasured.includes("queue audit"));
  assert.equal(evaluateAlertRules(healthy({ diskUsedPercent: 79.9 })).firing.length, 0);
  assert.equal(evaluateAlertRules(healthy({ diskUsedPercent: 85 })).firing[0].severity, "warning");
  // a fresh outbox row is the relay's normal 5 seconds, not an incident
  assert.equal(evaluateAlertRules(healthy({ outboxPending: 2,
    outboxOldestAt: new Date(+NOW - 60e3).toISOString() })).firing.length, 0);
});

test("demo honesty: bounces unmeasured, probe mailboxes info, missing backup info not a page", () => {
  const r = evaluateAlertRules(healthy({ demo: true,
    bounce: { sent24h: 500, bounces24h: 50, spike: false, measured: false },
    disconnectedMailboxes: [{ email: "probe@demo.test", status: "disconnected" }],
    backup: { state: "none" }, certificate: { state: "unavailable_demo", host: null } }));
  assert.ok(!r.firing.some((f) => f.ruleId === "bounce_spike"));
  assert.ok(r.unmeasured.some((u) => u.startsWith("bounce_spike")));
  assert.ok(r.unmeasured.some((u) => u.startsWith("cert_expiry")));
  assert.ok(r.firing.every((f) => f.severity === "info"), JSON.stringify(r.firing));
  assert.equal(r.state, "ok", "info never paints the box red");
  const live = evaluateAlertRules(healthy({
    bounce: { sent24h: 100, bounces24h: 9, spike: true, measured: true },
    disconnectedMailboxes: [{ email: "a@brand.example", status: "disconnected" }],
    backup: { state: "none" } }));
  assert.equal(live.firing.find((f) => f.ruleId === "bounce_spike")?.severity, "critical");
  assert.equal(live.firing.find((f) => f.ruleId === "backup_stale")?.severity, "critical");
  assert.equal(live.firing.find((f) => f.ruleId === "mailbox_disconnected")?.severity, "warning");
});

test("backup stale, cert expiry and security warnings; unknown backup is unmeasured", () => {
  const r = evaluateAlertRules(healthy({ backup: { state: "stale", ageHours: 90 },
    certificate: { state: "expiring", daysLeft: 3, host: "app.example.com" },
    securityWarnings: [{ id: "2fa_off_public", severity: "warning", message: "2FA off." }] }));
  assert.equal(r.firing.find((f) => f.ruleId === "cert_expiry")?.severity, "critical", "inside 7 days");
  assert.ok(r.firing.some((f) => f.fingerprint === "security_posture:2fa_off_public"));
  const unknown = evaluateAlertRules(healthy({ backup: { state: "unknown" } }));
  assert.ok(!unknown.firing.length && unknown.unmeasured.some((u) => u.startsWith("backup_stale")),
    "unreadable directory must not resolve or fire a backup alert");
});

test("cooldown/dedupe decision: new, quiet, due, escalated, acknowledged", () => {
  assert.deepEqual(alertNotificationDecision({ existing: null, severity: "warning", now: NOW }),
    { notify: true, reason: "new" });
  const existing = { severity: "warning", lastNotifiedAt: new Date(+NOW - 3600e3).toISOString() };
  assert.equal(alertNotificationDecision({ existing, severity: "warning", now: NOW, cooldownHours: 6 }).reason, "cooldown");
  assert.equal(alertNotificationDecision({ existing: { ...existing, lastNotifiedAt: new Date(+NOW - 7 * 3600e3).toISOString() },
    severity: "warning", now: NOW, cooldownHours: 6 }).reason, "cooldown_passed");
  assert.equal(alertNotificationDecision({ existing, severity: "critical", now: NOW }).reason, "escalated",
    "escalation breaks the cooldown");
  assert.equal(alertNotificationDecision({ existing: { ...existing, acknowledgedAt: NOW.toISOString(),
    lastNotifiedAt: new Date(+NOW - 99 * 3600e3).toISOString() }, severity: "warning", now: NOW }).reason, "acknowledged");
  assert.equal(alertNotificationDecision({ existing: { severity: "info", lastNotifiedAt: null },
    severity: "info", now: NOW }).reason, "never_notified");
});

test("log redaction: connection strings, tokens, cookies, webhook URLs, keys, JWTs", () => {
  const dirty = [
    "connect postgres://mailnex:hunter2@db.internal:5432/mailnex failed",
    "redis://:s3cret@127.0.0.1:6379/0 refused",
    "GET /api/public/unsubscribe/AbC123xYz987tokenvalue 200",
    "GET /a/AbC123xYz987tokenvalue and /t/abcDEF123/xyz789SIG",
    "ces_session=supersecretvalue; Path=/",
    "key mnx_1234567890abcdef used",
    "post https://discord.com/api/webhooks/123/abcdefSECRET",
    "https://api.telegram.org/bot123456:ABC-SECRET/sendMessage",
    "jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signaturepart",
    "callback?token=abc123secret&next=/ops",
    "password=hunter2 api_key=sk-live-1234567890abcdefghij",
  ].join("\n");
  const clean = redactLogText(dirty);
  for (const secret of ["hunter2", "s3cret", "AbC123xYz987tokenvalue", "supersecretvalue",
    "mnx_1234567890abcdef", "abcdefSECRET", "ABC-SECRET", "abc123secret", "eyJhbGci"])
    assert.ok(!clean.includes(secret), `leaked: ${secret}\n${clean}`);
  assert.match(clean, /postgres:\/\/\[redacted\]/);
  assert.match(clean, /next=\/ops/, "non-secret context survives");
  const deep = redactLogDeep({ passwordHash: "abc:def", nested: { apiKey: "xyz", count: 3 },
    message: "postgres://u:p@h/db", list: ["ces_session=zzz"] });
  assert.equal(deep.passwordHash, "[redacted]"); assert.equal(deep.nested.apiKey, "[redacted]");
  assert.equal(deep.nested.count, 3); assert.ok(!JSON.stringify(deep).includes("zzz"));
});

test("versions and update verdicts without phoning home", () => {
  assert.equal(compareVersions("0.7.0", "0.8.0"), -1);
  assert.equal(compareVersions("v0.8.0", "0.8.0"), 0);
  assert.equal(compareVersions("0.8.0", "0.8.0-dev"), 1);
  assert.equal(compareVersions("banana", "0.8.0"), null);
  assert.equal(updateVerdict("0.7.0", "0.8.0", "env").state, "update_available");
  assert.equal(updateVerdict("0.8.0", "0.8.0", "env").state, "current");
  assert.equal(updateVerdict("0.7.0", null, null).state, "not_configured");
  assert.match(updateVerdict("0.7.0", null, null).note, /never checks the internet/);
  assert.equal(updateVerdict(null, "0.8.0", "env").state, "unknown");
});

test("certificate verdicts + hostname line", () => {
  assert.equal(certificateVerdict({ demo: true, host: "app.example.com" }).state, "unavailable_demo");
  assert.equal(certificateVerdict({}).state, "not_configured");
  assert.equal(certificateVerdict({ host: "app.example.com", error: "ECONNREFUSED" }).state, "unreachable");
  assert.equal(certificateVerdict({ host: "app.example.com", now: NOW,
    validTo: new Date(+NOW + 60 * 86400e3) }).state, "ok");
  assert.equal(certificateVerdict({ host: "app.example.com", now: NOW,
    validTo: new Date(+NOW + 5 * 86400e3) }).daysLeft, 5);
  assert.equal(certificateVerdict({ host: "app.example.com", now: NOW,
    validTo: new Date(+NOW - 86400e3) }).state, "expired");
  assert.equal(tlsHostVerdict("App.MailNex-Demo.dev").host, "app.mailnex-demo.dev");
  for (const bad of ["127.0.0.1", "192.168.1.5", "localhost", "box.local", "demo.test", "not a host", ""])
    assert.equal(tlsHostVerdict(bad).ok, false, bad);
});

test("backup verdicts: unknown vs none vs 0-byte vs stale vs ok", () => {
  assert.equal(backupVerdict({ readable: false }).state, "unknown");
  assert.equal(backupVerdict({ readable: true, files: [] }).state, "none");
  const f = (hoursAgo: number, bytes = 5000) => [{ file: "b.dump", bytes,
    at: new Date(+NOW - hoursAgo * 3600e3).toISOString() }];
  assert.equal(backupVerdict({ readable: true, files: f(1, 0), now: NOW }).state, "suspicious");
  assert.equal(backupVerdict({ readable: true, files: f(1, 331), now: NOW }).state, "suspicious", "stub-sized is not fresh (seen in v8 screenshot)");
  assert.equal(backupVerdict({ readable: true, files: f(100), now: NOW, staleHours: 36 }).state, "stale");
  const ok = backupVerdict({ readable: true, files: [...f(100), ...f(2)], now: NOW });
  assert.equal(ok.state, "ok"); assert.equal(ok.ageHours, 2, "newest wins regardless of listing order");
  assert.match(ok.note, /restore drill/);
});

test("cookie Secure decision and security posture warnings", () => {
  assert.equal(cookieSecure({}, undefined), false, "loopback demo stays usable");
  assert.equal(cookieSecure({ PUBLIC_URL: "https://app.example.com" }), true);
  assert.equal(cookieSecure({ NODE_ENV: "production" }), true);
  assert.equal(cookieSecure({ NODE_ENV: "production", PUBLIC_URL: "http://127.0.0.1:53000" }), false);
  assert.equal(cookieSecure({ COOKIE_SECURE: "false", PUBLIC_URL: "https://x.example.com" }), false,
    "explicit operator choice wins");
  assert.equal(cookieSecure({}, "https"), true);

  const pub = securityPosture({ demo: false, sendingMode: "pilot", publicUrl: "https://app.example.com",
    authRequired: true, twoFactorEnabled: false, cookieSecureNow: true, appSecretSet: true,
    externalSendingEnabled: false, webOriginSet: true });
  assert.ok(pub.warnings.some((w) => w.id === "2fa_off_public"), "2FA warning before public use");
  assert.equal(pub.public, true);
  const open = securityPosture({ demo: false, sendingMode: "pilot", publicUrl: "http://app.example.com",
    authRequired: false, twoFactorEnabled: false, cookieSecureNow: false, appSecretSet: false,
    externalSendingEnabled: false });
  assert.ok(open.warnings.some((w) => w.id === "auth_off_public" && w.severity === "critical"));
  assert.ok(open.warnings.some((w) => w.id === "public_http" && w.severity === "critical"));
  const demoBox = securityPosture({ demo: true, sendingMode: "demo", publicUrl: null,
    authRequired: true, twoFactorEnabled: false, cookieSecureNow: false, appSecretSet: true,
    externalSendingEnabled: false });
  assert.deepEqual(demoBox.warnings, [], "loopback demo is not scolded for missing production walls");
  assert.ok(demoBox.controls.some((c) => c.id === "rate_limits" && /lockout/.test(c.label)));
});

test("config clamps, retention never touches audit, byte maths", () => {
  const c = opsConfig({ diskWarnPercent: 5, alertCooldownHours: 99999, metricsRetentionDays: "30",
    diskCriticalPercent: 60, nonsense: 1, workerStaleMinutes: Number.NaN });
  assert.equal(c.diskWarnPercent, 50); assert.equal(c.alertCooldownHours, 24 * 14);
  assert.equal(c.metricsRetentionDays, 30);
  assert.equal(c.workerStaleMinutes, DEFAULT_OPS_CONFIG.workerStaleMinutes);
  assert.ok(c.diskCriticalPercent >= c.diskWarnPercent);
  const plan = retentionPlan(DEFAULT_OPS_CONFIG, NOW);
  assert.equal(plan.audit.prunable, false);
  assert.ok(plan.neverPruned.includes("suppressions") && plan.neverPruned.includes("automation_actions"));
  assert.equal(plan.metricsSnapshotsBefore, new Date(+NOW - 90 * 86400e3).toISOString());
  assert.equal(percentUsed(1000, 250), 75); assert.equal(percentUsed(0, 0), null);
  assert.equal(humanBytes(1536), "1.5 KB"); assert.equal(humanBytes(null), null);
});

test("weekly ops report: thin history said plainly, critical beats everything", () => {
  const base = { weekOf: "2026-12-12", demo: true, version: "0.7.0", snapshots: 3,
    diskFirst: 40, diskLast: 41, memoryMax: 60, dbBytesFirst: 10e6, dbBytesLast: 11e6,
    queueMax: 4, errors: 2, deadLetters: 0, coldSent: 30, alertsOpened: 1, alertsResolved: 1,
    alertsActive: [], backupState: "ok", backupAgeHours: 4, certState: "unavailable_demo",
    workerStaleSnapshots: 0, updateState: "not_configured" };
  const thin = weeklyOpsReportText(base);
  assert.match(thin.body, /Only 3 metrics snapshot/);
  assert.match(thin.body, /Mailpit — plumbing, not performance/);
  assert.match(thin.body, /Nothing is actively alerting/);
  const bad = weeklyOpsReportText({ ...base, snapshots: 600,
    alertsActive: [{ severity: "critical", title: "Worker heartbeat missing" }] });
  assert.match(bad.body, /600 metrics snapshots/);
  assert.match(bad.body, /critical alert above, before any feature/);
  assert.match(bad.note, /nothing was emailed/);
});

test("alert channel PATCH without events keeps opt-ins (wave 8 integration bug)", () => {
  const old = ["ops_alert", "positive_reply"];
  assert.deepEqual(alertChannelEventsForPatch({ label: "renamed" }, old), old, "absent events = untouched");
  assert.deepEqual(alertChannelEventsForPatch({ active: false, events: undefined }, old), old);
  assert.deepEqual(alertChannelEventsForPatch({ events: "ops_alert" }, old), old, "non-array is not an opt-in change");
  assert.deepEqual(alertChannelEventsForPatch({ events: [] }, old), old, "empty never silently unsubscribes everything");
  assert.deepEqual(alertChannelEventsForPatch({ events: ["bogus"] }, old), old);
  assert.deepEqual(alertChannelEventsForPatch({ events: ["booking_created", "booking_created", "bogus"] }, old),
    ["booking_created"], "a real array replaces, deduped and filtered");
});

test("Intl formatters are cached, never per-row (Wave 8 load-test 5 GB RSS find)", () => {
  assert.equal(cachedDateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }),
    cachedDateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }), "same instance");
  assert.notEqual(cachedDateTimeFormat("en-CA", { timeZone: "UTC" }),
    cachedDateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }));
  assert.equal(tzDayKey(new Date("2026-12-11T19:30:00Z")), "2026-12-12", "Dhaka day still correct");
});
