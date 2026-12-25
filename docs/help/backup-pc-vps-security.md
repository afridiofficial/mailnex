---
title: "Backup, PC or VPS, and security"
slug: "backup-pc-vps-security"
category: "Operations"
summary: "Tested backups, the honest PC-versus-VPS trade, 2FA, and the small list of secrets that must never leave your machine."
summary_bn: "পরীক্ষা করা ব্যাকআপ, PC নাকি VPS সেই সৎ হিসাব, 2FA — আর যে অল্প কিছু সিক্রেট কখনোই আপনার মেশিনের বাইরে যাবে না।"
keywords: ["backup", "restore", "vps", "pc", "docker", "2fa", "totp", "security", "tunnel"]
updated: "2026-12-11"
---

# Backup, PC or VPS, and security

MailNex holds your prospects, suppression list, encrypted mailbox passwords and AI key, proposals and client history. The suppression list alone is worth protecting like money: lose it and you could email people who told you to stop.

## Backups that are actually backups

Commands live in `docs/PC-START-GUIDE.md`; status shows in **Settings** and **System → Ops & audit**.

- `scripts/backup.sh` prefers a real database dump, with a logical JSON fallback.
- **Test the restore** into a scratch database before trusting any backup. An untested backup is a hope with a filename.
- Live restore needs an explicit confirm and backs up first. Fresh-seed without confirm changes nothing, and with confirm backs up before it touches anything.
- Backup files contain encrypted credentials as stored. Treat them as private, copy them **off the PC** (encrypted drive or private cloud), and never commit one to git.
- Losing `APP_SECRET` from your `.env` means reconnecting mailboxes and keys even with a perfect backup. Store `.env` values in your password manager.

Schedule note, honestly: backup timing is configuration in the app, not a magic daemon in every setup. Until you have watched a scheduled backup appear, run one yourself weekly and before anything scary.

## PC or VPS

**Your PC (Docker Desktop).** Free, private, loopback-only ports, nothing exposed. The costs: it only sends and syncs replies while the PC is on and awake — and your prospects' business hours are your evening and night in Dhaka. Windows sleep settings become deliverability settings. Public links (booking, audit page, unsubscribe, tracking) need a stable public address for real email, which a home PC does not naturally have. A quick tunnel is fine for looking from your phone; its URL changes on restart, so it is not what you print in a cold email.

**A small VPS.** Always on, stable domain and HTTPS for booking/audit/unsubscribe links, replies synced while you sleep. The costs: a monthly bill, and now you run a public server — updates, HTTPS, firewall and backups are yours. Choose a region sensibly for your prospects and your own access; there is no magic country that fixes a bad list.

Sensible path for most solo operators: learn and pilot carefully, move to a VPS with your own subdomain when always-on and stable links start mattering. It is a decision with a date, not a default — and 2FA goes on **before** any public host, not after.

## Security checklist

- [ ] Login password long, unique, in a password manager; lockout after repeated failures is built in
- [ ] **2FA on** (Settings → Security) before MailNex is reachable from the internet. It is TOTP with a manual setup key shown once — no QR code on purpose, because no website should draw your secret — plus recovery codes shown once. Save the recovery codes offline; they are the way back in
- [ ] `AUTH_REQUIRED=true` always; check that logged-out visits land on login
- [ ] HTTPS on any public host; token pages (audit, proposal, unsubscribe) are noindex and unframeable already
- [ ] Backups off-machine, restore tested, `.env` in the password manager
- [ ] Ops & audit skimmed weekly: who did what, including the agent

## The never-leave-the-machine list

Login password, `.env` contents, `APP_SECRET`, mailbox app passwords, DeepSeek or verification keys, 2FA setup key and recovery codes, backup files, and tokens copied out of audit/proposal/unsubscribe links. Not in chat, not in git, not in screenshots, not "just the first half". If one leaks, rotate it first and investigate second.

## Do not

- Do not run `docker compose down -v` unless you mean to delete the database, Redis, Mailpit and backups volumes.
- Do not expose the database, Redis or Mailpit ports to the internet. Ever. Only the web app, behind HTTPS and login.
- Do not share your MailNex login with a helper "just for today". It is single-user; the login is the keys to the business.
