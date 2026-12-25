// The approved offer sheet (the owner, 12 Dec 2026: "use this offer and also
// make offers can editable, and create new, and select and more options").
// Source: ~/workspace/proactivity/mailnex-offer-sheet (prepared from his real
// example.com services). These three offers are CONFIRMED — the old
// unconfirmed flags are gone for them. Proof is still NOT invented: proofLinks
// stays empty until the owner supplies portfolio/results he can defend; cold
// email proof is the prospect's own audit findings.
//
// ensureApprovedOffers() is idempotent and edit-safe: it inserts a missing
// offer by slug, adopts a legacy pre-Stage-1 row (slug null, matching name)
// by filling the approved fields onto that same row (so campaigns pointing
// at it keep their offer), and fills upsell/care links only when null. It
// never overwrites an offer the owner has since edited (slug present = his).
import { eq, isNull } from "drizzle-orm";
import { db } from "./index.ts";
import { meetingTypes, offers, offerVersions } from "./schema.ts";

export const APPROVED_OFFERS: Record<string, any>[] = [
  {
    slug: "shopify-tracking-conversion-fix-7-days",
    name: "Shopify Tracking + Conversion Fix — 7 Days",
    kind: "primary", status: "active", isDefault: true, isPrimary: true,
    confirmed: true, editableDraft: false,
    tagline: "I found tracking gaps on your store. I fix Meta CAPI, GA4 and GTM server-side, plus your top conversion leaks, in 7 days — fixed price, no retainer required.",
    description: "Audit-led fix for Shopify fashion & beauty brands already running ads: server-side Meta CAPI, GA4 and GTM set up/fixed and tested end-to-end, plus the top 3 conversion leaks from the audit, in 7 days at a fixed price. No retainer required.",
    niche: "Shopify fashion & beauty brands", platform: "Shopify",
    tags: ["shopify", "fashion", "beauty", "tracking", "capi", "ga4", "gtm", "cro", "us", "uk"],
    price: "$499 fixed", priceAmountCents: 49900, currency: "USD", billingType: "fixed",
    timelineDays: 7,
    timelineText: "Day 0 access + audit confirmed → Days 1–3 tracking fix → Days 3–5 conversion fixes → Day 6 test + report → Day 7 handover call.",
    deliverables: [
      "Tracking audit: Meta Pixel + CAPI (server-side, deduplication, event match quality), GA4, GTM — what's firing, what's missing, what's double-counting.",
      "Server-side CAPI + GA4 setup/fix via GTM, tested end-to-end (test events shown to client).",
      "Top 3 conversion leaks fixed (from the audit: e.g. product page, cart, checkout friction) — scoped in writing before work starts.",
      "Before/after report: events firing, match quality, what changed. No invented revenue claims.",
      "14 days of post-fix monitoring for tracking breakage.",
    ],
    exclusions: ["Ad management", "Full redesign", "App development — those are separate quotes."],
    guarantee: "If I can't get your core events (ViewContent, AddToCart, InitiateCheckout, Purchase) firing correctly server-side within 7 days of receiving access, you don't pay the balance.",
    terms: "Fixed scope agreed in writing before work starts. Access needed Day 0. Optional care plan offered on the call, never required.",
    paymentTerms: "50% to start, 50% on handover.",
    cta: "Want the 2-minute breakdown?",
    proofLinks: [],
    priceVisibility: "after_reply_or_call",
    sequenceAngles: [
      { step: 1, delayDays: 0, angle: "The finding", subject: "{{store}} — purchase events",
        guidance: "One specific audit finding, one sentence on what it costs (ads optimising on incomplete data), soft CTA: \"Want the 2-minute breakdown?\" Private audit page link. No price." },
      { step: 2, delayDays: 3, angle: "The cost", subject: "Re: {{store}} — purchase events",
        guidance: "What incomplete CAPI does to Meta optimisation; offer the fixed-price 7-day fix by name, no price yet." },
      { step: 3, delayDays: 7, angle: "The teardown", subject: "recorded this for {{store}}",
        guidance: "Loom-style audit script, claim-traced to the prospect's own audit findings." },
      { step: 4, delayDays: 14, angle: "The close", subject: "should I close this?",
        guidance: "Polite breakup, door left open, unsubscribe respected instantly." },
    ],
    bookingHeadline: "20-Minute Tracking Review",
    bookingSub: "I'll walk through what I found on your store, what it's likely costing your ads, and exactly what I'd fix first. No pitch deck, no obligation.",
    bookingCopy: "You get: the findings, the fix order, and a fixed price if you want me to do it.",
    proposalIntro: "Based on what I observed on your store, here is the fixed-scope fix I would do first, what it includes, and exactly what it costs. No retainer required.",
    details: { unconfirmed: false, confirmedAt: "2026-12-12", source: "approved offer sheet 12 Dec 2026",
      deliverable: "Tracking audit; server-side CAPI + GA4 via GTM tested end-to-end; top 3 conversion leaks fixed; before/after report; 14 days post-fix monitoring.",
      timeline: "7 days from access (Day 0 audit → Day 7 handover call)", guarantee: "Core events firing correctly server-side within 7 days of access, or the balance is not due.",
      whoFor: "Shopify fashion & beauty brands, US + UK first, already running ads.", proofLinks: [] },
  },
  {
    slug: "ai-sales-agent-7-days",
    name: "AI Sales Agent — Live in 7 Days",
    kind: "upsell", status: "active", isDefault: false, isPrimary: false,
    confirmed: true, editableDraft: false,
    tagline: "An AI sales agent for your store, live in 7 days — free working demo within 48 hours of your product/price list.",
    description: "AI agent for stores, clinics and service businesses: answers product/price questions and helps sell, built from the owner's own catalogue. Offered as an upsell on the call where it can be demoed live — not the cold-email default, because a tracking gap is verifiable cold and an AI claim is not.",
    niche: "Stores, clinics and service businesses", platform: null,
    tags: ["ai-agent", "upsell", "demo"],
    price: "$500 fixed", priceAmountCents: 50000, currency: "USD", billingType: "fixed",
    timelineDays: 7,
    timelineText: "Free working demo within 48 hours of receiving the product/price list; live in 7 days.",
    deliverables: [
      "Free working demo within 48 hours after receiving the product or price list.",
      "AI sales agent built from the owner's own product/price list, live in 7 days.",
    ],
    exclusions: ["Anything outside the agreed catalogue/knowledge scope — separate quote."],
    guarantee: null,
    terms: "Upsell offered on the call with a live demo. Scope agreed in writing before work starts.",
    paymentTerms: "50% to start, 50% on handover.",
    cta: "Want to see the free demo built from your price list?",
    proofLinks: [],
    priceVisibility: "after_reply_or_call",
    sequenceAngles: [],
    bookingHeadline: "20-Minute Tracking Review",
    bookingSub: "I'll walk through what I found on your store, what it's likely costing your ads, and exactly what I'd fix first. No pitch deck, no obligation.",
    bookingCopy: "You get: the findings, the fix order, and a fixed price if you want me to do it.",
    proposalIntro: "Here is the AI sales agent I would build from your own catalogue, the free 48-hour demo first, and exactly what going live costs.",
    details: { unconfirmed: false, confirmedAt: "2026-12-12", source: "approved offer sheet 12 Dec 2026 (call upsell)",
      deliverable: "Free working demo in 48 hours from product/price list; agent live in 7 days.", timeline: "Demo 48 hours, live in 7 days", proofLinks: [] },
  },
  {
    slug: "tracking-care-plan-monthly",
    name: "Tracking Care Plan — Monthly",
    kind: "care", status: "active", isDefault: false, isPrimary: false,
    confirmed: true, editableDraft: false,
    tagline: "Tracking monitoring, a monthly CRO test, and priority fixes — so the fix stays fixed.",
    description: "Optional monthly care after the Tracking + Conversion Fix: tracking monitoring, one monthly CRO test, priority fixes. Offered on the call, never in cold email 1.",
    niche: "Shopify fashion & beauty brands", platform: "Shopify",
    tags: ["care-plan", "retainer", "monitoring", "cro"],
    price: "$299/month", priceAmountCents: 29900, currency: "USD", billingType: "monthly",
    timelineDays: null, timelineText: "Monthly, cancel anytime.",
    deliverables: ["Tracking monitoring for breakage.", "One monthly CRO test.", "Priority fixes."],
    exclusions: ["Ad management", "Full redesign", "App development — separate quotes."],
    guarantee: null,
    terms: "Optional, offered on the call after the fix. Monthly, cancel anytime.",
    paymentTerms: "$299/month.",
    cta: "Want me to keep an eye on the tracking after the fix?",
    proofLinks: [],
    priceVisibility: "after_reply_or_call",
    sequenceAngles: [],
    bookingHeadline: "20-Minute Tracking Review",
    bookingSub: "I'll walk through what I found on your store, what it's likely costing your ads, and exactly what I'd fix first. No pitch deck, no obligation.",
    bookingCopy: "You get: the findings, the fix order, and a fixed price if you want me to do it.",
    proposalIntro: "Optional monthly care so the tracking stays correct after the fix: monitoring, a monthly CRO test, priority fixes.",
    details: { unconfirmed: false, confirmedAt: "2026-12-12", source: "approved offer sheet 12 Dec 2026 (care plan)",
      deliverable: "Tracking monitoring, monthly CRO test, priority fixes.", timeline: "Monthly", proofLinks: [] },
  },
];

const LEGACY_MATCH: Record<string, RegExp> = {
  "shopify-tracking-conversion-fix-7-days": /tracking|cro/i,
  "ai-sales-agent-7-days": /ai agent/i,
  "tracking-care-plan-monthly": /care plan/i,
};

export const offerSnapshotOf = (o: any) => {
  const { id, createdAt, updatedAt, ...rest } = o ?? {};
  return { offerId: id, ...rest, snapshotAt: new Date().toISOString() };
};

/** Idempotent. Returns the three approved offers by slug. */
export async function ensureApprovedOffers(actor = "system") {
  const out: Record<string, any> = {};
  for (const spec of APPROVED_OFFERS) {
    const [bySlug] = await db.select().from(offers).where(eq(offers.slug, spec.slug));
    if (bySlug) { out[spec.slug] = bySlug; continue; }
    // Adopt a legacy row (no slug yet) so existing campaign links survive.
    const legacy = (await db.select().from(offers).where(isNull(offers.slug)))
      .find((o) => LEGACY_MATCH[spec.slug].test(o.name));
    if (legacy) {
      const [row] = await db.update(offers)
        .set({ ...spec, isDefault: false, isPrimary: false, version: (legacy.version ?? 1) + 1, updatedAt: new Date() })
        .where(eq(offers.id, legacy.id)).returning();
      await db.insert(offerVersions).values({ offerId: row.id, version: legacy.version ?? 1,
        snapshot: offerSnapshotOf(legacy), changeNote: "Pre-Stage-1 legacy offer, replaced by the approved offer sheet (12 Dec 2026)", actor })
        .onConflictDoNothing();
      out[spec.slug] = row; continue;
    }
    const [row] = await db.insert(offers).values({ ...spec, isDefault: false, isPrimary: false } as any)
      .onConflictDoNothing().returning();
    out[spec.slug] = row ?? (await db.select().from(offers).where(eq(offers.slug, spec.slug)))[0];
  }
  const primary = out["shopify-tracking-conversion-fix-7-days"];
  const upsell = out["ai-sales-agent-7-days"];
  const care = out["tracking-care-plan-monthly"];
  // Link upsell/care only where the owner has not set his own links.
  if (primary && (!primary.upsellOfferId || !primary.carePlanOfferId)) {
    const [row] = await db.update(offers).set({
      upsellOfferId: primary.upsellOfferId ?? upsell?.id ?? null,
      carePlanOfferId: primary.carePlanOfferId ?? care?.id ?? null, updatedAt: new Date(),
    }).where(eq(offers.id, primary.id)).returning();
    out[primary.slug] = row;
  }
  // Default: only when nobody is default (never steal the owner's later choice).
  const [currentDefault] = await db.select().from(offers).where(eq(offers.isDefault, true));
  if (!currentDefault && primary) {
    const [row] = await db.update(offers).set({ isDefault: true, isPrimary: true, updatedAt: new Date() })
      .where(eq(offers.id, primary.id)).returning();
    out[primary.slug] = row;
  }
  // Booking defaults follow the default offer: link the discovery meeting
  // type and apply the approved name/copy only where the old defaults sit.
  if (primary) {
    const types = await db.select().from(meetingTypes).catch(() => []);
    for (const t of types) {
      if (t.slug !== "discovery") continue;
      const patch: any = {};
      if (!t.offerId) patch.offerId = primary.id;
      if (!t.description) patch.description = primary.bookingSub;
      if (t.name === "20-min discovery call with the owner") patch.name = primary.bookingHeadline;
      if (Object.keys(patch).length)
        await db.update(meetingTypes).set(patch).where(eq(meetingTypes.id, t.id)).catch(() => {});
    }
  }
  return out;
}
