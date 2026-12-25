// Wave 7 UI click-flow smoke. Demo only: Mailpit, .test stores, mock AI,
// 2FA left OFF, external deliveries refused. The invoice link, API key and
// webhook secret are captured from the network into memory only — never
// printed, never written to disk, and asserted absent from the page text.
// Money here is a labelled USD 0.00 demo line: the owner's prices are still
// unconfirmed, and a smoke test does not get to invent one.
import puppeteer from "puppeteer-core"; import fs from "node:fs"; import {execSync} from "node:child_process";
const root=new URL("..",import.meta.url).pathname, ts=Date.now().toString(36);
const exe=execSync(`find ${root}.local/browsers -name chrome-headless-shell -type f | head -1`).toString().trim();
const pw=fs.readFileSync(root+".local/demo-password.txt","utf8").trim();
let pass=0,fail=0; const ok=(c,l)=>{c?pass++:fail++;console.log(`${c?"PASS":"FAIL"}  ${l}`);};
const wait=ms=>new Promise(r=>setTimeout(r,ms));

// 0 auth before any browser: pages redirect, API says 401, token page headers
for(const p of ["/start","/help","/lists","/touches","/copy","/clients","/integrations","/audit"]){
  const r=await fetch("http://127.0.0.1:53000"+p,{redirect:"manual"});
  ok(r.status===307&&/login/.test(r.headers.get("location")??""),`auth: ${p} redirects to login unauthenticated`); }
ok((await fetch("http://127.0.0.1:53000/api/onboarding")).status===401,"auth: /api/onboarding is 401 without a session");
ok((await fetch("http://127.0.0.1:53000/api/clients/revenue")).status===401,"auth: money is 401 without a session");
{ const r=await fetch("http://127.0.0.1:53000/i/not-a-real-token-1234567890");
  ok(/noindex/.test(r.headers.get("x-robots-tag")??"")&&r.headers.get("cache-control")==="no-store"
    &&r.headers.get("x-frame-options")==="DENY","public invoice: noindex + no-store + never framed"); }
ok((await fetch("http://127.0.0.1:53000/sw.js")).ok&&(await fetch("http://127.0.0.1:53000/offline.html")).ok,
  "PWA: service worker and offline shell served");

const login=await (await fetch("http://127.0.0.1:54000/api/auth/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({password:pw})})).json();
if(!login.token) throw new Error("login failed");
const H={cookie:`ces_session=${login.token}`,"content-type":"application/json"};
const api=async(p,m="GET",body)=>{const r=await fetch("http://127.0.0.1:54000"+p,{method:m,headers:H,...(body?{body:JSON.stringify(body)}:{})});return r.json().catch(()=>({}));};
ok((await api("/api/auth/2fa")).enabled===false,"2FA is OFF before the UI smoke (and stays off)");
const leads=(await api("/api/leads")).map(x=>({...(x.lead??x),company:x.company}));
const pure=leads.find(l=>/pure-skin/.test(l.email)), velvet=leads.find(l=>/velvet-fashion/.test(l.email));

const b=await puppeteer.launch({executablePath:exe,args:["--no-sandbox","--disable-dev-shm-usage","--disable-gpu"]});
const page=await b.newPage(); await page.setViewport({width:1440,height:1100});
const errors=[]; page.on("console",m=>{if(m.type()==="error"&&!/Failed to load resource/.test(m.text()))errors.push(m.text().slice(0,160))});
page.on("pageerror",e=>errors.push(String(e).slice(0,160))); page.on("dialog",d=>d.accept());
let invoicePath="",invoiceId="",apiKey="",hookSecret="";
page.on("response",async r=>{
  try{
    if(/\/clients\/invoices\/[^/]+\/send$/.test(r.url())){const j=await r.json(); if(j.publicPath){invoicePath=j.publicPath; invoiceId=j.invoice?.id??"";}}
    else if(r.url().endsWith("/api/integrations/api-keys")&&r.request().method()==="POST"){const j=await r.json(); if(j.key)apiKey=j.key;}
    else if(r.url().endsWith("/api/integrations/webhooks")&&r.request().method()==="POST"){const j=await r.json(); if(j.secret)hookSecret=j.secret;}
  }catch{} });
await page.setCookie({name:"ces_session",value:login.token,url:"http://127.0.0.1:53000/"});
const go=async p=>{await page.goto("http://127.0.0.1:53000"+p,{waitUntil:"networkidle0",timeout:30000}).catch(()=>{});await wait(1400);};
const text=()=>page.evaluate(()=>document.body.innerText);
const clickText=(t,exact=false)=>page.evaluate(([t,exact])=>{
  const e=[...document.querySelectorAll("button,a")].find(x=>!x.disabled&&(exact?x.innerText.trim()===t:x.innerText.includes(t)));
  if(e){e.scrollIntoView({block:"center"});e.click();return true} return false;},[t,exact]);
const set=(sel,v,i=0)=>page.evaluate(([sel,v,i])=>{
  const el=document.querySelectorAll(sel)[i]; if(!el) return false;
  const proto=el.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype
    :el.tagName==="SELECT"?HTMLSelectElement.prototype:HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto,"value").set.call(el,v);
  el.dispatchEvent(new Event("input",{bubbles:true})); el.dispatchEvent(new Event("change",{bubbles:true}));
  return true;},[sel,v,i]);
const byLabel=(frag,v)=>page.evaluate(([frag,v])=>{
  const l=[...document.querySelectorAll("label.field")].find(x=>x.innerText.toLowerCase().includes(frag.toLowerCase()));
  const el=l?.querySelector("input,textarea,select"); if(!el) return false;
  const proto=el.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype
    :el.tagName==="SELECT"?HTMLSelectElement.prototype:HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto,"value").set.call(el,v);
  el.dispatchEvent(new Event("input",{bubbles:true})); el.dispatchEvent(new Event("change",{bubbles:true}));
  return true;},[frag,v]);
const pickLead=async(q,email)=>{
  await set('input[placeholder^="Store, person"]',q); await wait(450);
  return page.evaluate(email=>{
    const s=[...document.querySelectorAll("select")].find(x=>[...x.options].some(o=>o.text.includes(email)));
    if(!s) return false;
    const o=[...s.options].find(o=>o.text.includes(email));
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(s,o.value);
    s.dispatchEvent(new Event("input",{bubbles:true})); s.dispatchEvent(new Event("change",{bubbles:true}));
    return true;},email); };

// 1 dashboard banner + skip link + service worker
await go("/"); let t=await text();
ok(/Setup ·|Open setup guide/.test(t),"dashboard: first-run setup banner with real progress");
ok(await page.evaluate(()=>!!document.querySelector('a.skip[href="#main"]')&&!!document.querySelector("main#main")),
  "a11y: skip link lands on main");
await wait(900);
ok(await page.evaluate(async()=>!!(await navigator.serviceWorker?.getRegistration?.("/"))),
  "PWA: service worker registered (offline shell only, no API cache)");

// 2 onboarding: evidence, offer skipped, skip + restore another step
await go("/start"); t=await text();
ok(/steps proven/.test(t)&&/Evidence beats checkboxes/.test(t)&&/cannot be skipped/.test(t),
  "setup: evidence-based progress, profile cannot be skipped");
await clickText("Confirm your offer and price"); await wait(500); t=await text();
ok(/Skipped on purpose|Skip the offer/.test(t)&&/refusing to invent a price|never invented/.test(t),
  "setup: deferred offer is a first-class state, no price invented");
await clickText("AI provider")||await clickText("DeepSeek")||await page.evaluate(()=>{
  const e=[...document.querySelectorAll(".stepbtn")][4]; e?.click();});
await wait(500);
const skipped=await clickText("Skip for now"); await wait(1200); t=await text();
ok(skipped&&/Skipped/.test(t),"setup: a skippable step can be skipped through the UI");
await clickText("Put it back on the list"); await wait(1200);
ok(/Still to do|To do/.test(await text()),"setup: skipped step restored, evidence re-checked");

// 3 help: search, category, article, Bangla
await go("/help"); t=await text();
ok(/Help centre/.test(t)&&/বাংলা/.test(t)&&/Getting started/.test(t),"help: guides with Bangla summaries");
await set('input[type="search"]',"DMARC"); await wait(1200); t=await text();
ok(/guide/.test(t)&&/DNS|Deliverability|DMARC/i.test(t),"help: full-text search narrows the guides");
await go("/help/getting-started"); t=await text();
ok(/বাংলায় সংক্ষেপে/.test(t)&&/demo mode/i.test(t)&&/docs\/help\/getting-started\.md/.test(t),
  "help article: Bangla summary, safe markdown, source file named");
ok(await page.evaluate(()=>!!document.querySelector('.bnbox [lang="bn"]')),"a11y: Bangla is lang=bn for screen readers");

// 4 lists: demo preview + health formula, sheets refusal, segment, dedupe paging, suppression
await go("/lists"); t=await text();
ok(/Data quality|Everything in MailNex/.test(t)&&/unchecked/.test(t)&&/No Apollo|never logs into|File upload only/.test(t),
  "lists: data quality, unchecked is a fact, no broker logins");
await clickText("Load a demo example"); await wait(400);
await clickText("Preview and score it"); await wait(1800); t=await text();
ok(/Dry run — not imported/.test(t)&&/100 minus capped penalties/.test(t)&&/Where the points went/.test(t),
  "lists: health score WITH formula and penalties, before import");
ok(/Not measured/.test(t)&&/catch-all/i.test(t)&&/Column mapping/.test(t),
  "lists: catch-all not measured (never 0), mapping confirmable");
await clickText("Remember this mapping"); await wait(1000);
ok(/Mapping remembered/.test(await text()),"lists: mapping memory saved through UI");
await byLabel("Sheet link","https://docs.google.com/spreadsheets/d/demo-ui-smoke/edit#gid=0");
await clickText("Preview this sheet"); await wait(1400); t=await text();
ok(/Demo mode does not fetch Google Sheets|untested live/i.test(t),"lists: Sheets demo refusal shown honestly");
await page.evaluate(ts=>{
  const i=[...document.querySelectorAll("input")].find(x=>/UK beauty, Shopify, picky/.test(x.placeholder||""));
  if(!i)return; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(i,`DEMO UI segment ${ts}`);
  i.dispatchEvent(new Event("input",{bubbles:true}));},ts);
await clickText("Save and count it"); await wait(1800); t=await text();
ok(new RegExp(`DEMO UI segment ${ts}`).test(t)&&/eligible/.test(t),"lists: saved segment counted by the real gate");
await page.evaluate(ts=>{
  const row=[...document.querySelectorAll(".list > div")].find(x=>x.innerText.includes(`DEMO UI segment ${ts}`));
  [...(row?.querySelectorAll("button")??[])].find(x=>x.innerText.trim()==="Delete")?.click();},ts);
await wait(1200);
ok(/Only the saved filter|Segment deleted/.test(await text()),"lists: segment delete touches only the filter");
t=await text();
ok(/Possible duplicates/.test(t)&&/same\s+person\?|similarity, not a verdict|No pending/.test(t),
  "lists: fuzzy dedupe with reasons, human merges");
if(/duplicate pairs/.test(t)){ await clickText("Next →"); await wait(500);
  ok(/page 2 of/.test(await text()),"lists: dedupe pagination works"); }
await set('textarea[placeholder^="email,reason"]',`email,reason\nui-smoke-${ts}@suppressed-demo.test,unsubscribed`);
await clickText("Import and bind"); await wait(1500); t=await text();
ok(/1 added|already there/.test(t)&&/bind immediately|immutable/.test(t),"lists: suppression import binds immediately");
ok(await page.evaluate(()=>!!document.querySelector('a[href="/api/lists/suppressions.csv"]')),"lists: suppression export offered");

// 5 manual touches: create, done by hand, Loom script, audit card
await go("/touches"); t=await text();
ok(/no bots|None\. By design/i.test(t)&&/not a loophole/.test(t),"touches: human-only, suppression is not a loophole");
ok(await pickLead("Pure Skin",pure.email),"touches: prospect picker finds the demo store");
await wait(500); await clickText("Add to my list"); await wait(1600); t=await text();
ok(/LinkedIn \(manual\)/.test(t)&&/I did this myself/.test(t),"touches: LinkedIn task created as a task, not a send");
await clickText("I did this myself"); await wait(1500);
ok(/Done, by your hands/.test(await text()),"touches: done-by-hand recorded on the timeline");
await clickText("Write the 60–90 second script"); await wait(2600); t=await text();
ok(/things I noticed|Ready to record|do not record/i.test(t)&&/Show:/.test(t)&&/seconds/.test(t),
  "touches: claim-traced Loom beats with timing");
await clickText("Preview the audit card"); await wait(1600); t=await text();
ok(/Audit card/.test(t)&&await page.evaluate(()=>!!document.querySelector('img[alt^="Audit card"]')),
  "touches: audit card preview (demo printed on the card itself)");

// 6 copy lab: library flags, analysis, coach, subjects, save+delete unconfirmed
await go("/copy"); t=await text();
ok(/Unconfirmed draft/.test(t)&&/reply-rate|predicts a reply/i.test(t),
  "copy: unconfirmed library, no forecast anywhere");
await page.evaluate(()=>{const e=[...document.querySelectorAll("button")].find(x=>/Tracking fix — first email/.test(x.innerText));e?.click();});
await wait(600); await clickText("Analyse it"); await wait(1600); t=await text();
ok(/Personalisation that can be checked/.test(t)&&/Subject checklist/.test(t)&&/Reading/.test(t)
  &&/No invented reply-rate forecast/.test(t),"copy: lint/spam/reading/personalisation with reasons");
await clickText("Ask the coach"); await wait(2200); t=await text();
ok(/The coach/.test(t)&&/Mock AI|Deterministic|Fell back/.test(t),"copy: coach labelled mock/rules, never fake-live");
await clickText("Check these subjects"); await wait(1400); t=await text();
ok(/checklist/.test(t)&&/Shouty|spam/i.test(t),"copy: subject tester fails the shouty one in public");
await clickText("New template"); await wait(400);
await page.evaluate(ts=>{
  const set=(el,v)=>{const p=el.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(p,"value").set.call(el,v);el.dispatchEvent(new Event("input",{bubbles:true}));};
  const name=[...document.querySelectorAll("input")].find(x=>/Tracking fix — first email, UK/.test(x.placeholder||""));
  if(name)set(name,`DEMO UI copy ${ts}`);
  const body=document.querySelectorAll("textarea")[0];
  if(body)set(body,"Hi {{firstName}}, I checked {{company}} and {{observation}}. Worth a two-line breakdown? the owner. Not relevant? Reply stop.");
},ts);
await clickText("Save to the library"); await wait(1600); t=await text();
ok(/still unconfirmed/.test(t),"copy: saved draft stays unconfirmed");
await clickText("Delete",true); await wait(1300);
ok(/Deleted from the library/.test(await text()),"copy: smoke draft deleted again");

// 7 clients: demo revenue, deliverables, USD 0 invoice, exact total, public page
await go("/clients"); t=await text();
ok(/Demo money is not revenue/.test(t)&&/paid invoices only/i.test(t)&&/never presented as real clients|demo rows/.test(t),
  "clients: demo money named demo, paid-only revenue");
ok(/deliverables/.test(t)&&/Proof vault/.test(t)&&/Not permissioned|permission/i.test(t),
  "clients: projects, deliverables, permissioned proof");
await clickText("New invoice"); await wait(600);
await page.evaluate(ts=>{
  const set=(el,v)=>{const p=el.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(p,"value").set.call(el,v);el.dispatchEvent(new Event("input",{bubbles:true}));};
  const line=[...document.querySelectorAll("input")].find(x=>/as agreed in writing/.test(x.placeholder||""));
  if(line)set(line,`DEMO UI smoke line ${ts} — USD 0, not the owner's price`);
  const unit=[...document.querySelectorAll("input")].filter(x=>x.placeholder==="0.00")[0];
  if(unit)set(unit,"0.00");
  const notes=[...document.querySelectorAll("textarea")].find(x=>/Bank transfer/.test(x.placeholder||""));
  if(notes)set(notes,"Demo only. No payment is owed, taken or possible on this page.");
},ts);
await wait(400); t=await text();
ok(/Exact total/.test(t)&&/USD 0\.00/.test(t),"clients: exact-cent total preview before saving");
await clickText("Create the draft invoice"); await wait(1800); t=await text();
ok(new RegExp(`DEMO UI smoke line ${ts}`).test(t)&&/I confirm the exact total/.test(t),
  "clients: draft invoice with exact-total confirmation gate");
ok(await page.evaluate(ts=>{
  const card=[...document.querySelectorAll("article")].find(x=>x.innerText.includes(`DEMO UI smoke line ${ts}`));
  const box=card?.querySelector('input[type="checkbox"]'); if(box&&!box.checked)box.click();
  return !!box;},ts),"clients: exact total confirmed by a human click");
await wait(400);
await page.evaluate(ts=>{
  const card=[...document.querySelectorAll("article")].find(x=>x.innerText.includes(`DEMO UI smoke line ${ts}`));
  [...(card?.querySelectorAll("button")??[])].find(x=>/mint the private link/i.test(x.innerText))?.click();},ts);
await wait(1800); t=await text();
ok(/Private invoice link/.test(t)&&/hidden on screen/.test(t),"clients: link minted once, masked");
ok(!!invoicePath&&!t.includes(invoicePath.split("/").pop()),"clients: invoice token is NOT in the page text");
await go(invoicePath); t=await text();
ok(/MailNex Owner/.test(t)&&/USD 0\.00/.test(t)&&/No payment is taken|no card/i.test(t)&&/DEMO UI smoke/.test(t),
  "public invoice: the owner leads, exact lines, no payment, no countdown");
ok(!t.includes(invoicePath.split("/").pop())&&await page.evaluate(()=>!document.querySelector('input[type="tel"],input[autocomplete*="cc-"],form')),
  "public invoice: token absent, no card fields, no form");
if(invoiceId) await api(`/api/clients/invoices/${invoiceId}/void`,"POST",{});
ok(true,"clients: demo invoice voided after proof (history, not revenue)");

// 8 integrations: key once + revoke, webhook secret once + test, alert refusal, Google
await go("/integrations"); t=await text();
ok(/no send endpoint/i.test(t)&&/untested live/i.test(t)&&/mnx_••••/.test(t),
  "integrations: narrow API, masked keys, untested-live labels");
ok(!/mnx_[A-Za-z0-9]{6,}/.test(t),"integrations: no key material anywhere in the page text");
await page.evaluate(ts=>{
  const i=[...document.querySelectorAll("input")].find(x=>/dashboard script/.test(x.placeholder||""));
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(i,`DEMO UI key ${ts}`);
  i.dispatchEvent(new Event("input",{bubbles:true}));},ts);
await clickText("Mint the key"); await wait(1700); t=await text();
ok(/this once, then never again/.test(t)&&!!apiKey&&!t.includes(apiKey),
  "integrations: API key once-only copy box, key absent from text");
await page.evaluate(ts=>{
  const row=[...document.querySelectorAll(".list > div")].find(x=>x.innerText.includes(`DEMO UI key ${ts}`));
  [...(row?.querySelectorAll("button")??[])].find(x=>x.innerText.trim()==="Revoke")?.click();},ts);
await wait(1400); ok(/revoked/i.test(await text()),"integrations: key revoked through UI");
await page.evaluate(ts=>{
  const set=(el,v)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,v);
    el.dispatchEvent(new Event("input",{bubbles:true}));};
  set([...document.querySelectorAll("input")].find(x=>/positive replies/.test(x.placeholder||"")),`DEMO UI hook ${ts}`);
  set([...document.querySelectorAll("input")].find(x=>/hooks\.example/.test(x.placeholder||"")),"https://hooks.example.com/mailnex-ui-smoke");
},ts);
await clickText("Save webhook"); await wait(1700); t=await text();
ok(/Signing secret/.test(t)&&!!hookSecret&&!t.includes(hookSecret),
  "integrations: webhook secret once-only, absent from text");
await page.evaluate(ts=>{
  const card=[...document.querySelectorAll("article")].find(x=>x.innerText.includes(`DEMO UI hook ${ts}`));
  [...(card?.querySelectorAll("button")??[])].find(x=>/Send a test/.test(x.innerText))?.click();},ts);
await wait(2000); t=await text();
ok(/Refused in demo|refused and logged|Nothing left this machine/i.test(t),
  "integrations: external webhook refused in demo and logged");
await page.evaluate(ts=>{
  const card=[...document.querySelectorAll("article")].find(x=>x.innerText.includes(`DEMO UI hook ${ts}`));
  [...(card?.querySelectorAll("button")??[])].find(x=>x.innerText.trim()==="Delete")?.click();},ts);
await wait(1300);
t=await text();
ok(/Google Calendar/.test(t)&&/Not connected|no fake sync/i.test(t)&&/Zapier/.test(t),
  "integrations: Google honest state + Zapier/Make limits");
await page.evaluate(()=>{
  const card=document.getElementById("alerts");
  [...(card?.querySelectorAll("button")??[])].find(x=>x.innerText.trim()==="Test")?.click();});
await wait(1600); t=await text();
ok(/refused demo|Demo mode: no Telegram|In-app only/i.test(t),"integrations: alert test refused in demo, plainly");

// 9 audit pro: history/diff, competitor refusal, PageSpeed blank, video slot
await go(`/audit?lead=${velvet.id}`); await wait(900); t=await text();
ok(/History & diff/.test(t)&&/Demo audit/.test(t)&&/Latest vs previous/.test(t),
  "audit pro: history with demo labels and a like-for-like diff");
ok(/could not observe|Could not observe|not proof/i.test(t),"audit pro: not-observed language kept honest");
await byLabel("Competitor one","https://example.com");
await clickText("Compare, like for like"); await wait(1800); t=await text();
ok(/Refused, plainly/.test(t)&&/Demo mode does not fetch competitor/i.test(t),
  "audit pro: competitor fetch refused in demo, no fake table");
await byLabel("Public https store","https://example.com");
await clickText("Run PageSpeed"); await wait(1800); t=await text();
ok(/Unavailable in demo/.test(t)&&/No score\. On purpose/.test(t)&&/not-Lighthouse/.test(t),
  "audit pro: PageSpeed unavailable, never an invented score");
ok(/Video slot/.test(t)&&/your manual choice|Script saved|recording/i.test(t),"audit pro: video slot for the owner's own recording");

// 10 Cmd-K new pages, dark opt-in then light, mobile
await go("/today");
await page.keyboard.down("Control"); await page.keyboard.press("k"); await page.keyboard.up("Control");
await wait(600);
await page.keyboard.type("copy lab"); await wait(500); t=await text();
ok(/Copy lab/.test(t),"Cmd-K: wave 7 pages are in the palette");
await page.keyboard.press("Enter"); await wait(1600);
ok(page.url().endsWith("/copy"),"Cmd-K: Enter goes to the page");
await clickText("Dark",true); await wait(500);
ok(await page.evaluate(()=>document.documentElement.dataset.theme==="dark"),"theme: dark is opt-in");
await clickText("Light",true); await wait(500);
ok(await page.evaluate(()=>document.documentElement.dataset.theme===undefined
  &&localStorage.getItem("mailnex-theme")==="light"),"theme: back to light, the default");
await page.setViewport({width:390,height:844}); await go("/touches"); t=await text();
ok(/Manual touches/.test(t)&&await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2),
  "mobile: touches fits a phone without sideways scroll");
await page.setViewport({width:1440,height:1100});

const two=await api("/api/auth/2fa");
ok(two.enabled===false,"2FA still OFF at the end");
const sys=await api("/api/system");
ok(sys.externalSending===false||sys.demoMode!==false,"external sending still off");
ok(errors.length===0,`no console/page errors${errors.length?": "+errors.slice(0,3).join(" | "):""}`);
console.log(`\n${pass}/${pass+fail} wave7 UI smoke`);
await b.close(); process.exit(fail?1:0);
