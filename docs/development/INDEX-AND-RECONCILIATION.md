# Development docs — index and reconciliation

Saved: 11 December 2026, uploaded by the owner "for development assist".
Originals are kept **verbatim** in this folder. This file is Muse's reconciliation
note so future build sessions use them correctly.

## What is here

| File | Use it for |
|---|---|
| `00-README.md` | Index, stated decisions, glossary, conventions |
| `AGENTS.md` | Hard rules for AI coding agents (gates, suppression-last, idempotency, no tenants) |
| `01-ARCHITECTURE.md` | Stack, monorepo, module map, environments, data flow |
| `02-DATABASE.md` | Full Postgres schema spec (753 lines), constraints, state machines, views |
| `03-API.md` | Endpoint spec, auth, public routes |
| `04-WORKERS-QUEUES.md` | BullMQ queues, scheduler algorithm, stop-on-reply race guarantee |
| `05-AUDIT-ENGINE.md` | Playwright store audit, observation catalogue, scoring, UK legal form |
| `06-AI.md` | Provider abstraction, prompts, schemas, lint, confidence, evals |
| `07-SENDING-DELIVERABILITY.md` | Mail adapters, bounces, health score, caps/ramp, DNS, seed test |
| `08-INBOX-REPLIES.md` | IMAP sync, threading, classification, auto-actions, night-shift, digest |
| `09-BOOKING-AUDIT-PAGE.md` | Slots, timezones, double-booking guard, private audit page `/a/[token]` |
| `10-AUTOMATION-RULES.md` | Gate pipeline, modes, rules config, kill switch, self-healing |
| `11-SECURITY-COMPLIANCE.md` | Auth, encryption, tokens, country rules in code |
| `12-DEPLOYMENT-OPS.md` | VPS, Docker Compose, env vars, backups, monitoring, runbooks |
| `13-TESTING.md` | Test layers, race tests, Autopilot acceptance test, phase gates |
| `14-BUILD-PLAN.md` | Ticket-level phases 0–4 with acceptance criteria |

The uploaded `PRD-smart-mailnex.md` was byte-identical to `docs/PRD.md`,
so it was not duplicated. **Precedence: `docs/PRD.md` (what/why, the owner's decisions)
> these docs (how) > code defaults.** If a doc here conflicts with the PRD or with
something the owner says in chat, the PRD/the owner wins and the doc gets updated.

## Good additions beyond the PRD (adopt)

- Private audit page `/a/[token]` as the reply/booking asset (09)
- Night-shift reply rules for the owner's sleep window + 09:30 Asia/Dhaka digest (08)
- Observation IDs + claim trace: every email claim maps to audit evidence (05/06)
- Stop-on-reply race guarantee, outbox pattern, follow-up slot reservation (04)
- UK legal-form check (limited/LLP vs sole trader) before sending (05/11)
- Score line before spending money on a lead; seed test as pre-pilot gate (05/07)
- `AGENTS.md` hard rules: all sends through one gate function, AI never decides to
  send, no force flag, secrets never logged, UTC in DB, idempotency everywhere

## Decisions stated in 00-README that the owner has NOT confirmed in chat yet

**the owner decided 11 Dec 2026: "No, keep the PRD defaults for now."**
These doc assumptions are NOT locked and must not be built as defaults:

1. First market = UK Shopify fashion + beauty; US second; DE/CA/NL/AU + all others
   blocked by default. (PRD default was US+UK; Australia was earlier suggested.)
2. First mail provider = Google Workspace SMTP+IMAP app passwords.
   (the owner said he has mailboxes; provider/count/domains still unknown.)
3. Sequence = 3 steps + optional 4th for score ≥ 70, step 1 has no link.
4. Alerts = Telegram bot with quiet hours.
5. Hosting = VPS + Docker Compose for pilot/live (PRD allowed PC or VPS).

Confirmed by the owner in chat: single-user freelancer system, not SaaS; he has
mailboxes; he uploads lists; built-in booking; full smart automation;
**Autopilot default, he approves when needed**; example.com never sends cold.

## Differences from the environment already built (11 Dec 2026)

The running local system came first; reconcile in code, do not restart from zero.

| Topic | These docs | Already built & verified (16/16 smoke) | Action |
|---|---|---|---|
| Package manager | pnpm (`pnpm i`, `pnpm dev`) | npm workspaces + tsx | Keep npm here, or migrate once deliberately; update AGENTS.md commands either way |
| Runtime | Node 22 LTS, Postgres 16 | Node 24, Postgres 17.5, Redis 7.4.1, Next 15.5 | Keep built versions; docs' majors are minimums, not blockers |
| Ports | conventional | Web 53000, API 54000, PG 55432, Redis 56379, Mailpit 58025/51025 (127.0.0.1) | Built ports win locally; see project README |
| Schema | Full spec in 02 (UUIDv7, credentials table, automation_actions, etc.) | 24 tables migrated, single-owner | Diff 02 vs `packages/db` and migrate forward; never edit applied migrations |
| Gate function | `packages/core/src/gates/canSend.ts`, only send path | Suppression-last + kill switch + demo guard in worker | Refactor to one `canSend` gate before any real mailbox |
| Sending switch | `SENDING_MODE=demo\|pilot\|live` + DB flag + DNS pass | Demo guard, external sending disabled in code | Adopt the 3-condition switch |
| Booking | + private audit page, external busy, reminders | Booking core working; reminders/Google sync deferred | Add audit page + reminders per 09 |
| Auth | Single-owner auth spec (11) | No login gate yet, localhost only | Blocker before any public exposure |
| AI/audit | Playwright audit, real AI prompts/evals | Mock, clearly labelled | Next build phase, per 05/06 |
| Tests | Unit/race/integration/phase gates (13) | Smoke suite 16/16 | Add gate/cap/slot/race tests with next tickets |

## How future build sessions should use this

1. Read `docs/PRD.md`, then `docs/development/AGENTS.md`, then this file,
   then the numbered doc for the module being touched, then `14-BUILD-PLAN.md`.
2. Work one ticket at a time, reference ticket/FR IDs in commits.
3. Safer behaviour wins when ambiguous (less sending, more review), leave `// SPEC:` note.
4. Update these docs when behaviour intentionally differs; keep this reconciliation current.
5. Never use these docs to override the owner's latest chat decisions or safety gates.
