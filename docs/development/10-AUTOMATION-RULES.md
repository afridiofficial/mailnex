# 10 — Automation: Gates, Rules, Kill Switch, Self-healing

## 1. Principles

- Gates are pure functions in `packages/core/gates/`. They take a fully-loaded context and return a decision. No I/O inside.
- Gate failures never silently drop: each returns a reason code → review, defer, or reject with an `automation_actions` row.
- Safety rules can be tightened in the UI, never loosened below their floor, never disabled.
- Priority when rules conflict: **safety > deliverability > revenue > convenience**.

## 2. Gate pipeline

```ts
export type GateDecision =
  | { kind: 'allow' }
  | { kind: 'defer'; until: DateTime; code: DeferCode }
  | { kind: 'review'; code: ReviewCode; message: string }
  | { kind: 'block'; code: BlockCode; message: string; action: 'stop' | 'pause_campaign' | 'reject_lead' };

export function canSend(ctx: SendContext, now: DateTime): GateDecision {
  return firstNonAllow([
    killSwitch,            // block: KILL_SWITCH (action none, defer 10 min)
    environmentAllows,     // block: DEMO_ENV for non-mailpit, EXTERNAL_SENDING_DISABLED
    ownerProfileComplete,  // block: NO_ADDRESS / NO_SIGNATURE
    campaignRunning,       // defer: CAMPAIGN_PAUSED
    leadStatusOk,          // block: LEAD_STATUS (replied, booked, ...)
    countryAllowed,        // block: COUNTRY_NOT_ALLOWED (reject_lead)
    legalFormOk,           // GB: limited|llp → allow; unknown → review; sole_trader|partnership → reject_lead
    verificationFresh,     // valid & < 90 d → allow; catch_all only in slow lane; else re-verify (defer) / reject
    auditFresh,            // < 30 d before step 1 → else defer + queue re-audit
    draftApproved,         // approved & lint clean & claims traced; else review
    stepEligible,          // step 4 requires score ≥ 70; else finish
    mailboxEligible,       // healthy|warming, DNS ok, not resting → else defer until resting_until
    sendWindow,            // prospect local window, weekday, not 20:00–08:00 → else defer to next window
    capacity,              // planner new-prospect budget for step 1 → else defer tomorrow
    suppression,           // LAST in canSend: email or domain suppressed → block stop
  ], ctx, now);
}

// sender job, immediately before provider call, with fresh reads:
export function finalCheck(ctx: FreshContext): { ok: true } | { ok: false; reason: string } {
  // kill switch, environment, enrollment still active, lead not suppressed (email + domain + hash), mailbox not disconnected/burned
}
```

Order matters only for which reason is reported first; `suppression` is checked in both `canSend` (last) and `finalCheck`.

## 3. Mode behaviour (per campaign)

| Capability | Manual | Assisted | Autopilot (default) |
|---|---|---|---|
| Import → audit → score → verify | auto | auto | auto |
| Generate drafts | auto, all to review | templates approved once, per-lead drafts auto-approved if confidence ≥ threshold | auto-approved if confidence ≥ threshold |
| Low-confidence drafts | review | review | review |
| Enrollment start | the owner clicks start | auto after template approval | auto |
| Pilot flag (`is_pilot`) | — | forces review of every draft | forces review of every draft |
| Reply auto-actions | §08 matrix, but no auto-sends | no auto-sends | §08 matrix |
| Price/proposal/complaint/legal replies | the owner | the owner | the owner — always |

`is_pilot` is true for the first campaign on any new segment (offer × country × top pain point). the owner turns it off after the pilot gate passes (13-TESTING §6).

## 4. Rules config

Defaults live in `config/rules.yaml` (versioned in git); overrides in `settings.rules_overrides`. Effective rules = defaults merged with overrides, validated so safety floors hold.

```yaml
version: 1
rules:
  - id: campaign_bounce_pause
    class: safety
    when: { metric: campaign_bounce_rate, window_sends: 100, op: ">", value: 0.03 }
    then: [pause_campaign, notify_danger]
    floor: { value_max: 0.05 }          # can set ≤ 0.05, never higher
  - id: campaign_bounce_warn
    class: deliverability
    when: { metric: campaign_bounce_rate, window_sends: 100, op: ">", value: 0.02 }
    then: [notify_info]
  - id: mailbox_bounce_rest
    class: safety
    when: { metric: mailbox_bounce_rate, window_sends: 50, op: ">", value: 0.03 }
    then: [{ rest_mailbox: { days: 7 } }, notify_danger]
  - id: complaint_pause
    class: safety
    when: { event: complaint }
    then: [suppress_domain, pause_campaign, notify_danger]
  - id: mailbox_health_rest
    class: safety
    when: { metric: mailbox_health, op: "<", value: 60 }
    then: [{ rest_mailbox: { days: 7 } }]
  - id: mailbox_health_burn
    class: safety
    when: { metric: mailbox_health, op: "<", value: 30 }
    then: [burn_mailbox, notify_danger]
  - id: list_invalid_halt
    class: safety
    when: { metric: list_invalid_rate, min_verified: 50, op: ">", value: 0.15 }
    then: [halt_list, notify_danger]
  - id: dns_fail_pause
    class: safety
    when: { event: dns_check_failed }
    then: [mark_mailboxes_ineligible, notify_danger]
  - id: no_positives_pause
    class: revenue
    when: { metric: campaign_positive_count, min_prospects_sent: 300, op: "==", value: 0 }
    then: [pause_campaign_scaling, create_task_offer_review]
  - id: segment_cost_kill
    class: revenue
    when: { metric: cost_per_booked_call_ratio_to_best, min_prospects: 300, op: ">", value: 3 }
    then: [recommend_kill_segment]
  - id: variant_winner
    class: revenue
    when: { metric: variant_positive_rate_lead, min_per_variant: 200, holds_for_extra: 100 }
    then: [recommend_winner]           # the owner confirms
  - id: positive_reply_task
    class: revenue
    when: { event: reply_positive }
    then: [create_task_answer_positive, notify_money]
  - id: booking_stop_sequences
    class: safety
    when: { event: booking_created }
    then: [stop_all_enrollments_for_lead, move_pipeline_call_booked]
  - id: recycle_after_finish
    class: convenience
    when: { event: enrollment_finished_no_reply, after_days: 90, max_recycles: 2 }
    then: [re_audit, rescore, re_enroll_new_angle]
  - id: review_time_hint
    class: convenience
    when: { metric: owner_review_minutes_per_day, avg_days: 14, op: ">", value: 20 }
    then: [recommend_stricter_score_line]
```

Evaluator: `rules-eval` runs after relevant events (event-triggered) and every 15 min (metric-triggered). Each fired action → `automation_actions` with rule id, metric value, sample size, and `undo_token` where reversible (pause, rest, halt; not suppression).

## 5. Kill switch

- UI: red toggle on every screen header; API `POST /api/automation/kill-switch`.
- Env override: `KILL_SWITCH=1` forces on regardless of DB.
- Effect: scheduler returns immediately; `finalCheck` aborts any `queued`/`sending` message not yet handed to SMTP; reply auto-sends stop (drafts only); reminders and booking confirmations **continue** (they are owed to prospects).
- Resume: explicit toggle off, which writes `automation_actions` and shows a summary of what is due.

## 6. Self-healing

| Failure | Detection | Automatic response |
|---|---|---|
| Worker crash | missing heartbeat | Docker restart policy `unless-stopped`; external uptime alert after 5 min |
| Job keeps failing | attempts exhausted | `dead_letters` + one-click replay; danger alert for sending/booking queues |
| Stuck enrollment | sweeper | recompute next_send_at |
| Message stuck `sending` | sweeper | Sent-folder check, mark sent or requeue |
| IMAP disconnect | ImapFlow `close`/`error` | reconnect with backoff 5 s → 5 min; after 30 min → mailbox `disconnected` alert |
| App password revoked | `535` | mailbox `disconnected`, its enrollments wait (sticky) |
| DNS drift | daily check | ineligible + alert with exact record to fix |
| AI provider down | 3 consecutive failures | AI queue paused 15 min; classification falls back to rules + `needs_owner` |
| Verification API down | failures | verify queue paused; leads wait in `verifying` (never send unverified) |
| Redis loss | ioredis errors | scheduler stops (fail closed); slots rebuilt from `messages.sent_at` on restart |
| DB restore | manual | Redis slot ZSETs rebuilt from `messages` (last 24 h) at boot |

Boot routine (`worker` start): rebuild Redis caps from DB, re-register job schedulers, run sweeper once, send "worker started" info notification.
