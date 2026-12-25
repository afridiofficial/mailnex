// Stage 4 placeholder/dead-link sweep: every literal internal href in the
// web source must resolve to a real app route; no href="#", no TODO /
// "coming soon" / lorem in shipped UI copy. Run: node scripts/dead-sweep.mjs
import fs from "node:fs";
import path from "node:path";
const root = new URL("..", import.meta.url).pathname;
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
// Real routes from app/**/page.tsx
const routes = new Set();
for (const f of walk(root + "apps/web/app")) {
  if (!f.endsWith("page.tsx")) continue;
  const rel = "/" + path.relative(root + "apps/web/app", path.dirname(f));
  routes.add(rel === "/." ? "/" : rel.replace(/\/\[[^\]]+\]/g, "/:param"));
}
const resolves = (href) => {
  const p = href.split(/[?#]/)[0] || "/";
  if (routes.has(p)) return true;
  // /help/<slug>, /book/manage/<token> etc.
  return [...routes].some((r) => r.endsWith("/:param")
    && p.startsWith(r.slice(0, -7)) && p.split("/").length === r.split("/").length);
};
let fail = 0, checked = 0;
for (const f of walk(root + "apps/web/app").filter((x) => x.endsWith(".tsx"))) {
  const src = fs.readFileSync(f, "utf8");
  for (const m of src.matchAll(/href="(\/[^"#]*)"/g)) {
    checked++;
    if (!resolves(m[1]) && !m[1].startsWith("/api/") && !m[1].startsWith("/brand/")
      && !m[1].startsWith("/t/")) {
      console.log(`DEAD LINK ${m[1]} in ${path.relative(root, f)}`); fail++;
    }
  }
  for (const m of src.matchAll(/href=\{`(\/[a-z0-9/-]*)/gi)) {
    checked++;
    if (!resolves(m[1].replace(/\/$/, "") || "/") && !m[1].startsWith("/api/")) {
      console.log(`DEAD LINK ${m[1]}… in ${path.relative(root, f)}`); fail++;
    }
  }
  if (/href="#"/.test(src)) { console.log(`href="#" in ${path.relative(root, f)}`); fail++; }
  if (/coming soon|lorem ipsum|\bTODO\b|\bFIXME\b/.test(src)) {
    console.log(`PLACEHOLDER copy in ${path.relative(root, f)}`); fail++;
  }
}
console.log(`dead sweep: ${checked} internal links checked against ${routes.size} routes, ${fail} problem(s)`);
process.exit(fail ? 1 : 0);
