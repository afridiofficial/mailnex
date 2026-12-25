// In-VM screenshots with chrome-headless-shell (.local/browsers).
// Auth via local demo password file (never printed). Usage: node scripts/screenshots.mjs [outDir] [name,name]
import puppeteer from "puppeteer-core"; import fs from "node:fs"; import {execSync} from "node:child_process";
const root=new URL("..",import.meta.url).pathname;
const out=process.argv[2]||root+"docs/screenshots/v3";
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
async function shot(name,path,full=false){
  if(only&&!only.has(name))return;
  await page.goto("http://127.0.0.1:53000"+path,{waitUntil:"networkidle0",timeout:30000}).catch(()=>{});
  await new Promise(r=>setTimeout(r,1400));
  await page.screenshot({path:`${out}/${name}.png`,fullPage:full});
  console.log(name,page.url());
}
await shot("09-login","/login");            // before cookie: the real logged-out page
await page.setCookie({name:"ces_session",value:login.token,url:"http://127.0.0.1:53000/"});
for(const [n,p] of [["01-dashboard","/"],["02-today","/today"],["03-review","/review"],["04-inbox","/inbox"],
  ["05-upload","/upload"],["06-booking","/book"],["07-analytics","/analytics"],["08-settings","/settings"],
  ["10-prospects","/prospects"],["11-campaigns","/campaigns"],["12-pipeline","/pipeline"]])
  await shot(n,p);
await shot("01-dashboard-full","/",true);
await shot("07-analytics-full","/analytics",true);
await page.setViewport({width:390,height:844,isMobile:true,hasTouch:true});
await shot("13-mobile-dashboard","/");
await shot("14-mobile-booking","/book");
await b.close();
console.log(errors.length?("CONSOLE ERRORS:\n"+[...new Set(errors)].join("\n")):"no console errors");
