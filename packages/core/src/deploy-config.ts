// Wave 8 deployment facts, pure (no I/O): which public URL may appear in a
// real inbox, and whose forwarded headers the API may believe.
//
// WHY THIS FILE EXISTS — the bug it closes: the worker hard-coded
// `http://127.0.0.1:54000/api/public/unsubscribe/<token>` into
// List-Unsubscribe and the body. In Mailpit that is correct and clickable.
// In pilot it would have shipped a dead one-click unsubscribe to every
// prospect: a deliverability and compliance failure that no dashboard
// would have shown, because the send itself "succeeded".
//
// ROUTING TRUTH the URL choice rests on (checked against the code and the
// shipped proxy configs, 12 Dec 2026 — if either changes, re-check here):
//   - The endpoint is GET/POST /api/public/unsubscribe/:token on the API
//     (apps/api/src/phase.ts). POST is the RFC 8058 one-click; GET renders
//     the confirmation page (scanners prefetch GETs, so GET alone must
//     never be the whole story — phase.ts owns that behaviour).
//   - TRACKING host (deploy/Caddyfile tracking block, nginx equivalent):
//     `/t/* /api/public/unsubscribe/*` -> API directly, 404 for everything
//     else. So https://t.outreach-domain.com/api/public/unsubscribe/<token>
//     is reachable, and the dashboard is not discoverable from an inbox.
//   - APP/WEB host: Caddy sends /t/* and /health to the API and the rest to
//     Next, and Next rewrites /api/:path* to the API server-side
//     (apps/web/next.config.mjs). So the same path works on the web host.
// Both bases therefore serve BOTH /t/* and the unsubscribe ENDPOINT, which
// is why one resolved "mail public base" can carry the pixel, the click
// links and the List-Unsubscribe header. The tracking host is preferred for
// those: it is the hostname scanners and blocklists see, it should sit under
// the outreach domain, and it can be retired without moving the login.
//
//   - The HUMAN link in the body is a different URL and a second bug this
//     wave closed. It used to be the API endpoint, whose GET deliberately
//     does NOT unsubscribe (scanners prefetch GETs) and answers JSON saying
//     "You will not be emailed again" while unsubscribed:false — a person
//     who clicked it was told they were out and was not. The human page is
//     Next's /u/<token> (a button that POSTs), and the tracking host 404s
//     /u by design. So real mail needs a WEB base as well as a mail base,
//     and pilot/live refuse without one even when tracking is perfect.
//
// What must NEVER be used outside demo, and why the old fallbacks were
// unsafe: API_URL is `http://api:54000` inside docker-compose.prod.yml and
// loopback locally; WEB_BASE_URL unset used to mean 127.0.0.1:53000. An
// internal name in an inbox is worse than no send, so pilot/live refuse.

export type MailMode = "demo" | "pilot" | "live";

export interface MailBaseSettings {
  trackingBaseUrl?: string | null;
  webBaseUrl?: string | null;
}

export type MailBaseSource =
  | "TRACKING_BASE_URL" | "settings.trackingBaseUrl"
  | "WEB_BASE_URL" | "settings.webBaseUrl"
  | "PUBLIC_URL" | "PUBLIC_BASE_URL" | "demo_loopback";

export interface MailBaseResult {
  /** Base for the List-Unsubscribe header, pixel and clicks (tracking host
   *  when usable, else the web host). Null when real mail must refuse. */
  base: string | null;
  source: MailBaseSource | null;
  /** Base for pages a human opens: /u/<token>, /a/<token>, /book. Never the
   *  tracking host, which 404s everything except /t/* and the endpoint. */
  webBase: string | null;
  webSource: MailBaseSource | null;
  /** Plain-English refusal for the send gate; null when base is usable. */
  problem: string | null;
  /** Configured values that were present but unusable (never silently dropped). */
  skipped: { source: MailBaseSource; value: string; reason: string }[];
  demo: boolean;
}

const strip = (s: string) => s.trim().replace(/\/+$/, "");

/** Hostnames no prospect's mail client can ever reach, or must not be asked to. */
export function unreachableHostReason(hostname: string): string | null {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!h) return "it has no hostname";
  if (h === "localhost" || h.endsWith(".localhost")) return "localhost only exists on the sending machine";
  if (h === "::1" || h === "0.0.0.0" || h === "::") return "it is a loopback/unspecified address";
  if (/\.(test|example|invalid|local|internal|home|lan|corp)$/.test(h))
    return `.${h.split(".").pop()} is not a public domain`;
  if (h === "example.com" || h.endsWith(".example.com") || h === "example.org" || h === "example.net")
    return "it is a documentation placeholder, not your domain";
  const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 127) return "127.x is loopback — it points at the reader's own computer";
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
      || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127) || a === 0)
      return "it is a private/link-local address, unreachable from an inbox";
    return "a bare IP has no valid public TLS certificate and reads as phishing in an inbox";
  }
  if (h.includes(":")) return "a bare IPv6 address has no valid public TLS certificate for this use";
  if (!h.includes("."))
    return `"${h}" is a single-label name (a Docker service or LAN host), not a public domain`;
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(h))
    return "the hostname is not a valid public domain name";
  return null;
}

/** Validate one configured base for real (pilot/live) mail. */
export function publicBaseProblem(raw: string): string | null {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return "it is not a URL (expected something like https://t.your-outreach-domain.com)"; }
  if (u.username || u.password) return "it contains credentials in the URL, which would be mailed to every prospect";
  if (u.search || u.hash) return "it contains a query string or fragment; a base URL must be just scheme, host and optional path";
  // RFC 8058 one-click unsubscribe is HTTPS-only, and an http link in cold
  // mail is a spam-filter and trust problem on its own. No http escape hatch:
  // Caddy issues the certificate by itself once DNS points at the box.
  if (u.protocol !== "https:") return `it is ${u.protocol}// — one-click unsubscribe (RFC 8058) requires HTTPS`;
  return unreachableHostReason(u.hostname);
}

const pick = (list: [MailBaseSource, string | undefined][]) =>
  list.filter(([, v]) => !!v?.trim()).map(([source, v]) => ({ source, value: strip(v as string) }));
const trackingCandidates = (s: MailBaseSettings, env: Record<string, string | undefined>) =>
  pick([["TRACKING_BASE_URL", env.TRACKING_BASE_URL], ["settings.trackingBaseUrl", s.trackingBaseUrl ?? undefined]]);
const webCandidates = (s: MailBaseSettings, env: Record<string, string | undefined>) =>
  pick([["WEB_BASE_URL", env.WEB_BASE_URL], ["settings.webBaseUrl", s.webBaseUrl ?? undefined],
    ["PUBLIC_URL", env.PUBLIC_URL], ["PUBLIC_BASE_URL", env.PUBLIC_BASE_URL]]);

/**
 * The only bases allowed into an email.
 *
 * Mail base (header/pixel/clicks): tracking host (env, then Settings ->
 * Tracking) when usable, else the web host. Web base (human pages):
 * WEB_BASE_URL, settings, PUBLIC_URL, PUBLIC_BASE_URL — docker-compose
 * .prod.yml already maps PUBLIC_URL from WEB_BASE_URL. Env beats settings
 * within each kind because deployment is a fact of the box.
 *
 * Demo: configured http(s) bases are used as-is (so a tunnel demo shows real
 * links), otherwise loopback API for the header and loopback web for the
 * page — both clickable from Mailpit on this machine, which is the entire
 * point of demo. API_URL is deliberately NOT consulted: in compose it is
 * http://api:54000, a name the browser reading Mailpit cannot resolve.
 *
 * Pilot/live: a reachable public HTTPS WEB base is mandatory, a tracking
 * host is preferred but optional. Unusable configured values are reported
 * in `skipped` so the worker logs them instead of hiding a misconfiguration
 * behind a working fallback. Nothing usable = null bases + a problem string
 * the send gate blocks on. There is no "send it anyway" flag, by design.
 */
export function resolveMailPublicBase(
  mode: MailMode,
  settings: MailBaseSettings = {},
  env: Record<string, string | undefined> = process.env,
): MailBaseResult {
  const tracking = trackingCandidates(settings, env);
  const web = webCandidates(settings, env);
  if (mode === "demo") {
    const ok = (c: { value: string }) => /^https?:\/\//i.test(c.value)
      && (() => { try { return !!new URL(c.value).hostname; } catch { return false; } })();
    const port = (v: string | undefined, d: string) => (/^\d{2,5}$/.test(v ?? "") ? v : d);
    const w = web.find(ok);
    const webBase = w?.value ?? `http://127.0.0.1:${port(env.WEB_PORT, "53000")}`;
    const t = tracking.find(ok);
    return { demo: true, problem: null, skipped: [],
      base: t?.value ?? w?.value ?? `http://127.0.0.1:${port(env.API_PORT, "54000")}`,
      source: t?.source ?? w?.source ?? "demo_loopback",
      webBase, webSource: w?.source ?? "demo_loopback" };
  }
  const skipped: MailBaseResult["skipped"] = [];
  const firstUsable = (list: { source: MailBaseSource; value: string }[]) => {
    for (const c of list) {
      const reason = publicBaseProblem(c.value);
      if (!reason) return c;
      skipped.push({ ...c, reason });
    }
    return null;
  };
  const w = firstUsable(web);
  const t = firstUsable(tracking);
  if (!w) {
    const webSkipped = skipped.filter((x) => !/TRACKING|tracking/.test(x.source));
    const detail = webSkipped.length
      ? ` Configured but unusable: ${webSkipped.map((x) => `${x.source}=${x.value} (${x.reason})`).join("; ")}.`
      : " Neither WEB_BASE_URL nor PUBLIC_URL is set, and Settings -> Tracking has no web address either.";
    return {
      base: null, source: null, webBase: null, webSource: null, skipped, demo: false,
      problem: `No public HTTPS address for the unsubscribe link, so this ${mode} email would carry a dead opt-out.${detail}`
        + (t ? ` The tracking host (${t.value}) is fine for the pixel and the one-click header, but it 404s the /u/<token> page a person clicks, so it cannot stand in for the web address.` : "")
        + " Set WEB_BASE_URL=https://<your-app-domain> in the private .env (and ideally TRACKING_BASE_URL=https://t.<your-outreach-domain>,"
        + " whose shipped Caddy/nginx host serves /t/* and /api/public/unsubscribe/*), restart the worker, and click both links in a test"
        + " send before any prospect sees them.",
    };
  }
  return { demo: false, problem: null, skipped,
    base: t?.value ?? w.value, source: t?.source ?? w.source,
    webBase: w.value, webSource: w.source };
}

/** RFC 8058 one-click endpoint for the List-Unsubscribe header (POST commits;
 *  GET only reports). Token is path-escaped; callers must never log it. */
export const unsubscribeUrl = (base: string, token: string) =>
  `${strip(base)}/api/public/unsubscribe/${encodeURIComponent(token)}`;

/** The page a human clicks in the body: a button that POSTs, so a mail
 *  scanner prefetching the link cannot unsubscribe somebody. */
export const unsubscribePageUrl = (webBase: string, token: string) =>
  `${strip(webBase)}/u/${encodeURIComponent(token)}`;

// --- Whose forwarded headers may the API believe? ----------------------------
//
// Fastify `trustProxy: true` believes X-Forwarded-For from ANYONE. That was
// survivable only while the API was loopback-only; the moment a port is
// published, a stranger can forge their IP and the login lockout, the global
// rate limit, the public-endpoint limit and open/click IP hashing all become
// theatre. So the default is now the set of peers that can legitimately be
// our own proxy: loopback (host nginx/Caddy, Next rewrites, local demo) and
// unique-local (the Docker compose network Caddy and web sit on). A public
// peer talking to the API directly is never believed.
//
// TRUST_PROXY overrides, for the deployments the default cannot guess:
//   false | off | no | 0     believe nobody (API exposed directly, no proxy)
//   loopback,172.18.0.0/16   explicit proxy-addr names / IPs / CIDRs
// A hop COUNT is refused with the reason: Fastify deliberately fails closed
// on a number (it cannot validate the immediate peer, so a direct client can
// supply enough fake hops), and silently trusting nobody while the owner
// believes he configured two hops is the worst of both. Cloudflare in front
// needs no hop count here — Caddy/Next are still private peers, req.ip stops
// at the Cloudflare edge, and TRUST_CF_CONNECTING_IP=true (with the origin
// firewalled to Cloudflare) is the honest way to get the real client.
//   true                     believe everyone — only when a firewall guarantees
//                            nothing but your proxy can reach the API port
// Anything else throws at startup with the value named, rather than quietly
// running with a trust setting nobody chose.

export type TrustProxy = boolean | string[];
export const DEFAULT_TRUST_PROXY: TrustProxy = ["loopback", "uniquelocal"];

const PROXY_NAMES = new Set(["loopback", "linklocal", "uniquelocal"]);
const isProxyToken = (t: string) => PROXY_NAMES.has(t.toLowerCase())
  || /^\d{1,3}(\.\d{1,3}){3}(\/\d{1,2})?$/.test(t)                       // IPv4 / CIDR
  || /^[0-9a-f:]+(\/\d{1,3})?$/i.test(t) && t.includes(":");              // IPv6 / CIDR

export function parseTrustProxy(
  env: Record<string, string | undefined> = process.env,
): { value: TrustProxy; source: "TRUST_PROXY" | "default"; description: string; warning: string | null } {
  const raw = env.TRUST_PROXY?.trim();
  if (!raw) return { value: [...(DEFAULT_TRUST_PROXY as string[])], source: "default", warning: null,
    description: "loopback + private network only (your own Caddy/nginx/Next, never a public peer)" };
  const low = raw.toLowerCase();
  if (["false", "off", "no", "none", "0"].includes(low))
    return { value: false, source: "TRUST_PROXY", warning: null,
      description: "nobody — forwarded headers ignored, req.ip is the socket peer" };
  if (["true", "on", "yes", "all", "*"].includes(low))
    return { value: true, source: "TRUST_PROXY", description: "everyone",
      warning: "TRUST_PROXY=true believes X-Forwarded-For from any caller. Only safe if a firewall guarantees nothing but your own proxy can reach the API port; otherwise login lockout and rate limits can be forged away. Prefer the default (loopback + private network) or explicit CIDRs." };
  if (/^\d+$/.test(raw))
    throw new Error(`TRUST_PROXY="${raw}" is a hop count, and Fastify fails closed on hop counts (they cannot validate the immediate peer, so a direct caller can fake the hops). `
      + "Name the peers instead: leave it unset for loopback + private network (Caddy/nginx/Next on this box), or list CIDRs like loopback,172.18.0.0/16. "
      + "Cloudflare in front: keep the default and set TRUST_CF_CONNECTING_IP=true once the origin only accepts Cloudflare.");
  const tokens = raw.split(",").map((t) => t.trim()).filter(Boolean);
  const bad = tokens.filter((t) => !isProxyToken(t));
  if (!tokens.length || bad.length)
    throw new Error(`TRUST_PROXY="${raw}" is not understood${bad.length ? ` (bad entr${bad.length === 1 ? "y" : "ies"}: ${bad.join(", ")})` : ""}. `
      + "Use false, or a comma list like loopback,uniquelocal,172.18.0.0/16. Refusing to guess a trust setting.");
  return { value: tokens.map((t) => (PROXY_NAMES.has(t.toLowerCase()) ? t.toLowerCase() : t)),
    source: "TRUST_PROXY", warning: null, description: `only these peers: ${tokens.join(", ")}` };
}

/**
 * The client IP rate limits and tracking hashes key on.
 *
 * `req.ip` already honours trustProxy, so it is the answer. CF-Connecting-IP
 * used to be read raw in three places, which handed any direct caller a free
 * forged identity; it is now opt-in (TRUST_CF_CONNECTING_IP=true) for the one
 * setup where it is true: Cloudflare really is in front AND the origin
 * refuses non-Cloudflare traffic. Even then only a plausible single IP is
 * accepted, never a list or free text.
 */
export function clientIp(
  req: { ip?: string; headers?: Record<string, unknown> },
  env: Record<string, string | undefined> = process.env,
): string {
  if (env.TRUST_CF_CONNECTING_IP === "true") {
    const cf = String(req.headers?.["cf-connecting-ip"] ?? "").trim();
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(cf) || (/^[0-9a-f:]+$/i.test(cf) && cf.includes(":"))) return cf;
  }
  return String(req.ip ?? "local");
}
