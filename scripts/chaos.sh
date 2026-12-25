#!/usr/bin/env bash
# Break MailNex on purpose, in the demo, and watch it come back.
#
#   bash scripts/chaos.sh                    # plan only (default)
#   bash scripts/chaos.sh worker --apply
#   bash scripts/chaos.sh redis --apply
#   bash scripts/chaos.sh api|web|postgres|all --apply
#
# The question is never "does it crash" — everything crashes. It is: does
# anything SEND TWICE, send to someone suppressed, lose a reply, or come
# back believing a lie? Each drill below states what must be true after.
#
# Hard guards: demo mode only, external sending must be off, Docker stack
# only (killing user-space processes by name is how you kill the wrong
# thing), one service at a time unless you say all, and a backup first.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
. scripts/lib-ops.sh

WHAT="${1:-plan}"; APPLY=0; CF="${MAILNEX_COMPOSE_FILE:-docker-compose.yml}"
for a in "$@"; do [ "$a" = "--apply" ] && APPLY=1; done
case "$WHAT" in plan|worker|api|web|redis|postgres|all) ;; *) die "usage: chaos.sh [worker|api|web|redis|postgres|all] [--apply]";; esac

cat <<'EOF'
MailNex chaos drills — what must be true afterwards, every time:
  1. No email sent twice (idempotency keys) and none sent to a suppressed
     address (suppression is re-checked last, inside the gate, after restart).
  2. Queued work resumes or lands in dead letters with a reason. Silence is
     the only unacceptable outcome.
  3. Caps are not reset by a restart: rolling-24h counts live in Postgres
     and Redis slots, not in a process's memory. A restart must never be a
     way to send more today.
  4. The dashboard tells the truth about the gap (heartbeat stale, alerts),
     rather than showing a calm green screen over a dead worker.
  5. Public pages fail closed: /book with the API down shows an error, it
     does not invent a booking or a time slot.

  worker    kill -9 mid-tick. Expect: heartbeat stale within 3 min, alert in
            Ops, container restarts, scheduler re-plans, no double send.
  redis     stop Redis. Expect: API /health ok:false, queues unavailable and
            SAID to be unavailable (null, not 0), no sends at all — the slot
            reservation cannot be proven, so nothing may go out.
  postgres  stop Postgres. Expect: everything refuses, nothing half-writes,
            recovery with no manual repair. The scariest and most important.
  api/web   Expect: worker keeps its own schedule (sending does not depend
            on your dashboard being up), public pages error honestly.
  all       docker compose kill, then up. The VPS-reboot rehearsal.
EOF
[ "$WHAT" = plan ] && { say ""; say "Plan only. Run one: bash scripts/chaos.sh worker --apply"; exit 0; }

MODE="$(env_get SENDING_MODE .env)"; EXT="$(env_get EXTERNAL_SENDING_ENABLED .env)"
[ "${MODE:-demo}" = demo ] || die "SENDING_MODE is '${MODE}'. Chaos drills are demo-only. A pilot is not a test environment."
[ "$EXT" = "true" ] && die "EXTERNAL_SENDING_ENABLED=true. Absolutely not."
have docker || die "no Docker here — these drills need the compose stack (your PC or VPS). In the build VM, restart services with scripts/dev.sh and observe by hand."
docker compose -f "$CF" ps --status running --services 2>/dev/null | grep -q . || die "the $CF stack is not running"
[ "$APPLY" = 1 ] || { say ""; say "Would: backup, record counts, kill '$WHAT', wait, restart, compare counts."; say "Add --apply to actually do it."; exit 0; }

counts() { curl -fsS --max-time 5 http://127.0.0.1:54000/health 2>/dev/null || echo '{"ok":false,"note":"api unreachable"}'; }
say ""; say "Backup first — chaos without a backup is just damage."
bash scripts/backup-scheduled.sh --label "before-chaos-$WHAT" || die "backup failed; not breaking anything today"
say "Before: $(counts)"
confirm "Kill '$WHAT' now?" || die "stopped"
if [ "$WHAT" = all ]; then docker compose -f "$CF" kill; else docker compose -f "$CF" kill "$WHAT"; fi
say "Killed. Watching for 20s — read what the system SAYS, not just whether it returns."
for i in 1 2 3 4; do sleep 5; say "  +$((i*5))s  $(counts)"; docker compose -f "$CF" ps --format '         {{.Service}} {{.State}} {{.Status}}' 2>/dev/null | head -8; done
say ""; say "Bringing it back (restart: unless-stopped may already have):"
docker compose -f "$CF" up -d
wait_health http://127.0.0.1:54000/health 240 "API" || die "did not recover. That is a finding, not a failure of the drill — keep the logs: docker compose -f $CF logs --tail 120"
sleep 5
say "After:  $(counts)"
docker compose -f "$CF" ps
cat <<'EOF'

Now the part a script cannot judge — check in the app, in this order:
  Ops: dead letters, stuck outbox, heartbeat, errors recorded during the gap
  Today: blocked/failed sends with reasons; anything sent twice?
  Mailpit: count the demo mail. Duplicates here are the whole point of the drill.
  Suppressions: unchanged count. Campaigns: caps used today unchanged by the restart.
Write what you saw in docs/ops/CHAOS-LOG.md with the date. A drill nobody
recorded will be re-argued from memory in three months.
EOF
