# 04 — Workers, Queues, Scheduler

One `worker` process hosts all BullMQ consumers and job schedulers. Concurrency per queue below. Every job payload is validated with Zod on consume.

## 1. Queues

| Queue | Producer | Concurrency | Attempts / backoff | Repeat | Priority |
|---|---|---|---|---|---|
| `import` | API commit | 1 | 3 / exp 30s | — | 5 |
| `audit` | import, recycle, manual | 2 (Playwright heavy) | 3 / exp 2m | — | 8 |
| `score` | audit done | 4 | 3 / exp 10s | — | 6 |
| `verify` | score ≥ line | 4 (provider RPS limit) | 5 / exp 1m | — | 6 |
| `ai-write` | verify valid, campaign generate | 3 | 3 / exp 1m | — | 4 |
| `enroll` | draft approved | 2 | 3 / exp 10s | — | 4 |
| `scheduler` | job scheduler | 1 | 1 | every 60s | — |
| `sender` | scheduler | 2 (per-mailbox lock) | 4 / custom (see §5) | — | 2 (follow-up) / 3 (first) / 1 (replies) |
| `reply-sync` | job scheduler | 1 per mailbox | 5 / exp 1m | every 2m per mailbox | 1 |
| `classify` | reply-sync | 3 | 3 / exp 30s | — | 1 |
| `reply-action` | classify | 2 | 3 / exp 30s | — | 1 |
| `booking` | API | 2 | 5 / exp 30s | — | 1 |
| `reminders` | job scheduler | 1 | 3 | every 5m | 1 |
| `ical-sync` | job scheduler | 1 | 3 | every 10m | — |
| `notify` | many | 2 | 5 / exp 30s | — | 1 |
| `digest` | job scheduler | 1 | 3 | 09:30 Asia/Dhaka daily (`tz` option) | — |
| `health-check` | job scheduler | 1 | 3 | daily 08:00 Dhaka + on demand | — |
| `outbox-relay` | job scheduler | 1 | — | every 5s | — |
| `sweeper` | job scheduler | 1 | — | every 10m | — |
| `analytics-rollup` | job scheduler | 1 | 3 | every 15m | — |
| `retention` | job scheduler | 1 | 3 | daily 04:00 Dhaka | — |
| `backup` | job scheduler | 1 | 3 | daily 05:00 Dhaka | — |
| `heartbeat` | job scheduler | 1 | 1 | every 60s | — |

Failed after final attempt → `dead_letters` row + `notify(danger)` if queue ∈ {sender, reply-sync, booking, reminders}.

## 2. Job payloads (Zod)

```ts
// packages/shared/jobs.ts
export const ImportJob   = z.object({ importId: z.string().uuid() });
export const AuditJob    = z.object({ companyId: z.string().uuid(), reason: z.enum(['import','recycle','manual','presend']) });
export const ScoreJob    = z.object({ leadId: z.string().uuid() });
export const VerifyJob   = z.object({ leadId: z.string().uuid() });
export const AiWriteJob  = z.discriminatedUnion('task', [
  z.object({ task: z.literal('sequence'), campaignId: z.string().uuid() }),
  z.object({ task: z.literal('personalize'), leadId: z.string().uuid(), campaignId: z.string().uuid(), stepNo: z.number().int().min(1).max(4) }),
  z.object({ task: z.literal('reply_draft'), threadId: z.string().uuid() }),
]);
export const EnrollJob   = z.object({ leadId: z.string().uuid(), campaignId: z.string().uuid() });
export const SendJob     = z.object({ messageId: z.string().uuid() });   // message row pre-created
export const SyncJob     = z.object({ mailboxId: z.string().uuid() });
export const ClassifyJob = z.object({ messageId: z.string().uuid() });
export const ReplyActionJob = z.object({ classificationId: z.string().uuid() });
export const NotifyJob   = z.object({ notificationId: z.string().uuid() });
```

Job IDs = deterministic dedupe keys, e.g. `audit:${companyId}:${yyyymmdd}`, `send:${messageId}`, `classify:${messageId}`. BullMQ ignores duplicates with the same jobId.

## 3. Outbox pattern

Any DB transaction that must trigger a job inserts into `outbox` in the same transaction. `outbox-relay` (every 5 s) reads undispatched rows `FOR UPDATE SKIP LOCKED LIMIT 100`, adds the BullMQ job with `jobId = dedupe_key`, sets `dispatched_at`. Crash between add and update → re-add is a no-op due to jobId.

## 4. Scheduler algorithm (every 60 s)

```ts
// apps/worker/src/jobs/scheduler.ts  (logic lives in packages/core/schedule.ts)
async function tick(now: DateTime) {
  if (await settings.killSwitch()) return log('kill switch on');

  await db.transaction(async tx => {
    const due = await tx.execute(sql`
      SELECT e.*, c.mode, c.status AS campaign_status
      FROM enrollments e JOIN campaigns c ON c.id = e.campaign_id
      WHERE e.status = 'active' AND e.next_send_at <= ${now.toJSDate()}
        AND c.status = 'running'
      ORDER BY (e.current_step > 1) DESC,     -- follow-ups first
               e.next_send_at ASC
      LIMIT 50
      FOR UPDATE OF e SKIP LOCKED`);

    for (const enr of due) {
      const ctx = await loadSendContext(tx, enr);       // lead, company, mailbox, draft, suppression, settings
      const decision = core.gates.canSend(ctx, now);    // pure function, see 10-AUTOMATION-RULES
      if (decision.kind === 'defer') {                  // window closed, cap full, spacing
        await tx.update(enrollments).set({ nextSendAt: decision.until }).where(eq(enrollments.id, enr.id));
        continue;
      }
      if (decision.kind === 'block') {                  // suppression, invalid, paused mailbox, lint...
        await applyBlock(tx, enr, decision);            // stop/pause + automation_actions + maybe review
        continue;
      }
      // reserve a slot atomically in Redis (rolling 24h + spacing)
      const slot = await reserveMailboxSlot(enr.mailboxId, ctx.cap, ctx.minSpacingSec, now);
      if (!slot.ok) { await deferTo(tx, enr, slot.retryAt); continue; }

      const key = `${enr.id}:${enr.currentStep}:send`;
      const msgId = await tx.insert(messages).values({ ...buildOutbound(ctx), idempotencyKey: key, status: 'queued' })
        .onConflictDoNothing({ target: messages.idempotencyKey }).returning({ id: messages.id });
      if (!msgId.length) continue;                      // already queued earlier
      await tx.insert(outbox).values({ queue: 'sender', jobName: 'send', payload: { messageId: msgId[0].id }, dedupeKey: `send:${msgId[0].id}` });
      await tx.update(enrollments).set({ nextSendAt: null }).where(eq(enrollments.id, enr.id)); // sender sets next
    }
  });
}
```

### Redis slot reservation (Lua, atomic)

```lua
-- KEYS[1] = mbx:{id}:sends (ZSET of send timestamps ms)
-- ARGV: now_ms, cap, spacing_ms, window_ms(86400000), member
redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, ARGV[1] - ARGV[4])
local count = redis.call('ZCARD', KEYS[1])
if count >= tonumber(ARGV[2]) then
  local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')[2]
  return {0, oldest + ARGV[4]}                  -- retry when oldest drops out
end
local last = redis.call('ZREVRANGE', KEYS[1], 0, 0, 'WITHSCORES')[2]
if last and (ARGV[1] - last) < tonumber(ARGV[3]) then
  return {0, last + ARGV[3]}
end
redis.call('ZADD', KEYS[1], ARGV[1], ARGV[5])
redis.call('PEXPIRE', KEYS[1], ARGV[4] + 3600000)
return {1, 0}
```

Spacing gets ±25% jitter computed in TS before calling (`spacing * (0.75 + rand*0.5)`).

If a reservation is made but the send later fails permanently, the member is removed (`ZREM`) so capacity is returned.

### Computing `next_send_at`

`core/schedule.ts → nextSendAt(lead, campaign, step, from)`:

1. Base = `from + delay_days` (step 1: `from`).
2. Convert to prospect tz (`lead.timezone ?? countryDefaultTz(lead.country)`).
3. Move into the campaign send window on an allowed weekday; skip prospect public holidays if `holidays` enabled (`date-holidays` package).
4. Random offset inside window (seeded by lead id so it's stable across recomputes).
5. Never between 20:00 and 08:00 prospect local.
6. Return UTC.

Country default tz table: `GB→Europe/London`, `US→America/New_York` (override by state if `city`/`state` present via lookup), `IE→Europe/Dublin`, `AU→Australia/Sydney`.

## 5. Sender job

```ts
async function send(job: { messageId }) {
  const msg = await loadMessageForUpdate(job.messageId);       // SELECT ... FOR UPDATE
  if (msg.status === 'sent') return;                            // idempotent
  if (msg.status === 'sending' && msg.updatedAt > now - 10min) throw Retry;  // another worker?
  if (msg.status === 'sending') {                               // crashed mid-send earlier
    const found = await imap.findInSent(msg.mailboxId, msg.rfcMessageId);
    if (found) return markSent(msg, found.date);                // SMTP had accepted it
  }
  // FINAL GATE — suppression + kill switch + mailbox state re-checked here, last
  const final = await core.gates.finalCheck(await loadFresh(msg));
  if (!final.ok) return abortSend(msg, final.reason);

  await setStatus(msg, 'sending');
  const res = await providers.mail.get(msg.mailboxId).send(buildMime(msg));
  switch (res.kind) {
    case 'accepted':     await markSent(msg, res); await advanceEnrollment(msg); break;
    case 'hard_bounce':  await handleHardBounce(msg, res); break;        // suppress + stop
    case 'temp_fail':    await setStatus(msg,'queued'); throw new RetryLater(res.retryAfter ?? 15*60);
    case 'rate_limited': await restMailbox(msg.mailboxId, '24h', res); await defer(msg, '24h'); break;  // same mailbox only (sticky)
    case 'auth_error':   await disconnectMailbox(msg.mailboxId, res); await defer(msg, 'until reconnect'); break;
    case 'content_rejected': await pauseCampaign(msg.campaignId, 'content rejected by provider', res); break;
  }
}
```

Sticky mailbox: a rate-limited mailbox does **not** hand its enrollments to another mailbox (thread continuity). Enrollments wait.

`advanceEnrollment`: if more steps and lead score qualifies → `current_step++`, `next_send_at = nextSendAt(...)`, queue `ai-write personalize` for the next step if the draft does not exist yet (drafts for steps 2–4 are generated 24h before due, not at enrollment, so they can use fresh state). Else `status='finished'`, lead `finished`.

## 6. Stop-on-reply race guarantee

Requirement: a reply must stop the sequence before the next scheduler tick can send.

- `reply-sync` → on matching inbound message, in one transaction: insert message, `UPDATE enrollments SET status='replied' WHERE lead_id=$1 AND status IN ('active','paused_ooo')`, delete any `queued` outbound messages for that enrollment (status → `failed`, reason `stopped_by_reply`).
- `sender.finalCheck` re-reads enrollment status with `FOR UPDATE` — a reply committed a millisecond earlier blocks the send.
- Remaining gap (reply arrives at the mailbox but not yet synced) is bounded by sync interval (2 min) and is accepted; follow-ups are ≥ 3 days apart, so the window is tiny.

## 7. Sweeper (every 10 min)

- Enrollments `active` with `next_send_at IS NULL` and no queued message for > 30 min → recompute `next_send_at`.
- Messages `sending` for > 15 min → run Sent-folder check, then mark `sent` or back to `queued`.
- Audits `running` for > 20 min → `failed`, retry once.
- Leads `verifying` > 1 h → requeue verify.
- Paused-OOO enrollments with `paused_until <= now` → `active`.
- Writes one `automation_actions` row per fix.

## 8. Heartbeat and dead worker

`heartbeat` writes `worker:heartbeat` in Redis (TTL 180 s) and GETs `UPTIME_PING_URL`. The external uptime service alerts Telegram if no ping for 5 min. `/health` reports the Redis key age.
