# 03 — API

Fastify 5, JSON over HTTPS, Zod schemas shared from `packages/shared/schemas`. Base path `/api`. Public routes have no `/api` prefix and are rendered by Next.js, which calls internal API functions server-side.

## 1. Conventions

| Topic | Rule |
|---|---|
| Auth | Session cookie `sid` (httpOnly, Secure, SameSite=Lax, 14-day sliding). All `/api/*` require it except `/api/auth/*` and `/api/public/*` |
| CSRF | Double-submit token: header `x-csrf` must equal cookie `csrf` on non-GET |
| IDs | UUIDv7 strings |
| Times | ISO 8601 UTC in payloads (`2026-12-14T15:30:00Z`); UI converts |
| Pagination | Cursor: `?limit=50&cursor=<last id>`; response `{ items, nextCursor }` |
| Errors | `{ "error": { "code": "MAILBOX_DNS_FAILING", "message": "DKIM is missing on send2.example.com. Add the TXT record shown in Infrastructure.", "detail": {...} } }` |
| Status codes | 400 validation, 401 auth, 403 gate refused, 404, 409 conflict/race, 422 business rule, 429 rate limit, 500 |
| Idempotency | Mutating endpoints accept `Idempotency-Key` header; stored 24h in Redis |
| Rate limit | `@fastify/rate-limit`: dashboard 300/min; public 30/min/IP; booking create 5/min/IP |

## 2. Auth

| Method | Path | Body | Notes |
|---|---|---|---|
| POST | `/api/auth/login` | `{ password, totp? }` | argon2id verify; 5 fails/15 min → 15 min lock |
| POST | `/api/auth/logout` | — | |
| GET | `/api/auth/session` | — | `{ authenticated, totpEnabled }` |
| POST | `/api/auth/totp/setup` | — | returns otpauth URI + QR data URL |
| POST | `/api/auth/totp/enable` | `{ code }` | |

## 3. Owner, offers, settings

| Method | Path | Purpose |
|---|---|---|
| GET/PUT | `/api/me` | Owner profile (signature, address, sleep window, Telegram chat) |
| GET/PUT | `/api/voice` | Voice profile |
| GET/POST | `/api/offers` | List / create |
| PUT/DELETE | `/api/offers/:id` | Update / archive |
| GET | `/api/settings` | All settings keys |
| PUT | `/api/settings/:key` | Update one; `external_sending_enabled=true` requires body `{ value:true, confirm:"SEND" }` and passes `preflight` |
| GET | `/api/settings/preflight` | Checklist: signature, address, ≥1 healthy mailbox with DNS ok, offer complete, suppression list imported, seed test passed. Returns `{ ok, items:[{key, ok, fix}] }` |
| GET/PUT | `/api/credentials/:kind` | Write-only; GET returns `{ configured: true, label, rotatedAt }` never the secret |

## 4. Mailboxes and domains

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/domains` | With latest DNS check |
| POST | `/api/domains/:id/check-dns` | Run now |
| GET | `/api/mailboxes` | With health, state, today's sends, cap, ramp day |
| POST | `/api/mailboxes` | `{ email, displayName, provider, smtp:{host,port,user,pass}, imap:{host,port,user,pass} }` → stores credential encrypted, auto-creates domain |
| POST | `/api/mailboxes/:id/test` | SMTP send to Mailpit or seed address + IMAP login + folder list. Returns step results in plain language |
| POST | `/api/mailboxes/:id/rest` | `{ days }` |
| POST | `/api/mailboxes/:id/reactivate` | Only from `burned` or `resting`; requires `{ reason }` |
| GET | `/api/mailboxes/:id/health` | Score breakdown: `[{factor, points, max, explanation}]` |
| GET | `/api/capacity` | Capacity planner: `{ healthyInboxes, sendsPerDay, newPerDay, followUpReserved, byInbox:[{id, cap, rampDay, fullCapOn}] }` |

## 5. Imports, lists, leads, suppressions

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/imports` | multipart file (CSV/XLSX ≤ 20 MB) + `source` → returns `{ importId, preview: rows[0..19], detectedColumns, suggestedMapping }` |
| POST | `/api/imports/:id/mapping` | `{ mapping, saveAsTemplate }` → dry-run report `{ new, duplicate, invalidFormat, role, suppressed, missingWebsite, domainOnly }` |
| POST | `/api/imports/:id/commit` | `{ listName, legalBasisNote }` → queues `import` |
| GET | `/api/lists` / `/api/lists/:id` | With quality after verification |
| GET | `/api/leads` | Filters: `list, tag, country, platform, scoreMin, scoreMax, status, painPoint, legalForm, q` |
| GET | `/api/leads/:id` | Lead + company + latest audit + timeline (events + automation_actions + messages + bookings) |
| PATCH | `/api/leads/:id` | Edit fields, `legalForm` (manual override writes audit log) |
| POST | `/api/leads/bulk` | `{ ids, action: 'tag'|'untag'|'suppress'|'export'|'reaudit'|'delete', value? }` |
| GET | `/api/suppressions` | Search |
| POST | `/api/suppressions` | `{ email? , domain?, reason, note }` |
| POST | `/api/suppressions/import` | CSV of emails/domains, reason `do_not_contact` |
| DELETE | `/api/suppressions/:id` | Only `manual|competitor|client|do_not_contact`; immutable reasons → 422 |

## 6. Audits and scoring

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/audits` | `{ companyIds }` → queues audits |
| GET | `/api/audits/:id` | Observations, pain points, evidence URLs (signed, 10-min) |
| GET | `/api/scoring/rules` / PUT | Scoring point table (see 05 §6) |

## 7. Campaigns, drafts, review

| Method | Path | Purpose |
|---|---|---|
| GET/POST | `/api/campaigns` | Create: `{ name, offerId, listIds, segmentFilter, angle, mode, allowedCountries, scoreLine, sendWindow, weekdays }` |
| GET/PUT | `/api/campaigns/:id` | |
| POST | `/api/campaigns/:id/generate` | AI angles + sequence + variants (queues `ai-write` sequence task) |
| GET | `/api/campaigns/:id/steps` / PUT | Steps + variants; variants need `approved:true` to be used |
| GET | `/api/campaigns/:id/preview` | Exactly who gets what from which mailbox when for next 7 days: `[{leadId, step, mailbox, sendAtUtc, sendAtProspectLocal, draftId, gateStatus}]` |
| POST | `/api/campaigns/:id/launch` | Runs launch gates (offer complete, ≥1 approved variant per step, mailboxes eligible, preflight ok). 422 with list of failures |
| POST | `/api/campaigns/:id/pause` / `resume` | `{ reason }` |
| GET | `/api/review` | Queue: `{ drafts:[...], replies:[...], legalForm:[...] }` sorted by priority |
| POST | `/api/drafts/:id/approve` | Optional edited `{ subject, body }` → re-lint; edit saved to voice examples |
| POST | `/api/drafts/:id/reject` | `{ reason }` |
| POST | `/api/drafts/:id/regenerate` | |
| POST | `/api/review/approve-high-confidence` | Approves all `in_review` drafts with confidence ≥ threshold − 0.05 and zero lint errors |

## 8. Inbox

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/inbox` | Threads; filters `class, campaign, mailbox, needsthe owner, unmatched` |
| GET | `/api/threads/:id` | Messages + lead + audit + classification + suggested draft |
| POST | `/api/threads/:id/reply` | `{ body, includeBookingLink, includeAuditPage }` → passes gates (suppression, kill switch) then sends in-thread |
| POST | `/api/threads/:id/classify` | Manual override `{ class }` → re-runs auto-actions for new class |
| POST | `/api/threads/:id/snooze` | `{ until }` |
| POST | `/api/threads/:id/link-lead` | For "Other" threads |

## 9. Booking (dashboard)

| Method | Path | Purpose |
|---|---|---|
| GET/POST/PUT | `/api/meeting-types` | |
| GET/PUT | `/api/availability` | `{ rules:[...], overrides:[...], limits:{...} }` |
| GET | `/api/bookings` | `?from&to` |
| POST | `/api/bookings/manual` | the owner books on behalf of a lead |
| POST | `/api/bookings/:id/outcome` | `{ status:'attended'|'no_show', notes, outcome }` |
| POST | `/api/blocks` | Manual busy block |
| GET | `/api/calendar.ics?k=<secret>` | Read-only feed of bookings for the owner's phone calendar |

## 10. Public endpoints (no auth, rate-limited)

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/public/book/:slug` | Meeting type public info + owner name/photo |
| GET | `/api/public/book/:slug/slots?tz=Europe/London&from=2026-12-14&days=7&t=<token>` | `{ tz, days:[{date, slots:[{startUtc, label:"15:30", dhakaLabel:"21:30"}]}] }` |
| POST | `/api/public/book/:slug` | `{ startUtc, name, email, company, website, answers, tz, t?, hp, elapsedMs }` → 201 `{ bookingId, manageUrl }`, 409 `SLOT_TAKEN` with fresh slots |
| GET | `/api/public/booking/:token` | For manage page |
| POST | `/api/public/booking/:token/reschedule` | `{ startUtc, reason }` |
| POST | `/api/public/booking/:token/cancel` | `{ reason }` |
| GET | `/api/public/a/:token` | Audit page content; increments view, first view → hot-lead alert |
| GET | `/u/:token` | Unsubscribe confirmation page (Next.js) — already unsubscribed on load? **No**: GET shows a button; POST performs it (protects against link scanners) |
| POST | `/u/:token` | RFC 8058 one-click endpoint. Body `List-Unsubscribe=One-Click` or form button. Suppress + stop all enrollments. Always 200 |

Note on `/u/:token` GET: mail scanners prefetch links. RFC 8058 POST from the mail client and the button click both POST; GET only renders. The visible footer link goes to the GET page.

## 11. Pipeline, tasks, proof

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/pipeline` | Deals grouped by stage |
| POST | `/api/deals` / PATCH `/api/deals/:id` | Stage moves; `won` → client suppression + tasks; `lost` requires `lostReason` |
| GET/POST/PATCH | `/api/tasks` | |
| GET/POST/PATCH | `/api/proof` | Proof items with permission |

## 12. Analytics and automation

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/analytics/funnel?groupBy=campaign|list|variant|mailbox|country&from&to` | Counts + rates + sample sizes |
| GET | `/api/analytics/deliverability` | Bounce/complaint/health trend |
| GET | `/api/analytics/cost` | AI + verification + infra per campaign; cost per positive/call/client |
| GET | `/api/automation/rules` | Effective rules (yaml defaults + overrides) |
| PUT | `/api/automation/rules/:id` | Threshold edits; safety rules: only stricter values accepted |
| POST | `/api/automation/kill-switch` | `{ on: boolean }` |
| GET | `/api/automation/log` | `automation_actions` with filters |
| POST | `/api/automation/log/:id/undo` | Where `undo_token` exists |
| GET | `/api/dead-letters` / POST `/api/dead-letters/:id/replay` | |
| GET | `/api/digest/today` | What the morning digest contains |

## 13. Health

| Path | Returns |
|---|---|
| `GET /health` | `{ ok, db, redis, worker:{lastHeartbeat}, queues:{name:{waiting,failed}} }` — no auth, no secrets |
