// Campaign builder services, shared by the API and the agent so chat and UI
// cannot drift. The sequence rows written here are the rows the worker's
// scheduler reads (apps/worker/src/jobs.ts advanceEnrollment + copy choice):
// offsets, enabled flags and templates really drive sends. Planning/launch
// is never permission — canSend + finalCheck still decide every email.
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { audits, campaigns, companies, db, domains, drafts, enrollments, leads, mailboxes,
  notifications, offers, offerSnapshotOf, ownerProfile, sequenceSteps } from "@ces/db";
import { config } from "@ces/shared";
import { logAction } from "./index.ts";
import { generateSequence, sequenceConfidence } from "./ai-pipelines.ts";
import { getSettings } from "./app-settings.ts";
import { isSuppressedIn, latestVerifications, suppressionSets } from "./planning-db.ts";
import { validateRules } from "./rules.ts";
import { defaultOffer, getOffer, offerCompleteness } from "./offers.ts";
import { canEnroll } from "./verification.ts";

export class PilotError extends Error { constructor(message: string, public status = 400, public code = "INVALID") { super(message); } }
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function notify(kind: string, title: string, body?: string, entityType?: string, entityId?: string) {
  const [n] = await db.insert(notifications).values({ kind, title, body, entityType, entityId }).returning();
  return n;
}

// Approved sequence angles (offer sheet, 12 Dec 2026): finding -> cost ->
// teardown -> close, days 0/3/7/14, price only after a reply or on the call.
export const DEFAULT_STEPS = [
  { stepNumber: 1, delayDays: 0, angle: "The finding",
    guidance: "One specific audit finding, one sentence on what it costs (ads optimising on incomplete data), soft CTA: \"Want the 2-minute breakdown?\" Private audit page link. No price.",
    subject: "{{company}} — purchase events",
    body: "Hi {{firstName}},\n\n{{observation}}\n\n{{offer}} Want the 2-minute breakdown?\n\n{{signature}}\n\nNot relevant? Reply \"stop\" and I won't email you again." },
  { stepNumber: 2, delayDays: 3, angle: "The cost",
    guidance: "What incomplete CAPI does to Meta optimisation; offer the fixed-price 7-day fix by name, no price yet.",
    subject: "Re: {{company}} — purchase events",
    body: "Hi {{firstName}},\n\nQuick follow-up: when purchase events are missing or double-counted server-side, Meta optimises on incomplete data and the spend follows the wrong signal.\n\nI fix that — Meta CAPI, GA4 and GTM server-side, plus the top conversion leaks — as a fixed-scope 7-day job, no retainer required. If the numbers already agree, I will tell you that and stop there.\n\nWorth a look for {{company}}?\n\n{{signature}}\n\nNot relevant? Reply \"stop\" and I won't email you again." },
  { stepNumber: 3, delayDays: 7, angle: "The teardown",
    guidance: "Loom-style audit script, claim-traced to the prospect's own audit findings. Evidence over promises; no borrowed results.",
    subject: "recorded this for {{company}}",
    body: "Hi {{firstName}},\n\nI recorded a short teardown of what I observed on {{company}} — what is firing, what I could not observe, and what I would fix first. No borrowed results from another brand.\n\nWant me to send it over? A one-word reply is plenty.\n\n{{signature}}\n\nNot relevant? Reply \"stop\" and I won't email you again." },
  { stepNumber: 4, delayDays: 14, angle: "The close",
    guidance: "Polite breakup, door left open, unsubscribe respected instantly.",
    subject: "should I close this?",
    body: "Hi {{firstName}},\n\nShould I close this? If tracking and conversion work is not a priority for {{company}} right now, that is a perfectly good answer and I will leave it there.\n\nIf it becomes one, reply to this email and I will re-check the store fresh rather than recycle old notes.\n\nThanks for reading this far.\n\n{{signature}}\n\nNot relevant? Reply \"stop\" and I won't email you again." },
];

/** Steps from an offer's saved sequence angles (subject/angle/guidance from
 *  the offer, body from the offer if written, else the approved default). */
export function stepsFromOffer(offer: any) {
  const angles = offer?.sequenceAngles;
  if (!Array.isArray(angles) || !angles.length) return DEFAULT_STEPS;
  return angles.slice(0, 6).map((a: any, i: number) => {
    const d = DEFAULT_STEPS[Math.min(i, 3)];
    return { stepNumber: i + 1, delayDays: i === 0 ? 0 : Math.max(i, Math.floor(Number(a.delayDays ?? d.delayDays))),
      angle: a.angle || d.angle, guidance: a.guidance || d.guidance,
      subject: String(a.subject || d.subject).replaceAll("{{store}}", "{{company}}"),
      body: a.body || d.body };
  });
}

/** Template tags the scheduler can honestly fill. Unknown tags stay visible
 *  so the linter blocks the send instead of emailing {{nonsense}}. */
export function renderTemplate(text: string, vars: Record<string, string | undefined>) {
  return String(text ?? "").replace(/\{\{\s*([a-zA-Z]+)\s*\}\}/g, (m, k) => vars[k] ?? m);
}

export interface Segment { niche?: string; countries?: string[]; minScore?: number;
  verification?: string[]; tags?: string[]; listTag?: string; platform?: string; statuses?: string[] }
export function cleanSegment(raw: any = {}): Segment {
  const arr = (v: any) => Array.isArray(v) ? v.map(String).map((s) => s.trim()).filter(Boolean).slice(0, 30) : undefined;
  const out: Segment = {};
  if (raw.niche) out.niche = String(raw.niche).slice(0, 120);
  if (arr(raw.countries)?.length) out.countries = arr(raw.countries)!.map((c) => c.toUpperCase());
  if (raw.minScore != null) out.minScore = Math.max(0, Math.min(100, Number(raw.minScore) || 0));
  if (arr(raw.verification)?.length) out.verification = arr(raw.verification);
  if (arr(raw.tags)?.length) out.tags = arr(raw.tags);
  if (raw.listTag) out.listTag = String(raw.listTag).slice(0, 200);
  if (raw.platform) out.platform = String(raw.platform).slice(0, 60);
  if (arr(raw.statuses)?.length) out.statuses = arr(raw.statuses);
  return out;
}
export function cleanWindow(raw: any = {}) {
  const days = Array.isArray(raw.days) ? [...new Set(raw.days.map(Number).filter((d: number) => d >= 0 && d <= 6))] : [1, 2, 3, 4, 5];
  const startHour = Math.max(0, Math.min(23, Number(raw.startHour ?? 9)));
  const endHour = Math.max(1, Math.min(24, Number(raw.endHour ?? 16)));
  if (!days.length || endHour <= startHour)
    throw new PilotError("The send window needs at least one day and an end hour after the start hour (prospect-local time).");
  return { days, startHour, endHour, timezoneMode: "prospect_local" };
}

async function effectiveRules() {
  const [p] = await db.select().from(ownerProfile);
  return { profile: p, rules: validateRules((p?.rulesOverrides as any) ?? {}).effective };
}
/** Caps can be tightened, never loosened past the floors. */
export async function validateCampaignCap(dailyCap: number, mailboxPool: string[] = [], isPilot = true) {
  const { profile, rules } = await effectiveRules();
  if (!Number.isInteger(dailyCap) || dailyCap < 1) throw new PilotError("Daily cap must be a whole number of at least 1.");
  const global = profile?.dailySendCap ?? 50;
  if (dailyCap > Math.max(global, 500)) throw new PilotError(`Campaign cap ${dailyCap} is far past the global cap (${global}/day). Raise the global cap deliberately first, or lower this.`, 422, "CAP_FLOOR");
  if (mailboxPool.length) {
    const boxes = await db.select().from(mailboxes).where(inArray(mailboxes.id, mailboxPool));
    if (boxes.length !== mailboxPool.length) throw new PilotError("One of those mailboxes does not exist.");
    const perBox = isPilot && config.sendingMode === "pilot" ? rules.pilot_daily_cap_per_mailbox : rules.daily_cap_per_mailbox;
    const ceiling = boxes.reduce((s, b) => s + Math.min(b.dailyCap, perBox), 0);
    if (dailyCap > ceiling)
      throw new PilotError(`Campaign cap ${dailyCap}/day is past what its ${boxes.length} mailbox(es) may send (${ceiling}/day inside the ${perBox}-per-mailbox safety ceiling). Floors cannot be loosened from a campaign form.`, 422, "CAP_FLOOR");
    return { ceiling, perMailboxCeiling: perBox };
  }
  return { ceiling: null, perMailboxCeiling: rules.daily_cap_per_mailbox };
}

export async function createCampaign(input: any, actor = "owner") {
  const name = String(input?.name ?? "").trim();
  if (name.length < 2) throw new PilotError("A campaign needs a name.");
  let offerRow: any = null;
  if (input.offerId) offerRow = await getOffer(String(input.offerId)).catch((e: any) => { throw new PilotError(e.message, e.status ?? 400); });
  else if (!input.offer) offerRow = await defaultOffer(); // builder default: the selected default offer
  const offer = String(input.offer ?? offerRow?.tagline ?? offerRow?.description ?? offerRow?.name ?? "").trim();
  if (offer.length < 2) throw new PilotError("Pick an offer (offerId) or write the offer text.");
  const pool: string[] = Array.isArray(input.mailboxPool) ? input.mailboxPool.filter((x: any) => UUID_RE.test(x)) : [];
  const isPilot = input.isPilot !== false;
  const dailyCap = Math.floor(Number(input.dailyCap ?? 30));
  await validateCampaignCap(dailyCap, pool, isPilot);
  const mode = ["autopilot", "assisted", "manual"].includes(input.automationMode ?? input.mode)
    ? (input.automationMode ?? input.mode) : "autopilot";
  const t = (await getSettings()).tracking;
  const [c] = await db.insert(campaigns).values({ name, offer, offerId: offerRow?.id ?? null,
    offerVersion: offerRow?.version ?? null, offerSnapshot: offerRow ? offerSnapshotOf(offerRow) : null,
    icp: input.icp ? String(input.icp).slice(0, 500) : undefined, dailyCap,
    timezone: String(input.timezone ?? "America/New_York"), automationMode: mode, isPilot,
    pilotSize: Math.max(1, Math.min(50, Math.floor(Number(input.pilotSize ?? 40)))),
    segment: cleanSegment(input.segment), mailboxPool: pool,
    sendWindow: cleanWindow(input.sendWindow ?? input.window ?? {}),
    trackOpens: input.trackOpens ?? t.defaultTrackOpens, trackClicks: input.trackClicks ?? t.defaultTrackClicks,
  }).returning();
  const steps = Array.isArray(input.steps) && input.steps.length ? input.steps : stepsFromOffer(offerRow);
  await replaceSteps(c.id, steps);
  await logAction("campaign.created", { campaignId: c.id, name, offerId: offerRow?.id ?? null, offerVersion: offerRow?.version ?? null, via: actor }, actor);
  return getCampaign(c.id);
}

export async function getCampaign(id: string) {
  if (!UUID_RE.test(id)) throw new PilotError("That is not a campaign id.");
  const [c] = await db.select().from(campaigns).where(eq(campaigns.id, id));
  if (!c) throw new PilotError("Campaign not found.", 404);
  const [steps, enrs, waiting] = await Promise.all([
    db.select().from(sequenceSteps).where(eq(sequenceSteps.campaignId, id)).orderBy(asc(sequenceSteps.stepNumber)),
    db.select().from(enrollments).where(eq(enrollments.campaignId, id)),
    db.select().from(drafts).where(and(eq(drafts.campaignId, id), eq(drafts.status, "pending_approval"))),
  ]);
  return { ...c, steps, enrolled: enrs.length, activeEnrollments: enrs.filter((e) => e.status === "active").length,
    draftsWaiting: waiting.length, archived: !!c.archivedAt };
}

export async function updateCampaign(id: string, input: any, actor = "owner") {
  const before = await getCampaign(id);
  if (before.archivedAt && input.archived !== false) throw new PilotError("This campaign is archived. Unarchive it before editing.", 422);
  const patch: any = {};
  if (input.name) patch.name = String(input.name).slice(0, 200);
  if (input.icp !== undefined) patch.icp = input.icp ? String(input.icp).slice(0, 500) : null;
  if (input.offerId) { const o = await getOffer(String(input.offerId)).catch((e: any) => { throw new PilotError(e.message, e.status ?? 400); });
    patch.offerId = o.id; patch.offerVersion = o.version; patch.offerSnapshot = offerSnapshotOf(o);
    patch.offer = input.offer ?? o.tagline ?? o.description; }
  else if (input.offer) patch.offer = String(input.offer).slice(0, 2000);
  if (input.segment) patch.segment = cleanSegment(input.segment);
  if (Array.isArray(input.mailboxPool)) patch.mailboxPool = input.mailboxPool.filter((x: any) => UUID_RE.test(x));
  if (input.sendWindow || input.window) patch.sendWindow = cleanWindow(input.sendWindow ?? input.window);
  if (input.timezone) patch.timezone = String(input.timezone);
  if (["autopilot", "assisted", "manual"].includes(input.automationMode ?? input.mode)) patch.automationMode = input.automationMode ?? input.mode;
  if (input.isPilot !== undefined) patch.isPilot = !!input.isPilot;
  if (input.pilotSize != null) patch.pilotSize = Math.max(1, Math.min(50, Math.floor(Number(input.pilotSize))));
  if (input.trackOpens !== undefined) patch.trackOpens = !!input.trackOpens;
  if (input.trackClicks !== undefined) patch.trackClicks = !!input.trackClicks;
  if (input.dailyCap != null || patch.mailboxPool) {
    patch.dailyCap = Math.floor(Number(input.dailyCap ?? before.dailyCap));
    await validateCampaignCap(patch.dailyCap, patch.mailboxPool ?? before.mailboxPool ?? [], patch.isPilot ?? before.isPilot);
  }
  if (input.archived === false) patch.archivedAt = null;
  if (!Object.keys(patch).length) throw new PilotError("Nothing valid to change. Status moves through pause/resume/launch/archive, not a form field.");
  await db.update(campaigns).set(patch).where(eq(campaigns.id, id));
  await logAction("campaign.updated", { campaignId: id, fields: Object.keys(patch), via: actor }, actor);
  return getCampaign(id);
}

export function cleanSteps(raw: any[]) {
  if (!Array.isArray(raw) || !raw.length || raw.length > 6)
    throw new PilotError("A sequence has 1–6 steps. Four is the PRD default; more than six is harassment, not follow-up.");
  const steps = raw.map((s, i) => ({ stepNumber: Math.floor(Number(s.stepNumber ?? s.step ?? i + 1)),
    delayDays: Math.floor(Number(s.delayDays ?? 0)), subject: String(s.subject ?? "").slice(0, 300),
    body: String(s.body ?? "").slice(0, 6000), angle: s.angle ? String(s.angle).slice(0, 300) : null,
    guidance: s.guidance ? String(s.guidance).slice(0, 1000) : null, enabled: s.enabled !== false }))
    .sort((a, b) => a.stepNumber - b.stepNumber);
  if (steps.some((s, i) => s.stepNumber !== i + 1)) throw new PilotError("Step numbers must run 1, 2, 3… with no gaps or duplicates.");
  if (steps[0].delayDays !== 0) throw new PilotError("Step 1 is day 0. Later offsets are days from step 1.");
  if (steps.some((s, i) => i > 0 && (s.delayDays <= steps[i - 1].delayDays || s.delayDays > 90)))
    throw new PilotError("Day offsets must increase (e.g. 0/3/7/14) and stay within 90 days.");
  if (steps.some((s) => !s.subject.trim() || !s.body.trim())) throw new PilotError("Every step needs a subject and a body template.");
  if (!steps.some((s) => s.enabled)) throw new PilotError("At least one step must be enabled.");
  return steps;
}
export async function replaceSteps(campaignId: string, raw: any[], actor = "owner") {
  const steps = cleanSteps(raw);
  const saved = await db.transaction(async (tx) => {
    await tx.delete(sequenceSteps).where(eq(sequenceSteps.campaignId, campaignId));
    return tx.insert(sequenceSteps).values(steps.map((s) => ({ ...s, campaignId }))).returning();
  });
  await logAction("campaign.sequence_updated", { campaignId, steps: steps.map((s) => `${s.stepNumber}@${s.delayDays}d${s.enabled ? "" : " (off)"}`), via: actor }, actor);
  return saved.sort((a:any, b:any) => a.stepNumber - b.stepNumber);
}

export async function duplicateCampaign(id: string, name?: string, actor = "owner") {
  const c: any = await getCampaign(id);
  const [copy] = await db.insert(campaigns).values({ name: name ?? `${c.name} (copy)`, offer: c.offer,
    offerId: c.offerId, offerVersion: c.offerVersion, offerSnapshot: c.offerSnapshot, icp: c.icp, status: "draft", dailyCap: c.dailyCap, timezone: c.timezone,
    automationMode: c.automationMode, isPilot: c.isPilot, pilotSize: c.pilotSize, segment: c.segment,
    mailboxPool: c.mailboxPool, sendWindow: c.sendWindow, trackOpens: false, trackClicks: false }).returning();
  if (c.steps.length) await replaceSteps(copy.id, c.steps, actor);
  await logAction("campaign.duplicated", { campaignId: copy.id, from: id, via: actor }, actor);
  return { ...(await getCampaign(copy.id)),
    note: "Draft copy with the same segment, pool, window and sequence. Nobody is enrolled, tracking starts OFF, and the launch checklist must pass again." };
}
export async function archiveCampaign(id: string, actor = "owner") {
  const c = await getCampaign(id);
  await db.update(campaigns).set({ archivedAt: new Date(), status: c.status === "active" ? "paused" : c.status })
    .where(eq(campaigns.id, id));
  await logAction("campaign.archived", { campaignId: id, previous: c.status, via: actor }, actor);
  return { ...(await getCampaign(id)), note: "Archived and stopped. History, enrollments and stats are kept — nothing was deleted." };
}

/** Segment → who could really go in, with every exclusion named. */
export async function eligibleProspects(segmentRaw: any = {}, campaignId?: string) {
  const segment = cleanSegment(segmentRaw);
  const [rows, vers, sup, enrolled] = await Promise.all([
    db.select({ lead: leads, company: companies }).from(leads)
      .leftJoin(companies, eq(leads.companyId, companies.id)).orderBy(desc(leads.icpScore)).limit(5000),
    latestVerifications(), suppressionSets(),
    campaignId ? db.select().from(enrollments).where(eq(enrollments.campaignId, campaignId)) : Promise.resolve([] as any[]),
  ]);
  const enrolledIds = new Set(enrolled.map((e: any) => e.leadId));
  const excluded: Record<string, number> = {}; const eligible: any[] = []; let matched = 0;
  const bump = (k: string) => { excluded[k] = (excluded[k] ?? 0) + 1; };
  for (const { lead, company } of rows) {
    const v = vers.get(lead.id);
    if (segment.niche && !(company?.industry ?? "").toLowerCase().includes(segment.niche.toLowerCase())) continue;
    if (segment.countries?.length && !segment.countries.includes((lead.country ?? "").toUpperCase())) continue;
    if (segment.minScore != null && (lead.icpScore ?? 0) < segment.minScore) continue;
    if (segment.listTag && lead.listTag !== segment.listTag) continue;
    if (segment.platform && !(company?.platform ?? "").toLowerCase().includes(segment.platform.toLowerCase())) continue;
    if (segment.tags?.length && !segment.tags.every((t) => ((lead.tags as string[]) ?? []).includes(t))) continue;
    if (segment.statuses?.length && !segment.statuses.includes(lead.status)) continue;
    if (segment.verification?.length && !segment.verification.includes(v?.status ?? "unchecked")) continue;
    matched++;
    if (enrolledIds.has(lead.id)) { bump("already_enrolled"); continue; }
    const d = canEnroll({ email: lead.email, verification: v?.status ?? null, checkedAt: v?.checkedAt,
      suppressed: isSuppressedIn(sup, lead.email), leadStatus: lead.status, mode: config.sendingMode });
    if (!d.ok) { bump(d.code.toLowerCase()); continue; }
    eligible.push({ leadId: lead.id, email: lead.email, firstName: lead.firstName, company: company?.name ?? null,
      country: lead.country, score: lead.icpScore, status: lead.status, tags: lead.tags ?? [],
      listTag: lead.listTag, verification: v?.status ?? null, lane: d.lane });
  }
  return { segment, matched, eligibleCount: eligible.length,
    slowLane: eligible.filter((e) => e.lane === "slow").length, excluded,
    sample: eligible.slice(0, 25), leadIds: eligible.map((e) => e.leadId),
    note: "Same canEnroll() as enrollment: suppressed and invalid can never be counted as eligible. Demo allows unverified .test rows locally; pilot/live will not." };
}

export async function latestAuditForLead(lead: any) {
  if (!lead?.companyId) return null;
  const [a] = await db.select().from(audits).where(eq(audits.companyId, lead.companyId))
    .orderBy(desc(audits.createdAt)).limit(1);
  return a ?? null;
}
/** A real sample draft for one prospect. Writes nothing, sends nothing. */
export async function sampleDraft(campaignId: string, leadId?: string, deps: any = {}) {
  const c: any = await getCampaign(campaignId);
  let lead: any;
  if (leadId) [lead] = await db.select().from(leads).where(eq(leads.id, leadId));
  if (!lead) { const e = await eligibleProspects(c.segment, c.id);
    const id = e.leadIds[0] ?? (await db.select().from(enrollments).where(eq(enrollments.campaignId, c.id)).limit(1))[0]?.leadId;
    if (id) [lead] = await db.select().from(leads).where(eq(leads.id, id)); }
  if (!lead) throw new PilotError("No eligible or enrolled prospect to sample yet. Widen the segment or upload a list first.", 422);
  const [company] = lead.companyId ? await db.select().from(companies).where(eq(companies.id, lead.companyId)) : [undefined];
  const audit = await latestAuditForLead(lead);
  const findings: any = audit?.findings ?? {};
  const { profile } = await effectiveRules();
  const input = { company: company?.name ?? lead.email.split("@")[1], firstName: lead.firstName ?? undefined,
    painPoints: (audit?.painPoints as string[]) ?? findings.painPoints ?? [],
    painPointIds: findings.painPointIds ?? [], offer: c.offer, signature: profile?.signature ?? undefined,
    observations: findings.observations ?? [], auditConfidence: findings.confidence, score: lead.icpScore ?? undefined,
    steps: (c.steps.length ? c.steps : DEFAULT_STEPS).filter((s: any) => s.enabled !== false)
      .map((s: any) => ({ step: s.stepNumber, delayDays: s.delayDays, angle: s.angle, guidance: s.guidance })) };
  const { steps, meta } = await generateSequence(input, deps);
  return { campaignId: c.id, lead: { id: lead.id, email: lead.email, company: company?.name ?? null, score: lead.icpScore },
    audit: audit ? { id: audit.id, status: audit.status, confidence: findings.confidence ?? null,
      observations: (findings.observations ?? []).length } : null,
    steps: steps.map((s) => ({ ...s, ...sequenceConfidence(input, s) })), ai: meta,
    note: audit ? "Claim-traced to this prospect's audit. Preview only — no draft row, no send."
      : "No audit for this prospect yet, so the copy claims nothing about their store. Audit first for real personalisation." };
}

/** Launch checklist: blocking vs warning, in plain words. Demo is honest:
 *  Mailpit can prove the pipeline, it cannot prove deliverability. */
export async function launchChecklist(campaignId: string) {
  const c: any = await getCampaign(campaignId);
  const { profile, rules } = await effectiveRules();
  const demo = config.sendingMode === "demo";
  const poolIds: string[] = c.mailboxPool ?? [];
  const boxes = poolIds.length ? await db.select().from(mailboxes).where(inArray(mailboxes.id, poolIds))
    : await db.select().from(mailboxes);
  const usable = boxes.filter((b) => ["healthy", "warming"].includes(b.status));
  const doms = await db.select().from(domains);
  const dnsOk = usable.length > 0 && usable.every((b) => { const d = doms.find((x) => x.id === b.domainId);
    return b.connectionType === "local" || !!(d?.spfOk && d?.dkimOk && d?.dmarcOk && d?.mxOk); });
  const eligible = await eligibleProspects(c.segment, c.id);
  const offerRow = c.offerId ? (await db.select().from(offers).where(eq(offers.id, c.offerId)))[0] : null;
  const offerDetails: any = offerRow?.details ?? {};
  const settings = await getSettings();
  const item = (id: string, label: string, state: "ok" | "blocking" | "warning", detail: string, fix?: string) =>
    ({ id, label, state, ok: state === "ok", detail, ...(fix ? { fix } : {}) });
  const items = [
    item("kill_switch", "Kill switch off", profile?.paused ? "blocking" : "ok",
      profile?.paused ? "Everything is paused." : "Sending is not paused.", "Resume the system when you mean it."),
    item("sequence", "Sequence written", c.steps.some((s: any) => s.enabled) ? "ok" : "blocking",
      `${c.steps.filter((s: any) => s.enabled).length} enabled step(s): ${c.steps.map((s: any) => `day ${s.delayDays}`).join(", ") || "none"}.`),
    item("mailboxes", "A mailbox that may send", usable.length ? "ok" : "blocking",
      poolIds.length ? `${usable.length} of ${boxes.length} pool mailbox(es) healthy/warming.` : `${usable.length} healthy/warming mailbox(es); no pool chosen, so any eligible mailbox may be used.`,
      "Connect or rest-recover a mailbox, then pick the pool."),
    item("dns", "SPF, DKIM, DMARC and MX", demo ? "warning" : dnsOk ? "ok" : "blocking",
      demo ? "Demo/Mailpit: DNS proves nothing here. Real domains must pass all four before pilot."
        : dnsOk ? "All pool domains pass." : "A pool domain is missing SPF, DKIM, DMARC or MX. The send gate will refuse it anyway.",
      "Mailboxes → DNS check shows the exact records to add."),
    item("prospects", "Prospects enrolled or eligible", c.enrolled + eligible.eligibleCount > 0 ? "ok" : "blocking",
      `${c.enrolled} enrolled, ${eligible.eligibleCount} more eligible in the segment (${eligible.slowLane} slow lane). Excluded: ${Object.entries(eligible.excluded).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}.`),
    item("verification", "Verification", demo ? "warning" : "ok",
      demo ? "Mock verification in demo. Pilot needs a real key; invalid never enrolls and catch-all stays slow."
        : "Eligibility already excludes invalid, stale and unverified addresses."),
    item("suppression", "Suppression checked", "ok",
      "Eligibility, enrollment, planner and the final send gate all check suppression — last, every time."),
    item("pilot_size", "Pilot size", c.isPilot && c.enrolled > 50 ? "blocking" : c.isPilot ? "ok" : "warning",
      c.isPilot ? `Reviewed pilot of ${c.pilotSize} (30–50 is the plan); ${c.enrolled} enrolled.`
        : "Not marked as a pilot. A first real segment should still start as a 30–50 reviewed pilot."),
    item("review", "Drafts reviewed", c.draftsWaiting && c.isPilot ? "warning" : "ok",
      c.draftsWaiting ? `${c.draftsWaiting} draft(s) still waiting for your eyes. Pilot drafts should be read once.` : "Nothing waiting for this campaign."),
    (() => { const oc = offerCompleteness(offerRow);
      return item("offer", "Offer complete", offerRow && oc.launchable ? "ok" : "blocking",
        offerRow ? (oc.launchable
          ? `"${offerRow.name}" v${offerRow.version} active and complete (${offerRow.price ?? "price set"}); price stays out of cold email until a reply or call.`
          : oc.launchBlockers.join(" "))
        : "No offer selected. Pick an active, complete offer — a campaign cannot launch on free text alone.",
        "Offers: activate a complete offer (deliverables, CTA, price) and select it for this campaign."); })(),
    item("identity", "Signature and business address",
      profile?.signature && (profile?.businessAddress || demo) ? (profile?.businessAddress ? "ok" : "warning") : "blocking",
      profile?.businessAddress ? "Both set." : demo ? "Business address missing — fine in Mailpit, blocking before real email." : "Business address or signature missing.",
      "Settings → Profile."),
    item("tracking", "Tracking choice made on purpose",
      (c.trackOpens || c.trackClicks) && !settings.tracking.trackingBaseUrl && !demo ? "warning" : "ok",
      `Opens ${c.trackOpens ? "on" : "off"}, clicks ${c.trackClicks ? "on" : "off"}. `
      + (c.trackOpens || c.trackClicks
        ? "Pilot diagnostics are the good reason; opens never decide a send. Live wants your own tracking subdomain with HTTPS."
        : "Off is the cold-email default. Replies and audit-page views still work.")),
    item("seed_test", "Seed test", demo ? "warning" : "warning",
      "Send yourself the campaign test first and read it in a real inbox (Mailpit in demo). A checklist cannot read it for you."),
    item("caps", "Caps inside the floors", "ok",
      `${c.dailyCap}/day campaign, ${rules.daily_cap_per_mailbox} per mailbox ceiling, ${profile?.dailySendCap ?? 50} global. Follow-ups are reserved before new prospects.`),
    item("mode", "Where email would go", "ok",
      demo ? "DEMO: local Mailpit only. External sending is off and real addresses are refused by the gate."
        : `${config.sendingMode} mode. Every send still passes caps, windows, health, DNS and suppression.`),
  ];
  const blocking = items.filter((i) => i.state === "blocking");
  return { campaignId: c.id, status: c.status, demo, ready: blocking.length === 0,
    blocking: blocking.map((i) => i.id), warnings: items.filter((i) => i.state === "warning").map((i) => i.id),
    items, eligible: { count: eligible.eligibleCount, slowLane: eligible.slowLane, excluded: eligible.excluded },
    note: "Ready means nothing known is blocking. It is not a deliverability promise, and the per-email gates still run." };
}

export async function launchCampaign(id: string, opts: { enrollEligible?: boolean; limit?: number } = {}, actor = "owner") {
  const c: any = await getCampaign(id);
  if (c.archivedAt) throw new PilotError("Archived campaigns cannot launch. Unarchive or duplicate it.", 422);
  if (c.status === "active") return { campaign: c, unchanged: true, note: "Already active." };
  const checklist = await launchChecklist(id);
  if (!checklist.ready) {
    const e: any = new PilotError(`Launch blocked: ${checklist.items.filter((i) => i.state === "blocking").map((i) => i.label).join("; ")}.`, 422, "LAUNCH_BLOCKED");
    e.checklist = checklist; throw e;
  }
  let enrolledNow = 0;
  if (opts.enrollEligible) {
    const cap = c.isPilot ? Math.min(c.pilotSize, 50) : Math.min(opts.limit ?? 200, 1000);
    const room = Math.max(0, cap - c.enrolled);
    const e = await eligibleProspects(c.segment, c.id);
    const chosen = e.leadIds.slice(0, room);
    const vers = await latestVerifications(); const sup = await suppressionSets();
    for (const leadId of chosen) {
      const [lead] = await db.select().from(leads).where(eq(leads.id, leadId));
      if (!lead) continue;
      const v = vers.get(lead.id);
      const d = canEnroll({ email: lead.email, verification: v?.status ?? null, checkedAt: v?.checkedAt,
        suppressed: isSuppressedIn(sup, lead.email), leadStatus: lead.status, mode: config.sendingMode });
      if (!d.ok) continue; // re-checked at write time, not just checklist time
      const r = await db.insert(enrollments).values({ campaignId: c.id, leadId: lead.id, status: "active",
        currentStep: 1, nextSendAt: new Date(), lane: d.lane }).onConflictDoNothing().returning();
      if (r.length) enrolledNow++;
    }
  }
  // Snapshot the offer as launched: later edits never rewrite this campaign.
  const launchOffer = c.offerId ? (await db.select().from(offers).where(eq(offers.id, c.offerId)))[0] : null;
  await db.update(campaigns).set({ status: "active", launchedAt: new Date(),
    ...(launchOffer ? { offerVersion: launchOffer.version, offerSnapshot: offerSnapshotOf(launchOffer) } : {}) })
    .where(eq(campaigns.id, id));
  await logAction("campaign.launched", { campaignId: id, name: c.name, previous: c.status, enrolledNow, demo: config.sendingMode === "demo", via: actor }, actor);
  await notify("campaign", `Campaign launched: ${c.name}`,
    config.sendingMode === "demo" ? "Demo — Mailpit only, gates still decide every send." : "Gates still decide every send.", "campaign", id);
  return { campaign: await getCampaign(id), checklist, enrolledNow,
    note: config.sendingMode === "demo"
      ? "Active in demo: the scheduler may queue Mailpit sends inside caps/windows; no real email can leave."
      : "Active. The scheduler plans inside caps/windows and the gate decides each email." };
}
export async function setCampaignStatus(id: string, status: "paused" | "active", actor = "owner") {
  const c = await getCampaign(id);
  if (c.archivedAt) throw new PilotError("Archived campaigns stay stopped. Unarchive first.", 422);
  if (status === "active" && c.status === "draft") return launchCampaign(id, {}, actor);
  await db.update(campaigns).set({ status }).where(eq(campaigns.id, id));
  await logAction(status === "paused" ? "campaign.paused" : "campaign.resumed",
    { campaignId: id, name: c.name, previous: c.status, via: actor }, actor);
  return { campaign: await getCampaign(id), previous: c.status,
    note: status === "paused" ? "Planner plans nothing for it and the gate refuses queued jobs." : "Active again, inside every gate." };
}

// ---- pilot wizard (prepare never launches, never sends) --------------------
export async function pilotPlan(campaignId?: string) {
  const c: any = campaignId ? await getCampaign(campaignId) : null;
  return { demo: config.sendingMode === "demo", campaign: c,
    checklist: c ? await launchChecklist(c.id) : null,
    plan: [
      { step: 1, title: "One segment, one offer", detail: "Shopify fashion or beauty, US or UK first. Default offer: Shopify Tracking + Conversion Fix — 7 Days, $499 fixed (confirmed 12 Dec 2026); price only after a reply or on the call, proof only from the prospect\u2019s own audit." },
      { step: 2, title: "Mailboxes and DNS", detail: "Outreach domains only, SPF/DKIM/DMARC/MX green, ramp starting at 3–5/day per mailbox. No fake warmup." },
      { step: 3, title: "30–50 reviewed prospects", detail: "Verified, audited, every step-1 draft read once by the owner. Catch-all stays in the slow lane or out." },
      { step: 4, title: "Seed test", detail: "Send yourself the exact campaign first. Read it in a real inbox; check authentication and the opt-out." },
      { step: 5, title: "Tracking Option A (optional)", detail: "Opens+clicks ON only for this small pilot as diagnostics, on your own tracking subdomain, then off for scale. Human-likely is the headline; opens never decide anything." },
      { step: 6, title: "Launch inside caps", detail: "Pilot ceiling per mailbox, prospect-local windows, follow-ups reserved first, kill switch within reach." },
      { step: 7, title: "Judge on replies", detail: "Positives, findings requests and booked calls — with denominators. Zero positives after a real sample is an offer problem, not a volume problem." },
    ],
    inputsStillNeeded: ["mailbox provider + count + domains", "business address", "verification key (on your PC)",
      "DeepSeek key if you want live AI (Settings, never chat)", "first real list",
      "PC vs VPS", "your pilot approval"],
    note: "Preparing a pilot enrolls and drafts; it never launches and never sends." };
}

export async function preparePilot(input: any, actor = "owner") {
  const c: any = await getCampaign(String(input.campaignId ?? ""));
  const size = Math.max(1, Math.min(50, Math.floor(Number(input.size ?? c.pilotSize ?? 40))));
  const tracking = input.tracking === "option_a" ? { trackOpens: true, trackClicks: true }
    : input.tracking === "off" ? { trackOpens: false, trackClicks: false } : {};
  await db.update(campaigns).set({ isPilot: true, pilotSize: size, ...tracking }).where(eq(campaigns.id, c.id));
  const eligible = await eligibleProspects(c.segment, c.id);
  const room = Math.max(0, size - c.enrolled);
  let enrolled = 0, drafted = 0;
  const vers = await latestVerifications(); const sup = await suppressionSets();
  const [profile] = await db.select().from(ownerProfile);
  for (const leadId of eligible.leadIds.slice(0, room)) {
    const [lead] = await db.select().from(leads).where(eq(leads.id, leadId));
    if (!lead) continue;
    const v = vers.get(lead.id);
    const d = canEnroll({ email: lead.email, verification: v?.status ?? null, checkedAt: v?.checkedAt,
      suppressed: isSuppressedIn(sup, lead.email), leadStatus: lead.status, mode: config.sendingMode });
    if (!d.ok) continue;
    const r = await db.insert(enrollments).values({ campaignId: c.id, leadId: lead.id, status: "active",
      currentStep: 1, nextSendAt: new Date(), lane: d.lane }).onConflictDoNothing().returning();
    if (r.length) enrolled++;
    const existing = await db.select().from(drafts)
      .where(and(eq(drafts.leadId, lead.id), eq(drafts.campaignId, c.id), eq(drafts.stepNumber, 1)));
    if (!existing.length && input.draft !== false) {
      const [company] = lead.companyId ? await db.select().from(companies).where(eq(companies.id, lead.companyId)) : [undefined];
      const audit = await latestAuditForLead(lead); const findings: any = audit?.findings ?? {};
      const seqInput = { company: company?.name ?? lead.email.split("@")[1], firstName: lead.firstName ?? undefined,
        painPoints: (audit?.painPoints as string[]) ?? findings.painPoints ?? [], painPointIds: findings.painPointIds ?? [],
        offer: c.offer, signature: profile?.signature ?? undefined, observations: findings.observations ?? [],
        auditConfidence: findings.confidence, score: lead.icpScore ?? undefined,
        steps: [{ step: 1, delayDays: 0 }] };
      const { steps, meta } = await generateSequence(seqInput);
      const s = steps[0]; const { confidence, lint } = sequenceConfidence(seqInput, s);
      await db.insert(drafts).values({ leadId: lead.id, campaignId: c.id, subject: s.subject, body: s.body,
        status: "pending_approval", confidence: Math.round(confidence * 100), claimTrace: s.claimTrace, stepNumber: 1,
        reviewReason: `Pilot draft (${meta.source}) — read once before launch${lint.clean ? "" : `; lint: ${lint.issues.join(" ")}`}` });
      drafted++;
    }
  }
  await logAction("pilot.prepared", { campaignId: c.id, size, enrolled, drafted, tracking: input.tracking ?? "unchanged", via: actor }, actor);
  await notify("pilot", `Pilot prepared: ${c.name}`, `${enrolled} enrolled, ${drafted} draft(s) waiting for your review. Nothing launched.`, "campaign", c.id);
  return { campaign: await getCampaign(c.id), size, enrolled, drafted,
    eligibleRemaining: Math.max(0, eligible.eligibleCount - enrolled), excluded: eligible.excluded,
    checklist: await launchChecklist(c.id),
    note: "Prepared, not launched. Read the drafts, run the seed test, then launch deliberately." };
}
