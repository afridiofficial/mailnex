#!/usr/bin/env bash
# Clean demo seed, guarded. Without --confirm this is a DRY RUN that changes
# nothing. With --confirm it backs up FIRST, migrates, then seeds realistic
# fictional .test data. Point DATABASE_URL at a scratch DB to rehearse.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
_DB="${DATABASE_URL:-}"; set -a; [ -f .env ] && . ./.env; set +a; [ -n "$_DB" ] && export DATABASE_URL="$_DB"  # explicit env wins: scratch rehearsals must never hit the live DB
DBNAME="$(node -e 'console.log(new URL(process.env.DATABASE_URL).pathname.slice(1))')"
if ! echo "$*" | grep -q -- "--confirm"; then
  echo "DRY RUN — nothing changed."
  echo "Would: 1) backup '$DBNAME'  2) run migrations  3) truncate app tables  4) seed the owner + offers + .test demo brands + 4-step campaign + booking."
  echo "Run for real: bash scripts/fresh-seed.sh --confirm"
  exit 0
fi
bash scripts/backup.sh before-fresh-seed
npm run db:migrate
npm run db:seed
echo "Fresh demo seed done on '$DBNAME'. External sending is still off; set your password with: npm run set-password"
