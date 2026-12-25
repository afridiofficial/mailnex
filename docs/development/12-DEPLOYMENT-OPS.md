# 12 — Deployment and Operations

## 1. Environments and hosts

| Env | Host | URLs |
|---|---|---|
| `demo` | Muse VM or laptop, user-space Postgres/Redis/Mailpit (no Docker in Muse) or `docker-compose.dev.yml` elsewhere | `http://127.0.0.1:3000` (web), `:4000` (api), `:8025` (Mailpit UI) |
| `pilot`, `live` | VPS: 2 vCPU, 4 GB RAM, 60 GB SSD, Ubuntu 24.04 (Playwright needs the RAM) | `https://app.<domain>` (dashboard), `https://go.example.com` (public pages) |

Muse VM user-space setup: install Postgres and Redis binaries under `~/.local`, run with `pg_ctl` / `redis-server --daemonize yes`, Mailpit binary; ports documented in `README`; `pnpm dev` expects `DATABASE_URL`, `REDIS_URL`, `SMTP_DEV_URL`.

## 2. Docker Compose (VPS)

```yaml
# ops/docker-compose.yml
services:
  caddy:
    image: caddy:2
    ports: ["80:80", "443:443"]
    volumes: ["./Caddyfile:/etc/caddy/Caddyfile", "caddy_data:/data"]
    restart: unless-stopped
  postgres:
    image: postgres:16
    environment: { POSTGRES_DB: coldmail, POSTGRES_USER: coldmail, POSTGRES_PASSWORD: ${PG_PASSWORD} }
    volumes: ["pg_data:/var/lib/postgresql/data"]
    restart: unless-stopped
    healthcheck: { test: ["CMD-SHELL", "pg_isready -U coldmail"], interval: 10s }
  redis:
    image: redis:7
    command: ["redis-server", "--requirepass", "${REDIS_PASSWORD}", "--appendonly", "yes"]
    volumes: ["redis_data:/data"]
    restart: unless-stopped
  api:
    image: ghcr.io/<you>/coldmail-api:${TAG}
    env_file: .env
    depends_on: [postgres, redis]
    restart: unless-stopped
  web:
    image: ghcr.io/<you>/coldmail-web:${TAG}
    env_file: .env
    depends_on: [api]
    restart: unless-stopped
  worker:
    image: ghcr.io/<you>/coldmail-worker:${TAG}   # based on mcr.microsoft.com/playwright:<version>-noble
    env_file: .env
    volumes: ["app_data:/app/data"]               # audits, raw mail
    depends_on: [postgres, redis]
    restart: unless-stopped
    shm_size: "1gb"
volumes: { caddy_data: {}, pg_data: {}, redis_data: {}, app_data: {} }
```

```caddyfile
# ops/Caddyfile
app.{$APP_DOMAIN} {
  reverse_proxy web:3000
  header Strict-Transport-Security "max-age=31536000"
}
go.example.com {
  @public path /book* /a/* /u/* /api/public/*
  reverse_proxy @public web:3000
  respond 404
}
```

Migrations run as a one-off: `docker compose run --rm api pnpm db:migrate` before rolling `api`, `web`, `worker`.

## 3. Environment variables

| Var | Example / note |
|---|---|
| `NODE_ENV` | `production` |
| `SENDING_MODE` | `demo` \| `pilot` \| `live` |
| `KILL_SWITCH` | `0` |
| `DATABASE_URL` | `postgres://coldmail:...@postgres:5432/coldmail` |
| `REDIS_URL` | `redis://:...@redis:6379` |
| `APP_DOMAIN`, `PUBLIC_BASE_URL` | `app.example.com`, `https://go.example.com` |
| `SESSION_SECRET` | 32+ random bytes |
| `CREDENTIALS_KEY_V1` | 32 bytes base64 |
| `UNSUB_TOKEN_SECRET`, `BOOKING_TOKEN_SECRET`, `AUDIT_PAGE_TOKEN_SECRET` | random |
| `SUPPRESSION_PEPPER` | random, never rotate |
| `CALENDAR_FEED_KEY` | random |
| `AI_PROVIDER` | `anthropic` \| `openai` \| `mock` |
| `AI_API_KEY`, `AI_MODEL_CHEAP`, `AI_MODEL_MID`, `AI_MODEL_BEST` | set per provider's current model names |
| `AI_MONTHLY_BUDGET_USD` | `40` |
| `VERIFY_PROVIDER`, `VERIFY_API_KEY` | e.g. millionverifier |
| `PSI_API_KEY` | Google PageSpeed Insights |
| `COMPANIES_HOUSE_API_KEY` | free key |
| `TELEGRAM_BOT_TOKEN` | from BotFather |
| `RESEND_API_KEY`, `BOOKING_FROM` | `bookings@go.example.com` |
| `UPTIME_PING_URL` | heartbeat URL from uptime service |
| `SEED_INBOXES` | comma list of the owner's own test inboxes |
| `BACKUP_TARGET` | rclone remote, e.g. `b2:coldmail-backups` |
| `BACKUP_PASSPHRASE` | for `age`/gpg encryption |

`packages/shared/config.ts` validates all of these at boot; missing required var → exit 1 with the var name.

## 4. CI/CD

GitHub Actions:

1. `lint`, `typecheck`, `test` (Testcontainers Postgres + Redis), `pnpm audit`.
2. On `main` tag `v*`: build 3 images, push to GHCR.
3. Deploy: SSH to VPS → `TAG=vX docker compose pull && docker compose run --rm api pnpm db:migrate && docker compose up -d`.
4. Post-deploy smoke: `curl https://app.../health` must return `ok:true`.

Deploys never happen inside the owner's sleep window unless the kill switch is on.

## 5. Backups and restore

- `backup` job 05:00 Dhaka: `pg_dump -Fc` → encrypt with `age` → `rclone copy` to off-box target; also tar `app_data/mail` weekly.
- Keep 14 daily, 8 weekly, 6 monthly.
- Restore drill (week 2, then monthly): fresh VPS or local Docker → `pg_restore` → boot with `KILL_SWITCH=1` → verify counts and a lead timeline → record in `ops/restore-log.md`.

## 6. Monitoring

| Signal | Tool | Alert |
|---|---|---|
| Worker alive | heartbeat → uptime service (e.g. healthchecks-style) | Telegram after 5 min silence |
| Site up | uptime check on `/health` and `/book/audit-call` | Telegram |
| Queue backlog | `/health` queues; rule: `sender` waiting > 200 or failed > 0 in 1 h | Telegram danger |
| Disk | daily job checks `df`; > 80% | Telegram info |
| Errors | pino logs to file with logrotate; `docker compose logs` | — |

## 7. Runbooks

**Bounce spike / campaign paused** — open Campaign → pause reason → check list quality and DNS; re-verify list; resume only after fix; consider lowering daily new cap.

**Mailbox disconnected** — generate a new app password in Google account → Infrastructure → mailbox → Reconnect → Test → state returns; sticky enrollments resume.

**Spam complaint** — stays suppressed; review the draft and list source; if 2 complaints in 7 days on a campaign, keep it paused and change list or offer.

**Provider restriction (Google account limited)** — kill switch on; mailbox `burned`; do not create a replacement immediately; review volume, list and complaints first.

**Worker dead** — `docker compose ps`, `docker compose logs worker --tail 200`, `docker compose restart worker`; boot routine rebuilds caps.

**Restore** — §5.
