// Stage 3 mobile audit: EVERY route at 390px, key routes at
// 360/390/768/1024/1440. Checks page overflow, clipped content, wide
// unwrapped tables, touch targets <44px (mobile widths), NaN/undefined
// text, and that the mobile shell (top bar + bottom nav, no sidebar)
// is what a phone actually gets. Demo loopback; password never printed.
import puppeteer from "puppeteer-core"; import fs from "node:fs"; import { execSync } from "node:child_process";
const root = new URL("..", import.meta.url).pathname;
const exe = execSync(`find ${root}.local/browsers -name chrome-headless-shell -type f | head -1`).toString().trim();
const pw = fs.readFileSync(root + ".local/demo-password.txt", "utf8").trim();
const login = await (await fetch("http://127.0.0.1:54000/api/auth/login",
  { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: pw }) })).json();
if (!login.token) throw new Error("login failed");
const b = await puppeteer.launch({ executablePath: exe, args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
const page = await b.newPage();
await page.setCookie({ name: "ces_session", value: login.token, url: "http://127.0.0.1:53000/" });
const wait = ms => new Promise(r => setTimeout(r, ms));

const ALL = ["/agent", "/today", "/", "/review", "/inbox", "/prospects", "/campaigns",
  "/campaigns/builder", "/pipeline", "/calls", "/calls/brief", "/calls/proposal", "/replies",
  "/pilot", "/upload", "/lists", "/touches", "/copy", "/offers", "/training", "/assets",
  "/planning", "/insights", "/analytics", "/deliverability", "/reports", "/mailboxes",
  "/integrations", "/audit", "/clients", "/ops", "/settings", "/start", "/help",
  "/help/getting-started", "/book", "/book/manage/invalid-token-audit",
  "/a/invalid-token-audit", "/p/invalid-token-audit", "/i/invalid-token-audit",
  "/u/invalid-token-audit", "/login"];
const KEY = ["/", "/agent", "/today", "/inbox", "/offers", "/dashboard", "/book", "/settings", "/ops"];
const plan = [
  ...ALL.map(p => [390, p]),
  ...[360, 768, 1024, 1440].flatMap(w => KEY.filter(p => p !== "/dashboard").map(p => [w, p])),
  [360, "/campaigns/builder"], [360, "/pilot"], [768, "/offers"], [1024, "/agent"],
];
let failures = 0, checked = 0;
for (const [width, p] of plan) {
  await page.setViewport({ width, height: width < 600 ? 844 : 1000, isMobile: width < 600, hasTouch: width < 600 });
  await page.goto("http://127.0.0.1:53000" + p, { waitUntil: "networkidle0", timeout: 30000 }).catch(() => {});
  await wait(800);
  const m = await page.evaluate((width) => {
    const de = document.documentElement;
    const overflow = Math.max(de.scrollWidth, document.body.scrollWidth) - de.clientWidth;
    const small = [];
    if (width <= 780) for (const e of document.querySelectorAll(
      "button, a.btn, .bottomnav a, .drawer a, input:not([type=checkbox]):not([type=radio]), select, textarea, summary")) {
      const r = e.getBoundingClientRect(); const st = getComputedStyle(e);
      if (!r.width || !r.height || st.display === "none" || st.visibility === "hidden") continue;
      if (r.height < 44) small.push(`${e.tagName.toLowerCase()} "${(e.innerText || e.getAttribute("aria-label") || e.placeholder || "").trim().slice(0, 24)}" h=${Math.round(r.height)}`);
    }
    const wideTables = [...document.querySelectorAll("table")].filter(t =>
      !t.closest(".tablewrap") && t.getBoundingClientRect().width > de.clientWidth + 1).length;
    const clipped = [...document.querySelectorAll("main *")].filter(e => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && (r.right > de.clientWidth + 2 || r.left < -2) &&
        !e.closest(".tablewrap") && !e.closest("pre") && !e.closest("svg") &&
        !e.closest(".opstabs") && !e.closest(".secnav") && !e.closest(".tabs");
    }).slice(0, 4).map(e => `${e.tagName.toLowerCase()}.${String(e.className).slice(0, 20)} right=${Math.round(e.getBoundingClientRect().right)}`);
    const shell = width <= 780 && document.querySelector(".mtop")
      ? { top: getComputedStyle(document.querySelector(".mtop")).display !== "none",
          bottom: getComputedStyle(document.querySelector(".bottomnav")).display !== "none",
          aside: getComputedStyle(document.querySelector("aside")).display === "none" }
      : null;
    const badText = /NaN|undefined|\[object Object\]/.test(document.body.innerText);
    return { overflow, small: small.slice(0, 6), smallCount: small.length, wideTables, clipped, shell, badText };
  }, width);
  checked++;
  const shellBad = m.shell && !(m.shell.top && m.shell.bottom && m.shell.aside);
  const okPage = m.overflow <= 1 && m.wideTables === 0 && m.clipped.length === 0 && !m.badText && !shellBad;
  if (!okPage || m.smallCount) {
    failures++;
    console.log(`${width} ${p} overflow=${m.overflow} wideTables=${m.wideTables} clipped=${JSON.stringify(m.clipped)} small=${m.smallCount} ${JSON.stringify(m.small)} badText=${m.badText} shell=${JSON.stringify(m.shell)}`);
  }
}
await b.close();
console.log(`mobile audit stage3: ${checked} page-widths checked, ${failures} need attention`);
process.exit(failures ? 1 : 0);
