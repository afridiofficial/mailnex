// Wave 8 ops API: monitoring, metrics, alerts, safe actions. Everything
// here is behind the login hook (phase.ts); the only public health surface
// is the deliberately boring GET /health in index.ts. The API never shells
// out: backups are queued request rows, worker restart is a supervised-only
// Redis signal, and exports/logs are redacted in the service layer.
import { ALERT_RULES, acknowledgeAlert, certificateStatus, domainErrorOf, evaluateAlerts,
  generateWeeklyOpsReport, getOpsConfig, latestWeeklyOpsReport, listAlerts, listOpsJobs,
  mailnexVersion, metricsSeries, opsBackupStatus, opsExportBundle, opsLogs, opsOverview,
  pruneOps, recordError, requestBackup, restartWorker, saveOpsConfig,
  takeMetricsSnapshot, updateOpsJob, whereToRun } from "@ces/core";
import { transactionalStatus } from "@ces/email";

// Pilot pattern: known domain errors keep their status/message; anything
// unexpected is rethrown so index.ts answers a plain 500 and records it —
// DB/file error text never reaches a client as a 400. Domain 5xx (e.g. the
// deliberate 503s) still record here, as before.
const wrap = (fn: (req: any, reply: any) => Promise<any>) => async (req: any, reply: any) => {
  try { return await fn(req, reply); }
  catch (e: any) {
    const d = domainErrorOf(e);
    if (!d) throw e;
    if (d.status >= 500) await recordError("api", d.message, { path: String(req.url).split("?")[0], code: d.code }).catch(() => {});
    return reply.code(d.status).send({ error: d.message, code: d.code,
      ...(d.checklist !== undefined ? { checklist: d.checklist } : {}) });
  }
};

export async function registerWave8(app: any) {
  // ---- monitoring (private, detailed) ----
  // transactionalMail rides along at the API layer (@ces/email owns the
  // provider rules; core must not depend on it): booking mail being
  // unconfigured is an ops fact, visible BEFORE a booker discovers it.
  const overview = async () => ({ ...(await opsOverview()), transactionalMail: transactionalStatus() });
  app.get("/api/ops/overview", wrap(overview));
  app.get("/api/ops/health", wrap(overview)); // same truth, friendlier name
  app.get("/api/ops/version", wrap(async () => mailnexVersion()));
  app.get("/api/ops/backups", wrap(async () => opsBackupStatus()));
  app.get("/api/ops/certificate", wrap(async (req) =>
    certificateStatus(await getOpsConfig(), { fresh: req.query.fresh === "1" })));
  app.get("/api/ops/security", wrap(async () => {
    const o = await opsOverview();
    return { at: o.at, demo: o.demo, sendingMode: o.sendingMode, install: o.install,
      environment: o.environment, ...o.security, transactionalMail: transactionalStatus(),
      rateLimits: { globalPerMinutePerIp: 1200, authPublicBookingPerMinute: 60,
        loginLockout: "5 failures → 15 minutes", agentChat: "per-minute guard in the agent route",
        note: "In-process counters: right for one box and one operator. Forwarded headers are believed only from the trustProxy peers named above (default loopback + private network), and CF-Connecting-IP only with TRUST_CF_CONNECTING_IP=true — so a direct caller cannot forge a fresh identity per request." },
      auditRetention: { days: o.config.auditRetentionDays, prunable: false,
        note: "events + automation_actions are append-only by Postgres trigger. Retention is config + an archive decision, never a DELETE." } };
  }));
  app.get("/api/ops/where-to-run", wrap(async () => whereToRun()));
  app.get("/api/ops/logs", wrap(async (req) => opsLogs({ source: req.query.source,
    limit: Number(req.query.limit) || 100, q: req.query.q })));

  // ---- metrics ----
  app.get("/api/ops/metrics", wrap(async (req) => metricsSeries({
    hours: Number(req.query.hours) || undefined, days: Number(req.query.days) || undefined,
    limit: Number(req.query.limit) || undefined })));
  app.post("/api/ops/metrics/snapshot", wrap(async () => takeMetricsSnapshot("api", "owner")));

  // ---- alerts + rules config ----
  app.get("/api/ops/alert-rules", wrap(async () => ({ rules: ALERT_RULES, config: await getOpsConfig(),
    note: "Thresholds are ops tuning, clamped on save. No send gate, cap or safety floor reads them. Unmeasured rules neither fire nor pass." })));
  app.patch("/api/ops/alert-rules", wrap(async (req) => saveOpsConfig(req.body?.config ?? req.body ?? {}, "owner")));
  app.get("/api/ops/config", wrap(async () => ({ config: await getOpsConfig() })));
  app.patch("/api/ops/config", wrap(async (req) => saveOpsConfig(req.body?.config ?? req.body ?? {}, "owner")));
  app.get("/api/ops/alerts", wrap(async (req) => listAlerts({ status: req.query.status ?? "active",
    limit: Number(req.query.limit) || 100 })));
  app.post("/api/ops/alerts/evaluate", wrap(async () => evaluateAlerts("owner")));
  app.patch("/api/ops/alerts/:id/acknowledge", wrap(async (req) =>
    acknowledgeAlert(req.params.id, "owner", req.body?.acknowledged !== false)));

  // ---- weekly ops report (stored, in-app only) ----
  app.get("/api/ops/reports/weekly", wrap(async () => latestWeeklyOpsReport()));
  app.post("/api/ops/reports/weekly", wrap(async (req) =>
    generateWeeklyOpsReport("owner", { force: req.body?.force === true })));

  // ---- safe actions ----
  app.post("/api/ops/actions/prune", wrap(async (req) => pruneOps({ confirm: req.body?.confirm === true }, "owner")));
  app.post("/api/ops/actions/backup-request", wrap(async (req) => requestBackup("owner", req.body?.note)));
  app.post("/api/ops/actions/restart-worker", wrap(async (req) =>
    restartWorker({ confirm: req.body?.confirm === true }, "owner")));
  app.get("/api/ops/jobs", wrap(async (req) => listOpsJobs(Number(req.query.limit) || 50)));
  app.patch("/api/ops/jobs/:id", wrap(async (req) => updateOpsJob(req.params.id, req.body ?? {}, "owner")));
  app.get("/api/ops/export", wrap(async (req, reply) => {
    const bundle = await opsExportBundle("owner");
    if (req.query.download === "1")
      return reply.header("content-type", "application/json; charset=utf-8")
        .header("content-disposition", `attachment; filename="mailnex-ops-${new Date().toISOString().slice(0, 10)}.json"`)
        .send(JSON.stringify(bundle, null, 2));
    return bundle;
  }));
}
