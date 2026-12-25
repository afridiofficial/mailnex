// v12 screenshots (Stage 3): desktop key pages, mobile shell + drawer open,
// dark mode, public booking/manage. Demo loopback; refuses secret-shaped text.
import puppeteer from "puppeteer-core"; import fs from "node:fs"; import { execSync } from "node:child_process";
const root = new URL("..", import.meta.url).pathname, out = root + "docs/screenshots/v12";
const only = process.argv[2] ? new Set(process.argv[2].split(",")) : null;
const exe = execSync(`find ${root}.local/browsers -name chrome-headless-shell -type f | head -1`).toString().trim();
const pw = fs.readFileSync(root + ".local/demo-password.txt", "utf8").trim();
const login = await (await fetch("http://127.0.0.1:54000/api/auth/login",
  { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: pw }) })).json();
if (!login.token) throw new Error("login failed");
fs.mkdirSync(out, { recursive: true });
const b = await puppeteer.launch({ executablePath: exe, args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
const page = await b.newPage(); await page.setViewport({ width: 1440, height: 1000 });
const errors = [];
page.on("console", m => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text().slice(0, 140)); });
page.on("pageerror", e => errors.push(String(e).slice(0, 140)));
page.on("dialog", d => d.dismiss());
await page.setCookie({ name: "ces_session", value: login.token, url: "http://127.0.0.1:53000/" });
const wait = ms => new Promise(r => setTimeout(r, ms));
const go = async p => { await page.goto("http://127.0.0.1:53000" + p, { waitUntil: "networkidle0", timeout: 30000 }).catch(() => {}); await wait(1500); };
async function shot(name) {
  if (only && !only.has(name)) return;
  const body = await page.evaluate(() => document.body.innerText);
  for (const [kind, re] of [["mnx", /mnx_[A-Za-z0-9]{6,}/], ["cookie", /ces_session=[A-Za-z0-9]/],
    ["pg", /postgres:\/\/[^ ]*@/], ["sk", /(?<![A-Za-z])sk-[A-Za-z0-9]{16,}/]]) {
    if (re.test(body)) throw new Error(`SECRET-SHAPED (${kind}) TEXT VISIBLE in ${name} - refusing to shoot`);
  }
  if (/NaN|undefined|\[object/.test(body)) console.log(`WARN ${name}: NaN/undefined/object in text`);
  await page.screenshot({ path: `${out}/${name}.png` }); console.log(name);
}
await go("/"); await shot("01-dashboard-desktop");
await go("/agent"); await shot("02-agent-desktop");
await go("/offers"); await shot("03-offers-desktop");
await go("/today"); await shot("04-today-desktop");
await go("/inbox"); await shot("05-inbox-desktop");
await go("/ops"); await shot("06-ops-desktop");
await go("/settings"); await shot("07-settings-desktop");
await go("/book"); await shot("08-booking-desktop");
// dark
await go("/");
await page.evaluate(() => document.querySelector('[aria-label="Switch to dark mode"]')?.click());
await wait(600); await shot("09-dashboard-dark");
await page.evaluate(() => document.querySelector('[aria-label="Switch to light mode"]')?.click());
await wait(400);
// mobile
await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
await go("/"); await shot("10-mobile-dashboard");
await page.evaluate(() => document.querySelector('.mtop [aria-label="Open menu"]').click());
await wait(600); await shot("11-mobile-drawer-open");
await page.keyboard.press("Escape"); await wait(400);
await go("/agent"); await shot("12-mobile-agent");
await go("/today"); await shot("13-mobile-today");
await go("/offers"); await shot("14-mobile-offers");
await go("/inbox"); await shot("15-mobile-inbox");
await go("/book"); await shot("16-mobile-booking");
await go("/book/manage/invalid-token-shot"); await shot("17-mobile-manage-invalid");
await page.setViewport({ width: 360, height: 800, isMobile: true, hasTouch: true });
await go("/"); await shot("18-mobile360-dashboard");
await page.setViewport({ width: 768, height: 1024 });
await go("/"); await shot("19-tablet-dashboard");
if (errors.length) console.log("console errors:", errors.slice(0, 5));
await b.close();
console.log("v12 screenshots done");
