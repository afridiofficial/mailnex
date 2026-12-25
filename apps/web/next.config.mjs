/** @type {import('next').NextConfig} */
// One origin: browser talks only to web; /api is proxied server-side to loopback API.
// Postgres/Redis/Mailpit/API are never tunnelled directly.
//
// Web security headers (wave 6; the API sends its own CSP default-src 'none').
// CSP notes, deliberately chosen rather than copied:
//  - script-src needs 'unsafe-inline' for Next's bootstrap + the tiny theme
//    script. No nonce plumbing in a single-user local app; the real defence
//    is that prospect/model text is rendered as React nodes, never HTML.
//  - connect-src 'self' only: the browser talks to this origin, full stop.
//    Voice input (Web Speech) is a browser service, not a fetch we make.
//  - img-src 'self' data: blob: — brand assets and local downloads.
//  - frame-ancestors: 'none' everywhere EXCEPT /book. The booking page is
//    the one thing example.com may legitimately iframe, so /book allows
//    'self' + https://example.com + https://www.example.com and
//    nobody else. Proposal (/p), invoice (/i), audit (/a) and unsubscribe (/u) pages are
//    never embeddable: a framed proposal or invoice is a clickjacking invitation.
//  - No HSTS here: this runs on http://127.0.0.1 and behind the owner's own
//    HTTPS host later; HSTS belongs to that host, set once, on purpose.
const csp = (ancestors) => [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  `frame-ancestors ${ancestors}`,
].join("; ");
const common = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "no-referrer" },
  // microphone=self so agent voice input can work; everything else off.
  { key: "Permissions-Policy", value: "camera=(), geolocation=(), payment=(), usb=(), microphone=(self)" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];
export default { reactStrictMode: true, poweredByHeader: false,
  async rewrites(){ return [{source:"/api/:path*",destination:(process.env.API_URL??"http://127.0.0.1:54000")+"/api/:path*"}]; },
  async headers(){ return [
    { source: "/book", headers: [...common,
      { key: "Content-Security-Policy", value: csp("'self' https://example.com https://www.example.com") }] },
    // Token pages: never indexed, never cached, never framed.
    { source: "/:seg(p|a|u|i)/:token*", headers: [...common,
      { key: "Content-Security-Policy", value: csp("'none'") },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
      { key: "Cache-Control", value: "no-store" }] },
    { source: "/book/manage/:token*", headers: [...common,
      { key: "Content-Security-Policy", value: csp("'none'") },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
      { key: "Cache-Control", value: "no-store" }] },
    { source: "/((?!book$|api/).*)", headers: [...common,
      { key: "Content-Security-Policy", value: csp("'none'") },
      { key: "X-Frame-Options", value: "DENY" }] },
  ]; } };
