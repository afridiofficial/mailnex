# MailNex changelog

the owner's private cold-email system. Single owner, not SaaS.
Versions are build waves (11-12 Dec 2026 so far). **Every wave so far is
demo-proven software with zero real-world sending proof** — that changes
with the owner's mailbox, list and one small reviewed pilot, not with code.

## 0.11.0 — one-command install and platform templates (25 Dec 2026)

Still demo-proven only: live sending/AI paths need proof on your own
accounts. Nothing in this release enables external sending for you —
`SENDING_MODE=demo` and `EXTERNAL_SENDING_ENABLED=false` remain the
default everywhere.

### Added
- One-command installer, `scripts/install.sh`: on a fresh Ubuntu/Debian
  VPS, `curl -fsSL https://raw.githubusercontent.com/afridiofficial/mailnex/main/scripts/install.sh | bash -s -- --domain app.example.com`
  installs Docker if needed, generates secrets on the machine into a
  private `.env` (mode 600, never printed), and starts the stack behind
  Caddy with automatic HTTPS. `--dry-run` previews every step first.
- Published container image `ghcr.io/afridiofficial/mailnex` (release
  tags such as `v0.11.0`). Set `MAILNEX_IMAGE` to pull it instead of
  building locally; the default remains a local build.
- Platform templates under `deploy/`: Coolify copy-paste compose
  (`deploy/coolify/`), Dokploy blueprint (`deploy/dokploy/` —
  compose + `template.toml` + `meta.json`), Portainer app template
  (`deploy/portainer-template.json`), and a cloud-init first-boot file
  (`deploy/cloud-init.yaml`). All run the same stack (MySQL, Redis,
  worker, web, api, internal Mailpit demo catcher), publish no
  database/Redis ports, and default to demo mode.
- `docs/platforms.md`: compatibility matrix (VPS, Docker Compose,
  Coolify, Dokploy, Portainer, aaPanel, cloud-init) and an honest list
  of what is not supported yet (Kubernetes/Helm, DigitalOcean
  Marketplace, Umbrel/CasaOS for production) and why.
- `docs/deployment.md` restructured by platform, with per-platform
  environment variables, TLS/domain steps, backup/update commands and
  SMTP port notes (including DigitalOcean's outbound SMTP block and
  Railway's Pro-only SMTP).

### Fixed
- Docker Compose now runs the database the app actually uses: the
  `mysql` service (MySQL 8.4, `MYSQL_PASSWORD` /
  `MYSQL_ROOT_PASSWORD`) replaces the leftover PostgreSQL service in
  `docker-compose.yml` and `docker-compose.prod.yml`, with Redis
  password auth, healthchecks, the Mailpit `demo` profile and the
  Caddy `https` profile wired to the same env contract
  (`APP_DOMAIN`, `TRACKING_DOMAIN`, `ACME_EMAIL`, `APP_SECRET`,
  `MAILBOX_ENCRYPTION_KEY`, `REDIS_PASSWORD`).
- Version 0.11.0 across root + workspaces.

## 0.10.0 — first open-source hardening release (25 Dec 2026)

### Added
- GitHub Actions CI: typecheck + full test suite on push/PR (Node 22,
  no services needed; the Redis race test skips cleanly when absent).
- Fail-closed config validation: strict boolean parsing (an
  `AUTH_REQUIRED=True` typo can no longer disable auth), unknown
  `SENDING_MODE` refuses startup, `demoMode` derived from the mode,
  ports validated, `DATABASE_URL` required outside demo, encryption
  key length checked. Bad config exits with the variable named.
- Campaigns/drafts search API: `GET /api/campaigns?q&status&limit&offset`
  and `GET /api/drafts?q&status&kind&campaignId&leadId&limit&offset`,
  `?meta=1` totals, `x-total-count` header. No params = old response.
- Stale-"sending" sweep: a message stuck in `sending` >30 min (crash
  after claim) now creates an owner task. Never auto-resent/requeued.

### Fixed
- Sanitization artifact from the open-source export broke the build:
  `needsOwner` identifier and personal-domain references genericized;
  typecheck, tests and web build restored.
- API error wrappers (wave6/7/8 + campaign create) no longer leak raw
  DB/file errors as 400; unexpected errors return a plain 500 and are
  recorded in Ops. Token path segments masked in error records.
- `/health` DB/Redis probes time out after 1s (503 instead of hanging).
- Validation: deal stage/value, task status, campaign-preview params,
  and suppression-import domain format are now checked; invalid
  suppression domains are reported, never silently dropped.
- Redis test skip path disconnects instead of hanging ~3 minutes.
- Ops auth reporting uses the same strict boolean parsing as enforcement.

### Changed
- `DEMO_MODE` removed from `.env.example` (it was read by no code;
  `SENDING_MODE` is the only switch, old values are ignored).
- Version 0.10.0 across root + workspaces. Still demo-proven only:
  live sending/AI paths need proof on your own accounts.

## 0.9.3-mysql — aaPanel MySQL, no Docker, no PostgreSQL (15 Dec 2026)
- Login redirect fix (15 Dec, seen live on the owner's VPS): behind aaPanel
  the web app could redirect visitors to `localhost:53000/login`.
  Middleware now prefers `WEB_BASE_URL`, then `X-Forwarded-Host`; the
  install script refreshes the four public-address keys in an existing
  `.env` when `--domain` is given (secrets untouched). Verified locally:
  Host `localhost:53000` + `WEB_BASE_URL` set → redirect to the real
  domain; login page 200.
- the owner's aaPanel VPS already has MySQL, so MailNex now uses one new
  MySQL database (`mailnex`) created by clicks in aaPanel (guide Step
  5B.4), beside his other websites/databases, which are never touched.
  Node 22 + PM2 as in 0.9.2; Redis still required, localhost only
  (aaPanel Redis if running, else apt `redis-server`).
- `scripts/install-aapanel.sh`: prompts for / accepts `MYSQL_DB`,
  `MYSQL_USER`, `MYSQL_PASSWORD` (hidden, never echoed or in argv),
  writes `DATABASE_URL=mysql://…@127.0.0.1:3306/mailnex` to `.env`
  (mode 600), tests the login, imports `database/mailnex-mysql.sql`
  only if the database is empty (or import by hand in aaPanel/phpMyAdmin),
  builds, migrates (idempotent), init-owner, PM2 start/save, health
  checks. Refuses an old PostgreSQL `.env` with a clear message.
- Backup is `mysqldump` of the `mailnex` database only
  (`scripts/backup.sh`, password via `MYSQL_PWD`, `.sql` mode 600;
  `backup-scheduled.sh` routes MySQL through it, keeping
  encrypt/retain/off-box). `scripts/update-aapanel.sh` backs up first.
  Restore test = import into a scratch database, never over live data.
  `scripts/restore.sh` rewritten for MySQL (was still PostgreSQL-era):
  `--scratch` default, `--live --confirm` backs up first, refuses old
  `.dump` backups and the install `.sql` (its `USE mailnex` would write
  to live data). Tested on MariaDB 11.4: backup → scratch restore,
  84 tables, live untouched.
- Setup Guide Step 5B rewritten for MySQL (easy English, tick boxes);
  PDF/MD rebuilt. `.env.example` and `ecosystem.config.cjs` document the
  MySQL env names.
- Fallback: keep `mailnex-0.9.2.zip` (PostgreSQL). Different database,
  `.env` and backups — do not mix. First boot on the owner's VPS is still
  a watched test; sending stays OFF (demo).

## 0.9.2 — aaPanel Node, no Docker (15 Dec 2026)
- the owner chose: Node app in aaPanel, no Docker. PostgreSQL + Redis kept
  (no MySQL conversion); other aaPanel websites/MySQL untouched.
- `ecosystem.config.cjs`: PM2 runs mailnex-web (127.0.0.1:53000),
  mailnex-api (54000), mailnex-worker; Node `--env-file=.env`, memory
  limits, logs in `logs/`. Sending off by default (demo).
- `scripts/install-aapanel.sh` (Ubuntu/Debian, `--dry-run`): Node 22, PM2,
  PostgreSQL, Redis, database + secrets in `.env` (mode 600), build,
  migrate, owner, PM2 start/save, health checks. Never edits aaPanel
  sites, MySQL, or Nginx configs.
- `scripts/update-aapanel.sh` (backup first), backup cron + logrotate
  examples, Setup Guide Step 5B with exact aaPanel clicks + Nginx snippet.
- Proof: script syntax + dry-runs, web build, API/worker/web run locally
  with the PM2 commands (health ok, login/book 200, unauth 401, worker
  demo), stopped clean. First boot on the owner's VPS is still a test.

## 0.9.1 — Easy English + clean pages (12 Dec 2026)
- the owner: easy English words, no extra words, clean system. All pages:
  short titles, one short line, short labels/buttons, long help cut or
  folded. Dashboard: 6 key numbers + Needs you + chart first; all other
  stats kept, folded under clear names. Plain words: "Do not email",
  "Will emails reach inbox?", "Proof for each claim", "Email check".
- Guide + guard: docs/EASY-ENGLISH.md, `npm run easy:check` (clean).
- Agent answers: short easy English by default; Bangla option unchanged.
- Proof: typecheck root+web clean, unit tests pass with services up,
  285/285 backend smoke, 23/23 stage-3 UI smoke, production build clean,
  v12 screenshots (19) inspected. Demo only; external sending OFF.

## 0.9.0 — Stage 4: code review, deep security, GitHub adoption (12 Dec 2026)
- **Security fixes** (docs/SECURITY-AUDIT-FINAL.md): 2FA fails closed;
  single-use TOTP codes (migration 0009); public booking validates real
  offered slots and ignores caller leadIds; SSRF-safe pinned-IP fetching
  (ipaddr.js) for audit/Sheets/webhooks; worker claim-before-send kills
  the duplicate-send race; DMARC/XLSX zip-bomb caps; change-password
  needs the current password and finally has a UI; draft/offer state
  machines; markdown protocol-relative link guard; AI base-URL guard.
- **GitHub** (docs/GITHUB-RESEARCH.md): adopted ipaddr.js, fast-check
  property tests, axe-core accessibility audit (41 violation types → 0
  across 21 routes), puppeteer-core declared. Rejected Promptfoo,
  Helmet, OTPAuth, mailauth, proprietary/fake-warmup tools, with reasons.
- **Proof**: 193/193 unit, 285/285 backend, 43/43 full, 56/56 Wave 8,
  UI 22/22 + 78/78 + 47/47 + 23/23, 84/84 ops, evals 15/15, pen-test
  17/17 (362/362 private routes 401 unauthenticated), dead-link sweep
  clean, contrast AA, axe 0, mobile 78 page-widths, typecheck + prod
  build clean.
- **Why not 1.0.0**: `npm audit` was blocked by the build sandbox network
  (manual lockfile review instead — run it on the PC), Docker has still
  never booted, and live mailbox/Google/Telegram/DeepSeek paths await
  the owner's accounts. Software feature-complete; real-world proof 0%
  until the pilot. External sending still OFF in demo.

## 0.8.0 — Wave 8: deployment, operations, monitoring (12 Dec 2026)
- **Install paths**: `scripts/install-vps.sh` (Ubuntu, dry-run first,
  idempotent, secrets generated locally and never printed/overwritten) and
  `scripts/install-pc.ps1` (Windows/Docker Desktop). Demo compose (loopback,
  Mailpit) vs production compose (Postgres/Redis **no host ports**, Redis
  password, secrets required, Mailpit `--profile demo` only, Caddy
  `--profile https`, read-only rootfs, dropped caps, memory ceilings,
  healthchecks). Caddy + nginx configs with `/t/*` routed to the API.
- **Owner-only init**: fresh installs create exactly one owner row (hidden
  twice-typed password, paused, sending off, zero demo rows); demo seed is
  an explicit separate choice. `--if-missing/--reset-password/--booking-defaults`.
- **Ops**: `/ops` 8 tabs, 14 alert rules with runbooks, metrics snapshots and
  graphs with honest gaps, backup requests (API never shells out), redacted
  logs, security posture, weekly ops report, redacted support bundle,
  where-to-run + DNS checklist in-app. Migration `0007`. 162 agent tools.
  Public `/health` is only `{ok,status,time}`.
- **Critical fixes**: pilot/live cold mail gate-blocked without reachable
  public HTTPS unsubscribe (`NO_PUBLIC_UNSUBSCRIBE_URL`, no override);
  transactional booking mail separated (`TRANSACTIONAL_*`, pilot default
  none/fail-closed, Mailpit refused outside demo); `trustProxy` scoped to
  loopback+private; alert-channel PATCH without `events` keeps opt-ins;
  stub-sized newest backup is suspicious, not fresh.
- **Load-test find (the wave's most valuable bug)**: throwaway
  `Intl.DateTimeFormat` per row took the API 294 MB -> 5.0 GB RSS over 100
  dashboard summaries. Cached formatters: 341 MB, 6x faster; 3-minute soak
  stable. On a 2 GB VPS this would have been a crash loop.
- Backups: encrypted scheduled + consumer + scratch restore rehearsal
  (exercised for real in the build VM), safe updates/rollback, VPS hardening,
  SBOM/licences, private-repo guide, disaster recovery, PC-vs-VPS with
  Bangladesh payment reality (prices are ranges, not quotes).
- **Untested live, plainly**: Docker has never booted here, no VPS/Windows/
  domain/TLS/transactional SMTP/Telegram-Discord delivery, container chaos
  drills deferred to the PC/VPS demo. No signup, key, server or tunnel.
  External sending still OFF; real-world proof still 0%.

## 0.7.0 — Wave 7 backend (11 Dec 2026)
- Onboarding with evidence (not checkboxes), help served from `docs/help/*.md`
  (English + Bangla summaries), tip dismissal.
- List superpowers: Apollo/Hunter/Clay/Instantly/generic **file-upload**
  presets, mapping memory by header signature, Google Sheets link import
  (docs.google.com allowlist; demo refuses, untested live), fuzzy dedupe
  suggestions with human-confirmed merges, suppression CSV in/out, list
  health with the formula printed, saved segments, own-audit enrichment,
  data-quality stats.
- Manual touches (LinkedIn/Instagram/website/Loom/call tasks — **no bots**),
  claim-traced Loom scripts, branded audit-card SVG.
- Copy lab: template/snippet library (seeds unconfirmed, no fake proof or
  prices), deterministic analysis (lint, spam, reading level,
  personalisation, subject checklist), copy coach.
- Clients + money lite: clients from won deals, projects/deliverables,
  invoices with private token links (**no payment processing**), care-plan
  tracker, revenue = paid invoices only, permissioned proof vault,
  case-study drafts from real rows.
- Integrations: scoped personal API keys (`/api/v1`, hashed, no send
  endpoint), HMAC webhooks with retry log (demo refuses external), Telegram/
  Discord/email alert config (write-only secrets), Google Calendar OAuth
  code-complete and **untested live**.
- Audit pro: PageSpeed Insights adapter (cached, honest unavailable),
  competitor comparison (max two, the owner-chosen, SSRF-guarded), audit
  history + diff, video/script slot.
- Ship: clean demo seed v2 (backup first), verified release zip, this
  changelog, `docs/UPGRADE.md`. Migration `0006` (18 tables, additive).

## 0.6.0 — Wave 6 (11 Dec 2026)
Learning engine (Beta shrinkage, not-enough-data honesty), call briefs and
exact-text proposals with public links, reply intelligence + 5-minute SLA,
deliverability lab (seeds/DNS/DMARC/blocklists), agent SSE/briefs/Bangla,
booking pro, TOTP 2FA, ops, reports. 113/113 unit, 187/187 backend,
43/43 full, 40/40 UI smoke at the time.

## 0.5.0 — Pilot wave
Campaign builder driving the scheduler, 15-item launch checklist, mailbox
connect + DNS + ramp, pilot wizard, gated AI pipelines, backup/restore/
fresh-seed rehearsed, PC packaging.

## 0.4.0 — Agent + tracking
AI operator chat with approval cards (gates above AI), DeepSeek config,
off-by-default machine-filtered open/click tracking, cold-sent honesty.

## 0.3.0 — MailNex light rebrand
Brand package, all-stats dashboard with honest nulls, prospects/campaigns/
pipeline screens.

## 0.2.0 — Wave 2 backend
Follow-up pacing with atomic Redis slots, XLSX import, verification adapter,
IMAP/SMTP code (untested live), mailbox health, rules/undo, deeper audit.

## 0.1.0 — First build
Login, import, suppression, audit, claim-traced drafts, one `canSend` gate
with suppression last, Mailpit sender, replies, booking, Today.
