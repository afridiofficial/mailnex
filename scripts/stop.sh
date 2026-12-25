#!/usr/bin/env bash
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; L="$ROOT/.local"
for n in web api worker; do [ -f "$L/pids/$n.pid" ] && { kill "$(cat $L/pids/$n.pid)" 2>/dev/null; echo "stopped $n"; }; done
pkill -f "next-server|apps/api/src|apps/worker/src" 2>/dev/null
bash "$ROOT/scripts/services.sh" stop
