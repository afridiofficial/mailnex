# Backups and disaster recovery

The database is the business: prospects, suppressions, claim traces,
threads, bookings, deals, encrypted mailbox credentials, and the record of
who asked never to be emailed again. Losing suppressions is not an
inconvenience, it is how you email someone who unsubscribed. Treat this
document accordingly.

**A backup that has never been restored is a hope. A backup that only exists
on the machine it protects is a smaller hope.**

## 1. What runs

```bash
bash scripts/backup-scheduled.sh --dry-run
bash scripts/backup-scheduled.sh                 # cron, 05:00 Dhaka
bash scripts/restore-rehearsal.sh --newest       # weekly, scratch DB only
bash scripts/export-everything.sh                # walk-away folder
```

`pg_dump` runs **inside the Postgres container** when the stack is up, because
pg_dump must match the server's major version and the host's client usually
doesn't. Without Docker it falls back to `scripts/backup.sh` (logical JSON:
every table plus migration tags). Both restore through
`scripts/restore.sh`. Files land in `daily/` (14), `weekly/` on Friday (8),
`monthly/` on the 1st (6), with the newest hardlinked into the backup root so
the in-app Ops screen sees it. A dump under 1 KB is refused as an error
message wearing a filename. Checksums are written beside each backup.

The in-app "back up now" button queues a request; `scripts/backup-consumer.sh`
on a five-minute cron is what actually does it and marks the job done or
failed. The API never shells out.

## 2. Encryption — do this before the first real prospect

Recommended: **age**, with the private key nowhere near the VPS.

```bash
# on your PC, once:
age-keygen -o mailnex-age-key.txt     # prints the public key: age1...
# in the VPS .env:
BACKUP_AGE_RECIPIENT=age1...
```

The VPS can then create backups it cannot read. Someone who takes the server
gets today's database — bad enough — but not two years of history, and not
your off-box copies. Store the private key in your password manager *and*
printed somewhere physical. Losing it means every encrypted backup is
decoration, which is the same as having none, discovered later.

Alternatives the script supports: `BACKUP_GPG_RECIPIENT` (public key), or
`BACKUP_PASSPHRASE_FILE` (mode 600, outside the repo — weakest, because the
passphrase lives on the box it protects). If encryption is configured but the
tool is missing, the script refuses rather than quietly writing plaintext.

## 3. Off the box

Credentials belong to rclone/aws config, never to `.env` in this repo.

```bash
rclone config            # Cloudflare R2, Backblaze B2, S3, or your own Drive
# .env:  BACKUP_RCLONE_REMOTE=r2:mailnex-backups
# or:    BACKUP_S3_URI=s3://your-bucket/mailnex
```

R2 and B2 free tiers are, at the time of writing, larger than this database
will be for years — check current terms. Whatever you choose: a *different
account* from the VPS if you can, versioning or object-lock if offered (it
turns ransomware and fat fingers into an inconvenience), and a lifecycle rule
so you are not paying to keep 2026 forever. A weekly copy pulled to your PC
is a perfectly good second copy, and it is the one you can actually rehearse
with the age key.

## 4. Rehearsals — the part everyone skips

Weekly, automatic, scratch database, counts printed, result logged to
`.local/logs/restore-rehearsals.log`. `restore-rehearsal.sh` has no `--live`
flag at all: the thing cron runs should be incapable of the dangerous act.

Monthly, by hand, the real one: pull an **off-box encrypted** copy to your
PC, decrypt with the key that lives there, restore into scratch, and look at
it — leads, campaigns, suppressions, a thread you remember, a booking. That
tests the bucket, the key, the file and you, which is four more things than
the cron job tests. Time it. That number is most of your recovery time.

This path has already earned its keep once: in Wave 7 a seed rehearsal ran
against the live demo database by mistake, and the backup-first rule restored
it exactly (121 leads / 54 campaigns / 135 messages). No real data existed to
lose. Next time it might.

## 5. The 30-minute recovery

Scenario: the VPS is gone, suspended, corrupted or untrusted. You have an
encrypted backup, the age key, `.env` secrets in your password manager, and
the source (release zip or private repo).

| Min | Do |
|---:|---|
| 0–2 | **Stop the bleeding first.** If the old box might still be sending, kill it at the provider console. Two MailNexes with the same mailboxes will double-send and argue about caps. One writer, always. |
| 2–7 | New Ubuntu 24.04 box, any provider, Singapore or Frankfurt. SSH key, 2FA at the provider. |
| 7–12 | Source onto the box (unzip or `git clone` the private repo). `bash scripts/install-vps.sh --domain … --tracking-domain …` — but **restore your old `.env` secrets first** if you have them, or saved mailbox/AI credentials in the backup will not decrypt. |
| 12–17 | Pull the newest backup, decrypt, `bash scripts/restore.sh <file> --scratch`, compare counts with what you remember. Only then `--live --confirm`. |
| 17–22 | DNS: point `app.` and `t.` A records at the new IP. Low TTLs (300s) set in advance are what make this minutes instead of hours. Caddy gets certificates by itself once DNS lands. |
| 22–27 | Log in, 2FA, check: suppression count, campaigns and caps used today, worker heartbeat, dead letters, a thread, a booking. **Keep the kill switch on until this list is done.** |
| 27–30 | Seed email to yourself, click every link, then release the kill switch. Write down what happened while you still remember. |

What makes it 30 minutes instead of a weekend: backups off-box, secrets in a
password manager, low DNS TTLs, a rehearsal in the last month, and this page.
What you lose in the worst case is everything since the last backup — with a
daily cron, up to a day of replies and bookings. Replies still exist in the
mailbox itself and IMAP sync will re-read them; bookings made in that window
are the real loss, which is an argument for a second daily backup once calls
are actually being booked.

## 6. Smaller disasters

- **Bad update.** `bash scripts/update.sh --rollback`. Code only; schema stays
  newer and additive. Database restore is a separate, awake decision.
- **Deleted or corrupted data, box fine.** Restore the backup into *scratch*,
  look at both, and copy back the specific thing. Restoring over live data to
  fix one table throws away everything since.
- **Lost `APP_SECRET` / `MAILBOX_ENCRYPTION_KEY`.** Saved mailbox and AI
  credentials cannot be decrypted, old tracking links die. Reconnect
  mailboxes, re-enter keys, accept the dead pixels. There is no recovery
  backdoor, which is the point of encryption.
- **Lost owner password.** `docker compose exec -it api npm run set-password`
  from the box. Lost 2FA: recovery codes, which you stored offline.
- **Disk full.** `docker system df`, `docker builder prune`, old backups,
  logs. Postgres with a full disk stops writing and complains; it rarely
  corrupts. The Ops disk alert exists so you hear about 80%, not 100%.
- **Provider suspends the box.** This is why backups are elsewhere and why
  you send through your mailbox provider rather than the VPS IP. Rebuild
  elsewhere, argue with support afterwards.
- **You suspect compromise.** Do not "clean" it. New box, restore a backup
  from *before* the suspicion, rotate every secret in `.env`, reconnect
  mailboxes with new app passwords, revoke API keys and webhook secrets in
  Settings, change the owner password and re-enrol 2FA. A restored database
  with old credentials is the same incident with a new IP.

## 7. Retention and privacy

Backups contain prospect personal data and encrypted credentials. 14/8/6 is
a recovery policy, not an archive: old backups are also old copies of data
someone may have asked you to delete. If you honour a deletion request, note
the date; backups older than that still contain the person until they age
out, and a restore from one must re-apply the deletion. Suppressions are the
exception that must survive everything — never "clean up" a suppression list
to make a backup smaller.
