# Running MailNex for real — deployment and operations

MailNex is the owner's private system. One owner, no signup, no SaaS.
This is the map; the scripts do the work and explain themselves.

| You want | Go |
|---|---|
| PC or VPS, and which VPS | `docs/WHERE-TO-RUN-MAILNEX.md` |
| Install on Windows | `scripts/install-pc.ps1 -DryRun`, then without; `docs/PC-START-GUIDE.md` |
| Install on the owner's aaPanel VPS (chosen) | Guide Step 5B; `bash scripts/install-aapanel.sh --dry-run` |
| Install on a VPS | `bash scripts/install-vps.sh --dry-run` |
| Domain, HTTPS, tracking host | §4–5 below, `docs/DNS-CHECKLIST.md` |
| Backups that restore | `docs/DISASTER-RECOVERY.md` |
| Firewall, SSH, the monthly list | `docs/VPS-SECURITY.md` |
| Updates and rollback | §7, `docs/UPGRADE.md` |
| Private GitHub repo | `docs/GITHUB-PRIVATE-REPO.md` |

**Honest state, 12 Dec 2026.** None of this has run on a real VPS or in
Docker anywhere: the build environment has no Docker, no Windows and no
server, and no provider has been chosen or paid for. What *is* proven:
compose files parse and their safety properties are asserted by
`scripts/ops-test.sh`, every shell script passes `bash -n` and its dry run,
memory numbers below are measured from the running demo, the backup and
scratch-restore path was exercised for real, and the load test ran against
the live demo. The first install is a test with good instructions, not a
formality. Budget an evening, keep the logs, and do it while the data is
still demo data.

## 0. aaPanel MySQL — the chosen path (0.9.3-mysql)

the owner's VPS already runs aaPanel, other websites and MySQL. MailNex runs
beside them as a Node 22 + PM2 app in `/opt/mailnex`. **No Docker, no
PostgreSQL, no Caddy.** The full click-by-click path is Setup Guide Step 5B;
the short version:

- **Database:** one new MySQL database created by clicks first
  (aaPanel → Database → Add database `mailnex`, user `mailnex`, strong
  password in the password manager, access local/127.0.0.1 only, utf8mb4).
  Other databases are never touched. `scripts/install-aapanel.sh` prompts
  for (or reads `MYSQL_DB` / `MYSQL_USER` / `MYSQL_PASSWORD` from the
  environment), writes `DATABASE_URL=mysql://…@127.0.0.1:3306/mailnex`
  into `.env` (mode 600, password never echoed or in argv), tests the
  login, and imports `database/mailnex-mysql.sql` only if the database is
  empty (manual alternative: aaPanel/phpMyAdmin Import). Then it builds,
  runs the idempotent migrate + init-owner, starts PM2 and health-checks.
- **Redis:** still required, localhost only — aaPanel Redis if already
  running (left alone), else apt `redis-server` with a password.
- **Public door:** aaPanel Nginx only (SSL + reverse proxy to
  127.0.0.1:53000, `/t/` + unsubscribe + `/health` to 54000). Firewall:
  80/443/SSH open; 53000/54000/3306/6379 closed to the public.
- **Backup/update:** `scripts/backup.sh` is `mysqldump` of the `mailnex`
  database only (password via `MYSQL_PWD`, never argv/logs, `.sql` mode
  600); `scripts/update-aapanel.sh` backs up first, then builds, migrates,
  reloads PM2 and health-checks. Test restores by importing into a scratch
  database (`mailnex_scratch`) in aaPanel/phpMyAdmin, never over live data.
- **Fallback:** keep `mailnex-0.9.2.zip` (PostgreSQL + Docker-era paths in
  the sections below). Its `.env` and backups do not mix with MySQL; the
  install/update/backup scripts refuse a `postgres://` DATABASE_URL with a
  clear message instead of guessing.

The Docker/PostgreSQL material below (§1 onwards) describes the 0.9.2-era
alternative paths, kept for reference and fallback.

## 1. The shape of it

```
                    internet
                        │  80/443 only
                   ┌────▼────┐
                   │  Caddy  │  automatic HTTPS, HSTS, token-masked logs
                   └─┬─────┬─┘
          /t/* /health│     │ everything else
                 ┌────▼─┐ ┌─▼──────────────┐
                 │ api  │◄┤ web (Next.js)  │  proxies /api/* server-side
                 │54000 │ └────────────────┘
                 └──┬───┘        ┌────────┐
                    ├────────────┤ worker │  scheduler, sender, replies,
                 ┌──▼───┐  ┌─────▼──┐     │  audits, reminders, sweeper
                 │redis │  │postgres│     └────────┘
                 └──────┘  └────────┘   no host ports. None.
```

Two compose files, deliberately not one file with clever overrides:

- **`docker-compose.yml` — demo/PC.** Everything loopback, Mailpit catching
  all mail, sensible defaults so it starts. This is what your PC runs.
- **`docker-compose.prod.yml` — VPS.** No database ports at all, Redis
  password, secrets required or it refuses to start, Mailpit only under
  `--profile demo`, Caddy only under `--profile https`, web/API loopback.

Do not open ports on the demo file and call it production.

## 2. Sizing, measured

Measured 12 Dec 2026 with `scripts/measure-ram.sh --warm` against the
running demo (35 pages, ~120 leads, production Next build, after warming
`/login`, `/book`, `/health`), twice — once freshly started, once after an
hour of another agent hammering it with smoke tests, which is why these are
ranges. Node processes grow toward their heap cap and stay there; a single
idle number would have been flattering and wrong. PSS, not RSS — RSS
double-counts shared pages.

| Process | PSS | RSS | Note |
|---|---:|---:|---|
| api (node + tsx loader) | 243–352 MB | 284–399 MB | the biggest thing here; grows with use |
| worker (node + tsx loader) | 198–229 MB | 245–270 MB | queues, audits, IMAP later |
| web (next-server) | 93–121 MB | 137–164 MB | production build, warmed |
| postgres, all backends | ~25–30 MB | — | `shared_buffers=64MB` locally, DB ~100 MB on disk |
| mailpit | ~25 MB | ~24 MB | demo only |
| redis | ~5 MB | ~6 MB | capped at 128 MB, `noeviction` |
| esbuild services (tsx) | ~14–30 MB | | |
| **stack, as Docker runs it** | **~680–712 MB** | | two measurements, an hour apart |
| npm + tsx CLI wrappers | ~165–200 MB | | **avoidable, and now avoided** |

That last row was the find. `npx tsx apps/api/src/index.ts` leaves an npm
process (~50 MB PSS) and a tsx CLI (~27 MB) sitting there forever, per
service, plus `npm run start` for the web. The image now runs
`node --import tsx …` and Next's binary directly. Same code, ~165–200 MB back.

**Idle is not peak.** Not measured, and said so: the Next.js *build* (the
real spike — uncapped it will happily take 1.5 GB+; the Dockerfile caps its
heap at 1 GB), a 5,000-row import, an audit sweep with several store fetches
in flight, IMAP sync with real mailboxes, and a dashboard summary over
50,000 leads. Compose ceilings are roughly 2× the top of the measured range (api/worker 640 MB,
web 512 MB, postgres 512 MB, redis 192 MB, Caddy 128 MB) so one runaway
process dies alone instead of taking the box with it.

### So: is 2 GB enough?

**Yes, with swap, and it will feel like a 2 GB box.** The running stack is
~0.7 GB; Ubuntu + Docker ~0.3–0.4 GB; that leaves under a gigabyte for page
cache, an import, and the build. With a 4 GB swapfile the build gets slow
instead of OOM-killed, and daily operation for one operator is fine. Without
swap, the first `docker compose up --build` is a coin flip, and the coin
lands at 2am during an update.

- **2 GB / 2 vCPU** — workable pilot. 4 GB swap mandatory,
  `PG_SHARED_BUFFERS=64MB` (the installer sets it), build when nothing else
  is happening, expect updates to take minutes. Do not also run a mail
  server, a browser automation stack or another project on it.
- **4 GB / 2 vCPU** — the recommendation. Build and run at once, imports
  without thinking, room for the database to grow for years. The price gap
  is usually the cost of one coffee a month; the frustration gap is not.
- **8 GB** — only if you later add Playwright audits (a browser per audit is
  300–500 MB) or run other things. MailNex alone does not need it.

Disk: 40 GB floor, 60–80 GB comfortable. Images and build cache 3–6 GB,
database starts ~100 MB and grows slowly (text), backups are the real
growth — 14 daily + 8 weekly + 6 monthly dumps of a database that may reach
a few hundred MB, encrypted and uncompressed-ish. `docker system df` and
`docker builder prune` are the two commands that reclaim the surprise.

CPU: 2 vCPU is plenty. This workload is network-bound and deliberately
rate-limited; the scheduler sends with 12-minute spacing, not at line rate.
Shared/burstable vCPU is fine, which is why the cheap tiers work at all.

## 3. Install

**VPS** (Ubuntu 22.04/24.04, after `docs/WHERE-TO-RUN-MAILNEX.md`):

```bash
bash scripts/install-vps.sh --dry-run
bash scripts/install-vps.sh --domain app.your-domain.com \
     --tracking-domain t.your-outreach.com --email you@your-domain.com
```

It checks RAM/disk/ports, offers swap, installs Docker from Docker's own apt
repo only if you say yes, generates four secrets **on the box** into `.env`
(mode 600, never printed, never overwritten on re-run), builds, migrates,
waits for real health, and stops at the two things only you can do: owner
password and 2FA. No domain yet is fine — it binds loopback, you SSH-tunnel
in, and you add DNS later.

**Windows PC:** `scripts/install-pc.ps1 -DryRun` first. It checks Docker
Desktop/WSL 2/RAM/ports and will not download installers for you.

**Known first-run gap:** `npm run set-password` updates the owner row, so a
brand-new database needs a seed before a password can be set, and the only
seeds today also create demo data. For a demo that is fine. Before a real
pilot you want an owner-only init (profile + password, zero demo rows) —
flagged for the backend in the Wave 8 report, not papered over here.

## 4. Domain and HTTPS

`deploy/Caddyfile` is the recommendation: certificates issued and renewed by
itself, HTTP/2+3, no certbot cron to forget. `deploy/nginx.conf.example` is
the equivalent if you already run nginx.

**The routing fact that bites:** `/t/o/<token>` and `/t/c/<token>` are served
by the **API**, and Next only rewrites `/api/*`. A proxy that sends
everything to the web app gives you a perfect dashboard and dead tracking.
Both configs route `/t/*` and `/health` to the API and everything else to
Next, mask token URLs in access logs (a token in a log is a credential in a
log), add HSTS only, and leave CSP to the app, which sets it per route.

Hostnames, in order of importance:

1. **`app.your-domain.com`** — dashboard and public pages. A subdomain you
   control; it does not need to be the outreach domain, and arguably should
   not be.
2. **`t.your-outreach.com`** — tracking and one-click unsubscribe only, 404
   for everything else. A subdomain of the *sending* domain, because
   alignment helps deliverability and because the hostname in every pixel is
   what scanners and blocklists judge. If it ever earns a bad reputation you
   retire it without moving your login.
3. **`go.your-domain.com`** (optional, in the Caddyfile, commented) —
   prospect-facing `/book`, `/a/`, `/u/`, `/p/`, `/i/` only. Tidiness, not a
   security boundary.

Then in `.env`: `WEB_ORIGIN=https://app…` (without it CORS/CSRF refuse your
own dashboard), `WEB_BASE_URL=https://app…` (or `go…`),
`TRACKING_BASE_URL=https://t…`. **Check the unsubscribe URL in a real seed
email before a pilot** — a loopback URL in a `List-Unsubscribe` header is
both useless and a spam signal.

Session cookie: `HttpOnly; SameSite=Lax` always, `Secure` added when the API
sees `X-Forwarded-Proto: https`. Caddy and the nginx snippet both set it.
The consequence is a rule, not a detail: **the API trusts forwarded headers,
so only your proxy may talk to it.** Loopback bind, always.

HSTS starts at one year, no `includeSubDomains`, no preload. Raise it after
HTTPS has been boring for a few weeks. Preload is close to irreversible and
buys a single-operator dashboard almost nothing.

## 5. Cloudflare in front — mostly, don't

Tempting: free CDN, hides the VPS IP, DDoS absorption. For MailNex:

- **Dashboard:** acceptable if you configure it properly. You must restore
  the real visitor IP (Caddy `trusted_proxies` with Cloudflare's ranges, or
  nginx `realip`), or every rate limit, lockout and audit log entry sees
  Cloudflare instead of a person — and a lockout keyed on a shared IP locks
  *you* out. Set SSL mode **Full (Strict)**, never Flexible: Flexible means
  Cloudflare talks plain HTTP to your VPS while showing you a padlock.
  Turn caching off for the app (it is all `no-store` anyway) and expect
  Cloudflare's bot rules to occasionally challenge your own agent chat.
- **Tracking host: no.** Open/click classification depends on the real IP,
  user agent and timing. A proxy in between muddies exactly the signal the
  tracking analysis is careful about, adds a cache that must never cache a
  pixel, and puts a third party's bot management between a mail scanner and
  your endpoint. DNS-only (grey cloud) for `t.`.
- **Mail DNS is not web DNS.** SPF/DKIM/DMARC/MX are never proxied; Cloudflare
  knows that, but a careless "proxy everything" click on an A record your
  mail provider uses is a bad afternoon.

Direct to the VPS with Caddy is simpler, faster for this workload, and one
less account whose compromise is your compromise. Revisit if you ever get
actually attacked.

## 6. Tunnels

`scripts/tunnel.sh` (Cloudflare quick tunnel) is for looking at the demo on
your phone. It refuses unless auth is on, the API 401s and a private page
redirects to login. It publishes your login page, its URL changes on restart,
and **tracking cannot work through it** (`/t/*` is the API). Never put a
trycloudflare URL in `TRACKING_BASE_URL` or `WEB_BASE_URL`: every link already
in an inbox dies when it changes.

A *named* Cloudflare tunnel with your own domain and Cloudflare Access in
front is a legitimate way to run MailNex on a PC without opening router
ports — stable hostname, real HTTPS, an identity check before the login page.
It still does not fix a sleeping PC, a home connection, or Windows Update.
That is the VPS argument, and it is about hours, not technology.

## 7. Updates, releases, rollback

```bash
bash scripts/update.sh --from ~/mailnex-0.8.0.zip --dry-run
bash scripts/update.sh --from ~/mailnex-0.8.0.zip     # or --git
bash scripts/update.sh --rollback
```

Backup first, tar the current code, refuse a zip carrying secrets or
`.local/`, copy over everything except `.env`, `.local`, `.git`,
`node_modules`, list new `.env.example` keys, rebuild, migrate on API boot,
wait for health, and put the old code back automatically if health never
comes. It will **not** auto-restore a database: migrations are forward-only
and additive, old code generally runs on a newer schema, and auto-restoring
over live data because a healthcheck was slow is how you lose the replies
that arrived in between. Data rollback is a human decision, awake.

Releases: `bash scripts/release-zip.sh [version]` — tracked files only,
self-verified clean of `.env`/`.local`/keys, refuses key-shaped strings in
source. 0.8.0 was cut at Wave 8 integration, after the whole wave passed, with an
SBOM + licence list from `node scripts/sbom.mjs` (lockfile only, no network;
packages with no licence in the lockfile are named, not guessed).

Never update on a sending day you cannot afford to lose, or during US/UK
hours with a pilot running. Friday morning Dhaka is a good slot. If sending
is on: kill switch, drain, update, check counts with your own eyes, then
release.

## 8. Operations contract (what the app shows, what the host does)

The API never shells out. That boundary is deliberate and worth keeping:

| In the app | On the host |
|---|---|
| Backup status: scans `BACKUP_DIR`, age, size, stale warning | `backup-scheduled.sh` (cron) writes there, hardlinks the newest into the root so the app sees it |
| "Back up now" = `ops_jobs` row + `.backup-requested.json` marker | `backup-consumer.sh` (5-min cron) does the dump and marks the job done/failed |
| Certificate expiry from `TLS_CHECK_HOST` | Caddy renews; the check is how you find out if it didn't |
| Worker heartbeat, queues, dead letters, disk | `WORKER_SUPERVISED=true` in compose, because `restart: unless-stopped` is true |
| Alerts and thresholds | cron, fail2ban, unattended-upgrades, provider console |

Env the backend reads and compose now sets: `BACKUP_DIR=/app/.local/backups`,
`WORKER_SUPERVISED`, `TLS_CHECK_HOST` (defaults to `APP_DOMAIN`),
`PUBLIC_URL` (from `WEB_BASE_URL`), `OPS_DISK_PATH`, `WEB_ORIGIN`.

Cron, the whole set (`crontab -e`, times Dhaka):

```cron
CRON_TZ=Asia/Dhaka
0 5 * * *   cd /home/you/mailnex && bash scripts/backup-scheduled.sh >> .local/logs/backup.log 2>&1
*/5 * * * * cd /home/you/mailnex && bash scripts/backup-consumer.sh  >> .local/logs/backup.log 2>&1
30 5 * * 5  cd /home/you/mailnex && bash scripts/restore-rehearsal.sh --newest >> .local/logs/backup.log 2>&1
0 6 * * 5   cd /home/you/mailnex && docker builder prune -f --filter until=336h >> .local/logs/backup.log 2>&1
```

Logs: `docker compose logs -f api worker`, capped at 10 MB × 5 per service in
compose *and* in the Docker daemon config the hardening script writes. Token
URLs are masked in API and proxy logs. There is no log shipping and no
third-party analytics, on purpose: prospect data in someone else's log
platform is a data-processing decision, not a convenience.

Uptime: point any free checker at `https://app…/health` — since Wave 8 it
reveals only `{ok,status,time}`: no version, mode, services, owner or counts
(those live behind login in Ops). A checker that only pings the box will
happily report green over a dead worker — the in-app heartbeat alert is the
one that matters, so make sure alerts reach your phone.

## 9. Load, chaos, and what they cannot tell you

```bash
node scripts/load-test.mjs --dry-run
node scripts/load-test.mjs --seconds 60 --concurrency 8
node scripts/load-test.mjs --soak --seconds 900 --concurrency 4
bash scripts/chaos.sh                 # the drills and what must stay true
bash scripts/chaos.sh worker --apply  # demo only, backup first
```

Loopback-only, GET-only, capped, stops itself over 5% errors (an optional
`MAILNEX_SESSION` env var in your own shell adds the authenticated dashboard
summary and ops overview — read from env, never argv, never printed). One operator does not need throughput; you need p95 on the dashboard
as the database grows, a booking page that stays quick while the worker
audits, and proof that a restart never sends twice, never resets a cap and
never resurrects a suppressed address. Re-run at 5k, 20k and 50k leads —
today's numbers describe a demo database and nothing more.

## 10. Before a pilot, deployment edition

- [ ] 2FA on in MailNex, at the VPS provider, and at the registrar
- [ ] `harden-vps.sh --apply`, then verify from *outside* (`docs/VPS-SECURITY.md`)
- [ ] Encrypted backup off the box, and a restore you watched succeed
- [ ] `APP_DOMAIN` + `t.` live, `WEB_ORIGIN`/`WEB_BASE_URL`/`TRACKING_BASE_URL` real
- [ ] A seed email read in a real inbox: every link clicked, unsubscribe works,
      pixel arrives, no loopback anywhere in the headers
- [ ] Alerts reach your phone; kill switch tested; you know the SSH tunnel command
- [ ] Demo profile off, demo data gone, owner-only database
- [ ] Then, and only then, the pilot checklist in the app

Nothing in this folder flips `SENDING_MODE` or `EXTERNAL_SENDING_ENABLED`.
That stays a sentence you type in `.env`, on purpose, awake.
