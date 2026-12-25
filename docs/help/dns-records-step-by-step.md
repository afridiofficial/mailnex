---
title: "DNS records step by step"
slug: "dns-records-step-by-step"
category: "Deliverability"
summary: "SPF, DKIM, DMARC, MX and the tracking CNAME: what each record does, where the exact value comes from, and how to check it in MailNex."
summary_bn: "SPF, DKIM, DMARC, MX আর ট্র্যাকিং CNAME — কোন রেকর্ড কী করে, সঠিক ভ্যালু কোথা থেকে নেবেন, MailNex-এ কীভাবে যাচাই করবেন।"
keywords: ["dns", "spf", "dkim", "dmarc", "mx", "cname", "tracking domain", "cloudflare"]
updated: "2026-12-11"
---

# DNS records step by step

Rule one: **copy values, never type them from memory or from a blog post.** In MailNex go to **System → Mailboxes**, open the mailbox, and use its DNS table with the copy buttons. MailNex shows the provider-aware SPF and DMARC records exactly. Where only your provider knows the value — DKIM keys, and some MX records — it says so instead of guessing. Your provider's admin panel always wins over any example below.

You will edit DNS wherever the outreach domain's DNS lives (registrar or Cloudflare). Changes usually appear in minutes, sometimes hours. A red check ten minutes after saving is often just propagation.

## 1. MX — where replies arrive

Without MX, replies bounce and MailNex never sees "stop". The exact hosts and priorities come from your provider: Google Workspace, Microsoft 365 (the value includes your tenant) and Zoho (it varies by data centre) all differ, and they change over the years. Copy the current set from the provider's setup screen. Remove old/parked MX records the registrar added by default.

## 2. SPF — who may send for this domain

One TXT record at the domain root. **Only one SPF record may exist** — two SPF records is a fail, not a backup. The shape is:

```text
v=spf1 include:<your provider's include> -all
```

MailNex fills in the right include for Google, Microsoft, Zoho or generic. If another legitimate service also sends from this domain, it goes in the same record as another `include:` — ask before merging, and keep the record short; SPF has a 10-lookup limit.

## 3. DKIM — the signature

Your provider generates a key pair and gives you a TXT (sometimes CNAME) record with a selector name, like `google._domainkey` or `selector1._domainkey`. Steps:

1. In the provider admin, turn DKIM on for the domain and copy the record exactly — the long key must not gain spaces or line breaks.
2. Add it in DNS, wait, then go back to the provider and **activate/verify** it. Generating a key is not the same as signing with it; this is the step people miss.
3. Check in MailNex → Mailboxes.

MailNex cannot invent this value. Anyone who gives you a "standard DKIM record" is wrong.

## 4. DMARC — the policy and the report

One TXT record at `_dmarc`. MailNex shows the exact record for your domain. The shape:

```text
v=DMARC1; p=none; rua=mailto:<a mailbox you control>
```

Start at `p=none` only long enough to confirm your real mail aligns in the reports, then tighten to `quarantine` and later `reject`. `p=none` forever protects nobody. DMARC aggregate reports can be uploaded in **Learn → Deliverability lab** (XML, .gz or .zip) so you can see who is sending as you.

## 5. Tracking CNAME — only if tracking ever goes live

Tracking is off by default. If you use it for a pilot diagnostic, it needs a custom subdomain you own (for example `t.your-outreach-domain.com`) with a CNAME to the host running MailNex, plus working HTTPS, set in **Settings → Tracking**. Never a shared default domain, and never example.com. No custom domain, no live tracking. See "The truth about email opens".

## Checklist per domain

- [ ] MX copied from provider, registrar defaults removed
- [ ] Exactly one SPF record, copied from MailNex
- [ ] DKIM added **and activated** in the provider
- [ ] DMARC present, reports going to a mailbox you read
- [ ] MailNex → Mailboxes shows DNS green (`.test` domains are honestly "not checked")
- [ ] A seed test in Deliverability lab before any prospect sees this domain

## Do not

- Do not send while any record is red "because it will probably propagate".
- Do not put cold DNS experiments on example.com.
- Do not paste DNS screenshots containing anything private into chat; record values themselves are public, passwords are not.
