// v4 screenshots: agent chat + DeepSeek + opens/clicks. Same auth pattern as
// screenshots.mjs (local demo password file, never printed). Real demo data
// only — the chat conversation, task and pending approval card were created
// through the API first; tracking is honestly off with demo test proof apart.
// Usage: node scripts/screenshots-v4.mjs [outDir] [name,name]
import puppeteer from "puppeteer-core"; import fs from "node:fs"; import {execSync} from "node:child_process";
const root=new URL("..",import.meta.url).pathname;
const out=process.argv[2]||root+"docs/screenshots/v4";
const only=process.argv[3]?new Set(process.argv[3].split(",")):null;
const exe=execSync(`find ${root}.local/browsers -name chrome-headless-shell -type f | head -1`).toString().trim();
const pw=fs.readFileSync(root+".local/demo-password.txt","utf8").trim();
const login=await (await fetch("http://127.0.0.1:54000/api/auth/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({password:pw})})).json();
if(!login.token) throw new Error("login failed");
fs.mkdirSync(out,{recursive:true});
const b=await puppeteer.launch({executablePath:exe,args:["--no-sandbox","--disable-dev-shm-usage","--disable-gpu"]});
const page=await b.newPage(); await page.setViewport({width:1440,height:1100});
const errors=[];
page.on("console",m=>{if(m.type()==="error")errors.push(page.url()+" "+m.text().slice(0,200))});
page.on("pageerror",e=>errors.push(page.url()+" PAGEERROR "+String(e).slice(0,200)));
await page.setCookie({name:"ces_session",value:login.token,url:"http://127.0.0.1:53000/"});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function shot(name,path,opts={}){
  if(only&&!only.has(name))return;
  await page.goto("http://127.0.0.1:53000"+path,{waitUntil:"networkidle0",timeout:30000}).catch(()=>{});
  await wait(1500);
  await page.evaluate(()=>{document.documentElement.style.scrollBehavior="auto";});
  if(opts.thread) await page.evaluate(m=>{const t=document.querySelector(".chat-thread");
    if(t)t.scrollTop=m==="top"?0:m==="bottom"?t.scrollHeight:t.scrollHeight*m;},opts.thread);
  if(opts.to) await page.evaluate(sel=>{document.querySelector(sel)?.scrollIntoView({block:"start"});},opts.to);
  if(opts.by) await page.evaluate(n=>window.scrollBy(0,n),opts.by);
  await wait(350);
  await page.screenshot({path:`${out}/${name}.png`,fullPage:!!opts.full});
  console.log(name,page.url());
}
await shot("01-agent-chat","/agent?top=1",{thread:"top"});
await shot("02-agent-approval","/agent",{thread:"bottom"});
await shot("03-agent-capabilities","/agent",{to:"#capabilities"});
await shot("04-settings-ai-deepseek","/settings",{to:"#ai"});
await shot("05-dashboard","/");
await shot("06-dashboard-tracking","/",{to:"#tracking"});
await shot("07-analytics-tracking","/analytics",{to:"#tracking"});
await shot("08-campaigns-tracking","/campaigns");
await shot("09-inbox-unread","/inbox");
await shot("11-settings-tracking","/settings",{to:"#tracking"});
await page.setViewport({width:390,height:844,isMobile:true,hasTouch:true});
await shot("10-mobile-agent","/agent?top=1",{thread:"top",to:".chat"});
await b.close();
console.log(errors.length?("CONSOLE ERRORS:\n"+[...new Set(errors)].join("\n")):"no console errors");
