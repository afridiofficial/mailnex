// Offers Stage 1 unit tests: approved sheet constants, cleaning/mirrors,
// guarantee lint, completeness/launch blockers, preview price rule,
// sequence steps from offer, agent tool tiers. Pure — no DB.
import test from "node:test";
import assert from "node:assert/strict";
import { APPROVED_OFFERS } from "../packages/db/src/approved-offers.ts";
import { cleanOfferInput, guaranteeLint, offerCompleteness, offerPriceText,
  previewOffer, slugifyOffer } from "../packages/core/src/offers.ts";
import { DEFAULT_STEPS, stepsFromOffer } from "../packages/core/src/campaigns.ts";
import { TOOLS, toolByName } from "../packages/core/src/agent/run.ts";

const approved = Object.fromEntries(APPROVED_OFFERS.map((o) => [o.slug, o]));

test("approved sheet: $499 default confirmed, $500 upsell, $299/mo care, no invented proof", () => {
  const d = approved["shopify-tracking-conversion-fix-7-days"];
  assert.equal(d.priceAmountCents, 49900); assert.equal(d.isDefault, true);
  assert.equal(d.status, "active"); assert.equal(d.confirmed, true); assert.equal(d.editableDraft, false);
  assert.equal(d.deliverables.length, 5); assert.match(d.guarantee, /don't pay the balance/);
  assert.equal(d.paymentTerms, "50% to start, 50% on handover.");
  assert.equal(d.bookingHeadline, "20-Minute Tracking Review");
  assert.deepEqual(d.sequenceAngles.map((a: any) => a.delayDays), [0, 3, 7, 14]);
  const up = approved["ai-sales-agent-7-days"];
  assert.equal(up.priceAmountCents, 50000); assert.equal(up.kind, "upsell"); assert.equal(up.isDefault, false);
  const care = approved["tracking-care-plan-monthly"];
  assert.equal(care.priceAmountCents, 29900); assert.equal(care.billingType, "monthly"); assert.equal(care.kind, "care");
  for (const o of APPROVED_OFFERS) assert.deepEqual(o.proofLinks, [], "proof never invented");
});

test("cleanOfferInput: legacy mirrors, price sync, proof permission defaults false", () => {
  const o = cleanOfferInput({ name: "X Offer", description: "Does things", isPrimary: true,
    details: { unconfirmed: true, deliverable: "Audit + fix", timeline: "7 days" } });
  assert.equal(o.isDefault, true); assert.equal(o.isPrimary, true);
  assert.equal(o.confirmed, false); assert.equal(o.editableDraft, true);
  assert.deepEqual(o.deliverables, ["Audit + fix"]); assert.equal(o.timelineText, "7 days");
  const p = cleanOfferInput({ name: "Why Offer", description: "does things", priceAmount: 499 });
  assert.equal(p.priceAmountCents, 49900); assert.equal(p.price, "$499 fixed");
  const q = cleanOfferInput({ name: "Why Offer", description: "does things", price: "$299/month", billingType: "monthly" });
  assert.equal(q.priceAmountCents, 29900);
  const proof = cleanOfferInput({ name: "Why Offer", description: "does things", proofLinks: ["https://example.com/case"] });
  assert.equal(proof.proofLinks[0].permission, false);
  assert.throws(() => cleanOfferInput({ name: "Why Offer", description: "does things", proofLinks: [{ url: "not-a-url" }] }), /not an http/);
  assert.throws(() => cleanOfferInput({ name: "Why Offer", description: "does things", status: "live" }), /Status must be/);
  assert.equal(slugifyOffer("Shopify Tracking + Conversion Fix — 7 Days"), "shopify-tracking-conversion-fix-7-days");
});

test("guarantee lint flags revenue promises, passes the approved guarantee", () => {
  assert.deepEqual(guaranteeLint(approved["shopify-tracking-conversion-fix-7-days"].guarantee), []);
  assert.ok(guaranteeLint("We guarantee 30% more revenue in 60 days.").length >= 1);
  assert.ok(guaranteeLint("Double your sales or it's free — 100% risk-free.").length >= 1);
  assert.deepEqual(guaranteeLint(null), []);
});

test("completeness: approved launchable; draft/archived/expired/incomplete block launch", () => {
  const d = { ...approved["shopify-tracking-conversion-fix-7-days"] };
  assert.equal(offerCompleteness(d).launchable, true);
  assert.equal(offerCompleteness({ ...d, status: "draft" }).launchable, false);
  assert.match(offerCompleteness({ ...d, status: "archived" }).launchBlockers.join(" "), /archived/);
  assert.equal(offerCompleteness({ ...d, validUntil: new Date(Date.now() - 86400e3) }).expired, true);
  const inc = offerCompleteness({ name: "Half", status: "active" });
  assert.equal(inc.complete, false);
  for (const m of ["price", "deliverables", "cta"]) assert.ok(inc.missing.includes(m), m);
});

test("preview: cold emails carry no price by default; proposal/invoice do; proof permissioned only", () => {
  const d = { ...approved["shopify-tracking-conversion-fix-7-days"], id: "x", version: 2 };
  const pv = previewOffer(d, { store: "Glow Studio", firstName: "Sara" });
  assert.equal(pv.emails.length, 4);
  assert.equal(pv.emails[0].subject, "Glow Studio — purchase events");
  assert.equal(pv.emails[3].subject, "should I close this?");
  for (const e of pv.emails) assert.ok(!e.body.includes("$499"), `email ${e.step} must not carry price`);
  assert.equal(pv.booking.headline, "20-Minute Tracking Review");
  assert.equal(pv.proposal.priceText, "$499 fixed");
  assert.equal(pv.invoice.amountCents, 49900);
  assert.deepEqual(pv.proposal.proof, []);
  const always = previewOffer({ ...d, priceVisibility: "always" });
  assert.ok(always.emails[1].body.includes("$499"));
  const withProof = previewOffer({ ...d, proofLinks: [
    { label: "ok", url: "https://example.com/a", permission: true },
    { label: "private", url: "https://example.com/b", permission: false }] });
  assert.equal(withProof.proposal.proof.length, 1);
});

test("sequence defaults are the approved angles; stepsFromOffer honours offer angles", () => {
  assert.deepEqual(DEFAULT_STEPS.map((s) => s.delayDays), [0, 3, 7, 14]);
  assert.deepEqual(DEFAULT_STEPS.map((s) => s.angle), ["The finding", "The cost", "The teardown", "The close"]);
  const steps = stepsFromOffer(approved["shopify-tracking-conversion-fix-7-days"]);
  assert.equal(steps[0].subject, "{{company}} — purchase events");
  assert.equal(steps[2].subject, "recorded this for {{company}}");
  assert.equal(stepsFromOffer(null), DEFAULT_STEPS);
});

test("agent offer tools exist with the specified tiers; no duplicates overall", () => {
  const tiers: Record<string, string> = {
    list_offers: "read", get_offer: "read", preview_offer: "read", what_am_i_selling: "read",
    create_offer: "write_safe", duplicate_offer: "write_safe", select_offer_for_campaign: "write_safe",
    update_offer: "confirm", archive_offer: "confirm", delete_offer: "confirm", set_default_offer: "confirm" };
  for (const [name, tier] of Object.entries(tiers)) assert.equal(toolByName(name)?.tier, tier, name);
  assert.equal(new Set(TOOLS.map((t) => t.name)).size, TOOLS.length);
  assert.equal(offerPriceText({ priceAmountCents: 29900, billingType: "monthly", currency: "USD" }), "$299/month");
});
