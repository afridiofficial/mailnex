// v7 screenshots. The invoice link is minted in-process, kept in memory,
// never printed or written; every shot asserts the token and any key
// material are absent from the page text. Money is a labelled USD 0.00 demo
// line — the owner's prices are unconfirmed, so a screenshot does not get to
// invent one. The demo invoice is voided after the shots. 2FA stays off.
import puppeteer from "puppeteer-core"; import fs from "node:fs"; import {execSync} from "node:child_process";
const root=new URL("..",import.meta.url).pathname, out=root+"docs/screenshots/v7";
const only=process.argv[2]?new Set(process.argv[2].split(",")):null;
const exe=execSync(`find ${root}.local/browsers -name chrome-headless-shell -type f | head -1`).toString().trim();
const pw=fs.readFileSync(root+".local/demo-password.txt","utf8").trim();
const login=await (await fetch("http://127.0.0.1:54000/api/auth/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({password:pw})})).json();
if(!login.token) throw new Error("login failed");
const H={cookie:`ces_session=${login.token}`,"content-type":"application/json"};
const api=async(p,m="GET",body)=>{const r=await fetch("http://127.0.0.1:54000"+p,{method:m,headers:H,...(body?{body:JSON.stringify(body)}:{})});return r.json().catch(()=>({}));};
const leads=(await api("/api/leads")).map(x=>({...(x.lead??x),company:x.company}));
const pure=leads.find(l=>/pure-skin/.test(l.email)), velvet=leads.find(l=>/velvet-fashion/.test(l.email));

// a clean, plainly-demo client so the shots read like the product, not smoke residue
let clients=(await api("/api/clients")).clients;
let client=clients.find(c=>c.companyName==="Demo Linen Studio (demo)");
if(!client){
  client=(await api("/api/clients","POST",{name:"Sara (demo)",companyName:"Demo Linen Studio (demo)",
    notes:"Demo client for screenshots — not a real client, no real money."})).client;
  const p=(await api("/api/clients/projects","POST",{clientId:client.id,name:"Tracking fix — first pass (demo)",template:"tracking_fix"})).project;
  await api(`/api/clients/projects/${p.id}`,"PATCH",{deliverables:p.deliverables.map((d,i)=>({...d,done:i<2,
    note:i===1?"demo baseline recorded":d.note}))});
  await api("/api/clients/care-plans","POST",{clientId:client.id,name:"Tracking care — monthly check (demo)",
    amountCents:0,currency:"USD",cadence:"monthly"});
  await api("/api/clients/proof","POST",{clientId:client.id,title:"Demo proof — not a result",
    claim:"Demo row only. Real proof needs a real measurement and the client's permission.",permission:false});
  clients=(await api("/api/clients")).clients; client=clients.find(c=>c.id===client.id);
}
const inv=(await api("/api/clients/invoices","POST",{clientId:client.id,currency:"USD",
  items:[{label:"DEMO — tracking fix, first pass (not the owner's price; prices are unconfirmed)",quantity:1,unitCents:0},
         {label:"DEMO — handover note and 30-day review",quantity:1,unitCents:0}],
  notes:"Demo invoice. USD 0.00 on purpose: MailNex never invents an amount.",
  paymentInstructions:"Demo only — nothing is owed. On a real invoice this is exactly the text the owner confirmed, and no card is ever asked for here."})).invoice;
const sent=await api(`/api/clients/invoices/${inv.id}/send`,"POST",{confirmExactTotal:true});
const invoicePath=sent.publicPath; if(!invoicePath) throw new Error("no invoice link minted");
// one open manual touch, due now, if none is waiting
const touches=await api("/api/touches?status=open");
if(!touches.touches?.length)
  await api("/api/touches","POST",{leadId:pure.id,channel:"linkedin",dueAt:new Date(Date.now()-3600e3).toISOString(),
    notes:"Demo task — email went quiet, a human note might not."});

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
  await wait(1500); await page.evaluate(()=>{document.documentElement.style.scrollBehavior="auto";}); if(o.act)await o.act();
  await page.evaluate(()=>{document.documentElement.style.scrollBehavior="auto";});
  if(o.to)await page.evaluate(s=>document.querySelector(s)?.scrollIntoView({block:"start"}),o.to);
  if(o.by)await page.evaluate(n=>window.scrollBy(0,n),o.by);
  await wait(450);
  const body=await page.evaluate(()=>document.body.innerText);
  if(body.includes(invoicePath.split("/").pop())) throw new Error(`INVOICE TOKEN VISIBLE in ${name} — refusing to shoot`);
  if(/mnx_[A-Za-z0-9]{6,}/.test(body)) throw new Error(`API KEY MATERIAL VISIBLE in ${name} — refusing to shoot`);
  await page.screenshot({path:`${out}/${name}.png`}); console.log(name); }
const click=t=>page.evaluate(t=>{const e=[...document.querySelectorAll("button,a")].find(x=>!x.disabled&&x.innerText.includes(t));e?.scrollIntoView({block:"center"});e?.click();},t);
const setInput=(frag,v)=>page.evaluate(([frag,v])=>{
  const l=[...document.querySelectorAll("label.field")].find(x=>x.innerText.toLowerCase().includes(frag.toLowerCase()));
  const el=l?.querySelector("input,textarea,select"); if(!el)return;
  const p=el.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(p,"value").set.call(el,v);
  el.dispatchEvent(new Event("input",{bubbles:true}));},[frag,v]);
const pick=async(q,email)=>{
  await page.evaluate(q=>{const i=document.querySelector('input[placeholder^="Store, person"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(i,q);
    i.dispatchEvent(new Event("input",{bubbles:true}));},q);
  await wait(450);
  await page.evaluate(email=>{
    const s=[...document.querySelectorAll("select")].find(x=>[...x.options].some(o=>o.text.includes(email)));
    const o=[...s.options].find(o=>o.text.includes(email));
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(s,o.value);
    s.dispatchEvent(new Event("input",{bubbles:true})); s.dispatchEvent(new Event("change",{bubbles:true}));},email);
  await wait(600); };

await shot("01-setup-guide","/start",{h:1150});
await shot("02-setup-offer-skipped","/start",{act:async()=>{await click("Confirm your offer and price");await wait(600);},by:430});
await shot("03-help-centre","/help",{h:1150});
await shot("04-help-article-bangla","/help/getting-started",{h:1200});
await shot("05-data-quality","/lists",{h:1150});
await shot("06-list-health","/lists",{h:1250,act:async()=>{
  await click("Load a demo example"); await wait(400); await click("Preview and score it"); await wait(1900);
  await page.evaluate(()=>{const e=[...document.querySelectorAll("h4")].find(x=>/rows$/.test(x.innerText.trim())||/· \d+ rows/.test(x.innerText));
    e?.scrollIntoView({block:"start"}); window.scrollBy(0,-80);});}});
await shot("07-dedupe","/lists",{to:"#dedupe",by:-60,h:1200});
await shot("08-segments-suppressions","/lists",{to:"#segments",by:-60,h:1200});
await shot("09-manual-touches","/touches",{h:1200});
await shot("10-loom-script","/touches",{h:1250,act:async()=>{
  await pick("Pure Skin",pure.email); await click("Write the 60–90 second script"); await wait(2800);
  await page.evaluate(()=>document.getElementById("loom")?.scrollIntoView({block:"start"}));},by:-40});
await shot("11-audit-card","/touches",{h:1100,act:async()=>{
  await pick("Pure Skin",pure.email); await click("Preview the audit card"); await wait(1800);
  await page.evaluate(()=>document.querySelector('img[alt^="Audit card"]')?.scrollIntoView({block:"center"}));}});
await shot("12-copy-lab","/copy",{h:1250,act:async()=>{
  await page.evaluate(()=>{const e=[...document.querySelectorAll("button")].find(x=>/Tracking fix — first email/.test(x.innerText));e?.click();});
  await wait(700); await click("Analyse it"); await wait(1700);
  await page.evaluate(()=>window.scrollTo(0,0));}});
await shot("13-copy-analysis","/copy",{h:1250,act:async()=>{
  await page.evaluate(()=>{const e=[...document.querySelectorAll("button")].find(x=>/Tracking fix — first email/.test(x.innerText));e?.click();});
  await wait(700); await click("Analyse it"); await wait(1700); await click("Check these subjects"); await wait(1500);
  await page.evaluate(()=>{const e=[...document.querySelectorAll("section")].find(x=>/^Analysis/.test(x.innerText.trim()));
    e?.scrollIntoView({block:"start"}); window.scrollBy(0,-70);});}});
const openClient=async()=>{ await click("Demo Linen Studio (demo)"); await wait(700); };
await shot("14-clients-revenue","/clients",{h:1200,act:async()=>{await openClient(); await page.evaluate(()=>window.scrollTo(0,0));}});
await shot("15-client-project-invoice","/clients",{h:1300,act:async()=>{await openClient();
  await page.evaluate(()=>document.getElementById("invoices")?.scrollIntoView({block:"start"}));},by:-50});
await shot("16-invoice-public",invoicePath,{h:1150});   // content only, token asserted absent
await shot("17-integrations","/integrations",{h:1250});
await shot("18-webhooks-google","/integrations",{to:"#webhooks",by:-50,h:1250});
await shot("19-audit-history-diff",`/audit?lead=${velvet.id}`,{h:1300,act:async()=>{await wait(800);
  await page.evaluate(()=>document.getElementById("history")?.scrollIntoView({block:"start"}));},by:-50});
await shot("20-audit-refusals",`/audit?lead=${velvet.id}`,{h:1300,act:async()=>{await wait(700);
  await setInput("Competitor one","https://example.com"); await click("Compare, like for like"); await wait(1900);
  await setInput("Public https store","https://example.com"); await click("Run PageSpeed"); await wait(1900);
  await page.evaluate(()=>document.getElementById("competitors")?.scrollIntoView({block:"start"}));},by:-40});
await shot("21-dashboard","/",{h:1150});
await shot("22-offline-shell","/offline.html",{h:800});
await shot("23-mobile-touches","/touches",{mobile:true});
await shot("24-mobile-help","/help",{mobile:true});
await shot("25-dark-copy-lab","/copy",{h:1150,act:async()=>{
  await page.evaluate(()=>{document.documentElement.dataset.theme="dark";}); await wait(500);}});
await page.evaluate(()=>{delete document.documentElement.dataset.theme;
  try{localStorage.setItem("mailnex-theme","light")}catch{}});

await api(`/api/clients/invoices/${inv.id}/void`,"POST",{});
console.log("demo screenshot invoice voided; light theme restored; 2FA",
  (await api("/api/auth/2fa")).enabled===false?"off":"ON — CHECK");
if(errors.length) console.log("console errors:",errors.slice(0,5));
await b.close();
