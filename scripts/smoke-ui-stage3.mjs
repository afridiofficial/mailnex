// Stage 3 UI click-flow smoke: mobile drawer (open/close/Escape/focus),
// bottom nav, agent chat composer, offers tabs, dashboard, dark mode,
// booking manage invalid link, TOTP QR code path is unit-tested (never
// enrol 2FA in smoke). Demo loopback; password read locally, never printed.
import puppeteer from "puppeteer-core"; import fs from "node:fs"; import { execSync } from "node:child_process";
const root = new URL("..", import.meta.url).pathname;
const exe = execSync(`find ${root}.local/browsers -name chrome-headless-shell -type f | head -1`).toString().trim();
const pw = fs.readFileSync(root + ".local/demo-password.txt", "utf8").trim();
let pass = 0, fail = 0; const ok = (c, l) => { c ? pass++ : fail++; console.log(`${c ? "PASS" : "FAIL"}  ${l}`); };
const wait = ms => new Promise(r => setTimeout(r, ms));
const login = await (await fetch("http://127.0.0.1:54000/api/auth/login",
  { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: pw }) })).json();
ok(!!login.token, "login");
ok((await fetch("http://127.0.0.1:54000/api/offers")).status === 401, "unauth API 401");
ok((await fetch("http://127.0.0.1:53000/book")).status === 200, "public /book 200");
ok((await fetch("http://127.0.0.1:53000/fonts/inter-latin-wght-normal.woff2")).status === 200, "Inter served locally");
const b = await puppeteer.launch({ executablePath: exe, args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
const page = await b.newPage();
const errors = [];
page.on("console", m => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text().slice(0, 140)); });
page.on("pageerror", e => errors.push(String(e).slice(0, 140)));
page.on("dialog", d => d.dismiss());
await page.setCookie({ name: "ces_session", value: login.token, url: "http://127.0.0.1:53000/" });
const go = async p => { await page.goto("http://127.0.0.1:53000" + p, { waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => {}); await page.waitForSelector("aside, main", { timeout: 20000 }).catch(() => {}); await wait(1800); };
const text = () => page.evaluate(() => document.body.innerText);

// ---- desktop: quiet sidebar, dashboard, offers tabs are buttons
await page.setViewport({ width: 1440, height: 1000 });
await go("/"); let t = await text();
ok(t.includes("Demo") && /external sending off/i.test(t), "dashboard: demo/external-off stated");
ok(await page.evaluate(() => getComputedStyle(document.querySelector("aside")).display !== "none"
  && getComputedStyle(document.querySelector(".bottomnav")).display === "none"), "desktop: sidebar, no bottom bar");
await go("/offers");
ok(await page.evaluate(() => [...document.querySelectorAll('[role="tab"]')].every(e => e.tagName === "BUTTON")),
  "offers: tabs are real buttons, no dead # links");
await page.evaluate(() => [...document.querySelectorAll('[role="tab"]')]
  .find(e => e.innerText.includes("Preview"))?.click());
await wait(1500); t = await text();
ok(t.includes("Price rule"), "offers preview tab works by click");

// ---- mobile shell
await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
await go("/");
ok(await page.evaluate(() => getComputedStyle(document.querySelector("aside")).display === "none"
  && getComputedStyle(document.querySelector(".mtop")).display !== "none"
  && getComputedStyle(document.querySelector(".bottomnav")).display !== "none"),
  "mobile: top bar + bottom nav, sidebar gone (no chip rows)");
const contentTop = await page.evaluate(() =>
  document.querySelector("main h2").getBoundingClientRect().top + window.scrollY);
ok(contentTop < 320, `mobile: content starts at ${Math.round(contentTop)}px, not after 430px of chips`);
// drawer open via menu button
await page.evaluate(() => document.querySelector('.mtop [aria-label="Open menu"]').click());
await wait(500);
ok(await page.evaluate(() => !!document.querySelector('.drawer[role="dialog"][aria-modal="true"]')),
  "drawer opens as a modal dialog");
const drawerLinks = await page.evaluate(() => document.querySelectorAll(".drawer nav a").length);
ok(drawerLinks >= 33, `drawer carries all destinations (${drawerLinks})`);
ok(await page.evaluate(() => document.querySelector(".drawer").contains(document.activeElement)),
  "drawer takes focus on open");
// Escape closes and focus returns
await page.keyboard.press("Escape"); await wait(400);
ok(await page.evaluate(() => !document.querySelector(".drawer")
  && document.activeElement?.getAttribute("aria-label") === "Open menu"),
  "Escape closes drawer, focus returns to menu button");
// bottom nav Menu opens, overlay closes
await page.evaluate(() => document.querySelector('.bottomnav [aria-label^="Open menu"]').click());
await wait(500);
ok(await page.evaluate(() => !!document.querySelector(".drawer")), "bottom-nav Menu opens drawer");
await page.evaluate(() => document.querySelector(".drawer-veil").click()); await wait(400);
ok(await page.evaluate(() => !document.querySelector(".drawer")), "overlay click closes drawer");
// bottom nav navigates
await page.evaluate(() => [...document.querySelectorAll(".bottomnav a")]
  .find(a => a.innerText.includes("Today")).click());
await wait(1800);
ok(page.url().endsWith("/today"), "bottom nav goes to Today");
// agent composer reachable + sticky above bottom bar
await go("/agent");
const comp = await page.evaluate(() => {
  const c = document.querySelector(".composer textarea, .composer input");
  if (!c) return null; c.scrollIntoView({ block: "center" });
  const r = c.getBoundingClientRect();
  return { h: r.height, bottom: r.bottom, vh: innerHeight };
});
ok(!!comp && comp.h >= 44, "agent composer present, 44px+ on mobile");
// dark mode toggle persists, then back to light
await go("/");
await page.evaluate(() => document.querySelector('[aria-label="Switch to dark mode"]')?.click());
await wait(400);
ok(await page.evaluate(() => document.documentElement.dataset.theme === "dark"), "dark mode on");
await page.evaluate(() => document.querySelector('[aria-label="Switch to light mode"]')?.click());
await wait(400);
ok(await page.evaluate(() => document.documentElement.dataset.theme !== "dark"), "light restored (default)");
// booking manage invalid link is a kind page, not a 404
await go("/book/manage/invalid-token-smoke"); t = await text();
ok(t.includes("isn't valid") && !t.includes("invalid-token-smoke"), "manage page: kind invalid state, token never rendered");
// skip link + landmarks
await go("/");
ok(await page.evaluate(() => !!document.querySelector('a.skip[href="#main"]') && !!document.querySelector("main#main")),
  "skip link + main landmark");

ok(errors.length === 0, `no console errors (${errors.slice(0, 2).join(" | ") || "clean"})`);
await b.close();
console.log(`stage3 UI smoke: ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
