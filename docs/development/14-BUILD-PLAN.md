# 14 — Build Plan (ticket level)

Each ticket: ID, outcome, depends on, acceptance. Size: S ≤ ½ day, M ≈ 1 day, L ≈ 2 days (AI-assisted coding). Do them in order within a phase; parallelise only where "depends" allows.

## Phase 0 — the owner actions (Day 1–2, no code)

| ID | Action | Done when |
|---|---|---|
| P0-1 | Decide Tracking Fix Sprint scope + 2 test prices | Written into Settings > Offers |
| P0-2 | Buy 2–3 secondary domains, Workspace users, DKIM 2048, SPF, DMARC p=none, website redirect | DNS checker (S1-8) green |
| P0-3 | Use new inboxes for real light email | Ongoing |
| P0-4 | First list: 200+ UK Shopify fashion/beauty store URLs | CSV in hand |
| P0-5 | Accounts: VPS, AI, verification, PSI key, Companies House key, Telegram bot, Resend, uptime service | Keys ready (entered on server only) |

## Phase 1 — Send slice (Days 1–10)

| ID | Ticket | Size | Depends | Acceptance |
|---|---|---|---|---|
| S1-1 | Monorepo scaffold, config loader, pino redaction, error types | M | — | `pnpm dev` boots web/api/worker; invalid env exits with var name |
| S1-2 | DB schema v1: owner, settings, offers, domains, mailboxes, credentials, companies, leads, imports, lists, verifications, suppressions(+trigger), campaigns, steps, variants, drafts, enrollments, threads, messages, automation_actions, events, outbox, dead_letters | L | S1-1 | Migrations apply on empty DB; append-only triggers tested |
| S1-3 | Owner init CLI, login, session, CSRF | M | S1-2 | Login works; lockout after 5 |
| S1-4 | Credentials encryption + Settings UI (configured ✓) | S | S1-2 | Secret never returned by API (test) |
| S1-5 | Outbox relay + BullMQ base + dead-letter + heartbeat | M | S1-1 | Kill worker mid-job → job retried; DLQ row after max attempts |
| S1-6 | Import wizard: upload, preview, mapping (auto-guess), dry-run report, commit, dedupe, suppression check, domain-only rows | L | S1-2 | 1,000-row messy CSV fixture → correct report |
| S1-7 | Suppression CRUD + CSV import + immutable rules | S | S1-2 | Delete immutable → 422 |
| S1-8 | Mailbox connect (Google SMTP/IMAP app password), test connection, DNS checker | M | S1-4 | Plain-language errors for bad password, missing DKIM |
| S1-9 | Audit v0: platform detect, Shopify catalogue, Playwright tracking run (PageView/ViewContent/AddToCart), PSI | L | S1-5 | Fixture sites → expected observations JSON |
| S1-10 | AI provider abstraction + Mock + one real provider; `personalize` prompt + schema | M | S1-1 | Mock deterministic; real returns valid JSON |
| S1-11 | Lint v0 (merge tags, untraced claims, numbers, links, length) + confidence | M | S1-10 | Fixtures pass/fail as specified |
| S1-12 | Review queue UI (approve/edit/reject, keyboard) | M | S1-11 | Approve 20 drafts in < 2 min |
| S1-13 | Gates v0 (`canSend` + `finalCheck`) incl. kill switch, demo env, suppression-last | M | S1-2 | Unit tests §13.2 Gates pass |
| S1-14 | Scheduler + Redis slot Lua + sender (Mailpit + Google SMTP) + message construction + List-Unsubscribe | L | S1-13 | Race tests 3 & 4 pass |
| S1-15 | Unsubscribe page `/u/:token` GET/POST + RFC 8058 | S | S1-14 | One-click POST suppresses + stops |
| S1-16 | IMAP reply sync + threading + stop-on-reply + rule classifier (bounce, OOO, unsubscribe incl. "stop") | L | S1-14 | Fixture inbound set behaves per 08 |
| S1-17 | Telegram notify + quiet hours | S | S1-5 | Positive reply → message; quiet hours respected |
| S1-18 | VPS deploy (compose, Caddy, backups, uptime ping) | M | S1-1 | `/health` ok over HTTPS; backup file appears off-box |
| S1-19 | Seed test endpoint + checklist UI | S | S1-14 | Gate 1 checklist can be completed |

**Exit:** Gate 1 passes; first reviewed real emails can go out.

## Phase 2 — Pilot (Weeks 2–4)

| ID | Ticket | Size | Depends | Acceptance |
|---|---|---|---|---|
| S2-1 | AI `classify` + full reply-action matrix (day rules) | L | S1-16 | Golden-set eval gates pass |
| S2-2 | Booking DB (meeting types, availability, limits, bookings + exclusion, reminders, blocks, external_busy) | M | S1-2 | Exclusion constraint test |
| S2-3 | `core/slots.ts` + timezone tests | L | S2-2 | All §13.2 Slots tests pass |
| S2-4 | Public booking page + create + attribution token + honeypot | L | S2-3 | Race tests 1 & 2 pass; E2E in 3 tz |
| S2-5 | Confirmation/reschedule/cancel emails via Resend + `.ics` + reminders job | M | S2-4 | Mailbox receives correct ics; reminders fire once |
| S2-6 | Google secret iCal busy sync | S | S2-2 | Busy event removes slots |
| S2-7 | Audit `audit_interpret` + pain points + audit page `/a/:token` + view alert | L | S1-9 | Page renders snapshot; first view alert |
| S2-8 | Reply templates (approved) + auto-send findings/booking reply | M | S2-1, S2-7 | Integration scenario step 7 passes |
| S2-9 | Inbox UI (three-pane, composer, class override) | L | S2-1 | Keyboard flow works |
| S2-10 | Pipeline (deals, stages, tasks, lost reasons) + booking → stage move | M | S2-4 | Won → client suppression |
| S2-11 | Today screen + morning digest | M | S2-10 | Digest at 09:30 Dhaka with real data |
| S2-12 | Sequence generator (`sequence` task) + variants approval UI | M | S1-10 | 3–4 steps with jobs per 06 |

**Exit:** Gate 2 passes.

## Phase 3 — Autopilot (Weeks 4–6)

| ID | Ticket | Size | Depends | Acceptance |
|---|---|---|---|---|
| S3-1 | Scoring engine + score line + segments; reorder pipeline (verify after score) | M | S1-9 | Below-line leads cost zero verification calls |
| S3-2 | Verification adapter + 90-day freshness + catch-all slow lane | M | S3-1 | Invalid never enrolls (all paths incl. API) |
| S3-3 | UK legal form (scrape + Companies House) + review task | M | S1-9 | Fixtures map to correct legal_form |
| S3-4 | Capacity planner API + UI + follow-up reservation | M | S1-14 | Unit tests §13.2 Capacity |
| S3-5 | Mailbox health score + state machine + daily health-check job | M | S1-8 | Health page explains every lost point |
| S3-6 | Rules engine (yaml + overrides + floors) + undo | L | S3-5 | Safety rule cannot be loosened (test) |
| S3-7 | Autopilot mode wiring (confidence auto-approve, auto-enroll), `is_pilot` flag | M | S3-6 | Integration scenario §13.4 passes end to end |
| S3-8 | Campaign preview (who/what/when/which mailbox) | M | S3-4 | Matches what scheduler later does (test) |
| S3-9 | Funnel + cost per booked call views + Analytics screen | M | S2-10 | Sample sizes shown everywhere |
| S3-10 | Sweeper + self-healing table items + boot routine | M | S1-14 | Each failure in 10 §6 simulated |
| S3-11 | TOTP + security tests §13.5 | S | S1-3 | All pass |
| S3-12 | Restore drill | S | S1-18 | Logged in `ops/restore-log.md` |

**Exit:** Gate 3 passes → `SENDING_MODE=live`.

## Phase 4 — Scale (Week 7+)

| ID | Ticket |
|---|---|
| S4-1 | Night-shift rules for auto-replies (FR-N2) + US country enablement |
| S4-2 | Proof library + lint integration + capture-proof tasks |
| S4-3 | Growth Care / referral tasks at day 30 |
| S4-4 | Weekly AI report + one-click recommendations |
| S4-5 | Gmail API adapter (push sync) |
| S4-6 | No-show recovery sequence, calendar week view polish, AI meeting prep |
| S4-7 | Optional Loom slot on audit page |
| S4-8 | Recycle after 90 days with new angle |

## Daily rhythm while building

Morning (Dhaka): pick next ticket → build → tests green → deploy to VPS only if kill switch on or env is pilot with review-all. Evening: check pilot inbox and replies by hand until S2-1 ships.
