#!/usr/bin/env node
// MailNex load / soak test — local, read-only, and boring on purpose.
//
//   node scripts/load-test.mjs                          # 30s, 8 concurrent
//   node scripts/load-test.mjs --seconds 300 --concurrency 4 --soak
//   node scripts/load-test.mjs --dry-run
//
// What it is for: MailNex has ONE operator. The real load is not a thousand
// users, it is a dashboard summary over a growing database, a booking page
// a prospect opens while the worker audits stores, and a pixel endpoint
// that must answer instantly while all that happens. This measures the
// public, unauthenticated, read-only surface and reports p50/p95/p99 with
// the error count — never an average, which hides exactly what hurts.
//
// Guards, all hard: loopback only (a load test against your own public VPS
// from your own PC is still a small DDoS against your mail reputation's
// neighbour), GET only, no credentials, no writes, no sends, capped
// concurrency, and it stops early if errors pass 5%. Authenticated pages
// need a session cookie; pass one via MAILNEX_SESSION in your own shell if
// you want the dashboard measured — it is read from env, never argv, and
// never printed.
const arg = (n, d) => { const i = process.argv.indexOf(n); return i > -1 ? process.argv[i + 1] : d; };
const has = (n) => process.argv.includes(n);
const WEB = arg("--web", "http://127.0.0.1:53000");
const API = arg("--api", "http://127.0.0.1:54000");
const SECONDS = Math.min(Number(arg("--seconds", has("--soak") ? 300 : 30)), 3600);
const CONC = Math.min(Math.max(Number(arg("--concurrency", 8)), 1), 32);
// Paced by default, learned the first time this ran: unpaced, four workers
// did 546 req/s and the API's own 1200/min/IP limiter answered most of them
// with 429 in 1ms. That measures the limiter, not MailNex, and it locks the
// operator's own IP out for a minute. 15/s is already far more than one
// human plus a booking page plus pixels. --rps 0 removes the pacing.
const RPS = Number(arg("--rps", 15));
for (const u of [WEB, API]) {
  const h = new URL(u).hostname;
  if (!["127.0.0.1", "localhost", "::1"].includes(h)) {
    console.error(`Refusing: ${u} is not loopback. Load-test the box from the box (SSH in), never across the internet.`);
    process.exit(1);
  }
}
const cookie = process.env.MAILNEX_SESSION ? `ces_session=${process.env.MAILNEX_SESSION}` : null;
const TARGETS = [
  { name: "api /health", url: `${API}/health`, weight: 3 },
  { name: "web /login", url: `${WEB}/login`, weight: 2 },
  { name: "web /book (prospect-facing)", url: `${WEB}/book`, weight: 3 },
  { name: "api /api/booking/types", url: `${API}/api/booking/types`, weight: 2 },
  ...(cookie ? [
    { name: "api /api/dashboard/summary (the heavy one)", url: `${API}/api/dashboard/summary`, weight: 3, auth: true },
    { name: "api /api/stats", url: `${API}/api/stats`, weight: 1, auth: true },
    { name: "api /api/ops/overview (wave 8)", url: `${API}/api/ops/overview`, weight: 2, auth: true },
  ] : []),
];
const bag = TARGETS.flatMap((t) => Array(t.weight).fill(t));
console.log(`MailNex load test — ${SECONDS}s, ${CONC} concurrent, ${RPS || "unpaced"} req/s, GET only, loopback only`);
for (const t of TARGETS) console.log(`  ${t.name}  x${t.weight}`);
if (!cookie) console.log("  (no MAILNEX_SESSION: dashboard summary not measured — that is the query that grows)");
if (has("--dry-run")) { console.log("DRY RUN: no request was made."); process.exit(0); }

const stats = new Map(TARGETS.map((t) => [t.name, { ms: [], errors: 0, codes: {} }]));
let stop = false, total = 0, errors = 0;
const until = Date.now() + SECONDS * 1000;
const rssStart = process.memoryUsage().rss;

async function worker(n) {
  let k = n;
  while (!stop && Date.now() < until) {
    const t = bag[k++ % bag.length];
    const s = stats.get(t.name);
    const t0 = performance.now();
    try {
      const r = await fetch(t.url, {
        headers: { "user-agent": "MailNex-load-test (local, read-only)", ...(t.auth && cookie ? { cookie } : {}) },
        signal: AbortSignal.timeout(10_000), redirect: "manual",
      });
      await r.arrayBuffer();
      s.codes[r.status] = (s.codes[r.status] ?? 0) + 1;
      if (r.status >= 500) { s.errors++; errors++; }
      s.ms.push(performance.now() - t0);
    } catch { s.errors++; errors++; }
    total++;
    if (total > 100 && errors / total > 0.05) { stop = true; console.log("\nStopping early: over 5% errors. That IS the result — read the logs, do not push harder."); }
    const pace = RPS > 0 ? (CONC / RPS) * 1000 : 0;
    const wait = Math.max(pace - (performance.now() - t0), has("--soak") ? 250 : 0);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  }
}
const t0 = Date.now();
await Promise.all(Array.from({ length: CONC }, (_, i) => worker(i)));
const secs = (Date.now() - t0) / 1000;
const q = (a, p) => a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))].toFixed(0) : "-";
console.log(`\n${total} requests in ${secs.toFixed(1)}s (${(total / secs).toFixed(1)}/s), ${errors} errors`);
for (const [name, s] of stats) {
  s.ms.sort((a, b) => a - b);
  console.log(`  ${name.padEnd(46)} n=${String(s.ms.length).padStart(5)}  p50 ${q(s.ms, .5)}ms  p95 ${q(s.ms, .95)}ms  p99 ${q(s.ms, .99)}ms  max ${q(s.ms, 1)}ms  err ${s.errors}  ${JSON.stringify(s.codes)}`);
}
console.log(`
How to read this honestly:
  - One operator needs p95 under ~1s on the dashboard and under ~300ms on
    /book. Above that, the database is the suspect before the CPU is.
  - 429s are the rate limiter working (1200/min/IP), not a failure. A real
    prospect and you are different IPs; this test is one.
  - This says nothing about audits, imports, AI calls or IMAP, which are
    network-bound and rate-limited on purpose. It also says nothing about
    a 50,000-lead database until you have one. Re-run at 5k, 20k, 50k.
  - Memory: run scripts/measure-ram.sh before and after a --soak. A number
    that only grows is a leak; a number that plateaus is a cache.
  (test process itself: ${((process.memoryUsage().rss - rssStart) / 1048576).toFixed(0)} MB growth)`);
process.exit(errors / Math.max(total, 1) > 0.05 ? 1 : 0);
