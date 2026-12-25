---
title: "Troubleshooting"
slug: "troubleshooting"
category: "Operations"
summary: "Nothing sending, bounces, red DNS, a disconnected mailbox, AI errors: check in this order before changing anything."
summary_bn: "কিছু পাঠানো হচ্ছে না, বাউন্স, লাল DNS, ডিসকানেক্টেড মেইলবক্স, AI এরর — কিছু বদলানোর আগে এই ক্রমে যাচাই করুন।"
keywords: ["troubleshooting", "not sending", "bounces", "dns red", "disconnected", "ai error", "kill switch", "blocked"]
updated: "2026-12-11"
---

# Troubleshooting

First rule: **"not sending" is usually a gate working.** MailNex would rather send nothing than burn a domain, so read the reason before touching a setting. **Work → Today** names blocked sends in plain words, and the Agent answers "Why were emails blocked?" from the same records. **System → Ops & audit** has the audit log and errors when you need the trail.

## Nothing is sending

Check in this order:

1. **Mode.** Demo mode sends to Mailpit only — that is correct behaviour, not a fault. Real sending needs the environment, the external-sending setting and green DNS to agree.
2. **Kill switch** on Today. Someone (probably you, tired) may have paused everything. Booking reminders still go; cold does not.
3. **Campaign state.** Draft, paused or archived campaigns do not send. A blocked launch shows its reasons in the checklist.
4. **The clock.** Sends follow the prospect's business hours. At 10 a.m. in Dhaka, Texas is asleep and London is barely awake. The campaign preview in **Campaigns** shows who is planned when, in UTC, prospect local and Dhaka time, plus who was skipped and why.
5. **Caps and capacity.** Rolling 24-hour caps, follow-ups reserved first, ramp limits. Capacity can honestly read 0 new prospects when too many mailboxes are disconnected — that rule is protecting the rest.
6. **Eligibility.** Unverified, invalid, suppressed, low-confidence drafts waiting in the Review queue, audits expired. The preview's skipped reasons name it per prospect.
7. **The worker.** On your PC: `docker compose ps`, then `docker compose logs --tail 100 api worker`. A restarting container usually says why in plain text.

## Bounces are climbing

Stop and diagnose; do not "send through it". A cluster from one list = list quality or verification skipped. A cluster from one mailbox = DNS or provider trouble. Hard bounces suppress automatically and a hot campaign pauses itself — let it stay paused until you know which of those it was. Check **Learn → Deliverability lab** for DNS snapshots (did a record change?), blocklists for your own domain, and seed-test before resuming. Catch-all slow lane bouncing more than the main lane is expected; that is why it is slow and separate.

## DNS shows red

- Give propagation time first: minutes to a few hours.
- Exactly **one** SPF record? Two is a fail.
- DKIM added but not **activated** in the provider? The classic.
- Editing DNS at the registrar while the domain actually uses Cloudflare nameservers (or the reverse)? Check where the nameservers point.
- A copied key with a space or line break in it? Re-copy with the copy button in **Mailboxes**.
- `.test` domains show "not checked" on purpose. MailNex invents no green ticks.

## Mailbox disconnected

Health states are honest: disconnected needs reconnecting, rested mailboxes return through warming, burned returns only by your manual review. Common causes: app password revoked or expired, provider disabled SMTP AUTH or app passwords (Microsoft and Google admins both can), password changed, provider lock after suspicious activity. Fix it at the provider, paste a fresh app password into **Mailboxes** on your machine, run the connection test. In demo mode the test refuses to contact a real provider — again, correct.

## AI errors

- **401** — key wrong or revoked. Re-paste in Settings → AI; never debug a key in chat.
- **429 / timeout** — provider rate limit or a bad minute. MailNex retries within bounds, then falls back to mock/rules/review.
- **Budget stop** — the monthly hard stop did its job. Raise it deliberately or wait for the UTC month to turn.
- **Draft rejected** — lint caught an invented number, untraced claim or leftover merge tag. That rejection is the system working. Regenerate, or edit the draft yourself in the Review queue.
- **Mock answers sound plain** — no key, or budget exhausted. Numbers are still real.

## Still stuck

Ask the Agent what it sees, read Ops & audit, and check the container logs. Bring the exact error text and what you already checked to whoever helps you — never keys, passwords, `.env` contents or tokens from links.

## Do not

- Do not loosen floors, raise caps or disable verification to make an error go away. The floors cannot be loosened anyway; the impulse is the warning sign.
- Do not resend a stuck queue by hand. The sweeper handles stuck work and never auto-resends a queued message it cannot account for — a duplicate cold email is worse than a late one.
- Do not delete suppression rows to "clean up". Unsubscribe, complaint and hard bounce are immutable for a reason.
