// Offer tools for the operator agent (Stage 1, 12 Dec 2026).
// Tiers: read auto · create/duplicate/select write_safe (new drafts only) ·
// update/archive/delete/set-default confirm-first, because price and
// guarantee wording is the owner's exact-text territory. No tool can invent
// proof: proofLinks only ever stores links the owner supplied, permission
// defaulting to false. Gates above AI still apply everywhere else.
import { archiveOffer, createOffer, deleteOffer, duplicateOffer, getOffer,
  listOffers, offerCompleteness, previewOffer, publicOffer, setDefaultOffer,
  updateOffer, whatAmISelling } from "../offers.ts";
import { updateCampaign } from "../campaigns.ts";
import { findCampaign } from "./shared.ts";
import { ToolError, bool, num, obj, str, type AgentTool } from "./types.ts";

async function findOffer(ref: string) {
  try { return await getOffer(ref); } catch { /* fall through to name search */ }
  const all = await listOffers({ includeArchived: true });
  const exact = all.filter((o) => o.name.toLowerCase() === ref.toLowerCase());
  const hits = exact.length ? exact : all.filter((o) => o.name.toLowerCase().includes(ref.toLowerCase()));
  if (!hits.length) throw new ToolError(`No offer matches "${ref}". Use list_offers first rather than guessing.`);
  if (hits.length > 1) throw new ToolError(`"${ref}" matches ${hits.length} offers: ${hits.slice(0, 6).map((o) => o.name).join(" · ")}. Ask the owner which one.`);
  return hits[0];
}
const offerFields = {
  name: str("Offer name"), description: str("What the client gets"), tagline: str("One-line pitch"),
  kind: { type: "string", enum: ["primary", "upsell", "downsell", "care", "other"], description: "Offer role" },
  status: { type: "string", enum: ["draft", "active", "archived"], description: "Offer status" },
  niche: str("Who it is for"), platform: str("Platform, e.g. Shopify"),
  tags: { type: "array", description: "Tags list" },
  priceAmount: num("Price in dollars, e.g. 499 (only the owner-confirmed prices)"),
  currency: str("Currency, default USD"),
  billingType: { type: "string", enum: ["fixed", "monthly"], description: "Fixed or monthly" },
  timelineDays: num("Delivery timeline in days"), timelineText: str("Timeline wording"),
  deliverables: { type: "array", description: "Deliverables list" },
  exclusions: { type: "array", description: "Not-included list" },
  guarantee: str("Guarantee wording — promise the work/measurement, never revenue"),
  terms: str("Terms"), paymentTerms: str("Payment terms, e.g. 50% to start, 50% on handover"),
  cta: str("Call to action"),
  proofLinks: { type: "array", description: "ONLY proof links the owner supplied: [{label,url,permission}]. Never invent proof." },
  capacitySlotsPerMonth: num("Capacity slots per month"),
  priceVisibility: { type: "string", enum: ["after_reply_or_call", "always", "never_in_email"], description: "When price may appear" },
  bookingHeadline: str("Booking headline"), bookingSub: str("Booking sub-copy"),
  bookingCopy: str("Booking copy"), proposalIntro: str("Proposal intro"),
};

export const OFFER_READ_TOOLS: AgentTool[] = [
  { name: "list_offers", tier: "read",
    parameters: obj({ status: { type: "string", enum: ["draft", "active", "archived"], description: "Filter by status" },
      kind: { type: "string", enum: ["primary", "upsell", "downsell", "care", "other"], description: "Filter by role" },
      q: str("Search text") }),
    description: "List the owner's offers with price, status, role, default flag and completeness. The approved default is Shopify Tracking + Conversion Fix — 7 Days, $499 fixed.",
    handler: async (a) => ({ offers: await listOffers({ status: a.status, kind: a.kind, q: a.q, includeArchived: a.status === "archived" }) }) },
  { name: "get_offer", tier: "read",
    parameters: obj({ offer: str("Offer id, slug, or exact name") }, ["offer"]),
    description: "One offer in full: deliverables, exclusions, guarantee, terms, sequence angles, booking/proposal copy, version and completeness.",
    handler: async (a) => publicOffer(await findOffer(a.offer)) },
  { name: "preview_offer", tier: "read",
    parameters: obj({ offer: str("Offer id, slug, or exact name"), store: str("Example store name"), firstName: str("Example first name") }, ["offer"]),
    description: "Preview emails 1-4, booking, proposal and invoice snippets rendered from the offer. Cold emails carry no price unless price visibility is always.",
    handler: async (a) => previewOffer(await findOffer(a.offer), { store: a.store, firstName: a.firstName }) },
  { name: "what_am_i_selling", tier: "read", parameters: obj({}),
    description: "Plain summary of what the owner is selling: default offer, upsell, care plan, prices. Confirmed 12 Dec 2026; proof is never invented.",
    handler: async () => whatAmISelling() },
];

export const OFFER_WRITE_TOOLS: AgentTool[] = [
  { name: "create_offer", tier: "write_safe",
    parameters: obj(offerFields, ["name", "description"]),
    description: "Create a NEW offer as a draft (never confirmed, never default, until the owner activates it). Proof links only if the owner supplied them — never invent proof, prices he has not confirmed, or results.",
    summary: (a) => `Create draft offer "${a.name}"`,
    handler: async (a) => {
      const o = await createOffer({ ...a, status: "draft", confirmed: false, editableDraft: true, isDefault: false }, "agent");
      return { offer: o, note: "Draft only. the owner activates/confirms it (update_offer is confirm-first) before any campaign can launch on it." };
    } },
  { name: "duplicate_offer", tier: "write_safe",
    parameters: obj({ offer: str("Offer id, slug, or exact name"), name: str("Name for the copy") }, ["offer"]),
    description: "Duplicate an offer as a draft copy to edit. The original, its version history and campaigns using it are untouched.",
    summary: (a) => `Duplicate offer "${a.offer}" as a draft`,
    handler: async (a) => duplicateOffer((await findOffer(a.offer)).id, "agent", a.name) },
  { name: "select_offer_for_campaign", tier: "write_safe",
    parameters: obj({ campaign: str("Campaign id or name"), offer: str("Offer id, slug, or exact name") }, ["campaign", "offer"]),
    description: "Point a campaign at an offer; the campaign snapshots that offer version. Launch still blocks draft/archived/expired/incomplete offers.",
    summary: (a) => `Select offer "${a.offer}" for campaign "${a.campaign}"`,
    handler: async (a) => {
      const [c, o] = await Promise.all([findCampaign(a.campaign), findOffer(a.offer)]);
      const updated = await updateCampaign(c.id, { offerId: o.id }, "agent");
      const oc = offerCompleteness(o);
      return { campaign: { id: updated.id, name: updated.name, offerId: updated.offerId, offerVersion: updated.offerVersion },
        offer: { id: o.id, name: o.name, version: o.version, status: o.status },
        launchable: oc.launchable, launchBlockers: oc.launchBlockers,
        note: oc.launchable ? "Campaign now snapshots this offer version." : `Selected, but launch will block: ${oc.launchBlockers.join(" ")}` };
    } },
];

export const OFFER_CONFIRM_TOOLS: AgentTool[] = [
  { name: "update_offer", tier: "confirm",
    parameters: obj({ offer: str("Offer id, slug, or exact name"), ...offerFields,
      confirmed: bool("Mark confirmed (the owner's word only)"), changeNote: str("Why this edit") }, ["offer"]),
    description: "Edit an offer. Confirm-first because price/guarantee/terms are the owner's exact words. Every edit snapshots the prior version; campaigns keep their snapshot. Never invent proof.",
    summary: (a) => `Update offer "${a.offer}"${a.priceAmount != null ? ` — price to $${a.priceAmount}` : ""}${a.guarantee ? " — guarantee wording changes" : ""}`,
    handler: async (a) => {
      const { offer, ...patch } = a;
      return updateOffer((await findOffer(offer)).id, patch, "agent");
    } },
  { name: "archive_offer", tier: "confirm",
    parameters: obj({ offer: str("Offer id, slug, or exact name") }, ["offer"]),
    description: "Archive an offer: history kept, new campaigns cannot launch on it. The default offer cannot be archived until another default is set.",
    summary: (a) => `Archive offer "${a.offer}"`,
    handler: async (a) => archiveOffer((await findOffer(a.offer)).id, "agent") },
  { name: "delete_offer", tier: "confirm",
    parameters: obj({ offer: str("Offer id, slug, or exact name"), confirm: bool("Must be true — deletion is permanent") }, ["offer", "confirm"]),
    description: "Permanently delete an unused offer and its version history. Refused while campaigns/proposals/deals use it — archive instead.",
    summary: (a) => `DELETE offer "${a.offer}" permanently`,
    handler: async (a) => deleteOffer((await findOffer(a.offer)).id, { confirm: a.confirm === true }, "agent") },
  { name: "set_default_offer", tier: "confirm",
    parameters: obj({ offer: str("Offer id, slug, or exact name") }, ["offer"]),
    description: "Make an active offer the default new campaigns start from. Confirm-first: this changes what the owner is selling by default.",
    summary: (a) => `Make "${a.offer}" the default offer`,
    handler: async (a) => setDefaultOffer((await findOffer(a.offer)).id, "agent") },
];
