# Deployment

Read [SECURITY.md](../SECURITY.md) first. Never expose a demo install with a
weak password, and never enable external sending on an unreviewed setup.
Which platform to pick — and which ones are not supported yet — is covered
in [Platforms](platforms.md). This page is the how, per platform.

Every option below runs the same stack (MySQL 8, Redis, worker, web on
53000, api on 54000, internal Mailpit while in demo) and starts demo-safe:
`SENDING_MODE=demo`, `EXTERNAL_SENDING_ENABLED=false`, demo mail caught by
Mailpit instead of leaving the server. Real sending additionally requires
pilot/live mode, green SPF/DKIM/DMARC/MX checks, and a reachable public
HTTPS unsubscribe URL. No installer or template flips those switches.

## Before you start (all platforms)

**Domain and HTTPS.** Anything prospect-facing — booking page, unsubscribe
links, open/click tracking — needs a real domain with a valid HTTPS
certificate, reachable from the public internet. Point DNS at the server
*before* installing so certificates can be issued. `APP_DOMAIN` is a bare
hostname (`app.example.com`): no `https://`, no path, no port.
`TRACKING_DOMAIN` is an optional subdomain of your *outreach* domain
(e.g. `t.example.com`) for pixel/click links; it should not be your main
business domain, and never send cold email from that domain either.

**Tracking routing.** The dashboard and public pages are served by `web`
(53000), but tracking pixels/clicks (`/t/*`) are served by `api` (54000) —
the web app does not rewrite them. The bundled Caddy setup routes this
correctly out of the box. On platform proxies (Coolify, Dokploy,
Portainer + your proxy, aaPanel/Nginx) you must add the equivalent rule:
`/t/*` on the app domain (and `/t/*` plus `/api/public/unsubscribe/*` on a
separate tracking domain) goes to the api service. Skip this and the
dashboard looks perfect while tracking silently dies. Pointing a whole
tracking domain at the api service also exposes the rest of the API on
that hostname (auth still applies); path-based routing is the smaller
surface where your proxy supports it.

**SMTP ports.** Demo mode needs no outbound SMTP. Real mailboxes do —
usually submission port 587. Hetzner (the reference VPS) leaves 587 open;
DigitalOcean blocks outbound 25/465/587, so sending from a droplet will
not work; Railway restricts SMTP to Pro plans. Details:
[Platforms](platforms.md#host-warnings-smtp-ports).

**Size.** 2 GB RAM minimum, 4 GB recommended, 40 GB+ disk.

### Environment contract

| Variable | Required | Meaning |
|---|---|---|
| `MYSQL_PASSWORD` | yes | Password for the `mailnex` database user. |
| `MYSQL_ROOT_PASSWORD` | yes (Docker) | MySQL root password; used by the healthcheck and backups. |
| `REDIS_PASSWORD` | yes (Docker) | Redis `requirepass` value. |
| `APP_SECRET` | yes | 32+ random characters. Signs tracking tokens, encrypts stored provider keys. |
| `MAILBOX_ENCRYPTION_KEY` | yes | 32+ random characters. Encrypts stored mailbox credentials; losing it means reconnecting mailboxes. |
| `APP_DOMAIN` | yes (public) | Bare hostname of the dashboard, e.g. `app.example.com`. |
| `TRACKING_DOMAIN` | no | Bare hostname for tracking links, e.g. `t.example.com`. Defaults to `APP_DOMAIN`. |
| `ACME_EMAIL` | Caddy only | Let's Encrypt contact for expiry warnings. Platform proxies manage their own certificates. |
| `SENDING_MODE` | no | `demo` (default), `pilot`, or `live`. Stay in demo until reviewed. |
| `EXTERNAL_SENDING_ENABLED` | no | `false` (default). Must stay false in demo. |
| `MAILNEX_IMAGE` | no | Image to run. Defaults to a local build in the repo compose files; platform templates default to `ghcr.io/afridiofficial/mailnex:v0.11.0`. |

Generate secrets locally with `openssl rand -hex 32` and use hex values:
passwords are embedded in `DATABASE_URL` / `REDIS_URL`, so characters like
`@ : / ? #` break the connection string. Compose templates use
`${VAR:?…}` for required values — the stack refuses to start and names the
missing variable instead of inventing a default. Changing
`MYSQL_PASSWORD` in your env after MySQL has initialized its volume does
**not** change the database password; change it in MySQL first, or start
from a fresh volume.

### First login (all platforms)

Migrations run when the api container/process starts. Then set the owner
password and, optionally, seed fictional demo data:

```bash
docker compose exec -it api npm run set-password   # adjust for your platform's exec
docker compose exec api npm run db:seed            # optional .test demo data
```

Open the dashboard, log in, and enable two-factor authentication before
the install is reachable by anyone else. Verify `GET /health` on the api
(through your proxy, or `http://127.0.0.1:54000/health` on the host)
reports ok.

### Backups and updates (all platforms)

Back up the database **and** your secrets (`.env` or platform env vars),
separately, encrypted, off-box. Test restores into a scratch database,
never over live data. Update by release: read the
[changelog](../CHANGELOG.md), back up first, then pull the new image tag
(or `git pull` + rebuild) and restart; keep the previous backup until the
new version is verified healthy. Migrations are forward-only and run on
api boot.

Database backup from any Docker-based install:

```bash
docker compose exec mysql sh -c 'mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" mailnex' > mailnex-$(date +%F).sql
```

(On Coolify/Dokploy/Portainer, run the same `mysqldump` via the platform's
exec/terminal for the `mysql` container, or schedule the platform's own
backup feature for the `mysqldata` volume — a volume snapshot is not a
substitute for a tested logical dump.)

---

## 1. VPS one-command install (recommended)

Fresh Ubuntu 22.04/24.04 or Debian VPS, DNS already pointing at it.
Hetzner is the reference host (outbound 587 open); on DigitalOcean the
install works but real SMTP sending will not leave the droplet — see the
SMTP note above.

```bash
# Preview everything first (changes nothing):
curl -fsSL https://raw.githubusercontent.com/afridiofficial/mailnex/main/scripts/install.sh | bash -s -- --domain app.example.com --dry-run

# For real:
curl -fsSL https://raw.githubusercontent.com/afridiofficial/mailnex/main/scripts/install.sh | bash -s -- --domain app.example.com
```

Replace `app.example.com` with your hostname. Optional flags:
`--tracking-domain t.example.com`, `--email you@example.com` (ACME
contact), `--dir /opt/mailnex` (install folder; default is the current
checkout, else `/opt/mailnex`), and `--yes` to answer prompts — including
the Docker install — for unattended runs. Without `--yes` the installer
asks before installing Docker; it never does so silently. Prefer not to
pipe a script into bash? Download it, read it, then run it — that is the
right instinct for anything running as root.

- **Env vars:** `--tracking-domain` / `--email` set `TRACKING_DOMAIN` /
  `ACME_EMAIL`; the installer generates `MYSQL_PASSWORD`,
  `MYSQL_ROOT_PASSWORD`, `REDIS_PASSWORD`, `APP_SECRET` and
  `MAILBOX_ENCRYPTION_KEY` on the machine into a private `.env` (mode
  600, never printed, never overwritten on re-run), and sets
  `APP_DOMAIN` from `--domain`. Set `TRACKING_DOMAIN` and `ACME_EMAIL`
  in that `.env` later if you skipped the flags, then restart the stack.
  Demo defaults
  stay: `SENDING_MODE=demo`, `EXTERNAL_SENDING_ENABLED=false`.
- **TLS/domain:** Caddy (the `https` profile) obtains and renews Let's
  Encrypt certificates automatically once DNS resolves and ports 80/443
  are open, and routes `/t/*` to the api correctly. MySQL/Redis publish
  no host ports; web/api bind loopback behind Caddy.
- **Backup/update:** `mysqldump` command above from the install folder,
  plus an encrypted copy of `.env` off-box. Update by pulling the new
  release and re-running the installer, or set
  `MAILNEX_IMAGE=ghcr.io/afridiofficial/mailnex:v<version>` and
  `docker compose -f docker-compose.prod.yml --profile https --profile demo pull && docker compose -f docker-compose.prod.yml --profile https --profile demo up -d`.
- **SMTP:** demo mail stays in the internal Mailpit (`demo` profile).
  Before pilot/live, confirm your host allows outbound 587.

## 2. Docker Compose + Caddy (manual)

The same production stack, driven by hand. From a clone of the repo:

```bash
cp .env.example .env
# Edit .env: MYSQL_PASSWORD, MYSQL_ROOT_PASSWORD, REDIS_PASSWORD,
# APP_SECRET, MAILBOX_ENCRYPTION_KEY (hex, see above), APP_DOMAIN,
# TRACKING_DOMAIN, ACME_EMAIL. Keep SENDING_MODE=demo.
docker compose -f docker-compose.prod.yml --profile https --profile demo up -d --build
docker compose -f docker-compose.prod.yml exec -it api npm run set-password
```

- **Env vars:** full contract in the table above; required secrets use
  `${VAR:?…}` and refuse to start unset. `MAILNEX_IMAGE` defaults to a
  local build — set it to `ghcr.io/afridiofficial/mailnex:v0.11.0` to
  pull the published image instead of building (drop `--build`).
- **TLS/domain:** the `https` profile runs Caddy on 80/443 with
  `deploy/Caddyfile` (dashboard + `/t/*` routing, automatic certificates
  using `ACME_EMAIL`). Without the profile, web/api are loopback-only —
  fine for a local demo via `docker-compose.yml`, not a public install.
  The `demo` profile adds the internal Mailpit catcher; demo mode
  without it fails closed with a named error rather than sending.
- **Backup/update:** `mysqldump` command above; update with
  `git pull`, read the changelog, `docker compose -f docker-compose.prod.yml --profile https --profile demo up -d --build`
  (or `pull` when using `MAILNEX_IMAGE`).
- **SMTP:** as §1 — check outbound 587 before leaving demo mode.

## 3. Coolify

MailNex is not in Coolify's one-click catalog (the catalog requires 1,000
GitHub stars and template contributions are paused), so deploy the
copy-paste compose as a regular Docker Compose resource:

1. Coolify → New Resource → Docker Compose → paste
   [`deploy/coolify/docker-compose.yml`](../deploy/coolify/docker-compose.yml).
2. Set the required environment variables in Coolify's UI:
   `MYSQL_PASSWORD`, `MYSQL_ROOT_PASSWORD`, `REDIS_PASSWORD`,
   `APP_SECRET`, `MAILBOX_ENCRYPTION_KEY`, `APP_DOMAIN` (generate secrets
   locally, hex). Optional: `TRACKING_DOMAIN`, `MAILNEX_IMAGE`
   (defaults to the GHCR `v0.11.0` image), `SENDING_MODE` /
   `EXTERNAL_SENDING_ENABLED` (leave at demo defaults).
3. The compose declares Coolify's `SERVICE_FQDN_WEB_53000` magic variable
   so Coolify assigns a domain to the `web` service on port 53000. Edit
   that domain in Coolify's UI to your real hostname and set
   `APP_DOMAIN` to exactly the same value.
4. Deploy, wait for mysql/redis/api/web to report healthy, set the owner
   password via the api container's terminal
   (`npm run set-password`), enable 2FA.

- **TLS/domain:** Coolify's proxy terminates TLS for the web domain;
  there is deliberately no Caddy service in the template. Add the
  tracking rule from "Before you start" (proxy `/t/*` to api:54000)
  before any pilot, or tracking links will 404 through the web service.
- **Backup/update:** `mysqldump` via the mysql container terminal (or
  Coolify's scheduled backups for the database volume) plus a copy of
  the env vars from Coolify's UI, stored encrypted off-box. Update by
  bumping `MAILNEX_IMAGE` to the new release tag and redeploying;
  migrations run on api boot.
- **SMTP:** depends on the server Coolify runs on — confirm outbound 587
  is allowed there before leaving demo mode. MySQL/Redis publish no host
  ports in the template; web/api also bind loopback on the host as a
  fallback, so change `WEB_HOST_PORT` / `API_HOST_PORT` if you run more
  than one stack on the same box.

## 4. Dokploy

Use the blueprint in [`deploy/dokploy/`](../deploy/dokploy/):
`docker-compose.yml` + `template.toml` + `meta.json`.

1. Create the application from the blueprint (or a Compose service and
   paste the compose file). The blueprint generates a domain and the
   required passwords, wires the domain to `web`:53000 with HTTPS
   (Let's Encrypt), and fills the env vars: `APP_DOMAIN`,
   `MYSQL_PASSWORD`, `MYSQL_ROOT_PASSWORD`, `REDIS_PASSWORD`,
   `APP_SECRET`, `MAILBOX_ENCRYPTION_KEY`, plus demo defaults and
   `MAILNEX_IMAGE=ghcr.io/afridiofficial/mailnex:v0.11.0`.
2. Point DNS at the server, replace the generated domain with your real
   hostname, and set `APP_DOMAIN` to match exactly. Set
   `TRACKING_DOMAIN` only if you also add that domain (see below).
3. Deploy, wait for healthchecks, set the owner password via the api
   container terminal, enable 2FA.

- **TLS/domain:** Dokploy's proxy + Let's Encrypt for the web domain; no
  Caddy in the template. For tracking, add your tracking domain to the
  `api` service (port 54000) or a path rule for `/t/*` — read the
  tracking-routing warning above first.
- **Backup/update:** `mysqldump` via the mysql container terminal or
  Dokploy's volume backups, plus the env vars copied out of Dokploy,
  encrypted off-box. Update by bumping `MAILNEX_IMAGE` and redeploying.
- **SMTP:** depends on the underlying server; confirm outbound 587
  before leaving demo mode. MySQL/Redis publish no host ports.

## 5. Portainer

Add [`deploy/portainer-template.json`](../deploy/portainer-template.json)
as an app template (Portainer → App Templates → custom template URL
pointing at the raw file), or deploy it from the templates view if your
Portainer already loads it. The template is a stack (type 2) whose
definition is the shared platform compose
(`deploy/dokploy/docker-compose.yml`), so Portainer runs the identical
stack as Dokploy.

1. Fill in every field when deploying: `APP_DOMAIN`, the five secrets
   (generate locally, hex), optional `TRACKING_DOMAIN`. Demo defaults
   and the GHCR image are pre-filled.
2. Portainer does not terminate TLS or route domains for stacks: web and
   api bind `127.0.0.1:53000` / `127.0.0.1:54000` on the host, and your
   own reverse proxy (Caddy, Nginx, Traefik…) serves `APP_DOMAIN` over
   HTTPS forwarding to `127.0.0.1:53000`, with `/t/*` forwarded to
   `127.0.0.1:54000`. For a quick demo without a proxy, use an SSH tunnel
   to 53000 instead — but booking/unsubscribe/tracking need the public
   HTTPS setup.
3. Set the owner password via the api container console, enable 2FA.

- **TLS/domain:** your proxy's job, as above; `ACME_EMAIL` is not used by
  this template. Keep `APP_DOMAIN` identical to the hostname your proxy
  serves, or login redirects and public links will point at the wrong
  origin.
- **Backup/update:** `mysqldump` via the mysql container console, env
  vars copied out of the stack, encrypted off-box. Update by changing
  `MAILNEX_IMAGE` in the stack env and redeploying (pull the new image).
- **SMTP:** depends on the Docker host; confirm outbound 587 before
  leaving demo mode. MySQL/Redis publish no host ports.

## 6. aaPanel

No Docker: Node 22 + PM2, one MySQL database beside your existing sites
(which are never touched), Redis on localhost.

```bash
bash scripts/install-aapanel.sh --dry-run   # preview first
bash scripts/install-aapanel.sh             # then for real
bash scripts/backup.sh                      # mysqldump of the MailNex database only
bash scripts/update-aapanel.sh              # backs up first, then updates
```

Create the MySQL database/user in aaPanel first; the installer asks for
them (hidden input), writes `.env` with mode 600, imports
`database/mailnex-mysql.sql` only if the database is empty, builds,
migrates, initializes the owner, and starts PM2 processes
(`ecosystem.config.cjs`: web 127.0.0.1:53000, api 54000, worker).

- **Env vars:** same contract, in the private `.env` the installer
  writes (`DATABASE_URL` points at your aaPanel MySQL;
  `MYSQL_ROOT_PASSWORD` / `REDIS_PASSWORD` are Docker-only concerns —
  Redis here is localhost-only). Set `APP_DOMAIN` / `TRACKING_DOMAIN`
  equivalents (`WEB_BASE_URL`, `TRACKING_BASE_URL`) to your public HTTPS
  origins; keep demo defaults until reviewed.
- **TLS/domain:** point your aaPanel/Nginx site at the web port and
  terminate TLS there (aaPanel's Let's Encrypt). Add the `/t/*` →
  api:54000 location rule from "Before you start".
- **Backup/update:** `scripts/backup.sh` / `scripts/update-aapanel.sh`
  above; keep `.env` backed up separately, encrypted, off-box.
- **SMTP:** check your VPS provider allows outbound 587 before leaving
  demo mode (DigitalOcean droplets do not).

## 7. cloud-init (first-boot provisioning)

[`deploy/cloud-init.yaml`](../deploy/cloud-init.yaml) is user-data for any
provider that supports cloud-init (Hetzner, DigitalOcean, Vultr, …):

1. Create the DNS records first, so they resolve by the time the server
   boots and Caddy requests certificates.
2. Edit the file: replace `app.example.com` with your hostname
   (optionally add `--tracking-domain` / `--email`; keep `--yes`, since
   cloud-init is unattended and Docker is otherwise not installed
   silently). Size the
   server at 2 GB RAM minimum, 4 GB recommended, 40 GB+ disk.
3. Paste it as the server's user-data / cloud-config and boot. First
   boot updates packages and runs the one-command installer (§1);
   progress is in `/var/log/cloud-init-output.log`
   (`cloud-init status --wait` to block until done).
4. Open `https://<your-domain>`, finish owner password + 2FA.

- **Env vars / TLS / backup / update:** identical to §1 — the installer
  generates secrets on the machine and Caddy handles HTTPS. Set
  `TRACKING_DOMAIN` / `ACME_EMAIL` in the generated `.env` afterwards if
  you use them, then restart the stack.
- **SMTP:** provider-dependent; on DigitalOcean the install succeeds but
  outbound SMTP (25/465/587) is blocked, so plan sending accordingly.

## 8. Manual (no Docker, no panel)

Node 22+, MySQL 8 (or MariaDB), Redis, and Mailpit for demo mail, behind
your own reverse proxy. Full walkthrough: [Installation](installation.md).
You own process supervision, TLS, the `/t/*` proxy rule, backups and
updates — for production, prefer §1–§7. SMTP note as everywhere: confirm
outbound 587 before leaving demo mode.
