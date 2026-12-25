# 13 — Testing and Acceptance

## 1. Test layers

| Layer | Tool | Scope | Runs |
|---|---|---|---|
| Unit | Vitest | `packages/core` (gates, caps, capacity, scheduling, slots, scoring, lint, state machines, nightshift), parsers | every commit |
| Integration | Vitest + Testcontainers (Postgres 16, Redis 7) + Mailpit | API routes, jobs end-to-end with mock AI | every commit |
| Race | Vitest, parallel promises | double booking, scheduler double-claim, sender crash | every commit (`pnpm test:race`) |
| Fixtures | `.eml`, HTML, PSI JSON | bounce/OOO/reply parsing, audit extractors | every commit |
| AI evals | `packages/ai/evals` | classification + personalization golden sets | on prompt/model change |
| E2E | Playwright test | booking page in 3 timezones, review queue, import wizard | nightly + before deploy |
| Manual | checklists below | seed test, pilot | per phase gate |

## 2. Must-have unit tests

### Gates
- Suppressed email → block even when every other gate passes; suppressed domain → block.
- `SENDING_MODE=demo` + real mailbox → block `DEMO_ENV`.
- GB lead with `legal_form=unknown` → review; `sole_trader` → reject; `limited` → allow.
- Draft with lint error → review regardless of confidence.
- Kill switch → nothing passes.
- Step 4 with score 65 → finish, not send.

### Capacity and caps
- `dailyCap` ramp boundaries at days 7/8, 14/15, 21/22.
- 3 healthy inboxes at day 22 → `sendsPerDay 60`, `usable 48`.
- Follow-up reservation reduces `newPerDay`, never below 0.
- 2 of 6 inboxes resting → `newPerDay 0`.
- Redis Lua: cap reached → retry time = oldest + 24 h; spacing respected with jitter bounds.

### Scheduling
- `nextSendAt` for GB prospect on Friday with Mon–Thu weekdays → Monday in window.
- Never 20:00–08:00 prospect local, across US DST start (2027-03-14) and UK DST start (2027-03-28).
- Deterministic random offset (same lead → same minute).

### Slots (Dhaka owner)
- UK prospect, winter: Dhaka 15:00 shows as 09:00 London.
- UK prospect across 2027-03-28: Dhaka 15:00 shows 09:00 before, 10:00 after.
- US East across 2027-03-14: Dhaka 20:00 = 09:00 EST before, 10:00 EDT after.
- Sydney across 2027-04-04 (DST end).
- Min notice, max days, max 3 calls/day, sleep window never offered, buffer after blocks next 10 min, external busy removes slots.

### Parsing
- Fixtures: Gmail DSN 5.1.1, 5.2.2, 4.4.7 delayed; Outlook OOO with return date (en, de); auto-reply ticket; reply with quoted thread; reply "stop"; reply from colleague domain; complaint mentioning GDPR.

### Lint
- Each lint rule has a passing and a failing fixture.
- Number "37%" not in audit → error; "4.3 seconds" when audit has `lcp_ms 4300` → allowed (unit-converted match table).

## 3. Race tests

1. **Double booking:** 20 concurrent `POST /api/public/book/audit-call` for the same slot → exactly 1 × 201, 19 × 409.
2. **Max calls/day:** 5 concurrent bookings for different slots on a day with 2 already → exactly 1 succeeds.
3. **Scheduler double claim:** two scheduler ticks in parallel on 100 due enrollments → each message row created once (idempotency key unique).
4. **Sender crash:** kill worker after SMTP accept, before `markSent` (inject fault) → restart → Sent-folder check marks sent → no second SMTP call (Mailpit receives exactly 1).
5. **Reply vs follow-up:** inbound reply committed while a follow-up is `queued` → `finalCheck` aborts the follow-up.

## 4. Integration scenario (the Autopilot acceptance test)

Seed: owner, offer, 1 Mailpit mailbox, campaign (autopilot, not pilot), 50 `.test` leads with fixture websites served by a local static server (Shopify-like HTML + fake pixel endpoints).

Steps (all automated, mock AI):
1. Upload CSV → import report counts match fixture expectations.
2. Audits run against fixture sites → observations match expected JSON.
3. Score → leads below line marked `below_line`, no verification calls made for them (mock verify counter).
4. Drafts generated → high-confidence approved, low to review.
5. Clock advanced → scheduler sends to Mailpit within caps and windows.
6. Inject inbound fixtures: `asks_for_findings`, `out_of_office`, `unsubscribe`, hard bounce DSN.
7. Assert: findings reply sent with audit page + booking link; OOO paused with return date; unsubscribe suppressed + enrollment stopped; bounce suppressed.
8. Book via token link → enrollment `booked`, deal `call_booked`, reminders created, confirmation in Mailpit (Resend mocked).
9. Digest generated; every step above has `automation_actions` rows.

## 5. Security tests

- Secrets never appear in logs: run full scenario, grep logs for test secret values → 0 hits.
- Tampered/expired tokens → 404 page, not error detail.
- CSRF missing → 403. Unauthenticated `/api/*` → 401.
- Rate limit on booking create.
- Upload of `.xlsm` / formula CSV → values only, no execution.

## 6. Phase gates (manual checklists)

### Gate 1 — Seed test
- [ ] SPF, DKIM, DMARC = pass in headers at Gmail and Outlook seeds
- [ ] Lands in Primary/Inbox at ≥ 2 of 3 seeds
- [ ] Follow-up threads under the original
- [ ] List-Unsubscribe one-click works (seed client shows unsubscribe option or POST test)
- [ ] Reply "stop" → suppressed within one sync cycle

### Gate 2 — Pilot (30–50 real UK prospects, all drafts reviewed)
- [ ] Bounce < 2%
- [ ] Zero complaints
- [ ] Every sent claim traceable in the lead timeline
- [ ] the owner rates drafts "would sign" ≥ 90%
- [ ] Review time ≤ 20 min/day
- [ ] At least one reply of any kind handled end-to-end

### Gate 3 — Autopilot
- [ ] 14 consecutive days: all inboxes health ≥ 70, no safety rule fired
- [ ] Restore drill done
- [ ] TOTP enabled
- [ ] `is_pilot` turned off by the owner for the segment
