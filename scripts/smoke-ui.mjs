// UI click-flow smoke (pilot wave). Demo only: .test mailbox, Mailpit,
// mock AI. Password from .local file, never printed. Writes real demo rows
// (a draft campaign etc.) — test history, labelled demo in the name.
import puppeteer from "puppeteer-core"; import fs from "node:fs"; import {execSync} from "node:child_process";
const root=new URL("..",import.meta.url).pathname, ts=Date.now().toString(36);
const exe=execSync(`find ${root}.local/browsers -name chrome-headless-shell -type f | head -1`).toString().trim();
const pw=fs.readFileSync(root+".local/demo-password.txt","utf8").trim();
const login=await (await fetch("http://127.0.0.1:54000/api/auth/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({password:pw})})).json();
if(!login.token) throw new Error("login failed");
const H={cookie:`ces_session=${login.token}`,"content-type":"application/json"};
let pass=0,fail=0; const ok=(c,l)=>{c?pass++:fail++;console.log(`${c?"PASS":"FAIL"}  ${l}`);};
const b=await puppeteer.launch({executablePath:exe,args:["--no-sandbox","--disable-dev-shm-usage","--disable-gpu"]});
const page=await b.newPage(); await page.setViewport({width:1440,height:1100});
const errors=[]; page.on("console",m=>{if(m.type()==="error"){const x=m.text(); if(!/Failed to load resource/.test(x)) errors.push(x.slice(0,160))}});
page.on("pageerror",e=>errors.push(String(e).slice(0,160))); page.on("dialog",d=>d.accept());
await page.setCookie({name:"ces_session",value:login.token,url:"http://127.0.0.1:53000/"});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const go=async p=>{await page.goto("http://127.0.0.1:53000"+p,{waitUntil:"networkidle0",timeout:30000}).catch(()=>{});await wait(1300);};
const text=()=>page.evaluate(()=>document.body.innerText);
const clickText=async(t,exact=false)=>page.evaluate(([t,exact])=>{
  const els=[...document.querySelectorAll("button,a")];
  const e=els.find(x=>exact?x.innerText.trim()===t:x.innerText.includes(t)); if(e){e.scrollIntoView();e.click();return true} return false;},[t,exact]);

// 1 create campaign through the UI
await go("/campaigns/builder");
ok((await text()).includes("live eligibility"),"builder renders with live eligibility");
await page.type('input[placeholder^="US beauty"]',`US beauty tracking pilot demo ${ts}`);
await page.evaluate(()=>{const c=[...document.querySelectorAll('.pick input[type=checkbox]')]; if(c[0])c[0].click();});
await wait(300); ok(await clickText("Create draft campaign"),"create button clicked"); await wait(2200);
let t=await text(); const id=new URL(page.url()).searchParams.get("id");
ok(!!id && /Step 1/.test(t) && /Step 4/.test(t),"campaign created via UI, 4-step sequence editor shown");
ok(/Blocking|Warning|No blocking/.test(t),"launch checklist states rendered");
await clickText("Save sequence"); await wait(1800);
ok((await text()).includes("Sequence saved"),"sequence edit saved through UI");
await clickText("Write a sample draft"); await wait(2500);
t=await text(); ok(/confidence|No eligible/.test(t),"sample draft (or honest no-prospect) with confidence/lint");
// 2 blocked launch cannot be waived
const bare=await (await fetch("http://127.0.0.1:54000/api/campaigns",{method:"POST",headers:H,
  body:JSON.stringify({name:`Blocked demo ${ts}`,dailyCap:5,offer:"Shopify tracking and CRO fix (demo)",segment:{minScore:99,listTag:"no-such-list"}})})).json();
await go(`/campaigns/builder?id=${bare.id}`);
ok((await text()).includes("Blocking"),"blocked campaign shows blocking items");
await clickText("Launch — demo"); await wait(2000);
t=await text(); ok(/no override|Blocked|blocking/i.test(t),"blocked launch refused in UI with reasons, no override");
// 3 settings
await go("/settings"); t=await text();
ok(/confirmed/.test(t)&&/Operator evals/.test(t)&&/Booking/.test(t),"settings: approved offer confirmed, evals, booking");
ok(!/52 tools|not yet routed/i.test(t),"no stale 52-tools / unrouted copy");
await clickText("Preview today's digest"); await wait(1500);
ok((await text()).includes("preview, sent: no"),"digest preview renders, not sent");
await clickText("Save preferences"); await wait(1500);
ok((await text()).includes("preferences saved"),"settings prefs save through UI");
// 4 mailbox .test add + ownerhassan refusal
await go("/mailboxes");
await page.type('input[type=email]',"owner@example.com");
await clickText("Save mailbox"); await wait(600);
ok((await text()).includes("never sends cold email"),"example.com refused nicely");
await page.evaluate(()=>{const i=document.querySelector('input[type=email]');i.focus();i.select();});
await page.keyboard.type(`owner@outreach-${ts}.test`);
await clickText("Save mailbox"); await wait(2500); t=await text();
ok(/Saved disconnected/.test(t)&&/DKIM/.test(t)&&/provider/i.test(t),"demo .test mailbox saved, DNS table with provider caveat");
// 5 review bulk UI + regenerate
await go("/review"); t=await text();
ok(/Bulk review|Queue is clear/.test(t),"review bulk bar (or honest clear queue)");
if(t.includes("Bulk review")){ await clickText("Regenerate"); await wait(2500);
  ok(/version|Regenerated|nothing honest/i.test(await text()),"draft regeneration through UI"); }
// 6 inbox reply composer
await go("/inbox");
await page.evaluate(()=>document.querySelector('.thread-list .card')?.click()); await wait(1600);
ok(/exact words|No replies/.test(await text()),"inbox exact-text reply composer");
// 7 pilot + notifications bell
await go(`/pilot?campaignId=${id}`); t=await text();
ok(/never launches/.test(t)&&/Seed test/.test(t)&&/Option A/.test(t),"pilot wizard: prepare-only, seed, Option A");
await page.evaluate(()=>document.querySelector('.bell')?.click()); await wait(600);
ok((await text()).includes("Notifications"),"notifications bell panel opens");
await go("/campaigns"); ok((await text()).includes("New campaign"),"campaign list links builder");
await go("/agent"); t=await text(); ok(!/not routed to paid/i.test(t),"agent copy updated");
console.log(errors.length?("CONSOLE ERRORS: "+[...new Set(errors)].join(" | ")):"no console errors");
ok(errors.length===0,"no console errors across UI flows");
await b.close();
console.log(`\nUI smoke: ${pass}/${pass+fail}`); fs.writeFileSync("/tmp/mailnex-ui-campaign.txt",id||"");
process.exit(fail?1:0);
