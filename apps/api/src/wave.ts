// Next-wave backend API (11 Dec wave 2): scheduler preview, XLSX/CSV import
// pipeline, verification, mailbox health/presets/connection test, rules+undo,
// sweeper, pipeline/tasks, cost-per-call/weekly report, deep audit.
// Demo safety everywhere: no live mailbox contact, verification is the mock
// unless the owner sets a key on his own machine, live audit = his own site only.
import { z } from "zod";
import { and, count, desc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { db, automationActions, bookings, campaigns, companies, deadLetters, deals, domains, drafts, enrollments,
  events, imports, leadLists, leads, mailboxHealthEvents, mailboxes, messages, outbox, ownerProfile, reminders,
  suppressions, tasks, threads, verifications } from "@ces/db";
import { config, normalizeEmail, QUEUES } from "@ces/shared";
import { analyzeImport, analyzeProductsJson, auditHtml, auditPdpHtml, canEnroll, costPerCall, fetchAudit,
  fetchPdp, fetchProductsJson, getVerifier, healthDecisions, invalidRate, isSuppressedIn, latestVerifications, logAction, logEvent,
  mergeAuditDepth, nextMailboxState, parseCsvText, parsePreviewParams, parseXlsx, planFromDb, planSweep, planUndo, queues, RULE_FLOORS,
  markDealWon, polishWeeklyReport, scoreLead, serializePlan, speedBasics, suppressionCheck, suppressionSets, validateDealPatch,
  validateRules, validateTaskPatch, weeklyReportDraft, DEAL_STAGES } from "@ces/core";
import { MAILBOX_PRESETS, testImapConnection, createSmtpProvider } from "@ces/email";

const bool = (v: any) => v === true || v === "1" || v === "true";

export async function registerWave(app: any) {
  // ---- S3-8 campaign / scheduler preview (same planner as the worker) ----
  const preview = async (req: any, campaignId?: string) => {
    const q = { ...(req.query ?? {}), ...(req.body ?? {}) };
    const p = parsePreviewParams(q); // NaN/negative preview numbers are a 400, not a plan
    if (!p.ok) throw Object.assign(new Error(p.error), { status: 400, statusCode: 400, code: "INVALID" });
    const r = await planFromDb({ campaignId, includeNew: bool(q.includeNew), newLimit: p.value.newLimit },
      { demoWindowOverride: bool(q.demoWindowOverride), spacingMinutes: p.value.spacingMinutes,
        horizonDays: p.value.horizonDays, limitNewToCapacity: q.limitNewToCapacity === undefined ? true : bool(q.limitNewToCapacity) });
    return { ...serializePlan(r), campaignId: campaignId ?? null,
      columns: "who (email) / what (step+subject) / when (sendAt UTC + prospect local) / which mailbox / lane; skipped carries the plain reason" };
  };
  app.get("/api/campaigns/:id/preview", async (req: any, reply: any) => {
    const [c] = await db.select().from(campaigns).where(eq(campaigns.id, req.params.id));
    if (!c) return reply.code(404).send({ error: "Campaign not found." });
    return { campaign: { id: c.id, name: c.name, status: c.status, dailyCap: c.dailyCap }, ...(await preview(req, c.id)) };
  });
  app.get("/api/scheduler/preview", async (req: any) => preview(req));
  app.post("/api/scheduler/run-followups", async (req: any) => {
    const j = await queues()[QUEUES.scheduler].add("due-followups",
      { demo: config.sendingMode === "demo", demoWindowOverride: bool(req.body?.demoWindowOverride), limit: req.body?.limit ?? 50 });
    return { queued: true, jobId: j.id, note: "Due follow-ups planned with caps/spacing/windows, slots reserved in Redis, every send still through canSend + finalCheck." };
  });

  // ---- S1-6 import: one pipeline for CSV + XLSX ---------------------------
  async function readUpload(body: any) {
    const format = String(body?.format ?? (body?.base64 ? "xlsx" : "csv")).toLowerCase();
    if (format === "xlsx") {
      if (!body?.base64) throw new Error("Send the .xlsx as base64 in { base64 } (the UI reads the file and posts it).");
      return { format, table: await parseXlsx(Buffer.from(String(body.base64), "base64"), body.sheet) };
    }
    if (!body?.csv) throw new Error("Send { csv } text, or { format:\"xlsx\", base64 }.");
    return { format: "csv", table: parseCsvText(String(body.csv)) };
  }
  async function analyze(body: any) {
    const { format, table } = await readUpload(body);
    const sup = await suppressionSets();
    const existing = await db.select({ email: leads.email }).from(leads);
    const t0 = Date.now();
    const a = analyzeImport(table, { mapping: body?.mapping, suppressedEmails: sup.emails,
      suppressedDomains: sup.domains, existingEmails: existing.map((e) => e.email) });
    return { format, table, a, analysisMs: Date.now() - t0 };
  }
  app.post("/api/imports/preview-file", async (req: any, reply: any) => {
    try {
      const { format, a, analysisMs } = await analyze(req.body ?? {});
      // Stored so the import can be committed BY ID later (UI or approved
      // agent card) without re-uploading. Raw file stays in the owner's own DB.
      const [imp] = await db.insert(imports).values({ filename: req.body?.filename, status: "preview",
        mapping: a.mapping as any, report: { counts: a.counts, format, analysisMs, listName: req.body?.listName ?? null } as any,
        rawCsv: format === "xlsx" ? String(req.body?.base64 ?? "") : String(req.body?.csv ?? "") }).returning();
      return { importId: imp.id, format, headers: a.headers, mapping: a.mapping, unmappedColumns: a.unmappedColumns, total: a.total,
        counts: a.counts, problems: a.problems, preview: a.valid.slice(0, 10), analysisMs, note: a.note,
        commit: "POST /api/imports/:id/commit { listName } (or /api/imports/commit with the same body)" };
    } catch (e: any) { return reply.code(400).send({ error: e.message }); }
  });
  app.post("/api/imports/commit", async (req: any, reply: any) => {
    try { const { commitImport } = await import("@ces/core");
      const t0 = Date.now(); const r = await commitImport(req.body ?? {});
      await db.insert(imports).values({ listId: r.listId, filename: req.body?.filename, status: "committed",
        mapping: r.mapping as any, report: { counts: r.counts, format: r.format } as any });
      return { ...r, commitMs: Date.now() - t0 };
    } catch (e: any) { return reply.code(e.status ?? 400).send({ error: e.message }); }
  });
  app.get("/api/imports", async () => (await db.select().from(imports).orderBy(desc(imports.createdAt)).limit(50))
    .map(({ rawCsv: _r, ...i }: any) => i)); // raw list never leaves the API
  app.post("/api/imports/:id/commit", async (req: any, reply: any) => {
    try { const { commitImportById } = await import("@ces/core");
      return await commitImportById(req.params.id, req.body ?? {});
    } catch (e: any) { return reply.code(e.status ?? 400).send({ error: e.message }); }
  });
  // ---- S3-2 verification ---------------------------------------------------
  app.get("/api/verification", async () => {
    const latest = await latestVerifications();
    const by: Record<string, number> = {};
    for (const v of latest.values()) by[v.status] = (by[v.status] ?? 0) + 1;
    const v = getVerifier();
    return { provider: v.name, live: v.live, freshDays: 90, byStatus: by, checkedLeads: latest.size,
      note: v.live ? "Real provider configured (untested live until the first watched run)."
        : "Deterministic mock — no key, no signup, no spending. Set VERIFICATION_API_KEY in the private .env on your PC for the real adapter." };
  });
  app.post("/api/verification/run", async (req: any) => {
    const b = req.body ?? {}; const verifier = getVerifier();
    let rows = b.leadIds?.length ? await db.select().from(leads).where(inArray(leads.id, b.leadIds))
      : b.listTag ? await db.select().from(leads).where(eq(leads.listTag, String(b.listTag))).limit(Math.min(2000, Math.max(1, Number(b.limit ?? 500) || 500)))
      : await db.select().from(leads).where(inArray(leads.status, ["new", "verified", "enrolled"])).limit(Math.min(2000, Math.max(1, Number(b.limit ?? 200) || 200)));
    const results: any[] = [];
    for (const l of rows) {
      const r = await verifier.verify(l.email);
      await db.insert(verifications).values({ leadId: l.id, provider: r.provider, status: r.status, detail: r.detail as any, checkedAt: r.checkedAt });
      if (r.status === "valid" && l.status === "new") await db.update(leads).set({ status: "verified" }).where(eq(leads.id, l.id));
      if (r.status === "invalid") // stop anything already running; invalid never continues
        await db.update(enrollments).set({ status: "paused" }).where(and(eq(enrollments.leadId, l.id), eq(enrollments.status, "active")));
      results.push({ leadId: l.id, email: l.email, status: r.status });
    }
    const q = invalidRate(results);
    const [p] = await db.select().from(ownerProfile);
    const rules = validateRules((p?.rulesOverrides as any) ?? {}).effective;
    const halt = q.checked >= 50 && q.rate > rules.list_invalid_halt;
    await logAction(halt ? "list.halted_invalid_rate" : "verification.ran", { ...q, provider: verifier.name, live: verifier.live, listTag: b.listTag ?? null });
    return { provider: verifier.name, live: verifier.live, checked: results.length, invalid: q.invalid, rate: q.rate, halt,
      byStatus: Object.fromEntries([...new Set(results.map((r) => r.status))].map((s) => [s, results.filter((r) => r.status === s).length])),
      results: results.slice(0, 100),
      note: halt ? `${Math.round(q.rate * 100)}% invalid is past the ${Math.round(rules.list_invalid_halt * 100)}% line. List halted before it can hurt a mailbox — re-source it.`
        : "Invalid never enrolls; catch-all/risky go to the slow lane; results go stale after 90 days." };
  });
  app.post("/api/campaigns/:id/enroll", async (req: any, reply: any) => {
    const [c] = await db.select().from(campaigns).where(eq(campaigns.id, req.params.id));
    if (!c) return reply.code(404).send({ error: "Campaign not found." });
    const ids: string[] = req.body?.leadIds ?? [];
    if (!ids.length) return reply.code(400).send({ error: "leadIds required." });
    const vers = await latestVerifications(); const sup = await suppressionSets();
    const enrolled: any[] = [], refused: any[] = [];
    for (const l of await db.select().from(leads).where(inArray(leads.id, ids))) {
      const v = vers.get(l.id);
      const d = canEnroll({ email: l.email, verification: v?.status ?? null, checkedAt: v?.checkedAt,
        suppressed: isSuppressedIn(sup, l.email), leadStatus: l.status, mode: config.sendingMode });
      if (!d.ok) { refused.push({ leadId: l.id, email: l.email, code: d.code, reason: d.reason }); continue; }
      const r = await db.insert(enrollments).values({ campaignId: c.id, leadId: l.id, status: "active", currentStep: 1,
        nextSendAt: new Date(), lane: d.lane } as any).onConflictDoNothing().returning();
      enrolled.push({ leadId: l.id, email: l.email, lane: d.lane, already: !r.length, note: d.note });
    }
    await logAction("campaign.enrolled", { campaignId: c.id, enrolled: enrolled.length, refused: refused.length }, "owner");
    return { enrolled, refused, note: "Same canEnroll() as autopilot: invalid/suppressed can never get in through the API either." };
  });

  // ---- S1-8/S3-5 mailboxes: presets, connection test, health --------------
  app.get("/api/mailboxes/presets", async () => ({ presets: Object.values(MAILBOX_PRESETS),
    note: "Provider is still the owner's open choice. App passwords are stored encrypted only, never returned." }));
  app.post("/api/mailboxes/:id/test-connection", async (req: any, reply: any) => {
    const [m] = await db.select().from(mailboxes).where(eq(mailboxes.id, req.params.id));
    if (!m) return reply.code(404).send({ error: "Mailbox not found." });
    if (m.connectionType === "local") return { ok: true, kind: "local", detail: "Local Mailpit mailbox. No external connection exists to test." };
    const kind = req.body?.kind === "smtp" ? "smtp" : "imap";
    const preset = /google|gmail/.test(m.provider) ? "google" : /microsoft|outlook|office/.test(m.provider) ? "microsoft" : /zoho/.test(m.provider) ? "zoho" : "generic";
    if (kind === "imap") {
      const r = await testImapConnection({ preset, host: m.imapHost ?? undefined, port: m.imapPort ?? undefined,
        username: m.username ?? m.email, encryptedCredentials: m.encryptedCredentials ?? undefined });
      await db.update(mailboxes).set({ lastTestAt: new Date(), testStatus: r.ok ? "imap_ok" : "imap_refused_or_failed", lastError: r.ok ? null : r.detail.slice(0, 300) }).where(eq(mailboxes.id, m.id));
      return { kind, ...r };
    }
    try {
      const p = createSmtpProvider({ preset, host: m.smtpHost ?? undefined, port: m.smtpPort ?? undefined,
        username: m.username ?? m.email, encryptedCredentials: m.encryptedCredentials ?? undefined });
      return { kind, ...(await p.verifyConnection()), untestedLive: true };
    } catch (e: any) { return { kind, ok: false, detail: e.message, untestedLive: true }; }
  });

  app.get("/api/mailboxes/health", async () => ({ mailboxes: await healthDecisions(), demo: config.sendingMode === "demo",
    note: "Score + reasons + what the daily job would do. Demo Mailpit mailboxes are never auto-rested." }));
  app.post("/api/mailboxes/health/run", async () => {
    const rows = await healthDecisions(); const applied: any[] = [];
    for (const { mailbox, decision } of rows) {
      await db.update(mailboxes).set({ healthScore: decision.score, status: decision.to as any,
        restedUntil: decision.restedUntil } as any).where(eq(mailboxes.id, mailbox.id));
      await db.insert(mailboxHealthEvents).values({ mailboxId: mailbox.id, score: decision.score,
        data: { reasons: decision.reasons, from: decision.from, to: decision.to, message: decision.message } as any });
      if (decision.changed) {
        await logAction(decision.to === "resting" ? "mailbox.rested" : "mailbox.health_changed",
          { mailboxId: mailbox.id, email: mailbox.email, previous: decision.from, to: decision.to, score: decision.score, message: decision.message });
        applied.push({ email: mailbox.email, from: decision.from, to: decision.to, score: decision.score, message: decision.message });
      }
    }
    return { checked: rows.length, applied, note: "Also runs daily in the worker. Burned is final; resting returns to warming." };
  });

  // ---- S3-6 rules + undo ---------------------------------------------------
  app.get("/api/rules", async () => {
    const [p] = await db.select().from(ownerProfile);
    const v = validateRules((p?.rulesOverrides as any) ?? {});
    return { floors: RULE_FLOORS, effective: v.effective, errors: v.errors,
      note: "Tighten any rule in Settings (PATCH /api/settings rulesOverrides). Floors cannot be loosened or switched off — a tired 2am change must not burn a domain." };
  });
  app.post("/api/automation/actions/:id/undo", async (req: any, reply: any) => {
    const [a] = await db.select().from(automationActions).where(eq(automationActions.id, req.params.id));
    if (!a) return reply.code(404).send({ error: "Action not found." });
    // automation_actions is append-only (DB trigger): "undone" is a NEW row
    // pointing at the old one, never an UPDATE that rewrites history.
    const prior = await db.select().from(automationActions).where(eq(automationActions.action, "automation.undone"));
    const already = prior.some((x: any) => x.data?.actionId === a.id);
    const plan = planUndo({ ...(a as any), undoneAt: already ? new Date() : null });
    if (!plan.ok) return reply.code(422).send({ error: plan.message, code: plan.code });
    const e: any = plan.effect;
    if (e.kind === "campaign_status" && e.campaignId) await db.update(campaigns).set({ status: e.status }).where(eq(campaigns.id, e.campaignId));
    else if (e.kind === "mailbox_status" && e.mailboxId) await db.update(mailboxes).set({ status: e.status, restedUntil: null } as any).where(eq(mailboxes.id, e.mailboxId));
    else if (e.kind === "task_status" && e.taskId) await db.update(tasks).set({ status: e.status }).where(eq(tasks.id, e.taskId));
    else if (e.kind === "draft_status" && e.draftId) await db.update(drafts).set({ status: e.status }).where(eq(drafts.id, e.draftId));
    else if (e.kind === "deal_stage" && e.dealId) await db.update(deals).set({ stage: e.stage }).where(eq(deals.id, e.dealId));
    else if (e.kind === "kill_switch") await db.update(ownerProfile).set({ paused: false });
    await logAction("automation.undone", { actionId: a.id, was: a.action, effect: e }, "owner");
    return { undone: true, message: plan.message, effect: e };
  });

  // ---- S3-10 sweeper (plan + safe applies; worker runs it on a timer) -----
  app.post("/api/system/sweep", async () => {
    const j = await queues()[QUEUES.scheduler].add("sweep", { manual: true });
    return { queued: true, jobId: j.id, note: "Sweeper: stuck outbox re-dispatch, reminder repair, stuck enrollments, heartbeat/dead-letter alerts. Ambiguous sends become tasks, never auto-resends." };
  });
  app.get("/api/system/health-detail", async () => {
    const stuck = await db.select().from(outbox).where(isNull(outbox.dispatchedAt));
    const dl = await db.select().from(deadLetters).where(gte(deadLetters.createdAt, new Date(Date.now() - 86400e3)));
    return { outboxUndispatched: stuck.length, deadLetters24h: dl.length, deadLetters: dl.slice(0, 10),
      sendingMode: config.sendingMode, externalSending: config.externalSendingEnabled };
  });

  // ---- Pipeline / tasks ----------------------------------------------------
  app.post("/api/deals", async (req: any, reply: any) => {
    const b = z.object({ leadId: z.string().uuid().optional(), stage: z.enum(DEAL_STAGES).default("replied"),
      valueUsd: z.number().finite().min(0).optional(), notes: z.string().optional() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Check the deal values." });
    const [d] = await db.insert(deals).values({ ...b.data, valueUsd: b.data.valueUsd != null ? String(b.data.valueUsd) : undefined }).returning();
    return d;
  });
  app.patch("/api/deals/:id", async (req: any, reply: any) => {
    const [before] = await db.select().from(deals).where(eq(deals.id, req.params.id));
    if (!before) return reply.code(404).send({ error: "Deal not found." });
    const b = req.body ?? {};
    const v = validateDealPatch(b); // stage enum + finite value >= 0, or 400
    if (!v.ok) return reply.code(400).send({ error: v.error, code: "INVALID" });
    if (b.notes !== undefined && b.notes !== null && typeof b.notes !== "string")
      return reply.code(400).send({ error: "Deal notes must be text.", code: "INVALID" });
    const [d] = await db.update(deals).set({ stage: v.value.stage ?? before.stage, notes: b.notes ?? before.notes,
      valueUsd: v.value.valueUsd ?? before.valueUsd }).where(eq(deals.id, before.id)).returning();
    // Shared with the agent (packages/core/src/pipeline.ts): a client is
    // suppressed person + domain and sequences finish, whoever marks the win.
    const clientSuppression = d.stage === "won" && before.stage !== "won"
      ? (await markDealWon(d.id)).clientSuppression : null;
    await logAction("deal.stage_changed", { dealId: d.id, previous: before.stage, to: d.stage, valueUsd: d.valueUsd }, "owner");
    return { deal: d, clientSuppression };
  });
  app.get("/api/tasks", async (req: any) => db.select().from(tasks)
    .where(req.query.status ? eq(tasks.status, String(req.query.status)) : undefined as any).orderBy(desc(tasks.createdAt)).limit(100));
  app.post("/api/tasks", async (req: any, reply: any) => {
    const b = z.object({ title: z.string().min(2), leadId: z.string().uuid().optional(), dueAt: z.string().optional() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "A task needs a title." });
    const [t] = await db.insert(tasks).values({ title: b.data.title, leadId: b.data.leadId,
      dueAt: b.data.dueAt ? new Date(b.data.dueAt) : undefined }).returning();
    await logAction("task.created", { taskId: t.id, title: t.title }, "owner");
    return t;
  });
  app.patch("/api/tasks/:id", async (req: any, reply: any) => {
    const v = validateTaskPatch(req.body ?? {}); // status open|done, or 400
    if (!v.ok) return reply.code(400).send({ error: v.error, code: "INVALID" });
    const [t] = await db.update(tasks).set({ status: v.value.status, title: v.value.title })
      .where(eq(tasks.id, req.params.id)).returning();
    return t ?? reply.code(404).send({ error: "Task not found." });
  });

  // ---- Analytics: cost per call + weekly draft -----------------------------
  async function metrics(days = 7) {
    const since = new Date(Date.now() - days * 86400e3);
    const c = async (t: any, w: any) => (await db.select({ c: count() }).from(t).where(w))[0].c;
    const ev = await db.select().from(events).where(gte(events.createdAt, since));
    const wonDeals = await db.select().from(deals).where(eq(deals.stage, "won"));
    const { aiRuns } = await import("@ces/db");
    const runs = await db.select().from(aiRuns).where(gte(aiRuns.createdAt, since));
    return {
      sent: await c(messages, and(eq(messages.direction, "outbound"), gte(messages.createdAt, since))),
      replies: await c(messages, and(eq(messages.direction, "inbound"), gte(messages.createdAt, since))),
      positive: await c(threads, inArray(threads.classification, ["interested", "meeting_ready", "asks_for_findings"])),
      booked: await c(bookings, gte(bookings.createdAt, since)), won: wonDeals.length,
      revenueUsd: wonDeals.reduce((s, d) => s + Number(d.valueUsd ?? 0), 0),
      bounces: ev.filter((e) => /bounce/.test(e.type)).length,
      unsubscribes: ev.filter((e) => /unsubscribe/.test(e.type)).length,
      reviewQueue: await c(drafts, eq(drafts.status, "pending_approval")),
      spendUsd: runs.reduce((s, r) => s + Number(r.costUsd ?? 0), 0),
    };
  }
  app.get("/api/analytics/cost-per-call", async (req: any) => {
    const days = Math.min(Number(req.query.days ?? 30), 365); const m = await metrics(days);
    return { days, demo: config.sendingMode === "demo",
      ...costPerCall({ spendUsd: m.spendUsd, bookedCalls: m.booked, prospectsSent: m.sent, wonDeals: m.won, revenueUsd: m.revenueUsd }),
      spendNote: "Spend = recorded AI run costs only (mock AI = $0). Verification/mailbox costs join here when those providers are real — not invented now." };
  });
  app.get("/api/reports/weekly", async () => polishWeeklyReport(weeklyReportDraft({ ...(await metrics(7)), demo: config.sendingMode === "demo" }))); // AI wording when a key is set, every number checked; template otherwise

  // ---- S1-9 deep audit -----------------------------------------------------
  app.post("/api/audit/deep", async (req: any, reply: any) => {
    const b = req.body ?? {}; const url = String(b.url ?? "");
    const fixture = b.html || b.productsJson || b.pdpHtml;
    if (config.sendingMode === "demo" && !/example.com/.test(url) && !fixture)
      return reply.code(400).send({ error: "Demo environment: live audit is limited to example.com (your own site), or pass fixture html/productsJson/pdpHtml. Prospect audits unlock with your uploaded list in pilot." });
    try {
      const base = b.html ? auditHtml(String(b.html), url || "https://fixture.test/") : await fetchAudit(url);
      let catalogue = b.productsJson ? analyzeProductsJson(b.productsJson) : null;
      let catalogueNote: string | undefined; let pdp: any = b.pdpHtml ? auditPdpHtml(String(b.pdpHtml), b.pdpUrl ?? `${url}/products/fixture`) : null;
      let speed = speedBasics({ ...base.speed, responseMs: b.responseMs, headers: b.headers });
      if (!fixture && url) {
        const p = await fetchProductsJson(url).catch((e: any) => ({ catalogue: null, note: e.message }));
        catalogue = p.catalogue; catalogueNote = p.note;
        if (b.pdpPath) { const f = await fetchPdp(url, String(b.pdpPath)); pdp = f.pdp; speed = speedBasics({ ...base.speed, responseMs: f.responseMs, headers: f.headers }); }
      }
      const audit = mergeAuditDepth(base, { catalogue, pdp, speed });
      await logEvent("audit.deep_completed", { url: audit.url, platform: audit.platform, observations: audit.observations.length, fixture: !!fixture });
      return { audit, score: scoreLead({ audit, hasWebsite: true }), catalogueNote,
        note: "Fetch-only depth (products.json + one PDP + response basics). No Playwright, no cart clicks, absence = 'could not observe'." };
    } catch (e: any) { return reply.code(400).send({ error: `Deep audit could not run: ${e.message}` }); }
  });
}
export { planSweep };
