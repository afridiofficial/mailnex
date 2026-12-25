// Wave 7 API: onboarding/help, list superpowers, manual touches, copy lab,
// clients+money lite, integrations, audit pro, scoped personal API (/api/v1).
// Auth: login (phase.ts) except GET /api/public/invoice/:token (hashed token),
// /api/v1/* (own scoped key auth) and the Google callback (hashed state).
// Contract: docs/API-WAVE7-NOTES.md.
import { desc, eq } from "drizzle-orm";
import { caseStudies, db, leads, pagespeedRuns, projects, carePlans, competitorComparisons } from "@ces/db";
import { config } from "@ces/shared";
import { IMPORT_PRESETS, PilotError, analyseCopy, auditCard, auditDiffById, auditHistory,
  authenticateApiKey, bounceSpikeCheck, caseStudyDraft, competitorComparison, copyCoach,
  createApiKey, createClient, createTouch, dataQuality, decideCaseStudy, decideDedupe,
  deleteAlertChannel, deleteCopy, deleteSegment, deleteWebhook, deliverWebhooks, dismissOnboarding,
  dismissTip, domainErrorOf, emitWebhook, enrichLead, generateLoomScript, googleBusy, googleCallback,
  googleCalendarOAuthStatus, googleConnectUrl, googleDisconnect, googlePushBooking, helpArticle,
  helpList, importGoogleSheet, importPreview, importSuppressions, integrationStatus, listAlertChannels,
  listApiKeys, listClients, listCopy, listDedupe, listInvoices, listProof, listSegments,
  listTouches, listWebhooks, markInvoice, mustId, onboardingState, pagespeed, publicInvoice,
  recordError, rememberMapping, revenueSummary, revokeApiKey, saveAlertChannel, saveCarePlan,
  saveCopy, saveInvoice, saveProject, saveProof, saveSegment, saveWebhook, scanDedupe, sendAlert,
  sendInvoice, setAuditVideo, subjectTest, suppressionCsv, testWebhook, touchReminders,
  updateClient, updateOnboardingStep, updateTouch } from "@ces/core";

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

export async function registerWave7(app: any) {
  // ---- 1 onboarding + help ----
  app.get("/api/onboarding", wrap(async () => onboardingState()));
  app.post("/api/onboarding/steps/:step", wrap(async (req) => updateOnboardingStep(req.params.step, req.body ?? {})));
  app.post("/api/onboarding/dismiss", wrap(async (req) => dismissOnboarding(req.body?.dismissed !== false)));
  app.get("/api/help", wrap(async (req) => helpList({ q: req.query.q, category: req.query.category })));
  app.get("/api/help/:slug", wrap(async (req) => helpArticle(req.params.slug)));
  app.post("/api/help/tips/:id/dismiss", wrap(async (req) => dismissTip(req.params.id, req.body?.dismissed !== false)));

  // ---- 2 list superpowers ----
  app.get("/api/lists/presets", async () => ({ presets: IMPORT_PRESETS.map(({ id, label, note, columns }) =>
      ({ id, label, note, columns })),
    boundary: "File upload only — header shapes of exports the owner made. No Apollo/Hunter/Clay/Instantly login, API, scraping or data buying in MailNex." }));
  app.post("/api/lists/preview", wrap(async (req) => importPreview(req.body ?? {})));
  app.post("/api/lists/mapping-memory", wrap(async (req) => rememberMapping(req.body ?? {})));
  app.post("/api/lists/google-sheet", wrap(async (req) => importGoogleSheet(req.body ?? {})));
  app.get("/api/lists/dedupe", wrap(async (req) => ({ suggestions: await listDedupe(req.query.status ?? "pending") })));
  app.post("/api/lists/dedupe/scan", wrap(async (req) => scanDedupe(req.body ?? {})));
  app.post("/api/lists/dedupe/:id/confirm", wrap(async (req) => decideDedupe(req.params.id, "confirm", req.body ?? {})));
  app.post("/api/lists/dedupe/:id/reject", wrap(async (req) => decideDedupe(req.params.id, "reject")));
  app.get("/api/lists/suppressions.csv", wrap(async (_req, reply) => {
    const r = await suppressionCsv();
    return reply.header("content-type", "text/csv; charset=utf-8")
      .header("content-disposition", `attachment; filename="${r.filename}"`).send(r.csv); }));
  app.post("/api/lists/suppressions/import", wrap(async (req) => importSuppressions(req.body ?? {})));
  app.get("/api/lists/segments", wrap(async () => listSegments()));
  app.post("/api/lists/segments", wrap(async (req) => saveSegment(req.body ?? {})));
  app.patch("/api/lists/segments/:id", wrap(async (req) => saveSegment(req.body ?? {}, req.params.id)));
  app.delete("/api/lists/segments/:id", wrap(async (req) => deleteSegment(req.params.id)));
  app.post("/api/lists/leads/:id/enrich", wrap(async (req) => enrichLead(req.params.id)));
  app.get("/api/lists/data-quality", wrap(async () => dataQuality()));

  // ---- 3 manual touches ----
  app.get("/api/touches", wrap(async (req) => listTouches({ status: req.query.status,
    leadId: req.query.leadId, due: req.query.due === "1" })));
  app.post("/api/touches", wrap(async (req) => createTouch(req.body ?? {})));
  app.patch("/api/touches/:id", wrap(async (req) => updateTouch(req.params.id, req.body ?? {})));
  app.post("/api/touches/reminders/run", wrap(async () => touchReminders()));
  app.post("/api/touches/leads/:id/loom-script", wrap(async (req) =>
    generateLoomScript(req.params.id, { save: req.body?.save !== false })));
  app.get("/api/touches/leads/:id/audit-card.svg", wrap(async (req, reply) => {
    const r = await auditCard(req.params.id);
    return reply.header("content-type", "image/svg+xml; charset=utf-8")
      .header("content-security-policy", "default-src 'none'; sandbox").send(r.svg); }));
  app.get("/api/touches/leads/:id/audit-card", wrap(async (req) => auditCard(req.params.id)));

  // ---- 4 copy lab ----
  app.get("/api/copy", wrap(async (req) => listCopy({ kind: req.query.kind, category: req.query.category })));
  app.post("/api/copy", wrap(async (req) => saveCopy(req.body ?? {})));
  app.patch("/api/copy/:id", wrap(async (req) => saveCopy(req.body ?? {}, req.params.id)));
  app.delete("/api/copy/:id", wrap(async (req) => deleteCopy(req.params.id)));
  app.post("/api/copy/analyse", wrap(async (req) => analyseCopy(req.body ?? {})));
  app.post("/api/copy/subject-test", wrap(async (req) => ({
    results: (Array.isArray(req.body?.subjects) ? req.body.subjects : [req.body?.subject ?? ""]).map(subjectTest) })));
  app.post("/api/copy/coach", wrap(async (req) => copyCoach(req.body ?? {})));

  // ---- 5 clients + money lite ----
  app.get("/api/clients", wrap(async () => listClients()));
  app.post("/api/clients", wrap(async (req) => createClient(req.body ?? {})));
  app.patch("/api/clients/:id", wrap(async (req) => updateClient(req.params.id, req.body ?? {})));
  app.get("/api/clients/projects", wrap(async () => ({ projects: await db.select().from(projects).orderBy(desc(projects.createdAt)) })));
  app.post("/api/clients/projects", wrap(async (req) => saveProject(req.body ?? {})));
  app.patch("/api/clients/projects/:id", wrap(async (req) => saveProject(req.body ?? {}, req.params.id)));
  app.get("/api/clients/invoices", wrap(async () => listInvoices()));
  app.post("/api/clients/invoices", wrap(async (req) => saveInvoice(req.body ?? {})));
  app.patch("/api/clients/invoices/:id", wrap(async (req) => saveInvoice(req.body ?? {}, req.params.id)));
  app.post("/api/clients/invoices/:id/send", wrap(async (req) => sendInvoice(req.params.id, req.body ?? {})));
  for (const s of ["paid", "void"] as const)
    app.post(`/api/clients/invoices/:id/${s}`, wrap(async (req) => markInvoice(req.params.id, s, req.body ?? {})));
  app.get("/api/public/invoice/:token", wrap(async (req) => publicInvoice(req.params.token)));
  app.get("/api/clients/care-plans", wrap(async () => ({ carePlans: await db.select().from(carePlans).orderBy(desc(carePlans.createdAt)) })));
  app.post("/api/clients/care-plans", wrap(async (req) => saveCarePlan(req.body ?? {})));
  app.patch("/api/clients/care-plans/:id", wrap(async (req) => saveCarePlan(req.body ?? {}, req.params.id)));
  app.get("/api/clients/revenue", wrap(async () => revenueSummary()));
  app.get("/api/clients/proof", wrap(async () => listProof()));
  app.post("/api/clients/proof", wrap(async (req) => saveProof(req.body ?? {})));
  app.patch("/api/clients/proof/:id", wrap(async (req) => saveProof(req.body ?? {}, req.params.id)));
  app.get("/api/clients/case-studies", wrap(async () => ({ caseStudies: await db.select().from(caseStudies).orderBy(desc(caseStudies.createdAt)) })));
  app.post("/api/clients/projects/:id/case-study", wrap(async (req) => caseStudyDraft(req.params.id)));
  app.patch("/api/clients/case-studies/:id", wrap(async (req) => decideCaseStudy(req.params.id, req.body ?? {})));

  // ---- 6 integrations ----
  app.get("/api/integrations", wrap(async () => integrationStatus()));
  app.get("/api/integrations/api-keys", wrap(async () => listApiKeys()));
  app.post("/api/integrations/api-keys", wrap(async (req) => createApiKey(req.body ?? {})));
  app.post("/api/integrations/api-keys/:id/revoke", wrap(async (req) => revokeApiKey(req.params.id)));
  app.get("/api/integrations/webhooks", wrap(async () => listWebhooks()));
  app.post("/api/integrations/webhooks", wrap(async (req) => saveWebhook(req.body ?? {})));
  app.patch("/api/integrations/webhooks/:id", wrap(async (req) => saveWebhook(req.body ?? {}, req.params.id)));
  app.delete("/api/integrations/webhooks/:id", wrap(async (req) => deleteWebhook(req.params.id)));
  app.post("/api/integrations/webhooks/:id/test", wrap(async (req) => testWebhook(req.params.id)));
  app.post("/api/integrations/webhooks/deliver", wrap(async () => deliverWebhooks()));
  app.post("/api/integrations/webhooks/emit-test", wrap(async (req) =>
    emitWebhook(String(req.body?.event ?? "test"), { hello: "manual test emit", demo: config.sendingMode === "demo" })));
  app.post("/api/integrations/bounce-spike/check", wrap(async () => bounceSpikeCheck()));
  app.get("/api/integrations/alert-channels", wrap(async () => listAlertChannels()));
  app.post("/api/integrations/alert-channels", wrap(async (req) => saveAlertChannel(req.body ?? {})));
  app.patch("/api/integrations/alert-channels/:id", wrap(async (req) => saveAlertChannel(req.body ?? {}, req.params.id)));
  app.delete("/api/integrations/alert-channels/:id", wrap(async (req) => deleteAlertChannel(req.params.id)));
  app.post("/api/integrations/alert-channels/:id/test", wrap(async (req) =>
    sendAlert(req.params.id, String(req.body?.text ?? "MailNex test alert — no prospect data."))));
  app.get("/api/integrations/google", wrap(async () => googleCalendarOAuthStatus()));
  app.get("/api/integrations/google/connect", wrap(async () => googleConnectUrl()));
  app.get("/api/integrations/google/callback", wrap(async (req) =>
    googleCallback({ code: req.query.code, state: req.query.state })));
  app.post("/api/integrations/google/busy", wrap(async (req) => googleBusy(req.body ?? {})));
  app.post("/api/integrations/google/bookings/:id/push", wrap(async (req) => googlePushBooking(req.params.id)));
  app.post("/api/integrations/google/disconnect", wrap(async () => googleDisconnect()));

  // Scoped personal API. Narrow on purpose: reads the owner's own summaries,
  // writes only tasks/filters/suppressions. No sends, no gates, no secrets,
  // no settings — a leaked key cannot email anybody.
  const v1 = (fn: (req: any, key: any) => Promise<any>) => wrap(async (req) => {
    const key = await authenticateApiKey(req.headers.authorization ?? req.headers["x-api-key"] ?? "", req.method);
    return fn(req, key); });
  app.get("/api/v1/me", v1(async (_req, key) => ({ owner: "MailNex Owner", key: key.name,
    scopes: key.scopes, demo: config.sendingMode === "demo",
    endpoints: ["GET /api/v1/me", "GET /api/v1/prospects?limit=", "GET /api/v1/segments",
      "GET /api/v1/touches", "GET /api/v1/revenue", "GET /api/v1/onboarding",
      "POST /api/v1/touches (write)", "POST /api/v1/segments (write)", "POST /api/v1/suppressions (write)"],
    note: "No send endpoint exists here. The gated worker is the only sender in MailNex." })));
  app.get("/api/v1/prospects", v1(async (req) => ({ prospects:
    (await db.select().from(leads).orderBy(desc(leads.icpScore))
      .limit(Math.min(200, Math.max(1, Number(req.query.limit) || 50))))
      .map((l) => ({ id: l.id, email: l.email, firstName: l.firstName, status: l.status,
        score: l.icpScore, country: l.country, listTag: l.listTag, tags: l.tags })) })));
  app.get("/api/v1/segments", v1(async () => listSegments()));
  app.get("/api/v1/touches", v1(async () => listTouches({ status: "open" })));
  app.get("/api/v1/revenue", v1(async () => revenueSummary()));
  app.get("/api/v1/onboarding", v1(async () => onboardingState()));
  app.post("/api/v1/touches", v1(async (req) => createTouch(req.body ?? {}, "api_key")));
  app.post("/api/v1/segments", v1(async (req) => saveSegment(req.body ?? {}, undefined, "api_key")));
  app.post("/api/v1/suppressions", v1(async (req) => {
    const email = String(req.body?.email ?? "").toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new PilotError("A valid email is required.");
    return importSuppressions({ csv: `email,reason,note\n${email},manual,"Added through the personal API"` }, "api_key"); }));

  // ---- 7 audit pro ----
  app.post("/api/audit-pro/pagespeed", wrap(async (req) => pagespeed(req.body ?? {})));
  app.get("/api/audit-pro/pagespeed", wrap(async (req) => ({ runs: await db.select().from(pagespeedRuns)
    .where(req.query.url ? eq(pagespeedRuns.url, String(req.query.url)) : undefined as any)
    .orderBy(desc(pagespeedRuns.fetchedAt)).limit(30) })));
  app.post("/api/audit-pro/competitors", wrap(async (req) => competitorComparison(req.body ?? {})));
  app.get("/api/audit-pro/competitors", wrap(async () => ({ comparisons:
    await db.select().from(competitorComparisons).orderBy(desc(competitorComparisons.createdAt)).limit(20) })));
  app.get("/api/audit-pro/history", wrap(async (req) => auditHistory({ leadId: req.query.leadId, companyId: req.query.companyId })));
  app.get("/api/audit-pro/diff", wrap(async (req) => auditDiffById(mustId(req.query.before, "audit"), mustId(req.query.after, "audit"))));
  app.patch("/api/audit-pro/audits/:id/video", wrap(async (req) => setAuditVideo(req.params.id, req.body ?? {})));
}
