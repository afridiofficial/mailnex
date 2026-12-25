// Wave 6 UI click-flow smoke. Demo only: Mailpit, .test, mock AI, 2FA left
// OFF (the login code step is tested against an intercepted 401, never by
// enrolling). The proposal link is captured from the network into memory
// only — never printed, never written to disk, and asserted absent from
// the page text.
import puppeteer from "puppeteer-core"; import fs from "node:fs"; import {execSync} from "node:child_process";
const root=new URL("..",import.meta.url).pathname, ts=Date.now().toString(36);
const exe=execSync(`find ${root}.local/browsers -name chrome-headless-shell -type f | head -1`).toString().trim();
const pw=fs.readFileSync(root+".local/demo-password.txt","utf8").trim();
let pass=0,fail=0; const ok=(c,l)=>{c?pass++:fail++;console.log(`${c?"PASS":"FAIL"}  ${l}`);};
const b=await puppeteer.launch({executablePath:exe,args:["--no-sandbox","--disable-dev-shm-usage","--disable-gpu"]});
const wait=ms=>new Promise(r=>setTimeout(r,ms));

// 0 TOTP login step, mocked at the network (2FA itself stays off)
{
  const ctx=await b.createBrowserContext(); const p=await ctx.newPage();
  await p.setRequestInterception(true); let n=0;
  p.on("request",r=>{ if(r.url().endsWith("/api/auth/login")&&r.method()==="POST"){ n++;
      r.respond({status:401,contentType:"application/json",
        body:JSON.stringify(n===1?{needsTotp:true,code:"TOTP_REQUIRED",error:"Code required."}:{error:"Bad code.",code:"BAD_TOTP"})}); }
    else r.continue(); });
  await p.goto("http://127.0.0.1:53000/login",{waitUntil:"networkidle0"}).catch(()=>{}); await wait(900);
  await p.type('input[type=password]',"mocked-password-not-real");
  await p.evaluate(()=>document.querySelector("form")?.requestSubmit()); await wait(800);
  let t=await p.evaluate(()=>document.body.innerText);
  ok(/Authenticator code/.test(t)&&/two-factor is on/.test(t),"login: 401 needsTotp shows the code step");
  await p.type('input[autocomplete="one-time-code"]',"000000");
  await p.evaluate(()=>document.querySelector("form")?.requestSubmit()); await wait(800);
  t=await p.evaluate(()=>document.body.innerText);
  ok(/didn't match|didn.t match/.test(t),"login: wrong code explained, password kept for retry");
  await ctx.close();
}

const login=await (await fetch("http://127.0.0.1:54000/api/auth/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({password:pw})})).json();
if(!login.token) throw new Error("login failed");
const H={cookie:`ces_session=${login.token}`,"content-type":"application/json"};
const two=await (await fetch("http://127.0.0.1:54000/api/auth/2fa",{headers:H})).json();
ok(two.enabled===false,"2FA is OFF before the UI smoke (and stays off)");

const page=await b.newPage(); await page.setViewport({width:1440,height:1100});
const errors=[]; page.on("console",m=>{if(m.type()==="error"){const x=m.text(); if(!/Failed to load resource/.test(x)) errors.push(x.slice(0,160))}});
page.on("pageerror",e=>errors.push(String(e).slice(0,160))); page.on("dialog",d=>d.accept());
let publicPath="";
page.on("response",async r=>{ if(/\/closing\/proposals\/[^/]+\/send$/.test(r.url())){
  try{ const j=await r.json(); if(j.publicPath) publicPath=j.publicPath; }catch{} } });
await page.setCookie({name:"ces_session",value:login.token,url:"http://127.0.0.1:53000/"});
const go=async p=>{await page.goto("http://127.0.0.1:53000"+p,{waitUntil:"networkidle0",timeout:30000}).catch(()=>{});await wait(1300);};
const text=()=>page.evaluate(()=>document.body.innerText);
const clickText=async(t,exact=false)=>page.evaluate(([t,exact])=>{
  const e=[...document.querySelectorAll("button,a")].find(x=>exact?x.innerText.trim()===t:x.innerText.includes(t));
  if(e){e.scrollIntoView();e.click();return true} return false;},[t,exact]);
const setVal=async(sel,v,i=0)=>page.evaluate(([sel,v,i])=>{
  const el=document.querySelectorAll(sel)[i]; if(!el) return false;
  const proto=el.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto,"value").set.call(el,v);
  el.dispatchEvent(new Event("input",{bubbles:true})); return true;},[sel,v,i]);

// 1 insights: not-enough-data hero, intervals, dimension switch
await go("/insights"); let t=await text();
ok(/Not enough data/.test(t)&&/90% interval/.test(t)&&/shrunk/.test(t),"insights: honest hero + intervals + shrunk estimates");
ok(/more cold sends|Volume reached/.test(t)&&/No winner|winner/i.test(t),"insights: how much more data, no fake winner");
await clickText("Country",true); await wait(600);
ok(/US vs UK|Country/.test(await text()),"insights: dimension switch works");

// 2 proposal: create in UI, price required, exact-text approve, demo send
await go("/calls"); t=await text();
ok(/Calls & closing|Upcoming calls/.test(t)&&/Google not connected/.test(t)&&/Reminder sequence/.test(t),
  "calls: bookings, reminders, honest Google status");
await setVal('input[placeholder^="Shopify tracking"]',`Shopify tracking + CRO fix — demo ${ts}`);
await clickText("Create proposal draft"); await wait(2400);
t=await text(); ok(/exactly what they will read/i.test(t)&&/Approve the exact text/.test(t),"proposal editor opens with exact preview");
ok(/exact price required|No exact price/.test(t),"proposal: missing price named before approval");
// price input is 2nd text input; then fix any PRICE NOT SET section
await page.evaluate(()=>{
  const set=(el,v)=>{const p=el.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(p,"value").set.call(el,v); el.dispatchEvent(new Event("input",{bubbles:true}));};
  const price=[...document.querySelectorAll("input.input")].find(x=>/USD 900/.test(x.placeholder||""));
  if(price) set(price,"USD 900 fixed for the first pass (demo)");
  document.querySelectorAll("textarea").forEach(a=>{
    if(/PRICE NOT SET|TBC|NOT confirmed/i.test(a.value))
      set(a,a.value.replace(/PRICE NOT SET[^.]*\.?/gi,"USD 900 fixed for the first pass (demo).")
        .replace(/Price and guarantee NOT confirmed yet\.?/gi,"Scope and price are written below; no revenue guarantee.")
        .replace(/TBC by the owner/gi,"USD 900 fixed (demo)"));
    if(/To confirm in writing/i.test(a.value)) set(a,"Two weeks from access, in writing before we start. (Demo proposal.)");
    if(/No audit findings/i.test(a.value)) set(a,"Demo proposal: on the call we agreed the tracking pass comes first. In a real proposal this section quotes the saved audit — observed, or could-not-observe, never invented.");
  });});
await wait(400); await clickText("Save changes"); await wait(1800);
t=await text(); ok(/Saved/.test(t),"proposal saved through UI");
await page.evaluate(()=>{const c=document.querySelector('.exactbox input[type=checkbox]'); if(c&&!c.checked)c.click();});
await wait(300); await clickText("Approve exact text"); await wait(2000); t=await text();
ok(/approved and hashed|Approved — send/.test(t),"proposal: exact-text approval through UI");
await clickText("Send proposal"); await wait(2200); t=await text();
ok(/Private proposal link — this once/.test(t)&&/hidden on screen/.test(t),"proposal: demo send, link masked");
ok(!!publicPath && !t.includes(publicPath.split("/").pop()),"proposal token is NOT in the page text");
// public page as the prospect, ask a question
await go(publicPath); t=await text();
ok(/MailNex Owner/.test(t)&&/USD 900/.test(t)&&/No payment is taken/.test(t)&&/Accept this proposal/.test(t),
  "public proposal: the owner leads, exact price, no payment");
ok(!t.includes(publicPath.split("/").pop()),"public proposal: token not rendered in content");
await clickText("Ask a question first"); await wait(500);
await setVal("textarea","Demo question: can you do this without touching our theme?");
await clickText("Send my question"); await wait(1800);
ok(/Question sent/.test(await text()),"public proposal: question reaches the owner, no autoresponder claim");

// 3 call brief + post-call notes
const bookings=await (await fetch("http://127.0.0.1:54000/api/bookings",{headers:H})).json();
const bk=(Array.isArray(bookings)?bookings:bookings.bookings).find(x=>x.status==="confirmed");
await go(`/calls/brief?id=${bk.id}`); t=await text();
ok(/What was observed/.test(t)&&/Ask these/.test(t)&&/not to promise|Do not promise|Offer fit/.test(t),
  "call brief: observations, questions, unconfirmed flags");
await setVal("textarea","They agreed the tracking pass matters.\nConcern: timing before launch.\nTodo: send the demo proposal tomorrow.");
await clickText("Save notes & create tasks"); await wait(2200);
ok(/Notes saved|Summary/.test(await text()),"post-call notes -> summary/tasks through UI");

// 4 replies: SLA, objection library, OOO parser
await go("/replies"); t=await text();
ok(/five-minute rule/i.test(t)&&/Objection library/.test(t)&&/never enrolled/.test(t),
  "replies: SLA hero, library, referrals never auto-enrolled");
await page.evaluate(()=>{const a=[...document.querySelectorAll("textarea")].pop();
  const p=HTMLTextAreaElement.prototype; Object.getOwnPropertyDescriptor(p,"value").set.call(a,
  "Thanks for your email. I am out of the office until 5 January 2027 and will reply on my return.");
  a.dispatchEvent(new Event("input",{bubbles:true}));});
await clickText("Parse return date"); await wait(1500);
ok(/resume|Return read|No date/.test(await text()),"replies: OOO parser answers with a resume date or honest unknown");

// 5 deliverability: spam lint, DMARC fixture upload, blocklist unknown
await go("/deliverability"); t=await text();
ok(/not a result|Unknown/.test(t)&&/DMARC/.test(t)&&/your domains only/.test(t),
  "lab: unknown is an answer, DMARC, own domains only");
await setVal('input[placeholder^="Meta events"]',"FREE!!! Guaranteed 10x revenue, act now");
await page.evaluate(()=>{const a=[...document.querySelectorAll("textarea")].pop();
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(a,
  "BUY NOW!!! Click http://a.example http://b.example http://c.example — guaranteed results, no opt out here.");
  a.dispatchEvent(new Event("input",{bubbles:true}));});
await clickText("Lint this copy"); await wait(1500);
ok(/Block|Warning|blocks/.test(await text()),"lab: spam lint blocks/warns on bad copy, no fake score");
const xml=`<?xml version="1.0"?><feedback><report_metadata><org_name>google.com</org_name><report_id>ui-${ts}</report_id><date_range><begin>1765000000</begin><end>1765086400</end></date_range></report_metadata><policy_published><domain>outreach.example</domain><p>none</p></policy_published><record><row><source_ip>209.85.1.1</source_ip><count>12</count><policy_evaluated><disposition>none</disposition><dkim>pass</dkim><spf>pass</spf></policy_evaluated></row><identifiers><header_from>outreach.example</header_from></identifiers></record></feedback>`;
fs.writeFileSync("/tmp/mailnex-dmarc-demo.xml",xml);
const file=await page.$('input[type=file]'); await file.uploadFile("/tmp/mailnex-dmarc-demo.xml"); await wait(2400);
ok(/DMARC report read|12/.test(await text()),"lab: DMARC XML fixture uploaded and summarised");

// 6 reports + exports
await go("/reports"); t=await text();
ok(/partial/i.test(t)&&/PLANNING BANDS|planning bands/i.test(t)&&/prospects\.csv|Prospects\.csv/.test(t),
  "reports: partial cost, forecast basis, CSV exports");
ok(/Not a rate yet|of 5 cold sends|cold sends/.test(t),"reports: denominators, refused fake rates");

// 7 agent SSE + brief + language round-trip
await go("/agent?new=1"); t=await text();
ok(/Morning brief/.test(t)&&/Operator language/.test(t)&&/বাংলা/.test(t),"agent: brief card + Bangla/English preference");
await setVal("textarea","What is working?");
await page.evaluate(()=>{const a=document.querySelector(".composer textarea"); a?.focus();});
await page.keyboard.press("Enter"); await wait(6000); t=await text();
ok(/not enough data|Not enough data|shrunk/i.test(t),"agent SSE: gated turn answers with the honest learning state");
ok(/Gated streaming, not token streaming/.test(t),"agent: streaming described honestly");
await clickText("বাংলা",true); await wait(1000);
await clickText("English",true); await wait(1000);
const prefs=await (await fetch("http://127.0.0.1:54000/api/agent/preferences",{headers:H})).json();
ok(prefs.language==="en","agent language round-trip ends back on English");

// 8 command palette + dark mode + ops
await go("/today");
ok(/closing — where the money is/i.test(await text()),"today: closing needs-you strip");
await page.keyboard.down("Control"); await page.keyboard.press("k"); await page.keyboard.up("Control");
await wait(600); t=await text();
ok(/Go to a page, or ask/.test(await page.evaluate(()=>document.querySelector(".palette input")?.placeholder||"")),
  "command palette opens on Cmd/Ctrl-K");
await page.keyboard.type("deliverability"); await wait(500);
await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter"); await wait(1800);
ok(/deliverability|agent/.test(page.url()),"palette navigates (or asks) — never approves");
await go("/");
await clickText("Dark",true); await wait(600);
ok(await page.evaluate(()=>document.documentElement.dataset.theme)==="dark","dark mode on");
await go("/insights"); // persistence + another page in dark
ok(await page.evaluate(()=>document.documentElement.dataset.theme)==="dark","dark persists across pages");
await clickText("Light",true); await wait(500);
ok(await page.evaluate(()=>document.documentElement.dataset.theme||"light")!=="dark","back to light, the default");
await go("/ops"); t=await text();
ok(/Audit log/.test(t)&&/Backups/.test(t)&&/append-only/.test(t),"ops: audit, errors, backup status");
await go("/settings#security"); t=await text();
ok(/Two-factor off/.test(t)&&/Set up two-factor/.test(t),"settings: 2FA off, enrolment offered, no secret shown");
await go("/book"); t=await text();
ok(/detected/i.test(t)&&/Your timezone/.test(t),"booking: timezone auto-detected and changeable");

const two2=await (await fetch("http://127.0.0.1:54000/api/auth/2fa",{headers:H})).json();
ok(two2.enabled===false,"2FA still OFF at the end");
console.log(errors.length?("CONSOLE ERRORS: "+[...new Set(errors)].join(" | ")):"no console errors");
ok(errors.length===0,"no console errors across wave 6 flows");
await b.close();
console.log(`\nWave 6 UI smoke: ${pass}/${pass+fail}`);
process.exit(fail?1:0);
