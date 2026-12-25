# MailNex

**A self-hosted, single-operator cold outreach system — prospects, store audits,
AI-assisted drafts you approve, guarded sending, replies, and built-in booking,
in one dashboard you run on your own machine.**

![MailNex](docs/brand/mailnex/mailnex-logo-primary.png)

MailNex is not SaaS. There are no tenants, workspaces, billing, roles, or public
signup: one owner, your lists, your mailboxes, your booking page, your data.
It starts in **demo mode** — external sending is off by default and demo mail
lands in a local Mailpit inbox — so you can explore the full pipeline safely
before connecting anything real.

> **Status: 0.9.3 (MySQL/aaPanel build).** Feature-complete in demo according to
> the bundled changelog and test suites. Live mailbox, AI-provider, and
> real-world sending paths still need proof on your own accounts — treat this
> as a serious self-hosted project to evaluate, not a hosted product.

## Why MailNex?

Most outreach tools rent you a dashboard and keep your data. MailNex is the
opposite trade: you host it, you own the database, and the safety gates are in
code you can read.

- **Demo-safe by default** — `SENDING_MODE=demo`, external sending disabled,
  non-local recipients refused until you deliberately enable pilot/live mode.
- **Suppression is the last gate** — do-not-contact checks run immediately
  before every send, with an idempotency key per message.
- **Human approval where it matters** — AI drafts, quality gates, a review
  queue for low-confidence work, and a dashboard kill switch that blocks all
  sending immediately.
- **Audit-led outreach** — import prospects (CSV/XLSX), run store audits, and
  personalize from observed findings instead of invented claims.
- **Replies to revenue** — inbox/reply handling, pipeline stages, proposals,
  and a built-in booking page (`/book`) with availability, slots, `.ics`
  invites, and manage/cancel tokens.
- **An operator agent with guardrails** — read/write-safe/confirm-first tools,
  approval cards for dangerous actions, and a never-list (no bypassing gates,
  revealing secrets, or enabling external sending).
- **Deliverability honesty** — open/click tracking is off by default, events
  are classified (human-likely vs. Apple MPP, Gmail proxy, security scanners),
  and unmeasured is reported as unmeasured — never a fake 0%.
- **Ops built in** — health checks, alerts with runbooks, backups, redacted
  logs, security posture, and deployment guides for Docker, a VPS, and aaPanel.

## Quick start (Docker)

Requirements: Docker with the compose plugin, about 4 GB RAM free.

```bash
git clone https://github.com/afridiofficial/mailnex.git
cd mailnex
cp .env.example .env
# Edit .env: set a private database password and a 32+ character
# MAILBOX_ENCRYPTION_KEY from your password manager. Keep SENDING_MODE=demo.
docker compose up -d --build
docker compose exec api npm run db:seed
docker compose exec -it api npm run set-password
```

Then open:

| Service | URL |
|---|---|
| Dashboard | http://127.0.0.1:53000 |
| API health | http://127.0.0.1:54000/health |
| Mailpit (demo inbox) | http://127.0.0.1:58025 |

All ports bind to `127.0.0.1` — nothing is exposed to your network or the
internet by default. Migrations run when the API container starts, and data
survives `docker compose down` (not `down -v`).

## Quick start (manual / aaPanel)

- **Manual:** Node 22+, MySQL (or the bundled SQL schema), Redis, and Mailpit,
  then `npm install`, configure `.env`, `npm run db:migrate`,
  `npm run db:seed`, and `npm run dev`. See [Installation](docs/installation.md).
- **aaPanel VPS:** create one MySQL database, then
  `bash scripts/install-aapanel.sh --dry-run` followed by the same command
  without `--dry-run`. See [Deployment](docs/deployment.md).

## How it works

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

Stack: TypeScript, Next.js, React, Fastify, BullMQ, Redis, Drizzle ORM,
MySQL (0.9.3 build; PostgreSQL migrations from earlier builds are retained),
Nodemailer/IMAPFlow, Zod.

## Safety model

- Demo mode first: external sending requires pilot/live mode **and**
  `EXTERNAL_SENDING_ENABLED=true` **and** green SPF/DKIM/DMARC/MX checks.
- Pilot/live cold mail is blocked without a reachable public HTTPS
  unsubscribe URL.
- Mailbox credentials are encrypted; API keys are write-only in settings.
- Auth with optional TOTP two-factor; public surface is limited to booking,
  proposal/unsubscribe token pages, login, and health.
- SSRF-pinned fetching for audits/webhooks, zip-bomb caps on imports, and
  redacted logs/support bundles.

Read [SECURITY.md](SECURITY.md) before exposing any install beyond localhost,
and follow the email laws that apply to you and your recipients (consent,
identification, unsubscribe, and suppression are your responsibility).

## Documentation

- [Installation](docs/installation.md)
- [Configuration](docs/configuration.md)
- [Usage](docs/usage.md)
- [Architecture](docs/architecture.md)
- [Deployment](docs/deployment.md)
- [FAQ & troubleshooting](docs/faq.md)
- [Changelog](CHANGELOG.md)
- [Third-party notices](THIRD-PARTY-NOTICES.md)

## Contributing

Issues and pull requests are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).
Please never include real prospect data, mailbox credentials, or API keys in
issues, screenshots, or test fixtures. Use fictional `.test` data.

## License

MIT © Afridi Hassan. See [LICENSE](LICENSE). Bundled third-party components
remain under their own licenses — see
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

---

If MailNex saves you a SaaS subscription or gives you a safer way to run
outreach, a ⭐ helps other self-hosters find it.
