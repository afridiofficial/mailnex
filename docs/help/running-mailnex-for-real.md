---
title: "Running MailNex for real: PC, VPS, backups and ops"
slug: "running-mailnex-for-real"
category: "Operations"
summary: "Where MailNex should live, how the installers work, what Ops is watching, and the drills to do before a pilot — with what has never run live said first."
summary_bn: "MailNex কোথায় চলবে, ইনস্টলার কীভাবে কাজ করে, Ops কী নজর রাখে, আর পাইলটের আগে কোন ড্রিলগুলো করতে হবে — যা কখনো লাইভ চলেনি তা সবার আগে বলা আছে।"
keywords: ["vps", "pc", "docker", "install", "https", "caddy", "backup", "restore", "ops", "alerts", "monitoring", "chaos", "update", "rollback"]
updated: "2026-12-12"
---

# Running MailNex for real

**Honest state first.** None of this has run on a real VPS or in Docker
anywhere yet: the build environment has no Docker, no Windows and no
server, and no provider has been chosen or paid for. What is proven: the
compose files parse and their safety properties are asserted by tests,
every script passes its dry run, memory numbers are measured from the
running demo, the encrypted backup and scratch-restore path was exercised
for real, and the load test ran against the live demo. The first install
is a test with good instructions, not a formality. Budget an evening, keep
the logs, and do it while the data is still demo data.

## Where it should live

Short version of `docs/WHERE-TO-RUN-MAILNEX.md`: **your PC now, a small
VPS when the pilot is real.** Not for professionalism — for clocks. US and
UK business hours are Dhaka's evening and night, and prospect-timezone send
windows, reply sync, stop-on-reply and reminders all assume the machine is
awake while you are asleep. The PC stays the demo and the restore-rehearsal
machine. Measured size: roughly 0.7 GB of RAM running, so 2 GB with swap
works and 4 GB is comfortable; 2 vCPU, 40 GB disk, Ubuntu 24.04, a public
IPv4. Check outbound 465/587/993 before paying anyone — MailNex sends
through your mailbox provider, so you need those ports open, not a clean
sending IP and not port 25. Prices in the full guide are ranges to
sanity-check, never quotes, and paying from Bangladesh (internationally
enabled card, monthly billing) decides more than any spec.

## Installing

- **PC:** `scripts/install-pc.ps1 -DryRun`, read it, then run it for real.
- **VPS:** `bash scripts/install-vps.sh --dry-run`, then with your domains.

Both generate secrets locally into a private `.env` they never print and
never overwrite, build, migrate, and create **exactly one owner row** —
your profile with a hidden, twice-typed password, paused, external sending
off, zero demo prospects. Fictional demo data is a separate, explicit
choice (`--seed-demo` / `-SeedDemo`). Neither installer opens a firewall
port, touches SSH, signs you up for anything, or enables sending. Then, in
order: 2FA before the URL is public, `harden-vps.sh --dry-run`, a backup,
the DNS checklist, and a restore you have watched succeed.

## Domains and HTTPS

Two names: the app (dashboard, booking, audit pages, unsubscribe page) and
a tracking subdomain of the **outreach** domain that serves only tracking
and the unsubscribe endpoint. Cold mail never comes from example.com.
Caddy gets HTTPS automatically once DNS points at the box — check DNS from
your PC first, because Let's Encrypt rate-limits repeated failures. This is
load-bearing, not cosmetic: in pilot or live mode the send gate blocks cold
mail outright (`NO_PUBLIC_UNSUBSCRIBE_URL`) until `WEB_BASE_URL` is
reachable public HTTPS. A dead unsubscribe link in a real inbox is worse
than no send, and there is no override flag.

## What Ops watches

**System → Ops** has eight tabs: overview, monitoring, alerts, backups,
logs and audit, security, updates and maintenance, and run-it-for-real.
Fourteen alert rules (database, Redis, worker heartbeat, queues, dead
letters, outbox, disk, memory, error rate, bounce spike, disconnected
mailboxes, stale backup, certificate expiry, security posture), each with
a runbook. The rules that matter most are the honesty ones: **null means
not measured**, never zero and never green; a rule that becomes unmeasured
never auto-resolves; info notes never paint the box red; and a queued
backup request is not a backup. Alert thresholds are yours to tune and no
send gate reads them. External alert delivery is opt-in per channel
("Box health") and untested live until your own Telegram or Discord exists.

## Backups, updates, drills

- Encrypted scheduled backups (`scripts/backup-scheduled.sh`), a consumer
  that turns the in-app request into a real dump, and
  `scripts/restore-rehearsal.sh` — **a listing is not a restore proof**.
  Keep the private key off the VPS and copies off the box.
- Updates are local-marker only: MailNex never phones home.
  `scripts/update.sh` backs up first, refuses a zip carrying keys, and
  never auto-restores data. Rollback is the backup plus the old folder.
- Chaos drills (`scripts/chaos.sh`) are demo-only, Docker-only, and back up
  first. The question is never "does it crash" — it is whether anything
  sends twice, sends to someone suppressed, resets a cap, or comes back
  believing a lie. Record every drill in `docs/ops/CHAOS-LOG.md`. The
  worker/Redis/Postgres container drills have **not** run yet; they belong
  on the PC or VPS, in demo, before a pilot.

## Booking mail in pilot

Confirmations and reminders use a separate transactional account
(`TRANSACTIONAL_*`), never the cold mailbox. Pilot defaults to none and
fails closed by name — the booking row still saves, the confirmation waits.
Mailpit is refused outside demo. Untested live: book yourself first.

Full detail: `docs/DEPLOYMENT.md`, `docs/DISASTER-RECOVERY.md`,
`docs/VPS-SECURITY.md`, `docs/DNS-CHECKLIST.md`, `docs/UPGRADE.md`.
