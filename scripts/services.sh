#!/usr/bin/env bash
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; L="$ROOT/.local"
PGBIN="$L/postgres/bin"; PGDATA="$L/pgdata"
# Postgres refuses root, and this VM home FS only allows root: run PG in a user
# namespace (uid 1000 inside, root outside). On a normal PC this is just your user.
# initdb needs a passwd entry for uid 1000
if [ "$(id -u)" = "0" ] && ! id 1000 >/dev/null 2>&1; then useradd -M -u 1000 -g nogroup -s /usr/sbin/nologin ceslocal 2>/dev/null || true; fi
as_pg(){ if [ "$(id -u)" = "0" ]; then unshare -U --map-user=1000 --map-group=1000 bash -c "$1"; else bash -c "$1"; fi; }
start(){
  mkdir -p "$L"/{logs,redis,mailpit,run,pids}
  if [ ! -f "$PGDATA/PG_VERSION" ]; then
    mkdir -p "$PGDATA";     as_pg "'$PGBIN/initdb' -D '$PGDATA' -U mailnex --auth=trust --encoding=UTF8" >"$L/logs/initdb.log" 2>&1
  fi
    if ! node "$ROOT/scripts/pg.mjs" health >/dev/null 2>&1; then
    as_pg "'$PGBIN/pg_ctl' -D '$PGDATA' -l '$L/logs/postgres.log' -o \"-p 55432 -h 127.0.0.1 -k $L/run -c shared_buffers=64MB -c max_connections=30\" start"
  fi
  for i in $(seq 1 20); do node "$ROOT/scripts/pg.mjs" health >/dev/null 2>&1 && break; sleep 1; done
  node "$ROOT/scripts/pg.mjs" ensuredb
  "$L/bin/redis-cli" -p 56379 ping >/dev/null 2>&1 || "$L/bin/redis-server" --port 56379 --bind 127.0.0.1 --dir "$L/redis" --daemonize yes --appendonly yes --maxmemory 128mb --logfile "$L/logs/redis.log" --pidfile "$L/pids/redis.pid"
  curl -s -o /dev/null http://127.0.0.1:58025/ || { nohup "$L/bin/mailpit" --smtp 127.0.0.1:51025 --listen 127.0.0.1:58025 --database "$L/mailpit/mailpit.db" --disable-version-check >"$L/logs/mailpit.log" 2>&1 & echo $! > "$L/pids/mailpit.pid"; }
  sleep 1; status
}
stop(){
  [ -f "$L/pids/mailpit.pid" ] && kill "$(cat $L/pids/mailpit.pid)" 2>/dev/null
  "$L/bin/redis-cli" -p 56379 shutdown nosave 2>/dev/null
  as_pg "'$PGBIN/pg_ctl' -D '$PGDATA' stop -m fast" 2>/dev/null
  echo "services stopped"
}
status(){
  echo -n "postgres 55432: "; node "$ROOT/scripts/pg.mjs" health || true
  echo -n "redis    56379: "; "$L/bin/redis-cli" -p 56379 ping 2>&1 || true
  echo -n "mailpit  58025: "; curl -s -o /dev/null -w 'HTTP %{http_code}\n' http://127.0.0.1:58025/ || echo down
}
case "${1:-start}" in start) start;; stop) stop;; status) status;; *) echo "usage: services.sh start|stop|status"; exit 1;; esac
