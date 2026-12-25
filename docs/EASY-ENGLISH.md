# Easy English in MailNex

the owner asked on 12 Dec 2026: easy English words, no extra words, clean pages.

## Rules

1. Open a page. Understand it in 5 seconds.
2. Title: 1–4 words. One short line under it. No more.
3. Card names: 1–3 words. Buttons: verb + thing. Example: `Upload list`.
4. Short sentences. Common words. Active voice: "Check the list", not
   "The list should be checked".
5. Help text only if the action is risky or hard. Long help goes in Help
   or under "Learn more".
6. Keep all numbers. Group them. Hide detail in tabs or closed sections.
7. Honest short labels stay: `Demo`, `Test data`, `Not measured`,
   `Tracking off`.
8. Errors say two things: what happened, and what to do next.
   Example: "List not saved. Check the file and try again."

## Word list — use the easy words

| Hard word | Easy words |
|---|---|
| deliverability | Will emails reach inbox? |
| suppression / suppressed | Do not email list / Do not email |
| enrolment / enrolled | In sequence |
| claim trace | Proof for each claim |
| denominator | out of X sent |
| verification | Email check |
| prospect | Lead, or the person's name |
| autopilot | Auto mode |
| unsubscribe | Stop emails |
| sequence | Email steps |
| campaign | Campaign (keep — the owner knows it) |
| audit | Store check |
| draft | Email draft |
| bounce | Email came back |
| complaint | Spam report |
| mailbox health | Mailbox state |
| capacity | How many per day |
| funnel | Steps to a call |
| pipeline | Deals |
| SLA | Reply fast |
| OOO | Out of office |
| DNS records | DNS settings (keep DNS — needed) |
| SPF / DKIM / DMARC | Keep. Say "email ID checks" once. |

Technical words the owner must learn for DNS or settings can stay, small,
in brackets after the easy words. Example: `Do not email list (suppression)`.

## Before → after

- "Autopilot, inside the gates. Low confidence and untraced claims stop
  in Review. Suppression is checked last."
  → "Auto mode. Weak emails wait for you. Do-not-email is checked last."
- "Turn cold outreach into warm conversations — Shopify fashion and
  beauty, tracking and CRO, from Dhaka into US and UK working hours.
  Demo mode: sends land in Mailpit, replies are simulated, and
  smoke-test rows are real test history — these numbers prove the
  plumbing, not the market."
  → "Demo. Test data only. No real emails sent."
- "A 4-step sequence means every new prospect is really four sends…"
  → "4 email steps = 4 sends for each lead."
- "Price, complaint and legal threads deserve your own words.
  Suppressed people cannot be replied to — the API refuses, even here."
  → "Write price and complaint replies yourself. You cannot reply to
  do-not-email people."
- "No industry benchmarks are printed next to these…"
  → "No outside averages. Your pilot is the test."

## Check

Run: `node scripts/easy-english-check.mjs`
It flags hard words used as main words on pages. Help pages can use
full words. A hard word in (brackets) is OK.
