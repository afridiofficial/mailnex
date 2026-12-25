// Wave 6 API: learning, closing, reply intelligence, deliverability lab,
// agent streaming/briefs, booking pro, hardening, reports/exports.
// Auth: phase.ts hook (401) covers everything except /api/public/proposal/*
// (hashed token, leaks only the proposal the owner approved). Contract:
// docs/API-WAVE6-NOTES.md.
import { z } from "zod";
import { and, asc, desc, eq, like, inArray } from "drizzle-orm";
import { agentBriefs, agentConversations, agentMessages, bookings, callNotes, db,
  dmarcReports, dnsSnapshots, errorEvents, leadSuggestions, objectionLibrary, proposals,
  seedAddresses, seedTestResults } from "@ces/db";
import { config, normalizeEmail } from "@ces/shared";
import { ONBOARDING_TEMPLATE, PilotError, approveProposal, assignCampaignVariants, auditLog,
  blocklistCheck, bookingEmbed, bookingIcs, createProposal, decideLeadSuggestion,
  decideProposal, dnsMonitorRun, domainErrorOf, ensureObjectionLibrary, exportRows, extractThreadReferral,
  forecast, generateBrief, generateCallBrief, getCallBrief, getOnboarding, getSettings,
  googleCalendarStatus, importDmarc, inboxIntelligence, learningInsights, listProposals,
  listVariantAssignments, logAction, mailboxRampReview, markNoShow, mustId, operatorProposal,
  parseOooReturn, periodReport, recordError, resumeDueEnrollments, runSeedTest, saveCallNotes,
  saveSettings, seedSummary, spamLint, staleProposalNudges, suggestedReply, toCsv,
  totpDisable, totpEnrolStart, totpEnrolVerify, twoFactorStatus, updateOnboarding,
  updateProposal, viewProposal } from "@ces/core";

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
const demo = () => config.sendingMode === "demo";

export async function registerWave6(app: any) {
  // ---- 1 learning ----
  app.get("/api/learning/insights", wrap(async (req) =>
    learningInsights({ days: Number(req.query.days) || 90, campaignId: req.query.campaignId || undefined })));
  app.get("/api/learning/what-is-working", wrap(async (req) => {
    const r = await learningInsights({ days: Number(req.query.days) || 90 });
    return { whatIsWorking: r.whatIsWorking, overall: r.overall, thresholds: r.thresholds,
      variantComparison: r.variantComparison, demo: r.demo, demoNote: r.demoNote }; }));
  app.post("/api/learning/campaigns/:id/variants", wrap(async (req) =>
    assignCampaignVariants(req.params.id, req.body?.variants)));
  app.get("/api/learning/variants", wrap(async (req) => listVariantAssignments(req.query.campaignId || undefined)));

  // ---- 2 closing ----
  app.get("/api/closing/bookings/:id/brief", wrap(async (req) => getCallBrief(req.params.id)));
  app.post("/api/closing/bookings/:id/brief", wrap(async (req) => generateCallBrief(req.params.id)));
  app.post("/api/closing/bookings/:id/notes", wrap(async (req) =>
    saveCallNotes(req.params.id, req.body?.notes ?? req.body?.rawText ?? "", { createTasks: req.body?.createTasks })));
  app.get("/api/closing/bookings/:id/notes", wrap(async (req) => ({
    notes: await db.select().from(callNotes).where(eq(callNotes.bookingId, mustId(req.params.id, "booking")))
      .orderBy(desc(callNotes.createdAt)) })));
  app.get("/api/closing/proposals", wrap(async () => listProposals()));
  app.post("/api/closing/proposals", wrap(async (req) => createProposal(req.body ?? {})));
  app.get("/api/closing/proposals/:id", wrap(async (req) => {
    const all = await listProposals();
    const p = all.proposals.find((x: any) => x.id === mustId(req.params.id, "proposal"));
    if (!p) throw new PilotError("Proposal not found.", 404, "NOT_FOUND");
    return { proposal: p }; }));
  app.patch("/api/closing/proposals/:id", wrap(async (req) => updateProposal(req.params.id, req.body ?? {})));
  app.post("/api/closing/proposals/:id/approve", wrap(async (req) => approveProposal(req.params.id, req.body ?? {})));
  app.post("/api/closing/proposals/:id/send", wrap(async (req) => sendProposalRoute(req)));
  async function sendProposalRoute(req: any) {
    const { sendProposal } = await import("@ces/core");
    return sendProposal(req.params.id, req.body ?? {});
  }
  app.post("/api/closing/proposals/nudges", wrap(async (req) => staleProposalNudges(Number(req.body?.days) || 3)));
  app.get("/api/public/proposal/:token", wrap(async (req) => viewProposal(req.params.token)));
  for (const d of ["accept", "decline", "question"] as const)
    app.post(`/api/public/proposal/:token/${d}`, wrap(async (req) =>
      decideProposal(req.params.token, d, req.body?.note)));
  app.get("/api/closing/onboarding-template", async () => ({ items: ONBOARDING_TEMPLATE }));
  app.get("/api/closing/deals/:id/onboarding", wrap(async (req) => getOnboarding(req.params.id)));
  app.put("/api/closing/deals/:id/onboarding", wrap(async (req) => updateOnboarding(req.params.id, req.body?.items ?? [])));

  // ---- 3 reply intelligence ----
  app.get("/api/replies/objections", wrap(async () => ({ library: await ensureObjectionLibrary(),
    note: "Editable. Brackets are where only the owner knows the answer; price/complaint tiers never loosen." })));
  app.patch("/api/replies/objections/:key", wrap(async (req) => {
    await ensureObjectionLibrary();
    const b = z.object({ label: z.string().max(160).optional(), guidance: z.string().max(2000).optional(),
      draftTemplate: z.string().max(4000).optional(), active: z.boolean().optional() }).strict().safeParse(req.body);
    if (!b.success) throw new PilotError("Check the objection fields. Approval tier is not editable here.", 400);
    const [r] = await db.update(objectionLibrary).set({ ...b.data, updatedAt: new Date() })
      .where(eq(objectionLibrary.key, req.params.key)).returning();
    if (!r) throw new PilotError("No such objection key.", 404, "NOT_FOUND");
    await logAction("replies.objection_updated", { key: r.key }, "owner");
    return { entry: r }; }));
  app.post("/api/replies/suggested", wrap(async (req) => suggestedReply(req.body ?? {})));
  app.get("/api/replies/intelligence", wrap(async (req) => inboxIntelligence(Number(req.query.limit) || 50)));
  app.get("/api/replies/suggestions", wrap(async () => ({
    suggestions: await db.select().from(leadSuggestions).orderBy(desc(leadSuggestions.createdAt)).limit(100) })));
  app.post("/api/replies/threads/:id/extract-referral", wrap(async (req) => extractThreadReferral(req.params.id)));
  app.post("/api/replies/suggestions/:id/confirm", wrap(async (req) => decideLeadSuggestion(req.params.id, "confirm", req.body ?? {})));
  app.post("/api/replies/suggestions/:id/reject", wrap(async (req) => decideLeadSuggestion(req.params.id, "reject")));
  app.post("/api/replies/ooo/parse", wrap(async (req) => parseOooReturn(String(req.body?.text ?? ""),
    req.body?.now ? new Date(req.body.now) : new Date())));
  app.post("/api/replies/ooo/resume-due", wrap(async () => resumeDueEnrollments()));

  // ---- 4 deliverability lab ----
  app.get("/api/lab/seeds", wrap(async () => seedSummary()));
  app.post("/api/lab/seeds", wrap(async (req) => {
    const b = z.object({ email: z.string().email(), provider: z.string().max(40).default("other"),
      label: z.string().max(120).optional() }).safeParse(req.body);
    if (!b.success) throw new PilotError("Give a seed address you own and its provider.", 400);
    const [r] = await db.insert(seedAddresses).values({ ...b.data, email: normalizeEmail(b.data.email) })
      .onConflictDoNothing().returning();
    return { seed: r ?? null, duplicate: !r, note: "Seeds are addresses the owner owns. Never a stranger, never a bought list." }; }));
  app.patch("/api/lab/seeds/:id", wrap(async (req) => {
    const [r] = await db.update(seedAddresses).set({ active: req.body?.active !== false,
      ...(req.body?.provider ? { provider: String(req.body.provider).slice(0, 40) } : {}),
      ...(req.body?.label !== undefined ? { label: req.body.label } : {}) })
      .where(eq(seedAddresses.id, mustId(req.params.id, "seed"))).returning();
    if (!r) throw new PilotError("Seed not found.", 404, "NOT_FOUND"); return { seed: r }; }));
  app.delete("/api/lab/seeds/:id", wrap(async (req) => {
    const r = await db.delete(seedAddresses).where(eq(seedAddresses.id, mustId(req.params.id, "seed"))).returning();
    return { deleted: r.length > 0 }; }));
  app.post("/api/lab/seed-tests", wrap(async (req) => runSeedTest(req.body ?? {})));
  app.patch("/api/lab/seed-results/:id", wrap(async (req) => {
    const placement = String(req.body?.placement ?? "");
    if (!["inbox", "spam", "promotions", "missing", "unknown"].includes(placement))
      throw new PilotError("Placement: inbox, spam, promotions, missing or unknown.", 400);
    const [r] = await db.update(seedTestResults).set({ placement, recordedAt: new Date(),
      detail: req.body?.detail ? String(req.body.detail).slice(0, 500) : undefined })
      .where(eq(seedTestResults.id, mustId(req.params.id, "seed result"))).returning();
    if (!r) throw new PilotError("Seed result not found.", 404, "NOT_FOUND");
    return { result: r, note: "Manual placement by the owner — the only kind MailNex trusts." }; }));
  app.get("/api/lab/dns", wrap(async () => ({
    snapshots: await db.select().from(dnsSnapshots).orderBy(desc(dnsSnapshots.createdAt)).limit(40) })));
  app.post("/api/lab/dns/run", wrap(async (req) => dnsMonitorRun(req.body ?? {})));
  app.get("/api/lab/dmarc", wrap(async () => ({
    reports: await db.select().from(dmarcReports).orderBy(desc(dmarcReports.createdAt)).limit(30),
    note: "Upload aggregate XML/.gz/.zip from your rua mailbox. No mailbox is read automatically." })));
  app.post("/api/lab/dmarc", wrap(async (req) => {
    const filename = String(req.body?.filename ?? "report.xml").slice(0, 200);
    const buf = req.body?.base64 ? Buffer.from(String(req.body.base64), "base64")
      : Buffer.from(String(req.body?.xml ?? ""), "utf8");
    if (!buf.length) throw new PilotError("Send {filename, base64} or {xml}.", 400);
    if (buf.length > 5 * 1024 * 1024) throw new PilotError("Report over 5 MB — refused.", 413, "TOO_LARGE");
    return importDmarc(buf, filename); }));
  app.post("/api/lab/blocklist", wrap(async (req) => blocklistCheck(String(req.body?.domain ?? ""), { force: req.body?.force })));
  app.post("/api/lab/spam-lint", wrap(async (req) => spamLint({ subject: String(req.body?.subject ?? ""),
    body: String(req.body?.body ?? ""), html: req.body?.html })));
  app.get("/api/lab/mailboxes/:id/ramp-review", wrap(async (req) => mailboxRampReview(req.params.id)));
  app.post("/api/lab/mailboxes/:id/ramp-apply", wrap(async (req) => mailboxRampReview(req.params.id, { apply: true })));

  // ---- 5 agent: SSE, language, briefs, search/export ----
  app.post("/api/agent/conversations/:id/messages/stream", async (req: any, reply: any) => {
    // One gated turn through the EXISTING route (tools, approvals, budget,
    // redaction, storage), then SSE: status -> tool/approval events -> text
    // deltas -> done. Mock and live behave identically; the provider token
    // streamer exists in @ces/ai (untested live) but a tool loop is never
    // shown to the owner before its approvals exist. Said plainly in the stream.
    const res = await app.inject({ method: "POST",
      url: `/api/agent/conversations/${req.params.id}/messages`,
      headers: { "content-type": "application/json", cookie: req.headers.cookie ?? "",
        authorization: req.headers.authorization ?? "" },
      payload: { content: String(req.body?.content ?? "") } });
    let data: any = {}; try { data = JSON.parse(res.body); } catch {}
    reply.raw.writeHead(res.statusCode >= 400 ? res.statusCode : 200, {
      "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive",
      "x-accel-buffering": "no" });
    const send = (event: string, value: any) =>
      reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(value)}\n\n`);
    if (res.statusCode >= 400) { send("error", { error: data.error ?? "Chat failed.", status: res.statusCode }); return reply.raw.end(); }
    send("status", { state: "turn_complete_streaming", provider: data.provider, model: data.model,
      streamMode: "gated_turn_then_chunks",
      note: "Tools/approvals/budget finished before text streams. Provider token streaming is code-complete and untested live (no key); it is not faked here." });
    for (const card of data.toolCards ?? [])
      send(card.status === "awaiting_approval" ? "approval" : "tool", card);
    for (const a of data.approvals ?? []) send("approval_pending", a);
    const text = String(data.message?.content ?? "");
    for (const chunk of text.match(/[\s\S]{1,90}(?:\s|$)/g) ?? [text]) {
      send("delta", { text: chunk });
      await new Promise((r) => setTimeout(r, 8));
    }
    send("done", { conversation: data.conversation, message: data.message, toolCards: data.toolCards,
      approvals: data.approvals, usage: data.usage, provider: data.provider, model: data.model,
      live: data.live, demo: data.demo, fallback: "POST /api/agent/conversations/:id/messages" });
    return reply.raw.end();
  });
  app.get("/api/agent/preferences", wrap(async () => { const s = await getSettings();
    return { language: s.wave6.agentLanguage, morningBrief: s.wave6.morningBrief,
      note: "en / bn / mixed for chat and briefs. Prospect email is never auto-translated. Voice input is UI (Part B)." }; }));
  app.patch("/api/agent/preferences", wrap(async (req) => {
    const b = z.object({ language: z.enum(["en", "bn", "mixed"]).optional(),
      morningBrief: z.object({ enabled: z.boolean().optional(),
        time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(), emailDemo: z.boolean().optional() }).optional() })
      .strict().safeParse(req.body);
    if (!b.success) throw new PilotError("language: en, bn or mixed.", 400);
    const current = await getSettings();
    const s = await saveSettings({ wave6: { ...(b.data.language ? { agentLanguage: b.data.language } : {}),
      morningBrief: { ...current.wave6.morningBrief, ...(b.data.morningBrief ?? {}) } } });
    return { language: s.wave6.agentLanguage, morningBrief: s.wave6.morningBrief }; }));
  app.get("/api/agent/briefs", wrap(async () => ({
    briefs: await db.select().from(agentBriefs).orderBy(desc(agentBriefs.createdAt)).limit(30) })));
  app.post("/api/agent/briefs", wrap(async (req) =>
    generateBrief(req.body?.kind === "daily_health" ? "daily_health" : "morning", { force: req.body?.force })));
  app.get("/api/agent/conversations/search", wrap(async (req) => {
    const q = String(req.query.q ?? "").trim();
    if (q.length < 2) return { results: [], note: "Search at least 2 characters." };
    const msgs = await db.select().from(agentMessages).where(like(agentMessages.content, `%${q.replace(/[%_]/g, "")}%`))
      .orderBy(desc(agentMessages.createdAt)).limit(50);
    const convs = msgs.length ? await db.select().from(agentConversations)
      .where(inArray(agentConversations.id, [...new Set(msgs.map((m) => m.conversationId))])) : [];
    const by = new Map(convs.map((c) => [c.id, c.title]));
    return { q, results: msgs.map((m) => ({ conversationId: m.conversationId, title: by.get(m.conversationId),
      role: m.role, at: m.createdAt, snippet: m.content.slice(0, 300) })) }; }));
  app.get("/api/agent/conversations/:id/export", wrap(async (req, reply) => {
    const id = mustId(req.params.id, "conversation");
    const [c] = await db.select().from(agentConversations).where(eq(agentConversations.id, id));
    if (!c) throw new PilotError("Conversation not found.", 404, "NOT_FOUND");
    const msgs = await db.select().from(agentMessages).where(eq(agentMessages.conversationId, id))
      .orderBy(asc(agentMessages.createdAt));
    const md = [`# ${c.title}`, "", `MailNex chat export · ${c.provider ?? ""} ${c.model ?? ""} · secrets were redacted before storage`, "",
      ...msgs.flatMap((m) => [`## ${m.role} — ${m.createdAt.toISOString()}`, "", m.content, "",
        ...((m.toolCalls as any[]) ?? []).map((t) => `> tool \`${t.tool}\` (${t.tier}) — ${t.status}: ${t.summary}`), ""])].join("\n");
    if (req.query.format === "md")
      return reply.header("content-type", "text/markdown")
        .header("content-disposition", `attachment; filename="mailnex-chat-${id.slice(0, 8)}.md"`).send(md);
    return { filename: `mailnex-chat-${id.slice(0, 8)}.md`, markdown: md }; }));

  // ---- 6 booking pro ----
  app.get("/api/booking-pro/bookings/:id/ics", wrap(async (req, reply) => {
    const r = await bookingIcs(req.params.id);
    if (req.query.download) return reply.header("content-type", "text/calendar")
      .header("content-disposition", `attachment; filename="${r.filename}"`).send(r.ics);
    return r; }));
  app.post("/api/booking-pro/bookings/:id/no-show", wrap(async (req) => markNoShow(req.params.id)));
  app.patch("/api/booking-pro/bookings/:id/notes", wrap(async (req) => {
    const [b] = await db.update(bookings).set({ meetingNotes: String(req.body?.meetingNotes ?? "").slice(0, 20000) })
      .where(eq(bookings.id, mustId(req.params.id, "booking"))).returning();
    if (!b) throw new PilotError("Booking not found.", 404, "NOT_FOUND");
    const { manageToken, ...safe } = b as any; return { booking: safe }; }));
  app.get("/api/booking-pro/reminders", wrap(async () => ({
    sequence: (await getSettings()).wave6.reminderSequence,
    note: "Offsets/channels are config; demo email goes to Mailpit only. Existing 24h/1h reminder rows keep working." })));
  app.put("/api/booking-pro/reminders", wrap(async (req) => {
    const b = z.object({ sequence: z.array(z.object({ kind: z.string().max(30),
      offsetHours: z.number().min(0.25).max(336), channel: z.enum(["email", "in_app", "both"]),
      enabled: z.boolean() })).max(6) }).safeParse(req.body);
    if (!b.success) throw new PilotError("Reminder sequence: up to 6 {kind, offsetHours, channel, enabled}.", 400);
    const s = await saveSettings({ wave6: { reminderSequence: b.data.sequence } });
    return { sequence: s.wave6.reminderSequence }; }));
  app.get("/api/booking-pro/google", wrap(async () => googleCalendarStatus()));
  app.get("/api/booking-pro/embed", wrap(async (req) => bookingEmbed(String(req.query.origin ?? ""))));

  // ---- 7 hardening / ops ----
  app.get("/api/auth/2fa", wrap(async () => twoFactorStatus()));
  app.post("/api/auth/2fa/enrol", wrap(async () => totpEnrolStart()));
  app.post("/api/auth/2fa/verify", wrap(async (req) => totpEnrolVerify(String(req.body?.code ?? ""))));
  app.post("/api/auth/2fa/disable", wrap(async (req) => totpDisable(String(req.body?.code ?? ""))));
  app.get("/api/ops/audit-log", wrap(async (req) => auditLog({ limit: Number(req.query.limit) || 100,
    actor: req.query.actor, q: req.query.q })));
  app.get("/api/ops/errors", wrap(async () => ({
    errors: await db.select().from(errorEvents).orderBy(desc(errorEvents.createdAt)).limit(100),
    note: "In-app only, secrets redacted. No external error service, no data leaves the machine." })));
  app.post("/api/ops/errors", wrap(async (req) => {
    const e = await recordError(String(req.body?.source ?? "web"), String(req.body?.message ?? "unknown"),
      { code: req.body?.code, path: req.body?.path });
    return { recorded: !!e, error: e }; }));
  app.patch("/api/ops/errors/:id/resolve", wrap(async (req) => {
    const [e] = await db.update(errorEvents).set({ resolvedAt: new Date() })
      .where(eq(errorEvents.id, mustId(req.params.id, "error"))).returning();
    return { error: e ?? null }; }));
  app.get("/api/ops/backup", wrap(async (req) => {
    const s = await getSettings();
    const status = await app.inject({ method: "GET", url: "/api/settings/backup-status",
      headers: { cookie: req.headers.cookie ?? "", authorization: req.headers.authorization ?? "" } });
    let parsed: any = {}; try { parsed = JSON.parse(status.body); } catch {}
    return { schedule: s.wave6.backupSchedule, status: parsed,
      note: "Schedule is config + status. The actual job is scripts/backup.sh under cron/systemd/Docker on the owner's machine — MailNex does not pretend a timer ran a mysqldump it cannot see." }; }));
  app.patch("/api/ops/backup", wrap(async (req) => {
    const b = z.object({ enabled: z.boolean().optional(),
      time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
      timezone: z.string().max(60).optional(), keepDays: z.number().int().min(1).max(365).optional() })
      .strict().safeParse(req.body);
    if (!b.success) throw new PilotError("Backup schedule fields: enabled, time HH:MM, timezone, keepDays.", 400);
    const current = await getSettings();
    const s = await saveSettings({ wave6: { backupSchedule: { ...current.wave6.backupSchedule, ...b.data } } });
    return { schedule: s.wave6.backupSchedule }; }));

  // ---- 8 reports / exports ----
  app.get("/api/reports/period", wrap(async (req) => periodReport(req.query.kind === "monthly" ? "monthly" : "weekly")));
  app.get("/api/reports/monthly", wrap(async () => periodReport("monthly")));
  app.get("/api/reports/forecast", wrap(async (req) => forecast(Number(req.query.days) || 30)));
  app.get("/api/exports/:kind.csv", wrap(async (req, reply) => {
    const { rows, columns } = await exportRows(String(req.params.kind));
    return reply.header("content-type", "text/csv; charset=utf-8")
      .header("content-disposition", `attachment; filename="mailnex-${req.params.kind}.csv"`)
      .send(toCsv(rows, columns)); }));
  app.get("/api/exports", async () => ({ exports: ["prospects", "campaigns", "replies", "bookings", "deals", "activity"]
      .map((k) => ({ kind: k, path: `/api/exports/${k}.csv` })), demo: demo(),
    note: "Logged-in only. No tokens, hashes, credentials or manage links in any export; formula-injection escaped." }));
}
