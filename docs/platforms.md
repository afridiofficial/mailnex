# Platforms

Where MailNex runs, how each option is supported, and — just as important —
what is **not** supported yet and why. Step-by-step instructions for every
supported platform are in [Deployment](deployment.md).

MailNex is a single-operator system: one owner, one database, one worker.
Every supported platform below runs the same stack — MySQL 8, Redis, the
API (54000), the worker, the web dashboard (53000), and an internal Mailpit
catcher while you are in demo mode — and every one of them starts with
`SENDING_MODE=demo` and `EXTERNAL_SENDING_ENABLED=false`. No template
enables real sending for you.

## Compatibility matrix

| Platform | Support | How | TLS / domain | Notes |
|---|---|---|---|---|
| **VPS, one command** (Hetzner reference) | ✅ Recommended | `scripts/install.sh --domain …` | Caddy, automatic HTTPS | Ubuntu 22.04/24.04 or Debian, 2 GB RAM min / 4 GB recommended. Outbound SMTP port 587 is open on Hetzner, which real mailbox sending needs. |
| **Docker Compose + Caddy** | ✅ Supported | `docker-compose.prod.yml --profile https` (+ `--profile demo` for Mailpit) | Caddy, automatic HTTPS | The production stack the installer uses. Local build by default, or `MAILNEX_IMAGE=ghcr.io/afridiofficial/mailnex:v0.11.0`. |
| **Docker Compose, local/demo** | ✅ Supported | `docker-compose.yml` | None — loopback only | For evaluation on your own machine. Nothing is exposed; booking/unsubscribe/tracking need public HTTPS, so this is not a production setup. |
| **Coolify** | ✅ Supported (copy-paste) | [`deploy/coolify/docker-compose.yml`](../deploy/coolify/docker-compose.yml) as a Docker Compose resource | Coolify proxy, domain on `web`:53000 | Not in Coolify's one-click catalog — see below. |
| **Dokploy** | ✅ Supported (blueprint) | [`deploy/dokploy/`](../deploy/dokploy/) (`docker-compose.yml` + `template.toml` + `meta.json`) | Dokploy proxy, domain on `web`:53000, Let's Encrypt | Blueprint generates the domain and passwords; replace the generated domain with yours and keep `APP_DOMAIN` in sync. |
| **Portainer** | ✅ Supported (app template) | [`deploy/portainer-template.json`](../deploy/portainer-template.json) | Your own reverse proxy in front of `127.0.0.1:53000` | Portainer has no built-in TLS/domain routing for stacks, so HTTPS is your proxy's job. The template reuses the Dokploy blueprint compose so both run the identical stack. |
| **aaPanel VPS** | ✅ Supported | `scripts/install-aapanel.sh` | aaPanel/Nginx site + its TLS | No Docker: Node 22 + PM2, one MySQL database beside your existing sites, Redis on localhost. |
| **cloud-init** (any provider) | ✅ Supported | [`deploy/cloud-init.yaml`](../deploy/cloud-init.yaml) as user-data | Caddy via the installer | First-boot wrapper around the one-command installer. Edit the domain before booting; DNS must already point at the server. |
| **Manual** (Node + MySQL + Redis) | ⚠️ Works, you own it | [Installation](installation.md) | Your reverse proxy | Fine for development. For production you are re-implementing what the installer/compose already does, including backups and updates. |

## Requirements that apply everywhere

- **Public HTTPS with a real domain** for anything prospect-facing: the
  booking page, unsubscribe links and open/click tracking only work from
  a reachable HTTPS URL. A loopback or LAN-only install can run the demo
  pipeline, but pilot/live cold mail is blocked without a public HTTPS
  unsubscribe URL.
- **Outbound SMTP access** once you leave demo mode and connect real
  mailboxes (submission port 587, sometimes 465). This is a property of
  your host, not of MailNex — see the warnings below.
- **Secrets you generate and keep**: `MYSQL_PASSWORD`,
  `MYSQL_ROOT_PASSWORD`, `REDIS_PASSWORD`, `APP_SECRET`,
  `MAILBOX_ENCRYPTION_KEY`. Use hex values (`openssl rand -hex 32`);
  passwords are embedded in `DATABASE_URL` / `REDIS_URL`, so characters
  like `@ : / ? #` will break the connection string. Losing
  `MAILBOX_ENCRYPTION_KEY` means reconnecting mailboxes; back up your
  `.env`/platform env vars separately from the database, encrypted,
  off-box.
- **Size**: 2 GB RAM minimum, 4 GB recommended, 40 GB+ disk. The running
  stack is modest; building the image and keeping backups are what need
  headroom. Pulling the GHCR image avoids the build spike.

## Host warnings (SMTP ports)

- **Hetzner** — reference VPS for MailNex. Outbound 587 is open, so
  connecting real mailboxes over SMTP submission works.
- **DigitalOcean** — blocks outbound ports 25, 465 and 587 on droplets.
  MailNex itself will install and run (demo included), but SMTP sending
  to your mailboxes will not leave the box. Do not choose DigitalOcean
  if you plan to send from the same server; use a host with 587 open or
  a sending setup that does not rely on outbound SMTP from the droplet.
- **Railway** — SMTP is restricted to Pro plans. There is no supported
  Railway template; if you deploy there anyway, expect demo mode to work
  and real SMTP sending to require a Pro plan. The same caution applies
  to any PaaS that blocks or meters outbound SMTP — check before you
  commit, not after your first pilot.

## Not supported yet — and why

- **Coolify one-click catalog** — the catalog requires 1,000 GitHub stars
  and template contributions are currently paused, so MailNex cannot be
  listed there yet. The copy-paste compose in `deploy/coolify/` is the
  supported route and runs the identical stack; if/when the catalog
  opens up, the same file becomes the template.
- **Kubernetes / Helm** — MailNex is deliberately single-operator and
  single-instance: one MySQL, one Redis, one worker, local backup volume.
  There is no Helm chart and no multi-replica story; running two workers
  or two APIs against one database is untested. If you need Kubernetes,
  you are outside the design envelope — a single VPS will serve you
  better and cheaper.
- **DigitalOcean Marketplace** — no 1-Click image, for the SMTP reason
  above: a marketplace listing would invite installs on a host where
  real sending cannot work. The one-command installer and cloud-init
  file work on a droplet for evaluation, with that warning attached.
- **Umbrel / CasaOS (and similar home-server app stores) for production**
  — not supported for production use. A home connection usually has no
  stable public HTTPS endpoint for booking/unsubscribe/tracking, often
  sits behind CGNAT, and outbound SMTP is commonly blocked by the ISP.
  Running the demo stack at home via Docker Compose is fine; sending
  real outreach from it is not a setup we can stand behind.
- **Serverless / multi-tenant hosting** — out of scope by design. There
  are no tenants, workspaces, billing or public signup to host.

## Choosing

- **Just evaluating?** Docker Compose locally, demo mode, Mailpit inbox.
- **Going to run it for real?** One-command installer on a Hetzner-class
  VPS with your domain — fewest moving parts, Caddy handles TLS, 587 is
  open.
- **Already running Coolify/Dokploy/Portainer/aaPanel?** Use the matching
  template; read the tracking-proxy note in [Deployment](deployment.md)
  before your first pilot, because platform proxies route the dashboard
  but `/t/*` tracking paths must reach the API service.
