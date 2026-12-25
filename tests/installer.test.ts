// Installer contract (v0.11.0): one-command install.sh delegating to
// install-vps.sh, MySQL-era secrets, demo-safe defaults, health gates that
// actually fail, and provider SMTP warnings. Static + `bash -n` only:
// fast, pure, never runs an installer, never touches the system.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const SCRIPTS = [
  "scripts/install.sh",
  "scripts/install-vps.sh",
  "scripts/install-aapanel.sh",
  "scripts/update.sh",
  "scripts/backup.sh",
];

test("all installer scripts exist and parse (bash -n)", () => {
  for (const s of SCRIPTS) {
    assert.ok(existsSync(join(ROOT, s)), `${s} exists`);
    execFileSync("bash", ["-n", join(ROOT, s)]); // throws on syntax error
    assert.match(read(s), /^set -euo pipefail$/m, `${s} fail-closed`);
  }
});

test("install.sh: clone-or-reuse, delegate, flags, preflight", () => {
  const s = read("scripts/install.sh");
  assert.match(s, /https:\/\/github\.com\/afridiofficial\/mailnex\.git/);
  assert.match(s, /\/opt\/mailnex/);
  assert.match(s, /MAILNEX_DIR/);
  assert.match(s, /git clone "\$REPO_URL" "\$CHECKOUT"/);
  assert.match(s, /install-vps\.sh/);
  for (const flag of ["--dry-run", "--domain", "--tracking-domain", "--email", "--dir", "--yes", "--help"])
    assert.ok(s.includes(flag), `supports ${flag}`);
  assert.match(s, /Ubuntu/, "OS preflight");
  assert.match(s, /aarch64/, "arch preflight");
  assert.match(s, /RAM|ram/, "RAM warning");
  assert.match(s, /80 443/, "ports checked when a domain is given");
  assert.match(s, /git is not installed/, "git presence, fail-closed");
  // Docker only with --yes or a prompt, never silently:
  assert.match(s, /get\.docker\.com/);
  assert.match(s, /confirm "Install Docker now via get\.docker\.com\?"/);
  assert.match(s, /never silently/);
  assert.match(s, /existing MailNex checkout reused/, "idempotent re-run");
});

test("demo-safe defaults everywhere; no installer enables external sending", () => {
  for (const p of ["scripts/install.sh", "scripts/install-vps.sh", "scripts/install-aapanel.sh"]) {
    const s = read(p);
    assert.match(s, /SENDING_MODE=demo/, p);
    assert.match(s, /EXTERNAL_SENDING_ENABLED=false/, p);
    assert.doesNotMatch(s, /EXTERNAL_SENDING_ENABLED=true/, p);
    assert.doesNotMatch(s, /SENDING_MODE=(pilot|live)/, p);
  }
  assert.doesNotMatch(read("scripts/install-aapanel.sh"), /DEMO_MODE=true/,
    "obsolete DEMO_MODE switch is gone (demo derives from SENDING_MODE)");
});

test("no script echoes a secret value", () => {
  const secretEcho =
    /(echo|printf|say|ok|warn|cat)[^\n]*\$\{?(MYSQL_PASSWORD|MYSQL_ROOT_PASSWORD|REDIS_PASSWORD|APP_SECRET|MAILBOX_ENCRYPTION_KEY|MN_PASS|ENC_PASS)\b/;
  for (const p of SCRIPTS) assert.doesNotMatch(read(p), secretEcho, p);
});

test("install-vps.sh: MySQL secrets, DATABASE_URL, profiles, health gate", () => {
  const s = read("scripts/install-vps.sh");
  for (const k of ["MYSQL_PASSWORD", "MYSQL_ROOT_PASSWORD", "REDIS_PASSWORD",
                   "APP_SECRET", "MAILBOX_ENCRYPTION_KEY"])
    assert.ok(s.includes(k), `generates/checks ${k}`);
  assert.doesNotMatch(s, /env_set POSTGRES_PASSWORD/, "Postgres secret no longer generated");
  assert.match(s, /DATABASE_URL.*mysql:\/\/mailnex:.*@mysql:3306\/mailnex/);
  assert.match(s, /chmod 600 \.env/, ".env mode 600");
  assert.match(s, /never regenerated|never overwritten/, "existing secrets preserved");
  assert.match(s, /--profile https/);
  assert.match(s, /--profile demo/);
  assert.match(s, /MAILNEX_PROFILES/, "profiles remembered for update.sh");
  assert.match(s, /127\.0\.0\.1:54000\/health/, "API health gate");
  assert.match(s, /127\.0\.0\.1:53000\/login/, "web health gate");
  assert.match(s, /Caddyfile\.mailnex-backup/, "tracked Caddyfile backed up before edit");
  assert.match(s, /getent hosts "\$TRACKING"/, "tracking-domain DNS check");
  assert.match(s, /2FA/, "final next steps name 2FA");
  assert.match(s, /backup\.sh/, "final next steps name a first backup");
});

test("provider SMTP warnings: Hetzner 587 and DigitalOcean block", () => {
  for (const p of ["scripts/install.sh", "scripts/install-vps.sh"]) {
    const s = read(p);
    assert.match(s, /Hetzner/, p);
    assert.match(s, /587/, p);
    assert.match(s, /DigitalOcean blocks SMTP/, p);
  }
});

test("install-aapanel.sh: health failure fails the install, PM2 reload, Mailpit note", () => {
  const s = read("scripts/install-aapanel.sh");
  assert.match(s, /pm2 startOrReload ecosystem\.config\.cjs/);
  assert.match(s, /API_OK/, "API result tracked, not just printed");
  assert.match(s, /WEB_OK/, "web result tracked, not just printed");
  assert.match(s, /did not come up healthy[\s\S]{0,200}NOT done/);
  assert.ok(s.indexOf("did not come up healthy") < s.indexOf('echo "Done."'),
    "failure exits before Done is printed");
  assert.match(s, /Mailpit/, "Mailpit guidance in final steps");
  assert.match(s, /51025/);
  assert.match(s, /58025/);
});

test("update.sh: remembered profiles, aaPanel guard, API+web health gate", () => {
  const s = read("scripts/update.sh");
  assert.match(s, /env_get MAILNEX_PROFILES \.env/, "profiles read back from .env");
  assert.match(s, /APP_DOMAIN/, "profile detection fallback");
  assert.match(s, /update-aapanel\.sh/, "aaPanel users redirected");
  assert.match(s, /\/www\/server\/panel/, "aaPanel detection");
  assert.match(s, /health_gate/, "shared health gate");
  assert.match(s, /127\.0\.0\.1:53000\/login/, "web gated, not only API");
  assert.match(s, /backup-scheduled\.sh/, "backup-first design preserved");
  assert.match(s, /--rollback/, "rollback design preserved");
});

test("backup.sh: MySQL dump, Docker-service path, password never in argv", () => {
  const s = read("scripts/backup.sh");
  assert.match(s, /mysqldump/);
  assert.match(s, /MYSQL_PWD=/, "password via environment");
  assert.doesNotMatch(s, /mysqldump[^\n]*-p"?\$|mysqldump[^\n]*--password=/,
    "password never a mysqldump argument");
  assert.match(s, /exec -T -e MYSQL_PWD mysql/, "docker mysql service dump");
  assert.match(s, /--single-transaction/);
  assert.match(s, /backup written:/, "output line backup-scheduled.sh parses");
});
