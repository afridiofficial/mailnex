# VPS security — the box, the app, and the monthly list

Threat model, plainly: one owner, a public login page, public token pages,
mailbox app passwords encrypted in a database, prospect data, and a system
that can send email as you. Nobody is mounting a targeted operation against
MailNex Owner. What actually happens to small VPSes is automated SSH brute
force within minutes of the IP existing, scanners looking for open Postgres
and Redis, credential stuffing, and the owner locking themselves out or
leaking a key into a screenshot. Defend against those, well.

## 1. The box

```bash
bash scripts/harden-vps.sh --dry-run
bash scripts/harden-vps.sh --apply
bash scripts/harden-vps.sh --apply --ssh-key-only   # after key login works
```

Unattended security upgrades (reboot 05:30 local only when a kernel demands
it), UFW default-deny with SSH rate-limited plus 80/443, fail2ban on sshd
with escalating bans, Docker log rotation and live-restore, a small sysctl
baseline, `.env` mode 600. SSH password login is only disabled with an
explicit flag, a key already present, and a confirmation — because the
classic way to lose a VPS is a hardening script.

**The Docker firewall trap.** Docker publishes ports through its own iptables
rules, which UFW does not govern. A container bound to `0.0.0.0` is public
even while UFW says deny, and `ufw status` will look reassuring the whole
time. That is why `docker-compose.prod.yml` binds web and API to `127.0.0.1`
and gives Postgres and Redis **no host ports at all**. The compose file is
the real firewall; UFW is the second one. If you ever edit a `ports:` line,
you are editing your firewall.

Verify from outside, from your PC, not from the box:

```bash
nmap -Pn -p 22,80,443,5432,6379,53000,54000,58025,1025 app.your-domain.com
```

22, 80 and 443 open. Everything else closed or filtered. Anything else is a
stop-and-fix, today.

Also: a non-root sudo user for daily work, ed25519 keys, the provider console
tested once so you know it works, 2FA at the provider and the registrar, and
nothing else on this box. Every extra service is another login page you
forgot about. Most VPS disks are not encrypted at rest in any way that
protects you from the provider or a stolen snapshot — provider account 2FA
and snapshot access are the real controls.

## 2. The app, as built

- Login: scrypt hashes, 5 failures → 15-minute lockout, optional TOTP 2FA
  with recovery codes, sessions server-side, `HttpOnly; SameSite=Lax`
  cookies with `Secure` behind HTTPS. **Turn 2FA on before the box is
  public.** A password-only login on the internet is the weakest part of this
  entire system, and it is a five-minute fix.
- CORS allowlist (not reflect-any-origin), CSRF origin and fetch-site checks
  on mutations, rate limits, per-route CSP, `frame-ancestors 'none'` except
  `/book` for example.com, noindex/no-store on token pages, tokens masked
  in logs, secrets write-only and never returned by the API.
- Mailbox credentials and AI keys AES-256-GCM encrypted with keys that live
  only in `.env`. Personal API keys hashed and scoped, with no send endpoint
  at all. Webhooks HMAC-signed.
- Containers: non-root, read-only rootfs, all capabilities dropped,
  `no-new-privileges`, memory ceilings, capped logs, healthchecks.
- The gates are a security control too: suppression re-checked last, caps in
  Redis and Postgres rather than process memory, kill switch, three switches
  before anything real can send, and no agent tool that can flip them.

Known edges, said out loud: the API trusts `X-Forwarded-*`, so it must only
ever be reachable through your own proxy; CSP allows `script-src
'unsafe-inline'` for Next's bootstrap (the real defence is that prospect and
model text render as React nodes, never HTML); Redis's password is visible in
its container process list; there is no WAF, and a single-operator dashboard
does not need one.

## 3. Secrets

`.env` mode 600, generated on the box, never in git, chat, screenshots, zips
or image layers (`.gitignore`, `.dockerignore` and the release script all
enforce it, and the release script refuses key-shaped strings in source).
Secrets travel by environment or file, never argv, because argv is visible in
`ps`. Backups encrypted with a key that is not on the box. `APP_SECRET` and
`MAILBOX_ENCRYPTION_KEY` also in your password manager — a backup you cannot
decrypt credentials from is half a backup.

If a secret leaks: rotate it, do not debate whether it was really seen.
Mailbox app passwords are per-app and revocable in a minute; that is why
MailNex uses them.

## 4. Dependencies

```bash
npm audit                 # on your PC or VPS
node scripts/sbom.mjs     # CycloneDX SBOM + licence list from the lockfile
bash scripts/pin-images.sh
```

**`npm audit` could not be run in the build environment** — the VM's egress
returns `403 policy_denied` for the npm audit endpoint (tried 12 Dec 2026).
So there is no audit result to report here, and inventing one would be worse
than the gap. Run it on your machine before the pilot and monthly after.

How to act on it without breaking your week: `npm audit` first, read what is
actually reachable (a dev-only ReDoS in a build tool is not your login page),
`npm audit fix` for patch/minor, and treat `npm audit fix --force` as a
major-version upgrade project with tests, not a cleanup command. Never let an
audit fix ride along silently in the same change as a feature. Container
images: `docker compose pull` deliberately, monthly, watching health —
never auto-updated at 3am, and a Postgres major version is a migration with
a rehearsal, not a tag change.

Licences: `scripts/sbom.mjs` lists every package and calls out copyleft.
Redis changed licensing after 7.2 — check the terms for the exact version you
run if MailNex ever stops being purely your own system. It is your own system
today, which is why this is a note and not a project.

## 5. Audit trail and retention

Automation actions and events are append-only in the database; undo writes a
new row rather than erasing history. That is what lets you answer "why did
this send, who approved it, what did the agent do" months later. Keep it.
Disk is cheap and text is small; if retention ever matters, archive by year
rather than deleting, and never prune suppressions.

Proxy and container logs rotate at 10 MB × 5 per service. Token URLs and
cookies are stripped. There is no third-party log shipping: prospect data in
someone else's platform is a processing decision, not a convenience.

## 6. The monthly list (15 minutes, Friday)

- [ ] `docker compose ps` — everything healthy, no restart loops
- [ ] Ops screen: heartbeat, dead letters, disk, certificate days left, backup age
- [ ] Restore rehearsal log has a recent OK; pull one off-box backup to the PC
- [ ] `npm audit`, `docker compose pull` for base images, `sudo apt update && apt list --upgradable`
- [ ] fail2ban and SSH log glance: `sudo fail2ban-client status sshd`
- [ ] Outside port check still shows only 22/80/443
- [ ] API keys, webhooks and alert channels in Settings: still all yours, still all needed?
- [ ] Mailbox health, DMARC reports, blocklist check on the outreach domain
- [ ] Disk: `df -h`, `docker system df`
- [ ] One seed email to yourself, links clicked

Quarterly: rotate mailbox app passwords, review who has provider/registrar
access (it should be you), re-read `docs/DISASTER-RECOVERY.md`, and do a full
rebuild rehearsal on a throwaway box if the business now depends on it.

## 7. If something looks wrong

Kill switch on first — stopping sends is always safe and always reversible.
Then look: Ops errors, `docker compose logs --tail 200 api worker`, fail2ban,
`last`, provider console. If you suspect compromise rather than a bug, do not
clean the box: new box, backup from before the suspicion, every secret
rotated, mailboxes reconnected with new app passwords, API keys revoked,
password changed, 2FA re-enrolled. `docs/DISASTER-RECOVERY.md` §6.
