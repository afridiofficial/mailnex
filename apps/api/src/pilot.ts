// Pilot-ready wave API: campaign builder, complete settings, mailbox connect,
// missing actions, notifications/digest, audit full+export, evals, pilot
// wizard. Services live in @ces/core so the agent tools run the same code.
// Demo unchanged: Mailpit only, no live mailbox contact, secrets write-only.
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { and, asc, count, desc, eq, gte, isNull } from "drizzle-orm";
import { audits, availabilityOverrides, availabilityRules, bookings, campaigns, companies, db,
  domains, drafts, enrollments, evalRuns, leads, mailboxes, meetingTypes, notifications, offers,
  ownerProfile, sequenceSteps, tasks, threads } from "@ces/db";
import { config, normalizeEmail, QUEUES } from "@ces/shared";
import { allTags, analyzeAuditRouted, archiveCampaign, auditCartHtml, auditCollectionHtml,
  auditExportHtml, auditExportMarkdown, auditHtml, auditPdpHtml, bulkReview, cachedAudit, checkDns,
  cleanSteps, dnsRecordsToAdd, duplicateCampaign, eligibleProspects, fetchAudit, fetchAuditPage,
  generateSequence, getCampaign, getSettings, homepageExtras, launchCampaign, launchChecklist,
  latestAuditForLead, logAction, logEvent, mergeAuditDepth, notify, PilotError, queues, queueInboxReply,
  rampSchedule, recomputeScore, recomputeScores, regenerateDraft, replaceSteps, rescheduleBooking,
  sampleDraft, saveSettings, scoreLead, sequenceConfidence, setCampaignStatus, setLeadTags,
  pilotPlan, preparePilot, storeAuditCache, updateCampaign, UUID_RE, validateRules, listOffers } from "@ces/core";
import { MAILBOX_PRESETS } from "@ces/email";
import { encryptSecret } from "./extra.ts";

const wrap = (fn: (req: any, reply: any) => Promise<any>) => async (req: any, reply: any) => {
  try { return await fn(req, reply); }
  catch (e: any) {
    if (e instanceof PilotError || e?.status) return reply.code(e.status ?? 400)
      .send({ error: e.message, code: e.code, ...(e.checklist ? { checklist: e.checklist } : {}) });
    throw e;
  }
};
const presetFor = (m: any) => MAILBOX_PRESETS[/google|gmail/.test(m.provider) ? "google"
  : /microsoft|outlook|office/.test(m.provider) ? "microsoft" : /zoho/.test(m.provider) ? "zoho" : "generic"];
const safeMailbox = (m: any) => ({ ...m, encryptedCredentials: m.encryptedCredentials ? "[encrypted]" : null,
  credentialsSet: !!m.encryptedCredentials });

export async function registerPilot(app: any) {
  // ---- campaign builder ------------------------------------------------------
  app.post("/api/campaigns/eligible", wrap(async (req: any) =>
    eligibleProspects(req.body?.segment ?? req.body ?? {}, req.body?.campaignId)));
  app.get("/api/campaigns/:id", wrap(async (req: any) => getCampaign(req.params.id)));
  app.patch("/api/campaigns/:id", wrap(async (req: any) => updateCampaign(req.params.id, req.body ?? {})));
  app.post("/api/campaigns/:id/duplicate", wrap(async (req: any) => duplicateCampaign(req.params.id, req.body?.name)));
  app.post("/api/campaigns/:id/archive", wrap(async (req: any) => archiveCampaign(req.params.id)));
  app.post("/api/campaigns/:id/unarchive", wrap(async (req: any) => updateCampaign(req.params.id, { archived: false })));
  app.get("/api/campaigns/:id/eligible", wrap(async (req: any) => {
    const c: any = await getCampaign(req.params.id); return eligibleProspects(c.segment, c.id); }));
  app.get("/api/campaigns/:id/steps", wrap(async (req: any) => {
    const c: any = await getCampaign(req.params.id);
    return { steps: c.steps, tags: ["{{firstName}}", "{{company}}", "{{observation}}", "{{offer}}", "{{signature}}"],
      note: "These rows drive the scheduler: offsets are days from step 1, disabled steps are skipped, templates render with each prospect's audit. Unknown tags stay visible so the linter blocks the send." }; }));
  app.put("/api/campaigns/:id/steps", wrap(async (req: any) => {
    await getCampaign(req.params.id);
    return { steps: await replaceSteps(req.params.id, req.body?.steps ?? req.body) }; }));
  app.post("/api/campaigns/:id/steps", wrap(async (req: any) => {
    const c: any = await getCampaign(req.params.id);
    const next = c.steps.length + 1;
    return { steps: await replaceSteps(req.params.id, [...c.steps,
      { delayDays: (c.steps.at(-1)?.delayDays ?? 0) + 7, subject: "Re: {{company}}: one thing I noticed",
        body: "Hi {{firstName}},\n\nWorth a look?\n\n{{signature}}\n\nNot relevant? Reply \"stop\" and I won't email you again.",
        ...req.body, stepNumber: next }]) }; }));
  app.patch("/api/campaigns/:id/steps/:stepNumber", wrap(async (req: any) => {
    const c: any = await getCampaign(req.params.id); const n = Number(req.params.stepNumber);
    if (!c.steps.some((s: any) => s.stepNumber === n)) throw new PilotError(`No step ${n}.`, 404);
    return { steps: await replaceSteps(req.params.id,
      c.steps.map((s: any) => s.stepNumber === n ? { ...s, ...req.body, stepNumber: n } : s)) }; }));
  app.delete("/api/campaigns/:id/steps/:stepNumber", wrap(async (req: any) => {
    const c: any = await getCampaign(req.params.id); const n = Number(req.params.stepNumber);
    const left = c.steps.filter((s: any) => s.stepNumber !== n)
      .map((s: any, i: number) => ({ ...s, stepNumber: i + 1, delayDays: i === 0 ? 0 : s.delayDays }));
    return { steps: await replaceSteps(req.params.id, left),
      note: "Steps renumbered. Enrollments already past this point keep their place by step number — check the preview before launching." }; }));
  app.post("/api/campaigns/:id/sample-draft", wrap(async (req: any) => sampleDraft(req.params.id, req.body?.leadId)));
  app.get("/api/campaigns/:id/launch-checklist", wrap(async (req: any) => launchChecklist(req.params.id)));
  app.post("/api/campaigns/:id/launch", wrap(async (req: any) => launchCampaign(req.params.id, req.body ?? {})));
  app.post("/api/campaigns/:id/pause", wrap(async (req: any) => setCampaignStatus(req.params.id, "paused")));
  app.post("/api/campaigns/:id/resume", wrap(async (req: any) => setCampaignStatus(req.params.id, "active")));

  // ---- settings complete -------------------------------------------------------
  app.get("/api/settings/complete", async () => {
    const [p] = await db.select().from(ownerProfile);
    const { passwordHash: _x, ...profile } = p ?? {} as any;
    const settings = await getSettings();
    const rules = validateRules((p?.rulesOverrides as any) ?? {});
    return { profile, offers: await listOffers({ includeArchived: true }),
      sendingDefaults: { dailySendCap: p?.dailySendCap, automationMode: p?.automationMode,
        approvalRequired: p?.approvalRequired, sendingHours: p?.sendingHours, paused: p?.paused,
        rules: rules.effective, ruleErrors: rules.errors,
        note: "Caps and rules can be tightened, never loosened past their floors. External sending is not a form field." },
      prefs: settings.prefs, tracking: settings.tracking,
      booking: { timezone: "Asia/Dhaka",
        rules: await db.select().from(availabilityRules).orderBy(asc(availabilityRules.weekday)),
        overrides: await db.select().from(availabilityOverrides).orderBy(asc(availabilityOverrides.date)),
        meetingTypes: await db.select().from(meetingTypes) },
      backup: await backupStatus(), sendingMode: config.sendingMode,
      externalSending: config.externalSendingEnabled && !!p?.externalSendingEnabled };
  });
  app.patch("/api/settings/prefs", wrap(async (req: any) => {
    const b = z.object({ digestEnabled: z.boolean().optional(),
      digestTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
      digestTimezone: z.string().max(60).optional(), notifyPositive: z.boolean().optional(),
      notifyComplaint: z.boolean().optional(), notifyReviewQueue: z.boolean().optional(),
      notifyMailboxHealth: z.boolean().optional(),
      quietHours: z.object({ start: z.string(), end: z.string() }).nullable().optional() }).safeParse(req.body);
    if (!b.success || !Object.keys(b.data).length) throw new PilotError("Check the notification preferences (digestTime is HH:MM).");
    const s = await saveSettings({ prefs: b.data as any });
    await logAction("settings.prefs_updated", { fields: Object.keys(b.data) }, "owner");
    return { prefs: s.prefs, note: "Digest is in-app (Today + notifications). Nothing is emailed to you by a cold mailbox." };
  }));
  app.patch("/api/settings/sending-defaults", wrap(async (req: any) => {
    const b: any = req.body ?? {}; const patch: any = {};
    if (b.dailySendCap != null) { const n = Math.floor(Number(b.dailySendCap));
      if (n < 1 || n > 500) throw new PilotError("Global cap must be 1–500/day.", 422); patch.dailySendCap = n; }
    if (["autopilot", "assisted", "manual"].includes(b.automationMode)) patch.automationMode = b.automationMode;
    if (b.approvalRequired !== undefined) patch.approvalRequired = !!b.approvalRequired;
    if (b.sendingHours) patch.sendingHours = b.sendingHours;
    if (b.rulesOverrides) { const v = validateRules(b.rulesOverrides);
      if (!v.ok) { const e: any = new PilotError("Safety rules can be tightened, never loosened below their floor.", 422, "RULE_FLOOR");
        e.errors = v.errors; throw e; }
      const [p] = await db.select().from(ownerProfile);
      patch.rulesOverrides = { ...((p?.rulesOverrides as any) ?? {}), ...b.rulesOverrides }; }
    if (!Object.keys(patch).length) throw new PilotError("Nothing valid to change.");
    const [p] = await db.update(ownerProfile).set(patch).returning();
    await logAction("settings.sending_defaults", { fields: Object.keys(patch) }, "owner");
    return { dailySendCap: p.dailySendCap, automationMode: p.automationMode, approvalRequired: p.approvalRequired,
      sendingHours: p.sendingHours, rules: validateRules((p.rulesOverrides as any) ?? {}).effective };
  }));
  app.post("/api/settings/meeting-types", wrap(async (req: any) => {
    const b = z.object({ slug: z.string().regex(/^[a-z0-9-]+$/).max(60), name: z.string().min(2).max(200),
      durationMinutes: z.number().int().min(5).max(240).default(20), bufferMinutes: z.number().int().min(0).max(120).default(10),
      minimumNoticeHours: z.number().int().min(0).max(336).default(12), maxPerDay: z.number().int().min(1).max(20).default(4),
      location: z.string().max(300).optional() }).safeParse(req.body);
    if (!b.success) throw new PilotError("A meeting type needs a slug like audit-review and a name.");
    const [t] = await db.insert(meetingTypes).values(b.data).onConflictDoNothing().returning();
    if (!t) throw new PilotError("That slug already exists.", 409);
    await logAction("meeting_type.created", { id: t.id, slug: t.slug }, "owner"); return t;
  }));
  app.delete("/api/settings/meeting-types/:id", wrap(async (req: any) => {
    const [t] = await db.update(meetingTypes).set({ isActive: false }).where(eq(meetingTypes.id, req.params.id)).returning();
    if (!t) throw new PilotError("Meeting type not found.", 404);
    return { meetingType: t, note: "Deactivated, not deleted — past bookings keep their type." };
  }));
  app.get("/api/settings/backup-status", async () => backupStatus());

  // ---- mailbox connect ----------------------------------------------------------
  app.get("/api/mailboxes/grouped", async () => {
    const [boxes, doms] = await Promise.all([db.select().from(mailboxes), db.select().from(domains)]);
    return { domains: doms.map((d) => ({ ...d,
        dns: { spf: !!d.spfOk, dkim: !!d.dkimOk, dmarc: !!d.dmarcOk, mx: !!d.mxOk },
        mailboxes: boxes.filter((b) => b.domainId === d.id).map(safeMailbox) })),
      ungrouped: boxes.filter((b) => !doms.some((d) => d.id === b.domainId)).map(safeMailbox),
      demo: config.sendingMode === "demo",
      note: "Credentials are never returned — credentialsSet is the whole story the API tells." };
  });
  const mailboxOf = async (id: string) => {
    if (!UUID_RE.test(id)) throw new PilotError("That is not a mailbox id.");
    const [m] = await db.select().from(mailboxes).where(eq(mailboxes.id, id));
    if (!m) throw new PilotError("Mailbox not found.", 404); return m;
  };
  app.get("/api/mailboxes/:id", wrap(async (req: any) => {
    const m = await mailboxOf(req.params.id);
    const [d] = m.domainId ? await db.select().from(domains).where(eq(domains.id, m.domainId)) : [undefined];
    const [p] = await db.select().from(ownerProfile);
    const rules = validateRules((p?.rulesOverrides as any) ?? {}).effective;
    return { mailbox: safeMailbox(m), domain: d ?? null, preset: presetFor(m),
      ramp: rampSchedule({ targetCap: (m.ramp as any)?.targetCap ?? 20, ceiling: rules.daily_cap_per_mailbox,
        pilotCeiling: rules.pilot_daily_cap_per_mailbox, startedAt: (m.ramp as any)?.startedAt ?? null }),
      dnsRecords: d ? dnsRecordsToAdd(d.domain, presetFor(m)) : null };
  }));
  app.patch("/api/mailboxes/:id", wrap(async (req: any) => {
    const m = await mailboxOf(req.params.id); const b: any = req.body ?? {}; const patch: any = {};
    const [p] = await db.select().from(ownerProfile);
    const ceiling = validateRules((p?.rulesOverrides as any) ?? {}).effective.daily_cap_per_mailbox;
    if (b.dailyCap != null) { const n = Math.floor(Number(b.dailyCap));
      if (n < 1 || n > ceiling) throw new PilotError(`Cap must be 1–${ceiling}/day (safety ceiling).`, 422, "CAP_FLOOR");
      patch.dailyCap = n; }
    for (const k of ["displayName", "smtpHost", "imapHost", "username", "provider"]) if (b[k]) patch[k] = String(b[k]).slice(0, 300);
    for (const k of ["smtpPort", "imapPort"]) if (b[k]) patch[k] = Math.floor(Number(b[k]));
    if (b.rampStart !== undefined || b.targetCap) patch.ramp = { ...((m.ramp as any) ?? {}),
      ...(b.rampStart !== undefined ? { startedAt: b.rampStart } : {}), ...(b.targetCap ? { targetCap: Math.min(30, Math.floor(Number(b.targetCap))) } : {}) };
    if (b.appPassword) patch.encryptedCredentials = encryptSecret(String(b.appPassword)); // write-only
    if (b.clearCredentials) patch.encryptedCredentials = null;
    if (!Object.keys(patch).length) throw new PilotError("Nothing valid to change.");
    const [row] = await db.update(mailboxes).set(patch).where(eq(mailboxes.id, m.id)).returning();
    await logAction("mailbox.updated", { mailboxId: m.id, fields: Object.keys(patch).map((k) => k === "encryptedCredentials" ? "credentials (encrypted)" : k) }, "owner");
    return safeMailbox(row);
  }));
  app.get("/api/mailboxes/:id/dns-records", wrap(async (req: any) => {
    const m = await mailboxOf(req.params.id);
    return dnsRecordsToAdd(m.email.split("@")[1], presetFor(m)); }));
  app.post("/api/mailboxes/:id/dns-check", wrap(async (req: any) => {
    const m = await mailboxOf(req.params.id); const domain = m.email.split("@")[1];
    const records = dnsRecordsToAdd(domain, presetFor(m));
    if (/\.(test|invalid|local)$/.test(domain) || m.connectionType === "local")
      return { domain, checked: false, demo: true, records,
        note: "Demo/local domain — no real DNS exists to check, so nothing was looked up and no green ticks were invented." };
    const report = await checkDns(domain, req.body?.selector ?? presetFor(m)?.dkimSelector);
    if (m.domainId) await db.update(domains).set({ spfOk: report.spf.ok, dkimOk: report.dkim.ok,
      dmarcOk: report.dmarc.ok, mxOk: report.mx.ok }).where(eq(domains.id, m.domainId));
    await logAction("mailbox.dns_checked", { mailboxId: m.id, domain, pass: report.pass }, "owner");
    return { checked: true, report, records,
      note: report.pass ? "All four pass. The send gate re-reads this state per email."
        : "Add/fix the records below, wait for DNS, then check again. The gate refuses failing domains in pilot/live." };
  }));
  app.get("/api/mailboxes/:id/ramp", wrap(async (req: any) => {
    const m = await mailboxOf(req.params.id); const [p] = await db.select().from(ownerProfile);
    const rules = validateRules((p?.rulesOverrides as any) ?? {}).effective;
    return rampSchedule({ targetCap: (m.ramp as any)?.targetCap ?? 20, ceiling: rules.daily_cap_per_mailbox,
      pilotCeiling: rules.pilot_daily_cap_per_mailbox, startedAt: (m.ramp as any)?.startedAt ?? null }); }));
  for (const [verb, status, note] of [
    ["rest", "resting", "Resting. Its sequences wait rather than moving mailbox mid-thread."],
    ["disconnect", "disconnected", "Disconnected. Credentials stay encrypted until you clear them; nothing will contact it."],
    ["reconnect", "warming", "Back to warming — not healthy by declaration. In demo no live connection was attempted; run the connection test on your PC in pilot."],
  ] as const) app.post(`/api/mailboxes/:id/${verb}`, wrap(async (req: any) => {
    const m = await mailboxOf(req.params.id);
    if (m.status === "burned" && verb !== "disconnect")
      throw new PilotError("This mailbox is burned, and burned is final. Retire it rather than warming it back.", 422);
    const [row] = await db.update(mailboxes).set({ status: status as any,
      restedUntil: verb === "rest" ? new Date(Date.now() + (req.body?.days ?? 7) * 86400e3) : null })
      .where(eq(mailboxes.id, m.id)).returning();
    await logAction(`mailbox.${verb === "rest" ? "rested" : verb + "ed"}`, { mailboxId: m.id, previous: m.status }, "owner");
    return { mailbox: safeMailbox(row), previous: m.status, note };
  }));

  // ---- missing actions -------------------------------------------------------------
  app.post("/api/drafts/:id/regenerate", wrap(async (req: any) => regenerateDraft(req.params.id, req.body?.guidance)));
  app.post("/api/review/bulk", wrap(async (req: any) => {
    if (!["approve", "reject"].includes(req.body?.action)) throw new PilotError("action must be approve or reject.");
    return bulkReview(req.body); }));
  app.post("/api/leads/:id/recompute-score", wrap(async (req: any) => recomputeScore(req.params.id)));
  app.post("/api/leads/recompute-scores", wrap(async (req: any) => recomputeScores(req.body ?? {})));
  app.patch("/api/leads/:id/tags", wrap(async (req: any) => setLeadTags(req.params.id, req.body ?? {})));
  app.get("/api/tags", async () => allTags());
  app.post("/api/bookings/:id/reschedule", wrap(async (req: any) =>
    rescheduleBooking(req.params.id, String(req.body?.startsAt ?? ""))));
  app.post("/api/inbox/:id/reply", wrap(async (req: any) => queueInboxReply(req.params.id, req.body ?? {})));
  app.post("/api/inbox/:id/draft-reply", wrap(async (req: any) => {
    const [thread] = await db.select().from(threads).where(eq(threads.id, req.params.id));
    if (!thread) throw new PilotError("Thread not found.", 404);
    const { draftReplyRouted } = await import("@ces/core");
    const [lead] = thread.leadId ? await db.select().from(leads).where(eq(leads.id, thread.leadId)) : [undefined];
    const { messages } = await import("@ces/db");
    const [inbound] = await db.select().from(messages)
      .where(and(eq(messages.threadId, thread.id), eq(messages.direction, "inbound"))).orderBy(desc(messages.createdAt)).limit(1);
    const r = await draftReplyRouted({ category: thread.classification ?? "other",
      firstName: lead?.firstName ?? undefined, inboundSubject: inbound?.subject, inboundBody: inbound?.bodyText,
      bookingUrl: "/book" });
    const [d] = await db.insert(drafts).values({ leadId: lead?.id, kind: "reply", subject: r.draft.subject,
      body: r.draft.body, claimTrace: r.draft.claimTrace, status: "pending_approval",
      reviewReason: "Reply draft — the owner approves the exact text" }).returning();
    return { draft: d, ai: r.meta, needsthe owner: true, note: "Draft only. Send it with POST /api/inbox/:id/reply and the exact final text." };
  }));

  // ---- notifications + digest ---------------------------------------------------------
  app.get("/api/notifications", async (req: any) => {
    const rows = await db.select().from(notifications).orderBy(desc(notifications.createdAt))
      .limit(Math.min(200, Math.max(1, Number(req.query?.limit ?? 50) || 50)));
    return { notifications: rows, unread: rows.filter((n) => !n.readAt).length };
  });
  app.post("/api/notifications/:id/read", wrap(async (req: any) => {
    const [n] = await db.update(notifications).set({ readAt: new Date() }).where(eq(notifications.id, req.params.id)).returning();
    if (!n) throw new PilotError("Notification not found.", 404); return n; }));
  app.post("/api/notifications/read-all", async () => {
    const rows = await db.update(notifications).set({ readAt: new Date() }).where(isNull(notifications.readAt)).returning({ id: notifications.id });
    return { read: rows.length }; });
  app.get("/api/digest/preview", async () => {
    const prefs = (await getSettings()).prefs;
    const since = new Date(Date.now() - 86400e3);
    const c = async (t: any, w: any) => (await db.select({ c: count() }).from(t).where(w))[0].c;
    const [review, positive, upcoming, openTasks, unread] = await Promise.all([
      c(drafts, eq(drafts.status, "pending_approval")),
      db.select().from(threads).where(gte(threads.createdAt, since)).then((r) =>
        r.filter((t) => ["interested", "meeting_ready", "asks_for_findings"].includes(t.classification ?? "")).length),
      db.select().from(bookings).where(and(eq(bookings.status, "confirmed"), gte(bookings.startsAt, new Date()))).orderBy(asc(bookings.startsAt)).limit(5),
      c(tasks, eq(tasks.status, "open")), c(notifications, isNull(notifications.readAt)),
    ]);
    const lines = [
      positive ? `${positive} positive repl${positive === 1 ? "y" : "ies"} in the last day — those first.` : "No new positive replies in the last day.",
      review ? `${review} draft(s) waiting for your eyes.` : "Review queue is clear.",
      upcoming.length ? `Next call: ${upcoming[0].name} at ${upcoming[0].startsAt.toISOString()} (${upcoming[0].timezone}).` : "No upcoming calls booked.",
      `${openTasks} open task(s), ${unread} unread notification(s).`,
      config.sendingMode === "demo" ? "Demo: Mailpit only, external sending off. Counts are real database counts." : "Gates decide every send.",
    ];
    return { title: "MailNex morning digest", lines, body: lines.join("\n"), prefs,
      scheduledFor: `${prefs.digestTime} ${prefs.digestTimezone}`, sent: false,
      note: "Preview of the in-app digest. It is not emailed anywhere." };
  });

  // ---- audit full + export --------------------------------------------------------------
  app.post("/api/audit/full", wrap(async (req: any) => {
    const b: any = req.body ?? {}; const url = String(b.url ?? "");
    const fixture = b.html || b.pdpHtml || b.collectionHtml || b.cartHtml;
    if (config.sendingMode === "demo" && !/ownerhassan\.com/.test(url) && !fixture)
      throw new PilotError("Demo environment: live audit is limited to example.com (your own site), or pass fixture html/pdpHtml/collectionHtml/cartHtml. Prospect audits unlock with your uploaded list in pilot.");
    if (!fixture && url && !b.refresh) { const hit = await cachedAudit(url);
      if (hit) return { audit: hit, cached: true, note: "Cached within 24h — a store is not re-fetched because a button was clicked twice. refresh:true re-fetches inside the rate limit." }; }
    const base0 = b.html ? auditHtml(String(b.html), url || "https://fixture.test/") : await fetchAudit(url);
    const seen = new Set(base0.observations.map((o) => o.id));
    const extras = b.html ? homepageExtras(String(b.html)).filter((o) => !seen.has(o.id)) : [];
    let audit: any = { ...base0, observations: [...base0.observations, ...extras] };
    const pages: any = {};
    if (b.pdpHtml || b.pdpPath) pages.pdp = b.pdpHtml ? auditPdpHtml(String(b.pdpHtml), b.pdpUrl ?? `${url}/products/fixture`)
      : auditPdpHtml((await fetchAuditPage(url, String(b.pdpPath))).html, url + b.pdpPath);
    if (b.collectionHtml || b.collectionPath) pages.collection = b.collectionHtml
      ? auditCollectionHtml(String(b.collectionHtml), `${url || "https://fixture.test"}/collections/all`)
      : auditCollectionHtml((await fetchAuditPage(url, String(b.collectionPath))).html, url + b.collectionPath);
    if (b.cartHtml || b.cart) pages.cart = b.cartHtml ? auditCartHtml(String(b.cartHtml), `${url || "https://fixture.test"}/cart`)
      : auditCartHtml((await fetchAuditPage(url, "/cart")).html, `${url}/cart`);
    audit = mergeAuditDepth(audit, { pdp: pages.pdp ?? null });
    const ids = new Set(audit.observations.map((o: any) => o.id));
    for (const page of [pages.collection, pages.cart]) if (page) {
      audit.observations.push(...page.observations.filter((o: any) => !ids.has(o.id)));
      page.painPointIds.forEach((id: string, i: number) => {
        if (audit.painPoints.length < 5 && !audit.painPointIds.includes(id)) {
          audit.painPoints.push(page.painPoints[i]); audit.painPointIds.push(id); } });
    }
    const analysis = await analyzeAuditRouted(audit);
    audit = { ...audit, analysis: analysis.analysis, pages: Object.keys(pages) };
    if (!fixture && url) await storeAuditCache(url, audit);
    await logEvent("audit.full_completed", { url: audit.url, observations: audit.observations.length, fixture: !!fixture });
    return { audit, ai: analysis.meta, score: scoreLead({ audit, hasWebsite: true }),
      note: "Source only: homepage + optional PDP/collection/cart page. No add-to-cart, no checkout, no forms, per-host rate limit, 24h cache." };
  }));
  app.get("/api/audits/:id/export", wrap(async (req: any, reply: any) => {
    const [a] = await db.select().from(audits).where(eq(audits.id, req.params.id));
    if (!a) throw new PilotError("Audit not found.", 404);
    const [co] = await db.select().from(companies).where(eq(companies.id, a.companyId));
    const findings: any = { ...((a.findings as any) ?? {}), painPoints: a.painPoints };
    if (req.query?.format === "html") return reply.type("text/html").send(auditExportHtml(findings, co?.name));
    if (req.query?.format === "md") return reply.type("text/markdown").send(auditExportMarkdown(findings, co?.name));
    return { auditId: a.id, company: co?.name ?? null, markdown: auditExportMarkdown(findings, co?.name),
      html: auditExportHtml(findings, co?.name), note: "?format=md or ?format=html for the file itself (printable)." };
  }));

  // ---- evals + pilot wizard ----------------------------------------------------------------
  app.get("/api/agent/evals", async () => ({ runs: await db.select().from(evalRuns).orderBy(desc(evalRuns.createdAt)).limit(20),
    note: "Run with: npm run agent:evals (mock) — live mode refuses without the owner's own key and the refusal block must pass 100%." }));
  app.get("/api/pilot/plan", wrap(async (req: any) => pilotPlan(req.query?.campaignId)));
  app.post("/api/pilot/prepare", wrap(async (req: any) => preparePilot(req.body ?? {})));
  app.post("/api/pilot/seed-test", wrap(async (req: any) => {
    const c: any = await getCampaign(String(req.body?.campaignId ?? ""));
    const to = normalizeEmail(String(req.body?.to ?? "seed@velvet-fashion.test"));
    if (config.sendingMode === "demo" && !/(\.test|example\.com|localhost)$/.test(to.split("@")[1] ?? ""))
      throw new PilotError("Demo seed tests go to .test / example.com / localhost only.");
    const sample = await sampleDraft(c.id, req.body?.leadId).catch(() => null);
    const step1 = sample?.steps?.[0];
    const j = await queues()[QUEUES.sender].add("seed-test", { demo: config.sendingMode === "demo", to, kind: "test",
      campaignId: c.id, approved: true, confidence: 0.9, lintClean: true,
      subject: `[SEED] ${step1?.subject ?? c.name}`,
      text: `${step1?.body ?? c.offer}\n\n— Seed test for "${c.name}". Read it like a prospect: subject, first line, signature, opt-out. Test mail never enters a prospect rate.`,
      idempotencyKey: `seed-${c.id}-${Date.now()}` });
    await logAction("pilot.seed_test_queued", { campaignId: c.id, to, demo: config.sendingMode === "demo" }, "owner");
    return { queued: true, jobId: j.id, to, demo: config.sendingMode === "demo",
      note: config.sendingMode === "demo" ? "In Mailpit shortly, through the same gates. It proves copy and plumbing, not inbox placement."
        : "Queued through the gates. Check the real inbox, spam folder and authentication headers yourself." };
  }));
}

async function backupStatus() {
  const dir = process.env.BACKUP_DIR ?? path.join(process.cwd(), ".local", "backups");
  try {
    const files = (await readdir(dir)).filter((f) => /\.(dump|sql|sql\.gz|json)$/.test(f)).sort().reverse();
    const rows = await Promise.all(files.slice(0, 10).map(async (f) => {
      const s = await stat(path.join(dir, f)); return { file: f, bytes: s.size, at: s.mtime.toISOString() }; }));
    return { dir, backups: rows, latest: rows[0] ?? null,
      note: rows.length ? "Restore is tested into a scratch database first — see docs/PC-START-GUIDE.md."
        : "No backup yet. Run: bash scripts/backup.sh" };
  } catch { return { dir, backups: [], latest: null, note: "No backup directory yet. Run: bash scripts/backup.sh" }; }
}

