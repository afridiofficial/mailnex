# 01 — Architecture

## 1. System overview

```mermaid
flowchart LR
  subgraph Public internet
    P[Prospect browser]
    MB[(Google Workspace inboxes)]
  end
  subgraph VPS [VPS - Docker Compose]
    CADDY[Caddy reverse proxy + TLS]
    WEB[Next.js web\n dashboard + public pages]
    API[Fastify API]
    WRK[Worker process\n BullMQ consumers]
    SCH[Scheduler process\n repeatable jobs]
    PG[(PostgreSQL 16)]
    RD[(Redis 7)]
  end
  subgraph External APIs
    AI[LLM provider]
    VER[Email verification API]
    PSI[PageSpeed Insights API]
    CH[Companies House API]
    TG[Telegram Bot API]
    UP[Uptime ping service]
  end
  P -->|/book /a /u| CADDY --> WEB --> API
  API --> PG & RD
  WRK --> PG & RD
  SCH --> RD
  WRK -->|SMTP send| MB
  WRK -->|IMAP sync| MB
  WRK --> AI & VER & PSI & CH & TG
  WRK -->|heartbeat| UP
```

Three Node processes share one codebase: `web`, `api`, `worker`. The scheduler runs inside `worker` as BullMQ job schedulers (no separate cron).

## 2. Tech stack (pinned majors)

| Layer | Choice | Notes |
|---|---|---|
| Runtime | Node 22 LTS, TypeScript 5.x strict | ESM only |
| Package manager | pnpm workspaces | Monorepo |
| Web | Next.js 15 App Router, React 19, Tailwind 4, shadcn/ui | Dashboard + `/book`, `/a`, `/u` |
| API | Fastify 5, `fastify-type-provider-zod`, Zod 3 | REST, JSON |
| ORM | Drizzle ORM + drizzle-kit | SQL-first migrations |
| DB | PostgreSQL 16 with `btree_gist`, `citext`, `pgcrypto` | |
| Queue | BullMQ 5 + Redis 7 | `upsertJobScheduler` for repeats |
| Mail send | Nodemailer (SMTP) | Adapter `SmtpSender` |
| Mail read | ImapFlow + mailparser | Adapter `ImapReader` |
| Browser audit | Playwright (Chromium) + Cheerio | Runs in worker container |
| Time | Luxon | All tz math |
| Validation | Zod | Shared schemas in `packages/shared` |
| Tokens | `jose` (HS256 JWT) | Booking, audit page, unsubscribe |
| Crypto | Node `crypto` AES-256-GCM | Credentials at rest |
| Password | `@node-rs/argon2` | Owner login |
| TOTP | `otplib` | Optional 2FA |
| Calendar | `ics` (write), `node-ical` (read secret iCal feed) | |
| Logs | `pino` with redaction | JSON logs |
| Tests | Vitest, Testcontainers (Postgres, Redis), Playwright test for e2e | |
| Dev mail | Mailpit (SMTP 1025, UI 8025, also exposes IMAP-like API) | |

## 3. Monorepo layout

```text
/
├─ apps/
│  ├─ web/                  # Next.js: dashboard (auth) + public pages
│  │  └─ app/
│  │     ├─ (dash)/today, prospects, review, campaigns, inbox, calendar,
│  │     │        pipeline, infrastructure, analytics, automation, settings
│  │     ├─ book/[slug]/        # public booking
│  │     ├─ book/manage/[token] # reschedule/cancel
│  │     ├─ a/[token]/          # private audit page
│  │     └─ u/[token]/          # unsubscribe confirm
│  ├─ api/                  # Fastify server
│  │  └─ src/routes/<domain>/*.ts
│  └─ worker/               # BullMQ consumers + job schedulers
│     └─ src/jobs/<queue>.ts
├─ packages/
│  ├─ db/                   # drizzle schema, migrations, seed
│  ├─ core/                 # pure domain logic (no I/O): gates, caps, capacity,
│  │                        # scoring, slot generation, state machines, lint
│  ├─ providers/            # adapters: mail, ai, verify, pagespeed,
│  │                        # companieshouse, telegram, uptime
│  ├─ audit/                # Playwright audit runner + observation extractors
│  ├─ ai/                   # prompts, schemas, eval harness
│  └─ shared/               # zod schemas, types, constants, error codes
├─ ops/
│  ├─ docker-compose.yml
│  ├─ docker-compose.dev.yml
│  ├─ Caddyfile
│  └─ backup/
├─ fixtures/                # .eml replies, bounces, OOO, CSVs, audit HTML
└─ docs/                    # this doc set
```

**Rule:** `packages/core` has zero I/O. It receives data and returns decisions. This makes gates, scheduling and slot logic unit-testable without DB.

## 4. Module map (PRD module → code)

| PRD module | Code location | Doc |
|---|---|---|
| A Settings | `api/routes/settings`, `db/schema/owner.ts` | 03 |
| B Mailboxes/domains | `providers/mail`, `worker/jobs/health-check.ts`, `core/health.ts` | 07 |
| C Import/leads | `api/routes/imports`, `worker/jobs/import.ts`, `worker/jobs/verify.ts` | 02, 04 |
| D Audit + score | `packages/audit`, `core/scoring.ts`, `worker/jobs/audit.ts` | 05 |
| E AI copy | `packages/ai`, `core/lint.ts`, `worker/jobs/ai-write.ts` | 06 |
| F Campaigns | `api/routes/campaigns`, `core/schedule.ts` | 04 |
| G Sending | `worker/jobs/scheduler.ts`, `worker/jobs/sender.ts`, `core/gates` | 04, 07 |
| H Inbox | `worker/jobs/reply-sync.ts`, `worker/jobs/classify.ts` | 08 |
| I Booking | `core/slots.ts`, `api/routes/bookings`, `web/app/book` | 09 |
| J Pipeline | `api/routes/pipeline` | 03 |
| K Analytics | `worker/jobs/analytics-rollup.ts`, SQL views | 02 |
| L Alerts/logs | `providers/telegram`, `worker/jobs/digest.ts` | 08, 12 |
| M Automation | `core/gates`, `core/rules.ts`, `config/rules.yaml` | 10 |
| CAP Capacity | `core/capacity.ts` | 07 |
| P Audit page | `web/app/a/[token]` | 09 |
| Q Proof library | `db/schema/proof.ts`, lint integration | 06 |
| N Night-shift | `core/nightshift.ts` | 08 |

## 5. Environments

| Env | Where | Mail | AI | External sending | Caps |
|---|---|---|---|---|---|
| `demo` | Muse VM / laptop | Mailpit only | Mock or real | Impossible (adapter not registered) | n/a |
| `pilot` | VPS | Real Google inbox(es) | Real | Allowed after gates; review-all mode forced | ≤ 10/inbox/day |
| `live` | VPS | Real | Real | Allowed after gates | From capacity planner |

Promotion is explicit: change `SENDING_MODE` env and flip `external_sending_enabled` in Settings (requires typing the word `SEND`).

## 6. Core data flow (lead lifecycle)

```mermaid
sequenceDiagram
  participant U as the owner
  participant API
  participant W as Worker
  participant DB
  participant M as Mailbox
  U->>API: upload CSV
  API->>DB: imports row + raw file
  API->>W: queue import
  W->>DB: leads (dedupe, suppression check)
  W->>W: audit (Playwright) + score
  W->>W: verify email (only score ≥ line)
  W->>W: ai-write drafts → lint → confidence
  W->>DB: drafts (approved | review)
  W->>DB: enrollments (next_send_at)
  loop every minute
    W->>DB: claim due enrollments (SKIP LOCKED)
    W->>W: gates + caps + suppression-last
    W->>M: SMTP send
  end
  M-->>W: IMAP new mail
  W->>W: thread match + classify
  W->>DB: stop sequence, act by class
  W->>U: Telegram alert (positives)
```

## 7. Cross-cutting concerns

- **Logging:** pino JSON; redact paths `*.password`, `*.token`, `*.apiKey`, `*.body`, `*.html`, `*.text`. Email bodies are never logged.
- **Errors:** typed `AppError(code, userMessage, detail)`. Codes in `packages/shared/errors.ts`. UI shows `userMessage`.
- **Config:** `packages/shared/config.ts` loads env with Zod; process exits on invalid config.
- **Feature flags:** none. Use settings rows.
- **Clock:** inject `Clock` interface into core (`now(): DateTime`) for testability.
