---
title: "The truth about email opens"
slug: "email-opens-truth"
category: "Deliverability"
summary: "Why open rates lie in both directions — Apple privacy, Gmail proxy, security scanners — and how MailNex labels human-likely opens honestly."
summary_bn: "ওপেন রেট কেন দুই দিকেই মিথ্যা বলে — Apple প্রাইভেসি, Gmail প্রক্সি, সিকিউরিটি স্ক্যানার — আর MailNex কীভাবে human-likely ওপেন সৎভাবে দেখায়।"
keywords: ["opens", "pixel", "apple mpp", "tracking", "clicks", "human-likely", "scanners"]
updated: "2026-12-11"
---

# The truth about email opens

An open pixel is a tiny invisible image. When something requests that image, the server logs an "open". Read that again: **the pixel detects an image request, not reading.** Anything that fetches images counts. Anything that blocks images hides a real read. Full analysis: `docs/OPEN-TRACKING-ANALYSIS.md`. This is the short version.

## Why opens broke

- **Apple Mail Privacy Protection (2021).** Apple pre-fetches email images through its own servers whether or not the person ever opens the message. Plenty of store owners read mail on iPhones, so a large slice of "opens" is Apple being polite about privacy.
- **Gmail's image proxy.** Google fetches and caches images itself. One real reader, five reads, maybe one logged open — and the timing tells you less than it looks like.
- **Corporate security scanners.** Microsoft, Proofpoint, Mimecast and friends fetch images and follow links to check for phishing, sometimes seconds after delivery, sometimes every link at once. To a naive tracker that looks like your most enthusiastic prospect ever. It is a machine doing its job. This contaminates clicks too.
- **Image blocking.** Careful humans — often the senior people you want — read without loading images, or reply from the preview. Invisible to the pixel.

Net effect: opens over-count machines, under-count careful humans, and the mix changes with each list's email apps. Comparing two campaigns' open rates can mostly compare their audiences' phones.

## How MailNex handles it

Tracking is **built in, off by default for cold**, opens and clicks as separate per-campaign switches in **Campaigns**, with a warning before you turn them on. Plain text is always sent; replies and booking mail are never tracked; IPs are hashed; live use needs your own tracking subdomain with HTTPS, never example.com.

When it is on, the words mean exactly this:

- **Tracked sends** — the only denominator. Sends with tracking off are excluded, never counted as unopened.
- **Not measured** — tracking off or nothing tracked. Shown in words, never as 0%.
- **Machine opens** — Apple proxy, scanner patterns, too-fast-to-be-human. Named, not hidden.
- **Human-likely** — passed the machine filters. Read it as "not obviously a machine", not "definitely read". It is a floor with holes.
- **Raw** — everything, labelled raw, almost never the headline.

## What opens may and may never decide

May: a smoke alarm. Human-likely opens falling off a cliff on one mailbox while sisters look normal is worth a seed test. A diagnostic during the pilot: is mail landing and rendering?

Never: follow-up suppression ("didn't open, stop" punishes image-blockers), interest scoring, A/B winners at small numbers, list or offer verdicts, scaling, or copy. And never, ever an "I saw you opened my email" line — creepy when true, embarrassing when it was a scanner. No automation in MailNex reads opens to decide a send.

## Better signals you already have

Replies and positives. Audit-page views. Booking views and booked calls. Bounce and complaint rates. A reply beats every pixel ever fired. If opens look low but replies are healthy, believe the replies. If opens look amazing and nobody replies, your mail is arriving at machines — check list and offer, not "engagement".
