/* MailNex service worker — an offline shell, deliberately nothing more.
   This is a private system full of prospect data, so the cache holds ONE
   static page and the brand marks. API responses and authenticated pages
   are never cached: a stale inbox on a lost phone would be a data leak
   dressed as a feature. Navigations are network-first; only when the
   network is genuinely gone does the offline page appear. */
const CACHE = "mailnex-shell-v10";
const SHELL = ["/offline.html", "/brand/mailnex-icon.svg", "/brand/mailnex-logo-primary.svg", "/manifest.webmanifest", "/fonts/inter-latin-wght-normal.woff2"];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== self.location.origin) return;
  if (u.pathname.startsWith("/api/")) return;              // data: network or nothing
  if (SHELL.includes(u.pathname)) {                        // shell: cache, refreshed quietly
    e.respondWith(caches.match(u.pathname).then((hit) => {
      const net = fetch(e.request).then((r) => {
        if (r.ok) caches.open(CACHE).then((c) => c.put(u.pathname, r.clone()));
        return r;
      }).catch(() => hit);
      return hit || net;
    }));
    return;
  }
  if (e.request.mode === "navigate")                       // pages: network-first, honest fallback
    e.respondWith(fetch(e.request).catch(() => caches.match("/offline.html")));
});
