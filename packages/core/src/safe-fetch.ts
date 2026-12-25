// SSRF-safe outbound HTTPS (Stage 4). The old fetchers used fetch() with
// redirect:"follow" and checked the FINAL host — but by then the request to
// a private redirect target had already happened, and DNS was resolved twice
// (once by us, once by fetch) so a rebinding name could pass the check and
// connect elsewhere. This module is the one way out:
//  · https only, no credentials in URL, private/reserved hosts refused
//    (ipaddr.js range classification, incl. IPv4-mapped IPv6, link-local
//    fe80::/10, CGNAT, multicast, documentation/reserved ranges)
//  · DNS resolved ONCE, every answer must be public unicast, and the socket
//    is pinned to a validated address via https.request's lookup option
//    (TLS SNI + certificate check still use the real hostname)
//  · redirects are followed manually (max 5), each hop re-validated and
//    re-pinned; Authorization/Cookie stripped on cross-host hops
//  · response body streamed with a hard byte cap; overall timeout
// ipaddr.js: MIT, whitequark/ipaddr.js, pinned 2.2.0 (docs/GITHUB-RESEARCH.md).
import https from "node:https";
import { lookup } from "node:dns/promises";
import ipaddr from "ipaddr.js";

export function isPrivateHost(host: string): boolean {
  const h = String(host ?? "").toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!h) return true;
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local")
    || h.endsWith(".internal") || h.endsWith(".test") || h.endsWith(".invalid")
    || h.endsWith(".example") || h.endsWith(".onion") || !h.includes(".")) {
    // A bare IPv6 literal has no dot either — let the IP check below judge it.
    if (!h.includes(":")) return true;
  }
  if (ipaddr.isValid(h)) {
    const addr = ipaddr.process(h); // unwraps ::ffff:127.0.0.1 to IPv4
    return addr.range() !== "unicast";
  }
  // Hostname that looks like a malformed IP (all numeric labels) is refused:
  // resolvers and URL parsers disagree on octal/hex/short forms.
  if (/^[0-9.]+$/.test(h) || /^0x[0-9a-f.]+$/i.test(h)) return true;
  return false;
}

export interface ResolvedTarget { url: URL; addresses: { address: string; family: number }[] }

/** Validate scheme/host and resolve DNS once; every answer must be public. */
export async function resolvePublicHttps(raw: string): Promise<ResolvedTarget> {
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); }
  catch { throw new Error(`"${raw}" is not a website address I can fetch.`); }
  if (u.protocol !== "https:") throw new Error("Only https sites are fetched.");
  if (u.username || u.password) throw new Error("Refusing a URL with credentials in it.");
  if (isPrivateHost(u.hostname))
    throw new Error(`Refusing to fetch ${u.hostname}: private, local or reserved address.`);
  if (ipaddr.isValid(u.hostname.replace(/^\[|\]$/g, ""))) {
    const a = u.hostname.replace(/^\[|\]$/g, "");
    return { url: u, addresses: [{ address: a, family: a.includes(":") ? 6 : 4 }] };
  }
  const addresses = await lookup(u.hostname, { all: true }).catch(() => []);
  if (!addresses.length) throw new Error(`Could not resolve ${u.hostname} — the site may be down or the domain wrong.`);
  if (addresses.some((a) => isPrivateHost(a.address)))
    throw new Error(`Refusing to fetch ${u.hostname}: it resolves to a private address.`);
  return { url: u, addresses };
}

export interface SafeResponse {
  status: number; ok: boolean; url: string; text: string; truncated: boolean;
  headers: Record<string, string>; header(name: string): string | null; responseMs: number;
}

function requestOnce(target: ResolvedTarget, opts: {
  method: string; headers: Record<string, string>; body?: string;
  maxBytes: number; timeoutMs: number;
}): Promise<{ status: number; headers: Record<string, string>; text: string; truncated: boolean }> {
  const { url, addresses } = target;
  const pinned = addresses[0];
  return new Promise((resolve, reject) => {
    const req = https.request({
      protocol: "https:", hostname: url.hostname, port: url.port ? Number(url.port) : 443,
      path: url.pathname + url.search, method: opts.method,
      headers: { ...opts.headers, host: url.host, "accept-encoding": "identity" },
      servername: ipaddr.isValid(url.hostname.replace(/^\[|\]$/g, "")) ? undefined : url.hostname,
      // Pin the socket to the address we validated. No second resolution.
      lookup: ((_host: string, _o: any, cb: any) =>
        cb(null, pinned.address, pinned.family)) as any,
      timeout: opts.timeoutMs,
    }, (res) => {
      const chunks: Buffer[] = []; let total = 0, truncated = false;
      res.on("data", (c: Buffer) => {
        total += c.length;
        if (total > opts.maxBytes) { truncated = true; res.destroy(); return; }
        chunks.push(c);
      });
      const done = () => {
        const headers: Record<string, string> = {};
        for (const [k, v] of Object.entries(res.headers))
          headers[k.toLowerCase()] = Array.isArray(v) ? v.join(", ") : String(v ?? "");
        resolve({ status: res.statusCode ?? 0, headers,
          text: Buffer.concat(chunks).toString("utf8"), truncated });
      };
      res.on("end", done); res.on("close", done);
      res.on("error", (e) => truncated ? done() : reject(e));
    });
    req.on("timeout", () => req.destroy(new Error(`Timed out fetching ${url.hostname}.`)));
    req.on("error", reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

/** Fetch a public https URL with per-hop SSRF validation and a body cap. */
export async function safeFetchHttps(raw: string, opts: {
  method?: string; headers?: Record<string, string>; body?: string;
  maxBytes?: number; timeoutMs?: number; maxRedirects?: number;
} = {}): Promise<SafeResponse> {
  const t0 = Date.now();
  const deadline = t0 + (opts.timeoutMs ?? 10_000);
  let method = (opts.method ?? "GET").toUpperCase();
  let body = opts.body;
  let headers: Record<string, string> = { ...(opts.headers ?? {}) };
  let current = raw;
  for (let hop = 0; hop <= (opts.maxRedirects ?? 5); hop++) {
    const target = await resolvePublicHttps(current);
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error(`Timed out fetching ${target.url.hostname}.`);
    const r = await requestOnce(target, { method, headers, body,
      maxBytes: opts.maxBytes ?? 2_000_000, timeoutMs: remaining });
    const loc = r.headers.location;
    if ([301, 302, 303, 307, 308].includes(r.status) && loc) {
      if (hop === (opts.maxRedirects ?? 5)) throw new Error("Too many redirects — refused.");
      const next = new URL(loc, target.url);
      if (next.hostname !== target.url.hostname) {
        headers = Object.fromEntries(Object.entries(headers)
          .filter(([k]) => !/^(authorization|cookie)$/i.test(k)));
      }
      if (r.status === 303 || ((r.status === 301 || r.status === 302) && method === "POST")) {
        method = "GET"; body = undefined;
        headers = Object.fromEntries(Object.entries(headers)
          .filter(([k]) => !/^content-(type|length)$/i.test(k)));
      }
      current = next.toString(); // re-validated + re-pinned next loop
      continue;
    }
    return { status: r.status, ok: r.status >= 200 && r.status < 300,
      url: target.url.toString(), text: r.text, truncated: r.truncated,
      headers: r.headers, header: (n) => r.headers[n.toLowerCase()] ?? null,
      responseMs: Date.now() - t0 };
  }
  throw new Error("Too many redirects — refused.");
}
