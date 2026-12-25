// DB loader for planSends(): the worker's due-follow-ups job and the campaign
// preview API load through HERE and plan through pacing.ts, so preview and
// reality share inputs and logic, not just good intentions.
import { cachedDateTimeFormat } from "./analytics.ts";
import { and, desc, eq, gte, inArray } from "drizzle-orm";
import { db, campaigns, domains, drafts, enrollments, events, leads, mailboxes, messages, ownerProfile, suppressions, verifications } from "@ces/db";
import { config } from "@ces/shared";
import { planSends, type PlanCandidate, type PlanMailbox, type PlanOptions } from "./pacing.ts";

export async function latestVerifications() {
  const rows = await db.select().from(verifications).orderBy(desc(verifications.checkedAt));
  const map = new Map<string, typeof rows[number]>();
  for (const r of rows) if (!map.has(r.leadId)) map.set(r.leadId, r);
  return map;
}
export async function suppressionSets() {
  const rows = await db.select().from(suppressions);
  return { emails: new Set(rows.map((r) => r.email?.toLowerCase()).filter(Boolean) as string[]),
    domains: new Set(rows.map((r) => r.domain?.toLowerCase()).filter(Boolean) as string[]) };
}
export const isSuppressedIn = (sets: { emails: Set<string>; domains: Set<string> }, email: string) =>
  sets.emails.has(email.toLowerCase()) || sets.domains.has(email.toLowerCase().split("@")[1]);

export async function loadPlanInputs(opts: { campaignId?: string; includeNew?: boolean; newLimit?: number; dueOnly?: boolean; now?: Date } = {}) {
  const now = opts.now ?? new Date();
  const [profile] = await db.select().from(ownerProfile);
  const boxes = await db.select().from(mailboxes);
  const sent = await db.select().from(messages)
    .where(and(eq(messages.direction, "outbound"), gte(messages.createdAt, new Date(+now - 25 * 3600e3))));
  const planBoxes: PlanMailbox[] = boxes.map((b) => ({ id: b.id, email: b.email, status: b.status,
    dailyCap: b.dailyCap, healthScore: config.sendingMode === "demo" ? null : b.healthScore,
    sentAt: sent.filter((m) => m.mailboxId === b.id).map((m) => m.sentAt ?? m.createdAt) }));
  const vers = await latestVerifications(); const sup = await suppressionSets();
  const camps = await db.select().from(campaigns);
  const campaignCaps = Object.fromEntries(camps.map((c) => [c.id, c.dailyCap]));

  let enr = await db.select({ e: enrollments, lead: leads }).from(enrollments)
    .leftJoin(leads, eq(enrollments.leadId, leads.id)).where(eq(enrollments.status, "active"));
  // A paused or completed campaign plans nothing (the send gate is the
  // backstop for jobs already queued). Pausing must actually pause.
  const stopped = new Set(camps.filter((c) => ["paused", "completed"].includes(c.status) || c.archivedAt).map((c) => c.id));
  const campById = new Map(camps.map((c) => [c.id, c]));
  enr = enr.filter((r) => !stopped.has(r.e.campaignId));
  if (opts.campaignId) enr = enr.filter((r) => r.e.campaignId === opts.campaignId);
  if (opts.dueOnly) enr = enr.filter((r) => r.e.nextSendAt && +r.e.nextSendAt <= +now + 60e3);
  const draftRows = await db.select().from(drafts).orderBy(desc(drafts.createdAt));
  const subjectFor = (leadId: string, step: number) =>
    draftRows.find((d) => d.leadId === leadId && (d.stepNumber ?? 1) === step)?.subject
    ?? draftRows.find((d) => d.leadId === leadId)?.subject;

  const candidates: PlanCandidate[] = enr.filter((r) => r.lead).map(({ e, lead }) => ({
    id: e.id, leadId: lead!.id, email: lead!.email, country: lead!.country, timezone: (lead as any).timezone,
    step: e.currentStep, dueAt: e.nextSendAt, mailboxId: e.mailboxId, campaignId: e.campaignId,
    subject: subjectFor(lead!.id, e.currentStep), score: lead!.icpScore ?? 0,
    verification: vers.get(lead!.id)?.status ?? null, suppressed: isSuppressedIn(sup, lead!.email),
    leadStatus: lead!.status, lane: ((e as any).lane ?? "normal") as "normal" | "slow",
    mailboxPool: (campById.get(e.campaignId)?.mailboxPool as string[]) ?? [],
    window: Object.keys(campById.get(e.campaignId)?.sendWindow ?? {}).length ? campById.get(e.campaignId)!.sendWindow as any : undefined,
  }));

  if (opts.includeNew) {
    const enrolledLeadIds = new Set(enr.map((r) => r.e.leadId));
    const fresh = (await db.select().from(leads).where(inArray(leads.status, ["new", "verified"]))
      .orderBy(desc(leads.icpScore)).limit(opts.newLimit ?? 100)).filter((l) => !enrolledLeadIds.has(l.id));
    for (const l of fresh) candidates.push({ id: l.id, leadId: l.id, email: l.email, country: l.country,
      timezone: (l as any).timezone, step: 1, campaignId: opts.campaignId, subject: subjectFor(l.id, 1),
      score: l.icpScore ?? 0, verification: vers.get(l.id)?.status ?? null,
      suppressed: isSuppressedIn(sup, l.email), leadStatus: l.status });
  }
  return { candidates, mailboxes: planBoxes, globalCap: profile?.dailySendCap ?? 50, campaignCaps, profile };
}

/** Plan with the environment rules attached: the window override exists ONLY
 *  in demo and only when the caller explicitly asks for it. */
export async function planFromDb(load: Parameters<typeof loadPlanInputs>[0] = {}, plan: PlanOptions = {}) {
  const inputs = await loadPlanInputs(load);
  const demoWindowOverride = !!plan.demoWindowOverride && config.sendingMode === "demo";
  const result = planSends(inputs.candidates, inputs.mailboxes,
    { globalCap: inputs.globalCap, campaignCaps: inputs.campaignCaps, ...plan, demoWindowOverride });
  return { ...result, demoWindowOverride, sendingMode: config.sendingMode };
}
export const serializePlan = (r: Awaited<ReturnType<typeof planFromDb>>) => ({
  ...r, planned: r.planned.map((p) => ({ ...p, sendAt: p.sendAt.toISOString(),
    sendAtProspectLocal: cachedDateTimeFormat("en-GB", { timeZone: p.timezone, dateStyle: "medium", timeStyle: "short" }).format(p.sendAt) })),
});

import { nextMailboxState } from "./ops.ts";
import { validateRules } from "./rules.ts";

/** Shared by health API + daily worker job. */
export async function healthDecisions() {
  const [p] = await db.select().from(ownerProfile);
  const rules = validateRules((p?.rulesOverrides as any) ?? {}).effective;
  const boxes = await db.select().from(mailboxes); const doms = await db.select().from(domains);
  const since30 = new Date(Date.now() - 30 * 86400e3);
  const sent = await db.select().from(messages).where(and(eq(messages.direction, "outbound"), gte(messages.createdAt, since30)));
  const ev = await db.select().from(events).where(gte(events.createdAt, since30));
  return boxes.map((b) => {
    const dom = doms.find((d) => d.id === b.domainId);
    const mine = sent.filter((m) => m.mailboxId === b.id);
    const bounces = ev.filter((e) => /bounce/.test(e.type) && (e.data as any)?.mailboxId === b.id).length;
    const complaints = (days: number) => ev.filter((e) => /complaint/.test(e.type) && (e.data as any)?.mailboxId === b.id && +e.createdAt > Date.now() - days * 86400e3).length;
    const decision = nextMailboxState({ status: b.status, spfOk: dom?.spfOk ?? undefined, dkimOk: dom?.dkimOk ?? undefined,
      dmarcOk: dom?.dmarcOk ?? undefined, mxOk: dom?.mxOk ?? undefined, sent30d: mine.length, bounces30d: bounces,
      complaints30d: complaints(30), complaints7d: complaints(7), restedUntil: (b as any).restedUntil,
      warmingDays: Math.floor((Date.now() - +b.createdAt) / 86400e3), rules, demo: config.sendingMode === "demo" || b.connectionType === "local" });
    return { mailbox: { id: b.id, email: b.email, status: b.status, dailyCap: b.dailyCap, provider: b.provider,
      restedUntil: (b as any).restedUntil ?? null, lastSyncAt: (b as any).lastSyncAt ?? null }, decision };
  });
}
