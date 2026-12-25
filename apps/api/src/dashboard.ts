// GET /api/dashboard/summary — ONE real aggregate for the whole MailNex
// dashboard. Every number is counted from Postgres/Redis at request time.
// Honesty rules (packages/core/src/dashboard.ts): unmeasured rates are null,
// never 0%; counted zeros stay zero; funnel steps that count different
// populations get no conversion; demo is labelled, mock AI cost is $0 and
// said so. Auth: the phase.ts onRequest hook covers every /api/* route
// except login/public/booking, so this route is 401 unauthenticated
// (smoke-asserted). Single owner, small data: parallel column-trimmed
// queries, no N+1, no message bodies, no tokens/secrets ever selected.
import IORedis from "ioredis";
import { and, count, desc, eq, gte, isNull, sql } from "drizzle-orm";
import { db, aiRuns, audits, automationActions, bookings, campaigns, classifications, companies,
  deadLetters, deals, domains, drafts, enrollments, events, imports, leadLists, leads,
  mailboxHealthEvents, mailboxes, meetingTypes, messages, outbox, ownerProfile, reminders,
  offers, suppressions, tasks, threads, verifications } from "@ces/db";
import { config, QUEUES } from "@ces/shared";
import { transactionalStatus } from "@ces/email";
import { POSITIVE, ageHours, avgOrNull, buildFunnel, capacityPlan, countBy, mailboxHealthScore,
  loadTrackingStats, queues, rateWithDenominator, ratio, scoreBands, speedToReplyHours, stepFromIdempotencyKey,
  toCents, tzDayKey, validateRules, offerCompleteness, offerPriceText } from "@ces/core";

let _redis: IORedis | undefined;
const redis = () => (_redis ??= new IORedis(config.redisUrl,
  { maxRetriesPerRequest: 2, connectTimeout: 1000 }).on("error", () => {}));
const withTimeout = <T>(p: Promise<T>, ms: number, fallback: T): Promise<T> =>
  Promise.race([p.catch(() => fallback), new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);
const distinct = (xs: (string | null | undefined)[]) => new Set(xs.filter(Boolean) as string[]);
const OPEN_STAGES = ["replied", "qualified", "call_booked", "call_done", "proposal_sent"];
const ALL_STAGES = [...OPEN_STAGES, "won", "lost", "nurture"]; // PRD FR-J1

/** Campaign rows with real attribution. Sends exact via enrollment;
 *  replies/positives/bounces/bookings without a campaign id by enrolled
 *  lead (a lead in two campaigns can count in both — noted in the API). */
export function campaignRows(d: any) {
  const enrCampaign = new Map(d.enrollments.map((e: any) => [e.id, e.campaignId]));
  const threadLead = new Map(d.threads.map((t: any) => [t.id, t.leadId]));
  return d.campaigns.map((c: any) => {
    const mine = d.enrollments.filter((e: any) => e.campaignId === c.id);
    const leadIds = distinct(mine.map((e: any) => e.leadId));
    const byLead = (ids: (string | null | undefined)[]) =>
      new Set(ids.filter((x): x is string => !!x && leadIds.has(x))).size;
    const bounceThreads = d.classifications
      .filter((x: any) => ["hard_bounce", "soft_bounce"].includes(x.category))
      .map((x: any) => (x.threadId ? threadLead.get(x.threadId) : null));
    return {
      ...c, mode: c.automationMode,
      prospects: leadIds.size, enrolled: mine.length,
      activeEnrollments: mine.filter((e: any) => e.status === "active").length,
      // Cold + follow-up only, exact via campaign id (new sends) or the
      // enrollment (older rows). Test sends to Mailpit never count here.
      sent: d.messages.filter((m: any) => m.direction === "outbound"
        && (m.kind ? ["cold", "followup"].includes(m.kind) : true)
        && (m.campaignId === c.id || (m.enrollmentId && enrCampaign.get(m.enrollmentId) === c.id))).length,
      trackOpens: c.trackOpens ?? false, trackClicks: c.trackClicks ?? false,
      tracking: (d.trackingByCampaign ?? {})[c.id] ?? null,
      replies: byLead(d.messages.filter((m: any) => m.direction === "inbound")
        .map((m: any) => (m.threadId ? threadLead.get(m.threadId) : null))),
      positive: byLead(d.threads.filter((t: any) => POSITIVE.includes(t.classification ?? "")).map((t: any) => t.leadId)),
      booked: d.bookings.filter((b: any) => b.status !== "cancelled"
        && (b.campaignId ? b.campaignId === c.id : !!b.leadId && leadIds.has(b.leadId))).length,
      bounces: byLead(bounceThreads),
      draftsWaiting: (d.drafts ?? []).filter((x: any) => x.campaignId === c.id && x.status === "pending_approval").length,
    };
  });
}
export async function loadCampaignRows() {
  const [c, e, m, t, b, cl, dr] = await Promise.all([
    db.select().from(campaigns).orderBy(desc(campaigns.createdAt)), db.select().from(enrollments),
    db.select({ direction: messages.direction, enrollmentId: messages.enrollmentId, threadId: messages.threadId, kind: messages.kind, campaignId: messages.campaignId }).from(messages),
    db.select().from(threads), db.select({ campaignId: bookings.campaignId, leadId: bookings.leadId, status: bookings.status }).from(bookings),
    db.select({ category: classifications.category, threadId: classifications.threadId }).from(classifications),
    db.select({ campaignId: drafts.campaignId, status: drafts.status }).from(drafts)]);
  const tracking = await loadTrackingStats({ days: 30, recentLimit: 0 }).catch(() => null);
  return campaignRows({ campaigns: c, enrollments: e, messages: m, threads: t, bookings: b, classifications: cl, drafts: dr,
    trackingByCampaign: Object.fromEntries((tracking?.byCampaign ?? []).map((r: any) => [r.id, r])) });
}

async function systemProbes() {
  const queueDepths = await withTimeout(Promise.all(Object.values(QUEUES).map(async (name) => {
    const c: any = await withTimeout(queues()[name].getJobCounts("waiting", "active", "failed", "delayed"), 1200, null as any);
    return c ? { name, waiting: (c.waiting ?? 0) + (c.delayed ?? 0), active: c.active ?? 0, failed: c.failed ?? 0 }
      : { name, waiting: null, active: null, failed: null };
  })), 2500, Object.values(QUEUES).map((name) => ({ name, waiting: null, active: null, failed: null })));
  // Mailpit exists only in demo (production compose keeps it behind
  // --profile demo), so outside demo it is NOT APPLICABLE — null, never a
  // permanent red "Down" for a service that is deliberately absent, and no
  // 800ms probe wasted on every dashboard load. The one exception is an
  // explicit TRANSACTIONAL_PROVIDER=mailpit, which pilot/live refuse anyway
  // and which the status below explains.
  const transactional = transactionalStatus();
  const mailpitRelevant = config.sendingMode === "demo" || transactional.provider === "mailpit";
  const mailpitUrl = process.env.MAILPIT_HTTP ?? "http://127.0.0.1:58025";
  const [heartbeat, redisOk, mailpitOk] = await Promise.all([
    withTimeout(redis().get("worker:heartbeat"), 1000, null as string | null),
    withTimeout(redis().ping().then((r) => r === "PONG"), 1000, false),
    mailpitRelevant
      ? fetch(`${mailpitUrl}/api/v1/info`, { signal: AbortSignal.timeout(800) }).then((r) => r.ok).catch(() => false)
      : Promise.resolve(null as boolean | null),
  ]);
  return { queueDepths, heartbeat, redisOk, mailpitOk, mailpitRelevant, transactional };
}

export async function dashboardSummary(now = new Date()) {
  const today = tzDayKey(now);
  const since30 = new Date(now.getTime() - 30 * 86400e3);
  const [profile, leadRows, companyRows, msgRows, draftRows, auditRows, threadRows, classRows,
    bookingRows, dealRows, taskRows, campaignList, enrollmentRows, verificationRows, listRows,
    listCount, aiRows, mailboxRows, domainRows, suppressionRows, event30, recentEvents,
    actionRecent, deadLetterRows, outboxPending, lastSweep, lastHealth, meetingRows,
    reminderRows, probes] = await Promise.all([
    db.select().from(ownerProfile).then((r) => r[0]),
    db.select({ id: leads.id, email: leads.email, companyId: leads.companyId, country: leads.country,
      status: leads.status, icpScore: leads.icpScore, createdAt: leads.createdAt }).from(leads),
    db.select({ id: companies.id, name: companies.name, industry: companies.industry, country: companies.country }).from(companies),
    db.select({ id: messages.id, threadId: messages.threadId, enrollmentId: messages.enrollmentId,
      mailboxId: messages.mailboxId, direction: messages.direction, fromEmail: messages.fromEmail,
      toEmail: messages.toEmail, subject: messages.subject, status: messages.status,
      idempotencyKey: messages.idempotencyKey, sentAt: messages.sentAt, createdAt: messages.createdAt,
      kind: messages.kind, campaignId: messages.campaignId, step: messages.step, readAt: messages.readAt,
      trackOpens: messages.trackOpens, trackClicks: messages.trackClicks }).from(messages),
    db.select({ id: drafts.id, leadId: drafts.leadId, campaignId: drafts.campaignId, kind: drafts.kind,
      status: drafts.status, confidence: drafts.confidence, claimTrace: drafts.claimTrace,
      stepNumber: drafts.stepNumber, subject: drafts.subject, createdAt: drafts.createdAt }).from(drafts),
    db.select({ id: audits.id, companyId: audits.companyId, status: audits.status, painPoints: audits.painPoints,
      createdAt: audits.createdAt,
      confidence: sql<number | null>`case when json_unquote(json_extract(${audits.findings}, '$.confidence')) regexp '^[0-9.]+$' then cast(json_unquote(json_extract(${audits.findings}, '$.confidence')) as decimal(10,4)) end` }).from(audits),
    db.select().from(threads),
    db.select({ category: classifications.category, threadId: classifications.threadId, createdAt: classifications.createdAt }).from(classifications),
    // manageToken deliberately NOT selected.
    db.select({ id: bookings.id, meetingTypeId: bookings.meetingTypeId, leadId: bookings.leadId,
      campaignId: bookings.campaignId, name: bookings.name, email: bookings.email, timezone: bookings.timezone,
      startsAt: bookings.startsAt, endsAt: bookings.endsAt, status: bookings.status, noShow: bookings.noShow,
      createdAt: bookings.createdAt }).from(bookings),
    db.select().from(deals), db.select().from(tasks),
    db.select().from(campaigns).orderBy(desc(campaigns.createdAt)),
    db.select().from(enrollments),
    db.select({ leadId: verifications.leadId, status: verifications.status, provider: verifications.provider,
      checkedAt: verifications.checkedAt }).from(verifications).orderBy(desc(verifications.checkedAt)),
    db.select().from(leadLists).orderBy(desc(leadLists.createdAt)).limit(1),
    db.select({ c: count() }).from(leadLists).then((r) => r[0].c),
    db.select({ task: aiRuns.task, provider: aiRuns.provider, costUsd: aiRuns.costUsd, createdAt: aiRuns.createdAt }).from(aiRuns),
    // encryptedCredentials deliberately NOT selected.
    db.select({ id: mailboxes.id, domainId: mailboxes.domainId, email: mailboxes.email, provider: mailboxes.provider,
      status: mailboxes.status, dailyCap: mailboxes.dailyCap, healthScore: mailboxes.healthScore,
      restedUntil: mailboxes.restedUntil, lastError: mailboxes.lastError, lastSyncAt: mailboxes.lastSyncAt }).from(mailboxes),
    db.select().from(domains),
    db.select({ id: suppressions.id, reason: suppressions.reason }).from(suppressions),
    db.select({ type: events.type, data: events.data, createdAt: events.createdAt }).from(events).where(gte(events.createdAt, since30)),
    db.select({ type: events.type, data: events.data, createdAt: events.createdAt }).from(events).orderBy(desc(events.createdAt)).limit(120),
    db.select({ createdAt: automationActions.createdAt }).from(automationActions)
      .where(gte(automationActions.createdAt, new Date(now.getTime() - 2 * 86400e3))),
    db.select({ id: deadLetters.id, queue: deadLetters.queue, error: deadLetters.error, createdAt: deadLetters.createdAt })
      .from(deadLetters).orderBy(desc(deadLetters.createdAt)),
    db.select({ c: count() }).from(outbox).where(isNull(outbox.dispatchedAt)).then((r) => r[0].c),
    db.select({ at: events.createdAt }).from(events).where(eq(events.type, "system.swept"))
      .orderBy(desc(events.createdAt)).limit(1).then((r) => r[0]?.at ?? null),
    db.select({ at: mailboxHealthEvents.createdAt }).from(mailboxHealthEvents)
      .orderBy(desc(mailboxHealthEvents.createdAt)).limit(1).then((r) => r[0]?.at ?? null),
    db.select({ id: meetingTypes.id, name: meetingTypes.name, slug: meetingTypes.slug }).from(meetingTypes),
    db.select({ id: reminders.id, bookingId: reminders.bookingId, kind: reminders.kind, dueAt: reminders.dueAt })
      .from(reminders).where(isNull(reminders.sentAt)),
    systemProbes(),
  ]);
  const demo = config.sendingMode === "demo";
  const rules = validateRules((profile?.rulesOverrides as any) ?? {}).effective;
  const outbound = msgRows.filter((m) => m.direction === "outbound");
  const inbound = msgRows.filter((m) => m.direction === "inbound");
  const sentAt = (m: any) => m.sentAt ?? m.createdAt;
  const sentToday = outbound.filter((m) => tzDayKey(sentAt(m)) === today).length;
  // messages.kind (migration 0003) ends the old lie where booking
  // confirmations and Mailpit tests inflated "sent". sentTotal/sentToday
  // stay all-outbound for the existing screens; cold numbers sit beside
  // them and every RATE now divides by cold mail only.
  const coldOut = outbound.filter((m) => ["cold", "followup"].includes(m.kind));
  const coldSentToday = coldOut.filter((m) => tzDayKey(sentAt(m)) === today).length;
  const sentByKind = Object.fromEntries(["cold", "followup", "reply", "booking", "transactional", "test"]
    .map((k) => [k, outbound.filter((m) => m.kind === k).length]));
  const tracking = await loadTrackingStats({ days: 30, recentLimit: 10 }).catch(() => null);
  const offerRows = await db.select().from(offers);
  const threadLead = new Map(threadRows.map((t) => [t.id, t.leadId]));
  const companyById = new Map(companyRows.map((c) => [c.id, c]));
  const leadById = new Map(leadRows.map((l) => [l.id, l]));
  const positiveThreads = threadRows.filter((t) => POSITIVE.includes(t.classification ?? ""));
  const liveBookings = bookingRows.filter((b) => b.status !== "cancelled");
  const pendingDrafts = draftRows.filter((d) => d.status === "pending_approval");
  const openDeals = dealRows.filter((d) => OPEN_STAGES.includes(d.stage));
  const wonDeals = dealRows.filter((d) => d.stage === "won");

  // Latest verification per lead (rows already newest-first).
  const latestVerification = new Map<string, string>();
  for (const v of verificationRows) if (!latestVerification.has(v.leadId)) latestVerification.set(v.leadId, v.status);
  const verCount = (s: string) => [...latestVerification.values()].filter((x) => x === s).length;

  // Deliverability, 30 days, denominators attached (same record as /api/analytics).
  const sent30 = coldOut.filter((m) => m.createdAt >= since30).length; // bounce denominator = cold mail
  const sentAll30 = outbound.filter((m) => m.createdAt >= since30).length;
  const class30 = classRows.filter((c) => c.createdAt >= since30);
  const nCat = (x: string) => class30.filter((c) => c.category === x).length;
  const blocked = event30.filter((e) => e.type.startsWith("send.blocked"));
  const blockedByReason = countBy(blocked.map((e: any) =>
    e.data?.code ?? e.data?.reason ?? e.type.replace(/^send\.blocked_?/, "") ?? "blocked"))
    .map(({ label, count: n }) => ({ reason: label, count: n }));
  const followupsDue = enrollmentRows.filter((e) => e.status === "active" && e.currentStep > 1
    && (!e.nextSendAt || e.nextSendAt.getTime() <= now.getTime() + 86400e3)).length;
  const plan = capacityPlan({ mailboxes: mailboxRows.map((b) => ({ dailyCap: b.dailyCap, status: b.status })),
    followUpsDue: followupsDue, sequenceSteps: 4, globalCap: profile?.dailySendCap ?? 50 });

  const auditedCompanies = distinct(auditRows.map((a) => a.companyId));
  const scoreLine = rules.lead_score_line ?? 60;
  const funnel = buildFunnel([
    { key: "uploaded", label: "Uploaded", count: leadRows.length, definition: "Prospects in the database (your uploaded lists)." },
    { key: "verified", label: "Verified valid", count: verCount("valid"), definition: "Latest verification = valid. Catch-all/risky are in the leads panel, not here." },
    { key: "audited", label: "Audited", count: leadRows.filter((l) => l.companyId && auditedCompanies.has(l.companyId)).length, definition: "Prospects whose brand has a store audit." },
    { key: "above_score_line", label: `Above score line (${scoreLine})`, count: leadRows.filter((l) => (l.icpScore ?? 0) >= scoreLine).length, definition: "ICP score at or above your autopilot line — counted over all prospects, not only audited ones." },
    { key: "drafted", label: "Drafted", count: distinct(draftRows.map((d) => d.leadId)).size, definition: "Prospects with at least one draft." },
    { key: "approved_or_auto", label: "Approved or auto-sent", count: distinct(draftRows.filter((d) => ["approved", "sent"].includes(d.status)).map((d) => d.leadId)).size },
    { key: "in_sequence", label: "In a sequence", count: distinct(enrollmentRows.map((e) => e.leadId)).size, definition: "Prospects ever enrolled (active, finished or stopped)." },
    { key: "replied", label: "Replied", count: distinct(inbound.map((m) => (m.threadId ? threadLead.get(m.threadId) : null))).size, definition: "Prospects with an inbound reply in a thread." },
    { key: "positive", label: "Positive", count: distinct(positiveThreads.map((t) => t.leadId)).size, definition: "Interested / meeting-ready / asks-for-findings." },
    { key: "booked", label: "Booked", count: liveBookings.length, definition: "Bookings that were not cancelled — includes public /book bookings with no prospect record, so this can exceed positives." },
    { key: "proposal", label: "Proposal", count: dealRows.filter((d) => ["proposal_sent", "won"].includes(d.stage)).length, definition: "Deals at proposal_sent, plus won (they passed through it)." },
    { key: "won", label: "Won", count: wonDeals.length },
  ]);

  // Last import: the committed report separates duplicates/suppressed;
  // the legacy CSV path folded both into rows_skipped, so those stay null.
  const lastList = listRows[0];
  const lastReport: any = lastList
    ? (await db.select({ report: imports.report }).from(imports).where(eq(imports.listId, lastList.id)).limit(1))[0]?.report : null;
  const rc = lastReport?.counts;

  // Inbox: waiting = latest message in the thread is inbound.
  const lastByThread = new Map<string, any>();
  for (const m of [...msgRows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()))
    if (m.threadId) lastByThread.set(m.threadId, m);
  const waitingPositive = positiveThreads.filter((t) => lastByThread.get(t.id)?.direction === "inbound");
  // Waiting since the FIRST unanswered inbound, not the latest nudge.
  const unansweredSince = (threadId: string) => {
    const rows = msgRows.filter((m) => m.threadId === threadId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    let since: Date | undefined;
    for (const m of rows) { if (m.direction === "inbound") since ??= m.createdAt; else since = undefined; }
    return since;
  };
  const oldestPositive = waitingPositive.map((t) => unansweredSince(t.id))
    .filter(Boolean).sort((a, b) => a!.getTime() - b!.getTime())[0];
  const threadCount = (c: string) => threadRows.filter((t) => t.classification === c).length;

  // Step performance: step from the sender's idempotency key; a reply is
  // attributed to the last stepped send to that address before it arrived.
  const stepped = coldOut.map((m) => ({ ...m, step: m.step ?? stepFromIdempotencyKey(m.idempotencyKey) })).filter((m) => m.step);
  const replyStep = new Map<number, number>();
  for (const m of inbound) {
    const prior = stepped.filter((s) => s.toEmail === m.fromEmail && s.createdAt <= m.createdAt)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
    if (prior?.step) replyStep.set(prior.step, (replyStep.get(prior.step) ?? 0) + 1);
  }
  const stepPerformance = [1, 2, 3, 4].map((step) => ({
    step, sent: stepped.filter((m) => m.step === step).length, replies: replyStep.get(step) ?? 0 }));

  const domainById = new Map(domainRows.map((d) => [d.id, d]));
  const mailboxOut = mailboxRows.map((b) => {
    const d = b.domainId ? domainById.get(b.domainId) : undefined;
    const sent = coldOut.filter((m) => m.mailboxId === b.id && tzDayKey(sentAt(m)) === today).length;
    return { id: b.id, email: b.email, domain: d?.domain ?? b.email.split("@")[1] ?? null, state: b.status,
      status: b.status, provider: b.provider,
      healthScore: b.healthScore ?? mailboxHealthScore({ status: b.status, sent: 0,
        spfOk: d?.spfOk ?? undefined, dkimOk: d?.dkimOk ?? undefined,
        dmarcOk: d?.dmarcOk ?? undefined, mxOk: d?.mxOk ?? undefined }).score,
      healthScoreStored: b.healthScore != null, sentToday: sent, cap: b.dailyCap, dailyCap: b.dailyCap,
      restedUntil: b.restedUntil, lastError: b.lastError, lastSyncAt: b.lastSyncAt,
      dns: d ? { spf: !!d.spfOk, dkim: !!d.dkimOk, dmarc: !!d.dmarcOk, mx: !!d.mxOk }
        : { spf: null, dkim: null, dmarc: null, mx: null } }; // unchecked, not failed
  });
  mailboxOut.sort((a, b) => ["healthy", "warming", "resting", "disconnected", "burned"].indexOf(a.state)
    - ["healthy", "warming", "resting", "disconnected", "burned"].indexOf(b.state) || a.email.localeCompare(b.email));
  const domainNames = new Set([...domainRows.map((d) => d.domain), ...mailboxOut.map((m) => m.domain).filter(Boolean) as string[]]);
  const domainOut = [...domainNames].sort().map((domain) => {
    const d = domainRows.find((x) => x.domain === domain);
    return { domain, mailboxes: mailboxOut.filter((m) => m.domain === domain).length,
      spf: d ? !!d.spfOk : null, dkim: d ? !!d.dkimOk : null, dmarc: d ? !!d.dmarcOk : null,
      mx: d ? !!d.mxOk : null, checked: !!d };
  });

  const meetingName = new Map(meetingRows.map((m) => [m.id, m.name]));
  const upcoming = liveBookings.filter((b) => b.startsAt >= now)
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const openTasks = taskRows.filter((t) => t.status === "open");
  const overdueTasks = openTasks.filter((t) => t.dueAt && t.dueAt < now);
  const stages = [...ALL_STAGES, ...dealRows.map((d) => d.stage).filter((s) => !ALL_STAGES.includes(s))];
  const agenda = [
    ...upcoming.map((b) => ({ kind: "booking", title: `${meetingName.get(b.meetingTypeId) ?? "Call"} — ${b.name}`,
      at: b.startsAt, detail: `${b.email} · ${b.timezone}` })),
    ...openTasks.filter((t) => t.dueAt).map((t) => ({ kind: "task", title: t.title, at: t.dueAt!,
      detail: t.dueAt! < now ? "Overdue" : "Task due" })),
    // Reminders capped: two per booking would drown the calls themselves.
    ...[...reminderRows].sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime()).slice(0, 4)
      .map((r) => ({ kind: "reminder", title: `Booking reminder (${r.kind})`, at: r.dueAt,
      detail: demo ? "Demo: reminder mail goes to Mailpit only." : "Reminder due" })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime()).slice(0, 12);

  const detailOf = (e: any) => { const data = e.data ?? {};
    if (Array.isArray(data.messages) && data.messages.length) return data.messages.join(" ").slice(0, 240);
    if (e.type === "scheduler.followups_ran") return `${data.planned ?? 0} planned, ${data.queued ?? 0} queued, ${data.skipped ?? 0} skipped by a gate or window.`;
    if (data.inserted != null) return `${data.listName ?? "List"}: ${data.inserted} inserted${data.invalid ? `, ${data.invalid} invalid` : ""}.`;
    return String(data.message ?? data.note ?? data.reason
      ?? (data.to ? `To ${data.to}` : data.from ? `From ${data.from}` : data.listName ?? data.title ?? "")).slice(0, 240) || null; };
  // The worker ticks every minute; a tick that planned and queued nothing is
  // a heartbeat, not activity. Real ticks stay. /api/events has everything.
  const activity = recentEvents.filter((e: any) => !(e.type === "scheduler.followups_ran"
    && !(e.data?.queued) && !(e.data?.planned))).slice(0, 15);
  const failedJobs = probes.queueDepths.reduce((s, q) => s + (q.failed ?? 0), 0);
  const unhealthy = mailboxOut.filter((m) => ["resting", "burned", "disconnected"].includes(m.state));
  const oldestDraft = [...pendingDrafts].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0];

  // Ranked: money first (positive replies), then approvals, mailbox health,
  // dead letters/failed jobs, overdue tasks. Empty is a real empty.
  const needsYou: any[] = [
    ...waitingPositive.slice(0, 5).map((t) => { const lead = t.leadId ? leadById.get(t.leadId) : undefined;
      const at = unansweredSince(t.id);
      return { kind: "positive_reply", severity: "high", href: "/inbox", ageHours: ageHours(at, now),
        title: `Positive reply waiting${lead ? ` — ${lead.email}` : ""}`,
        detail: `${(t.classification ?? "positive").replace(/_/g, " ")} · ${t.subject ?? "no subject"} · no answer sent yet. Price and proposal replies are always yours.` }; }),
    ...(pendingDrafts.length ? [{ kind: "approvals", severity: (ageHours(oldestDraft?.createdAt, now) ?? 0) > 24 ? "high" : "medium",
      href: "/review", ageHours: ageHours(oldestDraft?.createdAt, now),
      title: `${pendingDrafts.length} draft${pendingDrafts.length === 1 ? "" : "s"} waiting for your approval`,
      detail: "Low confidence or a gate asked for you. Nothing in this queue sends without you." }] : []),
    ...(unhealthy.length ? [{ kind: "mailbox_health", severity: unhealthy.some((m) => m.state === "burned") ? "high" : "medium",
      href: "/settings", ageHours: null,
      title: `${unhealthy.length} mailbox${unhealthy.length === 1 ? "" : "es"} not sending`,
      detail: unhealthy.map((m) => `${m.email} (${m.state})`).slice(0, 4).join(", ")
        + (demo ? ". Demo probe mailboxes count here until removed." : ".") }] : []),
    ...(deadLetterRows.length || failedJobs ? [{ kind: "failed_jobs", severity: "high", href: "/today",
      ageHours: ageHours(deadLetterRows[0]?.createdAt, now),
      title: `${deadLetterRows.length} dead letter${deadLetterRows.length === 1 ? "" : "s"}${failedJobs ? `, ${failedJobs} failed queue job${failedJobs === 1 ? "" : "s"}` : ""}`,
      detail: deadLetterRows[0]?.error?.slice(0, 200) ?? "A job gave up after its retries. Ambiguous sends are never auto-resent." }] : []),
    ...overdueTasks.slice(0, 5).map((t) => ({ kind: "overdue_task", severity: "medium", href: "/today",
      ageHours: ageHours(t.dueAt, now), title: t.title, detail: "Task is past its due time." })),
  ];

  const campRows = campaignRows({ campaigns: campaignList, enrollments: enrollmentRows, messages: msgRows,
    threads: threadRows, bookings: bookingRows, classifications: classRows, drafts: draftRows,
    trackingByCampaign: Object.fromEntries((tracking?.byCampaign ?? []).map((r: any) => [r.id, r])) });
  const confidenceLine = Math.round((rules.draft_confidence_threshold ?? 0.75) * 100);

  return {
    generatedAt: now.toISOString(), timezone: "Asia/Dhaka", demoMode: demo, sendingMode: config.sendingMode,
    externalSending: !demo && config.externalSendingEnabled && !!profile?.externalSendingEnabled,
    automationMode: profile?.automationMode ?? "autopilot", paused: !!profile?.paused,
    notes: [
      demo ? "Demo: every send landed in local Mailpit, replies are simulated, AI and verification are mocks. Counts are real database counts; rates will only mean something in pilot."
        : "Real database counts at request time.",
      "Rates and conversions are 0–1 and null when unmeasured. Confidence averages are 0–100. Money is integer cents; the schema stores value_usd, so currency is USD.",
      "sentTotal/sentToday are all outbound; coldSentTotal/coldSentToday and sentByKind separate cold + follow-up from booking, reply and test mail (messages.kind). Every rate divides by cold mail.",
    ],
    kpis: {
      prospects: leadRows.length, brands: companyRows.length, sentToday, sentTotal: outbound.length,
      coldSentToday, coldSentTotal: coldOut.length, sentByKind,
      replies: inbound.length,
      // Simulated demo replies can outnumber cold sends; a 120% reply rate
      // would be a lie with arithmetic on it, so that case is null + words.
      replyRate: inbound.length > coldOut.length
        ? { value: null, numerator: inbound.length, denominator: coldOut.length,
            note: `${inbound.length} inbound against ${coldOut.length} cold sends — simulated/demo replies, not a rate yet.` }
        : ratio(inbound.length, coldOut.length,
            coldOut.length ? `Inbound ÷ cold + follow-up sends (n=${coldOut.length}); booking and test mail excluded. Too small to judge under ~200 sends.` : undefined),
      positive: positiveThreads.length, callsBooked: liveBookings.length,
      pipelineValueCents: openDeals.reduce((s, d) => s + toCents(d.valueUsd), 0), currency: "USD",
      pipelineNote: "Open deals only (replied → proposal_sent). Won/lost/nurture excluded.",
      won: wonDeals.length, wonValueCents: wonDeals.reduce((s, d) => s + toCents(d.valueUsd), 0),
      reviewWaiting: pendingDrafts.length, suppressed: suppressionRows.length,
    },
    deliverability: {
      windowDays: 30, sent: sent30, sentCold: sent30, sentAll: sentAll30,
      // In demo the counts are real but the RATE is unmeasured: Mailpit
      // accepts everything, so 0% would be a fake all-clear. Null, said plainly.
      ...Object.fromEntries([["hardBounces", "hard_bounce"], ["softBounces", "soft_bounce"],
        ["complaints", "complaint"], ["unsubscribes", "unsubscribe"]].map(([key, cat]) => {
        const r = rateWithDenominator(nCat(cat), sent30);
        return [key, demo ? { ...r, rate: null,
          note: `Demo: ${r.count} simulated in 30 days, n=${sent30} sent to Mailpit, which never bounces. The real rate starts in pilot.` } : r];
      })),
      blockedByReason,
      caps: { usedToday: coldSentToday, usedTodayAllOutbound: sentToday, limit: plan.totalCap, globalCap: profile?.dailySendCap ?? 50,
        note: "Limit is the effective cap: your daily setting, capped by healthy/warming mailbox caps. Used = cold + follow-up today, Asia/Dhaka (booking/test mail never eats the cap)." },
      capacity: { newProspectsPerDay: plan.newProspectsToday, followupsDue,
        followUpReserved: plan.followUpReserved, totalCap: plan.totalCap,
        notes: [plan.note, "Follow-ups due = active sequences past step 1 due within 24 hours.",
          ...(demo ? ["Demo: Mailpit never bounces, so bounce/complaint counts can only come from simulated inbound."] : [])] },
    },
    funnel,
    leads: {
      lists: listCount,
      lastImport: lastList ? { at: lastList.createdAt, filename: lastList.filename ?? lastList.name,
        name: lastList.name, total: lastList.rowsTotal ?? 0, inserted: lastList.rowsInserted ?? 0,
        invalid: lastList.rowsInvalid ?? 0,
        duplicates: rc ? (rc.duplicateInFile ?? 0) + (rc.alreadyKnown ?? 0) : null,
        suppressed: rc ? (rc.suppressed ?? 0) : null,
        ...(rc ? {} : { note: "This list came through the older CSV path, which did not record duplicates and suppressed separately." }) } : null,
      verification: { valid: verCount("valid"), risky: verCount("risky"), catchAll: verCount("catch_all"),
        invalid: verCount("invalid"),
        unchecked: leadRows.length - latestVerification.size + verCount("unknown") },
      verificationNote: verificationRows.some((v) => v.provider === "mock")
        ? "Latest result per prospect. Mock verifier so far — no key, no spending." : "Latest result per prospect.",
      suppressions: suppressionRows.length,
      scoreBands: scoreBands(leadRows.map((l) => l.icpScore)),
      niches: countBy(leadRows.map((l) => (l.companyId ? companyById.get(l.companyId)?.industry : null))),
      countries: countBy(leadRows.map((l) => l.country)),
    },
    auditAi: {
      audits: auditRows.length,
      avgConfidence: avgOrNull(auditRows.map((a) => a.confidence), "percent"),
      avgConfidenceNote: `Only audits that recorded a confidence (${auditRows.filter((a) => a.confidence != null).length} of ${auditRows.length}); seeded demo audits did not.`,
      commonPainPoints: countBy(auditRows.flatMap((a) => (a.painPoints as string[]) ?? []), 8),
      aiRuns: aiRows.length, aiCostCents: Math.round(aiRows.reduce((s, r) => s + Number(r.costUsd ?? 0), 0) * 100),
      aiNote: aiRows.every((r) => r.provider === "mock") ? "Mock AI — $0 recorded, not an estimate." : "Recorded AI run costs only.",
      draftsByStatus: ["pending_approval", "approved", "rejected", "sent"].map((label) =>
        ({ label, count: draftRows.filter((d) => d.status === label).length })),
      avgDraftConfidence: avgOrNull(draftRows.map((d) => d.confidence)),
      lowConfidenceWaiting: pendingDrafts.filter((d) => d.confidence != null && d.confidence < confidenceLine).length,
      unscoredWaiting: pendingDrafts.filter((d) => d.confidence == null).length,
      confidenceLine,
      claimTraceCoverage: ratio(draftRows.filter((d) => ((d.claimTrace as string[]) ?? []).length > 0).length,
        draftRows.length, draftRows.length ? "Drafts carrying at least one audit observation id." : undefined),
    },
    campaigns: {
      active: campaignList.filter((c) => c.status === "active").length,
      paused: campaignList.filter((c) => c.status === "paused").length,
      total: campaignList.length,
      rows: campRows.map((c: any) => ({ id: c.id, name: c.name, status: c.status, mode: c.mode,
        prospects: c.prospects, sent: c.sent, replies: c.replies, positive: c.positive,
        booked: c.booked, bounces: c.bounces, activeEnrollments: c.activeEnrollments,
        draftsWaiting: c.draftsWaiting, dailyCap: c.dailyCap, isPilot: c.isPilot,
        trackOpens: c.trackOpens, trackClicks: c.trackClicks, tracking: c.tracking })),
      stepPerformance,
      stepNote: `Step is recorded on the message (older rows: the sender's idempotency key); ${coldOut.length - stepped.length} of ${coldOut.length} cold sends carry no step and are not guessed into one. Replies go to the last stepped send before they arrived.`,
      attributionNote: "Sends exact via enrollment; replies, positives, bounces and campaign-less bookings by enrolled lead.",
    },
    mailboxes: { rows: mailboxOut, domains: domainOut,
      note: "DNS null = never checked (no domain record), not a failure. Health is the stored score when the daily job has run, otherwise computed from state + DNS." },
    inbox: {
      unread: inbound.filter((m) => !m.readAt).length,
      unreadThreads: new Set(inbound.filter((m) => !m.readAt).map((m) => m.threadId).filter(Boolean)).size,
      unreadNote: "Inbound messages with no read_at (migration 0003). Opening a thread marks it read; older demo replies start unread because nobody has opened them here.",
      total: threadRows.length,
      byClassification: countBy(threadRows.map((t) => t.classification ?? "unclassified")),
      positiveWaiting: waitingPositive.length, oldestPositiveAgeHours: ageHours(oldestPositive, now),
      ooo: threadCount("out_of_office"), wrongPerson: threadCount("wrong_person"),
      objections: threadCount("objection"),
      speedToReplyHours: speedToReplyHours(msgRows.map((m) => ({ threadId: m.threadId, direction: m.direction, at: m.createdAt }))),
      speedNote: "Mean inbound → next outbound in the same thread; null until a thread has actually been answered.",
    },
    bookingPipeline: {
      upcoming: upcoming.slice(0, 8).map((b) => ({ id: b.id, startsAt: b.startsAt, endsAt: b.endsAt,
        prospectName: b.name, prospectEmail: b.email, prospectTimezone: b.timezone,
        meetingType: meetingName.get(b.meetingTypeId) ?? null, status: b.status, leadId: b.leadId })),
      bookingsThisWeek: liveBookings.filter((b) => b.startsAt >= now
        && b.startsAt.getTime() <= now.getTime() + 7 * 86400e3).length,
      bookingsThisWeekNote: "Calls starting in the next 7 days.",
      noShows: bookingRows.filter((b) => b.noShow).length,
      dealsByStage: [...new Set(stages)].map((label) => ({ label,
        count: dealRows.filter((d) => d.stage === label).length,
        valueCents: dealRows.filter((d) => d.stage === label).reduce((s, d) => s + toCents(d.valueUsd), 0) })),
      tasksDue: openTasks.filter((t) => t.dueAt && tzDayKey(t.dueAt) === today).length,
      openTasks: openTasks.length, overdue: overdueTasks.length, agenda,
    },
    system: {
      workerHeartbeatAt: probes.heartbeat, queues: probes.queueDepths,
      queuesNote: probes.queueDepths.some((q) => q.waiting === null)
        ? "A queue did not answer inside the timeout — shown as null, not zero." : "BullMQ depths; waiting includes delayed.",
      deadLetters: deadLetterRows.length, outboxPending, lastSweeperAt: lastSweep,
      lastHealthCheckAt: lastHealth,
      // mailpit: true/false in demo, null when it does not exist in this
      // mode. Additive state+note so the UI can say "n/a — pilot" instead
      // of guessing from null, and booking-mail truth beside it.
      services: { db: true, redis: probes.redisOk, mailpit: probes.mailpitOk,
        mailpitState: !probes.mailpitRelevant ? "not_applicable" : probes.mailpitOk ? "up" : "down",
        mailpitNote: !probes.mailpitRelevant
          ? `${config.sendingMode}: Mailpit is a demo sink and is not part of this stack. Not down — absent on purpose.`
          : probes.mailpitOk ? "Demo sink answering; every demo email lands here and nowhere else."
          : "Demo sink not answering. Demo sends will fail loudly; nothing has a fallback route." },
      transactionalMail: probes.transactional,
      automationToday: actionRecent.filter((a) => tzDayKey(a.createdAt) === today).length,
      recentActivity: activity.map((e) => ({ at: e.createdAt, kind: e.type, title: e.type, detail: detailOf(e) })),
      activityNote: "Latest events, no-op scheduler ticks removed (they run every minute). Full log: /api/events.",
    },
    // Opens/clicks, honest states included (full detail: /api/analytics/tracking).
    tracking: tracking ? { opens: tracking.opens, clicks: tracking.clicks,
      auditViews: tracking.auditViews, bookingViews: tracking.bookingViews,
      summary: tracking.tracking, demoTest: tracking.demoTest, byDay: tracking.byDay,
      recentEvents: tracking.recentEvents, definitions: tracking.definitions, caveats: tracking.caveats }
      : null,
    // Stage 1 offer card data: what the owner is selling, from the offers table.
    offers: (() => { const def = offerRows.find((o) => o.isDefault) ?? null;
      const card = (o: any) => o ? { id: o.id, name: o.name, slug: o.slug, kind: o.kind, status: o.status,
        priceText: offerPriceText(o), priceAmountCents: o.priceAmountCents, currency: o.currency,
        billingType: o.billingType, timelineDays: o.timelineDays, version: o.version,
        capacitySlotsPerMonth: o.capacitySlotsPerMonth, confirmed: o.confirmed, tagline: o.tagline,
        complete: offerCompleteness(o).complete, launchable: offerCompleteness(o).launchable } : null;
      return { default: card(def), active: offerRows.filter((o) => o.status === "active").map(card),
        total: offerRows.length,
        upsell: card(def?.upsellOfferId ? offerRows.find((o) => o.id === def.upsellOfferId) : null),
        carePlan: card(def?.carePlanOfferId ? offerRows.find((o) => o.id === def.carePlanOfferId) : null),
        note: "Confirmed 12 Dec 2026. Price only after a reply or on the call; no proof invented." }; })(),
    needsYou,
  };
}

export async function registerDashboard(app: any) {
  app.get("/api/dashboard/summary", async () => dashboardSummary());
}
