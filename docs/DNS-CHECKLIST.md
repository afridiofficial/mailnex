# DNS checklist — exact records, in the order to add them

Placeholders: `app.your-domain.com`, `t.your-outreach.com`,
`your-outreach.com`, `203.0.113.10` (your VPS IPv4 — that one is a
documentation address, never use it). MailNex shows the SPF/DMARC values it
expects in the app and checks DNS for real; this page is the map so you know
what you are looking at. **DKIM and MX values come from your mailbox
provider. Nobody else can invent them, including this document.**

Rule zero: **cold mail never comes from example.com.** That domain is
your name, your website and your client work. Outreach gets its own domain
(or two), close enough to be honest, separate enough to be disposable.

## 1. The app (before you install, so Caddy can get certificates)

| Type | Name | Value | TTL |
|---|---|---|---|
| A | `app` | `203.0.113.10` | 300 |
| A | `t` (on the outreach domain) | `203.0.113.10` | 300 |
| A | `go` (optional public host) | `203.0.113.10` | 300 |
| AAAA | same names | your IPv6, **only if the box really answers on it** | 300 |

Low TTLs are disaster insurance: 300 seconds means a rebuild elsewhere is
minutes, 86400 means a day of dead booking links. A broken AAAA record is
worse than none — some clients will prefer it and hang.

Tracking as a CNAME instead (`t` → `app.your-domain.com`) works and means one
record to change in a move. An A record is one less lookup and one less thing
to explain. Either is fine; do not CNAME the outreach domain's root.

Check before installing, from your PC:

```bash
dig +short app.your-domain.com
dig +short t.your-outreach.com
```

Both must return the VPS IP. Caddy will retry, but Let's Encrypt rate-limits
repeated failures, so fix DNS first and install second.

## 2. The outreach domain (before any mailbox sends anything)

| Type | Name | Value | Notes |
|---|---|---|---|
| MX | `@` | *from your provider* | Google/Microsoft/Zoho each give exact hosts and priorities |
| TXT | `@` | `v=spf1 include:<provider> -all` | **One** SPF record total. Two SPF records = SPF fails entirely. `-all` once you are sure; `~all` while testing |
| TXT/CNAME | `<selector>._domainkey` | *from your provider* | Turn DKIM on in the provider console; 2048-bit if offered |
| TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:dmarc@your-outreach.com; fo=1; adkim=s; aspf=s` | Start at `p=none` and actually read the reports |
| TXT | `@` | provider verification string | Keep it; removing it can unverify you later |

DMARC progression, at your pace, not a blog's: `p=none` while you watch
reports and confirm every legitimate source aligns → `p=quarantine; pct=25`
→ `p=quarantine` → `p=reject` when you are bored by how clean it is. MailNex
can ingest DMARC aggregate reports; use that rather than eyeballing XML.

Strict alignment (`adkim=s; aspf=s`) is right when you send only from the
domain itself. If a tool sends from a subdomain, strict will fail it — which
is information, not a reason to loosen everything blindly.

Also, on the outreach domain root: a real, simple web page that says who you
are and links to example.com, or a redirect there. Prospects and filters
both check. A domain that sends mail and serves nothing looks exactly like
what it usually is.

## 3. example.com (protect it, even though it never sends cold mail)

An earlier read-only audit found no SPF/DKIM/DMARC on the main domain. That
means anyone can spoof your name convincingly. Fix it regardless of MailNex:

| Type | Name | Value |
|---|---|---|
| TXT | `@` | SPF for whoever really sends your mail, ending `-all` (or `v=spf1 -all` if nothing should) |
| TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:dmarc@example.com; fo=1` → tighten as above |
| MX / DKIM | | whatever your real mailbox provider says |

## 4. Things that are not DNS but get blamed on it

- **Reverse DNS / PTR:** irrelevant here. You send through Google/Microsoft/
  Zoho, so their IPs and their PTRs are what receivers see. Anyone selling
  you a "clean VPS IP" for this setup is selling you a different setup.
- **Domain age:** a domain registered yesterday sending cold mail today is a
  signal no record fixes. Buy outreach domains early, put the records on,
  send normal mail from the mailboxes, and let them exist for a few weeks.
- **Warmup networks:** no. Fake engagement pools are against provider terms
  and MailNex will not do it. Ramp 3–5/day per mailbox, real prospects,
  reviewed drafts.
- **Tracking domain reputation:** `t.` inherits the outreach domain's
  standing and adds its own. HTTPS, no redirects to anywhere except your own
  audit/booking pages, and never reuse a retired tracking host for a new
  domain.
- **BIMI:** needs DMARC at enforcement and usually a paid VMC. Later, if ever.

## 5. Verify like a receiver, not like an owner

1. MailNex DNS checker: SPF, DKIM, DMARC, MX all green, with the actual
   records shown.
2. Send a seed email to a Gmail and an Outlook address you own. Open
   "Show original" / message headers: **SPF pass, DKIM pass, DMARC pass**,
   aligned with the From domain.
3. Click every link in that email from your phone, on mobile data, not wifi:
   audit page, booking, unsubscribe. Check the `List-Unsubscribe` header URL
   is `https://t.…` and not loopback.
4. Reply to it and watch MailNex stop the sequence.
5. Only then think about a pilot list.

Propagation is usually minutes with a 300s TTL and occasionally hours.
`dig TXT your-outreach.com @8.8.8.8` tells you what the world sees, which is
not always what your registrar's panel claims.
