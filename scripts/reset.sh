#!/usr/bin/env bash
set -e; ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
bash scripts/services.sh start >/dev/null
node "$ROOT/scripts/pg.mjs" resetdb
npm run db:migrate && npm run db:seed; echo "reset + migrated + seeded (demo data)"
