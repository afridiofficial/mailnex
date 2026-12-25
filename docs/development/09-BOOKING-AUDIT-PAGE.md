# 09 — Booking System and Private Audit Page

## 1. Scope (MVP)

Meeting types (2), weekly availability in Asia/Dhaka + date overrides, hard daily limits, public booking page, signed attribution links, double-booking guard, confirmation email + `.ics`, 24 h and 1 h reminders, reschedule/cancel via signed link, Google Calendar busy times via secret iCal feed, read-only `.ics` feed for the owner. Phase 2: calendar views beyond list/week, no-show recovery sequence, AI meeting prep, two-way Google sync.

## 2. Defaults

| Setting | Default |
|---|---|
| Meeting types | `audit-call` 15 min, `project-call` 30 min, Google Meet link (static personal link) |
| Weekly rules (Dhaka) | Mon–Thu 15:00–23:30 |
| Earliest call / latest start | 14:00 / 23:30 Dhaka |
| Sleep window | 01:00–09:00 Dhaka (never bookable) |
| Min notice | 12 h |
| Max days ahead | 14 |
| Buffer after | 10 min |
| Max calls / day | 3 |
| Slot interval | 15 min |

## 3. Slot generation (`packages/core/slots.ts`, pure)

```ts
export function generateSlots(input: {
  now: DateTime;                       // UTC
  meeting: { durationMin: number; bufferAfterMin: number };
  rules: { weekday: number; start: string; end: string }[];    // Dhaka wall times
  overrides: { date: string; kind: 'off' | 'extra'; start?: string; end?: string }[];
  limits: { minNoticeMin; maxDaysAhead; maxCallsPerDay; earliest: string; latestStart: string; intervalMin };
  busy: Interval[];                    // live bookings (incl. buffer), manual blocks, external busy
  bookingsPerDhakaDate: Record<string, number>;
  sleep: { start: string; end: string };
  prospectTz: string;
  fromProspectDate: string; days: number;
}): { date: string; slots: { startUtc: string; label: string; dhakaLabel: string }[] }[]
```

Algorithm:

1. Convert the requested prospect-date range to UTC bounds, then to the set of Dhaka dates it touches (± 1 day).
2. For each Dhaka date: windows = rules for its ISO weekday; remove `off` overrides; add `extra` overrides. Clip each window to `[earliest, latestStart + duration]`.
3. Step through each window by `intervalMin`: candidate start `s` (Dhaka wall time → UTC via `DateTime.fromISO(date + 'T' + time, { zone: 'Asia/Dhaka' })`).
4. Reject if: `s < now + minNotice`; `s > now + maxDaysAhead`; `[s, s + duration + bufferAfter)` overlaps any `busy`; Dhaka date already has `maxCallsPerDay`; `s` inside sleep window.
5. Convert surviving starts to the prospect tz; group by prospect-local date; label `HH:mm` in prospect tz and `HH:mm` Dhaka for the small secondary label.
6. Return only dates within the requested prospect range.

Asia/Dhaka has no DST; prospect zones do. All conversion is via Luxon with IANA names — never offsets.

## 4. Booking creation (race-safe)

```ts
await db.transaction(async tx => {
  const dhakaDate = start.setZone('Asia/Dhaka').toISODate();
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${'book:' + dhakaDate}))`);   // serialises max-calls/day
  const valid = isSlotStillValid(...);           // recompute with fresh busy data inside tx
  if (!valid) throw new AppError('SLOT_TAKEN', 'That time was just taken. Please pick another.');
  await tx.insert(bookings).values({...});      // EXCLUDE constraint is the final guard → 23P01 → SLOT_TAKEN
  await tx.insert(reminders).values([{ kind: 'h24', dueAt: start - 24h }, { kind: 'h1', dueAt: start - 1h }].filter(r => r.dueAt > now));
  await stopEnrollmentsAndMovePipeline(tx, leadId);
  await tx.insert(outbox).values([{ queue: 'booking', jobName: 'confirm', ... }, { queue: 'notify', ... }]);
});
```

Postgres error `23P01` (exclusion_violation) maps to HTTP 409 `SLOT_TAKEN` with fresh slots in the body.

## 5. Attribution tokens

- In replies: `https://go.example.com/book/audit-call?t=<jwt>`.
- JWT HS256 (`BOOKING_TOKEN_SECRET`): `{ lid: leadId, cid: campaignId, thid: threadId, vid: variantId, jti, exp: now + 30 d }`.
- Page pre-fills name, email, company, website from the lead. Prospect can change them.
- On booking: link lead/campaign/thread, stop all enrollments for the lead, deal → `call_booked`, event `booking.created` with campaign/variant ids.
- Tokenless booking works: lead matched by email (case-insensitive) or created with `source='inbound_booking'`.

## 6. Public page `/book/[slug]`

- Server-rendered, mobile-first, < 100 KB JS. No third-party scripts. No login.
- Header: the owner's photo, name, meeting name, duration, location type, description.
- Timezone: auto-detected `Intl.DateTimeFormat().resolvedOptions().timeZone`, changeable via searchable select.
- Calendar: next 14 days, days without slots disabled; slots as buttons in prospect tz with small "21:30 Dhaka".
- Form: name, email, company, website, configured questions (≤ 3), consent note: "the owner will use these details to prepare for the call and email you about it." Honeypot field `company_url_hp` (hidden), submit time ≥ 3 s, disposable-domain check (`disposable-email-domains`) → soft block with message.
- Success page: date/time in prospect tz, Add to calendar (.ics download + Google Calendar link), manage link.

## 7. Notifications

Transactional email for booking only, via **Resend** (env `RESEND_API_KEY`) from `bookings@go.example.com` (subdomain with its own SPF/DKIM). Never used for cold outreach.

| Event | To prospect | To the owner |
|---|---|---|
| Booked | Confirmation + `.ics` (METHOD:REQUEST) + manage link | Telegram (money) + email with audit summary + lead link |
| Rescheduled | Updated `.ics` (same UID, SEQUENCE+1) | Telegram |
| Cancelled | `.ics` METHOD:CANCEL | Telegram |
| 24 h before | Reminder with time in their tz + meeting link | — |
| 1 h before | Short reminder | Telegram (outside sleep window) |

`.ics` (via `ics` package): `UID = booking.id@example.com`, `DTSTART/DTEND` in UTC (`Z`), `ORGANIZER;CN=MailNex Owner`, `ATTENDEE;CN=<name>;RSVP=TRUE:mailto:<email>`, `LOCATION` = meeting link, `DESCRIPTION` includes manage link.

## 8. Reschedule / cancel

`/book/manage/[token]` (JWT with booking id + jti matching `bookings.token_jti`, exp = booking start + 1 d).

- Reschedule: shows slots (excluding its own current range from `busy`), creates new time in the same row (status `rescheduled`, new starts_at), new reminders, new `.ics` SEQUENCE.
- Cancel: reason (optional) → `cancelled`, reminders deleted, the owner alerted, pipeline back to `qualified`, task "Follow up cancelled call" +2 d.
- Allowed until 2 h before start; after that show "Reply to my email and I'll sort it".

## 9. External busy (Google Calendar)

`ical-sync` every 10 min: fetch `owner_profile.calendar_ical_url_enc` (decrypt), parse with `node-ical`, expand recurrences for the next 15 days (`rrule`), skip events marked transparent/free, replace `external_busy` rows in one transaction. Failure → keep last good data, notify info once per day.

## 10. the owner's views

- Calendar: list + week view in Dhaka time, each booking showing prospect local time too.
- Booking detail = prep screen: lead card, audit top 3 findings, audit page link, thread, answers to questions, notes, outcome buttons (attended / no-show) → deal stage + tasks.
- `GET /api/calendar.ics?k=<CALENDAR_FEED_KEY>` — subscribe on phone.

## 11. Private audit page `/a/[token]`

Purpose: the proof that turns a "sure, send it" into a booked call.

- Token: JWT `{ ap: auditPageId, jti }`, exp 45 days. Expired → friendly page with "Reply to my email and I'll refresh it".
- Content is a **snapshot** (`audit_pages.content`) taken at creation so the page never changes under the prospect.
- Headers: `X-Robots-Tag: noindex, nofollow`, `Cache-Control: private, no-store`, CSP `default-src 'self'; img-src 'self' data:; frame-src https://www.loom.com`.
- No analytics scripts. Server counts views (`view_count`, `first_viewed_at`); first view → Telegram "🔥 <store> opened their findings" (respecting quiet hours).

Layout:

1. Title: "3 things I found on <store_name>" · date of audit · "Prepared by MailNex Owner".
2. For each finding (max 3): plain headline (`safe_phrasing`), "What I saw" (evidence: event list table showing which events fired / didn't, PSI numbers with "field data from real visitors" or "lab test" label, cropped screenshot), "Why it matters" (`likely_cost_line`), "How I'd fix it" (`fix_line`).
3. Optional Loom embed (if `loom_url`).
4. Offer box: Tracking Fix Sprint — scope bullets, timeline, price (A/B per lead bucket), "Fixed price, no retainer required".
5. Embedded booking widget (same component as `/book`, token pre-attached).
6. Footer: the owner's identity, address, "Not interested? Reply 'stop'".

Creation: on `asks_for_findings`/`interested` (or step 3 send), `createAuditPage(leadId)` re-audits if audit older than 7 days, snapshots content, mints token.
