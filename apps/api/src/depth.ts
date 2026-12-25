// Depth API (11 Dec, dashboard wave): activity pagination, prospect search
// + full prospect timeline, and the settings gaps (offers, availability,
// meeting types). Auth: the phase.ts hook covers all of these — note the
// availability routes live under /api/settings/* on purpose, because
// /api/booking/* is public (the /book page) and must never gain a write.
// Secrets: message headers are never returned (they carry the live
// unsubscribe token), bodies are token-redacted, booking manage tokens and
// mailbox credentials are never selected.
import { z } from "zod";
import { and, asc, count, desc, eq, gte, like, inArray, or, sql } from "drizzle-orm";
import { db, audits, availabilityOverrides, availabilityRules, bookings, campaigns, classifications,
  companies, deals, drafts, enrollments, events, leads, meetingTypes, messages, offers,
  suppressions, tasks, threads, trackingEvents, verifications } from "@ces/db";
import { config } from "@ces/shared";
import { ageHours, logAction, pageParams, redactTokens } from "@ces/core";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Prospect list with search/filters. Defaults reproduce the old route
 *  exactly (score desc, 200 rows, plain array) so existing screens keep
 *  working; ?meta=1 adds total/limit/offset for paged tables. */
export async function listLeads(q: any = {}) {
  const { limit, offset } = pageParams(q, 200, 500);
  const conds: any[] = [];
  if (q.q) { const pattern = `%${String(q.q).trim().replace(/[%_\\]/g, "\\$&")}%`;
    conds.push(or(like(leads.email, pattern), like(leads.firstName, pattern), like(leads.lastName, pattern),
      like(leads.title, pattern), like(companies.name, pattern), like(companies.domain, pattern))); }
  if (q.status) conds.push(eq(leads.status, String(q.status) as any));
  if (q.country) conds.push(like(leads.country, String(q.country).trim().replace(/[%_\\]/g, ""))); // stored case varies by import
  if (q.niche) conds.push(like(companies.industry, `%${String(q.niche).replace(/[%_\\]/g, "\\$&")}%`));
  if (q.platform) conds.push(like(companies.platform, `%${String(q.platform).replace(/[%_\\]/g, "\\$&")}%`));
  if (q.listTag) conds.push(eq(leads.listTag, String(q.listTag)));
  if (q.minScore !== undefined && Number.isFinite(Number(q.minScore)))
    conds.push(gte(leads.icpScore, Number(q.minScore)));
  const where = conds.length ? and(...conds) : undefined;
  const [rows, total] = await Promise.all([
    db.select({ lead: leads, company: companies }).from(leads)
      .leftJoin(companies, eq(leads.companyId, companies.id)).where(where)
      .orderBy(desc(leads.icpScore), desc(leads.createdAt)).limit(limit).offset(offset),
    db.select({ c: count() }).from(leads).leftJoin(companies, eq(leads.companyId, companies.id))
      .where(where).then((r) => r[0].c),
  ]);
  // Latest verification per row, so the prospects table shows the real
  // state instead of "in record".
  const ids = rows.map((r) => r.lead.id);
  const vers = ids.length ? await db.select({ leadId: verifications.leadId, status: verifications.status,
      checkedAt: verifications.checkedAt }).from(verifications)
    .where(inArray(verifications.leadId, ids)).orderBy(desc(verifications.checkedAt)) : [];
  const latest = new Map<string, string>();
  for (const v of vers) if (!latest.has(v.leadId)) latest.set(v.leadId, v.status);
  return { rows: rows.map((r) => ({ ...r, lead: { ...r.lead, verificationStatus: latest.get(r.lead.id) ?? null } })),
    total, limit, offset, hasMore: offset + rows.length < total };
}

const safeMessage = (m: any) => ({ id: m.id, threadId: m.threadId, enrollmentId: m.enrollmentId,
  mailboxId: m.mailboxId, direction: m.direction, fromEmail: m.fromEmail, toEmail: m.toEmail,
  subject: m.subject, bodyText: redactTokens(m.bodyText), status: m.status, kind: m.kind,
  campaignId: m.campaignId, step: m.step, trackOpens: m.trackOpens, trackClicks: m.trackClicks, readAt: m.readAt,
  sentAt: m.sentAt, createdAt: m.createdAt }); // headers/idempotency/provider ids dropped

export async function registerDepth(app: any) {
  // ---- activity pagination -------------------------------------------------
  app.get("/api/events", async (req: any) => {
    const { limit, offset } = pageParams(req.query, 50, 200);
    const type = req.query?.type ? String(req.query.type) : null;
    // Exact type, or a family with a trailing dot ("send.blocked" / "send.").
    const where = type ? (type.endsWith(".") || type === "send.blocked"
      ? sql`${events.type} like ${type.replace(/[%_\\]/g, "\\$&") + "%"}` : eq(events.type, type)) : undefined;
    const [rows, total] = await Promise.all([
      db.select().from(events).where(where).orderBy(desc(events.createdAt)).limit(limit).offset(offset),
      db.select({ c: count() }).from(events).where(where).then((r) => r[0].c),
    ]);
    return { events: rows.map((e) => ({ ...e, kind: e.type, at: e.createdAt })), total, limit, offset,
      hasMore: offset + rows.length < total,
      nextOffset: offset + rows.length < total ? offset + rows.length : null,
      demo: config.sendingMode === "demo" };
  });

  // ---- prospect detail + timeline ------------------------------------------
  app.get("/api/leads/:id", async (req: any, reply: any) => {
    if (!UUID.test(String(req.params.id))) return reply.code(400).send({ error: "That is not a prospect id." });
    const [lead] = await db.select().from(leads).where(eq(leads.id, req.params.id));
    if (!lead) return reply.code(404).send({ error: "Prospect not found." });
    const domain = lead.email.split("@")[1] ?? "";
    const [company, verificationRows, draftRows, threadRows, enrollmentRows, bookingRows,
      dealRows, taskRows, suppressionRows, eventRows] = await Promise.all([
      lead.companyId ? db.select().from(companies).where(eq(companies.id, lead.companyId)).then((r) => r[0] ?? null) : null,
      db.select().from(verifications).where(eq(verifications.leadId, lead.id)).orderBy(desc(verifications.checkedAt)),
      db.select().from(drafts).where(eq(drafts.leadId, lead.id)).orderBy(desc(drafts.createdAt)),
      db.select().from(threads).where(eq(threads.leadId, lead.id)).orderBy(desc(threads.createdAt)),
      db.select({ enrollment: enrollments, campaign: campaigns }).from(enrollments)
        .leftJoin(campaigns, eq(enrollments.campaignId, campaigns.id)).where(eq(enrollments.leadId, lead.id)),
      db.select({ id: bookings.id, meetingTypeId: bookings.meetingTypeId, campaignId: bookings.campaignId,
        name: bookings.name, email: bookings.email, timezone: bookings.timezone, startsAt: bookings.startsAt,
        endsAt: bookings.endsAt, status: bookings.status, noShow: bookings.noShow, notes: bookings.notes,
        createdAt: bookings.createdAt }).from(bookings) // manageToken never selected
        .where(or(eq(bookings.leadId, lead.id), eq(bookings.email, lead.email))).orderBy(desc(bookings.startsAt)),
      db.select().from(deals).where(eq(deals.leadId, lead.id)).orderBy(desc(deals.createdAt)),
      db.select().from(tasks).where(eq(tasks.leadId, lead.id)).orderBy(desc(tasks.createdAt)),
      db.select().from(suppressions).where(or(eq(suppressions.email, lead.email), eq(suppressions.domain, domain))),
      db.select().from(events).where(or(eq(events.entityId, lead.id),
        sql`json_unquote(json_extract(${events.data}, '$.to')) = ${lead.email}`, sql`json_unquote(json_extract(${events.data}, '$.from')) = ${lead.email}`,
        sql`json_unquote(json_extract(${events.data}, '$.leadId')) = ${lead.id}`, sql`json_unquote(json_extract(${events.data}, '$.lead')) = ${lead.email}`))
        .orderBy(desc(events.createdAt)).limit(100),
    ]);
    const threadIds = threadRows.map((t) => t.id);
    const enrollmentIds = enrollmentRows.map((e) => e.enrollment.id);
    const [auditRows, messageRows, classRows, meetingRows] = await Promise.all([
      lead.companyId ? db.select().from(audits).where(eq(audits.companyId, lead.companyId)).orderBy(desc(audits.createdAt)) : [],
      db.select().from(messages).where(or(eq(messages.toEmail, lead.email), eq(messages.fromEmail, lead.email),
        ...(threadIds.length ? [inArray(messages.threadId, threadIds)] : []),
        ...(enrollmentIds.length ? [inArray(messages.enrollmentId, enrollmentIds)] : [])))
        .orderBy(asc(messages.createdAt)).limit(200),
      threadIds.length ? db.select().from(classifications).where(inArray(classifications.threadId, threadIds))
        .orderBy(desc(classifications.createdAt)) : [],
      db.select({ id: meetingTypes.id, name: meetingTypes.name }).from(meetingTypes),
    ]);
    const trackingRows = await db.select().from(trackingEvents)
      .where(or(eq(trackingEvents.leadId, lead.id),
        ...(messageRows.length ? [inArray(trackingEvents.messageId, messageRows.map((m) => m.id))] : [])))
      .orderBy(desc(trackingEvents.createdAt)).limit(100);
    const meetingName = new Map(meetingRows.map((m) => [m.id, m.name]));
    const safeMessages = messageRows.map(safeMessage);
    const timeline = [
      { at: lead.createdAt, kind: "lead.created", title: "Prospect added", detail: `${lead.source}${lead.listTag ? ` · ${lead.listTag}` : ""}` },
      ...verificationRows.map((v) => ({ at: v.checkedAt, kind: "verification", title: `Verified: ${v.status.replace(/_/g, " ")}`, detail: v.provider === "mock" ? "Mock verifier — no key yet." : v.provider })),
      ...auditRows.map((a) => ({ at: a.createdAt, kind: "audit", title: `Store audit (${a.status.replace(/_/g, " ")})`, detail: ((a.painPoints as string[]) ?? []).slice(0, 3).join(" · ") || null })),
      ...draftRows.map((d) => ({ at: d.createdAt, kind: "draft", title: `Draft step ${d.stepNumber ?? 1} — ${d.status.replace(/_/g, " ")}`, detail: d.subject })),
      ...enrollmentRows.map((e) => ({ at: e.enrollment.createdAt, kind: "enrollment", title: `Enrolled${e.campaign ? ` in ${e.campaign.name}` : ""}`, detail: `${e.enrollment.status} · step ${e.enrollment.currentStep} · ${e.enrollment.lane} lane` })),
      ...safeMessages.map((m) => ({ at: m.sentAt ?? m.createdAt, kind: m.direction === "outbound" ? "message.sent" : "message.received",
        title: m.direction === "outbound" ? `Sent: ${m.subject}` : `Reply: ${m.subject}`, detail: m.bodyText.slice(0, 240) })),
      ...classRows.map((c) => ({ at: c.createdAt, kind: "classification", title: `Reply classified: ${c.category.replace(/_/g, " ")}`, detail: c.source })),
      ...bookingRows.map((b) => ({ at: b.createdAt, kind: "booking", title: `Booked ${meetingName.get(b.meetingTypeId) ?? "a call"}`, detail: `${b.startsAt.toISOString()} · ${b.timezone} · ${b.status}` })),
      ...dealRows.map((d) => ({ at: d.createdAt, kind: "deal", title: `Deal: ${d.stage.replace(/_/g, " ")}`, detail: d.notes })),
      ...taskRows.map((t) => ({ at: t.createdAt, kind: "task", title: t.title, detail: t.status })),
      ...suppressionRows.map((s) => ({ at: s.createdAt, kind: "suppression", title: `Suppressed (${s.reason.replace(/_/g, " ")})`, detail: s.note })),
      ...trackingRows.map((e) => ({ at: e.createdAt, kind: `tracking.${e.type}`,
        title: { open: "Email opened", click: `Link clicked (${e.linkKind ?? "link"})`,
          audit_view: "Audit page viewed", booking_view: "Booking page viewed" }[e.type] ?? e.type,
        detail: e.classification === "human_likely" ? "Looks like a person (proxies blur this)."
          : `Probably a machine: ${e.classification.replace(/_/g, " ")}${e.uaClass ? ` · ${e.uaClass}` : ""}.` })),
      ...eventRows.map((e: any) => ({ at: e.createdAt, kind: e.type, title: e.type,
        detail: String(e.data?.message ?? e.data?.note ?? e.data?.reason ?? "").slice(0, 240) || null })),
    ].filter((x) => x.at).sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
    return { lead, company, audit: auditRows[0] ?? null, audits: auditRows,
      verification: verificationRows[0] ?? null, verifications: verificationRows,
      drafts: draftRows.map((d) => ({ ...d, ageHours: ageHours(d.createdAt) })),
      threads: threadRows, classifications: classRows, messages: safeMessages,
      enrollments: enrollmentRows.map((e) => ({ ...e.enrollment, campaign: e.campaign })),
      bookings: bookingRows.map((b) => ({ ...b, meetingType: meetingName.get(b.meetingTypeId) ?? null })),
      deals: dealRows, tasks: taskRows, suppressions: suppressionRows,
      suppressed: suppressionRows.length > 0, events: eventRows,
      tracking: trackingRows.map((e) => ({ id: e.id, type: e.type, at: e.createdAt,
        classification: e.classification, uaClass: e.uaClass, linkKind: e.linkKind,
        step: e.step, campaignId: e.campaignId, messageId: e.messageId, demo: e.demo })),
      timeline,
      demo: config.sendingMode === "demo",
      note: "Headers, unsubscribe/audit/booking tokens and credentials are never returned here." };
  });

  // Offers moved to apps/api/src/offers.ts (Stage 1 first-class offers).

  // ---- availability + meeting types (authenticated settings, NOT /api/booking)
  app.get("/api/settings/availability", async () => ({
    timezone: "Asia/Dhaka",
    rules: await db.select().from(availabilityRules).orderBy(asc(availabilityRules.weekday), asc(availabilityRules.startTime)),
    overrides: await db.select().from(availabilityOverrides).orderBy(asc(availabilityOverrides.date)),
    meetingTypes: await db.select().from(meetingTypes).orderBy(asc(meetingTypes.createdAt)),
    note: "Weekday 0 = Sunday. Times are Asia/Dhaka wall clock; /book converts for the prospect.",
  }));
  const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "HH:MM");
  app.put("/api/settings/availability", async (req: any, reply: any) => {
    const b = z.object({ rules: z.array(z.object({ weekday: z.number().int().min(0).max(6),
      startTime: time, endTime: time })).max(40) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Rules need weekday 0–6 and HH:MM start/end times." });
    if (b.data.rules.some((r) => r.startTime >= r.endTime))
      return reply.code(400).send({ error: "Every availability window must end after it starts." });
    const rules = await db.transaction(async (tx) => {
      await tx.delete(availabilityRules);
      return b.data.rules.length
        ? tx.insert(availabilityRules).values(b.data.rules.map((r) => ({ ...r, timezone: "Asia/Dhaka" }))).returning()
        : [];
    });
    await logAction("availability.updated", { windows: rules.length }, "owner");
    return { rules, timezone: "Asia/Dhaka",
      note: rules.length ? "Saved. /book uses these windows immediately." : "No windows — /book will offer no slots until you add some." };
  });
  app.post("/api/settings/availability/overrides", async (req: any, reply: any) => {
    const b = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), isOff: z.boolean().default(true),
      startTime: time.optional(), endTime: time.optional(), note: z.string().max(300).optional() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Give a date like 2026-12-25." });
    const [o] = await db.insert(availabilityOverrides).values(b.data)
      .onConflictDoUpdate({ target: availabilityOverrides.date, set: b.data }).returning();
    await logAction("availability.override", { date: o.date, isOff: o.isOff }, "owner"); return o;
  });
  app.delete("/api/settings/availability/overrides/:date", async (req: any, reply: any) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(req.params.date))) return reply.code(400).send({ error: "Give a date like 2026-12-25." });
    const rows = await db.delete(availabilityOverrides)
      .where(eq(availabilityOverrides.date, String(req.params.date))).returning();
    return { removed: rows.length > 0 };
  });
  app.patch("/api/settings/meeting-types/:id", async (req: any, reply: any) => {
    if (!UUID.test(String(req.params.id))) return reply.code(400).send({ error: "That is not a meeting type id." });
    const b = z.object({ name: z.string().min(2).max(200).optional(),
      durationMinutes: z.number().int().min(5).max(240).optional(), bufferMinutes: z.number().int().min(0).max(120).optional(),
      minimumNoticeHours: z.number().int().min(0).max(336).optional(), maxPerDay: z.number().int().min(1).max(20).optional(),
      location: z.string().max(300).optional(), isActive: z.boolean().optional(),
      description: z.string().max(1000).nullable().optional(),
      offerId: z.string().uuid().nullable().optional() }).safeParse(req.body);
    if (!b.success || !Object.keys(b.data).length) return reply.code(400).send({ error: "Check the meeting type values." });
    const [t] = await db.update(meetingTypes).set(b.data).where(eq(meetingTypes.id, req.params.id)).returning();
    if (!t) return reply.code(404).send({ error: "Meeting type not found." });
    await logAction("meeting_type.updated", { id: t.id, fields: Object.keys(b.data) }, "owner"); return t;
  });
}
