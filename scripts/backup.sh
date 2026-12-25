#!/usr/bin/env bash
# MailNex backup (0.9.3-mysql): one mysqldump .sql file, timestamped.
# Only the MailNex database from DATABASE_URL in .env — no other database
# is touched. The password travels in the MYSQL_PWD environment variable,
# never on a command line and never in logs or the filename.
# Usage: bash scripts/backup.sh [label] | bash scripts/backup.sh --dry-run
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"

if [ "${1:-}" = "--dry-run" ]; then
  echo "  [dry-run] mysqldump the MailNex database from .env DATABASE_URL"
  echo "  [dry-run] write .local/backups/mailnex-<time>-<label>.sql (mode 600)"
  echo "  [dry-run] password via MYSQL_PWD env, never in argv or logs"
  echo "  [dry-run] Docker installs (DATABASE_URL host 'mysql'): mysqldump runs"
  echo "  [dry-run] inside the compose mysql service instead"
  exit 0
fi

# DATABASE_URL: explicit environment wins, else the private .env.
# Read the one line; never source the whole .env.
DB_URL="${DATABASE_URL:-}"
if [ -z "$DB_URL" ] && [ -f .env ]; then
  DB_URL="$(grep -E '^DATABASE_URL=' .env | head -1 | cut -d= -f2- || true)"
fi
[ -n "$DB_URL" ] || { echo "STOP: DATABASE_URL is not set (private .env). Run install-aapanel.sh first." >&2; exit 1; }
case "$DB_URL" in
  mysql://*|mysql2://*) ;;
  postgres://*|postgresql://*)
    echo "STOP: DATABASE_URL is PostgreSQL (0.9.2). This backup is for MySQL (0.9.3-mysql)." >&2
    echo "Use the backup script inside the old mailnex-0.9.2.zip for that database." >&2
    exit 1 ;;
  *) echo "STOP: DATABASE_URL must start with mysql:// (check .env)." >&2; exit 1 ;;
esac

# Parse the URL; the password stays in variables/environment. Node when
# present (exact URL decoding), else a strict bash parse for the hex-secret
# URLs the installers generate (a Docker-only VPS may have no host node).
if command -v node >/dev/null 2>&1; then
eval "$(MN_URL="$DB_URL" node -e '
  const u = new URL(process.env.MN_URL);
  const q = (s) => "'"'"'" + String(s).replace(/'"'"'/g, "'"'"'\\'"'"''"'"'") + "'"'"'";
  console.log("MN_HOST=" + q(u.hostname || "127.0.0.1"));
  console.log("MN_PORT=" + q(u.port || "3306"));
  console.log("MN_USER=" + q(decodeURIComponent(u.username)));
  console.log("MN_DB=" + q(decodeURIComponent(u.pathname.slice(1))));
  console.log("MN_PASS=" + q(decodeURIComponent(u.password)));
')"
else
  REST="${DB_URL#*://}"; CREDS="${REST%%@*}"; HOSTPART="${REST#*@}"
  MN_USER="${CREDS%%:*}"; MN_PASS="${CREDS#*:}"
  MN_HOST="${HOSTPART%%[:/]*}"; MN_DB="${HOSTPART##*/}"; MN_DB="${MN_DB%%\?*}"
  MN_PORT=3306; case "$HOSTPART" in *:*/*) MN_PORT="${HOSTPART#*:}"; MN_PORT="${MN_PORT%%/*}";; esac
  case "$MN_USER$MN_HOST$MN_DB" in *[!A-Za-z0-9_.-]*) echo "STOP: cannot parse DATABASE_URL without node. Install Node 22 or check .env." >&2; exit 1;; esac
fi
[ -n "$MN_DB" ] && [ -n "$MN_USER" ] || { echo "STOP: DATABASE_URL has no database/user." >&2; exit 1; }

# Docker install: DATABASE_URL points at the compose service name "mysql",
# which only resolves inside the compose network. Dump from inside that
# container; the password crosses via MYSQL_PWD in the environment (-e with
# no value reads it from here), never argv.
USE_DOCKER=0
if [ "$MN_HOST" = "mysql" ]; then
  if command -v docker >/dev/null 2>&1 && docker compose -f docker-compose.prod.yml ps --status running --services 2>/dev/null | grep -qx mysql; then
    USE_DOCKER=1
  else
    echo "STOP: DATABASE_URL host is the Docker service 'mysql' but that container is not running." >&2
    echo "Start it first: docker compose -f docker-compose.prod.yml up -d mysql" >&2
    exit 1
  fi
fi
MYSQLDUMP=""
if [ "$USE_DOCKER" = 0 ]; then
  if command -v mysqldump >/dev/null 2>&1; then MYSQLDUMP="$(command -v mysqldump)"
  elif [ -x /www/server/mysql/bin/mysqldump ]; then MYSQLDUMP=/www/server/mysql/bin/mysqldump
  elif [ -x /usr/bin/mysqldump ]; then MYSQLDUMP=/usr/bin/mysqldump; fi
  if [ -z "$MYSQLDUMP" ]; then
    echo "STOP: mysqldump not found. Install the MySQL client only:" >&2
    echo "  sudo apt-get install -y mysql-client" >&2
    echo "Or back up by hand: aaPanel -> Database -> $MN_DB -> Backup." >&2
    exit 1
  fi
fi

DIR="${BACKUP_DIR:-$ROOT/.local/backups}"; mkdir -p "$DIR"; chmod 700 "$DIR" 2>/dev/null || true
LABEL="${1:-manual}"; LABEL="$(echo "$LABEL" | tr -cd 'a-zA-Z0-9-_')"; [ -n "$LABEL" ] || LABEL=manual
FILE="$DIR/mailnex-$(date -u +%Y%m%dT%H%M%SZ)-${LABEL}.sql"
umask 077
# --single-transaction: consistent InnoDB snapshot, no table locks on live sites.
if [ "$USE_DOCKER" = 1 ]; then
  MYSQL_PWD="$MN_PASS" docker compose -f docker-compose.prod.yml exec -T -e MYSQL_PWD mysql \
    mysqldump -h 127.0.0.1 -P 3306 -u "$MN_USER" \
    --single-transaction --quick --routines --triggers --hex-blob \
    --default-character-set=utf8mb4 \
    "$MN_DB" > "$FILE"
else
  MYSQL_PWD="$MN_PASS" "$MYSQLDUMP" \
    -h "$MN_HOST" -P "$MN_PORT" -u "$MN_USER" \
    --single-transaction --quick --routines --triggers --hex-blob \
    --default-character-set=utf8mb4 \
    "$MN_DB" > "$FILE"
fi
unset MN_PASS DB_URL
chmod 600 "$FILE"
SIZE="$(stat -c%s "$FILE" 2>/dev/null || stat -f%z "$FILE")"
if [ "$SIZE" -lt 1024 ] || ! grep -q "CREATE TABLE" "$FILE"; then
  echo "STOP: backup looks empty ($SIZE bytes, no CREATE TABLE). Kept at $FILE for inspection." >&2
  exit 1
fi
echo "backup written: $FILE ($SIZE bytes)"
echo "Copy it off this server too. Test restore into a scratch database first:"
echo "  aaPanel -> Database -> Add database mailnex_scratch -> Import this file"
echo "  (never test by importing over your live '$MN_DB' database)"
