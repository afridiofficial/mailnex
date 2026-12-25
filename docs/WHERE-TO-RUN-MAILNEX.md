# Where should MailNex live?

Short answer: **a small VPS, 4 GB if the budget allows, 2 GB with swap if it
doesn't, in Singapore or Frankfurt — and the PC stays the demo and the
disaster-recovery rehearsal machine.** Not because a VPS is more
"professional". Because of clocks.

> Prices below are **ranges to sanity-check, not quotes**, written Dec 2026
> without live price checks. Providers change tiers, trials and regions
> constantly. Check the actual page, in your account, in your currency,
> before deciding — and check whether the price needs a 12-month prepay.

## The argument that actually decides it: hours

Your prospects are Shopify fashion and beauty brands in the US and UK. Their
business day is your evening and night:

| Prospect | Their 9am–5pm | In Dhaka |
|---|---|---|
| London | 09:00–17:00 | 15:00–23:00 (winter), 14:00–22:00 (summer) |
| New York | 09:00–17:00 | 20:00–04:00 (winter), 19:00–03:00 (summer) |
| Los Angeles | 09:00–17:00 | 23:00–07:00 (winter), 22:00–06:00 (summer) |

MailNex is built around that: prospect-timezone send windows, 12-minute
spacing, follow-ups on day 3/7/14, reply sync every couple of minutes,
stop-on-reply, booking reminders, a 5-minute positive-reply SLA. **All of it
assumes the machine is awake while you are asleep.** A PC that sleeps,
updates, loses power or gets closed by someone tidying the desk does not
degrade gracefully — it misses the window, and the scheduler quite correctly
refuses to catch up by blasting everything at 9am Dhaka time.

You can run a PC 24/7. People do. Price it honestly: electricity, a UPS worth
having, fan noise, Windows Update restarts, a home connection with no static
IP, and you being the on-call engineer for a machine in your own room. The
VPS is a few dollars a month to make that someone else's building.

**The PC is still the right place to start.** Demo, learning the system,
testing updates, rehearsing restores, and the place your encrypted backups
land. Free, private, and already yours. Just don't pilot from it.

## What MailNex needs (measured, `docs/DEPLOYMENT.md` §2)

~0.7 GB RAM running, 2 vCPU plenty, 40 GB disk floor, Ubuntu 22.04/24.04,
a public IPv4, ports 80/443/22, and outbound 465/587/993 for mailbox SMTP
and IMAP. **That last one matters:** some cloud providers block outbound
SMTP ports by default and unblock on request, and a few never do. MailNex
sends through your mailbox provider (Google/Microsoft/Zoho), not from the
VPS's own IP — so you need 465/587 *outbound to them*, not a clean sending
IP, not reverse DNS for mail, and not port 25 at all. That single fact makes
cheap VPSes viable here in a way they never are for self-hosted mail.

Check before paying: outbound 465/587/993 allowed · IPv4 included (some
cheapest tiers are IPv6-only, and Let's Encrypt plus your own SSH get
annoying) · snapshots or at least a rescue console · bandwidth (MailNex uses
very little; audits fetch storefronts, not video) · region.

## Region: Singapore vs Europe vs US

Two different latencies, and only one is yours.

- **You → dashboard.** Singapore is closest to Dhaka and feels instant.
  Frankfurt is noticeably further but perfectly usable for an admin UI.
  US-East is the slowest for you and buys nothing.
- **Prospects → booking/audit/tracking.** A London brand opening your audit
  page from a Singapore box waits a bit longer for the first byte; from
  Frankfurt, less. US prospects prefer US or Europe over Singapore.

Nobody has ever not booked a call because of 150 ms. Pick **Singapore** if
your own daily feel matters most, **Frankfurt/Nuremberg** if you want the
best compromise for UK+US prospects and the cheapest good hardware in the
world. Both are correct. Do not pay a premium for a US region.

## The options

### Your PC — free, and the right demo
Docker Desktop + WSL 2, `scripts/install-pc.ps1`. 16 GB comfortable, 8 GB
fine with 4 GB given to Docker. Private, no card, no signup, instant.
Limits: sleep, power, updates, no stable public URL (tunnels are for
looking, not for tracking links), and your home IP in every audit fetch.

### Tencent Cloud Lighthouse, Singapore — the trial on the table
Previously researched: a 2 vCPU / 2 GB Lighthouse trial in Singapore, around
three months, reportedly without a payment method to start — **unconfirmed,
and Bangladesh registration still needs checking in their country selector
during signup.** Nothing has been signed up for.

If it is real, it is a genuinely good way to learn: Singapore latency, 2 GB
is enough with swap (the installer handles it), and three months covers a
demo, a pilot and a decision. Watch: what happens on day 91 and what it
renews at, whether outbound SMTP ports are open, whether the trial box can
be upgraded in place or must be rebuilt, and whether you can pay them from
Bangladesh afterwards. **Treat a trial as rented ground:** backups off the
box from week one, and a calendar note two weeks before it ends. Moving
MailNex is a backup, an install and a restore — an hour, if you rehearsed.

### Hetzner — usually the best hardware per euro
German provider, Falkenstein/Nuremberg/Helsinki (and US/Singapore on some
lines). Typically the cheapest honest 4 GB / 2 vCPU / 40 GB+ NVMe box
available, hourly billing, snapshots, a clean console, and no nonsense.
Roughly **€4–9/month** for the sizes that matter here — check current.
Catches: account verification can be strict for new customers from some
countries (ID, sometimes a deposit), VAT handling, and support is
competent rather than cuddly. If they accept you, this is the default
recommendation for the paid box.

### Contabo — cheapest RAM, read the fine print
Very large RAM/disk numbers for the money, EU and Singapore locations,
roughly **€5–10/month** for far more RAM than MailNex needs — check current.
Catches: setup fees on short terms, prices that assume long prepay, slower
provisioning and support, and heavily shared CPU. MailNex is not CPU-bound,
so it can be a rational choice; just compare the *monthly, no-prepay, with
setup fee* number, not the headline.

### Vultr / DigitalOcean / Linode — the smooth ones
Singapore regions, hourly billing, excellent consoles, snapshots, easy
rescue, roughly **$10–24/month** for 2–4 GB — check current. You pay two or
three times Hetzner for the same silicon and get a nicer afternoon. For a
first server, that is sometimes worth it. Vultr's Singapore location and
frequent new-account credit make it the usual pick of the three. Check SMTP
port policy: some of these block outbound mail ports until you ask.

### Google Cloud / AWS / Azure — powerful, wrong shape
Free tiers and credits are real, and Google Cloud was the second option
researched earlier. But: a 2–4 GB always-on VM plus disk plus a static IP
plus egress usually lands **well above** a VPS once credits end, the billing
console is a part-time job, egress pricing punishes exactly the wrong thing,
and outbound SMTP is restricted by default on several of them. Oracle's free
tier is famously generous and the signup already failed once — do not build
a business on a free tier that can reclaim idle instances. Use cloud credits
to learn if you have them; do not mistake them for a hosting plan.

### Things to not buy
Shared hosting or cPanel (no Docker, no long-running worker) · "cold email
VPS" bundles with pre-warmed IPs (you send through your mailbox provider;
anyone selling reputation is selling someone else's) · a Windows VPS (you
would be paying a licence to run Linux containers) · anything IPv6-only ·
a 1 GB box because it was $2 cheaper.

## Paying from Bangladesh — the unglamorous deciding factor

This eliminates more providers than any technical spec, so check it first,
not last:

- Most VPS providers want an internationally enabled Visa/Mastercard.
  Bangladeshi bank cards often need the international/online portion
  activated, a foreign-currency endorsement on the passport, and sometimes
  a per-transaction limit that a 12-month prepay will hit while a monthly
  plan won't. **Monthly billing is not just flexibility here; it is what
  gets approved.**
- PayPal is not a reliable route from Bangladesh, so "they accept PayPal"
  does not help you. Providers accepting cards directly are the list.
- Name and address on the account should match the card and your ID.
  Mismatches are what trigger manual verification holds.
- Keep the card's international limit in mind at renewal: a failed $6 renewal
  while you are asleep is a suspended server during US hours. Annual prepay
  after you trust a provider, or a calendar reminder before each renewal.
- The domain registrar and mailbox provider have the same problem. Solve the
  card once, properly, with your bank — it unblocks the whole project.

Verify all of this with your bank and the provider's checkout page; rules and
limits change, and this document is not financial advice.

## Recommendation, in order

1. **Now:** PC demo. Learn it, break it, rehearse a restore. Cost: nothing.
2. **When you are ready to pilot:** if the Tencent Singapore trial is real
   and accepts Bangladesh, take it — 2 GB + 4 GB swap, backups off-box from
   day one, expiry in the calendar. It is free learning on the right
   continent.
3. **The paid home:** Hetzner 4 GB in Germany (or Singapore if available at
   a sane price), monthly. Contabo if Hetzner verification fails you,
   Vultr Singapore if you would rather pay for smooth.
4. **Revisit at real revenue:** 8 GB, snapshots, maybe a second box for
   rehearsals. Not before. MailNex's bottleneck is replies, not RAM.

Whatever you pick: Ubuntu 24.04, 2FA at the provider, `install-vps.sh`,
`harden-vps.sh`, encrypted backups somewhere else, and a restore you have
watched succeed. The provider matters much less than those five things.

**No signup, trial or payment has been started for you.** That stays your
click, with your card, when you decide.
