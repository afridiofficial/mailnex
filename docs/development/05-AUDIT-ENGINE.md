# 05 — Store Audit Engine and Scoring

The audit is the product's edge: it produces **observed** facts with evidence. AI interprets them later but never adds facts.

## 1. Runner

- Package: `packages/audit`. Entry: `runAudit(company: {domain}, opts): AuditResult`.
- Playwright Chromium, headless, one browser per worker, new context per audit.
- Context: viewport 390×844 (mobile) for the behavioural run; 1366×900 for desktop screenshot.
- User agent: real Chrome UA string + header `X-Audit-Contact: example.com/audit-bot` (honest, non-breaking).
- Respect `robots.txt` (`robots-parser`): if `/` or product paths are disallowed for `*`, skip behavioural run → `audit.status=done`, `confidence ≤ 0.3`, observation `crawl.disallowed=true`.
- Rate limit: max 1 audit per domain per 24 h, max 2 concurrent audits, max 25 page loads per audit.
- Timeouts: navigation 30 s, whole audit 3 min hard cap.
- Cache: raw HTML + request log stored under `data/audits/<auditId>/` (gz), screenshots `.webp`. Retention 90 days.
- Consent banners: try known accept selectors (`#onetrust-accept-btn-handler`, `button[aria-label*="Accept"]`, Shopify `#shopify-pc__banner__btn-accept`). Record `consent.banner_present` and whether tracking fired **before** consent (observation, not used in cold email copy by default).

## 2. Audit steps

```text
1. Resolve: https://<domain> → follow redirects (max 5). Record final host. Down/4xx/5xx → audit_failed('site_unreachable').
2. Platform detect (no browser): GET home HTML + headers.
     Shopify if: 'cdn.shopify.com' in HTML OR header 'x-shopify-stage' OR 'Shopify.theme' in HTML.
     WooCommerce if: 'woocommerce' class/asset OR '/wp-content/plugins/woocommerce'.
3. Shopify catalogue (no browser):
     GET /meta.json      → name, currency, country, published_products_count (if available)
     GET /products.json?limit=250&page=1 → product count (page until <250, max 8 pages), prices → median, p25, p75
     Record 'catalog.public=false' if blocked. Never hammer: 300 ms between pages.
4. Behavioural tracking run (browser, mobile):
     context.on('request') → log {url, method, postData(trimmed 4KB), frameUrl, ts}
     a. open home, wait networkidle (max 10 s), accept consent
     b. open first in-stock product (from products.json or first /products/ link)
     c. pick first available variant; click add-to-cart:
          selectors in order: form[action*="/cart/add"] [type="submit"], button[name="add"],
          [data-add-to-cart], button:has-text("Add to cart"), button:has-text("Add to bag")
     d. wait 4 s; open /cart; click checkout button if present; stop at checkout page load (never fill forms)
5. Parse request log → tracking observations (§3).
6. PageSpeed Insights API, strategy=mobile, for home + product URL (2 calls). Field data from loadingExperience; else lab from lighthouseResult.
7. Page signals (Cheerio on stored HTML): review app, email capture app, trust badges, bundles/upsell apps, PDP image count, social links, contact email.
8. Legal form (UK only): §5.
9. Build observations[], compute audit confidence, hand to `audit_interpret` AI task for pain-point phrasing (06-AI).
```

## 3. Observation catalogue

Each observation: `{ id, value, confidence (0–1), evidence: { kind, ref } , method }`.

| ID | Value type | How detected | Base confidence |
|---|---|---|---|
| `platform.name` | `shopify`/`woocommerce`/`other` | §2 step 2 | 0.95 |
| `store.country` / `store.currency` | ISO | meta.json / prices | 0.9 |
| `catalog.product_count` | int | products.json | 0.95 |
| `catalog.price_median` | cents | products.json | 0.9 |
| `tracking.meta.pixel_ids` | string[] | `facebook.com/tr` `id=` param, `fbq('init', '...')` | 0.95 |
| `tracking.meta.duplicate_pixel` | bool | >1 distinct pixel id firing same event | 0.85 |
| `tracking.meta.page_view` | bool | `ev=PageView` seen | 0.95 |
| `tracking.meta.view_content` | bool | `ev=ViewContent` on PDP | 0.9 |
| `tracking.meta.add_to_cart` | bool | `ev=AddToCart` after click | 0.85 (0.5 if click failed) |
| `tracking.meta.initiate_checkout` | bool | `ev=InitiateCheckout` | 0.75 (checkout may be blocked) |
| `tracking.meta.event_id_present` | bool | `eid=` param on browser events (dedup → implies server events) | 0.8 |
| `tracking.meta.value_currency` | bool | `cd[value]` and `cd[currency]` present on AddToCart | 0.85 |
| `tracking.ga4.ids` | string[] | `/g/collect` `tid=G-...` | 0.95 |
| `tracking.ga4.add_to_cart` | bool | `en=add_to_cart` | 0.85 |
| `tracking.ga4.view_item` | bool | `en=view_item` | 0.9 |
| `tracking.gtm.container` | string | `gtm.js?id=GTM-` | 0.95 |
| `tracking.server_side.signals` | `observed`/`not_observed` | gtm.js or `/g/collect` served from first-party subdomain; known server-side app script hosts; `event_id` present | 0.6 when `not_observed` |
| `tracking.fires_before_consent` | bool | tracking request ts < consent click ts | 0.7 |
| `speed.mobile.lcp_ms` | int | PSI field p75 (`LARGEST_CONTENTFUL_PAINT_MS`) | 0.9 field / 0.7 lab |
| `speed.mobile.inp_ms` | int | PSI field p75 | 0.9 field only |
| `speed.mobile.cls` | float | PSI field p75 | 0.9 / 0.7 |
| `speed.source` | `field`/`lab` | PSI response | 1 |
| `speed.page_weight_kb` | int | lab `total-byte-weight` | 0.7 |
| `cro.reviews_app` | string? | script hosts (judge.me, yotpo, okendo, loox, stamped) | 0.85 |
| `cro.email_capture` | string? | klaviyo, privy, omnisend, mailchimp scripts | 0.85 |
| `cro.upsell_app` | bool | known bundle/upsell app hosts | 0.7 |
| `cro.pdp_image_count` | int | PDP gallery images | 0.7 |
| `contact.emails_found` | string[] | mailto + text on contact page | 0.8 |
| `legal.company_number` | string? | §5 | 0.9 |
| `legal.form` | enum | §5 | see §5 |
| `crawl.disallowed` | bool | robots | 1 |
| `audit.add_to_cart_click` | `ok`/`failed` | runner | 1 |

Known-host lists live in `packages/audit/src/signatures.ts` and are unit-tested against fixture HTML.

**Honesty rule in code:** observations with value `false` derived from a failed step (e.g. ATC click failed) get `confidence ≤ 0.5` and `safe_to_claim=false`. The linter refuses claims that cite observations with `safe_to_claim=false`.

## 4. Pain points

Computed in code from observations; AI only writes phrasing.

| Pain point ID | Trigger | Severity (1–5) | Offer match |
|---|---|---|---|
| `pp.meta_missing_atc` | pixel present AND `add_to_cart=false` (conf ≥ 0.8) | 5 | Tracking Fix |
| `pp.meta_missing_checkout` | pixel present AND `initiate_checkout=false` (conf ≥ 0.7) | 4 | Tracking Fix |
| `pp.meta_no_value` | ATC fires without value/currency | 4 | Tracking Fix |
| `pp.duplicate_pixel` | duplicate pixel | 3 | Tracking Fix |
| `pp.no_server_side_signals` | pixel present, no server-side signals, no event_id | 3 | Tracking Fix |
| `pp.ga4_missing_ecommerce` | GA4 present, no view_item/add_to_cart | 3 | Tracking Fix |
| `pp.slow_mobile_lcp` | field LCP p75 > 2500 (sev 3) or > 4000 (sev 4) | 3–4 | Speed/CRO |
| `pp.heavy_pages` | lab weight > 5 MB | 2 | Speed/CRO |
| `pp.no_reviews` | no review app and catalog > 20 | 2 | CRO |
| `pp.no_email_capture` | no email capture app | 2 | CRO |

Rank = `severity × min_confidence(evidence) × offer_match(1 if matches campaign offer else 0.4)`. Keep top 3. Each pain point stores `evidence_refs` (observation IDs).

## 5. UK legal form

```ts
const CO_NO = /(?:company|registered|reg\.?)\s*(?:no\.?|number|num\.?)?\s*[:#]?\s*((?:SC|NI|OC|SO|NC|R0)?\d{6,8})/i;
```

1. Search footer + `/policies/terms-of-service`, `/policies/privacy-policy`, `/pages/contact`, `/pages/about` for `CO_NO`, "Registered in England", "Ltd", "Limited", "LLP".
2. If a number is found → normalise to 8 chars (left-pad digits with 0) → `GET https://api.company-information.service.gov.uk/company/{n}` (HTTP Basic, API key as username).
   - `company_status !== 'active'` → `legal.form='other'`, lead rejected `company_not_active`.
   - `type` in `ltd`, `plc`, `private-limited-*`, `private-unlimited` → `limited` (conf 0.95); `llp` → `llp` (0.95).
3. No number but text "Ltd"/"Limited" with a company name → Companies House search `q=<name>`; exactly one active exact-name match → `limited` (conf 0.7) → **review queue**, not auto-send.
4. Nothing → `unknown` → review queue task `legal_form_review`.
5. Text like "sole trader", "trading as" with a person's name → `sole_trader` → blocked for UK.

Cache Companies House responses 30 days. Rate limit: Companies House allows 600 requests / 5 min; client throttles to 1 req/s.

## 6. Lead scoring

Pure function `core/scoring.ts → score(lead, company, audit, settings) → { score, reasons[] }`. Points are configurable in `scoring_rules` settings; defaults:

| Rule | Points |
|---|---|
| Platform Shopify | +15 (Woo +8, other 0) |
| Meta pixel present (store likely runs ads) | +10 |
| Top pain point severity | sev × 4 (max +20) |
| Catalogue 20–2,000 products | +8 |
| Median price ≥ 25 (GBP/USD/EUR) | +6 |
| Email capture app present (marketing maturity) | +3 |
| Reviews app present | +2 |
| Contact is named person with founder/owner/CEO/marketing/ecommerce title | +10 |
| Contact is named person, other title | +6 |
| Role address (info@, hello@, shop@) | +3 |
| UK `legal.form` limited/llp | +5 |
| Field speed data available (bigger traffic) | +4 |
| Audit confidence < 0.5 | −15 |
| Catalogue < 5 products | −10 |
| Country not allowed / suppressed / legal form sole_trader | reject (no score) |

Clamp 0–100. `reasons` = list of `{rule, points, detail}` shown in UI.

Segments are auto-created as `top_pain_point × score band (60–74, 75–89, 90+)`.

## 7. Audit confidence

```text
audit_confidence = mean(confidence of observations used by the top 3 pain points)
                   × (0.6 if audit.add_to_cart_click = failed else 1)
                   × (0.5 if crawl.disallowed else 1)
```

## 8. Output shape (stored in `audits`)

```json
{
  "platform": "shopify",
  "confidence": 0.86,
  "observations": [
    {"id":"tracking.meta.pixel_ids","value":["123456789"],"confidence":0.95,"evidence":{"kind":"request","ref":"req#14"},"safe_to_claim":true},
    {"id":"tracking.meta.add_to_cart","value":false,"confidence":0.85,"evidence":{"kind":"request_log","ref":"log.json.gz"},"safe_to_claim":true},
    {"id":"speed.mobile.lcp_ms","value":4300,"confidence":0.9,"evidence":{"kind":"psi","ref":"psi-home.json"},"safe_to_claim":true}
  ],
  "pain_points": [
    {"id":"pp.meta_missing_atc","rank":1,"severity":5,"evidence_refs":["tracking.meta.pixel_ids","tracking.meta.add_to_cart"],
     "safe_phrasing":"I added a product to the cart and your Meta pixel didn't send an AddToCart event."}
  ]
}
```

## 9. Re-audit rules

- Before first send if audit older than 30 days.
- On any reply (to keep the audit page current).
- On recycle (90 days after finish).
- Never more than once per 24 h per domain.
