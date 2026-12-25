// Offers as a first-class, editable, versioned thing (Stage 1, 12 Dec 2026).
// the owner approved the offer sheet and asked for offers he can edit, create,
// duplicate and select. Rules that sit above convenience:
//  - every edit snapshots the PRIOR version (offer_versions); campaigns and
//    proposals snapshot offer_id+version+JSON, so edits never rewrite history
//  - price/guarantee changes are audit-logged with before/after
//  - proof is never invented: proofLinks only ever holds what the owner entered,
//    each with an explicit permission flag (default false = do not quote)
//  - price visibility defaults to after_reply_or_call: cold previews/sequence
//    angles carry no price unless the owner deliberately sets "always"
//  - deleting an offer in use is refused; archive is the honest move
import { and, asc, count, desc, eq, like, or, sql } from "drizzle-orm";
import { campaigns, carePlans, db, deals, meetingTypes, offers, offerVersions,
  offerSnapshotOf, proposals, lockTx } from "@ces/db";
import { logAction } from "./index.ts";

export class OfferError extends Error {
  constructor(message: string, public status = 400, public code = "INVALID_OFFER") { super(message); }
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const OFFER_STATUSES = ["draft", "active", "archived"] as const;
export const OFFER_KINDS = ["primary", "upsell", "downsell", "care", "other"] as const;
export const PRICE_VISIBILITIES = ["after_reply_or_call", "always", "never_in_email"] as const;

export const slugifyOffer = (name: string) => String(name).toLowerCase()
  .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "offer";

export function offerPriceText(o: any): string | null {
  if (o?.price) return o.price;
  if (o?.priceAmountCents == null) return null;
  const amt = o.priceAmountCents / 100;
  const sym = (o.currency ?? "USD") === "USD" ? "$" : `${o.currency} `;
  return `${sym}${Number.isInteger(amt) ? amt : amt.toFixed(2)}${o.billingType === "monthly" ? "/month" : " fixed"}`;
}

/** Absolute revenue/result promises in a guarantee are flagged, never silently
 *  shipped. The approved guarantee promises events firing, not revenue. */
export function guaranteeLint(text?: string | null): string[] {
  if (!text) return [];
  const warnings: string[] = [];
  if (/\b(guarantee[ds]?|promise[ds]?)\b[^.]*\b(revenue|sales|income|profit|roi|return|conversions?|orders?)\b/i.test(text)
    || /\b(double|triple|10x|2x|3x)\b[^.]*\b(revenue|sales|conversions?|orders?)\b/i.test(text)
    || /\b\d+\s*%\s*(more|increase|growth|lift)\b/i.test(text))
    warnings.push("Guarantee promises a revenue/result outcome. Promise the work and the measurement (e.g. events firing correctly), not revenue you cannot control.");
  if (/\b100\s*%|risk[- ]free|no risk\b/i.test(text))
    warnings.push("Absolute wording (100% / risk-free) reads as a claim you may have to defend. Soften it or be certain.");
  return warnings;
}

export interface OfferCompleteness {
  complete: boolean; missing: string[]; warnings: string[];
  expired: boolean; notYetValid: boolean; launchable: boolean; launchBlockers: string[];
}
export function offerCompleteness(o: any, now = new Date()): OfferCompleteness {
  const missing: string[] = [];
  if (!o?.name?.trim()) missing.push("name");
  if (!o?.description?.trim() && !o?.tagline?.trim()) missing.push("description/tagline");
  if (o?.priceAmountCents == null && !o?.price) missing.push("price");
  if (!(o?.deliverables?.length) && !(o?.details?.deliverable)) missing.push("deliverables");
  if (!o?.cta?.trim()) missing.push("cta");
  const warnings = [...guaranteeLint(o?.guarantee)];
  if (!o?.guarantee) warnings.push("No guarantee wording saved.");
  if (!o?.timelineText && !o?.timelineDays && !o?.details?.timeline) warnings.push("No timeline saved.");
  if (!(o?.proofLinks?.length)) warnings.push("No proof links saved — cold email relies on the prospect's own audit findings (by design until the owner adds proof he can defend).");
  const expired = !!(o?.validUntil && new Date(o.validUntil) < now);
  const notYetValid = !!(o?.validFrom && new Date(o.validFrom) > now);
  const launchBlockers: string[] = [];
  if (!o) launchBlockers.push("No offer selected.");
  else {
    if (o.status === "archived") launchBlockers.push(`Offer "${o.name}" is archived.`);
    else if (o.status !== "active") launchBlockers.push(`Offer "${o.name}" is still a draft — activate it before launch.`);
    if (expired) launchBlockers.push(`Offer "${o.name}" expired ${new Date(o.validUntil).toISOString().slice(0, 10)}.`);
    if (notYetValid) launchBlockers.push(`Offer "${o.name}" is not valid until ${new Date(o.validFrom).toISOString().slice(0, 10)}.`);
    for (const m of missing) launchBlockers.push(`Offer is missing: ${m}.`);
  }
  return { complete: missing.length === 0, missing, warnings, expired, notYetValid,
    launchable: launchBlockers.length === 0, launchBlockers };
}

const str = (v: any, max: number) => v == null ? undefined : String(v).slice(0, max);
const strArr = (v: any, maxItems = 30, maxLen = 1000) => Array.isArray(v)
  ? v.map((x) => String(x).trim().slice(0, maxLen)).filter(Boolean).slice(0, maxItems) : undefined;
const dateOrNull = (v: any) => v === null ? null : v ? new Date(v) : undefined;

/** Clean + map legacy fields (isPrimary/editableDraft/details.*) onto the
 *  typed columns, keeping the mirrors in sync both ways. */
export function cleanOfferInput(raw: any = {}, partial = false) {
  const out: any = {};
  if (raw.name !== undefined) out.name = str(raw.name, 200)?.trim();
  if (raw.slug !== undefined) out.slug = raw.slug ? slugifyOffer(raw.slug) : null;
  if (raw.description !== undefined) out.description = str(raw.description, 4000);
  if (raw.tagline !== undefined) out.tagline = str(raw.tagline, 1000) ?? null;
  if (raw.status !== undefined) {
    if (!OFFER_STATUSES.includes(raw.status)) throw new OfferError(`Status must be one of ${OFFER_STATUSES.join(", ")}.`);
    out.status = raw.status;
  }
  if (raw.kind !== undefined) {
    if (!OFFER_KINDS.includes(raw.kind)) throw new OfferError(`Kind must be one of ${OFFER_KINDS.join(", ")}.`);
    out.kind = raw.kind;
  }
  if (raw.niche !== undefined) out.niche = str(raw.niche, 300) ?? null;
  if (raw.platform !== undefined) out.platform = str(raw.platform, 120) ?? null;
  if (raw.tags !== undefined) out.tags = strArr(raw.tags, 30, 60) ?? [];
  if (raw.priceAmountCents !== undefined) {
    out.priceAmountCents = raw.priceAmountCents === null ? null : Math.round(Number(raw.priceAmountCents));
    if (out.priceAmountCents !== null && (!Number.isFinite(out.priceAmountCents) || out.priceAmountCents < 0))
      throw new OfferError("Price amount must be a non-negative number of cents.");
  }
  if (raw.priceAmount !== undefined) {
    out.priceAmountCents = raw.priceAmount === null ? null : Math.round(Number(raw.priceAmount) * 100);
    if (out.priceAmountCents !== null && (!Number.isFinite(out.priceAmountCents) || out.priceAmountCents < 0))
      throw new OfferError("Price amount must be a non-negative amount.");
  }
  if (out.priceAmountCents != null && out.priceAmountCents > 100_000_000)
    throw new OfferError("Price amount is implausibly large (over $1,000,000). Check the cents.");
  if (raw.currency !== undefined) { out.currency = String(raw.currency).toUpperCase().slice(0, 3) || "USD";
    if (!/^[A-Z]{3}$/.test(out.currency)) throw new OfferError("Currency must be a 3-letter code like USD."); }
  if (raw.billingType !== undefined) {
    if (!["fixed", "monthly"].includes(raw.billingType)) throw new OfferError("Billing type is fixed or monthly.");
    out.billingType = raw.billingType;
  }
  if (raw.price !== undefined) out.price = str(raw.price, 200) ?? null;
  if (raw.timelineDays !== undefined) { out.timelineDays = raw.timelineDays === null ? null : Math.floor(Number(raw.timelineDays));
    if (out.timelineDays !== null && (!Number.isFinite(out.timelineDays) || out.timelineDays < 0 || out.timelineDays > 3650))
      throw new OfferError("Timeline days must be between 0 and 3650."); }
  if (raw.timelineText !== undefined) out.timelineText = str(raw.timelineText, 1000) ?? null;
  if (raw.deliverables !== undefined) out.deliverables = strArr(raw.deliverables) ?? [];
  if (raw.exclusions !== undefined) out.exclusions = strArr(raw.exclusions) ?? [];
  for (const k of ["guarantee", "terms", "paymentTerms", "cta", "bookingHeadline", "bookingSub", "bookingCopy", "proposalIntro"])
    if (raw[k] !== undefined) out[k] = str(raw[k], 2000) ?? null;
  if (raw.proofLinks !== undefined) {
    if (!Array.isArray(raw.proofLinks)) throw new OfferError("Proof links must be a list of {label, url, permission}.");
    out.proofLinks = raw.proofLinks.slice(0, 20).map((p: any) => {
      const url = typeof p === "string" ? p : String(p?.url ?? "");
      if (!/^https?:\/\//i.test(url)) throw new OfferError(`Proof link "${url.slice(0, 80)}" is not an http(s) URL. Proof is only what the owner actually supplies — nothing is invented here.`);
      return { label: String(p?.label ?? url).slice(0, 200), url: url.slice(0, 500), permission: p?.permission === true };
    });
  }
  for (const k of ["upsellOfferId", "downsellOfferId", "carePlanOfferId"])
    if (raw[k] !== undefined) {
      if (raw[k] !== null && !UUID_RE.test(String(raw[k]))) throw new OfferError(`${k} is not an offer id.`);
      out[k] = raw[k];
    }
  if (raw.capacitySlotsPerMonth !== undefined) {
    out.capacitySlotsPerMonth = raw.capacitySlotsPerMonth === null ? null : Math.floor(Number(raw.capacitySlotsPerMonth));
    if (out.capacitySlotsPerMonth !== null && (!Number.isFinite(out.capacitySlotsPerMonth) || out.capacitySlotsPerMonth < 0 || out.capacitySlotsPerMonth > 10000))
      throw new OfferError("Capacity slots must be between 0 and 10000.");
  }
  if (raw.validFrom !== undefined) out.validFrom = dateOrNull(raw.validFrom);
  if (raw.validUntil !== undefined) out.validUntil = dateOrNull(raw.validUntil);
  for (const k of ["validFrom", "validUntil"])
    if (out[k] && isNaN(+out[k])) throw new OfferError(`${k} is not a real date.`);
  if (out.validFrom && out.validUntil && out.validFrom > out.validUntil)
    throw new OfferError("validFrom is after validUntil — the offer would never be valid.");
  if (raw.sequenceAngles !== undefined) {
    if (!Array.isArray(raw.sequenceAngles)) throw new OfferError("Sequence angles must be a list.");
    out.sequenceAngles = raw.sequenceAngles.slice(0, 6).map((a: any, i: number) => ({
      step: Math.min(20, Math.max(1, Math.floor(Number(a.step ?? i + 1)) || i + 1)),
      delayDays: Math.min(365, Math.max(0, Math.floor(Number(a.delayDays ?? [0, 3, 7, 14][i] ?? i * 7)) || 0)),
      angle: str(a.angle, 300) ?? "", subject: str(a.subject, 300) ?? "",
      guidance: str(a.guidance, 1500) ?? "", ...(a.body ? { body: str(a.body, 6000) } : {}) }));
  }
  if (raw.priceVisibility !== undefined) {
    if (!PRICE_VISIBILITIES.includes(raw.priceVisibility))
      throw new OfferError(`Price visibility must be one of ${PRICE_VISIBILITIES.join(", ")}.`);
    out.priceVisibility = raw.priceVisibility;
  }
  // Legacy mirrors / details mapping (old settings UI + smoke keep working).
  const d = raw.details && typeof raw.details === "object" && !Array.isArray(raw.details) ? raw.details : undefined;
  if (d) {
    if (JSON.stringify(d).length > 20000) throw new OfferError("Offer details are too large (20 KB cap).");
    out.details = d;
    if (out.deliverables === undefined && d.deliverable) out.deliverables = [String(d.deliverable).slice(0, 1000)];
    if (out.timelineText === undefined && d.timeline) out.timelineText = String(d.timeline).slice(0, 1000);
    if (out.guarantee === undefined && d.guarantee) out.guarantee = String(d.guarantee).slice(0, 2000);
    if (out.niche === undefined && d.whoFor) out.niche = String(d.whoFor).slice(0, 300);
    if (out.proofLinks === undefined && Array.isArray(d.proofLinks) && d.proofLinks.length)
      out.proofLinks = d.proofLinks.map((u: any) => ({ label: String(u).slice(0, 200), url: String(u).slice(0, 500), permission: false }));
  }
  const unconfirmed = raw.editableDraft !== undefined ? !!raw.editableDraft
    : d?.unconfirmed !== undefined ? !!d.unconfirmed
    : raw.confirmed !== undefined ? !raw.confirmed : undefined;
  if (unconfirmed !== undefined) { out.confirmed = !unconfirmed; out.editableDraft = unconfirmed; }
  if (raw.isDefault !== undefined || raw.isPrimary !== undefined) {
    out.isDefault = !!(raw.isDefault ?? raw.isPrimary); out.isPrimary = out.isDefault;
  }
  // Price text <-> cents stay in sync; explicit text wins for display.
  if (out.priceAmountCents != null && raw.price === undefined)
    out.price = offerPriceText({ ...out, price: null, currency: out.currency ?? "USD", billingType: out.billingType ?? "fixed" });
  if (out.price && out.priceAmountCents === undefined) {
    const m = String(out.price).replace(/,/g, "").match(/\$\s*(\d+(?:\.\d+)?)/);
    if (m) out.priceAmountCents = Math.round(Number(m[1]) * 100);
  }
  if (partial && out.name !== undefined && (!out.name || out.name.length < 2))
    throw new OfferError("An offer needs a name.");
  if (!partial) {
    if (!out.name || out.name.length < 2) throw new OfferError("An offer needs a name.");
    if (!out.description || out.description.length < 2) throw new OfferError("An offer needs a description of what the client gets.");
  }
  return out;
}

export const publicOffer = (o: any) => o ? { ...o, priceText: offerPriceText(o),
  completeness: offerCompleteness(o) } : o;

export async function listOffers(filters: { status?: string; kind?: string; q?: string; includeArchived?: boolean } = {}) {
  const conds: any[] = [];
  if (filters.status) conds.push(eq(offers.status, filters.status));
  else if (!filters.includeArchived) conds.push(or(eq(offers.status, "active"), eq(offers.status, "draft")));
  if (filters.kind) conds.push(eq(offers.kind, filters.kind));
  if (filters.q) { const pattern = `%${String(filters.q).trim().replace(/[%_\\]/g, "\\$&")}%`;
    conds.push(or(like(offers.name, pattern), like(offers.description, pattern), like(offers.slug, pattern))); }
  const rows = await db.select().from(offers).where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(offers.isDefault), asc(offers.createdAt));
  return rows.map(publicOffer);
}

export async function getOffer(ref: string) {
  const [row] = UUID_RE.test(ref)
    ? await db.select().from(offers).where(eq(offers.id, ref))
    : await db.select().from(offers).where(eq(offers.slug, ref));
  if (!row) throw new OfferError("Offer not found.", 404, "OFFER_NOT_FOUND");
  return row;
}
export async function defaultOffer() {
  const [row] = await db.select().from(offers).where(eq(offers.isDefault, true));
  return row ?? null;
}

async function uniqueSlug(base: string, exceptId?: string) {
  let slug = slugifyOffer(base), n = 2;
  for (;;) {
    const [hit] = await db.select({ id: offers.id }).from(offers).where(eq(offers.slug, slug));
    if (!hit || hit.id === exceptId) return slug;
    slug = `${slugifyOffer(base)}-${n++}`;
  }
}

export async function createOffer(raw: any, actor = "owner") {
  const input = cleanOfferInput(raw);
  input.slug = await uniqueSlug(input.slug ?? input.name);
  input.status = input.status ?? (input.confirmed ? "active" : "draft");
  if (input.isDefault && input.status !== "active")
    throw new OfferError("Only an active offer can be the default. Activate it first.", 422, "OFFER_NOT_ACTIVE");
  input.details = { unconfirmed: !input.confirmed, ...(input.details ?? {}) };
  const row = await db.transaction(async (tx) => {
    await lockTx(tx, "offers");
    if (input.isDefault) await tx.update(offers).set({ isDefault: false, isPrimary: false });
    const [r] = await tx.insert(offers).values(input).returning();
    return r;
  });
  await logAction("offer.created", { offerId: row.id, name: row.name, slug: row.slug, status: row.status, via: actor }, actor);
  return publicOffer(row);
}

export async function updateOffer(ref: string, raw: any, actor = "owner") {
  const before = await getOffer(ref);
  const input = cleanOfferInput(raw, true);
  if (!Object.keys(input).length) throw new OfferError("Nothing valid to change on this offer.");
  if (input.slug && input.slug !== before.slug) input.slug = await uniqueSlug(input.slug, before.id);
  if (input.details) input.details = { ...((before.details as any) ?? {}), ...input.details };
  if ((input.isDefault || (before.isDefault && input.status && input.status !== "active"))
      && (input.status ?? before.status) !== "active")
    throw new OfferError("Only an active offer can be the default — set another default before drafting/archiving this one.", 422, "OFFER_NOT_ACTIVE");
  if (input.status === "archived") input.archivedAt = new Date();
  if (input.status && input.status !== "archived") input.archivedAt = null;
  const row = await db.transaction(async (tx) => {
    await lockTx(tx, "offers");
    // Re-read inside the lock: version/default decisions use fresh state,
    // so two concurrent edits cannot both claim version N+1.
    const [fresh] = await tx.select().from(offers).where(eq(offers.id, before.id));
    if (fresh && fresh.version !== before.version)
      throw new OfferError("This offer changed under you (version " + fresh.version + "). Reload and re-apply.", 409, "OFFER_VERSION_CONFLICT");
    // Snapshot the prior version first — history is never rewritten.
    await tx.insert(offerVersions).values({ offerId: before.id, version: before.version,
      snapshot: offerSnapshotOf(before), changeNote: raw?.changeNote ? String(raw.changeNote).slice(0, 500) : null, actor })
      .onConflictDoNothing();
    if (input.isDefault) await tx.update(offers).set({ isDefault: false, isPrimary: false });
    const [r] = await tx.update(offers).set({ ...input, version: before.version + 1, updatedAt: new Date() })
      .where(eq(offers.id, before.id)).returning();
    return r;
  });
  await logAction("offer.updated", { offerId: row.id, fields: Object.keys(input), version: row.version, via: actor }, actor);
  if (input.priceAmountCents !== undefined && input.priceAmountCents !== before.priceAmountCents
    || input.price !== undefined && input.price !== before.price)
    await logAction("offer.price_changed", { offerId: row.id, name: row.name,
      before: { price: before.price, priceAmountCents: before.priceAmountCents },
      after: { price: row.price, priceAmountCents: row.priceAmountCents }, via: actor }, actor);
  if (input.guarantee !== undefined && input.guarantee !== before.guarantee)
    await logAction("offer.guarantee_changed", { offerId: row.id, name: row.name,
      before: before.guarantee, after: row.guarantee, lint: guaranteeLint(row.guarantee), via: actor }, actor);
  return { ...publicOffer(row), guaranteeLint: guaranteeLint(row.guarantee) };
}

export async function duplicateOffer(ref: string, actor = "owner", name?: string) {
  const src = await getOffer(ref);
  const { id, createdAt, updatedAt, archivedAt, ...rest } = src as any;
  const row = await db.insert(offers).values({ ...rest,
    name: (name ?? `${src.name} (copy)`).slice(0, 200),
    slug: await uniqueSlug(`${src.slug ?? src.name}-copy`),
    status: "draft", isDefault: false, isPrimary: false, confirmed: false, editableDraft: true,
    version: 1, archivedAt: null,
    details: { ...((src.details as any) ?? {}), unconfirmed: true, duplicatedFrom: src.id } }).returning()
    .then((r:any) => r[0]);
  await logAction("offer.duplicated", { offerId: row.id, from: src.id, via: actor }, actor);
  return { ...publicOffer(row),
    note: "Draft copy, not confirmed and not the default — edit it, then activate/set-default deliberately. The original is untouched." };
}

export async function archiveOffer(ref: string, actor = "owner") {
  const before = await getOffer(ref);
  if (before.isDefault) throw new OfferError("This is the default offer. Set another default first, then archive it.", 422, "OFFER_IS_DEFAULT");
  return updateOffer(before.id, { status: "archived" }, actor);
}

export async function offerUsage(id: string) {
  const n = async (t: any, col: any) => (await db.select({ c: count() }).from(t).where(eq(col, id)))[0].c;
  const [campaignCount, proposalCount, dealCount, careCount, meetingCount] = await Promise.all([
    n(campaigns, campaigns.offerId), n(proposals, proposals.offerId), n(deals, deals.offerId),
    n(carePlans, carePlans.offerId), n(meetingTypes, meetingTypes.offerId)]);
  const linked = (await db.select({ id: offers.id }).from(offers)
    .where(or(eq(offers.upsellOfferId, id), eq(offers.downsellOfferId, id), eq(offers.carePlanOfferId, id)))).length;
  return { campaigns: campaignCount, proposals: proposalCount, deals: dealCount,
    carePlans: careCount, meetingTypes: meetingCount, linkedFromOffers: linked,
    total: campaignCount + proposalCount + dealCount + careCount + meetingCount + linked };
}

export async function deleteOffer(ref: string, opts: { confirm?: boolean } = {}, actor = "owner") {
  const offer = await getOffer(ref);
  if (opts.confirm !== true)
    throw new OfferError(`Deleting "${offer.name}" is permanent (its version history goes too). Confirm explicitly, or archive it instead — archiving keeps history and stops new use.`, 422, "CONFIRM_REQUIRED");
  const usage = await offerUsage(offer.id);
  if (usage.total > 0)
    throw new OfferError(`"${offer.name}" is in use (${usage.campaigns} campaign(s), ${usage.proposals} proposal(s), ${usage.deals} deal(s), ${usage.carePlans} care plan(s), ${usage.meetingTypes} meeting type(s), linked from ${usage.linkedFromOffers} offer(s)). Archive it instead — history should not lose its offer.`, 422, "OFFER_IN_USE");
  if (offer.isDefault) throw new OfferError("This is the default offer. Set another default first.", 422, "OFFER_IS_DEFAULT");
  await db.delete(offers).where(eq(offers.id, offer.id));
  await logAction("offer.deleted", { offerId: offer.id, name: offer.name, via: actor }, actor);
  return { deleted: true, offerId: offer.id, name: offer.name };
}

export async function setDefaultOffer(ref: string, actor = "owner") {
  const offer = await getOffer(ref);
  if (offer.status !== "active")
    throw new OfferError(`"${offer.name}" is ${offer.status} — only an active offer can be the default. Activate it first.`, 422, "OFFER_NOT_ACTIVE");
  const row = await db.transaction(async (tx) => {
    await lockTx(tx, "offers");
    await tx.update(offers).set({ isDefault: false, isPrimary: false });
    const [r] = await tx.update(offers).set({ isDefault: true, isPrimary: true, updatedAt: new Date() })
      .where(eq(offers.id, offer.id)).returning();
    return r;
  });
  await logAction("offer.default_set", { offerId: row.id, name: row.name, via: actor }, actor);
  return publicOffer(row);
}

export async function listOfferVersions(ref: string) {
  const offer = await getOffer(ref);
  const rows = await db.select().from(offerVersions).where(eq(offerVersions.offerId, offer.id))
    .orderBy(desc(offerVersions.version));
  return { offerId: offer.id, currentVersion: offer.version, versions: rows };
}
export async function getOfferVersion(ref: string, version: number) {
  const offer = await getOffer(ref);
  if (version === offer.version) return { offerId: offer.id, version, current: true, snapshot: offerSnapshotOf(offer) };
  const [row] = await db.select().from(offerVersions)
    .where(and(eq(offerVersions.offerId, offer.id), eq(offerVersions.version, version)));
  if (!row) throw new OfferError(`Offer has no version ${version}.`, 404, "VERSION_NOT_FOUND");
  return row;
}

/** Render what a prospect would see, from offer data only. Cold emails carry
 *  no price unless priceVisibility is "always" — the approved rule is price
 *  only after a reply or on the call. Proof appears only where permission. */
export function previewOffer(o: any, opts: { store?: string; firstName?: string } = {}) {
  const store = opts.store ?? "{{store}}", first = opts.firstName ?? "{{firstName}}";
  const price = offerPriceText(o);
  const showPriceCold = o.priceVisibility === "always" && !!price;
  const angles = (o.sequenceAngles?.length ? o.sequenceAngles : [
    { step: 1, delayDays: 0, angle: "The finding", subject: "{{store}} — purchase events", guidance: "" },
    { step: 2, delayDays: 3, angle: "The cost", subject: "Re: {{store}} — purchase events", guidance: "" },
    { step: 3, delayDays: 7, angle: "The teardown", subject: "recorded this for {{store}}", guidance: "" },
    { step: 4, delayDays: 14, angle: "The close", subject: "should I close this?", guidance: "" },
  ]).slice(0, 4);
  const fill = (s: string) => String(s ?? "").replaceAll("{{store}}", store).replaceAll("{{company}}", store)
    .replaceAll("{{firstName}}", first);
  const bodies = [
    `Hi ${first},\n\n{{observation}}\n\n${o.tagline ?? o.description}\n\n${o.cta ?? "Want the short breakdown?"}\n\n— the owner`,
    `Hi ${first},\n\nFollowing up: incomplete server-side events mean ads optimise on partial data. The fix I offer is ${o.name} — fixed scope${o.timelineDays ? `, ${o.timelineDays} days` : ""}${showPriceCold ? `, ${price}` : ""}.\n\n${o.cta ?? "Worth a look?"}\n\n— the owner`,
    `Hi ${first},\n\nI recorded a short teardown of what I observed on ${store} — findings only, nothing invented. Want me to send it?\n\n— the owner`,
    `Hi ${first},\n\nShould I close this? If timing is wrong, that is a perfectly good answer and I will leave it there.\n\n— the owner`,
  ];
  const emails = angles.map((a: any, i: number) => ({ step: a.step ?? i + 1, delayDays: a.delayDays ?? [0, 3, 7, 14][i],
    angle: a.angle, subject: fill(a.subject), body: fill(a.body ?? bodies[i] ?? bodies[3]),
    guidance: a.guidance || null, priceShown: showPriceCold && i === 1 }));
  const permittedProof = (o.proofLinks ?? []).filter((p: any) => p.permission);
  return {
    offer: { id: o.id, name: o.name, slug: o.slug, status: o.status, kind: o.kind, version: o.version,
      priceText: price, priceVisibility: o.priceVisibility },
    emails,
    booking: { headline: o.bookingHeadline ?? "20-Minute Tracking Review", sub: o.bookingSub ?? null,
      copy: o.bookingCopy ?? null, priceShown: false,
      note: "Booking page shows the review, not the price — price comes on the call or in writing after." },
    proposal: { intro: o.proposalIntro ?? o.description, deliverables: o.deliverables ?? [],
      exclusions: o.exclusions ?? [], timeline: o.timelineText ?? (o.timelineDays ? `${o.timelineDays} days` : null),
      guarantee: o.guarantee ?? null, priceText: price, paymentTerms: o.paymentTerms ?? null,
      proof: permittedProof,
      proofNote: permittedProof.length ? "Only permissioned proof is shown."
        : "No permissioned proof saved — none is shown or invented." },
    invoice: { lineItem: o.name, amountCents: o.priceAmountCents ?? null, currency: o.currency ?? "USD",
      billingType: o.billingType, description: (o.deliverables ?? []).join("; ") || o.description },
    completeness: offerCompleteness(o),
    note: showPriceCold ? "Price visibility is set to always, so email 2 carries the price."
      : "Cold emails carry no price (price only after a reply or on the call).",
  };
}

export async function whatAmISelling() {
  const rows = await listOffers({ includeArchived: true });
  const def = rows.find((o) => o.isDefault) ?? null;
  return { defaultOffer: def, offers: rows,
    summary: def ? `Default: ${def.name} — ${def.priceText ?? "price not set"}${def.timelineDays ? `, ${def.timelineDays} days` : ""}. `
      + rows.filter((o) => o.id !== def.id && o.status === "active")
        .map((o) => `${o.kind}: ${o.name} (${o.priceText ?? "no price"})`).join(" · ")
      : "No default offer set.",
    proofNote: "No proof is invented. Proof links appear only where the owner saved them with permission." };
}
