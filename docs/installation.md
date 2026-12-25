# Installation

MailNex is self-hosted and single-operator. Start in demo mode; do not connect
real mailboxes or enable external sending until the demo pipeline works.
The database is MySQL 8 (MariaDB works for manual installs); Redis backs the
job queues; Mailpit catches demo mail locally. For production on a server,
see [Deployment](deployment.md) and the [platform matrix](platforms.md).

## Option A: One command on a VPS (recommended for a server)

Fresh Ubuntu 22.04/24.04 or Debian VPS (2 GB RAM minimum, 4 GB
recommended), DNS for your domain already pointing at it:

```bash
curl -fsSL https://raw.githubusercontent.com/afridiofficial/mailnex/main/scripts/install.sh | bash -s -- --domain app.example.com
```

Replace `app.example.com` with your hostname; add `--dry-run` to preview
first, or `--tracking-domain t.example.com --email you@example.com` for
tracking/ACME. The installer clones into `/opt/mailnex`, sets up Docker
if needed (asking first, unless `--yes`), generates secrets on the
machine into a private `.env` (mode 600, never printed), and starts MySQL,
Redis, the worker, web and api behind Caddy with automatic HTTPS — in demo
mode. Then open `https://app.example.com`, set the owner password if
prompted, and enable two-factor authentication.
Full guide: [Deployment](deployment.md#1-vps-one-command-install-recommended).

## Option B: Docker Compose (recommended first run, local)

Requirements: Docker Desktop (Windows/Mac) or Docker + compose plugin (Linux),
about 4 GB RAM free.

```bash
git clone https://github.com/afridiofficial/mailnex.git
cd mailnex
cp .env.example .env
docker compose up -d --build
docker compose exec api npm run db:seed
docker compose exec -it api npm run set-password
```

Before the first `up`, edit `.env`: set `MYSQL_PASSWORD`,
`MYSQL_ROOT_PASSWORD`, `REDIS_PASSWORD`, `APP_SECRET` and a 32+ character
`MAILBOX_ENCRYPTION_KEY` — hex values from `openssl rand -hex 32` work
well, because passwords are embedded in `DATABASE_URL` / `REDIS_URL` — and
keep `SENDING_MODE=demo` with `EXTERNAL_SENDING_ENABLED=false`.
Dashboard: http://127.0.0.1:53000 · API health:
http://127.0.0.1:54000/health · Mailpit: http://127.0.0.1:58025.
Everything binds to loopback and MySQL/Redis publish no host ports, so
this is a safe local demo — booking, unsubscribe and tracking links need
the public HTTPS setup in [Deployment](deployment.md) before real use.
To skip the local build, set
`MAILNEX_IMAGE=ghcr.io/afridiofficial/mailnex:v0.11.0` in `.env` and run
`docker compose up -d` without `--build`.

## Option C: Platform templates

Already running Coolify, Dokploy or Portainer? Use the templates in
[`deploy/`](../deploy/) instead of installing by hand:

- Coolify: paste [`deploy/coolify/docker-compose.yml`](../deploy/coolify/docker-compose.yml)
  as a Docker Compose resource.
- Dokploy: blueprint in [`deploy/dokploy/`](../deploy/dokploy/).
- Portainer: [`deploy/portainer-template.json`](../deploy/portainer-template.json).
- cloud-init: [`deploy/cloud-init.yaml`](../deploy/cloud-init.yaml) as
  first-boot user-data.

Each runs the same MySQL/Redis/worker/web/api stack with demo defaults.
Steps, env vars and TLS notes per platform: [Deployment](deployment.md).
What is not supported yet (Kubernetes/Helm, DigitalOcean Marketplace,
Umbrel/CasaOS for production) and why: [Platforms](platforms.md).

## Option D: Manual

Requirements: Node 22+, MySQL 8.0 (or MariaDB 10.4+), Redis 7, Mailpit.

```bash
npm install
cp .env.example .env   # point DATABASE_URL (mysql://…) / REDIS_URL at your services
npm run db:migrate
npm run db:seed        # optional fictional .test demo data
npm run set-password
npm run dev
```

Set `APP_SECRET` and `MAILBOX_ENCRYPTION_KEY` (32+ characters each) in
`.env`, and keep `SENDING_MODE=demo`. Alternatively import
`database/mailnex-mysql.sql` into a fresh `mailnex` database (schema only,
no data rows), then run the migrate/seed steps above.

## Option E: aaPanel VPS

Create one MySQL database in aaPanel first, then:

```bash
bash scripts/install-aapanel.sh --dry-run
bash scripts/install-aapanel.sh
```

The installer asks for the database/user/password (hidden input), writes
`.env` with mode 600, imports the schema only if the database is empty,
builds, migrates, initializes the owner, and starts PM2 processes.
See [Deployment](deployment.md#6-aapanel).
