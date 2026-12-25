# the owner Smart Cold Email System — Technical Doc Set

Owner: MailNex Owner · Single-user, private system · Based on PRD v2 (11 Dec 2026)
Owner timezone: Asia/Dhaka (UTC+6, no DST)

This folder turns PRD v2 into buildable engineering specs. The PRD says **what** and **why**; these files say **how**. Hand the whole folder to a developer or AI coding agent, and start with `AGENTS.md`.

## Reading order

| # | File | What it defines | Read when |
|---|------|-----------------|-----------|
| 00 | `00-README.md` | Index, decisions, glossary | First |
| — | `AGENTS.md` | Rules for any AI coding agent working on this repo | Before writing code |
| 01 | `01-ARCHITECTURE.md` | Stack, monorepo layout, modules, environments, data flow | Before week 1 |
| 02 | `02-DATABASE.md` | Full Postgres schema, constraints, indexes, state machines | Before any migration |
| 03 | `03-API.md` | Every HTTP endpoint, auth, error format, public routes | Building API/UI |
| 04 | `04-WORKERS-QUEUES.md` | BullMQ queues, job payloads, scheduler algorithm, idempotency | Building sending |
| 05 | `05-AUDIT-ENGINE.md` | Playwright store audit, observation catalogue, scoring, legal form | Building audit |
| 06 | `06-AI.md` | Provider abstraction, prompts, JSON schemas, lint, confidence, evals | Building copy/replies |
| 07 | `07-SENDING-DELIVERABILITY.md` | Mail adapters, message construction, bounces, caps, ramp, DNS | Building sender |
| 08 | `08-INBOX-REPLIES.md` | IMAP sync, threading, classification, auto-actions, night-shift | Building inbox |
| 09 | `09-BOOKING-AUDIT-PAGE.md` | Slots, timezones, double-booking guard, .ics, reminders, audit page | Building booking |
| 10 | `10-AUTOMATION-RULES.md` | Gates, rules config, kill switch, self-healing | Building autopilot |
| 11 | `11-SECURITY-COMPLIANCE.md` | Auth, encryption, tokens, country rules, deletion | Before any public deploy |
| 12 | `12-DEPLOYMENT-OPS.md` | VPS, Docker Compose, env vars, backups, monitoring, runbooks | Week 2 |
| 13 | `13-TESTING.md` | Test strategy, fixtures, golden sets, acceptance tests | Every phase |
| 14 | `14-BUILD-PLAN.md` | Ticket-level plan per phase with acceptance criteria | Daily |

## Locked decisions

| Decision | Value |
|---|---|
| Users | Exactly one (the owner). No tenants, roles, signup, billing |
| Default automation mode | Autopilot inside non-removable gates |
| First market | UK limited companies / LLPs, Shopify fashion + beauty |
| Second market | US (after night-shift proven) |
| Blocked by default | DE, CA, NL, AU, all others until reviewed |
| First mail provider | Google Workspace (SMTP + IMAP with app passwords); Gmail API later |
| Main domain | `example.com` never sends cold mail |
| Hosting | Muse VM = `demo`; VPS + Docker Compose = `pilot` and `live` |
| Language | TypeScript everywhere (Node 22 LTS) |
| DB | PostgreSQL 16 + Drizzle ORM |
| Queue | Redis 7 + BullMQ 5 |
| Web | Next.js 15 (App Router) for dashboard + public pages |
| API | Fastify 5 + Zod |
| Sequence | 3 steps + optional 4th (score ≥ 70); step 1 reply-first, no link |
| Alerts | Telegram bot, quiet hours |
| Opens tracking | Off. Never. |

## Glossary

- **Gate** — automatic check that can block a send. Cannot be disabled.
- **Score line** — minimum lead score (default 60) before money is spent on a lead.
- **Audit** — automated store inspection producing observations with evidence.
- **Observation** — one fact with ID, value, confidence, evidence ref (e.g. `tracking.meta.add_to_cart = false`).
- **Claim trace** — every factual sentence in an email maps to observation IDs or proof IDs.
- **Health** — 0–100 score for a mailbox.
- **Ramp** — gradual daily cap increase for new inboxes.
- **Follow-up reservation** — send slots held back for follow-ups already due.
- **Night-shift** — reply rules active during the owner's sleep window.
- **Audit page** — private `/a/:token` page with a prospect's findings and booking widget.
- **Proof library** — results from past clients with permission levels.
- **Positive** — reply classed `interested`, `asks_for_findings` or `meeting_ready`.
- **Legal form** — UK recipient type (`limited`, `llp`, `sole_trader`, `partnership`, `unknown`).

## Conventions across all docs

- Times stored as `timestamptz` in UTC. Displayed in Asia/Dhaka for the owner, in prospect tz for prospects.
- IDs: UUIDv7 (`uuid` column, generated in app via `uuidv7` package) — sortable by time.
- Money: integer cents + ISO currency code.
- Every automated action writes one row to `automation_actions` (actor `system` | `ai` | `owner`).
- Requirement IDs (FR-xx) refer to the PRD; doc-level IDs use the same prefixes.
