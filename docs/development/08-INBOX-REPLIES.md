# 08 — Inbox, Reply Handling, Alerts, Night-shift

## 1. Reply sync

- ImapFlow per mailbox. Folders: `INBOX` and `[Gmail]/Spam` (replies can land in spam).
- Per-folder state stored in `mailboxes.imap_state jsonb`: `{ "INBOX": {"uidValidity": 123, "lastUid": 4567}, "[Gmail]/Spam": {...} }`. UIDVALIDITY change → resync last 7 days by date, dedupe on `(mailbox_id, rfc_message_id)`.
- Mode: IMAP IDLE on INBOX for near-real-time, plus `reply-sync` repeat every 2 min as a safety net (and for Spam).
- For each new message: store raw `.eml` (gz) at `data/mail/<mailboxId>/<yyyy>/<uid>.eml.gz`, parse with `mailparser`, strip quoted text with `email-reply-parser`, store `body_text` (new part only, ≤ 20 KB).
- Attachments: list names/sizes only; never download or open.
- Only messages **not** sent by the mailbox itself; skip if `From` = mailbox address.

## 2. Threading

In order, first match wins:

1. `In-Reply-To` or any `References` ID matches an outbound `messages.rfc_message_id` → that thread.
2. `From` address = a lead with an enrollment on this mailbox within 60 days → that lead's thread.
3. DSN: parse `Original-Recipient`/`Final-Recipient` and embedded original `Message-ID` → thread.
4. `From` domain = a lead's company domain (colleague replying) → thread, flag `from_colleague=true`.
5. Else → thread with `lead_id=NULL` in "Other" (visible in Inbox, never lost).

In the same transaction as storing an inbound message matched to a lead: stop that lead's active enrollments (status `replied`), cancel queued outbound for them, `events: reply.received`. **Exception:** class later resolved as `out_of_office` or `auto_reply` re-activates (see §4).

## 3. Classification pipeline

```text
inbound stored → rule classifier (06 §4) → if no rule hit → AI classify (cheap tier)
→ reply_classifications row → reply-action job
```

Confidence threshold for automated actions: `0.85` (setting). Below → class stored, `needs_owner=true`, no auto-send, alert per class.

## 4. Auto-actions matrix

`D` = day rules (outside sleep window), `N` = night rules (inside sleep window). "Approved template" = a `reply_templates` setting the owner approved once.

| Class | Enrollment | Lead / pipeline | Outbound reply | Alert |
|---|---|---|---|---|
| `unsubscribe` | stop all | suppress email (immutable) | none (no "sorry to see you go") | digest |
| `complaint` | stop all, pause campaign if 2 in 7 d | suppress email + domain | none | **danger** now |
| `bounce` | stop | per 07 §3 | none | digest |
| `out_of_office` | `paused_ooo` until return_date + 2 d (default +7 d if no date) | — | none | none |
| `auto_reply` | re-activate (ignore) | — | none | none |
| `negative` | stop | status `lost`, suppress (`do_not_contact`) | none | digest |
| `not_now` | stop | `nurture`, task at stated date (default +90 d) | D/N: none | digest |
| `wrong_person` | stop | if referral email: create lead (source `referral`), **not auto-enrolled** | D: draft referral thank-you → review; N: same | digest |
| `asks_for_findings` | stop | `replied` → deal `qualified`; create audit page | conf ≥ 0.85: approved template with audit page + booking link, after 8–25 min random delay (D and N) | **money** now (D) / digest top (N) |
| `interested` | stop | deal `qualified`; audit page | D: draft, one-tap approve, alert. N: approved template (findings + booking) if conf ≥ 0.85 | **money** |
| `meeting_ready` | stop | deal `qualified` | approved template with booking link (D and N), conf ≥ 0.85 | **money** |
| `question`, `objection_*` | stop | deal `replied` | draft only, `needs_owner` | **money** (D) / digest top (N) |
| any with `mentions_price` or `mentions_legal` | stop | — | **never auto**; draft only | money / danger |
| `other` | stop | — | none | digest |

All auto-sent replies pass the same final gate (suppression, kill switch) and are sent in-thread from the sticky mailbox, outside caps (replies don't count toward cold caps but are logged).

## 5. Night-shift (`core/nightshift.ts`)

```ts
export function isNight(now: DateTime, sleep = { start: '01:00', end: '09:00' }, tz = 'Asia/Dhaka') {
  const t = now.setZone(tz).toFormat('HH:mm');
  return sleep.start < sleep.end ? (t >= sleep.start && t < sleep.end) : (t >= sleep.start || t < sleep.end);
}
```

- Telegram quiet hours = sleep window: only `danger` alerts of kind `worker_dead`, `sending_paused_safety`, `complaint` go out; everything else queues for the digest.
- Night auto-replies use only approved templates; the template set is versioned and shown in Settings.

## 6. Alerts (Telegram)

Bot via `TELEGRAM_BOT_TOKEN`; chat id stored in owner profile (set by sending `/start` to the bot, which replies with the chat id to paste in Settings).

Formats (plain text, no lead email address in the message body — link to dashboard instead):

```text
💰 Positive reply — Glow Studio Ltd (glowstudio.co.uk)
Class: asks_for_findings (0.93) · Campaign: UK beauty tracking
Auto-sent: findings + booking link (Dhaka 14:12)
Open: https://app.<domain>/inbox/t/<threadId>
```

```text
⚠️ Sending paused — campaign "UK beauty tracking"
Reason: bounce 3.4% over last 100 sends (threshold 3%)
Fix: check list "Storeleads Dec" quality; 9 invalid in last batch
```

Rate: at most 1 message per thread per 30 min; danger alerts de-duplicated per kind per 6 h.

## 7. Morning digest (09:30 Asia/Dhaka)

Sent to Telegram (short) + shown on Today screen (full):

1. Overnight: positives (count, auto-replied count), bookings made, calls today with local times.
2. Waiting for the owner: pinned positives/questions, review queue count by type, legal-form reviews.
3. Yesterday's funnel: sends, bounces %, replies, positives, booked.
4. Health: mailboxes by state, any paused campaigns with reason.
5. What automation did: top 10 `automation_actions` grouped by action.

## 8. Inbox UI requirements

- Left: thread list with class chip, confidence, campaign, mailbox, age, SLA timer (time since inbound for positives).
- Middle: thread messages (inbound new text emphasised, quoted text collapsed).
- Right: lead card (score + reasons), audit top 3 findings, audit page link + view count, booking status, pipeline stage.
- Composer: AI draft prefilled, buttons "Insert booking link", "Insert findings page", "Send" (runs gates), "Snooze", "Change class".
- Keyboard: `j/k` navigate, `e` approve & send draft, `c` change class, `s` snooze.
