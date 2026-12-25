// Easy English guard: hard words must not be the main words on main pages.
// Small technical words in brackets are OK. Help/docs can use full words.
import fs from "node:fs"; import path from "node:path";
const root = new URL("..", import.meta.url).pathname;
const dirs = ["apps/web/app"];
const banned = [
  [/\bdeliverability\b/i, "Will emails reach inbox?"],
  [/\bsuppression\b/i, "Do not email list"],
  [/\bsuppressed\b/i, "Do not email"],
  [/\benrolled\b/i, "In sequence"],
  [/\bclaim trace\b/i, "Proof for each claim"],
  [/\bdenominator\b/i, "out of X sent"],
  [/\bverification\b/i, "Email check"],
];
let bad = 0;
function walk(d){ for(const e of fs.readdirSync(d,{withFileTypes:true})){ const p=path.join(d,e.name);
  if(e.isDirectory()){ if(!["help"].includes(e.name)) walk(p); }
  else if(/\.tsx$/.test(e.name)) check(p); } }
function check(p){
  const lines = fs.readFileSync(p,"utf8").split("\n");
  lines.forEach((line,i)=>{
    if(/^\s*(\/\/|\/\*|\*|import|export)/.test(line)) return;
    if(/keywords:|\/api\/|\.[a-zA-Z]*\b.*[=:]/ .test(line) && !line.includes(">")) return;
    // only text a user can see: JSX text or quoted strings with a space
    let visible = line.replace(/className="[^"]*"/g,"").replace(/href="[^"]*"/g,"")
      .replace(/id="[^"]*"/g,"").replace(/active="[^"]*"/g,"")
      .replace(/\/api\/[^\s"']*/g,"")
      .replace(/\.[A-Za-z_$][\w$]*/g,"")        // code fields: .suppressed
      .replace(/[A-Za-z_$][\w$]*\s*:/g,"")      // keys: verification:
      .replace(/keywords:\s*"[^"]*"/g,"")
      .replace(/"\/[a-z][^"]*"/g,"")              // routes: "/deliverability"
      .replace(/count\("[^"]*"/g,"")
      .replace(/,\s*"[a-z][a-z ]*"\]/g,"]");   // palette search words             // count key, label follows
    for(const [re,fix] of banned){
      const m = visible.match(re); if(!m) continue;
      // allow small bracket note: (suppression) etc.
      if(new RegExp(`\\(${m[0]}\\)`,"i").test(visible)) continue;
      // allow code identifiers / keys
      if(!/[>"'`]\s*[^<]*[A-Za-z]/.test(visible) && !visible.includes(">")) continue;
      console.log(`${path.relative(root,p)}:${i+1} "${m[0]}" -> use "${fix}"`);
      bad++;
    }
  });
}
dirs.forEach(d=>walk(path.join(root,d)));
console.log(bad ? `\n${bad} hard-word spots. Fix them or put the hard word in (brackets).`
                : "Easy English check: clean.");
process.exit(bad ? 1 : 0);
