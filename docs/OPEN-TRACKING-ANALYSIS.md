# Email opens in MailNex — why they were missing, what we built, how to read them

*For the owner. Plain language first, depth after. Companion to PRD §3 ("Replies >
opens"), §4G FR-G7 ("opens OFF default"), §15, and `docs/agent/PLAYBOOKS.md` §11.*

## The short answer

You noticed there were no open stats. That was not an oversight in the dashboard —
it was a decision in the PRD, and honestly it was the right default for cold
email. But "we decided not to" and "the system can't" are different things, and
you should be able to turn tracking on for a specific campaign when you have a
reason. So MailNex now has tracking **built in, off by default for cold email,
switched on per campaign, opens and clicks separately** — with machine opens
filtered out as best we can and "not measured" shown honestly when it's off.

The one-sentence reason opens can't run this business: **since 2021, a large
share of "opens" are computers opening your email so the human doesn't have to —
and some real human opens are invisible.** A number that is wrong in both
directions at once can still be a useful smoke signal. It cannot tell you who is
interested.

What actually decides things in MailNex, in order: **replies, positive replies,
audit-page views, booking views and booked calls, bounce and complaint rates.**
Opens sit below all of those.

One housekeeping flag: `docs/development/AGENTS.md` hard rule 10 still says "no
open-tracking pixels", written when tracking was out of scope entirely. Opt-in,
off-by-default tracking is a deliberate change to that rule, not a violation to
hide — the rule should be updated in the same change that ships the tracking
code, with your approval. The rest of rule 10 (no spintax, no warmup networks,
no fake identities) stands untouched.

---

## 1. What an open pixel actually is

An open pixel is a tiny invisible image — typically 1×1 pixel, transparent —
embedded in an HTML email, loaded from a server you control, with a unique code
for that recipient and that message in its URL. When something requests that
image, the server logs an "open".

Read that again, because everything follows from it: **the pixel does not detect
reading. It detects an image request.** Anything that fetches images counts as an
open. Anything that blocks images hides a real read.

That has a structural consequence for MailNex. Our cold email is **plain text
first** (PRD §4E/G): it looks like a person wrote it, because a person did. A
plain-text email has nowhere to put a pixel. Turning on open tracking therefore
means sending an HTML version (usually HTML + plain-text parts together), which
changes what the email *is* — more like marketing mail, less like a personal
note — before we even get to whether the number is accurate. Click tracking is
the sibling mechanism: links are rewritten to pass through your tracking domain
first, which logs the click and redirects to the real destination.

## 2. Why opens broke

Opens were never precise, but they used to be a decent relative signal. Four
things broke them, and none of them are going away.

**Apple Mail Privacy Protection (MPP), 2021.** With iOS 15 / macOS Monterey,
Apple gave Mail users a setting — presented prominently, and adopted by a large
share of them — that pre-fetches email images through Apple's own proxy servers,
whether or not the person ever opens the message. The pixel fires, from an Apple
IP address, at a time that has nothing to do with reading. Apple Mail is one of
the largest consumer email clients, and MPP also covers people reading Gmail or
other accounts *inside* Apple Mail. For a list of store owners — plenty of
iPhones — a big slice of your "opens" is Apple being polite about privacy.
We deliberately don't quote a precise percentage here: it varies by list, country,
and year, and anyone who gives you an exact number for *your* list is guessing.
"Large enough to ruin the metric" is the honest version.

**Gmail's image proxy.** For years Gmail has fetched images through Google's own
servers and cached them, rather than letting your server see the reader directly.
That hides IP/location, and caching means repeat opens may not re-request the
pixel at all — one real reader, five reads, one logged open. It also means the
timing and origin of a Gmail open tell you much less than the dashboard implies.

**Corporate security scanners.** Microsoft Defender SafeLinks, Proofpoint,
Mimecast and their peers inspect inbound mail for phishing. In practice that
often means fetching images and **following links** — sometimes within seconds of
delivery, sometimes repeatedly, sometimes from data-centre IPs in another
country. To a naive tracker that looks like an extremely enthusiastic prospect
who opened instantly and clicked everything, including links no human clicks.
Shopify fashion and beauty brands are not banks, but plenty run Microsoft 365 or
Google Workspace with extra security layers, and agencies/3PLs in the chain add
more. Scanner activity is also why *clicks* — better than opens, see §5 — still
need filtering: a click two seconds after delivery, or every link in the email
clicked at once, is a machine doing its job.

**Image blocking and plain-text reading — the false negatives.** Many clients and
security settings block remote images by default; some people read in plain text;
some read the preview and reply without ever loading images. Those are real,
interested humans your pixel never sees. Add prefetching, caching, and multiple
devices (phone pre-fetches, laptop reads, tablet syncs) and the same human can
produce zero, one, or several "opens" depending on their setup.

Net effect: opens over-count machines, under-count careful humans, and the mix
changes with the list's client share — so even comparing two campaigns' open
rates can mostly compare their audiences' email apps.

## 3. The deliverability cost, for cold email specifically

For a newsletter people subscribed to, tracking is normal and the cost is low.
Cold email is a different risk position: no prior relationship, young sending
domains, low volume, and your whole edge is looking like one competent person
writing to one store. Practitioner consensus — this is the shared operating
experience of people who run cold outbound at scale, including many Instantly and
Smartlead operators, not a controlled study — is that open tracking, and often
click tracking too, is switched **off** for cold campaigns. The reasoning:

- **Bulk signals.** An invisible pixel, rewritten redirect links, and HTML
  structure are exactly what bulk marketing mail looks like. A short plain-text
  email with one honest link (or none, in step 1) looks like correspondence.
  Filters score patterns, and there is no reason to volunteer the bulk pattern
  when the data it buys is this noisy.
- **Tracking-domain reputation.** The pixel and the redirects live on a domain.
  On a *shared* tracking domain (a tool's default), your mail carries the
  reputation of every other sender using it, including the careless ones. On a
  *custom* tracking domain the reputation is yours alone — better, and the only
  acceptable option if tracking is used live — but it is one more domain to set
  up correctly (DNS, HTTPS, alignment with the sending domain) and one more
  thing that can be misconfigured or age badly.
- **Link rewriting trust.** A prospect hovering over a link sees a redirect
  domain instead of example.com or the real booking page. For a cold email
  whose entire pitch is "I'm a real developer, here's proof", that small moment
  of "what is this link?" is a real cost. MailNex's booking and audit links are
  already attributed with signed tokens (PRD FR-I4) — we know who booked and who
  viewed findings without rewriting links into redirects.
- **Step 1 especially.** Our sequence keeps step 1 link-light and attachment-free
  by design. Adding a pixel to the very first contact spends deliverability
  risk at the exact moment the domain has the least reputation to spend.

Honesty note: nobody outside Google/Microsoft/Apple can tell you "a pixel costs
you X% inbox placement", and we won't invent that number. The argument is
asymmetric risk, not a precise penalty: the upside is a noisy metric, the
downside touches the asset (domains) the whole system exists to protect. At
tens of prospects a day, that trade is bad by default and only worth making
deliberately, for a named diagnostic reason.

## 4. What opens are still good for — and what they must never decide

Still useful, with filters and humility:

- **Relative trend, same list type, same providers, same setup.** If human-likely
  opens fall off a cliff week over week while nothing else changed, something
  may have changed in placement. A smoke alarm, not a thermometer.
- **Mailbox smoke signal.** A mailbox whose mail produces *no* image requests at
  all, across enough sends, while sister mailboxes produce the usual machine
  noise, is worth a seed test. Even machines only open mail that arrives.
- **Warm mail.** Newsletters, nurture to people who know you, booking reminders —
  contexts with a relationship, HTML expectations, and bigger samples. Not
  MailNex's cold core, but the reason the feature exists at all.
- **Diagnosis during a pilot** (see §6), where the question is "is mail landing
  and rendering?" rather than "who is interested?"

Must never decide:

- **Follow-up suppression.** "Didn't open, stop emailing" punishes image-blockers
  and plain-text readers — often the careful, senior people you want. Our
  sequence stops on reply, bounce, unsubscribe, booking, suppression. Not opens.
- **"Interested" scoring alone.** Apple pre-fetching your pixel is not interest.
  No prospect gets a special email because a pixel fired, and never, ever an
  "I saw you opened my email" line — creepy when true, embarrassing when it was
  a scanner.
- **A/B winners at small n.** Variant decisions need ≥200 prospects per variant
  judged on positive replies (PRD §15). Opens at our volume mostly measure
  client mix plus noise; picking a subject line by opens is how you confidently
  learn nothing.
- **List or offer verdicts.** Zero positives after ~300 sendable prospects is a
  verdict (PRD §15). A 50% open rate with zero replies is not "the offer is fine,
  they just need a nudge" — it is usually machines.

## 5. Better signals MailNex already has

- **Replies and positive rate.** A human typed something. Classified, with
  confidence, speed-to-reply tracked. This is the metric the system is built around.
- **Audit-page views.** The private `/a/[token]` page counts views server-side,
  no analytics scripts. Someone following a findings link and loading the page
  is a far stronger intent signal than a pixel — still filter the obviously
  instant/scanner-pattern hits, but a view minutes or hours later is real.
- **Booking views and booked calls.** Attributed by signed token, timezone-correct,
  ending in a calendar event. The actual goal.
- **Bounce and complaint rates.** Unambiguous, gate-wired, domain-saving.
- **Clicks, with caveats.** If click tracking is on: better than opens because a
  click is an action, still contaminated by scanners. Treat too-fast clicks
  (seconds after delivery), all-links-at-once, and known scanner patterns as
  machine; treat a single deliberate click on the audit/booking link, later, as
  human-likely. And remember our best links report for themselves — the audit
  page and booking page know they were visited without redirect rewriting.

## 6. Recommendation — what we built, and how I'd run it

**Built:** tracking in the system, **off by default for cold**; per-campaign
opt-in; **opens and clicks as separate switches** (clicks-only is a legitimate
choice); machine filtering (Apple proxy, known scanner patterns, too-fast,
all-links); unique vs total; human-likely as the headline, never raw opens;
denominators always **tracked sends**; "not measured" states instead of fake
zeroes; IP addresses hashed, not stored raw (see §7). The agent is trained to
report it this way and to refuse open-based interest claims
(`docs/agent/PLAYBOOKS.md` §11, evals E16/E21).

**Before any live use:** a **custom tracking domain**, yours, correctly set up
with HTTPS and sane alignment to the sending setup — never a shared default, and
never something that puts example.com's own reputation in the blast radius
of cold mail. No custom domain, no live tracking. That should be a gate in code,
not a suggestion in a doc.

**How I'd run it — your decision, the owner:**

- *Option A (my recommendation): tracking on for seed tests and, if you want the
  diagnostic, the reviewed pilot; off for scale.* The pilot's questions are
  "does mail land, render, thread, and bounce clean?" — a pixel's smoke signal
  plus seed inboxes helps answer the landing part, at 30–50 prospects where the
  deliverability spend is smallest and you're reviewing everything by hand
  anyway. Once placement is proven and replies are the metric, turn it off and
  send the plain, personal email that is your actual edge. Turn it back on for a
  named diagnostic ("did placement change on this mailbox?"), then off again.
- *Option B: never on for cold.* Seed tests, bounce/complaint rates, replies and
  audit views carry the whole diagnosis. Simplest, safest, and what many
  experienced operators do. You lose the smoke alarm; you keep the cleanest mail.
- *Option C: clicks only, later steps only.* No pixel ever; link tracking only
  where links already exist (step 3, replies). A middle path — though audit and
  booking pages already report their own visits, so ask what extra question the
  redirect answers before paying for it.

What I would not do: tracking on everywhere because the dashboard looks emptier
without it. An empty-looking panel that says "not measured — tracking off by
design" is the system telling the truth. A full-looking 58% that is mostly Apple
and scanners is decoration with a deliverability bill.

## 7. Privacy and compliance note

General working summary, **not legal advice**. Open/click tracking processes
personal data (that this person, at this time, from this network, interacted).
MailNex's posture should stay minimal: hash IP addresses rather than storing
them raw, keep no more event detail than the definitions in §8 need, honour
unsubscribe and deletion across tracking data too (suppression hash retained so
nobody is re-added, PRD FR-L5), and never use tracking to build profiles beyond
"did this campaign's mail land". In the UK/EU, GDPR + PECR already make cold B2B
email a legitimate-interests exercise with easy opt-out (PRD §10); tracking
pixels sit in the same conversation as cookies and similar technologies in some
guidance, which is one more reason off-by-default is the comfortable position,
and why some countries stay opt-in or excluded in this system. If tracking ever
becomes a permanent, scaled feature rather than a diagnostic, that's the moment
to get proper advice for the countries you send to — cheap insurance, not a
chatbot's opinion.

## 8. How to read MailNex open stats

Definitions the UI, API, and agent must all use identically (backend code is the
source of truth; if code and this file ever differ, fix one of them in the same
change):

| Term | Meaning |
|---|---|
| **Tracked sends** | Messages in the window that actually carried the pixel (opens) or rewritten links (clicks). **The only denominator** for open/click rates. Sends with tracking off are excluded, never counted as unopened. |
| **Not measured** | Tracking was off, or tracked sends = 0. Shown in words. Never 0%, never a blank that looks like failure. |
| **Total opens** | Every pixel request logged, machines included. A plumbing number; almost never the headline. |
| **Unique opens** | Distinct recipient-messages with ≥1 pixel request. Still machine-contaminated. |
| **Machine opens** | Unique opens the filters attribute to Apple MPP proxy, known scanner patterns, too-fast-to-be-human, or similar. Filtering is best-effort pattern matching, not certainty. |
| **Human-likely opens** | Unique opens that passed the machine filters. Read it as "not obviously a machine" — **not** "a human definitely read this". Image-blocking humans are still invisible, so this is a floor with holes, not a count. |
| **Open rate** | Always named with its numerator: human-likely ÷ tracked sends (headline), unique ÷ tracked sends (context). Always with counts and window: "27 human-likely / 200 tracked sends, 14d". |
| **Clicks** | Same structure: total / unique / machine / human-likely, denominator = tracked sends with rewritten links. Audit-page and booking views are reported separately — they are stronger signals and exist whether or not click tracking is on. |

Reading rules of thumb:

- High unique, mostly machine, zero replies → mail is arriving at machines.
  Check list/offer, not "engagement".
- Low opens, healthy replies → image blocking and plain-text readers. Believe
  the replies.
- Human-likely trend breaks sharply on one mailbox only → seed-test that mailbox.
- Any open number without its denominator, window, and machine split → don't
  quote it, in the dashboard, in chat, or to yourself.

**Bottom line:** opens were missing because the PRD chose replies over pixels.
Now you have the pixel when you want the diagnostic — filtered, honestly
labelled, off by default. Keep it that way, and let booked calls be the number
that runs MailNex.
