#!/usr/bin/env bash
# Start services + API + worker + web (production Next build if present, else dev). Logs in .local/logs
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"; L="$ROOT/.local"; mkdir -p "$L/logs" "$L/pids"
bash scripts/services.sh start
set -a; . ./.env; set +a
up(){ curl -s -o /dev/null --max-time 2 "$1"; }
up http://127.0.0.1:54000/health || { nohup npx tsx apps/api/src/index.ts >"$L/logs/api.log" 2>&1 & echo $! >"$L/pids/api.pid"; }
[ -f "$L/pids/worker.pid" ] && kill -0 "$(cat $L/pids/worker.pid)" 2>/dev/null || { nohup npx tsx apps/worker/src/index.ts >"$L/logs/worker.log" 2>&1 & echo $! >"$L/pids/worker.pid"; }
if ! up http://127.0.0.1:53000/; then
  if [ -d apps/web/.next ]; then NODE_ENV=production nohup npm --workspace @ces/web run start >"$L/logs/web.log" 2>&1 &
  else nohup npm --workspace @ces/web run dev >"$L/logs/web.log" 2>&1 & fi
  echo $! >"$L/pids/web.pid"
fi
for i in $(seq 1 30); do up http://127.0.0.1:54000/health && up http://127.0.0.1:53000/ && break; sleep 2; done
bash scripts/health.sh
