// The missing everyday actions, shared by API + agent: draft regeneration
// (old version kept), score recompute, race-safe booking reschedule, bulk
// review with per-item gates, prospect tags, exact-text inbox reply queueing.
// Sending here only ever QUEUES through the worker's one gated sender.
import { and, desc, eq, gt, inArray, lt, sql } from "drizzle-orm";
import { audits, bookingEvents, bookings, campaigns, companies, db, drafts, enrollments, leads,
  meetingTypes, messages, offers, ownerProfile, reminders, threads, lockTx } from "@ces/db";
import { config, QUEUES } from "@ces/shared";
import { logAction, queues, suppressionCheck } from "./index.ts";
import { draftReplyRouted, generateSequence, sequenceConfidence } from "./ai-pipelines.ts";
import { scoreLead } from "./audit.ts";
import { PilotError, UUID_RE, latestAuditForLead, notify } from "./campaigns.ts";
import { lintDraft } from "./lint.ts";

export async function regenerateDraft(draftId: string, guidance?: string, actor = "owner", deps: any = {}) {
  if (!UUID_RE.test(draftId)) throw new PilotError("That is not a draft id.");
  const [old] = await db.select().from(drafts).where(eq(drafts.id, draftId));
  if (!old) throw new PilotError("Draft not found.", 404);
  if (old.status === "sent") throw new PilotError("That draft already sent. History is not rewritten — write a new follow-up instead.", 422);
  const [lead] = old.leadId ? await db.select().from(leads).where(eq(leads.id, old.leadId)) : [undefined];
  if (!lead) throw new PilotError("This draft has no prospect attached, so there is nothing honest to regenerate from.", 422);
  const [company] = lead.companyId ? await db.select().from(companies).where(eq(companies.id, lead.companyId)) : [undefined];
  const audit = await latestAuditForLead(lead); const findings: any = audit?.findings ?? {};
  const [profile] = await db.select().from(ownerProfile);
  let subject: string, body: string, claimTrace: string[] = [], meta: any, confidence = 70;
  if (old.kind === "reply") {
    const [thread] = await db.select().from(threads).where(eq(threads.leadId, lead.id)).orderBy(desc(threads.createdAt)).limit(1);
    const [inbound] = thread ? await db.select().from(messages)
      .where(and(eq(messages.threadId, thread.id), eq(messages.direction, "inbound")))
      .orderBy(desc(messages.createdAt)).limit(1) : [undefined];
    const r = await draftReplyRouted({ category: thread?.classification ?? "other", firstName: lead.firstName ?? undefined,
      company: company?.name, inboundSubject: inbound?.subject ?? old.subject, inboundBody: inbound?.bodyText,
      painPoints: (audit?.painPoints as string[]) ?? [], painPointIds: findings.painPointIds ?? [],
      signature: profile?.signature ?? undefined }, deps);
    ({ subject, body, claimTrace } = r.draft); meta = r.meta;
  } else {
    const [camp] = old.campaignId ? await db.select().from(campaigns).where(eq(campaigns.id, old.campaignId)) : [undefined];
    const [offer] = await db.select().from(offers).where(eq(offers.isPrimary, true));
    const step = old.stepNumber ?? 1;
    const input = { company: company?.name ?? lead.email.split("@")[1], firstName: lead.firstName ?? undefined,
      painPoints: (audit?.painPoints as string[]) ?? findings.painPoints ?? [], painPointIds: findings.painPointIds ?? [],
      offer: camp?.offer ?? offer?.description ?? "Shopify tracking and CRO fix",
      signature: profile?.signature ?? undefined, observations: findings.observations ?? [],
      auditConfidence: findings.confidence, score: lead.icpScore ?? undefined, guidance,
      steps: [{ step, delayDays: [0, 3, 7, 14][step - 1] ?? 0 }] };
    const r = await generateSequence(input, deps);
    const s = r.steps[0]; subject = s.subject; body = s.body; claimTrace = s.claimTrace; meta = r.meta;
    confidence = Math.round(sequenceConfidence(input, s).confidence * 100);
  }
  const [row] = await db.insert(drafts).values({ leadId: old.leadId, campaignId: old.campaignId, kind: old.kind,
    subject, body, status: "pending_approval", confidence, claimTrace, stepNumber: old.stepNumber,
    version: (old.version ?? 1) + 1, parentDraftId: old.id,
    reviewReason: `Regenerated v${(old.version ?? 1) + 1}${guidance ? ` — ${guidance.slice(0, 200)}` : ""}. Previous version kept.` }).returning();
  await logAction("draft.regenerated", { draftId: row.id, parentDraftId: old.id, version: row.version, ai: meta?.source, via: actor }, actor);
  return { draft: row, previous: { id: old.id, version: old.version, subject: old.subject, status: old.status }, ai: meta,
    note: "New version in review; the old one is untouched. Nothing was sent." };
}

export async function recomputeScore(leadId: string, actor = "owner") {
  const [lead] = await db.select().from(leads).where(eq(leads.id, leadId));
  if (!lead) throw new PilotError("Prospect not found.", 404);
  const [company] = lead.companyId ? await db.select().from(companies).where(eq(companies.id, lead.companyId)) : [undefined];
  const audit = await latestAuditForLead(lead);
  const findings: any = audit?.findings ?? null;
  const scored = scoreLead({ audit: findings?.observations ? findings : null, country: lead.country,
    title: lead.title, industry: company?.industry, hasWebsite: !!company?.domain });
  const previous = lead.icpScore;
  await db.update(leads).set({ icpScore: scored.score }).where(eq(leads.id, lead.id));
  await logAction("lead.score_recomputed", { leadId: lead.id, previous, score: scored.score, via: actor }, actor);
  return { leadId: lead.id, email: lead.email, previous, ...scored,
    auditUsed: audit ? { id: audit.id, status: audit.status } : null,
    note: audit ? "Scored from the latest audit plus country/title/niche." : "No audit yet, so this is country/title/niche only — audit before trusting it." };
}
export async function recomputeScores(input: { leadIds?: string[]; listTag?: string; limit?: number }, actor = "owner") {
  let ids = (input.leadIds ?? []).filter((x) => UUID_RE.test(x));
  if (!ids.length) {
    const rows = input.listTag
      ? await db.select({ id: leads.id }).from(leads).where(eq(leads.listTag, input.listTag)).limit(Math.min(500, Math.max(1, input.limit ?? 200)))
      : await db.select({ id: leads.id }).from(leads).limit(Math.min(500, Math.max(1, input.limit ?? 200)));
    ids = rows.map((r) => r.id);
  }
  const results = [];
  for (const id of ids.slice(0, 500)) results.push(await recomputeScore(id, actor).catch((e) => ({ leadId: id, error: e.message })));
  return { recomputed: results.filter((r: any) => !r.error).length, results };
}

/** Same advisory-lock + overlap re-check as booking; reminders rebuilt. */
export async function rescheduleBooking(bookingId: string, startsAt: string, actor = "owner") {
  if (!UUID_RE.test(bookingId)) throw new PilotError("That is not a booking id.");
  const start = new Date(startsAt);
  if (Number.isNaN(+start) || +start < Date.now()) throw new PilotError("Pick a future start time (ISO).");
  const [before] = await db.select().from(bookings).where(eq(bookings.id, bookingId));
  if (!before) throw new PilotError("Booking not found.", 404);
  if (before.status !== "confirmed") throw new PilotError(`This booking is ${before.status}; only a confirmed call can move.`, 422);
  const [t] = await db.select().from(meetingTypes).where(eq(meetingTypes.id, before.meetingTypeId));
  const end = new Date(+start + (t?.durationMinutes ?? 20) * 60e3);
  let row: any;
  try {
    row = await db.transaction(async (tx) => {
      await lockTx(tx, "booking");
      const clash = (await tx.select().from(bookings)
        .where(and(eq(bookings.status, "confirmed"), lt(bookings.startsAt, end), gt(bookings.endsAt, start))))
        .filter((b) => b.id !== bookingId);
      if (clash.length) return null;
      const [r] = await tx.update(bookings).set({ startsAt: start, endsAt: end }).where(eq(bookings.id, bookingId)).returning();
      await tx.delete(reminders).where(eq(reminders.bookingId, bookingId));
      for (const [kind, ms] of [["24h", 86400e3], ["1h", 3600e3]] as const)
        if (+start - ms > Date.now()) await tx.insert(reminders).values({ bookingId, kind, dueAt: new Date(+start - ms) });
      await tx.insert(bookingEvents).values({ bookingId, type: "rescheduled",
        data: { from: before.startsAt.toISOString(), to: start.toISOString(), via: actor } });
      return r;
    });
  } catch (e: any) {
    if (/bookings_confirmed_start_unique|duplicate key/.test(String(e?.message))) throw new PilotError("That slot was just taken.", 409, "SLOT_TAKEN");
    throw e;
  }
  if (!row) throw new PilotError("That time overlaps another confirmed call. Pick a free slot from /api/booking/slots.", 409, "SLOT_TAKEN");
  await logAction("booking.rescheduled", { bookingId, from: before.startsAt.toISOString(), to: start.toISOString(), via: actor }, actor);
  const { manageToken: _t, ...safe } = row;
  return { booking: safe, previousStartsAt: before.startsAt,
    reminders: await db.select().from(reminders).where(eq(reminders.bookingId, bookingId)),
    note: "Moved race-safely and reminders rebuilt. No email was sent by this action — tell them, or queue a reply." };
}

/** Bulk review, gates per item. Reply drafts are never bulk-approved. */
export async function bulkReview(input: { action: "approve" | "reject"; draftIds?: string[];
  minConfidence?: number; campaignId?: string; limit?: number; reason?: string }, actor = "owner") {
  let rows = input.draftIds?.length
    ? await db.select().from(drafts).where(inArray(drafts.id, input.draftIds.filter((x) => UUID_RE.test(x))))
    : (await db.select().from(drafts).where(eq(drafts.status, "pending_approval")).orderBy(desc(drafts.confidence)))
      .filter((d) => (!input.campaignId || d.campaignId === input.campaignId)
        && (input.action === "reject" || (d.confidence ?? 0) >= (input.minConfidence ?? 75)))
      .slice(0, Math.min(100, Math.max(0, input.limit ?? 50)));
  const done: any[] = [], skipped: any[] = [];
  for (const d of rows) {
    if (d.status !== "pending_approval") { skipped.push({ draftId: d.id, reason: `Already ${d.status}.` }); continue; }
    if (input.action === "approve") {
      if (d.kind === "reply") { skipped.push({ draftId: d.id, reason: "Reply drafts are never bulk-approved — a person wrote back." }); continue; }
      const lint = lintDraft({ subject: d.subject, body: d.body, claimTrace: (d.claimTrace as string[]) ?? [], step: d.stepNumber ?? 1 });
      if (!lint.clean) { skipped.push({ draftId: d.id, reason: `Lint: ${lint.issues.filter((i) => !i.startsWith("warning:")).join(" ")}` }); continue; }
      if (d.leadId) {
        const [lead] = await db.select().from(leads).where(eq(leads.id, d.leadId));
        if (lead && (await suppressionCheck(lead.email)).suppressed) {
          skipped.push({ draftId: d.id, reason: "Prospect is suppressed. Approving it would be a lie; the gate would refuse." }); continue; }
      }
    }
    await db.update(drafts).set(input.action === "approve" ? { status: "approved" }
      : { status: "rejected", reviewReason: input.reason ?? "Rejected in bulk review" }).where(eq(drafts.id, d.id));
    done.push({ draftId: d.id, subject: d.subject });
  }
  await logAction(`drafts.bulk_${input.action === "approve" ? "approved" : "rejected"}`,
    { count: done.length, skipped: skipped.length, via: actor }, actor);
  return { action: input.action, done: done.length, drafts: done, skipped,
    note: "Approving is not sending: the scheduler and canSend + finalCheck still decide each email." };
}

export async function setLeadTags(leadId: string, input: { tags?: string[]; add?: string[]; remove?: string[] }, actor = "owner") {
  const [lead] = await db.select().from(leads).where(eq(leads.id, leadId));
  if (!lead) throw new PilotError("Prospect not found.", 404);
  const clean = (v?: string[]) => (v ?? []).map((t) => String(t).trim().toLowerCase().slice(0, 60)).filter(Boolean);
  let tags = input.tags ? clean(input.tags) : [...((lead.tags as string[]) ?? [])];
  tags = [...new Set([...tags, ...clean(input.add)])].filter((t) => !clean(input.remove).includes(t)).slice(0, 30);
  const [row] = await db.update(leads).set({ tags }).where(eq(leads.id, leadId)).returning();
  await logAction("lead.tags_updated", { leadId, tags, via: actor }, actor);
  return { leadId, email: row.email, tags };
}
export async function allTags() {
  const rows = await db.select({ tags: leads.tags, listTag: leads.listTag }).from(leads);
  const counts = new Map<string, number>(); const lists = new Map<string, number>();
  for (const r of rows) { for (const t of (r.tags as string[]) ?? []) counts.set(t, (counts.get(t) ?? 0) + 1);
    if (r.listTag) lists.set(r.listTag, (lists.get(r.listTag) ?? 0) + 1); }
  return { tags: [...counts].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count),
    lists: [...lists].map(([listTag, count]) => ({ listTag, count })).sort((a, b) => b.count - a.count) };
}

/** Exact-text inbox reply. Queues only; suppressed people are refused here
 *  AND again in the gate. The sequence stays stopped (a person replied). */
export async function queueInboxReply(threadId: string, input: { body: string; subject?: string }, actor = "owner") {
  if (!UUID_RE.test(threadId)) throw new PilotError("That is not a thread id.");
  const body = String(input.body ?? "");
  if (body.trim().length < 2) throw new PilotError("The reply text is empty. Exact text only — nothing is written for you here.");
  const [thread] = await db.select().from(threads).where(eq(threads.id, threadId));
  if (!thread) throw new PilotError("Thread not found.", 404);
  const [lead] = thread.leadId ? await db.select().from(leads).where(eq(leads.id, thread.leadId)) : [undefined];
  const [last] = await db.select().from(messages)
    .where(and(eq(messages.threadId, thread.id), eq(messages.direction, "inbound")))
    .orderBy(desc(messages.createdAt)).limit(1);
  const to = lead?.email ?? last?.fromEmail;
  if (!to) throw new PilotError("That thread has nobody to reply to.", 422);
  const sup = await suppressionCheck(to);
  if (sup.suppressed) throw new PilotError(`${to} is suppressed (${(sup as any).reason}). People who said no stay no — this reply will not queue.`, 422, "SUPPRESSED");
  if (lead) await db.update(enrollments).set({ status: "replied" })
    .where(and(eq(enrollments.leadId, lead.id), eq(enrollments.status, "active")));
  const j = await queues()[QUEUES.sender].add("inbox-reply", { demo: config.sendingMode === "demo", to,
    kind: "reply", threadId: thread.id, leadId: lead?.id, approved: true, confidence: 0.95, lintClean: true,
    subject: input.subject ?? `Re: ${String(thread.subject ?? "your store").replace(/^Re:\s*/i, "")}`,
    text: body, idempotencyKey: `reply-${thread.id}-${Date.now()}` });
  await db.update(messages).set({ readAt: new Date() })
    .where(and(eq(messages.threadId, thread.id), eq(messages.direction, "inbound")));
  await logAction("reply.queued", { threadId: thread.id, to, exactText: true, via: actor }, actor);
  return { queued: true, jobId: j.id, to, demo: config.sendingMode === "demo",
    note: config.sendingMode === "demo" ? "Queued through canSend + finalCheck into Mailpit. Sequence stays stopped."
      : "Queued through canSend + finalCheck. Sequence stays stopped." };
}
export { notify };

// ---- import commit (one implementation: API body, by-id, agent card) -------
import { imports as importsTable, leadLists } from "@ces/db";
import { logEvent } from "./index.ts";
import { analyzeImport, parseCsvText, parseXlsx } from "./imports.ts";
import { suppressionSets } from "./planning-db.ts";

export async function commitImport(body: any, actor = "owner") {
  const format = String(body?.format ?? (body?.base64 ? "xlsx" : "csv")).toLowerCase();
  const table = format === "xlsx" ? await parseXlsx(Buffer.from(String(body.base64 ?? ""), "base64"), body.sheet)
    : parseCsvText(String(body?.csv ?? ""));
  const sup = await suppressionSets();
  const existing = await db.select({ email: leads.email }).from(leads);
  const a = analyzeImport(table, { mapping: body?.mapping, suppressedEmails: sup.emails,
    suppressedDomains: sup.domains, existingEmails: existing.map((e) => e.email) });
  if (!a.mapping.email) throw new PilotError(a.note);
  const listName = String(body.listName ?? "Uploaded list");
  let inserted = 0; const companyByKey = new Map<string, string>();
  for (const l of a.valid) {
    if ((await suppressionCheck(l.email)).suppressed) continue; // re-checked at write time
    let companyId: string | undefined;
    if (l.company || l.website) {
      const key = l.website ?? l.company!;
      companyId = companyByKey.get(key);
      if (!companyId) {
        const found = l.website ? await db.select().from(companies).where(eq(companies.domain, l.website)).limit(1) : [];
        if (found[0]) companyId = found[0].id;
        else { const [c] = await db.insert(companies).values({ name: (l.company ?? l.website)!, domain: l.website,
          country: l.country, industry: l.industry, platform: l.platform }).returning(); companyId = c.id; }
        companyByKey.set(key, companyId!);
      }
    }
    const r = await db.insert(leads).values({ email: l.email, companyId, firstName: l.firstName, lastName: l.lastName,
      title: l.title, country: l.country, notes: l.notes, source: `${format}_upload`,
      legalBasis: "uploaded_by_owner_assessment_required", listTag: listName,
      customFields: l.customFields, icpScore: l.website ? 70 : 55 }).onConflictDoNothing().returning();
    if (r.length) inserted++;
  }
  const [list] = await db.insert(leadLists).values({ name: listName, filename: body.filename, source: `${format}_upload`,
    rowsTotal: a.total, rowsInserted: inserted, rowsSkipped: a.total - inserted - a.counts.invalid,
    rowsInvalid: a.counts.invalid, columnMapping: a.mapping as any }).returning();
  await logEvent("list.uploaded", { listName, format, inserted, ...a.counts, via: actor });
  const [p] = await db.select().from(ownerProfile); let autopilotJob: any = null;
  if (body.runAutopilot !== false && p?.automationMode === "autopilot" && !p?.paused && inserted > 0)
    autopilotJob = (await queues()[QUEUES.scheduler].add("autopilot-run",
      { demo: config.sendingMode === "demo", listTag: listName, limit: Math.min(inserted, 10) })).id;
  return { format, listId: list.id, listName, total: a.total, inserted, counts: a.counts,
    problems: a.problems.slice(0, 20), mapping: a.mapping, autopilotJob };
}
export async function commitImportById(importId: string, input: { listName?: string; runAutopilot?: boolean } = {}, actor = "owner") {
  if (!UUID_RE.test(importId)) throw new PilotError("That is not an import id.");
  const [imp] = await db.select().from(importsTable).where(eq(importsTable.id, importId));
  if (!imp) throw new PilotError("Import not found. Preview the file again.", 404);
  if (imp.status === "committed") return { alreadyCommitted: true, importId: imp.id, report: imp.report,
    note: "Already committed — twice would not double-import, but it would lie about the counts." };
  if (!imp.rawCsv) throw new PilotError("This preview has no stored file (older row). Preview it again.", 422);
  const format = (imp.report as any)?.format ?? "csv";
  const result = await commitImport({ format, ...(format === "xlsx" ? { base64: imp.rawCsv } : { csv: imp.rawCsv }),
    mapping: imp.mapping, filename: imp.filename,
    listName: input.listName ?? (imp.report as any)?.listName ?? "Uploaded list",
    runAutopilot: input.runAutopilot }, actor);
  await db.update(importsTable).set({ status: "committed", listId: result.listId }).where(eq(importsTable.id, imp.id));
  await logAction("import.committed", { importId: imp.id, inserted: result.inserted, via: actor }, actor);
  return { importId: imp.id, ...result };
}
