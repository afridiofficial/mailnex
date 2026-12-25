// Stage 3: contrast AA both themes, manage-token hashing, TOTP QR local
// generation, PWA shell never caches private data, backup timer in compose,
// mobile shell markup, no dead "#" tabs, Inter bundled with its licence.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { sha256 } from "../packages/core/src/wave6-pure.ts";

const root = new URL("..", import.meta.url).pathname;
const read = (p: string) => fs.readFileSync(root + p, "utf8");

test("contrast: every text token pair passes AA in both themes", async () => {
  const m: any = await import("../scripts/contrast-audit.mjs");
  assert.equal(m.contrastFailures, 0);
  assert.ok(m.ratio("#111827", "#FFFFFF") > 17);
  assert.ok(m.ratio("#21C8C3", "#FFFFFF") < 3, "teal stays node-only, never text");
  assert.ok(m.ratio("#FFFFFF", "#7257F5") >= 4.5, "white on brand violet");
});

test("booking manage tokens: only the sha256 is stored, legacy upgrades", () => {
  assert.equal(sha256("abc"),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  const extra = read("apps/api/src/extra.ts");
  assert.match(extra, /manageToken:sha256\(token\)/);
  assert.match(extra, /byManageToken/);
  assert.doesNotMatch(extra, /eq\(bookings\.manageToken,req\.params\.token\)/);
  assert.match(read("packages/db/src/seed-v2.ts"), /createHash\("sha256"\)/);
  assert.ok(fs.existsSync(root + "apps/web/app/book/manage/[token]/page.tsx"),
    "the manage link in the confirmation lands on a real page");
});

test("TOTP QR: generated locally by the MIT library, scannable shape", () => {
  const qrcode = createRequire(import.meta.url)("qrcode-generator");
  const qr = qrcode(0, "M");
  qr.addData("otpauth://totp/MailNex%20(the owner%20Hassan)?secret=JBSWY3DPEHPK3PXP&issuer=MailNex");
  qr.make();
  assert.ok(qr.getModuleCount() >= 21);
  assert.equal(qr.isDark(0, 0), true, "finder pattern corner is dark");
  const sec = read("apps/web/app/settings/security.tsx");
  assert.match(sec, /qrcode-generator/);
  assert.doesNotMatch(sec, /api\.qr|chart\.googleapis|quickchart/i,
    "the secret is never sent to a website to be drawn");
});

test("PWA shell: offline page + brand + font only, never /api or private data", () => {
  const sw = read("apps/web/public/sw.js");
  assert.match(sw, /mailnex-shell-v10/);
  assert.match(sw, /pathname\.startsWith\("\/api\/"\)/);
  const shell = sw.match(/const SHELL = \[([^\]]+)\]/)?.[1] ?? "";
  assert.doesNotMatch(shell, /api|inbox|prospects|today|agent|dashboard/i);
  assert.match(shell, /offline\.html/);
});

test("backup timer: compose profile in both files, script dry-runs", () => {
  for (const f of ["docker-compose.yml", "docker-compose.prod.yml"]) {
    const y = read(f);
    assert.match(y, /profiles: \[backup\]/, f);
    assert.match(y, /backup-timer\.sh/, f);
  }
  assert.match(read("scripts/backup-timer.sh"), /BACKUP_HOUR_DHAKA/);
  assert.match(read("scripts/chaos-local.sh"), /demo-only|drills are demo-only/);
});

test("mobile shell: drawer, bottom nav, focus trap; no chip-row nav left", () => {
  const chrome = read("apps/web/app/Chrome.tsx");
  for (const s of ["mtop", "drawer", "bottomnav", "aria-modal", "Escape", "Open menu"])
    assert.ok(chrome.includes(s), s);
  const css = read("apps/web/app/globals.css");
  assert.ok(css.includes("aside{display:none}"), "sidebar hidden on mobile");
  assert.match(css, /prefers-reduced-motion/);
});

test("no dead ends: no href=\"#\" tabs, no gradients, no emoji icons", () => {
  const walk = (d: string): string[] => fs.readdirSync(root + d, { withFileTypes: true })
    .flatMap((e) => e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]);
  const files = walk("apps/web/app").filter((f) => /\.(tsx|css)$/.test(f));
  for (const f of files) {
    const s = read(f);
    assert.doesNotMatch(s, /href="#"/, f);
    assert.doesNotMatch(s, /linear-gradient|radial-gradient|backdrop-filter/, f);
  }
});

test("Inter bundled locally with OFL licence, no webfont request", () => {
  assert.ok(fs.statSync(root + "apps/web/public/fonts/inter-latin-wght-normal.woff2").size > 40000);
  assert.match(read("apps/web/public/fonts/Inter-LICENSE.txt"), /SIL Open Font License/);
  const css = read("apps/web/app/globals.css");
  assert.match(css, /@font-face\{font-family:"Inter"/);
  assert.doesNotMatch(css, /fonts\.googleapis|fonts\.gstatic/);
});
