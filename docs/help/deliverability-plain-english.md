---
title: "Deliverability in plain English"
slug: "deliverability-plain-english"
category: "Deliverability"
summary: "Domains, caps and ramp explained without jargon, and why example.com must never send cold email."
summary_bn: "ডোমেইন, ক্যাপ আর র‍্যাম্প সহজ ভাষায় — আর example.com থেকে কেন কখনোই কোল্ড ইমেইল পাঠানো যাবে না।"
keywords: ["deliverability", "domains", "caps", "ramp", "spam", "reputation", "bounce"]
updated: "2026-12-11"
---

# Deliverability in plain English

Deliverability is one question: **does your email reach the inbox, and will it still reach it next month?** Gmail and Microsoft judge your domain's history, not your intentions. A new domain has no history, so it gets little trust. You earn trust slowly and lose it fast.

## Why example.com never sends cold

example.com is your business: your website, your client email, your name. Cold email always carries some complaints and bounces, even done well. If that reputation damage landed on your main domain, client invoices and replies could start going to spam. So MailNex **refuses example.com as a cold mailbox** in the form and in the code. Outreach uses separate domains you own, clearly still you — real identity, real signature, no fake people — but expendable in a way your business domain is not.

The main domain still deserves SPF, DKIM and DMARC for its own protection, even though it never sends cold.

## The pieces

- **Domain** — the reputation asset. Working rule: 2–3 mailboxes per domain.
- **Mailbox** — one inbox that sends and receives. Replies must land somewhere MailNex can read, or stop-on-reply cannot protect you.
- **DNS records** — SPF, DKIM, DMARC and MX prove your mail is really from you. Failing DNS means an ineligible mailbox. No exceptions, re-checked daily. See "DNS records step by step".
- **Caps** — rolling 24-hour limits per mailbox, domain, campaign and globally. After ramp, roughly 15–25 cold emails per inbox per day is the working range; pilot caps are much smaller. Caps are ceilings, not targets.
- **Ramp** — a new mailbox starts around 3–5 sends a day and steps up over 2–4 weeks only while bounces and complaints stay clean. MailNex can hold or step a ramp back. There is no fake warmup network here, deliberately: real sends to real, well-chosen prospects are the ramp.
- **Spacing and windows** — sends are spaced out with jitter, in the prospect's local business hours, never their night. A store in Texas and a store in London do not get email at the same Dhaka time.
- **Follow-ups first** — capacity is reserved for follow-ups before new prospects, so a sequence never starts what it cannot finish.

## The numbers that protect you

Exact thresholds live in code and the code wins, but the shape is: bounce target under 2%; a campaign pausing itself if bounces run hot after enough sends; mailbox health resting a box before it is burned; any complaint signal treated seriously; suppression checked **last**, right before sending, so nobody who unsubscribed can slip through. Safety floors can be tightened in Settings. They cannot be loosened or switched off — not by you in a tired moment, not by the agent.

## Where to look

- **Mailboxes** (System) — domains, DNS state, health, caps, ramp
- **Deliverability lab** (Learn) — seed tests, DNS snapshots, DMARC reports, blocklists, spam lint
- **Today** — blocked sends with the reason named in plain words

## Do not

- Do not buy a domain and send 100 emails that week.
- Do not "fix" a blocked send by working around the gate. Read the reason; the gate is usually right.
- Do not use spintax, fake identities, warmup pools or suspension evasion. MailNex has none of these and will not grow them.
- Do not judge placement by opens. See "The truth about email opens".
