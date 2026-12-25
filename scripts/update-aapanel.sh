#!/usr/bin/env bash
# MailNex update on aaPanel (Node + PM2, no Docker, MySQL 0.9.3-mysql).
# Backup first (mysqldump of the MailNex database only). Then packages,
# build, database tables, PM2 reload, health.
# It does NOT download code by itself: first unzip the new release over this
# folder (keep your .env!), or git pull, then run this script.
# Keep the old mailnex-0.9.2.zip (PostgreSQL) as a fallback — its database
# and backups do not mix with this MySQL version.
#
# Usage: bash scripts/update-aapanel.sh [--dry-run]
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
DRY=0; [ "${1:-}" = "--dry-run" ] && DRY=1
say() { printf '\n== %s\n' "$*"; }
run() { if [ "$DRY" = 1 ]; then echo "  [dry-run] $*"; else echo "  + $*"; "$@"; fi; }

[ -f .env ] || { echo "STOP: no .env here. Run install-aapanel.sh first." >&2; exit 1; }
chmod 600 .env || true
mkdir -p logs .local/backups
DB_URL="$(grep -E '^DATABASE_URL=' .env | head -1 | cut -d= -f2- || true)"
case "$DB_URL" in
  mysql://*|mysql2://*) ;;
  *)
    if [ "$DRY" = 1 ]; then
      echo "  !!  DATABASE_URL in .env is not mysql://. A real update would STOP."
      echo "      (PostgreSQL .env = 0.9.2. Keep that zip as fallback; see guide Step 5B.)"
    else
      echo "STOP: DATABASE_URL in .env is not mysql://. Nothing was changed." >&2
      echo "A PostgreSQL .env belongs to 0.9.2 — keep mailnex-0.9.2.zip as fallback" >&2
      echo "and follow guide Step 5B for the MySQL install." >&2
      exit 1
    fi ;;
esac
unset DB_URL

say "1. Backup database first (mysqldump, MailNex database only)"
run bash scripts/backup.sh before-update

say "2. Packages and build"
run npm ci --no-audit --no-fund
if [ "$DRY" = 1 ]; then echo "  [dry-run] next build"
else (cd apps/web && NODE_OPTIONS=--max-old-space-size=1024 npx next build); fi

say "3. Database tables (migrate — safe to run again)"
if [ "$DRY" = 1 ]; then echo "  [dry-run] migrate"
else node --env-file=.env node_modules/tsx/dist/cli.mjs packages/db/src/migrate.ts; fi

say "4. Restart MailNex (PM2 reload)"
if [ "$DRY" = 1 ]; then echo "  [dry-run] pm2 reload ecosystem.config.cjs --update-env && pm2 save"
else
  pm2 reload ecosystem.config.cjs --update-env || pm2 start ecosystem.config.cjs
  pm2 save
fi

say "5. Check"
if [ "$DRY" = 1 ]; then echo "  [dry-run] curl health"
else
  for i in $(seq 1 30); do curl -fsS --max-time 3 http://127.0.0.1:54000/health >/dev/null 2>&1 && break; sleep 2; done
  echo "  API: $(curl -s --max-time 5 http://127.0.0.1:54000/health || echo DOWN)"
  echo "  Web: HTTP $(curl -s -o /dev/null -w '%{http_code}' --max-time 5 http://127.0.0.1:53000/login || echo DOWN)"
fi
cat <<'EOF'

If the new version is bad (rollback):
  1. Unzip the old release over this folder again (keep .env).
  2. Run this script again. Database tables only move forward;
     restore the mysqldump backup only if the guide/Muse tells you to,
     and test it first in a scratch database (aaPanel -> Database ->
     Add database mailnex_scratch -> Import). Never import over live data
     to "test".
EOF
echo "Done."
