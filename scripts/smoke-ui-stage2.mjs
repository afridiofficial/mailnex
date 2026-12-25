// Stage 2 UI click-flow smoke: offers CRUD/preview/set-default, campaign
// builder offer select, training, pilot pack, assets, planning, booking.
// Demo only, loopback, login via .local/demo-password.txt (never printed).
// Creates one throwaway draft offer and deletes it again through the UI.
import puppeteer from "puppeteer-core"; import fs from "node:fs"; import { execSync } from "node:child_process";
const root = new URL("..", import.meta.url).pathname;
const exe = execSync(`find ${root}.local/browsers -name chrome-headless-shell -type f | head -1`).toString().trim();
const pw = fs.readFileSync(root + ".local/demo-password.txt", "utf8").trim();
let pass = 0, fail = 0; const ok = (c, l) => { c ? pass++ : fail++; console.log(`${c ? "PASS" : "FAIL"}  ${l}`); };
const wait = ms => new Promise(r => setTimeout(r, ms));
for (const p of ["/offers", "/training", "/assets", "/planning"])
  ok((await fetch("http://127.0.0.1:53000" + p, { redirect: "manual" })).status === 307,
    `auth: ${p} redirects unauthenticated`);
const login = await (await fetch("http://127.0.0.1:54000/api/auth/login",
  { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: pw }) })).json();
const H = { cookie: `ces_session=${login.token}`, "content-type": "application/json" };
const api = async (p, m = "GET", b) => {
  const r = await fetch("http://127.0.0.1:54000" + p, { method: m, headers: H, ...(b ? { body: JSON.stringify(b) } : {}) });
  return { status: r.status, json: await r.json().catch(() => ({})) };
};
const b = await puppeteer.launch({ executablePath: exe, args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
const page = await b.newPage(); await page.setViewport({ width: 1440, height: 1100 });
const errors = [];
page.on("console", m => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text().slice(0, 160)); });
page.on("pageerror", e => errors.push(String(e).slice(0, 160)));
page.on("dialog", d => d.accept());
await page.setCookie({ name: "ces_session", value: login.token, url: "http://127.0.0.1:53000/" });
const go = async p => { await page.goto("http://127.0.0.1:53000" + p, { waitUntil: "networkidle0", timeout: 30000 }).catch(() => {}); await wait(1600); };
const text = async () => { await wait(300); return page.evaluate(() => document.body.innerText); };
const clickText = (t, exact = false) => page.evaluate(([t, exact]) => {
  const e = [...document.querySelectorAll("button,a")].find(x => !x.disabled &&
    (exact ? x.innerText.trim() === t : x.innerText.includes(t)));
  if (e) { e.scrollIntoView({ block: "center" }); e.click(); return true; } return false;
}, [t, exact]);
const setField = (label, value) => page.evaluate(([label, value]) => {
  const lab = [...document.querySelectorAll("label.field")].find(x => x.innerText.startsWith(label));
  const input = lab?.querySelector("input,textarea,select"); if (!input) return false;
  const proto = input.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype
    : input.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value").set.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true })); return true;
}, [label, value]);

// ---- offers list + editor
await go("/offers"); let t = await text();
ok(t.includes("Shopify Tracking + Conversion Fix") && t.includes("$499 fixed") && t.includes("Default")
  && t.includes("Confirmed") && t.includes("AI Sales Agent") && t.includes("$299/month"),
  "offers list: approved trio, price/default/confirmed badges");
ok(t.includes("Completeness") && t.includes("Launchable") && t.includes("Where this offer is used"),
  "offers editor: completeness + usage panels");
ok(!/NaN|undefined|\[object/.test(t), "offers: no NaN/undefined/object");

// search/filter
await setField("Search offers", "care plan"); await wait(700);
t = await page.evaluate(() => document.querySelector("tbody")?.innerText ?? "");
ok(t.includes("Tracking Care Plan") && !t.includes("AI Sales Agent"), "offers search filters the table");
await setField("Search offers", ""); await wait(700);

// preview tabs + price rule
await clickText("Preview — as they see it"); await wait(1800); t = await text();
ok(t.includes("Price rule") && t.includes("No price in this email") && t.includes("Email 4"),
  "preview: email 1, price rule visible");
const letter = async () => page.evaluate(() =>
  [...document.querySelectorAll(".letter")].at(-1)?.innerText ?? "");
await clickText("Email 2"); await wait(600); t = await letter();
ok(t.length > 20 && !t.includes("$499"), "preview email 2 carries no price (after reply/call)");
await clickText("Booking", true); await wait(600); t = await letter();
ok(t.includes("20-Minute Tracking Review") && !t.includes("$499"), "preview booking: approved copy, no price");
await clickText("Proposal", true); await wait(600); t = await text();
ok(t.includes("$499 fixed") && t.includes("Included"), "preview proposal: price + deliverables");
await clickText("Invoice", true); await wait(600); t = await text();
ok(t.includes("USD 499.00"), "preview invoice line");

// versions
await clickText("Version history"); await wait(1500); t = await text();
ok(/Current version v\d+/.test(t), "version history renders");

// create -> edit -> duplicate -> set-default guard -> delete (throwaway)
const ts = Date.now().toString(36);
await clickText("Create new offer"); await wait(600);
await setField("Name", `UI smoke offer ${ts}`);
await setField("Description", "Throwaway offer created by the Stage 2 UI smoke.");
await setField("Price amount", "123");
await setField("Deliverables", "One thing, done properly");
await setField("Call to action", "Want the breakdown?");
await clickText("Create offer", true); await wait(2200); t = await text();
ok(t.includes("Offer created"), "offers create through the UI");
const created = (await api("/api/offers?includeArchived=1&q=" + ts)).json.offers?.[0];
ok(!!created && created.status === "draft", "created offer is a draft in the API");
await clickText("Duplicate", true); await wait(2200); t = await text();
ok(/Draft copy/.test(t), "duplicate through the UI is a draft copy");
const copy = (await api("/api/offers?includeArchived=1&q=" + ts)).json.offers?.find(o => o.id !== created.id);
ok(!!copy, "duplicate exists in API");
// set-default on a draft must refuse kindly
await clickText("Set as default"); await wait(1800); t = await text();
ok(/only an active offer can be the default/i.test(t), "set-default refuses a draft, kindly");
// activate + set default + restore approved default, all through UI/API verify
await page.evaluate(() => { const sels = [...document.querySelectorAll("label.field select")];
  const sel = sels.find(x => [...x.options].some(o => o.value === "archived") && x.closest(".cols"));
  if (sel) { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(sel, "active");
    sel.dispatchEvent(new Event("input", { bubbles: true }));
    sel.dispatchEvent(new Event("change", { bubbles: true })); } });
await wait(400);
await clickText(/Save — creates version/.source ? "Save — creates version" : "Save"); await wait(2200);
await clickText("Set as default"); await wait(2000); t = await text();
ok(t.includes("Default set"), "set-default through the UI");
const defNow = (await api("/api/offers/default")).json.offer;
ok(!!copy && defNow?.id === copy.id, "API confirms the new default");
const approved = (await api("/api/offers?includeArchived=1")).json.offers
  .find(o => o.slug === "shopify-tracking-conversion-fix-7-days");
await api(`/api/offers/${approved.id}/set-default`, "POST", {});
ok((await api("/api/offers/default")).json.offer?.id === approved.id,
  "approved $499 offer restored as default");
// delete the copy through the UI (unused -> allowed), original via API cleanup
await go(`/offers?id=${copy.id}`); await wait(800);
await clickText("Delete…"); await wait(2200); t = await text();
ok(t.includes("Offer deleted"), "delete unused offer through the UI with confirm");
await api(`/api/offers/${created.id}`, "DELETE", { confirm: true });

// ---- campaign builder offer picker
await go("/campaigns/builder"); t = await text();
ok(t.includes("Shopify Tracking + Conversion Fix") && t.includes("$499 fixed")
  && t.includes("Snapshot:") && t.includes("Launchable"),
  "builder offer picker: price/status/completeness + snapshot note");
ok(t.includes("Sequence angles") || t.includes("angles"), "builder shows offer sequence angles");

// ---- dashboard offer card
await go("/"); t = await text();
ok(t.includes("What you are selling") && t.includes("$499 fixed") && t.includes("$299/month"),
  "dashboard offer card: approved $499, upsell, care");

// ---- pilot pack
await go("/pilot"); t = await text();
ok(t.includes("Pilot launch pack") && t.includes("PILOT DRAFT — not launched")
  && t.includes("Day-by-day runbook") && t.includes("Stop rules") && t.includes("Seed-test plan"),
  "pilot pack: draft label, runbook, stop rules, seed plan");
ok(t.includes("Offer step — confirmed") && t.includes("$499 fixed"), "pilot wizard offer step confirmed");

// ---- training
await go("/training"); t = await text();
ok(t.includes("Practice inbox") && t.includes("simulated") && t.includes("no send button"),
  "training: practice inbox, simulation labelled");
await page.evaluate(() => document.querySelector('input[type="radio"]')?.click());
await wait(400); await clickText("Score my reply"); await wait(2000); t = await text();
ok(/Score \d+ \/ 100/.test(t) && t.includes("nothing was sent"), "training: scored with feedback, nothing sent");

// ---- assets
await go("/assets"); t = await text();
ok(t.includes("One-page offer sheet") && t.includes("$499 fixed") && t.includes("Print / save as PDF"),
  "assets: offer sheet from approved offer");
await clickText("Email signature"); await wait(700); t = await text();
ok(t.includes("MailNex Owner") && t.includes("Copy HTML"), "assets: signature generator");
await clickText("Landing section HTML"); await wait(700); t = await text();
ok(t.includes("does not deploy") && t.includes("Download"), "assets: landing HTML download, not deployed");

// ---- planning
await go("/planning"); t = await text();
ok(t.includes("Capacity planner") && t.includes("Revenue forecast") && t.includes("Goal tracker")
  && t.includes("$499"), "planning: capacity + forecast + goal");

// ---- booking public
await go("/book"); t = await text();
ok(t.includes("20-Minute Tracking Review") && !t.includes("$499"),
  "public /book: approved headline, no price");

// ---- settings links to offers, no duplicate editor
await go("/settings"); t = await text();
ok(t.includes("Offers have their own home") && !t.includes("Save offer"),
  "settings: links to /offers, duplicate editor gone");

// ---- insights offer dimension
await go("/insights"); t = await text();
ok(t.includes("Offer"), "insights: offer dimension present");

// ---- mobile offers
await page.setViewport({ width: 390, height: 844 });
await go("/offers"); t = await text();
const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
ok(t.includes("Shopify Tracking") && overflow <= 2, `mobile offers usable, overflow ${overflow}px`);

ok(errors.length === 0, "no console/page errors", );
if (errors.length) console.log("errors:", errors.slice(0, 5));
await b.close();
console.log(`---- stage2 UI smoke: ${pass} passed, ${fail} failed ----`);
process.exit(fail ? 1 : 0);
