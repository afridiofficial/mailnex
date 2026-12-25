// Store audit, fetch + regex core (05-AUDIT-ENGINE, minus Playwright: RAM is tight and
// a homepage's source already proves most of what we claim in an email).
//
// HONESTY RULE, in code: page source can prove something IS there; it can rarely prove
// something is NOT there (tag managers, consent gates and server-side events all hide
// things). So negative observations carry lower confidence and every pain point is
// phrased "I could not observe X in the page source" — never "you don't have X".
// AI may rephrase these later; it may never add a fact that is not an observation here.

import { isPrivateHost, safeFetchHttps } from "./safe-fetch.ts";
export { isPrivateHost };

export interface Observation { id: string; label: string; observed: boolean | null; confidence: number; evidence: string }
export interface AuditResult {
  url: string; platform: string; observations: Observation[];
  painPoints: string[]; painPointIds: string[]; confidence: number;
  speed: { htmlBytes: number; scripts: number; images: number; score: number };
  title?: string; demo?: boolean;
}

export const SIGNATURES = {
  shopify: /cdn\.shopify\.com|Shopify\.theme|shopify-section|myshopify\.com|\/cdn\/shop\//i,
  woocommerce: /woocommerce|wp-content\/plugins\/woocommerce|wc-ajax/i,
  wordpress: /wp-content\/|wp-includes\/|wp-json/i,
  wix: /static\.parastorage\.com|wixstatic/i,
  squarespace: /static1\.squarespace\.com|squarespace\.com\/universal/i,
  metaPixel: /fbq\s*\(\s*['"]init['"]|connect\.facebook\.net|facebook\.com\/tr\?|fbevents\.js/i,
  ga4: /gtag\s*\(\s*['"]config['"]\s*,\s*['"]G-[A-Z0-9]+|googletagmanager\.com\/gtag\/js\?id=G-|\/g\/collect\?/i,
  gtm: /googletagmanager\.com\/gtm\.js\?id=GTM-|GTM-[A-Z0-9]{4,}/,
  // Server-side signals visible in source: event_id dedup, first-party tagging paths,
  // known server-side / CAPI app hosts. Absence proves nothing — confidence says so.
  serverSide: /event_id|eventID|\/g\/collect|\bsgtm\.|\btagging\.|stape\.io|elevar|datafeedwatch|conversions?-api|capi[-_]|server[-_ ]?side/i,
  reviews: /judge\.me|judgeme|yotpo|okendo|loox\.io|stamped\.io|trustpilot|reviews\.io|growave|ali-?reviews|spr-badge|shopify-product-reviews/i,
  emailCapture: /klaviyo|privy\.com|omnisend|mailchimp|list-manage|drip\.com|sendlane|justuno|optinmonster|popup|newsletter|subscribe|email.*(10%|discount|off)/i,
  upsell: /rebuy|bold-?upsell|vital-?upsell|frequently bought|bundle|buy more|volume discount|in-cart upsell|one click upsell|zipify|wiser|also bought/i,
  subscriptions: /rechargeapps|skio\.com|appstle|seal subscriptions|subscribe & save/i,
  chat: /gorgias|tidio|intercom|drift\.com|crisp\.chat|shopify inbox|zendeskgarden|zdassets/i,
  analytics: /hotjar|clarity\.ms|fullstory|mixpanel|segment\.com\/analytics|triplewhale|northbeam/i,
};

const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;
const clip = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 160);

export function auditHtml(html: string, url: string): AuditResult {
  const h = html ?? "";
  const platform = SIGNATURES.shopify.test(h) ? "shopify"
    : SIGNATURES.woocommerce.test(h) ? "woocommerce"
    : SIGNATURES.wordpress.test(h) ? "wordpress"
    : SIGNATURES.wix.test(h) ? "wix"
    : SIGNATURES.squarespace.test(h) ? "squarespace" : "other";
  const title = clip(h.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] ?? "") || undefined;
  const scripts = count(h, /<script[\s>]/gi);
  const images = count(h, /<img[\s>]/gi);
  const htmlBytes = Buffer.byteLength(h, "utf8");
  const productLinks = new Set([...h.matchAll(/href=["'][^"']*?\/(?:products?|shop|collections?)\/([a-z0-9][a-z0-9\-_]*)/gi)].map((m) => m[1].toLowerCase())).size;
  const pixelIds = new Set([...h.matchAll(/fbq\s*\(\s*['"]init['"]\s*,\s*['"](\d{6,})['"]/gi)].map((m) => m[1]));
  const emails = new Set([...h.matchAll(/mailto:([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})/gi)].map((m) => m[1].toLowerCase()));

  const obs: Observation[] = [];
  const add = (id: string, label: string, observed: boolean | null, confidence: number, evidence: string) =>
    obs.push({ id, label, observed, confidence, evidence });
  const seen = (re: RegExp) => clip(h.match(re)?.[0] ?? "");

  add("platform.name", `Platform: ${platform}`, platform !== "other", platform === "other" ? 0.5 : 0.95,
    platform === "other" ? "No Shopify / WooCommerce / WordPress / Wix / Squarespace signature in the page source" : `Signature in page source: ${seen(SIGNATURES[platform as keyof typeof SIGNATURES] ?? /./)}`);
  const flag = (id: string, label: string, re: RegExp, yes = 0.92, no = 0.65) => {
    const found = re.test(h);
    add(id, label, found, found ? yes : no, found ? `Found in page source: ${seen(re)}` : "Not observed in the homepage source (it may load later, behind consent, or via a tag manager)");
    return found;
  };
  const pixel = flag("tracking.meta.pixel", "Meta pixel", SIGNATURES.metaPixel, 0.95, 0.6);
  if (pixelIds.size > 1) add("tracking.meta.duplicate_pixel", "More than one Meta pixel ID", true, 0.85, `${pixelIds.size} distinct pixel IDs initialised in the source`);
  const ga4 = flag("tracking.ga4", "Google Analytics 4", SIGNATURES.ga4, 0.95, 0.6);
  flag("tracking.gtm", "Google Tag Manager", SIGNATURES.gtm, 0.95, 0.7);
  const serverSide = SIGNATURES.serverSide.test(h) && (pixel || ga4);
  add("tracking.server_side.signals", "Server-side tracking signals (CAPI / event_id / first-party tagging)", serverSide, serverSide ? 0.7 : 0.6,
    serverSide ? `Signal in page source: ${seen(SIGNATURES.serverSide)}` : "No event_id, first-party tagging path or known server-side app observed in the source. Server events are invisible from outside, so this is a question to ask, not a fact to assert");
  const reviews = flag("cro.reviews_app", "Reviews app", SIGNATURES.reviews, 0.88, 0.7);
  const capture = flag("cro.email_capture", "Email capture / newsletter", SIGNATURES.emailCapture, 0.85, 0.7);
  const upsell = flag("cro.upsell_app", "Bundles or upsell", SIGNATURES.upsell, 0.75, 0.6);
  flag("cro.subscriptions", "Subscriptions", SIGNATURES.subscriptions, 0.85, 0.7);
  flag("cro.chat", "Live chat / helpdesk", SIGNATURES.chat, 0.88, 0.75);
  add("catalog.product_links", "Product / collection links on the homepage", productLinks > 0, productLinks > 0 ? 0.9 : 0.6,
    productLinks ? `${productLinks} distinct product or collection link(s) on the homepage` : "No /products/, /shop/ or /collections/ links observed on the homepage");
  const viewport = /<meta[^>]+name=["']viewport["']/i.test(h);
  add("site.viewport", "Mobile viewport tag", viewport, 0.98, viewport ? "Viewport meta tag present" : "No viewport meta tag — phones will render the desktop layout");
  add("contact.email_on_page", "Contact email on the page", emails.size > 0, emails.size ? 0.9 : 0.6,
    emails.size ? `${emails.size} mailto address(es) published on the page` : "No mailto address observed on the homepage");
  const heavy = htmlBytes > 600_000 || scripts > 45;
  add("speed.page_weight", "Homepage weight", heavy, 0.8,
    `Homepage HTML is ${Math.round(htmlBytes / 1024)} KB with ${scripts} script tags and ${images} images (source only, not a lab speed test)`);

  // Pain points: computed in code from observations only, top 3 by severity x confidence.
  const conf = (id: string) => obs.find((o) => o.id === id)?.confidence ?? 0.6;
  const candidates: { id: string; severity: number; refs: string[]; text: string }[] = [];
  const store = ["shopify", "woocommerce"].includes(platform);
  if (pixelIds.size > 1) candidates.push({ id: "pp.duplicate_pixel", severity: 4, refs: ["tracking.meta.duplicate_pixel"], text: `I could see ${pixelIds.size} different Meta pixel IDs initialised in the page source, which usually means events get counted twice or split across accounts.` });
  if (store && !pixel) candidates.push({ id: "pp.no_meta_pixel_observed", severity: 4, refs: ["tracking.meta.pixel"], text: "I could not observe a Meta pixel in the page source, so if you are running Meta ads they may be optimising on very little signal." });
  if (pixel && !serverSide) candidates.push({ id: "pp.no_server_side_signals", severity: 4, refs: ["tracking.meta.pixel", "tracking.server_side.signals"], text: "Your Meta pixel is in the page source, but I could not observe server-side signals there (no event_id for deduplication, no first-party tagging path), so browser blocking and iOS limits are probably eating some of your events." });
  if (store && !ga4) candidates.push({ id: "pp.no_ga4_observed", severity: 3, refs: ["tracking.ga4"], text: "I could not observe GA4 in the page source, which makes it hard to trust any channel or product number." });
  if (!viewport) candidates.push({ id: "pp.not_mobile_ready", severity: 4, refs: ["site.viewport"], text: "I could not observe a mobile viewport tag in the page source, so phones are likely getting the desktop layout." });
  if (heavy) candidates.push({ id: "pp.heavy_pages", severity: 3, refs: ["speed.page_weight"], text: `The homepage source alone is ${Math.round(htmlBytes / 1024)} KB with ${scripts} script tags, which is heavy before a single image loads.` });
  if (store && !reviews) candidates.push({ id: "pp.no_reviews_observed", severity: 2, refs: ["cro.reviews_app"], text: "I could not observe a reviews app in the page source, so product pages may be asking for the sale without social proof." });
  if (store && !capture) candidates.push({ id: "pp.no_email_capture_observed", severity: 2, refs: ["cro.email_capture"], text: "I could not observe email capture in the page source, so paid visitors who do not buy today are probably gone for good." });
  if (store && !upsell) candidates.push({ id: "pp.no_upsell_observed", severity: 2, refs: ["cro.upsell_app"], text: "I could not observe bundles or an in-cart upsell in the page source, so average order value is doing no work for you yet." });
  if (store && productLinks === 0) candidates.push({ id: "pp.no_product_links_observed", severity: 2, refs: ["catalog.product_links"], text: "I could not observe product or collection links on the homepage, so a new visitor has to go hunting before they can buy." });

  const top = candidates
    .map((c) => ({ ...c, rank: c.severity * Math.min(...c.refs.map(conf)) }))
    .sort((a, b) => b.rank - a.rank)
    .slice(0, 3);
  const used = top.flatMap((c) => c.refs);
  const confidence = h.length < 500 ? 0.25
    : used.length ? Math.min(0.95, used.reduce((s, id) => s + conf(id), 0) / used.length)
    : platform === "other" ? 0.45 : 0.7;
  // Source-weight heuristic, labelled as such everywhere it is shown. Not Lighthouse.
  const score = Math.max(5, Math.min(100, Math.round(100 - Math.min(45, htmlBytes / 25_000) - Math.min(35, scripts * 0.7) - Math.min(15, images * 0.25))));

  return {
    url, platform, observations: obs, title,
    painPoints: top.map((c) => c.text), painPointIds: top.map((c) => c.id),
    confidence: Number(confidence.toFixed(2)),
    speed: { htmlBytes, scripts, images, score },
  };
}

/**
 * Fetch one homepage and audit it. Stage 4: safeFetchHttps — https only,
 * DNS resolved once and pinned (no rebinding), redirects re-validated per
 * hop BEFORE the request is made (the old code checked the final host after
 * fetch had already followed the redirect), 2 MB cap, honest user agent.
 * One page, no crawling, no form filling, no cart clicks.
 */
export async function fetchAudit(url: string, opts: { timeoutMs?: number; maxBytes?: number } = {}): Promise<AuditResult> {
  const res = await safeFetchHttps(url, {
    timeoutMs: opts.timeoutMs ?? 10_000, maxBytes: opts.maxBytes ?? 2_000_000,
    headers: {
      "user-agent": "Mozilla/5.0 (compatible; the ownerHassanAudit/1.0; +https://example.com/audit-bot)",
      "x-audit-contact": "example.com/audit-bot",
      accept: "text/html,application/xhtml+xml",
    },
  });
  const host = new URL(res.url).hostname;
  if (!res.ok) throw new Error(`${host} answered ${res.status} — audit skipped rather than guessed.`);
  if (!/text\/html|application\/xhtml/i.test(res.header("content-type") ?? "text/html"))
    throw new Error(`${host} did not return an HTML page.`);
  if (!res.text) throw new Error(`${host} returned an empty page.`);
  return auditHtml(res.text, res.url);
}

/** Lead score 0–100 with plain reasons (05 §6). Score line 60: below it, no autopilot. */
export const SCORE_LINE = 60;
export function scoreLead(input: { audit?: AuditResult | null; country?: string | null; title?: string | null; industry?: string | null; hasWebsite?: boolean }): { score: number; reasons: string[]; aboveLine: boolean } {
  const a = input.audit;
  const reasons: string[] = [];
  let score = 0;
  const add = (pts: number, why: string) => { score += pts; reasons.push(`${pts >= 0 ? "+" : ""}${pts} ${why}`); };
  const observed = (id: string) => a?.observations.find((o) => o.id === id)?.observed === true;

  if (input.hasWebsite ?? Boolean(a)) add(5, "has a real website to audit");
  else add(-20, "no website, so there is nothing honest to personalise with");
  if (a?.platform === "shopify") add(18, "Shopify store (exactly the owner's work)");
  else if (a?.platform === "woocommerce") add(12, "WooCommerce store");
  else if (a) add(2, `platform is ${a.platform}, outside the Shopify/Woo sweet spot`);
  if (observed("tracking.meta.pixel")) add(10, "Meta pixel observed, so they probably spend on ads");
  if (a?.painPoints.length) add(Math.min(20, 8 + a.painPoints.length * 4), `${a.painPoints.length} observed pain point(s) to lead with`);
  if (observed("catalog.product_links")) add(8, "products or collections linked from the homepage");
  if (observed("cro.email_capture")) add(3, "email marketing already running (mature store)");
  if (observed("cro.reviews_app")) add(2, "reviews app running");
  if (a && a.confidence < 0.5) add(-15, `audit confidence only ${a.confidence.toFixed(2)} — too shaky to claim much`);
  const country = (input.country ?? "").trim().toUpperCase().replace(/^UK$/, "GB");
  if (["US", "GB"].includes(country)) add(10, `${country} — the first two markets`);
  else if (country) add(3, `${country} — allowed only if the owner widened the country list`);
  else add(-5, "country unknown");
  const t = (input.title ?? "").toLowerCase();
  if (/founder|owner|ceo|director|head of|e-?commerce|marketing|growth|digital/.test(t)) add(10, `decision-maker title (${input.title})`);
  else if (t) add(5, `named person (${input.title})`);
  if (/fashion|beauty|apparel|clothing|cosmetic|skincare|lifestyle|jewel|footwear|accessor/i.test(input.industry ?? "")) add(8, `${input.industry} — the owner's niche`);
  score = Math.max(0, Math.min(100, Math.round(score)));
  reasons.push(score >= SCORE_LINE ? `Score ${score} is above the ${SCORE_LINE} line.` : `Score ${score} is below the ${SCORE_LINE} line — review or skip, no autopilot.`);
  return { score, reasons, aboveLine: score >= SCORE_LINE };
}
