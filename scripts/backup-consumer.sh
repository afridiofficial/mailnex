#!/usr/bin/env bash
# The host half of the in-app "back up now" button.
#
# The API never shells out (rightly): POST /api/ops/actions/backup-request
# writes an ops_jobs row and a .backup-requested.json marker, and says
# plainly that a request is not a backup. This script is what makes it one.
#
#   */5 * * * * cd /home/you/mailnex && bash scripts/backup-consumer.sh >> .local/logs/backup.log 2>&1
#
# No marker = exit 0 in milliseconds, so a five-minute cron is free.
# Marker = run the real scheduled backup (dump, encrypt, retain, off-box),
# then mark the job done/failed in the database with the file and size.
# SQL goes through the postgres container when Docker is up (production
# Postgres has no host port, by design), else through node+pg locally.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
. scripts/lib-ops.sh

DIR="${BACKUP_DIR:-$(env_get BACKUP_DIR .env)}"; DIR="${DIR:-$ROOT/.local/backups}"
MARKER="$DIR/.backup-requested.json"
[ "${1:-}" = "--dry-run" ] && { say "Would check $MARKER; if present, run backup-scheduled.sh and update ops_jobs. Marker present now: $([ -f "$MARKER" ] && echo yes || echo no)."; exit 0; }
[ -f "$MARKER" ] || exit 0
JOB="$(node -e 'try{console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).jobId||"")}catch{console.log("")}' "$MARKER")"
echo "$JOB" | grep -qE '^[0-9a-f-]{36}$' || { warn "marker has no usable job id; backing up anyway, job row left for you"; JOB=""; }

sql() {  # sql "<statement with $1..$3>" args...   — values never interpolated by hand
  local CF; CF="$(compose_file)"
  if have docker && docker compose -f "$CF" ps --status running --services 2>/dev/null | grep -qx postgres; then
    OPS_SQL="$1" OPS_A="${2:-}" OPS_B="${3:-}" OPS_C="${4:-}" \
    docker compose -f "$CF" exec -T -e OPS_SQL -e OPS_A -e OPS_B -e OPS_C postgres \
      sh -c 'psql -U mailnex -d mailnex -v ON_ERROR_STOP=1 -q -v a="$OPS_A" -v b="$OPS_B" -v c="$OPS_C" -c "$OPS_SQL"'
  else
    OPS_SQL="$1" OPS_A="${2:-}" OPS_B="${3:-}" OPS_C="${4:-}" node scripts/ops-sql.mjs
  fi
}
# psql :'a' quoting and pg $1 differ, so keep two spellings of two statements.
mark() { # mark STATUS FILE BYTES
  [ -n "$JOB" ] || return 0
  local CF; CF="$(compose_file)"
  if have docker && docker compose -f "$CF" ps --status running --services 2>/dev/null | grep -qx postgres; then
    sql "update ops_jobs set status=:'a', updated_at=now(), completed_at=case when :'a' in ('done','failed') then now() end, result=jsonb_build_object('file',:'b','bytes',:'c','consumer','scripts/backup-consumer.sh') where id='$JOB'" "$1" "$2" "$3" \
      || warn "could not update ops_jobs (the backup file itself is the truth)"
  else
    OPS_JOB="$JOB" OPS_STATUS="$1" OPS_FILE="$2" OPS_BYTES="$3" node scripts/ops-sql.mjs \
      || warn "could not update ops_jobs (the backup file itself is the truth)"
  fi
}

say "$(date -u +%Y-%m-%dT%H:%M:%SZ) backup requested in the app — running it"
mark running "" 0
if OUT="$(bash scripts/backup-scheduled.sh --label requested 2>&1)"; then
  echo "$OUT"
  FILE="$(echo "$OUT" | sed -n 's/^backup: \([^ ]*\).*/\1/p' | tail -1)"
  BYTES="$([ -f "${FILE:-}" ] && stat -c%s "$FILE" || echo 0)"
  mark done "$(basename "${FILE:-unknown}")" "$BYTES"
  rm -f "$MARKER"; ok "backup done, job marked done, marker cleared"
else
  echo "$OUT" >&2
  mark failed "" 0
  rm -f "$MARKER"   # a poison marker must not retry every five minutes forever
  die "backup failed and the job says so in Ops. Fix the cause, then press the button again."
fi
