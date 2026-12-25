#!/usr/bin/env bash
# Chaos drills for a NON-Docker run (this VM, or the owner's PC without compose).
# scripts/chaos.sh is the Docker version; this one only ever touches the
# local demo processes it can identify by pid file, and only with --apply.
#
#   bash scripts/chaos-local.sh              # plan + invariants, changes nothing
#   bash scripts/chaos-local.sh worker --apply
#   bash scripts/chaos-local.sh api --apply
#
# Invariants after any drill: no double send (idempotency), suppression
# still checked last, caps not reset, dashboard says the truth about the
# gap, /book fails closed while the API is down. Demo only, external OFF.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
WHAT="${1:-plan}"; APPLY=0
for a in "$@"; do [ "$a" = "--apply" ] && APPLY=1; done
case "$WHAT" in plan|worker|api|web) ;; *) echo "usage: chaos-local.sh [plan|worker|api|web] [--apply]" >&2; exit 2;; esac
cat <<'EOF'
Local chaos drills — what must be true afterwards, every time:
  1. No email sent twice, none to a suppressed address (gate re-checks last).
  2. Queued work resumes or dead-letters with a reason. Never silence.
  3. Rolling-24h caps survive the restart (they live in Postgres/Redis).
  4. Ops/dashboard show the heartbeat gap instead of a calm green screen.
  5. /book errors honestly while the API is down; it invents nothing.
EOF
MODE="$(grep -E '^SENDING_MODE=' .env 2>/dev/null | cut -d= -f2)"; EXT="$(grep -E '^EXTERNAL_SENDING_ENABLED=' .env 2>/dev/null | cut -d= -f2)"
[ "${MODE:-demo}" = demo ] || { echo "SENDING_MODE is '${MODE}' — drills are demo-only." >&2; exit 1; }
[ "$EXT" = "true" ] && { echo "EXTERNAL_SENDING_ENABLED=true. Absolutely not." >&2; exit 1; }
echo "health before: $(curl -s --max-time 5 http://127.0.0.1:54000/health || echo unreachable)"
[ "$WHAT" = plan ] && { echo "Plan only. Run one: bash scripts/chaos-local.sh worker --apply"; exit 0; }
PIDF=".local/pids/${WHAT}.pid"
[ -f "$PIDF" ] || { echo "No $PIDF — cannot identify the $WHAT process safely, refusing to guess by name." >&2; exit 1; }
PID="$(cat "$PIDF")"
kill -0 "$PID" 2>/dev/null || { echo "$WHAT pid $PID is not running." >&2; exit 1; }
[ "$APPLY" = 1 ] || { echo "Would: backup, kill -9 $WHAT (pid $PID), restart via scripts/dev.sh, re-check health. Add --apply."; exit 0; }
echo "Backup first — chaos without a backup is just damage."
bash scripts/backup-scheduled.sh --label "before-chaos-local-$WHAT" || { echo "backup failed; not breaking anything" >&2; exit 1; }
kill -9 "$PID"; echo "killed $WHAT (pid $PID); waiting 5s to observe the gap"
sleep 5
echo "health during: $(curl -s --max-time 5 http://127.0.0.1:54000/health || echo unreachable)"
bash scripts/dev.sh
echo "health after: $(curl -s --max-time 5 http://127.0.0.1:54000/health || echo unreachable)"
echo "Now verify by eye: Ops heartbeat/alerts, Today, and that no send duplicated (Mailpit count)."
