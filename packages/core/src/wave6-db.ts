// Wave 6 services, shared by API + agent + worker so chat, UI and jobs
// cannot drift. Gates stay above everything here: proposals need the owner's
// recorded exact-text approval before "sent", referrals are suggestions,
// nudges are drafts to review, seed tests in demo touch Mailpit only, and
// no number is ever seeded or smoothed into looking like performance.
import { cachedDateTimeFormat } from "./analytics.ts";
import crypto from "node:crypto";
import { Resolver } from "node:dns/promises";
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { agentBriefs, aiRuns, audits, automationActions, blocklistChecks, bookingEvents,
  bookings, callBriefs, callNotes, campaigns, classifications, companies, db, deals,
  dmarcReports, dnsSnapshots, domains, drafts, enrollments, errorEvents, events, leads,
  leadSuggestions, mailboxes, meetingTypes, messages, notifications, objectionLibrary,
  offers, offerSnapshotOf, onboardingChecklists, ownerProfile, proposalEvents, proposals, seedAddresses,
  seedTestResults, seedTests, sequenceSteps, suppressions, tasks, threads, twoFactor,
  variantAssignments, verifications } from "@ces/db";
import { QUEUES, config, normalizeEmail } from "@ces/shared";
import { logAction, logEvent, queues, suppressionCheck } from "./index.ts";
import { POSITIVE } from "./analytics.ts";
import { getSettings } from "./app-settings.ts";
import { routedJson } from "./ai-pipelines.ts";
import { PilotError, UUID_RE, latestAuditForLead, notify } from "./campaigns.ts";
import { checkDns } from "./dns.ts";
import { LEARNING_THRESHOLDS, OUTCOME_PRIORS, assignVariant, betaEstimate,
  compareVariants, normaliseTag, scoreBand, sendHourBand, subjectStyle } from "./learning.ts";
import { validateRules } from "./rules.ts";
import { offerCompleteness, offerPriceText } from "./offers.ts";
import { decryptValue, encryptValue, redactDeep } from "./secrets.ts";
import { redactLogText } from "./wave8-pure.ts";
import { buildIcs, extractReferral, forecastRange, hashRecoveryCode, newTotpSecret,
  parseDmarcXml, parseOooReturn, rampAdjust, sha256, threadSignals, totpCounterFor, totpUri,
  unpackDmarc, verifyTotp } from "./wave6-pure.ts";

export { PilotError };
const demo = () => config.sendingMode === "demo";
const demoLabel = () => demo()
  ? "Demo: sends landed in local Mailpit and replies are simulated. Counts are real database rows; they are not performance and the learning engine will say not-enough-data until pilot volume exists."
  : "Real database rows at request time.";
export const mustId = (id: any, what = "record") => {
  if (!UUID_RE.test(String(id ?? ""))) throw new PilotError(`That is not a ${what} id.`, 400, "BAD_ID");
  return String(id);
};
async function row(table: any, id: string, what: string) {
  const [r] = await db.select().from(table).where(eq(table.id, mustId(id, what)));
  if (!r) throw new PilotError(`${what[0].toUpperCase() + what.slice(1)} not found.`, 404, "NOT_FOUND");
  return r;
}

// ============================ 1. LEARNING ==================================
/** Attribution, stated plainly: a reply/bounce/booking belongs to the LAST
 *  cold send to that prospect before it happened. One outcome, one send —
 *  never smeared across a whole sequence to flatter every step. */
export async function learningInsights(opts: { days?: number; campaignId?: string } = {}) {
  const days = Math.min(365, Math.max(1, Math.floor(opts.days ?? 90) || 90));
  const since = new Date(Date.now() - days * 86400e3);
  const [msgRows, leadRows, companyRows, boxRows, stepRows, clsRows, bookingRows, assignmentRows, campaignRows, offerRows] = await Promise.all([
    db.select().from(messages).where(gte(messages.createdAt, since)).orderBy(asc(messages.createdAt)),
    db.select().from(leads), db.select().from(companies), db.select().from(mailboxes),
    db.select().from(sequenceSteps), db.select().from(classifications),
    db.select().from(bookings), db.select().from(variantAssignments),
    db.select().from(campaigns), db.select().from(offers)]);
  const offerNameByCampaign = new Map(campaignRows.map((c) => [c.id,
    (c.offerSnapshot as any)?.name ?? offerRows.find((o) => o.id === c.offerId)?.name ?? "no offer"]));
  const leadBy = new Map(leadRows.map((l) => [l.id, l]));
  const coBy = new Map(companyRows.map((c) => [c.id, c]));
  const boxBy = new Map(boxRows.map((b) => [b.id, b]));
  const stepBy = new Map(stepRows.map((s) => [`${s.campaignId}:${s.stepNumber}`, s]));
  const clsByMsg = new Map(clsRows.filter((c) => c.messageId).map((c) => [c.messageId, c.category]));
  const assignBy = new Map(assignmentRows.map((a) => [`${a.campaignId}:${a.leadId}`, a]));
  let cold = msgRows.filter((m) => m.direction === "outbound" && ["cold", "followup"].includes(m.kind));
  if (opts.campaignId) cold = cold.filter((m) => m.campaignId === opts.campaignId);
  const outcomes = new Map<string, Set<string>>(cold.map((m) => [m.id, new Set()]));
  const lastSendBefore = (leadId: string | null, at: Date) => [...cold].reverse()
    .find((m) => m.leadId === leadId && m.createdAt <= at);
  for (const m of msgRows.filter((x) => x.direction === "inbound")) {
    const cat = clsByMsg.get(m.id) ?? "other";
    if (["out_of_office", "auto_reply", "soft_bounce"].includes(cat)) continue; // robots are not replies
    const send = m.leadId ? lastSendBefore(m.leadId, m.createdAt) : undefined;
    if (!send) continue;
    const set = outcomes.get(send.id)!;
    if (cat === "hard_bounce") set.add("bounce");
    else if (cat === "unsubscribe") { set.add("unsubscribe"); set.add("reply"); }
    else { set.add("reply"); if (POSITIVE.includes(cat)) set.add("positive"); }
  }
  for (const b of bookingRows) {
    if (!b.leadId || b.createdAt < since) continue;
    const send = lastSendBefore(b.leadId, b.createdAt);
    if (send) { outcomes.get(send.id)!.add("booked"); outcomes.get(send.id)!.add("positive"); }
  }
  const dims = (m: any): Record<string, string> => {
    const lead = m.leadId ? leadBy.get(m.leadId) : undefined;
    const co = lead?.companyId ? coBy.get(lead.companyId) : undefined;
    const step = m.campaignId ? stepBy.get(`${m.campaignId}:${m.step ?? 1}`) : undefined;
    const a = m.campaignId && m.leadId ? assignBy.get(`${m.campaignId}:${m.leadId}`) : undefined;
    return {
      angle: normaliseTag(m.angle ?? a?.angle ?? step?.angle),
      subjectStyle: m.subjectStyle ?? a?.subjectStyle ?? subjectStyle(m.subject),
      variant: m.variantLabel ?? a?.variantLabel ?? "unassigned",
      step: `step ${m.step ?? 1}`,
      painPoint: normaliseTag(m.painPoint),
      niche: normaliseTag(co?.industry, "unknown niche"),
      country: normaliseTag(lead?.country ?? co?.country, "unknown country"),
      scoreBand: scoreBand(lead?.icpScore),
      mailbox: (m.mailboxId ? boxBy.get(m.mailboxId)?.email : undefined) ?? m.fromEmail,
      sendHour: sendHourBand(m.sentAt ?? m.createdAt),
      campaign: m.campaignId ?? "no campaign",
      offer: m.campaignId ? (offerNameByCampaign.get(m.campaignId) ?? "no offer") : "no offer",
    };
  };
  const dimensionNames = ["angle", "subjectStyle", "variant", "step", "painPoint", "niche",
    "country", "scoreBand", "mailbox", "sendHour", "campaign", "offer"];
  const dimensions: Record<string, any[]> = {};
  for (const name of dimensionNames) {
    const groups = new Map<string, any[]>();
    for (const m of cold) { const k = dims(m)[name]; groups.set(k, [...(groups.get(k) ?? []), m]); }
    dimensions[name] = [...groups.entries()].map(([key, rows]) => {
      const count = (o: string) => rows.filter((m) => outcomes.get(m.id)!.has(o)).length;
      return { key, sends: rows.length,
        reply: betaEstimate(count("reply"), rows.length, "reply"),
        positive: betaEstimate(count("positive"), rows.length, "positive"),
        booked: betaEstimate(count("booked"), rows.length, "booked"),
        bounce: betaEstimate(count("bounce"), rows.length, "bounce"),
        unsubscribe: betaEstimate(count("unsubscribe"), rows.length, "unsubscribe") };
    }).sort((a, b) => b.sends - a.sends);
  }
  const total = (o: string) => cold.filter((m) => outcomes.get(m.id)!.has(o)).length;
  const overall = { sends: cold.length, reply: betaEstimate(total("reply"), cold.length, "reply"),
    positive: betaEstimate(total("positive"), cold.length, "positive"),
    booked: betaEstimate(total("booked"), cold.length, "booked") };
  const variants = dimensions.variant.filter((v) => v.key !== "unassigned");
  const comparison = variants.length >= 2
    ? compareVariants({ label: variants[0].key, outcomes: variants[0].positive.outcomes, n: variants[0].sends },
        { label: variants[1].key, outcomes: variants[1].positive.outcomes, n: variants[1].sends }, "positive")
    : null;
  return { days, since: since.toISOString(), demo: demo(), demoNote: demoLabel(),
    thresholds: LEARNING_THRESHOLDS, priors: OUTCOME_PRIORS, overall, dimensions,
    variantComparison: comparison,
    attribution: "Each reply/bounce/booking is attributed to the last cold send to that prospect before it happened. OOO/auto-replies/soft bounces are not replies. Angle falls back send tag -> variant assignment -> sequence step; subject style is derived from the subject when untagged; untagged stays untagged, never guessed.",
    whatIsWorking: whatIsWorkingText(overall, dimensions, comparison) };
}
export function whatIsWorkingText(overall: any, dimensions: any, comparison: any) {
  if (!overall.sends) return "No sends yet. Nothing to learn. Run the pilot first.";
  if (overall.positive.state === "not_enough_data")
    return `Not enough data yet. ${overall.sends} cold sends, ${overall.reply.outcomes} replies, ${overall.positive.outcomes} positive. Do not change the email yet. We need ${LEARNING_THRESHOLDS.decisionReady.minSends}+ sends and ${LEARNING_THRESHOLDS.decisionReady.minOutcomes}+ good replies on each side. Now: clean list, real store checks, fast replies.`;
  const best = (dimensions.angle ?? []).filter((g: any) => g.positive.state !== "not_enough_data")
    .sort((a: any, b: any) => b.positive.shrunkRate - a.positive.shrunkRate)[0];
  return `${overall.sends} sends, ${overall.positive.outcomes} positive (about ${(overall.positive.shrunkRate * 100).toFixed(1)}%, 90% ${(overall.positive.credible90.low * 100).toFixed(1)}-${(overall.positive.credible90.high * 100).toFixed(1)}%).`
    + (best ? ` Best angle so far: "${best.key}" (${best.positive.outcomes}/${best.sends}, ${best.positive.state.replaceAll("_", " ")}).` : " No angle has enough data yet.")
    + (comparison ? ` Variants: ${comparison.verdict}` : "");
}
/** Assign (or return) stable variants for a campaign's enrollments. */
export async function assignCampaignVariants(campaignId: string, variants?: any[], actor = "owner") {
  const c = await row(campaigns, campaignId, "campaign");
  const list = (Array.isArray(variants) && variants.length ? variants : [
    { label: "A", angle: "observed finding, yes/no question", subjectStyle: "label_colon" },
    { label: "B", angle: "observed finding, direct question", subjectStyle: "question" }])
    .slice(0, 4).map((v: any, i: number) => ({ label: String(v.label ?? "ABCD"[i]).slice(0, 12),
      weight: Number(v.weight) || undefined, angle: v.angle ? String(v.angle).slice(0, 160) : undefined,
      subjectStyle: v.subjectStyle ? String(v.subjectStyle).slice(0, 60) : undefined }));
  const enrolled = await db.select().from(enrollments).where(eq(enrollments.campaignId, c.id));
  let created = 0;
  for (const e of enrolled) {
    const a = assignVariant(c.id, e.leadId, list);
    const r = await db.insert(variantAssignments).values({ campaignId: c.id, leadId: e.leadId, ...a })
      .onConflictDoNothing().returning();
    if (r.length) created++;
  }
  const rows = await db.select().from(variantAssignments).where(eq(variantAssignments.campaignId, c.id));
  await logAction("learning.variants_assigned", { campaignId: c.id, created, total: rows.length }, actor);
  return { campaignId: c.id, variants: list, enrolled: enrolled.length, created, total: rows.length,
    balance: Object.fromEntries(list.map((v) => [v.label, rows.filter((r) => r.variantLabel === v.label).length])),
    assignments: rows.slice(0, 100),
    note: "Deterministic sha256(campaign:lead)%10000 — stable per prospect forever, existing assignments are never reshuffled. Balance is exact only at volume; at 40 prospects a 22/18 split is normal, not a bug. Assignment tags the send; copy still goes through drafts, lint and the gates." };
}
export async function listVariantAssignments(campaignId?: string) {
  const rows = campaignId ? await db.select().from(variantAssignments).where(eq(variantAssignments.campaignId, mustId(campaignId, "campaign")))
    : await db.select().from(variantAssignments).orderBy(desc(variantAssignments.createdAt)).limit(200);
  return { assignments: rows, total: rows.length };
}

// ============================ 2. DEAL CLOSING ==============================
const auditFacts = (audit: any) => {
  const f = audit?.findings ?? {};
  const obs = (f.observations ?? []).slice(0, 14).map((o: any) => ({ id: o.id, label: o.label,
    observed: o.observed ?? null, evidence: o.evidence ?? o.detail ?? null, confidence: o.confidence ?? null }));
  return { auditId: audit?.id ?? null, status: audit?.status ?? null, confidence: f.confidence ?? null,
    platform: f.platform ?? null, painPoints: (audit?.painPoints as string[]) ?? f.painPoints ?? [],
    observations: obs,
    caveat: "Page-source observations. Absence is 'could not observe', never 'you don't have it' — confirm on the call before promising a fix." };
};
const unconfirmedFlags = (offer: any) => {
  if (!offer) return ["No offer row attached — pick the offer before the call."];
  const flags: string[] = []; const c = offerCompleteness(offer);
  if (!offer.confirmed) flags.push("Offer is not confirmed yet — do not quote its price as settled.");
  if (offer.status !== "active") flags.push(`Offer is ${offer.status}, not active.`);
  if (!offerPriceText(offer)) flags.push("No price on the offer. Do not improvise one on the call — say you will confirm in writing.");
  if (!(offer.proofLinks ?? []).some((p: any) => p.permission))
    flags.push("No permissioned proof saved. Claim no results, clients or numbers — the prospect's own audit is the proof.");
  if (!offer.timelineText && !offer.timelineDays) flags.push("No timeline saved on the offer.");
  for (const w of c.warnings) if (/revenue|absolute/i.test(w)) flags.push(w);
  return flags;
};
const pickOffer = (rows: any[], id?: string) => id ? rows.find((o) => o.id === id)
  : rows.find((o) => o.isDefault) ?? rows.find((o) => o.isPrimary) ?? rows[0] ?? null;
export async function generateCallBrief(bookingId: string, deps: any = {}) {
  const b = await row(bookings, bookingId, "booking");
  const [lead] = b.leadId ? await db.select().from(leads).where(eq(leads.id, b.leadId)) : [undefined];
  const [company] = lead?.companyId ? await db.select().from(companies).where(eq(companies.id, lead.companyId)) : [undefined];
  const audit = lead ? await latestAuditForLead(lead) : null;
  const [sent, threadRows, offerRows, dealRows] = await Promise.all([
    lead ? db.select().from(messages).where(and(eq(messages.leadId, lead.id), eq(messages.direction, "outbound"))).orderBy(asc(messages.createdAt)) : [],
    lead ? db.select().from(threads).where(eq(threads.leadId, lead.id)) : [],
    db.select().from(offers), lead ? db.select().from(deals).where(eq(deals.leadId, lead.id)) : []]);
  const claimDrafts = lead ? await db.select().from(drafts).where(eq(drafts.leadId, lead.id)) : [];
  const threadMsgs = threadRows.length ? await db.select().from(messages)
    .where(inArray(messages.threadId, threadRows.map((t: any) => t.id))).orderBy(asc(messages.createdAt)) : [];
  const offer = pickOffer(offerRows);
  const upsell = offer?.upsellOfferId ? offerRows.find((o) => o.id === offer.upsellOfferId) : null;
  const care = offer?.carePlanOfferId ? offerRows.find((o) => o.id === offer.carePlanOfferId) : null;
  let questions = ["What made you take the call — which finding mattered?",
    "Where do most sales come from today: ads, organic, email, repeat?",
    "Who looks after the store and tracking now, and what can they change?",
    "What does a good outcome look like in 30 days, in your words?",
    "Anything launching or changing soon that this must not collide with?"];
  let objections = [
    { objection: "We already have an agency/developer.", honestAnswer: "Good — this is a narrow tracking/CRO pass with evidence, not a rebuild. If they want to implement it, the findings still help; I will not bad-mouth them." },
    { objection: "How do I know it worked?", honestAnswer: "Before/after measurement on the events we can observe, agreed up front. No revenue guarantee — anyone promising one is guessing." },
    { objection: "Price?", honestAnswer: offerPriceText(offer) ? `Confirmed: ${offer.name} is ${offerPriceText(offer)}${offer.paymentTerms ? ` (${offer.paymentTerms})` : ""}. Exact scope goes in writing after the call, approved by the owner.` : "No price is saved on the offer, so do not invent one live. Confirm scope, then send the written proposal." },
    { objection: "Bad timing.", honestAnswer: "Then we agree a real date and I leave the findings with them. No pressure sequence afterwards." }];
  let ai: any = { source: "rules", provider: "mock", model: "rules" };
  const routed = await routedJson("report",
    `Given FACTS about an upcoming sales call, return {"questions":[5 short questions the owner should ask],"objections":[{"objection":"...","honestAnswer":"..."}]}. Use only the facts. No invented findings, proof, prices or guarantees. Honest, low-pressure.`,
    { company: company?.name, audit: auditFacts(audit), classification: threadRows[0]?.classification,
      offer: offer ? { name: offer.name, description: offer.description } : null }, deps).catch(() => null);
  if (routed?.ok && Array.isArray(routed.value.questions) && routed.value.questions.every((q: any) => typeof q === "string")) {
    questions = routed.value.questions.slice(0, 7);
    if (Array.isArray(routed.value.objections)) objections = routed.value.objections.slice(0, 6)
      .filter((o: any) => o?.objection && o?.honestAnswer);
    ai = routed.meta;
  } else if (routed) ai = { ...routed.meta, note: "Rules brief used; facts always come from the database either way." };
  const content = {
    booking: { id: b.id, name: b.name, email: b.email, timezone: b.timezone, startsAt: b.startsAt, endsAt: b.endsAt, status: b.status },
    prospect: lead ? { id: lead.id, email: lead.email, firstName: lead.firstName, title: lead.title,
      country: lead.country, score: lead.icpScore, status: lead.status } : null,
    company: company ? { name: company.name, domain: company.domain, platform: company.platform, industry: company.industry, country: company.country } : null,
    audit: auditFacts(audit),
    claimsActuallySent: sent.filter((m: any) => ["cold", "followup", "reply"].includes(m.kind)).map((m: any) => ({
      at: m.sentAt ?? m.createdAt, kind: m.kind, step: m.step, subject: m.subject,
      body: String(m.bodyText).replace(/https?:\/\/\S*(unsubscribe|public|\/u\/|\/a\/|\/p\/|\/i\/)\S*/gi, "[link redacted]").slice(0, 1200),
      claimTrace: claimDrafts.find((d: any) => d.subject === m.subject)?.claimTrace ?? [] })),
    replyThread: threadMsgs.map((m: any) => ({ at: m.createdAt, direction: m.direction, subject: m.subject,
      body: String(m.bodyText).slice(0, 800) })),
    classification: threadRows[0]?.classification ?? null,
    likelyObjections: objections, questionsToAsk: questions,
    offerFit: offer ? { id: offer.id, name: offer.name, description: offer.description, price: offerPriceText(offer),
      priceAmountCents: offer.priceAmountCents, version: offer.version, deliverables: offer.deliverables,
      exclusions: offer.exclusions, guarantee: offer.guarantee, paymentTerms: offer.paymentTerms,
      timeline: offer.timelineText, details: offer.details ?? {},
      upsell: upsell ? { id: upsell.id, name: upsell.name, price: offerPriceText(upsell), note: "Call upsell with live demo — not the cold default." } : null,
      carePlan: care ? { id: care.id, name: care.name, price: offerPriceText(care), note: "Offer on the call, never in cold email 1." } : null,
      fit: audit ? "Audit exists — anchor the call in observed findings, confirm each one live." : "No audit yet: this is a discovery call, claim nothing about their store." } : null,
    unconfirmedFlags: unconfirmedFlags(offer),
    deals: dealRows, demo: demo(),
    note: demo() ? "Demo booking (.test/Mailpit history). The brief is assembled from real rows, but the prospect is fictional." : "Facts from the database; questions/objection wording may be AI when a key is set, labelled in ai." };
  const [saved] = await db.insert(callBriefs).values({ bookingId: b.id, content, ai, generatedAt: new Date() })
    .onConflictDoUpdate({ target: callBriefs.bookingId, set: { content, ai, generatedAt: new Date() } }).returning();
  await logAction("closing.call_brief_generated", { bookingId: b.id, source: ai.source }, "system");
  return { brief: saved, content, ai };
}
export async function getCallBrief(bookingId: string) {
  const [b] = await db.select().from(callBriefs).where(eq(callBriefs.bookingId, mustId(bookingId, "booking")));
  return b ? { brief: b, content: b.content, ai: b.ai } : generateCallBrief(bookingId);
}
export async function saveCallNotes(bookingId: string, rawText: string, opts: { createTasks?: boolean } = {}, deps: any = {}) {
  const b = await row(bookings, bookingId, "booking");
  const text = String(rawText ?? "").trim();
  if (text.length < 3) throw new PilotError("Write the call notes first — even three rough lines.", 400, "EMPTY_NOTES");
  const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  let summary: any = {
    summary: lines.slice(0, 3).join(" ").slice(0, 600),
    decisions: lines.filter((l) => /\b(agreed|decided|yes|will|confirmed|next step)\b/i.test(l)).slice(0, 8),
    concerns: lines.filter((l) => /\b(but|concern|worried|price|budget|timing|agency|not sure|hesitant)\b/i.test(l)).slice(0, 8),
    tasks: lines.filter((l) => /\b(todo|to do|action|follow|send|check|prepare|proposal|book|email)\b/i.test(l))
      .map((l) => l.replace(/^[-*•\s]+/, "").slice(0, 200)).slice(0, 10),
    method: "rules (line scan) — read it before trusting it" };
  let ai: any = { source: "rules", provider: "mock", model: "rules" };
  const routed = await routedJson("report",
    `Summarise the owner's own call notes. Return {"summary":"...","decisions":[],"concerns":[],"tasks":[]}. Only what the notes say; invent nothing, especially no price or commitment that is not written there.`,
    { notes: text.slice(0, 8000) }, deps).catch(() => null);
  if (routed?.ok && typeof routed.value.summary === "string") { summary = { ...summary, ...routed.value, method: "AI wording over the owner's notes" }; ai = routed.meta; }
  else if (routed) ai = routed.meta;
  const [saved] = await db.insert(callNotes).values({ bookingId: b.id, rawText: text.slice(0, 20000), summary, ai }).returning();
  await db.update(bookings).set({ meetingNotes: text.slice(0, 20000) }).where(eq(bookings.id, b.id));
  const created: any[] = [];
  if (opts.createTasks !== false) for (const t of (summary.tasks ?? []).slice(0, 10)) {
    const [task] = await db.insert(tasks).values({ leadId: b.leadId, title: `Post-call: ${String(t).slice(0, 180)}` }).returning();
    created.push(task);
  }
  await logAction("closing.call_notes_saved", { bookingId: b.id, tasks: created.length }, "owner");
  return { notes: saved, summary, ai, tasksCreated: created };
}

const proposalHash = (p: any) => sha256(JSON.stringify({ title: p.title, sections: p.sections, priceText: p.priceText ?? null }));
export const publicProposal = (p: any) => ({ id: p.id, title: p.title, sections: p.sections,
  priceText: p.priceText, status: p.status, expiresAt: p.expiresAt, sentAt: p.sentAt,
  from: { name: "MailNex Owner", website: "example.com" },
  note: "A written proposal from MailNex Owner. Accepting tells the owner yes — no payment is taken here, ever; invoicing is agreed between you directly." });
export const operatorProposal = (p: any) => { const { tokenHash, ...rest } = p;
  return { ...rest, hasLink: !!tokenHash, linkNote: tokenHash ? "Link exists. The token is stored hashed and is never shown again — re-send mints a fresh one." : null }; };

export async function createProposal(input: any, actor = "owner") {
  const lead = input.leadId ? await row(leads, input.leadId, "prospect") : null;
  const deal = input.dealId ? await row(deals, input.dealId, "deal") : null;
  const leadId = lead?.id ?? deal?.leadId ?? null;
  const fullLead = lead ?? (leadId ? (await db.select().from(leads).where(eq(leads.id, leadId)))[0] : null);
  const offerRows = await db.select().from(offers);
  const offer = input.offerId ? await row(offers, input.offerId, "offer") : pickOffer(offerRows);
  const audit = fullLead ? await latestAuditForLead(fullLead) : null;
  const facts = auditFacts(audit);
  const [company] = fullLead?.companyId ? await db.select().from(companies).where(eq(companies.id, fullLead.companyId)) : [undefined];
  const sections = Array.isArray(input.sections) && input.sections.length ? cleanSections(input.sections) : [
    { id: "what_i_observed", heading: "What I observed",
      body: facts.painPoints.length ? facts.painPoints.map((p: string) => `- ${p}`).join("\n")
        + "\n\nThese are page-source observations, to confirm together before work starts."
        : "No audit findings are saved for this prospect yet. Audit first, or write this section from the call — do not send a proposal that claims nothing specific." },
    { id: "what_i_will_do", heading: "What I will do",
      body: offer ? `${offer.proposalIntro ?? offer.description}\n\n${offer.name}${(offer.deliverables?.length ? `\n\nIncluded:\n${offer.deliverables.map((d: string) => `- ${d}`).join("\n")}` : (offer.details as any)?.deliverable ? `\n\nDeliverable: ${(offer.details as any).deliverable}` : "")}${offer.exclusions?.length ? `\n\nNot included: ${offer.exclusions.join("; ")}.` : ""}` : "Pick an offer in Offers, then edit this." },
    { id: "how_we_measure", heading: "How we will know it worked",
      body: `Before/after checks on the events and pages we agree up front, shared in writing. I do not guarantee revenue — I guarantee the work, the evidence and honest reporting.${offer?.guarantee ? `\n\nGuarantee: ${offer.guarantee}` : ""}` },
    { id: "timeline", heading: "Timeline", body: offer?.timelineText ?? (offer?.details as any)?.timeline ?? "To confirm in writing before this is sent." },
    { id: "price", heading: "Price", body: offerPriceText(offer) ? `${offerPriceText(offer)}${offer.paymentTerms ? ` — ${offer.paymentTerms}` : ""}` : "PRICE NOT SET — the owner must write the exact price here before approving. Nothing sends without that." },
    { id: "next_step", heading: "Next step", body: "Reply yes (or accept on this page) and I will send the short onboarding checklist and agree a start date. No payment is taken on this page." }];
  const [p] = await db.insert(proposals).values({ leadId, dealId: deal?.id ?? null, offerId: offer?.id ?? null,
    offerVersion: offer?.version ?? null, offerSnapshot: offer ? offerSnapshotOf(offer) : null,
    bookingId: input.bookingId ? mustId(input.bookingId, "booking") : null,
    title: String(input.title ?? `Proposal for ${company?.name ?? fullLead?.email ?? "your store"}`).slice(0, 200),
    sections, priceText: input.priceText ?? offerPriceText(offer), status: "draft",
    expiresAt: input.expiresAt ? new Date(input.expiresAt) : new Date(Date.now() + 21 * 86400e3) }).returning();
  await db.insert(proposalEvents).values({ proposalId: p.id, type: "created", data: { actor } });
  await logAction("closing.proposal_created", { proposalId: p.id, leadId }, actor);
  return { proposal: operatorProposal(p), unconfirmedFlags: unconfirmedFlags(offer),
    note: "Draft only. Edit every section, set the exact price, then approve the exact text — the system refuses to send anything else." };
}
function cleanSections(raw: any[]) {
  return raw.slice(0, 12).map((s: any, i: number) => ({ id: String(s.id ?? `section_${i + 1}`).slice(0, 60),
    heading: String(s.heading ?? "Section").slice(0, 160), body: String(s.body ?? "").slice(0, 6000) }));
}
export async function updateProposal(id: string, input: any) {
  const p = await row(proposals, id, "proposal");
  if (["accepted", "declined"].includes(p.status))
    throw new PilotError(`This proposal was ${p.status}. History is not rewritten — create a new one.`, 422, "PROPOSAL_FINAL");
  const patch: any = { updatedAt: new Date() };
  if (input.title !== undefined) patch.title = String(input.title).slice(0, 200);
  if (input.sections !== undefined) patch.sections = cleanSections(input.sections);
  if (input.priceText !== undefined) patch.priceText = input.priceText ? String(input.priceText).slice(0, 500) : null;
  if (input.expiresAt !== undefined) patch.expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
  const textChanged = ["title", "sections", "priceText"].some((k) => k in patch);
  if (textChanged && p.status !== "draft") { // edited words are unapproved words
    Object.assign(patch, { status: "draft", approvedAt: null, approvedBy: null, exactTextHash: null, tokenHash: null, sentAt: null });
  }
  const [saved] = await db.update(proposals).set(patch).where(eq(proposals.id, p.id)).returning();
  await db.insert(proposalEvents).values({ proposalId: p.id, type: "edited", data: { resetToDraft: textChanged && p.status !== "draft" } });
  return { proposal: operatorProposal(saved),
    note: textChanged && p.status !== "draft" ? "Text changed, so approval and the old link are void. Approve the new exact text before sending." : "Saved." };
}
export async function approveProposal(id: string, input: any = {}) {
  const p = await row(proposals, id, "proposal");
  if (!p.priceText || /PRICE NOT SET/.test(JSON.stringify(p.sections)))
    throw new PilotError("No exact price yet. Write the price the owner will stand behind, then approve — a proposal without a price is a surprise later.", 422, "PRICE_MISSING");
  if (input.confirmExactText !== true)
    throw new PilotError("Approval needs confirmExactText: true — the owner approving these exact words, not the idea of them.", 422, "EXACT_TEXT_REQUIRED");
  const [saved] = await db.update(proposals).set({ status: "approved", approvedAt: new Date(),
    approvedBy: "MailNex Owner", exactTextHash: proposalHash(p), updatedAt: new Date() })
    .where(eq(proposals.id, p.id)).returning();
  await db.insert(proposalEvents).values({ proposalId: p.id, type: "approved_exact_text", data: { by: "MailNex Owner" } });
  await logAction("closing.proposal_approved", { proposalId: p.id }, "owner");
  return { proposal: operatorProposal(saved), note: "Exact text approved and hashed. Any edit voids this." };
}
export async function sendProposal(id: string, input: any = {}) {
  const p = await row(proposals, id, "proposal");
  if (p.status !== "approved" || !p.approvedAt || p.exactTextHash !== proposalHash(p))
    throw new PilotError("This proposal cannot go out: price/proposal text needs the owner's recorded exact-text approval first, and the words must not have changed since.", 422, "PROPOSAL_NOT_APPROVED");
  const token = crypto.randomBytes(32).toString("base64url");
  const [saved] = await db.update(proposals).set({ status: "sent", sentAt: new Date(),
    tokenHash: sha256(token), updatedAt: new Date() }).where(eq(proposals.id, p.id)).returning();
  await db.insert(proposalEvents).values({ proposalId: p.id, type: "sent", data: { demo: demo() } });
  if (p.dealId) await db.update(deals).set({ stage: "proposal_sent" }).where(eq(deals.id, p.dealId));
  const [lead] = p.leadId ? await db.select().from(leads).where(eq(leads.id, p.leadId)) : [undefined];
  let delivery = "link_only";
  if (demo() && lead && /(\.test|example\.(com|org))$/.test(lead.email) && input.emailDemo !== false) {
    await queues()[QUEUES.sender].add("proposal-demo", { transactional: true, kind: "transactional",
      to: lead.email, leadId: lead.id, subject: p.title,
      text: `Hi ${lead.firstName ?? "there"},\n\nYour written proposal is here: /p/${token}\n\nMailNex Owner, example.com\n\n[Demo: this landed in local Mailpit.]`,
      idempotencyKey: `proposal-${p.id}-${Date.now()}` });
    delivery = "queued_demo_mailpit";
  }
  await logAction("closing.proposal_sent", { proposalId: p.id, delivery }, "owner"); // token never logged
  return { proposal: operatorProposal(saved), delivery,
    publicPath: `/p/${token}`,
    tokenNote: "Returned ONCE so the owner can send/copy it. Stored hashed only; the UI must offer copy/send, never print it into logs, screenshots or chat. Re-sending mints a fresh link and kills this one.",
    note: demo() ? "Demo: no real email. Mailpit only for .test prospects, link-only otherwise." : "Link minted. Live email delivery goes through the gated sender once a real mailbox exists." };
}
async function proposalByToken(token: string) {
  const [p] = await db.select().from(proposals).where(eq(proposals.tokenHash, sha256(String(token ?? ""))));
  if (!p || ["draft", "approved"].includes(p.status)) throw new PilotError("That proposal link is not valid.", 404, "NOT_FOUND");
  if (p.expiresAt && p.expiresAt < new Date() && !["accepted", "declined"].includes(p.status)) {
    if (p.status !== "expired") await db.update(proposals).set({ status: "expired" }).where(eq(proposals.id, p.id));
    throw new PilotError("That proposal has expired. Reply to the owner and he can send a fresh one.", 410, "PROPOSAL_EXPIRED");
  }
  return p;
}
export async function viewProposal(token: string) {
  const p = await proposalByToken(token);
  const first = !p.firstViewedAt;
  await db.insert(proposalEvents).values({ proposalId: p.id, type: first ? "first_view" : "view", data: {} });
  let current = p;
  if (first || p.status === "sent") {
    [current] = await db.update(proposals).set({ firstViewedAt: p.firstViewedAt ?? new Date(),
      status: ["accepted", "declined"].includes(p.status) ? p.status : "viewed" }).where(eq(proposals.id, p.id)).returning();
    if (first) await notify("proposal", `Proposal opened: ${p.title}`, "First view, first-party. No pixel, no third party.", "proposal", p.id).catch(() => {});
  }
  return { proposal: publicProposal(current) };
}
export async function decideProposal(token: string, decision: "accept" | "decline" | "question", note?: string) {
  const p = await proposalByToken(token);
  const clean = String(note ?? "").slice(0, 2000) || null;
  if (decision === "question") {
    await db.insert(proposalEvents).values({ proposalId: p.id, type: "question", data: { note: clean } });
    await db.insert(tasks).values({ leadId: p.leadId, title: `Proposal question: ${p.title}${clean ? " — " + clean.slice(0, 120) : ""}` });
    await notify("proposal", `Question on proposal: ${p.title}`, clean ?? undefined, "proposal", p.id).catch(() => {});
    return { proposal: publicProposal(p), note: "Sent to the owner. He answers personally." };
  }
  if (["accepted", "declined"].includes(p.status))
    return { proposal: publicProposal(p), alreadyDecided: true, note: `Already ${p.status}. Nothing changed twice.` };
  const status = decision === "accept" ? "accepted" : "declined";
  const [saved] = await db.update(proposals).set({ status, decidedAt: new Date(), decisionNote: clean })
    .where(eq(proposals.id, p.id)).returning();
  await db.insert(proposalEvents).values({ proposalId: p.id, type: status, data: { note: clean } });
  if (p.dealId) await db.update(deals).set({ stage: decision === "accept" ? "won_pending_onboarding" : "lost" }).where(eq(deals.id, p.dealId));
  await notify("proposal", `Proposal ${status}: ${p.title}`,
    decision === "accept" ? "Accepted on the proposal page. No payment was taken — agree invoicing directly, then open the onboarding checklist." : (clean ?? "Declined."),
    "proposal", p.id).catch(() => {});
  if (decision === "accept") await import("./wave7-more.ts").then((m) => m.emitWebhook("proposal_accepted", { proposal: p.title, proposalId: p.id })).catch(() => {});
  await db.insert(tasks).values({ leadId: p.leadId,
    title: decision === "accept" ? `Client yes: ${p.title} — invoicing + onboarding checklist` : `Proposal declined: ${p.title} — thank them, ask one honest question` });
  return { proposal: publicProposal(saved),
    note: decision === "accept" ? "Thank you — the owner has been told. No payment was taken here; he will confirm next steps personally." : "Understood, and thank you for saying so clearly." };
}
export async function listProposals() {
  const rows = await db.select().from(proposals).orderBy(desc(proposals.createdAt)).limit(100);
  const ev = rows.length ? await db.select().from(proposalEvents).where(inArray(proposalEvents.proposalId, rows.map((r) => r.id))) : [];
  return { proposals: rows.map((p) => ({ ...operatorProposal(p),
    views: ev.filter((e) => e.proposalId === p.id && /view/.test(e.type)).length,
    events: ev.filter((e) => e.proposalId === p.id).sort((a, b) => +a.createdAt - +b.createdAt) })),
    demo: demo(), note: "Tokens hashed, never returned here. Views are first-party page opens." };
}
export async function staleProposalNudges(days = 3) {
  const cutoff = new Date(Date.now() - days * 86400e3);
  const rows = (await db.select().from(proposals).where(inArray(proposals.status, ["sent", "viewed"])))
    .filter((p) => p.sentAt && p.sentAt < cutoff && (!p.nudgedAt || p.nudgedAt < cutoff));
  const made: any[] = [];
  for (const p of rows) {
    const [lead] = p.leadId ? await db.select().from(leads).where(eq(leads.id, p.leadId)) : [undefined];
    const [draft] = await db.insert(drafts).values({ leadId: p.leadId, kind: "proposal_nudge",
      subject: `Re: ${p.title}`,
      body: `Hi ${lead?.firstName ?? "there"},\n\nNo rush at all — just checking the proposal reached you and whether any part of it is unclear. Happy to adjust scope if something does not fit, or to close it out if the timing is wrong.\n\nMailNex Owner`,
      status: "pending_approval", confidence: 70,
      reviewReason: "Stale proposal nudge. Price-adjacent: the owner approves the exact text, never auto-sent." }).returning();
    await db.insert(tasks).values({ leadId: p.leadId, title: `Proposal quiet ${days}+ days: ${p.title} — nudge draft waiting` });
    await db.update(proposals).set({ nudgedAt: new Date() }).where(eq(proposals.id, p.id));
    made.push({ proposalId: p.id, draftId: draft.id, status: p.status, sentAt: p.sentAt });
  }
  return { nudges: made, total: made.length, note: "Drafts to review only. Price content is never auto-sent." };
}
export const ONBOARDING_TEMPLATE = [
  "Confirm scope, price and start date in writing", "Agree invoicing/payment directly (MailNex takes no payment)",
  "Store access: Shopify/WooCommerce staff or collaborator invite", "Analytics access: GA4, GTM, Meta Events Manager (view first)",
  "Confirm what must not be touched (themes, apps, live campaigns)", "Baseline measurement snapshot before any change",
  "Agree communication channel and update rhythm", "First fix list shared for approval",
  "Client suppression checked (never cold-email a client)", "30-day review date booked"]
  .map((label, i) => ({ id: `onb_${i + 1}`, label, done: false, note: null as string | null }));
export async function getOnboarding(dealId: string) {
  const d = await row(deals, dealId, "deal");
  let [c] = await db.select().from(onboardingChecklists).where(eq(onboardingChecklists.dealId, d.id));
  if (!c) [c] = await db.insert(onboardingChecklists).values({ dealId: d.id, items: ONBOARDING_TEMPLATE }).returning();
  return { checklist: c, deal: d, done: (c.items as any[]).filter((i) => i.done).length, total: (c.items as any[]).length };
}
export async function updateOnboarding(dealId: string, items: any[]) {
  const current = await getOnboarding(dealId);
  const clean = (Array.isArray(items) ? items : []).slice(0, 40).map((i: any, n: number) => ({
    id: String(i.id ?? `item_${n + 1}`).slice(0, 60), label: String(i.label ?? "").slice(0, 300),
    done: i.done === true, note: i.note ? String(i.note).slice(0, 500) : null })).filter((i: any) => i.label);
  const [c] = await db.update(onboardingChecklists).set({ items: clean, updatedAt: new Date() })
    .where(eq(onboardingChecklists.id, current.checklist.id)).returning();
  return { checklist: c, done: clean.filter((i: any) => i.done).length, total: clean.length };
}

// ============================ 3. REPLY INTELLIGENCE ========================
export const OBJECTION_DEFAULTS = [
  ["price", "Price / how much?", "Always the owner exact text. Confirm scope first; never quote from memory; written proposal carries the number.",
   "Fair question. The honest answer depends on scope — from what I observed, the first pass would be [scope]. Let me put the exact price and what it includes in writing today so you can judge it properly. Anything that would make it an easy no, tell me now and I will not waste your time."],
  ["timing", "Bad timing / not now", "Agree a real date, stop the sequence, leave findings. No guilt, no fake deadline.",
   "Completely fine. When would this actually be useful — after the launch, next quarter? I will check in then and not before. The findings are yours either way."],
  ["have_agency", "We have an agency / developer", "Narrow pass, evidence first, never bad-mouth them. Offer findings for their team.",
   "Good, keep them. This is a narrow tracking/CRO check, not a rebuild — if it is useful, your team can implement it and I will happily hand over the evidence. Want me to send the short breakdown so you can forward it?"],
  ["send_info", "Send me information", "Send findings page + one clear next step. No deck, no 40-page PDF.",
   "Here is the short breakdown of what I observed: [findings link]. The first thing I would confirm is [top finding]. If it looks right, a 20-minute call is the fastest way to agree scope: [booking link]."],
  ["not_interested", "Not interested", "Thank them, stop, suppress if they ask. One gracious line maximum — often silence is better.",
   "Understood, thanks for saying so clearly. I will close this out and you will not hear from me again."],
  ["wrong_person", "Wrong person", "Thank them, ask who owns it, never auto-enrol the referral.",
   "Sorry about that, and thanks for replying. Who looks after the store/tracking on your side? Happy to write to them directly so this stops landing with you."],
  ["proof", "Proof / case studies?", "Only proof the owner saved. If none, say so and offer measured before/after on their store.",
   "Honest answer: I will only show you proof I can stand behind, and I would rather measure before/after on your own store than borrow someone else's numbers. Here is exactly what I would check and how we would know it worked: [findings]."],
  ["complaint", "Complaint / where did you get my details?", "OWNER ONLY, immediately. Suppress, apologise plainly, answer the source question truthfully. Never a template sent unedited.",
   "You are right to ask, and I am sorry. [Exact source, in the owner's words.] I have removed you and your domain from my system permanently. If you want anything else deleted, tell me and I will confirm when it is done."],
] as const;
export async function ensureObjectionLibrary() {
  for (const [key, label, guidance, draftTemplate] of OBJECTION_DEFAULTS)
    await db.insert(objectionLibrary).values({ key, label, guidance, draftTemplate }).onConflictDoNothing();
  return db.select().from(objectionLibrary).orderBy(asc(objectionLibrary.key));
}
const CLASS_TO_OBJECTION: Record<string, string> = { objection: "price", not_now: "timing",
  asks_for_findings: "send_info", interested: "send_info", wrong_person: "wrong_person",
  complaint: "complaint", unsubscribe: "not_interested" };
export async function suggestedReply(input: { threadId?: string; category?: string; key?: string; saveDraft?: boolean }) {
  const library = await ensureObjectionLibrary();
  let thread: any = null, lead: any = null, last: any = null;
  if (input.threadId) {
    thread = await row(threads, input.threadId, "thread");
    [lead] = thread.leadId ? await db.select().from(leads).where(eq(leads.id, thread.leadId)) : [undefined];
    [last] = await db.select().from(messages).where(and(eq(messages.threadId, thread.id), eq(messages.direction, "inbound")))
      .orderBy(desc(messages.createdAt)).limit(1);
  }
  const body = String(last?.bodyText ?? "");
  const key = input.key ?? (/agency|developer|in-?house|our team/i.test(body) ? "have_agency"
    : /proof|case stud|references|results/i.test(body) ? "proof"
    : /not interested|no thanks/i.test(body) ? "not_interested"
    : CLASS_TO_OBJECTION[input.category ?? thread?.classification ?? ""] ?? "send_info");
  const entry = library.find((l) => l.key === key) ?? library[0];
  const draftBody = `Hi ${lead?.firstName ?? "there"},\n\n${entry.draftTemplate}\n\nMailNex Owner, example.com`;
  let draft: any = null;
  if (input.saveDraft && lead)
    [draft] = await db.insert(drafts).values({ leadId: lead.id, kind: "reply",
      subject: last?.subject ? (/^re:/i.test(last.subject) ? last.subject : `Re: ${last.subject}`) : "Re: your reply",
      body: draftBody, status: "pending_approval", confidence: 65,
      reviewReason: `Objection library: ${entry.label}. Brackets must be replaced; the owner approves exact text.` }).returning();
  return { key: entry.key, label: entry.label, guidance: entry.guidance, approvalTier: entry.approvalTier,
    draft: draftBody, savedDraft: draft, threadId: thread?.id ?? null,
    note: "A starting draft with brackets where only the owner knows the answer. Price/proposal/complaint always exact-text approval; nothing here sends itself." };
}
export async function extractThreadReferral(threadId: string) {
  const t = await row(threads, threadId, "thread");
  const [last] = await db.select().from(messages).where(and(eq(messages.threadId, t.id), eq(messages.direction, "inbound")))
    .orderBy(desc(messages.createdAt)).limit(1);
  if (!last) throw new PilotError("No inbound message in that thread.", 422, "NO_INBOUND");
  const found = extractReferral(last.bodyText);
  if (!found) return { suggestion: null, note: "No name or email could be read from that reply. Nothing was invented." };
  const existing = await db.select().from(leadSuggestions).where(and(eq(leadSuggestions.threadId, t.id), eq(leadSuggestions.status, "pending")));
  if (existing.length) return { suggestion: existing[0], duplicate: true, note: "Already pending your confirmation." };
  const [s] = await db.insert(leadSuggestions).values({ sourceLeadId: t.leadId, threadId: t.id, messageId: last.id,
    email: found.email, name: found.name, role: found.role,
    reason: `Wrong-person reply named them (${found.rule}, confidence ${found.confidence}). Suggestion only.` }).returning();
  return { suggestion: s, extracted: found,
    note: "Pending the owner confirmation. Confirming creates a prospect only — suppression and verification gates still apply and nobody is auto-enrolled." };
}
export async function decideLeadSuggestion(id: string, decision: "confirm" | "reject", input: any = {}) {
  const s = await row(leadSuggestions, id, "suggestion");
  if (s.status !== "pending") return { suggestion: s, alreadyDecided: true };
  if (decision === "reject") {
    const [saved] = await db.update(leadSuggestions).set({ status: "rejected" }).where(eq(leadSuggestions.id, s.id)).returning();
    return { suggestion: saved, note: "Rejected. Nobody was added." };
  }
  const email = normalizeEmail(String(input.email ?? s.email ?? ""));
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
    throw new PilotError("This suggestion has no usable email. Add the address they gave you, or reject it — MailNex will not guess an address from a name.", 422, "EMAIL_REQUIRED");
  const sup = await suppressionCheck(email);
  if (sup.suppressed) throw new PilotError(`That address is suppressed (${(sup as any).reason}). A referral does not override a no.`, 422, "SUPPRESSED");
  const [source] = s.sourceLeadId ? await db.select().from(leads).where(eq(leads.id, s.sourceLeadId)) : [undefined];
  const [lead] = await db.insert(leads).values({ email, companyId: source?.companyId,
    firstName: (input.name ?? s.name)?.split(/\s+/)[0] ?? null,
    lastName: (input.name ?? s.name)?.split(/\s+/).slice(1).join(" ") || null,
    title: input.role ?? s.role, country: source?.country, source: "referral_wrong_person",
    legalBasis: "Named by a colleague in a reply; the owner confirmed. Verify before any outreach.",
    status: "new" }).onConflictDoNothing().returning();
  const existing = lead ?? (await db.select().from(leads).where(eq(leads.email, email)))[0];
  const [saved] = await db.update(leadSuggestions).set({ status: "confirmed", email, createdLeadId: existing?.id })
    .where(eq(leadSuggestions.id, s.id)).returning();
  await logAction("replies.referral_confirmed", { suggestionId: s.id, leadId: existing?.id }, "owner");
  return { suggestion: saved, lead: existing, enrolled: false,
    note: "Prospect created, NOT enrolled. Verification, scoring, audit and every send gate still apply." };
}
/** OOO: pause active enrollments until return+2d (or +7d unknown). */
export async function applyOooPause(leadId: string, text: string, now = new Date()) {
  const parsed = parseOooReturn(text, now);
  const paused = await db.update(enrollments).set({ status: "paused", pausedUntil: new Date(parsed.resumeAt),
    pauseReason: `Out of office (${parsed.rule}${parsed.date ? ", back " + parsed.date : ", return unknown"})` })
    .where(and(eq(enrollments.leadId, leadId), eq(enrollments.status, "active"))).returning();
  if (paused.length) await logAction("replies.ooo_paused", { leadId, ...parsed, enrollments: paused.length });
  return { ...parsed, pausedEnrollments: paused.length };
}
export async function resumeDueEnrollments(now = new Date()) {
  const due = await db.select().from(enrollments)
    .where(and(eq(enrollments.status, "paused"), lte(enrollments.pausedUntil, now)));
  let resumed = 0, kept = 0;
  for (const e of due) {
    const [lead] = await db.select().from(leads).where(eq(leads.id, e.leadId));
    // A no that arrived while paused still wins.
    if (!lead || (await suppressionCheck(lead.email)).suppressed || ["unsubscribed", "bounced", "replied", "client"].includes(lead.status)) { kept++; continue; }
    await db.update(enrollments).set({ status: "active", pausedUntil: null, pauseReason: null,
      nextSendAt: e.nextSendAt && e.nextSendAt > now ? e.nextSendAt : now }).where(eq(enrollments.id, e.id));
    resumed++;
  }
  if (resumed) await logAction("replies.ooo_resumed", { resumed, kept });
  return { due: due.length, resumed, keptPaused: kept,
    note: "Resuming only makes an enrollment eligible again — scheduler windows, caps, canSend and finalCheck still decide every send." };
}
export async function inboxIntelligence(limit = 50) {
  const threadRows = await db.select().from(threads).orderBy(desc(threads.createdAt)).limit(Math.min(200, limit));
  const msgs = threadRows.length ? await db.select().from(messages)
    .where(inArray(messages.threadId, threadRows.map((t) => t.id))).orderBy(asc(messages.createdAt)) : [];
  const leadRows = await db.select().from(leads);
  const leadBy = new Map(leadRows.map((l) => [l.id, l]));
  const rows = threadRows.map((t) => {
    const mine = msgs.filter((m) => m.threadId === t.id);
    const last = mine[mine.length - 1];
    const lastInbound = [...mine].reverse().find((m) => m.direction === "inbound");
    const signals = threadSignals({ classification: t.classification, body: lastInbound?.bodyText,
      lastInboundAt: lastInbound?.createdAt, answered: last?.direction === "outbound" });
    return { threadId: t.id, subject: t.subject, classification: t.classification,
      lead: t.leadId ? { id: t.leadId, email: leadBy.get(t.leadId)?.email } : null,
      lastAt: last?.createdAt ?? null, waiting: last?.direction === "inbound", ...signals };
  }).sort((a, b) => b.urgency - a.urgency);
  const positives = rows.filter((r) => r.sla);
  return { threads: rows, demo: demo(),
    sla: { positiveWaiting: positives.length,
      inside5Min: positives.filter((r) => r.sla!.state === "inside_5_min").length,
      waitingTooLong: positives.filter((r) => r.sla!.state === "waiting_too_long").length,
      playbook: "Positive reply: instant in-app notification + a draft ready to review (worker), target answer under 5 minutes while awake. Draft to review, never auto-send in demo; price/complaint always the owner." },
    note: "Urgency/sentiment are transparent rules, not a model reading minds." };
}

// ============================ 4. DELIVERABILITY LAB ========================
export async function runSeedTest(input: any = {}, actor = "owner") {
  const seeds = (await db.select().from(seedAddresses)).filter((s) => s.active);
  if (!seeds.length) throw new PilotError("Add seed addresses you own first (a Gmail, an Outlook, a Yahoo you control). MailNex never seed-tests strangers.", 422, "NO_SEEDS");
  const subject = String(input.subject ?? `MailNex seed test ${new Date().toISOString().slice(0, 16)}`).slice(0, 160);
  const [test] = await db.insert(seedTests).values({ mailboxId: input.mailboxId ? mustId(input.mailboxId, "mailbox") : null,
    subject, mode: demo() ? "demo_mailpit" : "live_own_seeds", status: "created",
    note: demo() ? "Demo: .test seeds go to local Mailpit; real seed addresses are NOT contacted and are marked not_sent_demo." : "Own seeds only." }).returning();
  const results: any[] = [];
  for (const s of seeds) {
    const isDemoAddress = /(\.test|example\.(com|org))$/.test(s.email);
    let placement = "unknown", detail = "Check the inbox yourself, then record placement here.";
    if (demo() && isDemoAddress) {
      await queues()[QUEUES.sender].add("seed-test", { kind: "test", transactional: true, to: s.email, subject,
        text: "MailNex seed test. Demo mode: local Mailpit only, no real email left this machine.",
        idempotencyKey: `seed-${test.id}-${s.id}` });
      detail = "Queued to local Mailpit (demo). Placement here proves the pipeline, not inboxing.";
    } else if (demo()) { placement = "not_sent_demo"; detail = "Real address, demo mode: nothing was sent. This row is not a result."; }
    const [r] = await db.insert(seedTestResults).values({ seedTestId: test.id, seedAddressId: s.id,
      email: s.email, provider: s.provider, placement, detail }).returning();
    results.push(r);
  }
  await logAction("deliverability.seed_test", { testId: test.id, seeds: seeds.length, demo: demo() }, actor);
  return { test, results, demo: demo(),
    note: "Placement is entered by the owner looking at inboxes he owns — no third-party seed network, no fake green." };
}
export async function seedSummary() {
  const [seeds, tests, results] = await Promise.all([
    db.select().from(seedAddresses).orderBy(asc(seedAddresses.provider)),
    db.select().from(seedTests).orderBy(desc(seedTests.createdAt)).limit(30),
    db.select().from(seedTestResults).orderBy(desc(seedTestResults.createdAt)).limit(300)]);
  const recorded = results.filter((r) => ["inbox", "spam", "promotions", "missing"].includes(r.placement));
  const byProvider = [...new Set(recorded.map((r) => r.provider))].map((provider) => {
    const mine = recorded.filter((r) => r.provider === provider);
    return { provider, recorded: mine.length,
      inbox: mine.filter((r) => r.placement === "inbox").length,
      spam: mine.filter((r) => r.placement === "spam").length,
      promotions: mine.filter((r) => r.placement === "promotions").length,
      missing: mine.filter((r) => r.placement === "missing").length,
      note: mine.length < 5 ? "Too few manual checks to call this a rate." : "Manual checks of the owner's own seeds." };
  });
  return { seeds, tests: tests.map((t) => ({ ...t, results: results.filter((r) => r.seedTestId === t.id) })),
    byProvider, demo: demo(),
    note: demo() ? "Demo seed rows prove plumbing only. Inbox placement starts when a real mailbox sends to seeds the owner owns." : "Manual placement, own seeds." };
}
export async function dnsMonitorRun(input: { domain?: string } = {}) {
  const own = await db.select().from(domains);
  const list = input.domain ? [String(input.domain).toLowerCase()]
    : [...new Set([...own.map((d) => d.domain), "example.com"])];
  const out: any[] = [];
  for (const domain of list) {
    if (/\.test$|example\.(com|org)$/.test(domain)) {
      const report = { domain, checked: false, note: "Demo/.test domain — no DNS exists, so no green ticks are invented." };
      const [s] = await db.insert(dnsSnapshots).values({ domain, report, fingerprint: sha256(JSON.stringify(report)), checked: false }).returning();
      out.push({ domain, checked: false, changed: false, snapshot: s, report }); continue;
    }
    const report = await checkDns(domain);
    const fingerprint = sha256(JSON.stringify({ spf: report.spf, dkim: report.dkim, dmarc: report.dmarc, mx: report.mx }));
    const [prev] = await db.select().from(dnsSnapshots).where(and(eq(dnsSnapshots.domain, domain), eq(dnsSnapshots.checked, true)))
      .orderBy(desc(dnsSnapshots.createdAt)).limit(1);
    const changed = !!prev && prev.fingerprint !== fingerprint;
    const [s] = await db.insert(dnsSnapshots).values({ domain, report: report as any, fingerprint, changed, checked: true }).returning();
    if (changed) await notify("dns", `DNS changed: ${domain}`,
      "SPF/DKIM/DMARC/MX snapshot differs from the last check. If you did not change DNS, look now — sending gates read these flags.").catch(() => {});
    out.push({ domain, checked: true, changed, firstSnapshot: !prev, snapshot: s, report });
  }
  return { domains: out, note: "Own domains only. A change alerts; it never silently rewrites gate flags mid-campaign." };
}
export async function importDmarc(buf: Buffer, filename = "") {
  const parsed = parseDmarcXml(unpackDmarc(buf, filename));
  const [saved] = await db.insert(dmarcReports).values({ orgName: parsed.orgName, reportId: parsed.reportId,
    domain: parsed.domain, periodStart: parsed.periodStart ? new Date(parsed.periodStart) : null,
    periodEnd: parsed.periodEnd ? new Date(parsed.periodEnd) : null,
    records: parsed.records, summary: { ...parsed.summary, policy: parsed.policy }, filename: filename.slice(0, 200) }).returning();
  await logAction("deliverability.dmarc_imported", { domain: parsed.domain, messages: parsed.summary.messages }, "owner");
  return { report: saved, parsed };
}
const DNSBLS = ["dbl.spamhaus.org", "multi.surbl.org", "black.uribl.com", "rhsbl.sorbs.net"];
export async function blocklistCheck(domainRaw: string, opts: { force?: boolean } = {}) {
  const domain = String(domainRaw ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  const own = await db.select().from(domains);
  if (![...own.map((d) => d.domain), "example.com"].includes(domain))
    throw new PilotError("Blocklist checks are for the owner's own domains only (add it under Infrastructure first). MailNex does not probe other people's domains.", 422, "OWN_DOMAINS_ONLY");
  if (/\.test$|example\./.test(domain))
    return { domain, status: "not_checked_demo", results: [],
      note: "Demo/.test domain: no blocklist has heard of it, and a green tick would be theatre." };
  const [cached] = await db.select().from(blocklistChecks).where(eq(blocklistChecks.domain, domain))
    .orderBy(desc(blocklistChecks.createdAt)).limit(1);
  if (cached && !opts.force && Date.now() - +cached.createdAt < 6 * 3600e3)
    return { domain, status: cached.status, results: cached.results, cached: true, checkedAt: cached.createdAt,
      note: "Cached 6 hours — blocklists rate-limit and hammering them is how you get blocked from asking." };
  const resolver = new Resolver({ timeout: 4000, tries: 1 });
  const results = await Promise.all(DNSBLS.map(async (list) => {
    try {
      const answers = await resolver.resolve4(`${domain}.${list}`);
      return { list, listed: answers.length > 0, answers, state: answers.length ? "listed" : "not_listed" };
    } catch (e: any) {
      return { list, listed: e?.code === "ENOTFOUND" || e?.code === "ENODATA" ? false : null,
        state: e?.code === "ENOTFOUND" || e?.code === "ENODATA" ? "not_listed" : "check_failed",
        detail: e?.code ?? String(e?.message ?? e).slice(0, 120) };
    }
  }));
  const status = results.some((r) => r.state === "listed") ? "listed"
    : results.every((r) => r.state === "check_failed") ? "network_blocked_or_untested" : "not_listed_where_checked";
  const [saved] = await db.insert(blocklistChecks).values({ domain, results, status }).returning();
  if (status === "listed") await notify("dns", `Blocklist listing: ${domain}`, "Pause sending from this domain and read the list's delisting page before anything else.").catch(() => {});
  return { domain, status, results, cached: false, checkedAt: saved.createdAt,
    note: "Domain DNSBLs only, own domain, cached. A failed lookup is 'unknown', never 'clean'. Spamhaus may refuse public-resolver queries — that shows as check_failed, honestly." };
}
export async function mailboxRampReview(mailboxId: string, opts: { apply?: boolean } = {}) {
  const box = await row(mailboxes, mailboxId, "mailbox");
  const since = new Date(Date.now() - 7 * 86400e3);
  const sent = (await db.select().from(messages).where(and(eq(messages.mailboxId, box.id), gte(messages.createdAt, since))))
    .filter((m) => m.direction === "outbound" && ["cold", "followup"].includes(m.kind));
  const cls = await db.select().from(classifications).where(gte(classifications.createdAt, since));
  const leadIds = new Set(sent.map((m) => m.leadId));
  const threadRows = await db.select().from(threads);
  const threadLead = new Map(threadRows.map((t) => [t.id, t.leadId]));
  const mine = cls.filter((c) => c.threadId && leadIds.has(threadLead.get(c.threadId) ?? null));
  const [profile] = await db.select().from(ownerProfile);
  const rules = validateRules((profile?.rulesOverrides as any) ?? {}).effective;
  const decision = rampAdjust({ currentCap: box.dailyCap,
    targetCap: Number((box.ramp as any)?.targetCap ?? rules.daily_cap_per_mailbox),
    ceiling: rules.daily_cap_per_mailbox, sent7d: sent.length,
    hardBounces7d: mine.filter((c) => c.category === "hard_bounce").length,
    complaints7d: mine.filter((c) => c.category === "complaint").length,
    daysAtCap: Number((box.ramp as any)?.daysAtCap ?? 7) });
  let applied = false;
  if (opts.apply && decision.nextCap !== box.dailyCap) {
    await db.update(mailboxes).set({ dailyCap: decision.nextCap,
      ramp: { ...(box.ramp as any), lastAdjust: { at: new Date().toISOString(), ...decision } } }).where(eq(mailboxes.id, box.id));
    applied = true;
    await logAction("deliverability.ramp_adjusted", { mailboxId: box.id, ...decision }, "system");
  }
  return { mailbox: { id: box.id, email: box.email, dailyCap: applied ? decision.nextCap : box.dailyCap, status: box.status },
    sent7d: sent.length, ...decision, applied, demo: demo(),
    note: demo() ? "Demo volume is thin, so this will usually hold — correctly." : "Floors intact: the ceiling comes from the rules, never from optimism." };
}

// ============================ 5/8. BRIEFS + REPORTS ========================
const dhakaDay = (d = new Date()) => cachedDateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(d);
export async function periodReport(kind: "weekly" | "monthly" = "weekly") {
  const days = kind === "weekly" ? 7 : 30;
  const since = new Date(Date.now() - days * 86400e3);
  const [msgRows, cls, bookingRows, dealRows, ai, leadRows, draftRows, supRows, verRows] = await Promise.all([
    db.select().from(messages).where(gte(messages.createdAt, since)),
    db.select().from(classifications).where(gte(classifications.createdAt, since)),
    db.select().from(bookings), db.select().from(deals),
    db.select().from(aiRuns).where(gte(aiRuns.createdAt, since)),
    db.select().from(leads), db.select().from(drafts), db.select().from(suppressions),
    db.select().from(verifications).where(gte(verifications.checkedAt, since))]);
  const cold = msgRows.filter((m) => m.direction === "outbound" && ["cold", "followup"].includes(m.kind));
  const inbound = msgRows.filter((m) => m.direction === "inbound");
  const cat = (c: string) => cls.filter((x) => x.category === c).length;
  const positives = cls.filter((x) => POSITIVE.includes(x.category)).length;
  const booked = bookingRows.filter((b) => b.createdAt >= since).length;
  const won = dealRows.filter((d) => ["won", "won_pending_onboarding"].includes(d.stage));
  const aiSpend = Math.round(ai.reduce((s, r) => s + Number(r.costUsd ?? 0), 0) * 1e6) / 1e6;
  const rate = (n: number, d: number, what: string) => d === 0
    ? { value: null, numerator: n, denominator: d, note: `Not measured: no ${what} in the window.` }
    : n > d ? { value: null, numerator: n, denominator: d, note: `${n} against ${d} ${what} — demo/simulated rows, not a rate.` }
    : { value: Math.round((n / d) * 1000) / 1000, numerator: n, denominator: d };
  return { kind, days, since: since.toISOString(), timezone: "Asia/Dhaka", demo: demo(), demoNote: demoLabel(),
    counts: { coldSent: cold.length, otherOutbound: msgRows.filter((m) => m.direction === "outbound").length - cold.length,
      replies: inbound.length, positives, complaints: cat("complaint"), hardBounces: cat("hard_bounce"),
      unsubscribes: cat("unsubscribe"), ooo: cat("out_of_office"), booked,
      draftsWaiting: draftRows.filter((d) => d.status === "pending_approval").length,
      prospectsTotal: leadRows.length, suppressionsTotal: supRows.length,
      openDeals: dealRows.filter((d) => !["won", "lost"].includes(d.stage)).length, wonDealsTotal: won.length },
    rates: { reply: rate(inbound.length, cold.length, "cold sends"), positive: rate(positives, cold.length, "cold sends"),
      bookedPerPositive: rate(booked, positives, "positives"),
      bounce: demo() ? { value: null, numerator: cat("hard_bounce"), denominator: cold.length, note: "Demo: Mailpit never bounces. Real bounce rate starts in pilot." } : rate(cat("hard_bounce"), cold.length, "cold sends") },
    learning: (await learningInsights({ days: Math.max(days, 30) })).overall,
    cost: { aiSpendUsd: aiSpend, aiRuns: ai.length, verificationChecks: verRows.length,
      verificationSpendUsd: null,
      costPerCallUsd: booked >= 3 ? Math.round((aiSpend / booked) * 100) / 100 : null,
      costPerClientUsd: won.length >= 2 ? Math.round((aiSpend / won.length) * 100) / 100 : null,
      partial: true,
      note: "PARTIAL cost: AI estimate from the editable price table only. Verification has no key/price here, mailboxes/domains/tools and the owner's time are not in the database, so they are not invented. Ratios refuse tiny samples (3+ calls, 2+ clients)." },
    notMeasured: ["Real inbox placement (manual seed checks only)", "Verification spend (no provider key)",
      ...(demo() ? ["Real bounce/complaint rates (Mailpit)", "Real reply rate (simulated inbound)"] : [])] };
}
export async function forecast(days = 30) {
  const [boxRows, dealRows, profileRows] = await Promise.all([db.select().from(mailboxes), db.select().from(deals), db.select().from(ownerProfile)]);
  const learning = await learningInsights({ days: 90 });
  const healthy = boxRows.filter((b) => ["healthy", "warming"].includes(b.status));
  const sendable = Math.min(profileRows[0]?.dailySendCap ?? 50, healthy.reduce((s, b) => s + b.dailyCap, 0));
  const enough = learning.overall.reply.state !== "not_enough_data" && !demo();
  const basis = enough ? "MailNex posterior intervals from real sends (90d)."
    : "STATED PLANNING BANDS, not MailNex history: demo/thin data cannot be a base rate. Reply 2-8%, positives 15-40% of replies, booked 25-60% of positives — replace these with pilot posteriors as soon as they exist.";
  const r = enough ? { low: learning.overall.reply.credible90.low, high: learning.overall.reply.credible90.high }
    : { low: 0.02, high: 0.08 };
  return { ...forecastRange({ sendablePerDay: sendable, days: Math.min(180, Math.max(1, days)),
      replyRate: r, positiveShare: { low: 0.15, high: 0.40 }, bookedShare: { low: 0.25, high: 0.60 },
      openDeals: dealRows.filter((d) => !["won", "lost"].includes(d.stage)).length, basis }),
    mailboxes: healthy.map((b) => ({ email: b.email, dailyCap: b.dailyCap, status: b.status })),
    capacityNote: "Sendable/day = healthy mailbox caps, capped by the global cap. Follow-ups eat this first in the real planner, so new prospects/day is lower — the campaign preview is the exact number.",
    demo: demo() };
}
export async function generateBrief(kind: "morning" | "daily_health" = "morning", opts: { force?: boolean } = {}) {
  const dateKey = dhakaDay();
  const [existing] = await db.select().from(agentBriefs)
    .where(and(eq(agentBriefs.kind, kind), eq(agentBriefs.dateKey, dateKey)));
  if (existing && !opts.force) return { brief: existing, fresh: false };
  const [report, intel, proposalRows, taskRows, boxRows, bookingRows, settings] = await Promise.all([
    periodReport("weekly"), inboxIntelligence(30), db.select().from(proposals),
    db.select().from(tasks).where(eq(tasks.status, "open")), db.select().from(mailboxes),
    db.select().from(bookings).where(gte(bookings.startsAt, new Date())), getSettings()]);
  const needsYou = [
    ...(intel.sla.positiveWaiting ? [`${intel.sla.positiveWaiting} positive repl(ies) waiting (${intel.sla.waitingTooLong} too long) — drafts are ready to review.`] : []),
    ...(report.counts.draftsWaiting ? [`${report.counts.draftsWaiting} draft(s) in review.`] : []),
    ...proposalRows.filter((p) => p.status === "draft").slice(0, 3).map((p) => `Proposal draft needs your price/exact-text approval: ${p.title}`),
    ...proposalRows.filter((p) => ["sent", "viewed"].includes(p.status)).slice(0, 3).map((p) => `Proposal ${p.status}: ${p.title}`),
    ...(report.counts.complaints ? [`${report.counts.complaints} complaint(s) this week — read before sending anything.`] : []),
    ...boxRows.filter((b) => ["resting", "burned", "disconnected"].includes(b.status)).map((b) => `Mailbox ${b.email} is ${b.status}.`)];
  // Wave 8: the brief carries box health too (read-only, worst first, info
  // kept out). Dynamic import avoids a load cycle with wave8-db.
  const opsWarnings = await import("./wave8-db.ts").then((m) => m.opsWarningsForBrief()).catch(() => [] as string[]);
  const lang = settings.wave6.agentLanguage;
  const head = kind === "morning"
    ? (lang === "bn" ? `সুপ্রভাত, the owner। আজ ${dateKey} (Asia/Dhaka)।` : `Morning, the owner — ${dateKey} (Asia/Dhaka).`)
    : `Daily health check — ${dateKey} (Asia/Dhaka).`;
  const body = [head, "",
    demo() ? "Demo mode: Mailpit only, simulated replies, no real email. Counts below are real rows, not performance." : "Real rows at generation time.",
    "", "## Needs you", ...(needsYou.length ? needsYou.map((n) => `- ${n}`) : ["- Nothing urgent. That is allowed."]),
    ...(opsWarnings.length ? ["", "## Box health (ops)", ...opsWarnings.map((n) => `- ${n}`)] : []),
    "", "## Last 7 days",
    `- Cold sends ${report.counts.coldSent} · replies ${report.counts.replies} · positives ${report.counts.positives} · booked ${report.counts.booked}`,
    `- Learning: ${report.learning.positive.plain}`,
    `- Open tasks ${taskRows.length} · upcoming calls ${bookingRows.filter((b) => b.status === "confirmed").length} · open deals ${report.counts.openDeals}`,
    `- AI spend estimate $${report.cost.aiSpendUsd} (partial — see report notes)`,
    "", "## One honest next move",
    intel.sla.positiveWaiting ? "Answer the waiting positive first. Speed beats every other optimisation."
      : demo() ? "The software is not the bottleneck — a real mailbox, your list and one reviewed pilot are. Everything else is rehearsal."
      : "Keep volume boring and replies fast; change one variable at a time."].join("\n");
  const data = { needsYou, opsWarnings, counts: report.counts, sla: intel.sla, demo: demo(), language: lang };
  const [saved] = await db.insert(agentBriefs).values({ kind, dateKey,
    title: kind === "morning" ? `Morning brief ${dateKey}` : `Daily health ${dateKey}`, body, data })
    .onConflictDoUpdate({ target: [agentBriefs.kind, agentBriefs.dateKey], set: { body, data, createdAt: new Date() } }).returning();
  let emailed: any = { sent: false, note: "In-app only." };
  if (kind === "morning" && settings.wave6.morningBrief.emailDemo && demo()) {
    await queues()[QUEUES.sender].add("morning-brief-demo", { transactional: true, kind: "transactional",
      to: "owner@outreach-demo.test", subject: saved.title, text: body,
      idempotencyKey: `brief-${kind}-${dateKey}` });
    emailed = { sent: false, queuedDemo: true, note: "Queued to local Mailpit only (demo). No real email." };
  }
  return { brief: saved, fresh: true, emailed };
}
export async function wave6Tick() {
  const resumed = await resumeDueEnrollments().catch((e: any) => ({ error: e.message }));
  const brief = await generateBrief("daily_health").then((b) => ({ fresh: b.fresh })).catch((e: any) => ({ error: e.message }));
  const nudges = await staleProposalNudges().then((n) => ({ total: n.total })).catch((e: any) => ({ error: e.message }));
  return { resumed, brief, nudges };
}

// ============================ 6. BOOKING PRO ===============================
export async function bookingIcs(bookingId: string) {
  const b = await row(bookings, bookingId, "booking");
  const [type] = await db.select().from(meetingTypes).where(eq(meetingTypes.id, b.meetingTypeId));
  const local = (tz: string) => cachedDateTimeFormat("en-GB", { timeZone: tz, dateStyle: "full", timeStyle: "short" }).format(b.startsAt);
  const ics = buildIcs({ uid: `${b.id}@example.com`, title: `${type?.name ?? "Call"} — MailNex Owner and ${b.name}`,
    startsAt: b.startsAt, endsAt: b.endsAt, location: type?.location ?? "Video call",
    description: "A short, honest call about what the owner observed and what he would fix first. No deck, no pressure.",
    timezoneNote: `Times: ${local(b.timezone)} (${b.timezone}) · ${local("Asia/Dhaka")} (Asia/Dhaka, the owner). The calendar instant itself is UTC.`,
    organizerName: "MailNex Owner", attendeeName: b.name, attendeeEmail: b.email,
    status: b.status === "cancelled" ? "cancelled" : "confirmed" });
  return { filename: `mailnex-call-${b.id.slice(0, 8)}.ics`, contentType: "text/calendar", ics,
    attachment: { filename: `mailnex-call-${b.id.slice(0, 8)}.ics`, contentType: "text/calendar",
      base64: Buffer.from(ics).toString("base64") },
    note: "UTC instants with both human timezones in the description. No manage token inside the file." };
}
export async function markNoShow(bookingId: string) {
  const b = await row(bookings, bookingId, "booking");
  const [saved] = await db.update(bookings).set({ noShow: true, status: "no_show" }).where(eq(bookings.id, b.id)).returning();
  await db.insert(bookingEvents).values({ bookingId: b.id, type: "no_show", data: {} });
  const [draft] = await db.insert(drafts).values({ leadId: b.leadId, kind: "no_show_recovery",
    subject: "Sorry we missed each other",
    body: `Hi ${b.name.split(/\s+/)[0]},\n\nNo problem at all — days happen. If it is still useful, pick another time here: /book\n\nIf not, just say so and I will close it out.\n\nMailNex Owner`,
    status: "pending_approval", confidence: 75, reviewReason: "No-show recovery. the owner reviews before anything sends." }).returning();
  const [task] = await db.insert(tasks).values({ leadId: b.leadId, title: `No-show: ${b.name} — recovery draft waiting, rebook link /book` }).returning();
  await notify("booking", `No-show: ${b.name}`, "Recovery draft ready to review. Nothing was sent automatically.", "booking", b.id).catch(() => {});
  const { manageToken, ...safe } = saved as any;
  return { booking: safe, draft, task, rebookPath: "/book", note: "Draft to review, never an automatic guilt email." };
}
export async function googleCalendarStatus() {
  const s = await getSettings();
  return { connected: false, configured: false, calendarId: s.wave6.googleCalendar.calendarId,
    interface: { auth: "OAuth 2.0 authorization-code, calendar.events scope, refresh token encrypted in credentials (kind google_calendar)",
      operations: ["busy check before offering slots", "create/update/cancel event with .ics UID", "watch/poll for external changes"],
      endpointsPlanned: ["GET /api/booking-pro/google/connect", "GET /api/booking-pro/google/callback", "POST /api/booking-pro/google/sync"] },
    untestedLive: true,
    note: "OAuth-ready interface and config status ONLY. No Google client, no credentials, no sync, no fake 'connected'. Booking works without it: .ics + MailNex availability are the truth today. the owner creates the Google Cloud OAuth client on his own account when he wants this." };
}
export async function bookingEmbed(origin = "") {
  const base = origin.replace(/\/+$/, "") || "https://YOUR-MAILNEX-HOST";
  return { link: `${base}/book`,
    iframe: `<iframe src="${base}/book" title="Book a call with MailNex Owner" style="width:100%;max-width:760px;height:820px;border:0;border-radius:16px" loading="lazy"></iframe>`,
    button: `<a href="${base}/book">Book a 20-minute call</a>`,
    note: "No secrets, no tracking script, no third party. Replace the host once MailNex has its real HTTPS home; example.com can link or embed it. Check the host's frame headers before embedding." };
}

// ============================ 7. HARDENING =================================
export async function twoFactorStatus() {
  const [t] = await db.select().from(twoFactor);
  return { enabled: !!t?.enabled, enrolledAt: t?.enrolledAt ?? null,
    recoveryCodesLeft: (t?.recoveryCodeHashes as string[] | undefined)?.length ?? 0,
    pending: !!t?.pendingEncryptedSecret,
    note: "Optional and OFF unless the owner enrols. Demo password login is unchanged until then." };
}
export async function totpEnrolStart() {
  const secret = newTotpSecret();
  await db.insert(twoFactor).values({ id: 1, pendingEncryptedSecret: encryptValue(secret), updatedAt: new Date() })
    .onConflictDoUpdate({ target: twoFactor.id, set: { pendingEncryptedSecret: encryptValue(secret), updatedAt: new Date() } });
  return { secret, otpauthUri: totpUri(secret),
    note: "Shown ONCE to the logged-in owner so an authenticator app can scan it. Stored encrypted; never logged, never in chat or git. Nothing is enabled until a correct code proves the app has it." };
}
export async function totpEnrolVerify(code: string) {
  const [t] = await db.select().from(twoFactor);
  if (!t?.pendingEncryptedSecret) throw new PilotError("No enrolment in progress. Start enrolment first.", 422, "NO_PENDING_2FA");
  const secret = decryptValue(t.pendingEncryptedSecret);
  if (!verifyTotp(secret, code)) throw new PilotError("That code did not match. Check the phone clock and try the next 30-second code — 2FA is still off.", 422, "BAD_TOTP");
  const recoveryCodes = Array.from({ length: 8 }, () =>
    crypto.randomBytes(6).toString("hex").toUpperCase().replace(/(.{4})(.{4})(.{4})/, "$1-$2-$3"));
  await db.update(twoFactor).set({ enabled: true, encryptedSecret: t.pendingEncryptedSecret,
    lastTotpCounter: totpCounterFor(secret, code),
    pendingEncryptedSecret: null, recoveryCodeHashes: recoveryCodes.map(hashRecoveryCode),
    enrolledAt: new Date(), updatedAt: new Date() }).where(eq(twoFactor.id, 1));
  await logAction("auth.2fa_enabled", {}, "owner");
  return { enabled: true, recoveryCodes,
    note: "Recovery codes shown ONCE — store them in a password manager, never in chat/git. Each works once. Hashed at rest." };
}
export async function totpDisable(code: string) {
  const ok = await checkSecondFactor(code, { consumeRecovery: true });
  if (!ok.ok) throw new PilotError("A correct authenticator or recovery code is required to switch 2FA off.", 422, "BAD_TOTP");
  await db.update(twoFactor).set({ enabled: false, encryptedSecret: null, pendingEncryptedSecret: null, lastTotpCounter: null,
    recoveryCodeHashes: [], enrolledAt: null, updatedAt: new Date() }).where(eq(twoFactor.id, 1));
  await logAction("auth.2fa_disabled", {}, "owner");
  return { enabled: false, note: "2FA off. Password login only again." };
}
export async function checkSecondFactor(code: string, opts: { consumeRecovery?: boolean } = {}) {
  const [t] = await db.select().from(twoFactor);
  if (!t?.enabled) return { required: false, ok: true };
  const clean = String(code ?? "").trim();
  if (!clean) return { required: true, ok: false, code: "TOTP_REQUIRED" };
  // Stage 4 replay guard: a TOTP code is single-use. Claim its 30s counter
  // atomically (only a strictly newer counter wins), so the same code
  // cannot log in twice inside its validity window or race itself.
  if (t.encryptedSecret) {
    const counter = totpCounterFor(decryptValue(t.encryptedSecret), clean);
    if (counter !== null) {
      const claimed = await db.update(twoFactor)
        .set({ lastTotpCounter: counter, updatedAt: new Date() })
        .where(and(eq(twoFactor.id, 1),
          or(isNull(twoFactor.lastTotpCounter), lt(twoFactor.lastTotpCounter, counter))))
        .returning({ id: twoFactor.id });
      if (claimed.length) return { required: true, ok: true, via: "totp" };
      return { required: true, ok: false, code: "TOTP_REPLAYED" };
    }
  }
  const hashes = (t.recoveryCodeHashes as string[]) ?? [];
  const h = hashRecoveryCode(clean);
  if (hashes.includes(h)) {
    if (opts.consumeRecovery !== false) {
      // Atomic consume: only the request that actually removes the hash wins.
      const claimed = await db.update(twoFactor)
        .set({ recoveryCodeHashes: hashes.filter((x) => x !== h), updatedAt: new Date() })
        .where(and(eq(twoFactor.id, 1),
          sql`json_contains(${twoFactor.recoveryCodeHashes}, ${JSON.stringify(h)})`))
        .returning({ id: twoFactor.id });
      if (!claimed.length) return { required: true, ok: false, code: "BAD_TOTP" };
    }
    return { required: true, ok: true, via: "recovery_code", recoveryCodesLeft: hashes.length - 1 };
  }
  return { required: true, ok: false, code: "BAD_TOTP" };
}
export async function recordError(source: string, message: string, data: any = {}) {
  const [e] = await db.insert(errorEvents).values({ source: source.slice(0, 80),
    message: redactLogText(message).slice(0, 1000), // wave 8: an error can quote a connection string verbatim; redact at WRITE, not only at read code: data.code ?? null, path: data.path ?? null,
    data: redactDeep({ ...data, code: undefined, path: undefined }) }).returning().catch(() => [null]);
  return e;
}
export async function auditLog(opts: { limit?: number; actor?: string; q?: string } = {}) {
  const limit = Math.min(300, Math.max(1, opts.limit ?? 100));
  const [actions, eventRows] = await Promise.all([
    db.select().from(automationActions).orderBy(desc(automationActions.createdAt)).limit(limit * 2),
    db.select().from(events).orderBy(desc(events.createdAt)).limit(limit)]);
  let rows = actions.map((a) => ({ at: a.createdAt, actor: a.actor, action: a.action,
    entityType: a.entityType, entityId: a.entityId, data: redactDeep(a.data ?? {}), source: "automation_actions" }));
  if (opts.actor) rows = rows.filter((r) => r.actor === opts.actor);
  if (opts.q) rows = rows.filter((r) => JSON.stringify(r).toLowerCase().includes(opts.q!.toLowerCase()));
  return { entries: rows.slice(0, limit),
    authEvents: rows.filter((r) => r.action.startsWith("auth.")).slice(0, 30),
    recentEvents: eventRows.slice(0, 30).map((e) => ({ at: e.createdAt, type: e.type, data: redactDeep(e.data ?? {}) })),
    note: "Append-only actions (agent calls, approvals, settings, auth) with secrets redacted again on the way out. Undo is a new row, never an edit." };
}
export async function exportRows(kind: string) {
  const strip = (rows: any[], drop: string[]) => rows.map((r) =>
    Object.fromEntries(Object.entries(r).filter(([k]) => !drop.includes(k))));
  switch (kind) {
    case "prospects": { const rows = await db.select().from(leads).orderBy(asc(leads.createdAt));
      return { rows: strip(rows, ["customFields"]), columns: ["id", "email", "firstName", "lastName", "title", "country", "source", "legalBasis", "status", "icpScore", "listTag", "tags", "timezone", "createdAt"] }; }
    case "campaigns": { const rows = await db.select().from(campaigns);
      return { rows, columns: ["id", "name", "offer", "icp", "status", "dailyCap", "timezone", "automationMode", "isPilot", "pilotSize", "trackOpens", "trackClicks", "launchedAt", "createdAt"] }; }
    case "replies": { const [msgs, cls] = await Promise.all([
        db.select().from(messages).where(eq(messages.direction, "inbound")).orderBy(asc(messages.createdAt)),
        db.select().from(classifications)]);
      const by = new Map(cls.map((c) => [c.messageId, c.category]));
      return { rows: msgs.map((m) => ({ id: m.id, at: m.createdAt, from: m.fromEmail, subject: m.subject,
        category: by.get(m.id) ?? null, leadId: m.leadId, threadId: m.threadId, body: m.bodyText })),
        columns: ["id", "at", "from", "subject", "category", "leadId", "threadId", "body"] }; }
    case "bookings": { const rows = await db.select().from(bookings).orderBy(asc(bookings.startsAt));
      return { rows: strip(rows, ["manageToken"]), columns: ["id", "name", "email", "timezone", "startsAt", "endsAt", "status", "noShow", "leadId", "campaignId", "createdAt"] }; }
    case "deals": { const rows = await db.select().from(deals);
      return { rows, columns: ["id", "leadId", "stage", "valueUsd", "notes", "createdAt"] }; }
    case "activity": { const rows = await db.select().from(automationActions).orderBy(desc(automationActions.createdAt)).limit(2000);
      return { rows: rows.map((a) => ({ id: a.id, at: a.createdAt, actor: a.actor, action: a.action,
        entityType: a.entityType, entityId: a.entityId, data: redactDeep(a.data ?? {}) })),
        columns: ["id", "at", "actor", "action", "entityType", "entityId", "data"] }; }
    default: throw new PilotError("Export one of: prospects, campaigns, replies, bookings, deals, activity.", 404, "UNKNOWN_EXPORT");
  }
}
