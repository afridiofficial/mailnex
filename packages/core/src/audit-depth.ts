// Audit depth (S1-9+, 05-AUDIT-ENGINE) within this VM's RAM: no Playwright.
// Shopify's public /products.json catalogue, one product page's source, and
// response basics. Same honesty rule as audit.ts — source proves presence,
// absence is "could not observe" at lower confidence, every observation has
// evidence, and AI may only rephrase these. SSRF guards are the same ones:
// https only, private/loopback/reserved refused, resolved IPs checked,
// final redirect host re-checked, timeout + size caps, honest user agent.
// In this environment it runs on fixtures and example.com read-only only;
// prospect stores unlock with the owner's uploaded list in pilot.

import { resolvePublicHttps, safeFetchHttps } from "./safe-fetch.ts";
import { SIGNATURES, type AuditResult, type Observation } from "./audit.ts";

const obs = (id: string, label: string, observed: boolean | null, confidence: number, evidence: string): Observation =>
  ({ id, label, observed, confidence, evidence });
const money = (n: number) => `$${n.toFixed(n >= 100 ? 0 : 2)}`;

export interface CatalogueSignals {
  productCount: number; variantCount: number; priceMin: number | null; priceMax: number | null;
  priceMedian: number | null; soldOutShare: number | null; vendors: string[]; productTypes: string[];
  newestProductAt: string | null; observations: Observation[];
}

/** Shopify /products.json (public catalogue feed). Accepts the raw parsed JSON
 *  or a bare products array. Prices are the store's own currency units as
 *  published; we label them $ only in evidence text where the feed gives no
 *  currency — callers must not claim a currency the feed did not state. */
export function analyzeProductsJson(json: any, opts: { now?: Date } = {}): CatalogueSignals {
  const products: any[] = Array.isArray(json) ? json : Array.isArray(json?.products) ? json.products : [];
  const variants = products.flatMap((p) => Array.isArray(p?.variants) ? p.variants : []);
  const prices = variants.map((v) => Number(v?.price)).filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  const median = prices.length ? prices[Math.floor(prices.length / 2)] : null;
  const soldOut = variants.length ? variants.filter((v) => v?.available === false).length / variants.length : null;
  const uniq = (xs: any[]) => [...new Set(xs.map((x) => String(x ?? "").trim()).filter(Boolean))].slice(0, 12);
  const dates = products.map((p) => Date.parse(p?.published_at ?? p?.created_at ?? "")).filter(Number.isFinite);
  const newest = dates.length ? new Date(Math.max(...dates)).toISOString() : null;
  const now = opts.now ?? new Date();
  const o: Observation[] = [];
  o.push(obs("catalog.products_json", "Public products.json catalogue", products.length > 0, products.length ? 0.98 : 0.6,
    products.length ? `${products.length} product(s) and ${variants.length} variant(s) in the public catalogue feed` : "The catalogue feed returned no products (empty store, password page, or the feed is off)"));
  if (median != null) o.push(obs("catalog.price_band", "Price band", true, 0.95,
    `Variant prices run ${money(prices[0])}–${money(prices[prices.length - 1])}, median ${money(median)} (currency as published by the store)`));
  if (soldOut != null) o.push(obs("catalog.sold_out_share", "Sold-out variants", soldOut > 0.25, 0.92,
    `${Math.round(soldOut * 100)}% of variants are unavailable in the feed${soldOut > 0.25 ? " — a lot of the catalogue cannot be bought right now" : ""}`));
  if (newest) {
    const days = Math.floor((+now - Date.parse(newest)) / 86400e3);
    o.push(obs("catalog.recent_activity", "Recent catalogue activity", days <= 90, 0.85,
      days <= 90 ? `Newest product published ${days} day(s) ago — the store is actively trading` : `Newest product in the feed is ${days} days old, which can mean a quiet or seasonal store`));
  }
  const noImages = products.filter((p) => !Array.isArray(p?.images) || !p.images.length).length;
  if (products.length) o.push(obs("catalog.product_images", "Products with images", noImages === 0, 0.95,
    noImages ? `${noImages} of ${products.length} products have no image in the feed` : "Every product in the feed has at least one image"));
  const thin = products.filter((p) => String(p?.body_html ?? "").replace(/<[^>]+>/g, " ").trim().split(/\s+/).filter(Boolean).length < 25).length;
  if (products.length) o.push(obs("catalog.descriptions", "Product descriptions", thin / products.length < 0.5, 0.88,
    `${thin} of ${products.length} products have under 25 words of description`));
  return { productCount: products.length, variantCount: variants.length,
    priceMin: prices[0] ?? null, priceMax: prices[prices.length - 1] ?? null, priceMedian: median,
    soldOutShare: soldOut == null ? null : Number(soldOut.toFixed(3)),
    vendors: uniq(products.map((p) => p?.vendor)), productTypes: uniq(products.map((p) => p?.product_type)),
    newestProductAt: newest, observations: o };
}

/** One product page (PDP) from source. No cart clicks, no form fills — reading. */
export function auditPdpHtml(html: string, url: string): { url: string; observations: Observation[]; painPoints: string[]; painPointIds: string[] } {
  const h = html ?? ""; const o: Observation[] = [];
  const flag = (id: string, label: string, re: RegExp, yes: string, no: string, conf = 0.85) => {
    const found = re.test(h); o.push(obs(id, label, found, found ? conf : 0.65, found ? yes : no)); return found; };
  const atc = flag("pdp.add_to_cart", "Add-to-cart control", /add to cart|add to bag|name=["']add["']|\/cart\/add|product-form/i,
    "Add-to-cart form/control in the product page source", "Could not observe an add-to-cart control in the source (it may render with JavaScript)");
  const price = flag("pdp.price", "Visible price", /(?:\$|£|€)\s?\d|["']price["']\s*[:=]|itemprop=["']price["']/i,
    "A price is present in the product page source", "Could not observe a price in the source");
  const schema = flag("pdp.product_schema", "Product structured data", /"@type"\s*:\s*"Product"/i,
    "Product JSON-LD in the source (search and shopping feeds can read it)", "No Product JSON-LD observed — Google has to guess the price and availability", 0.92);
  const reviews = flag("pdp.reviews", "Reviews on the product page", new RegExp(SIGNATURES.reviews.source + "|aggregateRating|★|stars?\\b", "i"),
    "Reviews or ratings signals on the product page", "Could not observe reviews on the product page, where the buying decision happens");
  const shipping = flag("pdp.shipping_returns", "Shipping / returns promise", /free (?:shipping|delivery|returns)|shipping (?:&|and) returns|returns? within|30[- ]day|60[- ]day|delivery in/i,
    "Shipping or returns promise near the product", "Could not observe a shipping/returns promise on the product page — that question is left to checkout");
  const variants = flag("pdp.variants", "Variant picker", /variant|size|shade|colour|color|select[^>]+name=["']id["']/i,
    "Variant/size selection in the source", "No variant picker observed (fine for a single-variant product)", 0.7);
  flag("pdp.subscriptions", "Subscribe & save", SIGNATURES.subscriptions,
    "Subscription option on the product page", "No subscription option observed", 0.8);
  flag("pdp.upsell", "Bundle / frequently bought", SIGNATURES.upsell,
    "Bundle or upsell signals on the product page", "Could not observe a bundle or frequently-bought block", 0.7);
  const imgs = [...h.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]);
  const noAlt = imgs.filter((t) => !/alt=["'][^"']+["']/i.test(t)).length;
  o.push(obs("pdp.images_alt", "Product image alt text", imgs.length > 0 && noAlt === 0, 0.9,
    imgs.length ? `${imgs.length} image(s), ${noAlt} without alt text` : "No <img> tags in the source (images may be JavaScript-rendered)"));
  flag("pdp.view_item", "view_item / ViewContent tracking", /view_item|ViewContent|product_viewed|analytics\.publish/i,
    "A product-view tracking event name is in the source", "Could not observe view_item/ViewContent in the source (it may fire via a tag manager or server-side)", 0.8);

  const pp: { id: string; text: string }[] = [];
  if (!schema) pp.push({ id: "pp.pdp_no_product_schema", text: "I could not observe Product structured data on the product page, so Google and shopping feeds are guessing at your price and stock." });
  if (!reviews) pp.push({ id: "pp.pdp_no_reviews", text: "I could not observe reviews on the product page itself, which is exactly where a new visitor decides whether to trust you." });
  if (!shipping) pp.push({ id: "pp.pdp_no_shipping_promise", text: "I could not observe a shipping or returns promise on the product page, so the two questions every first buyer asks are left until checkout." });
  if (atc && !price) pp.push({ id: "pp.pdp_price_not_in_source", text: "The add-to-cart is in the source but I could not observe the price there, which usually means it renders late." });
  if (imgs.length && noAlt / imgs.length > 0.5) pp.push({ id: "pp.pdp_missing_alt", text: `Most product images I could see (${noAlt} of ${imgs.length}) have no alt text, which costs you image search and accessibility.` });
  void variants;
  return { url, observations: o, painPoints: pp.slice(0, 3).map((p) => p.text), painPointIds: pp.slice(0, 3).map((p) => p.id) };
}

/** Speed BASICS from one fetch — labelled as such. Not Lighthouse, not PSI,
 *  and the evidence says so, so an email can never dress it up as a lab score. */
export function speedBasics(input: { responseMs?: number; htmlBytes: number; scripts: number; images: number; headers?: Record<string, string> }): Observation[] {
  const o: Observation[] = []; const hd = Object.fromEntries(Object.entries(input.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  if (input.responseMs != null) o.push(obs("speed.response_ms", "Homepage response time (one fetch)", input.responseMs < 1500, 0.6,
    `One fetch from our server took ${Math.round(input.responseMs)} ms. A single sample, not a lab speed test — useful as a question, not a verdict`));
  o.push(obs("speed.compression", "Compressed HTML", /gzip|br|deflate/i.test(hd["content-encoding"] ?? ""), hd["content-encoding"] ? 0.9 : 0.55,
    hd["content-encoding"] ? `content-encoding: ${hd["content-encoding"]}` : "No content-encoding header observed on this fetch"));
  o.push(obs("speed.cache_headers", "Cache headers", !!hd["cache-control"], 0.8,
    hd["cache-control"] ? `cache-control: ${hd["cache-control"].slice(0, 90)}` : "No cache-control header observed"));
  o.push(obs("speed.script_weight", "Script count", input.scripts <= 45, 0.85,
    `${input.scripts} script tags and ${input.images} images in ${Math.round(input.htmlBytes / 1024)} KB of HTML (source count; every app adds its own)`));
  return o;
}

export function mergeAuditDepth(base: AuditResult, extra: { catalogue?: CatalogueSignals | null; pdp?: ReturnType<typeof auditPdpHtml> | null; speed?: Observation[] }): AuditResult & { catalogue?: CatalogueSignals | null; pdpUrl?: string } {
  const seen = new Set(base.observations.map((x) => x.id));
  const add = [...(extra.catalogue?.observations ?? []), ...(extra.pdp?.observations ?? []), ...(extra.speed ?? [])]
    .filter((x) => !seen.has(x.id));
  const pain = [...base.painPoints]; const ids = [...base.painPointIds];
  for (const [i, id] of (extra.pdp?.painPointIds ?? []).entries())
    if (pain.length < 4 && !ids.includes(id)) { pain.push(extra.pdp!.painPoints[i]); ids.push(id); }
  return { ...base, observations: [...base.observations, ...add], painPoints: pain, painPointIds: ids,
    catalogue: extra.catalogue ?? null, pdpUrl: extra.pdp?.url };
}

async function assertPublicHttps(raw: string): Promise<URL> {
  return (await resolvePublicHttps(raw)).url;
}
async function fetchCapped(u: URL, accept: string, maxBytes = 2_000_000, timeoutMs = 10_000) {
  const r = await safeFetchHttps(u.toString(), { maxBytes, timeoutMs,
    headers: { "user-agent": "Mozilla/5.0 (compatible; the ownerHassanAudit/1.0; +https://example.com/audit-bot)",
      "x-audit-contact": "example.com/audit-bot", accept } });
  return { res: { ok: r.ok, status: r.status, url: r.url }, text: r.text,
    responseMs: r.responseMs, headers: r.headers };
}

/** Public catalogue only, one request, limit=250 (Shopify's own page size).
 *  A 404/password store returns null with a reason instead of pretending. */
export async function fetchProductsJson(site: string): Promise<{ catalogue: CatalogueSignals | null; note: string; responseMs?: number }> {
  const base = await assertPublicHttps(site);
  const u = new URL("/products.json?limit=250", base);
  const { res, text, responseMs } = await fetchCapped(u, "application/json");
  if (!res.ok) return { catalogue: null, responseMs, note: `${base.hostname}/products.json answered ${res.status} (not Shopify, password-protected, or the feed is off). No catalogue claims will be made.` };
  let json: any; try { json = JSON.parse(text); } catch { return { catalogue: null, responseMs, note: "products.json did not return JSON. No catalogue claims will be made." }; }
  return { catalogue: analyzeProductsJson(json), responseMs, note: "Public Shopify catalogue feed, one read-only request." };
}

export async function fetchPdp(site: string, handleOrPath: string) {
  const base = await assertPublicHttps(site);
  const path = handleOrPath.startsWith("/") ? handleOrPath : `/products/${handleOrPath.replace(/[^a-z0-9-_]/gi, "")}`;
  const u = new URL(path, base);
  if (u.hostname !== base.hostname) throw new Error("Product page must be on the same store domain.");
  const { res, text, responseMs, headers } = await fetchCapped(u, "text/html");
  if (!res.ok) throw new Error(`${u.pathname} answered ${res.status} — PDP audit skipped rather than guessed.`);
  return { pdp: auditPdpHtml(text, res.url), responseMs, headers, htmlBytes: Buffer.byteLength(text) };
}
export { assertPublicHttps };
