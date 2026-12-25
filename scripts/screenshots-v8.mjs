// v8 screenshots: Ops 8 tabs + DNS checklist, dashboard, agent, dark, mobile.
// Demo loopback only; password read locally, never printed; refuses any shot
// whose page text carries key/cookie/connection-string material.
import puppeteer from "puppeteer-core"; import fs from "node:fs"; import {execSync} from "node:child_process";
const root=new URL("..",import.meta.url).pathname, out=root+"docs/screenshots/v8";
const only=process.argv[2]?new Set(process.argv[2].split(",")):null;
const exe=execSync(`find ${root}.local/browsers -name chrome-headless-shell -type f | head -1`).toString().trim();
const pw=fs.readFileSync(root+".local/demo-password.txt","utf8").trim();
const login=await (await fetch("http://127.0.0.1:54000/api/auth/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({password:pw})})).json();
if(!login.token) throw new Error("login failed");
fs.mkdirSync(out,{recursive:true});
const b=await puppeteer.launch({executablePath:exe,args:["--no-sandbox","--disable-dev-shm-usage","--disable-gpu"]});
const page=await b.newPage(); await page.setViewport({width:1440,height:1100});
const errors=[]; page.on("console",m=>{if(m.type()==="error"&&!/Failed to load resource/.test(m.text()))errors.push(m.text().slice(0,160))});
page.on("pageerror",e=>errors.push(String(e).slice(0,160))); page.on("dialog",d=>d.accept());
await page.setCookie({name:"ces_session",value:login.token,url:"http://127.0.0.1:53000/"});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const go=async p=>{await page.goto("http://127.0.0.1:53000"+p,{waitUntil:"networkidle0",timeout:30000}).catch(()=>{});await wait(1600);};
const tab=async t=>{await page.waitForSelector(".opstabs button",{timeout:10000}).catch(()=>{});
  await page.evaluate(t=>{[...document.querySelectorAll(".opstabs button")].find(x=>x.innerText.startsWith(t))?.click()},t);await wait(1900);
  await page.evaluate(()=>window.scrollTo(0,0));await wait(300);};
async function shot(name){ if(only&&!only.has(name))return;
  const body=await page.evaluate(()=>document.body.innerText);
  for(const [kind,re] of [["mnx",/mnx_[A-Za-z0-9]{6,}/],["cookie",/ces_session=[A-Za-z0-9]/],["pg",/postgres:\/\/[^ ]*@/],["sk",/(?<![A-Za-z])sk-[A-Za-z0-9]{16,}/]]){
    const m=body.match(re);
    if(m) throw new Error(`SECRET-SHAPED (${kind}, len ${m[0].length}) TEXT VISIBLE in ${name} - refusing to shoot`); }
  if(/NaN|undefined|\[object/.test(body)) console.log(`WARN ${name}: NaN/undefined/object in text`);
  await page.screenshot({path:`${out}/${name}.png`}); console.log(name); }

await go("/ops"); await shot("01-ops-overview");
await tab("Monitoring"); await shot("02-monitoring");
await tab("Alerts"); await shot("03-alerts");
await tab("Backups"); await shot("04-backups");
await tab("Logs"); await shot("05-logs");
await tab("Security"); await shot("06-security");
await tab("Updates"); await shot("07-updates-maintenance");
await tab("Run it"); await shot("08-run-it-for-real");
await page.evaluate(()=>document.querySelector('section[aria-label="DNS checklist"]')?.scrollIntoView({block:"start"}));
await wait(500); await shot("09-dns-checklist");
await go("/"); await shot("10-dashboard");
await go("/agent"); await shot("11-agent-ops");
await go("/ops");
await page.evaluate(()=>{[...document.querySelectorAll("button")].find(x=>x.innerText.trim()==="Dark")?.click()}); await wait(700);
await shot("12-ops-dark");
await page.evaluate(()=>{[...document.querySelectorAll("button")].find(x=>x.innerText.trim()==="Light")?.click()}); await wait(500);
await page.setViewport({width:390,height:844}); await wait(900);
await shot("13-ops-mobile");
console.log(errors.length?`console errors: ${errors.join(" | ")}`:"zero console errors");
await b.close(); process.exit(errors.length?1:0);
