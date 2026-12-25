// Accessibility audit with axe-core (MPL-2.0, Deque, pinned devDependency —
// docs/GITHUB-RESEARCH.md). Runs the real engine in the real pages via
// puppeteer-core; reports violations by impact. Colour contrast is also
// covered deterministically by scripts/contrast-audit.mjs.
// Run: node scripts/axe-audit.mjs
import puppeteer from "puppeteer-core";
import fs from "node:fs";
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
const root = new URL("..", import.meta.url).pathname;
const exe = execSync(`find ${root}.local/browsers -name chrome-headless-shell -type f | head -1`).toString().trim();
const axePath = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
const pw = fs.readFileSync(root + ".local/demo-password.txt", "utf8").trim();
const login = await (await fetch("http://127.0.0.1:54000/api/auth/login",
  { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: pw }) })).json();
if (!login.token) throw new Error("login failed");
const b = await puppeteer.launch({ executablePath: exe, args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
const page = await b.newPage();
await page.setCookie({ name: "ces_session", value: login.token, url: "http://127.0.0.1:53000/" });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ROUTES = ["/", "/today", "/agent", "/inbox", "/review", "/prospects", "/campaigns",
  "/offers", "/pipeline", "/calls", "/analytics", "/deliverability", "/mailboxes",
  "/settings", "/ops", "/help", "/start", "/book", "/login", "/lists", "/clients"];
let serious = 0, total = 0;
for (const route of ROUTES) {
  await page.setViewport({ width: 1280, height: 900 });
  await page.goto("http://127.0.0.1:53000" + route, { waitUntil: "networkidle0", timeout: 30000 }).catch(() => {});
  await wait(700);
  await page.addScriptTag({ path: axePath });
  const res = await page.evaluate(async () => {
    const r = await window.axe.run(document, { runOnly: { type: "tag",
      values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length,
      help: v.help, sample: v.nodes[0]?.target?.join(" ") }));
  });
  total += res.length;
  const bad = res.filter((v) => ["serious", "critical"].includes(v.impact));
  serious += bad.length;
  console.log(`${route}: ${res.length} violation type(s)` +
    (res.length ? " — " + res.map((v) => `${v.id}(${v.impact}×${v.nodes})`).join(", ") : ""));
  for (const v of bad) console.log(`   ${v.id}: ${v.help} [${v.sample}]`);
}
await b.close();
console.log(`\naxe: ${ROUTES.length} routes, ${total} violation types, ${serious} serious/critical`);
process.exit(serious ? 1 : 0);
