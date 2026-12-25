---
title: "Mailboxes: Google, Microsoft, Zoho or generic"
slug: "choosing-mailboxes"
category: "Setup"
summary: "How the mailbox providers differ for MailNex, app passwords explained, and how many mailboxes a pilot actually needs."
summary_bn: "Google, Microsoft, Zoho নাকি অন্য প্রোভাইডার — অ্যাপ পাসওয়ার্ড কী, আর পাইলটের জন্য আসলে কয়টা মেইলবক্স লাগবে।"
keywords: ["mailboxes", "google workspace", "microsoft 365", "zoho", "app password", "imap", "smtp"]
updated: "2026-12-11"
---

# Mailboxes: Google, Microsoft, Zoho or generic

MailNex has presets for **Google, Microsoft, Zoho and generic** mailboxes (System → Mailboxes). It connects over IMAP (reading replies) and SMTP (sending) with an encrypted, write-only app password. Honest state: this code was complete but **untested live** at build time, because no real mailbox existed in the build environment. Your first connection test on your own machine is a real test. Connect **one** mailbox first and prove it before buying more.

## The providers, plainly

**Google Workspace.** Familiar, strong deliverability, the most expensive per seat of the three. Needs 2-step verification on the account before Google will issue an app password, and a Workspace admin can disable app passwords — check that setting before you commit. Google also enforces its own sending limits and will lock an account that looks like bulk abuse; MailNex caps sit far below that, on purpose.

**Microsoft 365.** Often good value, and many UK/US stores are on Microsoft themselves. The catch: Microsoft has been retiring basic authentication, and SMTP AUTH is disabled by default in many tenants. An app password may not be enough until SMTP AUTH is enabled for that mailbox by the admin. If your tenant will not allow it, MailNex cannot argue with Microsoft — test one mailbox before planning around it.

**Zoho Mail.** Usually the cheapest credible option, with app-specific passwords. Values for MX/SPF vary by data centre (US, EU, India and others), so copy from your own Zoho admin, not a tutorial. Fine for a pilot; watch placement in seed tests like you would with anyone.

**Generic / other IMAP+SMTP.** Works if the provider gives you host, port and an app password or mailbox password. Avoid bargain bulk-mail hosts and anything marketing itself for "unlimited cold email" — shared infrastructure with careless senders is exactly the reputation you are paying to avoid. Cheap shared hosting email is usually the worst option of all.

Prices change; check the provider's current per-seat price yourself rather than trusting any number written here.

## App passwords

An app password is a separate password for one application, so MailNex never holds your real account password and you can revoke it alone. Create it in the provider, paste it **only** into MailNex → Mailboxes on your machine. It is encrypted at rest and write-only: MailNex can say "set", never show it back. Never put it in chat, git, email or a screenshot — not even half of it.

## How many do you need?

Fewer than the internet says. A reviewed pilot is 30–50 prospects over days, at 3–5 sends per mailbox per day to start. **Two or three mailboxes on one outreach domain** (the 2–3 per domain working rule) is a sensible pilot. Add domains and mailboxes only after the pilot proves replies — capacity you have not earned is just subscription cost. Remember follow-ups reserve capacity first, so daily new prospects will always be less than raw cap maths suggests.

## Do not

- Do not use your personal Gmail, or example.com, for cold. MailNex refuses the main domain outright.
- Do not create mailboxes pretending to be other people. Every mailbox is you.
- Do not buy ten seats before one connection test passes.
- Do not share a mailbox between MailNex and another sending tool. Two senders, one reputation, no one in control of the caps.
