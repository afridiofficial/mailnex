// Stage 2 mobile audit: 360/390 widths, horizontal overflow, touch targets,
// table containment. Demo loopback only; password read locally, never printed.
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
const paths = ["/", "/offers", "/pilot", "/training", "/assets", "/planning", "/campaigns/builder", "/book"];
let failures = 0;
for (const width of [360, 390]) {
  await page.setViewport({ width, height: 844, isMobile: true, hasTouch: true });
  for (const p of paths) {
    await page.goto("http://127.0.0.1:53000" + p, { waitUntil: "networkidle0", timeout: 30000 }).catch(() => {});
    await wait(1400);
    const m = await page.evaluate(() => {
      const de = document.documentElement;
      const overflow = Math.max(de.scrollWidth, document.body.scrollWidth) - de.clientWidth;
      const small = [];
      for (const e of document.querySelectorAll("button, a.btn, input:not([type=checkbox]):not([type=radio]), select, textarea, .navlink, summary")) {
        const r = e.getBoundingClientRect();
        const st = getComputedStyle(e);
        if (r.width === 0 || r.height === 0 || st.display === "none" || st.visibility === "hidden") continue;
        if (r.height < 44) small.push(`${e.tagName.toLowerCase()}.${e.className || ""} "${(e.innerText || e.getAttribute("aria-label") || e.placeholder || "").trim().slice(0, 28)}" h=${Math.round(r.height)}`);
      }
      const wideTables = [...document.querySelectorAll("table")].filter(t => {
        const wrap = t.closest(".tablewrap");
        return !wrap && t.getBoundingClientRect().width > de.clientWidth + 1;
      }).length;
      const clipped = [...document.querySelectorAll("main *")].filter(e => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && (r.right > de.clientWidth + 2 || r.left < -2) &&
          !e.closest(".tablewrap") && !e.closest(".navscroll") && !e.closest("pre") && !e.closest("svg");
      }).slice(0, 5).map(e => `${e.tagName.toLowerCase()}.${String(e.className).slice(0, 24)} right=${Math.round(e.getBoundingClientRect().right)}`);
      return { overflow, small: small.slice(0, 8), smallCount: small.length, wideTables, clipped };
    });
    const okPage = m.overflow <= 1 && m.wideTables === 0 && m.clipped.length === 0;
    if (!okPage || m.smallCount) failures++;
    console.log(`${width} ${p} overflow=${m.overflow}px wideTables=${m.wideTables} clipped=${JSON.stringify(m.clipped)} smallTargets=${m.smallCount} ${JSON.stringify(m.small)}`);
  }
}
await b.close();
console.log(failures ? `mobile audit: ${failures} page-widths need attention` : "mobile audit: clean");
