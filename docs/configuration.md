# Configuration

All configuration lives in a private `.env` file (gitignored). Start from
`.env.example`; never commit a real `.env`.

## Safety-critical settings

| Variable | Meaning |
|---|---|
| `SENDING_MODE` | `demo` (default), `pilot`, or live modes. Stay in demo until reviewed. |
| `EXTERNAL_SENDING_ENABLED` | Must stay `false` in demo. |
| `AUTH_REQUIRED` | Keep `true` for anything beyond a throwaway local demo. |
| `MAILBOX_ENCRYPTION_KEY` | 32+ random characters; encrypts stored mailbox credentials. |
| `APP_SECRET` | Required before saving AI/provider keys in Settings. |

## Services

`DATABASE_URL`, `MYSQL_DB`, `MYSQL_USER`, `MYSQL_HOST`, `MYSQL_PORT`,
`REDIS_URL`, `REDIS_PASSWORD`, `API_PORT`, `WEB_PORT`, `SMTP_HOST`,
`SMTP_PORT`, and `MAILPIT_HTTP` locate the database, queue, apps, and demo
inbox. Defaults bind to `127.0.0.1`.

## Public URLs (only when deploying)

`WEB_BASE_URL`, `WEB_ORIGIN`, `TRACKING_BASE_URL`, `APP_DOMAIN`, and
`TRACKING_DOMAIN` describe your public HTTPS origin. Pilot/live cold mail is
blocked without a reachable public HTTPS unsubscribe URL. Never send cold
email from your main business domain — use separate outreach domains with
SPF, DKIM, DMARC, and MX configured and verified first.

## Optional providers

AI (`AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL`), verification
(`VERIFICATION_PROVIDER`, `VERIFICATION_API_KEY`), Google
(`GOOGLE_CLIENT_ID/SECRET`), PageSpeed, transactional mail
(`TRANSACTIONAL_*`), backups (`BACKUP_*`), and alert channels are all
optional and empty by default. Mock/demo providers run without keys.
Enter real keys only in your private `.env` or the write-only Settings UI —
never in issues, screenshots, or chat.
