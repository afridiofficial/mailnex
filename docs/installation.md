# Installation

MailNex is self-hosted and single-operator. Start in demo mode; do not connect
real mailboxes or enable external sending until the demo pipeline works.

## Option A: Docker (recommended first run)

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

Before the first `up`, edit `.env`: set a private database password and a
32+ character `MAILBOX_ENCRYPTION_KEY` (from your password manager), and keep
`SENDING_MODE=demo`. Dashboard: http://127.0.0.1:53000 · API health:
http://127.0.0.1:54000/health · Mailpit: http://127.0.0.1:58025.

## Option B: Manual

Requirements: Node 22+, MySQL 5.7+/8.0 or MariaDB 10.4+, Redis 7, Mailpit.

```bash
npm install
cp .env.example .env   # point DATABASE_URL / REDIS_URL at your services
npm run db:migrate
npm run db:seed        # optional fictional .test demo data
npm run set-password
npm run dev
```

Alternatively import `database/mailnex-mysql.sql` into a fresh `mailnex`
database (schema only, no data rows).

## Option C: aaPanel VPS

Create one MySQL database in aaPanel first, then:

```bash
bash scripts/install-aapanel.sh --dry-run
bash scripts/install-aapanel.sh
```

The installer asks for the database/user/password (hidden input), writes
`.env` with mode 600, imports the schema only if the database is empty,
builds, migrates, initializes the owner, and starts PM2 processes.
See [Deployment](deployment.md).
