import { NextResponse, type NextRequest } from "next/server";
// Protected by default. Public: /book, /a/:token, /u/:token, /p/:token (proposal) and /i/:token (invoice) — token is the credential, hashed server-side — /login, /brand, manifest, service worker + offline shell (no data in either), static, /api (API enforces its own auth)
// Behind aaPanel/Nginx the Host Next sees can be localhost:53000, and a
// redirect built from it sends visitors there (seen live 2026-12-15).
// Prefer the configured public origin, then the forwarded host, and only
// then the request URL. Next middleware rejects relative Locations.
const publicOrigin = (req: NextRequest): string => {
  const configured = process.env.WEB_BASE_URL?.trim().replace(/\/+$/, "");
  if (configured) { try { return new URL(configured).origin; } catch { /* fall through */ } }
  const fwdHost = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  if (fwdHost && !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(fwdHost)) {
    const proto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || "https";
    return `${proto}://${fwdHost}`;
  }
  return req.nextUrl.origin;
};
const toLogin = (req: NextRequest, next?: string) => {
  const u = new URL("/login", publicOrigin(req));
  if (next) u.searchParams.set("next", next);
  return NextResponse.redirect(u);
};
export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (/^\/(book(\/|$)|login$|a\/|u\/|p\/|i\/|api\/|_next\/|brand\/|fonts\/|favicon\.ico$|manifest\.webmanifest$|sw\.js$|offline\.html$)/.test(pathname)) return NextResponse.next();
  try {
    const r = await fetch((process.env.API_URL ?? "http://127.0.0.1:54000") + "/api/auth/me",
      { headers: { cookie: req.headers.get("cookie") ?? "" }, cache: "no-store" });
    const me = await r.json().catch(() => ({}));
    if (!me.authRequired || me.authenticated) return NextResponse.next();
  } catch { /* API down: fail closed to login */ return toLogin(req); }
  return toLogin(req, pathname);
}
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
