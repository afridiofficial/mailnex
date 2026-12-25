# MailNex on your PC — start guide (Windows-friendly)

MailNex is the owner's private system. One owner, no signup, no SaaS.
It starts in **demo mode**: external sending off, everything lands in local
Mailpit. Real email needs three switches to agree in code
(`SENDING_MODE=pilot|live`, `EXTERNAL_SENDING_ENABLED=true`, green DNS) plus
every per-email gate. Do not flip those until the pilot checklist is green
and you have decided to pilot.

> Honest state: Docker Compose has been validated as YAML and rechecked, but
> **never booted in the build environment** (no Docker there). The first boot
> on your PC is a real test — if a container complains, the log will say why.

## 1. Install

1. Install **Docker Desktop** (Windows: enable WSL 2 when it asks) and start it.
2. Put the project somewhere simple, e.g. `C:\MailNex`. Avoid OneDrive folders.
3. Open **PowerShell** in that folder (Shift+right-click → "Open in Terminal").

## 2. Private settings (`.env`)

```powershell
Copy-Item .env.example .env
notepad .env
```

Set only these to begin:

- `POSTGRES_PASSWORD` — a long random password you invent locally.
- `APP_SECRET` — 32+ random characters. In PowerShell:
  `-join ((48..57)+(97..122) | Get-Random -Count 48 | % {[char]$_})`
  This encrypts saved AI keys, signs tracking tokens, and is the mailbox
  credential fallback. **Losing it means reconnecting mailboxes and keys.**
- `MAILBOX_ENCRYPTION_KEY` — optional second random secret for mailbox app
  passwords (recommended).
- Leave `SENDING_MODE=demo` and `EXTERNAL_SENDING_ENABLED=false`.

Never put `.env`, keys, app passwords or your login password in chat, git,
screenshots or email. Not even "just the first half".

## 3. First start

```powershell
docker compose up -d --build
docker compose ps
docker compose logs -f api worker web
```

The first web build takes a few minutes. The API runs migrations itself.

Before the pilot (once, on this PC where the npm registry is reachable):
run `npm audit` in the project folder and review anything it reports —
the build sandbox's network policy blocked the audit endpoint, so Stage 4
did a manual lockfile review instead (docs/SECURITY-AUDIT-FINAL.md).
Then seed the demo once and set your password:

```powershell
docker compose exec api npm run db:seed
docker compose exec -it api npm run set-password
```

Open:

- MailNex: http://127.0.0.1:53000
- Mailpit (demo inbox): http://127.0.0.1:58025
- API health: http://127.0.0.1:54000/health

All ports are loopback-only. Nothing is exposed to your network or internet.

Everyday commands:

```powershell
docker compose up -d        # start
docker compose stop         # stop, data kept
docker compose logs -f api  # watch the API
docker compose ps           # what is running
```

Never run `docker compose down -v` unless you mean to delete the database,
Redis, Mailpit and backups volumes.

## 4. DeepSeek (optional, private)

1. Create your own DeepSeek account and key yourself.
2. In MailNex: **Settings → AI → DeepSeek**, paste the key there, set a
   monthly budget (the hard stop), save, then **Test connection**.
3. The key is encrypted and write-only. Chat can only ever say "set/not set".
4. Run the evals before trusting a model change:

```powershell
docker compose exec api npm run agent:evals
docker compose exec api npm run agent:evals -- --live
```

Live mode refuses without your key and budget. The refusal block must pass
100%; read the live answers against `docs/agent/EVALS.md` yourself.

With a key, drafts, ambiguous reply classification, reply drafts, audit
analysis, the weekly report and the operator chat route to DeepSeek — behind
claim trace, lint, budget and every send gate. Malformed or invented output
is discarded and the mock/rules fallback is used. No key = mock, $0.

## 5. Backup, restore, fresh demo

```powershell
docker compose exec api bash scripts/backup.sh
docker compose exec api bash scripts/restore.sh .local/backups/<file> --scratch
docker compose exec api bash scripts/fresh-seed.sh            # dry run
docker compose exec api bash scripts/fresh-seed.sh --confirm  # backup first, then clean demo
```

- Backup prefers `pg_dump`; without it, a logical JSON backup is written.
  Backup files contain encrypted credentials as stored — treat them as private
  and copy them somewhere off the PC.
- `--scratch` restores into a throwaway database and prints counts. Test a
  backup before trusting it. `--live` needs `--confirm` and backs up first.
- Fresh-seed without `--confirm` changes nothing.

## 6. Seeing it from your phone (tunnel)

Do this only with login on (`AUTH_REQUIRED=true`, password set) and only when
you need it. A quick tunnel URL is public while it runs and changes on restart:

```powershell
# install cloudflared yourself, then:
cloudflared tunnel --url http://127.0.0.1:53000
```

Stop it with Ctrl+C when done. For anything permanent, use a named tunnel or
a VPS with HTTPS and your own domain — a decision, not a default. Tracking
and booking links in real email need stable public URLs
(`TRACKING_BASE_URL`, `WEB_BASE_URL`), ideally a subdomain you own.

## 7. Before a real pilot

Use **Pilot plan + launch checklist** in the app. In short:

1. Outreach domains only — never example.com. Add the exact SPF/DMARC
   records MailNex shows; DKIM and MX values come from your provider.
2. Connect mailboxes (app passwords in the app, never chat), DNS all green,
   ramp from 3–5/day. No fake warmup.
3. Business address, confirmed offer, verification key, your own list.
4. Prepare a 30–50 reviewed pilot, read every step-1 draft, seed-test
   yourself, choose tracking Option A or off on purpose.
5. Only then, in `.env`: `SENDING_MODE=pilot`, `EXTERNAL_SENDING_ENABLED=true`,
   restart, and launch from the checklist. Keep the kill switch within reach.

Live IMAP/SMTP, real verification and DeepSeek were all code-complete but
untested live at build time (no keys or mailboxes in the build environment).
Your first pilot is also their first watched test — small is the point.

## 8. If something is wrong

- `docker compose ps` — is a container restarting?
- `docker compose logs --tail 100 api worker` — the plain error is usually there.
- Health page / `http://127.0.0.1:54000/health` — DB and Redis truth.
- Emails "not sending" is often a gate working: Today and the agent's
  "why were emails blocked?" name the reason. Do not work around a gate.
- Forgot the login password: `docker compose exec -it api npm run set-password`.

## Wave 7 additions (0.7.0)

- **Clean demo:** `bash scripts/demo-seed-v2.sh` is a dry run; `--confirm`
  backs up first, then replaces the target DB with 12 fictional `.test`
  brands. Never run it on real data.
- **Release zip:** `bash scripts/release-zip.sh` builds a verified source zip
  in `.local/releases/` (no `.env`, `.local`, `node_modules`, `.git`).
  Upgrading: `docs/UPGRADE.md` — backup first, keep your `.env`.
- **Help in the app** comes from `docs/help/*.md`; edit those files and the
  API picks changes up with no restart.
- **Optional integrations, your accounts only:** Google Calendar needs an
  OAuth client you create (`GOOGLE_CLIENT_ID/SECRET` in private `.env`,
  redirect URI exact); PageSpeed takes an optional `PAGESPEED_API_KEY`;
  personal API keys, webhooks and Telegram/Discord alerts are created in
  Settings → Integrations and shown once. Demo mode refuses external
  webhook/alert/Sheets/PageSpeed calls on purpose.
- **Money screens take no payment.** Invoices are records with a private
  link; you mark them paid by hand. Never enter card details anywhere in
  MailNex — there is no field for them, deliberately.
