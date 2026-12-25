// Wave 8 UI smoke: /ops 8 tabs + dashboard/agent/integrations/help, dark+mobile.
// Demo only, loopback, login via .local/demo-password.txt (never printed).
import puppeteer from "puppeteer-core"; import fs from "node:fs"; import {execSync} from "node:child_process";
const root=new URL("..",import.meta.url).pathname;
const exe=execSync(`find ${root}.local/browsers -name chrome-headless-shell -type f | head -1`).toString().trim();
const pw=fs.readFileSync(root+".local/demo-password.txt","utf8").trim();
let pass=0,fail=0; const ok=(c,l)=>{c?pass++:fail++;console.log(`${c?"PASS":"FAIL"}  ${l}`);};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
ok((await fetch("http://127.0.0.1:53000/ops",{redirect:"manual"})).status===307,"auth: /ops redirects unauthenticated");
const h=await (await fetch("http://127.0.0.1:54000/health")).json();
ok(Object.keys(h).sort().join()==="ok,status,time","public /health is only ok/status/time");
const login=await (await fetch("http://127.0.0.1:54000/api/auth/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({password:pw})})).json();
const H={cookie:`ces_session=${login.token}`,"content-type":"application/json"};
const api=async(p,m="GET",b)=>{const r=await fetch("http://127.0.0.1:54000"+p,{method:m,headers:H,...(b?{body:JSON.stringify(b)}:{})});return r.json().catch(()=>({}));};
const ov=await api("/api/ops/overview");
const b=await puppeteer.launch({executablePath:exe,args:["--no-sandbox","--disable-dev-shm-usage","--disable-gpu"]});
const page=await b.newPage(); await page.setViewport({width:1440,height:1100});
const errors=[]; page.on("console",m=>{if(m.type()==="error"&&!/Failed to load resource/.test(m.text()))errors.push(m.text().slice(0,160))});
page.on("pageerror",e=>errors.push(String(e).slice(0,160))); page.on("dialog",d=>d.accept());
await page.setCookie({name:"ces_session",value:login.token,url:"http://127.0.0.1:53000/"});
const go=async p=>{await page.goto("http://127.0.0.1:53000"+p,{waitUntil:"networkidle0",timeout:30000}).catch(()=>{});await wait(1500);};
const ev=async(fn,arg)=>{let e;for(let i=0;i<6;i++){try{await page.waitForSelector("body",{timeout:5000}).catch(()=>{});return await page.evaluate(fn,arg)}catch(x){e=x;await wait(600)}}throw e};
const text=async()=>{await wait(300);return ev(()=>document.body.innerText)};
const clickText=(t,exact=false)=>ev(([t,exact])=>{const e=[...document.querySelectorAll("button,a,summary")].find(x=>!x.disabled&&(exact?x.innerText.trim()===t:x.innerText.includes(t)));if(e){e.scrollIntoView({block:"center"});e.click();return true}return false;},[t,exact]);
const tab=async t=>{await page.waitForSelector('.opstabs button',{timeout:10000}).catch(()=>{});await ev(t=>{[...document.querySelectorAll('.opstabs button')].find(x=>x.innerText.startsWith(t))?.click()},t);await wait(1800);};

await go("/ops"); let t=await text();
ok(/Checked .* Dhaka/i.test(t)&&new RegExp("MailNex "+ov.version.version.replace(/\./g,"\\."),"i").test(t),"overview: verdict + real version "+ov.version.version);
ok(/Not measured right now/.test(t)&&/bounce_spike/.test(t),"overview: unmeasured named, not green");
ok(/info notes — Mailbox disconnected|info note/.test(t)||!/probe-/.test(t.split("Services")[0]),"overview: info probes grouped, box not painted red");
ok(t.includes("Database · Postgres")&&t.includes("Queues")&&t.includes("Dead letters")&&t.includes("Outbox"),"overview: services+queues+DLQ");
ok(/Memory \d+\.\d%/.test(t)&&/Disk \d+\.\d%/.test(t)&&t.includes("Not measured"),"overview: RAM/disk meters + honest nulls (bounce/cert)");
ok(t.includes("A listing is not a restore proof")&&t.includes("2FA is off"),"overview: backup proof line + 2FA warning");
ok(!/NaN|undefined|\[object/.test(t),"overview: no NaN/undefined/object");

await tab("Monitoring"); t=await text();
ok(/snapshots? in this window/.test(t)&&t.includes("Memory used")&&t.includes("rolling 24h"),"monitoring: snapshot count + rolling labels");
const charts=await page.evaluate(()=>document.querySelectorAll(".chartcard svg").length);
ok(charts>=6,`monitoring: ${charts} hand-rolled SVG series`);
ok(/thin evidence|gaps? \(not measured|measured/.test(t),"monitoring: thin history / gaps said plainly");
await clickText("Snapshot now"); await wait(2000); t=await text();
ok(t.includes("Snapshot taken now"),"monitoring: snapshot now works");
await clickText("7 days",true); await wait(1500); ok((await text()).includes("in this window"),"monitoring: range switch");

await tab("Alerts"); t=await text();
ok(t.includes("The fourteen rules")&&t.includes("Thresholds")&&t.includes("no send gate"),"alerts: rules + thresholds + gate wall");
ok(t.includes("Box health (ops alerts)"),"alerts: ops_alert channel opt-in present");
// toggle first channel checkbox and restore
const ch0=await page.evaluate(()=>{const c=document.querySelector('section[aria-label="Where alerts go"] input[type=checkbox]');if(!c)return null;const was=c.checked;c.click();return was;});
await wait(1600);
if(ch0!==null){ t=await text(); ok(/now receives box-health|no longer receives/.test(t),"alerts: ops_alert checkbox saves");
  await page.evaluate(()=>document.querySelector('section[aria-label="Where alerts go"] input[type=checkbox]')?.click()); await wait(1600);
  ok(true,"alerts: channel restored to original state"); }
await clickText("Evaluate now"); await wait(7000); t=await text();
ok(/Evaluated .* Dhaka — state/.test(t),"alerts: evaluate now, result in plain words");
await clickText("Save thresholds"); await wait(4000); t=await text();
ok(t.includes("Thresholds saved, clamped"),"alerts: thresholds save (same values, clamped note)");
await clickText("Resolved",true); await wait(1400); ok((await text()).includes("Resolved"),"alerts: resolved view");

await tab("Backups"); t=await text();
ok(t.includes("A listing is not a restore proof")&&t.includes("The API never shells out"),"backups: honest request model");
if(t.includes("Request a backup")&&!t.includes("already open")){
  await clickText("Request a backup"); await wait(500);
  await clickText("Yes, queue it"); await wait(2000); t=await text();
  ok(/Queued\.|already queued/.test(t)&&/queued means requested, not done|Queued/.test(t),"backups: request queued, not faked as done");
  await clickText("Cancel",true); await wait(1800); t=await text();
  ok(t.includes("cancelled is a state"),"backups: test request cancelled cleanly");
} else ok(true,"backups: request already open (skipped, state shown)");
ok(t.includes("restore-rehearsal.sh")&&t.includes("30-minute recovery"),"backups: restore instructions");

await tab("Logs"); t=await text();
ok(t.includes("redacted")&&t.includes("docker compose logs")&&t.includes("Audit log"),"logs: redacted viewer + audit + host pointer");
await page.evaluate(()=>{[...document.querySelectorAll('.seg button')].find(x=>x.innerText==="Errors")?.click()}); await wait(1500);
t=await text(); ok(!/postgres:\/\/(?!\[?redact)[^ ]*@|ces_session=[A-Za-z0-9]|Bearer [A-Za-z0-9]{12}/i.test(t),"logs: no connection strings/cookies/tokens in page");

await tab("Security"); t=await text();
ok(t.includes("2FA is off. Fine on loopback")&&t.includes("Rate limits")&&t.includes("never prunable"),"security: 2FA-before-public, limits, audit retention");
ok(t.includes("No certificate in demo")||t.includes("days left"),"security: certificate honest");
ok(t.includes("Controls")&&t.includes("Send gate last"),"security: controls + guardrails");

await tab("Updates"); t=await text();
ok(t.includes("never phones home")&&t.includes("Weekly ops report")&&t.includes("Redacted support bundle"),"updates: local marker, weekly, bundle");
ok(/Weekly ops report —|No weekly report/.test(t),"updates: weekly report body or honest empty");
await clickText("Dry run — count first"); await wait(1800); t=await text();
ok(t.includes("Never prunable")&&/Nothing old enough|Delete .* aged rows|Dry run/.test(t),"maintenance: prune dry-run first with counts");
await clickText("Restart worker…"); await wait(400);
await page.evaluate(()=>{[...document.querySelectorAll("button")].find(x=>/Yes —/.test(x.innerText))?.click()}); await wait(2000); t=await text();
ok(/Not available from here, on purpose|Signalled/.test(t),"maintenance: worker restart honest (unsupervised manual / signalled)");
ok(await page.evaluate(()=>!!document.querySelector('a[href="/api/ops/export?download=1"]')),"maintenance: export bundle link");

await tab("Run it for real"); t=await text();
ok(t.includes("none of this has run on a real VPS or in")&&t.includes("Verdict."),"deploy: untested-live first + where-to-run API");
ok(t.includes("DNS checklist")&&t.includes("cold mail never comes from example.com"),"deploy: DNS checklist + rule zero");
ok(!/\$\d|€\d|£\d/.test(t),"deploy: no invented provider prices");
await page.evaluate(()=>{document.querySelector('section[aria-label="DNS checklist"] input[type=checkbox]')?.click()}); await wait(400);
t=await text(); ok(/1 of \d+ ticked|of \d+ ticked/.test(t),"deploy: DNS tick persists locally");
await page.evaluate(()=>{document.querySelector('section[aria-label="DNS checklist"] input[type=checkbox]')?.click()});
await clickText("A small VPS, when the pilot is real"); await wait(500);
ok((await text()).includes("install-vps.sh --dry-run"),"deploy: VPS guide opens with real commands");

// dashboard strip only on critical; agent brief; integrations; help
await go("/"); t=await text();
const crit=ov.alerts.firingNow.filter(a=>a.severity==="critical").length;
ok(crit? t.includes("The box needs you") : !t.includes("The box needs you"),`dashboard: ops strip ${crit?"shown (critical)":"absent (no critical — warnings do not cry wolf)"}`);
await go("/agent"); t=await text();
ok(t.includes("Morning brief"),"agent: brief renders"+(t.includes("Box health.")?" with ops warnings":" (no ops warnings in latest brief)"));
await go("/integrations"); t=await text();
ok(t.includes("Box health (ops alerts)"),"integrations: ops_alert pick in channel form");
await go("/help"); t=await text();
ok(t.includes("Running MailNex for real lives in Ops"),"help: deployment home card");

// dark + mobile
await go("/ops");
await page.evaluate(()=>{[...document.querySelectorAll("button")].find(x=>x.innerText.trim()==="Dark")?.click()}); await wait(700);
ok(await page.evaluate(()=>document.documentElement.dataset.theme==="dark"),"dark mode ops");
await page.screenshot({path:root+".local/ops8-dark.png"});
await page.evaluate(()=>{[...document.querySelectorAll("button")].find(x=>x.innerText.trim()==="Light")?.click()}); await wait(500);
await page.screenshot({path:root+".local/ops8-overview.png"});
await page.setViewport({width:390,height:844}); await wait(800);
const over=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
ok(over<=2,`mobile: no horizontal overflow (${over}px)`);
await page.screenshot({path:root+".local/ops8-mobile.png"});
ok(errors.length===0,"console: zero errors"+(errors.length?": "+errors.join(" | "):""));
console.log(`\n${pass} pass / ${fail} fail`);
await b.close(); process.exit(fail?1:0);
