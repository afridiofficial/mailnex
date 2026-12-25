// v6 screenshots. The proposal link is minted in-process, kept in memory,
// never printed or written; the public shot is page content only (headless
// has no URL bar) and the script asserts the token is absent from the text.
// 2FA stays off — no secret or recovery code exists to screenshot.
import puppeteer from "puppeteer-core"; import fs from "node:fs"; import {execSync} from "node:child_process";
const root=new URL("..",import.meta.url).pathname, out=root+"docs/screenshots/v6";
const only=process.argv[2]?new Set(process.argv[2].split(",")):null;
const exe=execSync(`find ${root}.local/browsers -name chrome-headless-shell -type f | head -1`).toString().trim();
const pw=fs.readFileSync(root+".local/demo-password.txt","utf8").trim();
const login=await (await fetch("http://127.0.0.1:54000/api/auth/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({password:pw})})).json();
if(!login.token) throw new Error("login failed");
const H={cookie:`ces_session=${login.token}`,"content-type":"application/json"};
const api=async(p,m="GET",body)=>{const r=await fetch("http://127.0.0.1:54000"+p,{method:m,headers:H,...(body?{body:JSON.stringify(body)}:{})});return r.json();};
const bookings=await api("/api/bookings");
const bk=(Array.isArray(bookings)?bookings:bookings.bookings).find(x=>x.status==="confirmed");
// A clean demo proposal, written like a real one and labelled demo in-text.
const made=await api("/api/closing/proposals","POST",{title:"Shopify tracking + CRO fix — first pass (demo)"});
const pid=made.proposal.id;
await api(`/api/closing/proposals/${pid}`,"PATCH",{
  priceText:"USD 900 fixed for the first pass (demo price)",
  sections:[
    {id:"what_i_observed",heading:"What I observed",body:"Demo proposal, real format. On your store I could observe GA4 on the product page, but I could not observe server-side Meta events — which is not the same as saying you do not have them. We confirm that together before anything changes."},
    {id:"what_i_will_do",heading:"What I will do",body:"Fix the tracking first: server-side Meta CAPI, GA4 and GTM events that agree with Shopify, deduplicated and tested. Then the two conversion leaks we discussed on the call — nothing else, and nothing touching your theme without your written yes."},
    {id:"how_we_measure",heading:"How we will know it worked",body:"Before/after checks on the events and pages we agree up front, shared in writing. I do not guarantee revenue — I guarantee the work, the evidence and honest reporting."},
    {id:"timeline",heading:"Timeline",body:"Two weeks from access, with the baseline taken before any change. A 30-day review is booked at the start, not remembered later."},
    {id:"price",heading:"Price",body:"USD 900 fixed for the first pass (demo price). Scope changes are a new written agreement, never a quiet invoice."},
    {id:"next_step",heading:"Next step",body:"Accept on this page and I will send the short onboarding checklist and agree a start date. No payment is taken on this page."}]});
await api(`/api/closing/proposals/${pid}/approve`,"POST",{confirmExactText:true});
const sent=await api(`/api/closing/proposals/${pid}/send`,"POST",{});
const publicPath=sent.publicPath; if(!publicPath) throw new Error("no public path minted");
fs.mkdirSync(out,{recursive:true});
const b=await puppeteer.launch({executablePath:exe,args:["--no-sandbox","--disable-dev-shm-usage","--disable-gpu"]});
const page=await b.newPage(); await page.setViewport({width:1440,height:1100});
const errors=[]; page.on("console",m=>{if(m.type()==="error"&&!/Failed to load resource/.test(m.text()))errors.push(m.text().slice(0,160))});
page.on("pageerror",e=>errors.push(String(e).slice(0,160))); page.on("dialog",d=>d.accept());
await page.setCookie({name:"ces_session",value:login.token,url:"http://127.0.0.1:53000/"});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function shot(name,path,o={}){ if(only&&!only.has(name))return;
  await page.setViewport(o.mobile?{width:390,height:844}:{width:1440,height:o.h||1100});
  await page.goto("http://127.0.0.1:53000"+path,{waitUntil:"networkidle0",timeout:30000}).catch(()=>{});
  await wait(1500); if(o.act)await o.act();
  await page.evaluate(()=>{document.documentElement.style.scrollBehavior="auto";});
  if(o.to)await page.evaluate(s=>document.querySelector(s)?.scrollIntoView({block:"start"}),o.to);
  if(o.by)await page.evaluate(n=>window.scrollBy(0,n),o.by);
  await wait(450);
  const body=await page.evaluate(()=>document.body.innerText);
  if(body.includes(publicPath.split("/").pop())) throw new Error(`TOKEN VISIBLE in ${name} — refusing to shoot`);
  await page.screenshot({path:`${out}/${name}.png`}); console.log(name); }
const click=t=>page.evaluate(t=>{const e=[...document.querySelectorAll("button,a")].find(x=>x.innerText.includes(t));e?.click();},t);

await shot("01-insights-not-enough-data","/insights");
await shot("02-insights-dimensions","/insights",{by:980});
await shot("03-calls-closing","/calls");
await shot("04-call-brief",`/calls/brief?id=${bk.id}`);
await shot("05-proposal-editor",`/calls/proposal?id=${pid}`);
await shot("06-proposal-public",publicPath,{h:1200});          // content only, token asserted absent
await shot("07-reply-playbook","/replies");
await shot("08-objection-library","/replies",{to:"#objections",by:-70});
await shot("09-deliverability-lab","/deliverability");
await shot("10-dmarc","/deliverability",{to:"#dmarc",by:-70});
await shot("11-spam-lint-ramp","/deliverability",{to:"#lint",by:-70,act:async()=>{
  await page.evaluate(()=>{const set=(el,v)=>{const p=el.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(p,"value").set.call(el,v);el.dispatchEvent(new Event("input",{bubbles:true}));};
    const i=[...document.querySelectorAll("input")].find(x=>/Meta events/.test(x.placeholder||""));
    if(i)set(i,"FREE!!! Guaranteed 10x revenue, act now");
    const a=[...document.querySelectorAll("textarea")].pop();
    if(a)set(a,"BUY NOW!!! Click http://a.example http://b.example http://c.example — guaranteed results.");});
  await click("Lint this copy"); await wait(1600); }});
await shot("12-agent-brief-streaming","/agent?new=1",{h:1200,act:async()=>{
  await page.evaluate(()=>{const a=document.querySelector(".composer textarea");
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(a,"What is working?");
    a.dispatchEvent(new Event("input",{bubbles:true})); a.focus();});
  await page.keyboard.press("Enter"); await wait(6500); }});
await shot("13-command-palette","/today",{act:async()=>{
  await page.keyboard.down("Control"); await page.keyboard.press("k"); await page.keyboard.up("Control");
  await wait(600); await page.keyboard.type("propos"); await wait(600); }});
await shot("14-dark-dashboard","/",{act:async()=>{await click("Dark"); await wait(800);}});
await shot("15-dark-insights","/insights");
await page.evaluate(()=>{localStorage.setItem("mailnex-theme","light"); delete document.documentElement.dataset.theme;});
await shot("16-reports","/reports");
await shot("17-forecast-exports","/reports",{by:1500});
await shot("18-ops-audit","/ops");
await shot("19-settings-security","/settings",{to:"#security",by:-70});
await shot("20-today-closing","/today");
await shot("21-mobile-insights","/insights",{mobile:true});
await shot("22-mobile-calls","/calls",{mobile:true});
console.log(errors.length?"CONSOLE ERRORS: "+[...new Set(errors)].join(" | "):"no console errors");
await b.close();
