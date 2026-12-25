// Audit depth, RAM-safe: more SOURCE signals (homepage extras, one collection
// page, the cart page source), never a browser, never add-to-cart, never
// checkout, never a form. One read-only GET per page, same SSRF guards as
// fetchAudit (https, public host, resolved IPs checked, redirect host
// re-checked, size/time caps), a per-host rate limit, and a DB cache so a
// store is not re-fetched because the owner clicked twice. Absence is always
// "could not observe" with lower confidence.
import { eq } from "drizzle-orm";
import { auditCache, db } from "@ces/db";
import { type Observation } from "./audit.ts";
import { safeFetchHttps } from "./safe-fetch.ts";
import { assertPublicHttps } from "./audit-depth.ts";

const obs = (id: string, label: string, observed: boolean | null, confidence: number, evidence: string): Observation =>
  ({ id, label, observed, confidence, evidence });
function flags(h: string, defs: [string, string, RegExp, string, string, number?][]): Observation[] {
  return defs.map(([id, label, re, yes, no, conf]) => { const f = re.test(h);
    return obs(id, label, f, f ? (conf ?? 0.85) : 0.62, f ? yes : no); });
}

/** Homepage extras the first pass did not read: SEO/social/schema/a11y basics. */
export function homepageExtras(html: string): Observation[] {
  const h = html ?? "";
  const imgs = [...h.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]);
  const noAlt = imgs.filter((t) => !/alt=["'][^"']+["']/i.test(t)).length;
  const lazy = imgs.filter((t) => /loading=["']lazy["']/i.test(t)).length;
  return [
    ...flags(h, [
      ["seo.canonical", "Canonical URL", /rel=["']canonical["']/i, "Canonical tag in the source", "Could not observe a canonical tag"],
      ["seo.meta_description", "Meta description", /name=["']description["'][^>]*content=["'][^"']{20,}/i, "A real meta description is present", "Could not observe a useful meta description"],
      ["seo.og_tags", "Open Graph tags", /property=["']og:(title|image)["']/i, "Open Graph tags present (links preview properly)", "Could not observe Open Graph tags — shared links will look bare"],
      ["seo.org_schema", "Organization/WebSite structured data", /"@type"\s*:\s*"(Organization|WebSite|Store|LocalBusiness)"/i, "Organization/WebSite JSON-LD in the source", "No Organization/WebSite JSON-LD observed", 0.92],
      ["seo.hreflang", "Hreflang / markets", /rel=["']alternate["'][^>]*hreflang/i, "Hreflang alternates present (multi-market store)", "No hreflang observed (fine for a single market)", 0.8],
      ["cro.announcement_bar", "Announcement / offer bar", /announcement|free (shipping|delivery) (over|on)|% off/i, "An offer or shipping message is in the source", "Could not observe an announcement or shipping offer", 0.7],
      ["cro.search", "Site search", /\/search|name=["']q["']|predictive-search|search-form/i, "Search control in the source", "Could not observe site search", 0.75],
      ["cro.payment_icons", "Payment / express checkout signals", /shop pay|apple pay|google pay|paypal|klarna|afterpay|payment-icons/i, "Express payment signals in the source", "Could not observe express payment signals on the homepage (they may only load at checkout)", 0.7],
      ["trust.policies", "Shipping/returns policy links", /shipping[- ]?(policy|and returns)|refund[- ]?policy|returns? (policy|&|and)/i, "Policy links published", "Could not observe shipping/returns policy links", 0.8],
      ["tracking.consent", "Consent banner", /cookiebot|onetrust|consent|cookie-?banner|gdpr/i, "Consent tooling in the source (events may be consent-gated, which changes the tracking story)", "Could not observe a consent banner in the source", 0.75],
      ["tracking.tiktok", "TikTok pixel", /ttq\.|analytics\.tiktok\.com/i, "TikTok pixel in the source", "Could not observe a TikTok pixel", 0.9],
      ["tracking.pinterest", "Pinterest tag", /pintrk|s\.pinimg\.com/i, "Pinterest tag in the source", "Could not observe a Pinterest tag", 0.9],
    ]),
    obs("a11y.image_alt", "Homepage image alt text", imgs.length > 0 && noAlt / imgs.length <= 0.3, 0.9,
      imgs.length ? `${imgs.length} images, ${noAlt} without alt text, ${lazy} lazy-loaded` : "No <img> tags in the source (JavaScript-rendered)"),
    obs("speed.lazy_images", "Lazy-loaded images", imgs.length > 0 && lazy > 0, 0.8,
      imgs.length ? `${lazy} of ${imgs.length} images lazy-loaded in the source` : "No images in the source to judge"),
  ];
}

export function auditCollectionHtml(html: string, url: string) {
  const h = html ?? "";
  const products = new Set([...h.matchAll(/href=["'][^"']*\/products\/([a-z0-9][a-z0-9\-_]*)/gi)].map((m) => m[1])).size;
  const observations = [
    obs("collection.products", "Products linked on the collection page", products > 0, 0.9,
      products ? `${products} distinct product link(s) in the source` : "Could not observe product links (JavaScript-rendered grid?)"),
    ...flags(h, [
      ["collection.filters", "Filters / facets", /facet|filter|refine/i, "Filter controls in the source", "Could not observe filters — a big catalogue without them is hard to shop", 0.75],
      ["collection.sort", "Sort control", /sort[- ]?by|name=["']sort_by["']/i, "Sort control present", "Could not observe a sort control", 0.75],
      ["collection.quick_add", "Quick add", /quick[- ]?add|quick[- ]?buy|quick[- ]?shop/i, "Quick-add signals present", "Could not observe quick add", 0.7],
      ["collection.badges", "Sale / new badges", /badge|sold out|sale|new in/i, "Badge or sale signals present", "Could not observe badges", 0.65],
      ["collection.seo_text", "Collection description text", /collection[- ]?description|<h1[^>]*>[^<]+<\/h1>[\s\S]{0,600}<p[^>]*>[^<]{80,}/i, "Descriptive text near the heading", "Could not observe collection description text (thin page for search)", 0.7],
      ["collection.view_item_list", "view_item_list tracking", /view_item_list|collection_viewed|analytics\.publish/i, "A collection-view tracking event name is in the source", "Could not observe view_item_list (it may fire via a tag manager or server-side)", 0.8],
    ]),
  ];
  const pp: { id: string; text: string }[] = [];
  if (products >= 12 && !observations.find((o) => o.id === "collection.filters")?.observed)
    pp.push({ id: "pp.collection_no_filters", text: `The collection page links ${products} products, but I could not observe filters in the source, so shoppers have to scroll instead of narrowing down.` });
  if (!observations.find((o) => o.id === "collection.seo_text")?.observed)
    pp.push({ id: "pp.collection_thin_text", text: "I could not observe descriptive text on the collection page, which usually means it is a thin page for search." });
  return { url, observations, painPoints: pp.map((p) => p.text), painPointIds: pp.map((p) => p.id) };
}

/** Cart PAGE SOURCE only. No items are added, no checkout is touched, no
 *  session is created on purpose — one anonymous GET of a public page. */
export function auditCartHtml(html: string, url: string) {
  const h = html ?? "";
  const observations = flags(h, [
    ["cart.free_shipping_bar", "Free-shipping threshold bar", /free (shipping|delivery).{0,60}(away|over|threshold|progress)|progress[- ]?bar/i, "A free-shipping threshold/progress signal is in the cart source", "Could not observe a free-shipping threshold bar in the cart source", 0.75],
    ["cart.upsell", "In-cart upsell / add-ons", /you may also like|frequently bought|add[- ]?on|cart[- ]?upsell|complete (the|your) look|pairs well/i, "In-cart recommendation signals present", "Could not observe in-cart recommendations", 0.7],
    ["cart.express", "Express checkout buttons", /shop pay|apple pay|google pay|paypal|dynamic[- ]?checkout/i, "Express checkout signals in the cart source", "Could not observe express checkout in the cart source (it may render with JavaScript or only at checkout)", 0.7],
    ["cart.discount", "Discount code field", /discount|promo code|gift card/i, "Discount/gift-card signals present", "Could not observe a discount field in the cart source", 0.7],
    ["cart.returns", "Returns reassurance", /returns? within|free returns|\d+[- ]day returns|money[- ]back/i, "Returns reassurance near the cart", "Could not observe returns reassurance in the cart source", 0.75],
    ["cart.view_cart", "view_cart tracking", /view_cart|cart_viewed|analytics\.publish/i, "A cart-view tracking event name is in the source", "Could not observe view_cart (tag manager or server-side may fire it)", 0.8],
  ]);
  const pp: { id: string; text: string }[] = [];
  if (!observations.find((o) => o.id === "cart.free_shipping_bar")?.observed)
    pp.push({ id: "pp.cart_no_shipping_bar", text: "I could not observe a free-shipping threshold bar in the cart source, so the cart is not doing the easiest average-order-value job." });
  return { url, observations, painPoints: pp.map((p) => p.text), painPointIds: pp.map((p) => p.id),
    note: "Cart page source only — nothing was added to a cart and checkout was never touched." };
}

// ---- rate limit + cache -------------------------------------------------------
const hits = new Map<string, number[]>();
export function auditRateLimit(host: string, now = Date.now(), maxPerHour = 12, minGapMs = 2000) {
  const list = (hits.get(host) ?? []).filter((t) => now - t < 3600e3);
  if (list.length >= maxPerHour) return { ok: false, reason: `Rate limit: ${maxPerHour} audit fetches for ${host} in an hour is plenty. The cached result is used instead.` };
  if (list.length && now - list[list.length - 1] < minGapMs) return { ok: false, reason: `Rate limit: one audit fetch per ${minGapMs / 1000}s per store. We are a guest on their server.` };
  list.push(now); hits.set(host, list); return { ok: true };
}
export async function cachedAudit(url: string, maxAgeHours = 24) {
  const [row] = await db.select().from(auditCache).where(eq(auditCache.url, url));
  if (!row || Date.now() - +row.fetchedAt > maxAgeHours * 3600e3) return null;
  return { ...(row.result as any), cached: true, fetchedAt: row.fetchedAt };
}
export async function storeAuditCache(url: string, result: any) {
  await db.insert(auditCache).values({ url, result, fetchedAt: new Date() })
    .onConflictDoUpdate({ target: auditCache.url, set: { result, fetchedAt: new Date() } });
}

/** One same-host public page, SSRF-guarded and capped (safeFetchHttps:
 *  pinned DNS, per-hop redirect validation, streamed byte cap — the old
 *  res.text() read the whole body into memory before slicing). */
export async function fetchAuditPage(site: string, path: string) {
  const base = await assertPublicHttps(site);
  const u = new URL(path.startsWith("/") ? path : `/${path}`, base);
  if (u.hostname !== base.hostname) throw new Error("Audit pages must stay on the same store domain.");
  if (/checkout|\/cart\/add|\/account/i.test(u.pathname))
    throw new Error("MailNex never fetches checkout, add-to-cart or account pages.");
  const limit = auditRateLimit(base.hostname);
  if (!limit.ok) throw new Error(limit.reason);
  const r = await safeFetchHttps(u.toString(), { maxBytes: 2_000_000, timeoutMs: 10_000,
    headers: { "user-agent": "Mozilla/5.0 (compatible; the ownerHassanAudit/1.0; +https://example.com/audit-bot)",
      "x-audit-contact": "example.com/audit-bot", accept: "text/html" } });
  if (!r.ok) throw new Error(`${u.pathname} answered ${r.status} — skipped rather than guessed.`);
  return { html: r.text, url: r.url, responseMs: r.responseMs, headers: r.headers };
}

// ---- export ---------------------------------------------------------------------
const esc = (s: any) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
export function auditExportMarkdown(a: any, company?: string) {
  const lines = [`# Store audit — ${company ?? a.url ?? "store"}`, "",
    `- URL: ${a.url ?? "—"}`, `- Platform: ${a.platform ?? "—"}`,
    `- Audit confidence: ${a.confidence ?? "—"}`,
    `- Method: public page source only. Absence means "could not observe", never "does not have". No cart or checkout actions.`, "",
    "## What stood out", ...((a.painPoints ?? []).map((p: string, i: number) => `${i + 1}. ${p}`) || []),
    ...(a.painPoints?.length ? [] : ["Nothing claimable from the source — that is an honest result, not a gap to fill with guesses."]),
    "", "## Observations", "",
    "| Signal | Observed | Confidence | Evidence |", "|---|---|---|---|",
    ...(a.observations ?? []).map((o: any) => `| ${o.label} (\`${o.id}\`) | ${o.observed === true ? "yes" : o.observed === false ? "could not observe" : "unknown"} | ${o.confidence} | ${String(o.evidence).replace(/\|/g, "/")} |`),
    "", "Prepared by MailNex Owner · example.com · Sent with MailNex"];
  return lines.join("\n");
}
export function auditExportHtml(a: any, company?: string) {
  const rows = (a.observations ?? []).map((o: any) =>
    `<tr><td>${esc(o.label)}<br><code>${esc(o.id)}</code></td><td>${o.observed === true ? "Yes" : o.observed === false ? "Could not observe" : "Unknown"}</td><td>${esc(o.confidence)}</td><td>${esc(o.evidence)}</td></tr>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Store audit — ${esc(company ?? a.url)}</title>
<style>body{font-family:Inter,system-ui,sans-serif;color:#111827;max-width:860px;margin:40px auto;padding:0 20px;line-height:1.55}h1{letter-spacing:-.02em}table{border-collapse:collapse;width:100%;font-size:14px}td,th{border-bottom:1px solid #e5e7eb;padding:8px;text-align:left;vertical-align:top}code{color:#7257F5}@media print{body{margin:0}}</style></head>
<body><h1>Store audit — ${esc(company ?? a.url ?? "store")}</h1>
<p>${esc(a.url)} · ${esc(a.platform)} · confidence ${esc(a.confidence)}<br><em>Public page source only. Absence means “could not observe”, never “does not have”.</em></p>
<h2>What stood out</h2><ol>${(a.painPoints ?? []).map((p: string) => `<li>${esc(p)}</li>`).join("") || "<li>Nothing claimable from the source.</li>"}</ol>
<h2>Observations</h2><table><tr><th>Signal</th><th>Observed</th><th>Confidence</th><th>Evidence</th></tr>${rows}</table>
<p>Prepared by MailNex Owner · example.com · Sent with MailNex</p></body></html>`;
}
