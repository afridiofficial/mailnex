#!/usr/bin/env bash
# Clean realistic demo seed v2, guarded. DRY RUN without --confirm.
# With --confirm: backup FIRST (always), migrate, truncate app tables, seed
# fictional .test data. Point DATABASE_URL at a scratch DB to rehearse.
# This wipes the target database's app tables — never run it on real data.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
if [ -z "${DATABASE_URL:-}" ] && [ -f .env ]; then set -a; . ./.env; set +a; fi
: "${DATABASE_URL:?DATABASE_URL is not set (private .env)}"
DBNAME="$(node -e 'console.log(new URL(process.env.DATABASE_URL).pathname.slice(1))')"
if ! echo "$*" | grep -q -- "--confirm"; then
  echo "DRY RUN — nothing changed."
  echo "Would: 1) backup '$DBNAME'  2) migrations  3) truncate app tables  4) seed v2 (12 fictional .test brands, simulated thread/booking, fictional client at \$0)."
  echo "Run for real: bash scripts/demo-seed-v2.sh --confirm"
  exit 0
fi
# A seed is a wipe. The default live demo DB needs a second, explicit word —
# added after a rehearsal command chain failed open onto it (backup restored
# it exactly, which is the whole point of backup-first).
if [ "$DBNAME" = "mailnex" ] && ! echo "$*" | grep -q -- "--i-mean-the-live-demo"; then
  echo "REFUSED: '$DBNAME' is the live demo database. Rehearse on a scratch DATABASE_URL,"
  echo "or say it plainly: bash scripts/demo-seed-v2.sh --confirm --i-mean-the-live-demo"
  exit 1
fi
bash scripts/backup.sh before-demo-seed-v2
npm run db:migrate
bash scripts/run.sh npx tsx packages/db/src/seed-v2.ts
echo "Demo seed v2 done on '$DBNAME'. External sending is still off. Set your password: npm run set-password"
