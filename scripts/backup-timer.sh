#!/usr/bin/env bash
# MailNex backup timer — the compose `backup` profile runs this loop so a
# fresh install backs up without the owner remembering cron. It does two jobs:
#   1. every 5 minutes: honour an in-app "back up now" request (consumer)
#   2. once a day at BACKUP_HOUR_DHAKA (default 05, after the US day):
#      the scheduled backup (dump, encrypt if configured, retain, off-box)
# Host cron remains a fine alternative; do not run both.
#   bash scripts/backup-timer.sh --dry-run   # print the plan, change nothing
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
HOUR="${BACKUP_HOUR_DHAKA:-5}"
case "$HOUR" in ''|*[!0-9]*) echo "BACKUP_HOUR_DHAKA must be 0-23" >&2; exit 2;; esac
[ "$HOUR" -le 23 ] || { echo "BACKUP_HOUR_DHAKA must be 0-23" >&2; exit 2; }
if [ "${1:-}" = "--dry-run" ]; then
  echo "backup timer plan: consumer check every 300s; scheduled backup daily at ${HOUR}:00 Asia/Dhaka"
  echo "compose: docker compose --profile backup up -d backup"
  exit 0
fi
echo "backup timer: consumer every 300s, scheduled daily at ${HOUR}:00 Asia/Dhaka"
LAST_DAY=""
while true; do
  bash scripts/backup-consumer.sh || echo "backup consumer failed (will retry in 5m)"
  DAY="$(TZ=Asia/Dhaka date +%F)"; NOW_H="$(TZ=Asia/Dhaka date +%-H)"
  if [ "$NOW_H" = "$HOUR" ] && [ "$LAST_DAY" != "$DAY" ]; then
    LAST_DAY="$DAY"
    bash scripts/backup-scheduled.sh || echo "scheduled backup FAILED — see Ops; will retry tomorrow or on request"
  fi
  sleep 300
done
