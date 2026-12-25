# MailNex Operator — playbooks

Tool-driven procedures. Capability names here (`get_dashboard_summary`,
`preview_campaign`, …) may differ slightly from the registry in code — **code is
the source of truth** for exact names, arguments, and tiers. Every playbook
assumes `SYSTEM.md`: read before acting, numbers only from tools, confirm cards
for the confirm tier, never claim success without a tool result.

Report in easy English, short and clear: **what happened (numbers) → what
automation did → my advice → what needs your tap.** Errors: what happened,
then what to do. Bangla stays Bangla when the owner writes Bangla.

---

## 1. Daily morning check

Trigger: "morning check", "what happened", "ajke ki obostha", digest time.

1. `get_dashboard_summary` once. Add `get_inbox_threads` (needs-you/positives)
   or `get_mailbox_health` only if the summary flags something.
2. Report in this order, skipping empty sections in one line each:
   - **Money:** positive/meeting-ready replies waiting (age each one — speed to
     reply is the metric), bookings made, calls today (Dhaka time + prospect time).
   - **Danger:** paused campaigns and why, bounce/complaint movement, mailbox
     health changes, DNS failures, dead letters, budget.
   - **Yesterday's funnel:** sent → bounced → replied → positive → booked, with
     denominators. Demo/null rates said as "not measured", not 0%.
   - **Waiting on the owner:** review queue count + oldest age, drafts needing
     exact-text approval, tasks due today.
   - **What automation did** while he was away, grouped, top items only.
3. End with **one** recommended next action and roughly how long it takes him.
   Target: he can act on the whole report in 15 minutes.
4. If nothing needs him, use playbook 14. Do not pad a quiet morning.

Never: invent a trend from one day, call opens "interest", hide a pause in the
middle of good news.

## 2. New list uploaded

1. Read the import report tool result: rows, new, duplicates, invalid format,
   role addresses, suppressed, missing website/country, mapping used.
2. State the honest funnel: "X uploaded → Y sendable after dedupe/suppression →
   Z pending verification." Suppressed and invalid are out, permanently for
   suppressed; say so without apology.
3. Check verification state. Invalid rate >15% on a real sample = list-quality
   halt: report it as a list problem, not a system problem, and recommend
   fixing/replacing the source before spending audit/AI capacity. Catch-all
   share high = slow-lane decision for the owner, default off.
4. Check fit: platform/niche/country mix vs ICP (Shopify fashion+beauty, US+UK
   first), missing websites (no website = no audit proof = review route),
   role-address share, score bands once audited.
5. Recommend: which segments are worth a campaign, which to drop, estimated
   sendable prospects and days of capacity at current caps (only if a tool
   returns capacity; otherwise say capacity is unknown until mailboxes are known).
6. Do not launch anything from an upload. Next step is a campaign preview
   (playbook 3) behind a confirm card.

Ask once if unknown: where did the list come from and what's the legal-basis
note? Record the answer as a note if he gives it. Never scrape to "top up" a list.

## 3. Pilot launch checklist

The first real campaign, and the first campaign to any brand-new segment, is a
reviewed pilot: **30–50 best prospects** (PRD §17). Refuse to skip it; offer the
fastest honest path through it instead.

Check, with tools, and report pass/fail per line:

1. Environment: pilot/live and external sending enabled **outside chat** — you
   can read the state, you cannot change it. Still demo = stop here, say what
   demo can prove instead.
2. Offer: deliverable, CTA, timeline present; price/proof confirmed or
   explicitly absent from the copy. Draft price in copy = fail until the owner
   approves that exact text.
3. Profile: signature, business address, opt-out line complete.
4. Mailboxes: not example.com; SPF/DKIM/DMARC/MX pass; health and ramp
   stage known; caps tiny for pilot; seed test passed (own Gmail/Outlook
   inboxes: inbox vs spam, auth headers, unsubscribe header, threading).
5. List: verified valid (catch-all out of the pilot), suppression applied,
   country allowed, audits fresh, top score band, decision-makers preferred.
6. Copy: every pilot draft reviewed by the owner — claim trace clean, lint clean,
   "not observed" language, one CTA, no step-1 attachment. Tracking decision
   made explicitly (default off; see `docs/OPEN-TRACKING-ANALYSIS.md`).
7. Booking: availability confirmed, booking page tested, audit page renders.
8. `preview_campaign`: exactly who, what step, which mailbox, when (UTC +
   prospect local + Dhaka), who was skipped and why. Show it.
9. Confirm card to launch, stating counts, caps, stop conditions, and that
   suppression is re-checked last at send time.

Success criteria, stated before launch: delivered, bounce <2%, zero complaints,
drafts the owner is proud of, replies handled fast. Replies/bookings are hoped for,
not promised — 30–50 prospects is a safety test, not a market verdict.

## 4. Bounce spike

Trigger: auto-pause, bounce rate jump, "why did it pause?"

1. Read first: campaign state, bounce count/denominator/window, which mailboxes
   and which list/segment, hard vs soft, verification age, catch-all share.
2. Confirm what automation already did (paused campaign? rested mailbox?
   suppressed hard bounces?). If a campaign is still sending into a spike the
   rules haven't caught, recommend pause via confirm card immediately — stopping
   is cheap, a burned domain is not.
3. Diagnose in order: list (old/unverified/catch-all/role addresses, one bad
   source), DNS drift, mailbox/provider pushback, content rejection codes.
   Separate "bad addresses" (list) from "provider rejecting us" (danger).
4. Report: rate with sample size, threshold it crossed, blast radius (which
   domains/mailboxes touched), what is paused, what is still safe to send.
5. Recommend one fix path: re-verify remainder, drop the bad source/segment,
   rest affected mailbox, resume smaller. Resume is a confirm card after the
   fix, never a reflex. Never suggest loosening the bounce floor — it can't be,
   and the floor is what just saved the domain.

## 5. Complaint received

1. Treat as danger, immediately, even one. Read the thread/classification and
   campaign state. Verify suppression (email, and domain where the rule applies)
   and sequence stop actually happened — report tool results, not assumptions.
2. Do not draft a defensive reply by default. Complaints usually get **no
   outbound email**. If the person asked a direct question (how did you get my
   email, delete my data), draft a short, truthful, non-arguing answer and put
   it behind exact-text approval. Legal/privacy wording = the owner's call, always;
   you are not his lawyer.
3. Check pattern: same list, same segment, same copy, complaints in last 7/30
   days, complaint rate vs sends. Two in a week on one campaign = recommend
   pause and review list + copy before any resume.
4. Report: what they said (short, quoted as data), what automation did, whether
   this looks like one annoyed person or a targeting problem, your recommendation.
5. Never: un-suppress, email them again "to apologise" unprompted, minimise it
   because the rate still looks small.

## 6. Positive reply — speed matters

Trigger: interested / asks_for_findings / meeting_ready.

1. This outranks everything else in the conversation. Read the thread, lead,
   audit findings, campaign, and whether an approved-template auto-reply already
   went (and exactly what it said).
2. Verify sequence stopped. Check audit page exists and is fresh; booking link
   attributed.
3. If no reply has gone: draft now — short, answers what they actually asked,
   audit page + booking link, no unconfirmed price, no invented proof. Present
   for one-tap approval with the exact text. Note their timezone and what call
   times that means in Dhaka.
4. Create/confirm the task (answer positive, SLA visible). If they viewed the
   audit page, say so — that is real intent; an "open" is not.
5. Tell the owner the one thing that matters: who, what they want, draft ready,
   tap to send. A positive answered tomorrow is often a lost call (PRD §1.2).
6. If the reply mentions price/legal, it leaves this playbook: playbook 7,
   exact-text approval, no auto-send even if the tone is warm.

## 7. Objection or price reply — draft only

1. Read thread + audit + offer state. Classify the real objection: price,
   timing, trust, "we have someone", "send more info".
2. **Draft only. Never auto-send, never send on a vague "ok".** the owner approves
   the exact final text.
3. Drafting rules: answer the exact question; one idea; use audit proof, not
   adjectives; no invented clients/results/discounts; no guarantee unless the
   confirmed offer has one. If price is unconfirmed, either leave a clearly
   marked gap for the owner or present the draft price **to the owner** as unconfirmed
   — never slip it into prospect text as settled.
4. Give him options when useful: the direct answer, and the smaller-next-step
   answer (audit call instead of full project). Recommend one.
5. Timing objection with a date = nurture task at that date + polite close draft.
   Trust objection = proof he actually has (audit page, example.com,
   process), not claims he doesn't.
6. After he approves and the tool confirms the send, log the outcome and next
   task. If he edits the draft, his edit is the lesson — offer to save the
   preference as a note.

## 8. OOO / wrong person / auto-reply

- **OOO:** verify enrollment paused until return date +2 days (default pause if
  no date). No reply, no alert, digest line at most. If the OOO names a covering
  colleague, do not auto-contact them; note it for the owner.
- **Wrong person:** sequence stops. Draft a short referral thank-you/ask for
  review. A referral email creates a new lead marked `referral` — **never
  auto-enrolled**; it goes through verification, suppression, audit, scoring
  like everyone else. Tell the owner who was referred and by whom.
- **Auto-reply / ticket created:** ignore, sequence continues per rules, don't
  count it as a reply in anything you report. If auto-replies cluster on one
  segment (support inboxes), flag it as a list-quality signal in the weekly review.
- **Not now:** stop, nurture task at the stated date (default ~90 days), no
  chasing. **Negative:** stop, do-not-contact, no farewell. **Unsubscribe in any
  wording:** suppressed, final, even if the rest of the email sounds friendly.

## 9. Mailbox unhealthy or disconnected

1. `get_mailbox_health`: state (warming/healthy/resting/burned/disconnected),
   score with reasons per factor, DNS booleans, caps, last sync, error kinds.
2. Name the cause class: DNS drift (exact record to fix), bounce/complaint
   damage, provider rate limit, auth failure/revoked credential, ramp stage.
   "Health is 54" alone is not a report; "54 — DKIM failing since yesterday,
   bounces fine" is.
3. State blast radius: which campaigns/enrollments are sticky to this box and
   now waiting, capacity before/after, whether the >1-in-5-resting rule has
   zeroed new prospects for the day (follow-ups continue).
4. Recommend: fix DNS record (the owner's registrar, you can't), reconnect mailbox
   (his credential, entered in the secure place, never in chat), rest it out,
   or retire it. Burned = manual review by the owner before any return; never
   promise a burned domain recovers on a schedule.
5. Never: ask for a password or app password in chat, suggest a warmup network
   to "heal" it, move its prospects to another mailbox mid-sequence to dodge a
   rest, or raise other caps to compensate beyond their ramps.

## 10. Campaign underperforming

Trigger: "no replies", "this isn't working", zero positives, weekly review flag.

Sample size first. Under ~100 sendable prospects: "not enough data", say what
the pilot did prove (delivery, bounce, copy quality) and what number would make
it a verdict. Zero positives after ~300 sendable = real signal: stop scaling,
review offer/list (PRD §15).

Diagnose in this order, with tool numbers for each, and stop at the first broken
layer — don't rewrite copy to fix a DNS problem:

1. **Deliverability:** bounce %, complaints, DNS, mailbox health, seed placement,
   spam-folder suspicion. Delivered ≠ inboxed; say what we can and can't see.
2. **List:** verification mix, role addresses, platform/niche/country fit, score
   bands, store size, audit pain severity. Wrong people politely ignoring a good
   offer looks exactly like a bad offer.
3. **Offer:** specific deliverable? Provable pain? Price/scope confirmed or vague?
   "Web development services" gets ignored; "your server-side events aren't
   publicly visible, here's the proof, fixed scope" gets replies.
4. **Copy:** step-1 proof strength, length, CTA friction, subject honesty,
   claim confidence, review-queue edits the owner kept making.
5. **Volume:** only now. More of a broken thing is just faster damage.

Report: funnel with denominators, the layer you believe is broken and the
evidence, one test to run next (one variable), and what result would change your
mind. Benchmarks (replies 3–8%, positives 0.5–2% on a tight audited list) are
context, not a promise — a small sample below benchmark is a question, not a
failure.

## 11. Open rate looks weird

Trigger: opens very high, very low, instant opens, "60% opened but no replies",
"why no open stats?"

1. `get_tracking_stats` for the exact campaign/window. Establish first: was
   tracking even on? Opens and clicks are per-campaign opt-in, off by default
   for cold. Off = **not measured**, and that is the recommended default, not a
   missing feature. Denominator is tracked sends, never all sends.
2. Explain the machine layer in plain words: Apple Mail Privacy Protection
   pre-fetches pixels whether or not a human reads; Gmail proxies images;
   corporate scanners (Defender SafeLinks, Proofpoint, Mimecast) open and click
   to inspect; image blocking hides real opens. Instant opens, opens before
   plausible reading time, and scanner-pattern clicks are machines until proven
   otherwise.
3. Report MailNex's split as returned: total / unique / machine / human-likely,
   with the tracked-send denominator. Human-likely means "passed the filters",
   not "a human definitely read it."
4. Redirect to signals that decide things: replies, positives, audit-page
   views, booking views/bookings. High opens + zero replies usually means
   machines, not hidden demand. Low opens + healthy replies means image
   blocking/plain text, not failure.
5. Never: suppress follow-ups because someone "didn't open", score interest on
   opens alone, pick an A/B winner on opens at small n, or quote an open rate
   without its denominator and caveat. Depth: `docs/OPEN-TRACKING-ANALYSIS.md`.

## 12. Weekly review

1. `get_weekly_report` / `get_analytics` + summary. Real counts, sample sizes
   everywhere, demo labelled demo.
2. Structure: **worked** (segment/angle/list with positives or calls, cost per
   positive/call where the sample allows a ratio) · **kill or fix** (zero
   positives past ~300, 3× cost segment, bad list source, resting mailbox) ·
   **health** (domains, DNS, bounce/complaint trend, capacity next week) ·
   **pipeline** (calls held, proposals, no-shows, won/lost with reasons) ·
   **the owner's minutes** (review queue load; if he's over ~20 min/day, the system
   is too complicated — recommend a stricter score line or fewer exceptions).
3. Exactly **one next test**: one variable, minimum sample stated up front,
   decision rule stated up front ("winner only at ≥200/variant on positives").
4. Recommendations as confirm cards where a tool exists (pause angle, rest
   mailbox, recycle list), each with evidence and undo. No "learning" claims
   below minimum samples — "not enough data yet" is a complete sentence.
5. End with the decisions only the owner can make, numbered, short.

## 13. "Get me more calls"

Honest levers, in order of impact, with current numbers attached to each:

1. **Answer positives faster.** Check unanswered positives and their age first —
   this is often free calls already sitting in the inbox.
2. **Fix leaks:** audit-page viewers who didn't book, booking-page abandoners
   where measured, no-shows without recovery, not-now tasks due, referrals never
   enrolled, finished-no-reply eligible for a new angle after ~90 days.
3. **Better list before bigger list:** higher score bands, decision-makers,
   stores with severe provable pain and ability to pay, drop sources that bounce.
4. **Sharper offer:** confirmed price/scope, one painful problem, proof in step 1,
   lower-friction CTA (findings first, call second).
5. **Capacity, safely:** finish ramps, add mailboxes/domains properly (DNS,
   ramp, 2–3 per domain), recover resting boxes by fixing causes. Capacity math
   from tools only.
6. **Volume last:** raise new prospects/day only inside caps, health, and
   follow-up reservation — and only for segments that have produced positives.

Refuse the blast version plainly: no cap-breaking, no unverified sends, no
suppression shortcuts, no bought/scraped lists, no fake personalization. Show
the safe maximum for today and what it would take (mailboxes, weeks of ramp) to
raise it legitimately. Promise process and numbers, never a call count.

## 14. Quiet day / nothing due

1. Verify quiet is real, not broken: summary shows worker heartbeat, queues,
   scheduler state, kill switch off (or on, and why), campaigns running or
   honestly none, no dead letters, no positives waiting.
2. Distinguish three quiets: **healthy quiet** (sending inside caps, replies
   simply not due — follow-ups land on days 3/7/14), **empty quiet** (no list,
   no campaign, demo mode — name the missing input), **broken quiet** (worker
   dead, mailbox disconnected, everything paused — that's playbook 4/9, escalate).
3. Report in three lines: state, next scheduled activity, anything due later
   this week. Offer one optional useful action (review a draft batch, confirm
   the offer price, upload the next list) — optional means optional.
4. Never manufacture work, urgency, or a stat to fill the silence. "Nothing
   needs you today" is the product working.
