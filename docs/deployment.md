# Deployment

Read [SECURITY.md](../SECURITY.md) first. Never expose a demo install with a
weak password, and never enable external sending on an unreviewed setup.

## Docker on a VPS

Use `docker-compose.prod.yml`: database/Redis have no host ports, Redis
requires a password, secrets are required (no defaults), Mailpit is behind
the `demo` profile, and Caddy HTTPS is behind the `https` profile. Put the
app behind your reverse proxy with a real domain and TLS, set
`WEB_BASE_URL`/`WEB_ORIGIN` to that origin, and keep the API loopback-only
behind the web proxy.

## aaPanel

Node 22 + PM2, one MySQL database, Redis on localhost:

```bash
bash scripts/install-aapanel.sh --dry-run
bash scripts/install-aapanel.sh
bash scripts/backup.sh          # mysqldump of the MailNex database only
bash scripts/update-aapanel.sh  # backs up first, then updates
```

`ecosystem.config.cjs` runs web (127.0.0.1:53000), API (54000), and worker
under PM2 with logs in `logs/`. Point your aaPanel/Nginx site at the web
port and terminate TLS there.

## Backups and updates

Back up the database and your private `.env` (separately, encrypted, off-box).
Test restores into a scratch database, never over live data. Update by
tag/release, read the changelog, and keep the previous version's backup until
the new one is verified healthy.
