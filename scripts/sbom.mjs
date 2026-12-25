#!/usr/bin/env node
// MailNex SBOM + licence list, straight from package-lock.json.
//   node scripts/sbom.mjs [--out DIR]
// Writes sbom.cyclonedx.json (CycloneDX 1.5 shape) and LICENCES.md.
// No network, no extra dependency: the lockfile already knows every
// package, version, integrity hash and (usually) licence. Packages whose
// lockfile entry has no licence are listed as "not in lockfile" rather
// than guessed — check those by hand before you ever sell this to anyone.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const i = process.argv.indexOf("--out");
const out = i > -1 ? process.argv[i + 1] : path.join(ROOT, ".local", "sbom");
mkdirSync(out, { recursive: true });
const lock = JSON.parse(readFileSync(path.join(ROOT, "package-lock.json"), "utf8"));
const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));

const seen = new Map();
for (const [where, e] of Object.entries(lock.packages ?? {})) {
  if (!where.includes("node_modules/") || !e.version) continue;
  const name = where.slice(where.lastIndexOf("node_modules/") + 13);
  const key = `${name}@${e.version}`;
  if (seen.has(key)) continue;
  seen.set(key, {
    name, version: e.version,
    licence: typeof e.license === "string" ? e.license
      : Array.isArray(e.license) ? e.license.join(" OR ") : null,
    resolved: e.resolved ?? null, integrity: e.integrity ?? null,
    dev: !!e.dev, optional: !!e.optional,
  });
}
const comps = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
const byLicence = {};
for (const c of comps) (byLicence[c.licence ?? "not in lockfile"] ??= []).push(c);

writeFileSync(path.join(out, "sbom.cyclonedx.json"), JSON.stringify({
  bomFormat: "CycloneDX", specVersion: "1.5", version: 1,
  metadata: {
    timestamp: new Date().toISOString(),
    tools: [{ vendor: "MailNex", name: "scripts/sbom.mjs", version: pkg.version }],
    component: { type: "application", name: "MailNex", version: pkg.version,
      description: "the owner's private cold email system (single owner, not SaaS)" },
  },
  components: comps.map((c) => ({
    type: "library", name: c.name, version: c.version,
    purl: `pkg:npm/${c.name.startsWith("@") ? "%40" + c.name.slice(1) : c.name}@${c.version}`,
    ...(c.licence ? { licenses: [{ expression: c.licence }] } : {}),
    ...(c.integrity?.startsWith("sha512-")
      ? { hashes: [{ alg: "SHA-512", content: Buffer.from(c.integrity.slice(7), "base64").toString("hex") }] } : {}),
    properties: [
      { name: "mailnex:dev", value: String(c.dev) },
      { name: "mailnex:optional", value: String(c.optional) },
    ],
  })),
}, null, 2));

const copyleft = comps.filter((c) => /GPL|AGPL|LGPL|MPL|EPL|CDDL/i.test(c.licence ?? ""));
const md = [
  `# MailNex ${pkg.version} — dependencies and licences`, "",
  `Generated ${new Date().toISOString().slice(0, 10)} from package-lock.json by \`scripts/sbom.mjs\`.`,
  `${comps.length} packages (${comps.filter((c) => !c.dev).length} runtime, ${comps.filter((c) => c.dev).length} dev-only).`,
  "Note: tsx and drizzle-kit are devDependencies that ARE the production",
  "runtime here, so 'dev-only' is npm's label, not a promise.", "",
  "## By licence", "",
  ...Object.entries(byLicence).sort((a, b) => b[1].length - a[1].length)
    .map(([l, cs]) => `- **${l}** — ${cs.length}`), "",
  "## Copyleft, called out", "",
  ...(copyleft.length
    ? copyleft.map((c) => `- ${c.name}@${c.version} — ${c.licence}${c.dev ? " (dev)" : ""}`)
    : ["None found in the lockfile. That is a lockfile statement, not legal advice."]), "",
  "## Everything", "",
  "| Package | Version | Licence | Dev |", "|---|---|---|---|",
  ...comps.map((c) => `| ${c.name} | ${c.version} | ${c.licence ?? "not in lockfile"} | ${c.dev ? "dev" : ""} |`),
  "",
  "Container images are not npm packages and are not in this list:",
  "Postgres/pgvector, Redis (check the licence for the exact version you",
  "run — Redis changed licensing after 7.2), Caddy, Mailpit (demo only),",
  "Node. `bash scripts/pin-images.sh` records what you actually pulled.", "",
].join("\n");
writeFileSync(path.join(out, "LICENCES.md"), md);
console.log(`SBOM: ${comps.length} packages -> ${out}/sbom.cyclonedx.json + LICENCES.md`);
console.log(Object.entries(byLicence).sort((a, b) => b[1].length - a[1].length)
  .map(([l, cs]) => `  ${l}: ${cs.length}`).join("\n"));
if (copyleft.length) console.log(`  copyleft: ${copyleft.map((c) => `${c.name} (${c.licence})`).join(", ")}`);
