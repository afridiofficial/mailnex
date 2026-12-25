# Upgrading MailNex (the owner's PC or VPS)

Rule one: **backup before anything, and never upgrade on a sending day you
cannot afford to lose.** Migrations are forward-only and additive so far;
the backup is your undo.

## The short version
1. `bash scripts/backup.sh before-upgrade` — check the file exists and is not tiny.
2. Stop the app (Docker: `docker compose down`; local: `bash scripts/stop.sh`).
3. Unzip the new release **beside** the old folder (e.g. `MailNex-0.8.0`),
   or pull/copy over the old one **without** touching `.env` or `.local/`.
   The release zip never contains `.env`, `.local`, `node_modules` or `.git`,
   so it cannot overwrite your secrets — but a careless delete can.
4. Copy your private `.env` into the new folder if you unzipped beside.
   Compare with the new `.env.example` and add any new optional lines.
5. Start it (Docker: `docker compose up -d --build`; local: `bash scripts/dev.sh`).
   The API runs migrations on boot in Docker; locally run `npm run db:migrate`.
6. Check: login works, `/health` says `{ok,status,time}` and nothing else
   (mode/version/services moved behind login, Ops tab), dashboard counts
   match before, suppression count unchanged, a draft still shows its claim
   trace. Then leave the old folder alone for a week.

## If something is wrong
- Do not "fix" data by hand in SQL. Stop, keep the logs, restore the backup
  into a **scratch** database first (`bash scripts/restore.sh <file> --scratch`)
  and compare. Restoring over live data is the last resort, with a second
  backup of the broken state taken first.
- `APP_SECRET` changed or lost? Saved AI keys, webhook/alert secrets and old
  tracking links stop working. Re-enter keys in Settings; never paste secrets
  into chat to debug.
- Migration failed halfway? Postgres migrations here are transactional per
  file; read the error, fix the cause (usually disk or a stopped DB), re-run.
  Never edit an applied migration file.

## Version notes
- **0.8.0**: migration `0007` (ops metrics snapshots, alert events, ops jobs
  + 5 read indexes), additive only. Deployment layer: PC/VPS installers,
  demo vs production compose, Caddy/nginx, encrypted scheduled backups +
  restore rehearsal, safe updates/rollback, VPS hardening, load/chaos
  scripts. Ops monitoring with 14 alert rules, redacted logs, weekly ops
  report, 162 agent tools. **Behaviour changes to know before upgrading:**
  public `/health` is now only `{ok,status,time}`; pilot/live cold mail is
  gate-blocked (`NO_PUBLIC_UNSUBSCRIBE_URL`) until `WEB_BASE_URL` is
  reachable public HTTPS; booking mail needs `TRANSACTIONAL_*` SMTP in
  pilot/live (default none, fails closed by name; Mailpit refused there);
  forwarded headers trusted only from loopback+private (`TRUST_PROXY`).
  Fresh installs use `init-owner` (one owner row, zero demo data) instead
  of the demo seed. Docker/VPS/TLS/transactional SMTP still untested live.
  Prefer `bash scripts/update.sh --from ~/mailnex-0.8.0.zip --dry-run` first.
- **0.7.0**: migration `0006` adds 18 tables + audit video columns. No column
  drops, no data rewrites. New optional env: `GOOGLE_CLIENT_ID/SECRET/
  REDIRECT_URI/CALENDAR_ID`, `PAGESPEED_API_KEY`. Personal API keys and
  webhook secrets live in the app, not `.env`. Demo seed v2 is a **wipe** —
  only for a fresh demo, never on real data.
- **0.6.0**: migration `0005`; TOTP optional and off until the owner enrols.
- **0.4.0**: migration `0003` backfilled message kinds; tracking off by default.

## Before any real pilot (unchanged by upgrades)
Mailbox on an outreach domain (never example.com), green DNS, business
address, confirmed offer, verified list, 2FA on before any public host,
`SENDING_MODE` changed by the owner in `.env` — no UI or agent tool can do it.
