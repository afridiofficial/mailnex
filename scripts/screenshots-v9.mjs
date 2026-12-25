// v9 screenshots (Stage 2): offers list/editor/preview, builder offer,
// booking, pilot pack, training, assets, planning, dashboard card, mobile.
// Demo loopback only; password read locally, never printed; refuses any shot
// whose page text carries key/cookie/connection-string material.
import puppeteer from "puppeteer-core"; import fs from "node:fs"; import { execSync } from "node:child_process";
const root = new URL("..", import.meta.url).pathname, out = root + "docs/screenshots/v9";
const only = process.argv[2] ? new Set(process.argv[2].split(",")) : null;
const exe = execSync(`find ${root}.local/browsers -name chrome-headless-shell -type f | head -1`).toString().trim();
const pw = fs.readFileSync(root + ".local/demo-password.txt", "utf8").trim();
const login = await (await fetch("http://127.0.0.1:54000/api/auth/login",
  { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: pw }) })).json();
if (!login.token) throw new Error("login failed");
fs.mkdirSync(out, { recursive: true });
const b = await puppeteer.launch({ executablePath: exe, args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
const page = await b.newPage(); await page.setViewport({ width: 1440, height: 1100 });
const errors = [];
page.on("console", m => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text().slice(0, 160)); });
page.on("pageerror", e => errors.push(String(e).slice(0, 160)));
page.on("dialog", d => d.accept());
await page.setCookie({ name: "ces_session", value: login.token, url: "http://127.0.0.1:53000/" });
const wait = ms => new Promise(r => setTimeout(r, ms));
const go = async p => { await page.goto("http://127.0.0.1:53000" + p, { waitUntil: "networkidle0", timeout: 30000 }).catch(() => {}); await wait(1700); };
const clickText = (t, exact = false) => page.evaluate(([t, exact]) => {
  const e = [...document.querySelectorAll("button,a")].find(x => !x.disabled &&
    (exact ? x.innerText.trim() === t : x.innerText.includes(t)));
  if (e) { e.scrollIntoView({ block: "center" }); e.click(); return true; } return false;
}, [t, exact]);
const scrollText = (t) => page.evaluate(t => {
  const e = [...document.querySelectorAll("h3,h4,b,p")].find(x => x.innerText?.includes(t));
  if (e) window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - 80);
}, t);
async function shot(name) {
  if (only && !only.has(name)) return;
  const body = await page.evaluate(() => document.body.innerText);
  for (const [kind, re] of [["mnx", /mnx_[A-Za-z0-9]{6,}/], ["cookie", /ces_session=[A-Za-z0-9]/],
    ["pg", /postgres:\/\/[^ ]*@/], ["sk", /(?<![A-Za-z])sk-[A-Za-z0-9]{16,}/]]) {
    const m = body.match(re);
    if (m) throw new Error(`SECRET-SHAPED (${kind}, len ${m[0].length}) TEXT VISIBLE in ${name} - refusing to shoot`);
  }
  if (/NaN|undefined|\[object/.test(body)) console.log(`WARN ${name}: NaN/undefined/object in text`);
  await page.screenshot({ path: `${out}/${name}.png` }); console.log(name);
}

await go("/offers"); await shot("01-offers-list");
await page.evaluate(() => { const e = document.querySelector("#offer-editor");
  if (e) window.scrollTo(0, e.getBoundingClientRect().top + window.scrollY - 70); });
await wait(500); await shot("02-offers-editor");
await page.evaluate(() => window.scrollTo(0, 0));
await clickText("Preview — as they see it"); await wait(1800);
await scrollText("Price rule"); await wait(500); await shot("03-offers-preview");
await go("/campaigns/builder"); await shot("04-campaign-builder-offer");
await go("/book"); await shot("05-booking");
await go("/pilot"); await shot("06-pilot-pack");
await scrollText("Day-by-day runbook"); await wait(500); await shot("07-pilot-runbook");
await go("/training");
await page.evaluate(() => document.querySelector('input[type="radio"]')?.click());
await wait(400); await clickText("Score my reply"); await wait(2000);
await page.evaluate(() => window.scrollTo(0, 0)); await shot("08-training");
await go("/assets"); await shot("09-assets-offer-sheet");
await go("/planning"); await shot("10-planning");
await go("/"); await scrollText("What you are selling"); await page.evaluate(() => window.scrollBy(0, -90)); await wait(500);
await shot("11-dashboard-offer-card");
await page.setViewport({ width: 390, height: 844 });
await go("/offers"); await shot("12-mobile-offers");
await go("/pilot"); await shot("13-mobile-pilot");
await go("/training"); await shot("14-mobile-training");
await go("/"); await shot("15-mobile-dashboard");
if (errors.length) console.log("console errors:", errors.slice(0, 5));
await b.close();
console.log("v9 screenshots done");
