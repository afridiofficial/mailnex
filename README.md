<div align="center">

<img src="docs/brand/mailnex/mailnex-logo-primary.png" alt="MailNex" width="360" />

### Self-hosted cold outreach you actually own.

Prospects, store audits, AI-assisted drafts you approve, guarded sending,
replies, and built-in booking — in one dashboard, on your own machine.

[![CI](https://github.com/afridiofficial/mailnex/actions/workflows/ci.yml/badge.svg)](https://github.com/afridiofficial/mailnex/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-0.11.0-informational.svg)](CHANGELOG.md)
[![Node](https://img.shields.io/badge/Node-22%2B-339933.svg?logo=node.js&logoColor=white)](docs/installation.md)
[![Docker](https://img.shields.io/badge/Docker-ready-2496ED.svg?logo=docker&logoColor=white)](docs/installation.md)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)
[![GHCR](https://img.shields.io/badge/GHCR-ghcr.io%2Fafridiofficial%2Fmailnex-2496ED.svg?logo=docker&logoColor=white)](docs/platforms.md)

[Quick Start](#-quick-start) ·
[Platforms](docs/platforms.md) ·
[Features](#-features) ·
[How It Works](#-how-it-works) ·
[Safety](#-safety-model) ·
[Documentation](#-documentation) ·
[Contributing](#-contributing)

</div>

---

MailNex is **not SaaS**. There are no tenants, workspaces, billing, roles, or
public signup: one owner, your lists, your mailboxes, your booking page, your
data. It starts in **demo mode** — external sending is off by default and demo
mail lands in a local [Mailpit](https://mailpit.axllent.org/) inbox — so you
can explore the full pipeline safely before connecting anything real.

> [!IMPORTANT]
> **Status: 0.11.0.** Feature-complete in demo according to the bundled
> changelog and test suites, now with a one-command VPS installer,
> published GHCR images, and Coolify / Dokploy / Portainer / cloud-init
> templates. Live mailbox, AI-provider, and real-world sending paths
> still need proof on your own accounts — treat this as a serious
> self-hosted project to evaluate, not a hosted product.

## ✨ Features

| | |
|---|---|
| 🛡️ **Demo-safe by default** | `SENDING_MODE=demo`, external sending disabled, non-local recipients refused until you deliberately enable pilot/live mode. |
| 🚫 **Suppression is the last gate** | Do-not-contact checks run immediately before every send, with an idempotency key per message. |
| ✅ **Human approval where it matters** | AI drafts, quality gates, a review queue for low-confidence work, and a dashboard kill switch that blocks all sending immediately. |
| 🔍 **Audit-led outreach** | Import prospects (CSV/XLSX), run store audits, and personalize from observed findings instead of invented claims. |
| 📥 **Replies to revenue** | Inbox/reply handling, pipeline stages, proposals, and a built-in booking page (`/book`) with availability, slots, `.ics` invites, and manage/cancel tokens. |
| 🤖 **Operator agent with guardrails** | Read / write-safe / confirm-first tools, approval cards for dangerous actions, and a never-list: no bypassing gates, revealing secrets, or enabling external sending. |
| 📊 **Deliverability honesty** | Open/click tracking is off by default; events are classified (human-likely vs. Apple MPP, Gmail proxy, security scanners), and unmeasured is reported as unmeasured — never a fake 0%. |
| 🔎 **Searchable API** | Campaigns and drafts support server-side `?q&status&limit&offset` filtering (drafts also `kind/campaignId/leadId`), with `?meta=1` totals — same pattern as prospects. |
| ⚙️ **Ops built in** | Health checks, alerts with runbooks, backups, redacted logs, security posture, and deployment guides for a VPS, Docker, Coolify, Dokploy, Portainer, and aaPanel. |

## 🆚 Why not a SaaS outreach tool?

| | SaaS outreach tools | **MailNex** |
|---|---|---|
| Your prospect data | On their servers | **In your database** |
| Sending infrastructure | Shared pools, their rules | **Your mailboxes, your limits** |
| Safety gates | A settings page | **Code you can read and audit** |
| Monthly cost | Per-seat subscription | **Your server only** |
| If the vendor shuts down | Export and pray | **Nothing changes** |

## 🚀 Quick Start

### Option 1 — One command on a VPS (recommended)

On a fresh Ubuntu 22.04/24.04 or Debian VPS (2 GB RAM minimum, 4 GB
recommended; [Hetzner](docs/platforms.md) is the reference host), point
your domain's DNS at the server, then:

```bash
curl -fsSL https://raw.githubusercontent.com/afridiofficial/mailnex/main/scripts/install.sh | bash -s -- --domain app.example.com
```

Replace `app.example.com` with your real hostname (optionally add
`--tracking-domain t.example.com --email you@example.com`). The installer
clones into `/opt/mailnex`, sets up Docker if needed (it asks first;
`--yes` answers for unattended runs), generates secrets on the machine
into a private `.env`
(mode 600, never printed), starts MySQL, Redis, the worker, web and API
behind Caddy with automatic HTTPS — and leaves sending in **demo mode**.
Add `--dry-run` to preview every step first; if you would rather not pipe
a script into bash, download it, read it, then run it. Full guide:
[Deployment](docs/deployment.md).

> [!NOTE]
> Public HTTPS is not optional polish: the booking page, unsubscribe
> links and open/click tracking only work from a real domain with a
> valid certificate. Demo mode works without one (loopback only), but
> nothing prospect-facing does.

### Option 2 — Docker Compose

Requirements: Docker with the compose plugin, about 4 GB RAM free.

```bash
git clone https://github.com/afridiofficial/mailnex.git
cd mailnex
cp .env.example .env
# Edit .env: set MYSQL_PASSWORD, MYSQL_ROOT_PASSWORD, REDIS_PASSWORD,
# APP_SECRET and a 32+ character MAILBOX_ENCRYPTION_KEY (hex values from
# `openssl rand -hex 32` work well). Keep SENDING_MODE=demo.
docker compose up -d --build
docker compose exec api npm run db:seed
docker compose exec -it api npm run set-password
```

Then open:

| Service | URL |
|---|---|
| 🖥️ Dashboard | http://127.0.0.1:53000 |
| ❤️ API health | http://127.0.0.1:54000/health |
| 📬 Mailpit (demo inbox) | http://127.0.0.1:58025 |

All ports bind to `127.0.0.1` — nothing is exposed to your network or the
internet by default, and MySQL/Redis publish no host ports at all.
Migrations run when the API container starts, and data survives
`docker compose down` (not `down -v`). Prefer not to build? Set
`MAILNEX_IMAGE=ghcr.io/afridiofficial/mailnex:v0.11.0` in `.env` to pull
the published image instead. For a public domain with automatic HTTPS,
use `docker-compose.prod.yml` with its Caddy `https` profile — see
[Deployment](docs/deployment.md).

### Option 3 — Your platform of choice

Coolify, Dokploy, Portainer, aaPanel and cloud-init templates live in
[`deploy/`](deploy/), with a compatibility matrix — including what is
**not** supported yet and why — in [Platforms](docs/platforms.md).

### Option 4 — Manual

Node 22+, MySQL 8 (or MariaDB), Redis, and Mailpit, then `npm install`,
configure `.env`, `npm run db:migrate`, `npm run db:seed`, and
`npm run dev`. Full walkthrough: [Installation](docs/installation.md).

## 🔄 How It Works

```mermaid
flowchart LR
    A[📥 Import prospects<br/>CSV / XLSX] --> B[🔍 Store audit<br/>observed findings]
    B --> C[✍️ AI draft<br/>grounded in audit]
    C --> D{✅ Human<br/>approval}
    D -->|approved| E[🚫 Suppression<br/>last gate]
    D -->|rejected| C
    E --> F[📤 Guarded sending<br/>your mailboxes]
    F --> G[💬 Replies<br/>classified]
    G --> H[📅 Booking page<br/>pipeline & proposals]
```

<details>
<summary><b>Repository layout</b></summary>

```text
apps/web      Next.js dashboard (Today, Prospects, Drafts, Campaigns,
              Pipeline, Infrastructure, Offers, Agent, Ops)
apps/api      Fastify API (auth, leads, campaigns, drafts, suppressions,
              pipeline, booking, tracking, ops)
apps/worker   BullMQ jobs (import, verification, store audit, AI writing,
              scheduling, sending, reply sync)
packages/db   Drizzle schema, migrations, demo seed (fictional .test data)
packages/core Queues, suppression last-gate, demo send guard, events, agent
packages/email Sender providers (local Mailpit; SMTP/IMAP model)
packages/ai   Audit / personalization / reply-classification schemas
packages/shared Config, queue names, Zod inputs
database/     MySQL schema SQL for aaPanel/phpMyAdmin import
docs/         Installation, configuration, usage, architecture, deployment
```

</details>

**Stack:** TypeScript · Next.js · React · Fastify · BullMQ · Redis ·
Drizzle ORM · MySQL 8 · Nodemailer/IMAPFlow · Zod

## 🛡️ Safety Model

- **Demo first.** External sending requires pilot/live mode **and**
  `EXTERNAL_SENDING_ENABLED=true` **and** green SPF/DKIM/DMARC/MX checks.
- **Unsubscribe required.** Pilot/live cold mail is blocked without a reachable
  public HTTPS unsubscribe URL.
- **Secrets stay secret.** Mailbox credentials are encrypted; API keys are
  write-only in settings.
- **Small public surface.** Auth with optional TOTP two-factor; public routes
  are limited to booking, proposal/unsubscribe token pages, login, and health.
- **Hardened fetching.** SSRF-pinned fetching for audits/webhooks, zip-bomb
  caps on imports, and redacted logs/support bundles.

> [!WARNING]
> Read [SECURITY.md](SECURITY.md) before exposing any install beyond
> localhost, and follow the email laws that apply to you and your recipients.
> Consent, identification, unsubscribe, and suppression are your
> responsibility.

## 📚 Documentation

| Guide | What it covers |
|---|---|
| [Installation](docs/installation.md) | Docker, manual, and first-login setup |
| [Configuration](docs/configuration.md) | Every `.env` variable, explained |
| [Usage](docs/usage.md) | Daily workflow: import → audit → draft → send → reply |
| [Architecture](docs/architecture.md) | Apps, packages, queues, and data flow |
| [Deployment](docs/deployment.md) | VPS, Docker + Caddy, Coolify, Dokploy, Portainer, aaPanel, cloud-init |
| [Platforms](docs/platforms.md) | Compatibility matrix and what is not supported yet |
| [FAQ & Troubleshooting](docs/faq.md) | Common problems and fixes |
| [Changelog](CHANGELOG.md) | Release history |
| [Third-Party Notices](THIRD-PARTY-NOTICES.md) | Bundled component licenses |

## 🤝 Contributing

Issues and pull requests are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md)
and the [Code of Conduct](CODE_OF_CONDUCT.md).

> [!CAUTION]
> Never include real prospect data, mailbox credentials, or API keys in
> issues, screenshots, or test fixtures. Use fictional `.test` data.

## 📄 License

MIT © [Afridi Hassan](https://github.com/afridiofficial). See
[LICENSE](LICENSE). Bundled third-party components remain under their own
licenses — see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

---

<div align="center">

If MailNex saves you a SaaS subscription or gives you a safer way to run
outreach, a ⭐ helps other self-hosters find it.

**[⭐ Star MailNex](https://github.com/afridiofficial/mailnex)** ·
[🐛 Report a bug](https://github.com/afridiofficial/mailnex/issues/new?template=bug_report.md) ·
[💡 Request a feature](https://github.com/afridiofficial/mailnex/issues/new?template=feature_request.md)

</div>
