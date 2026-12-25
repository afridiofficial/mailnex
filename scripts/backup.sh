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

# Parse the URL with node; the password stays in variables/environment.
eval "$(MN_URL="$DB_URL" node -e '
  const u = new URL(process.env.MN_URL);
  const q = (s) => "'"'"'" + String(s).replace(/'"'"'/g, "'"'"'\\'"'"''"'"'") + "'"'"'";
  console.log("MN_HOST=" + q(u.hostname || "127.0.0.1"));
  console.log("MN_PORT=" + q(u.port || "3306"));
  console.log("MN_USER=" + q(decodeURIComponent(u.username)));
  console.log("MN_DB=" + q(decodeURIComponent(u.pathname.slice(1))));
  console.log("MN_PASS=" + q(decodeURIComponent(u.password)));
')"
[ -n "$MN_DB" ] && [ -n "$MN_USER" ] || { echo "STOP: DATABASE_URL has no database/user." >&2; exit 1; }

MYSQLDUMP=""
if command -v mysqldump >/dev/null 2>&1; then MYSQLDUMP="$(command -v mysqldump)"
elif [ -x /www/server/mysql/bin/mysqldump ]; then MYSQLDUMP=/www/server/mysql/bin/mysqldump
elif [ -x /usr/bin/mysqldump ]; then MYSQLDUMP=/usr/bin/mysqldump; fi
if [ -z "$MYSQLDUMP" ]; then
  echo "STOP: mysqldump not found. Install the MySQL client only:" >&2
  echo "  sudo apt-get install -y mysql-client" >&2
  echo "Or back up by hand: aaPanel -> Database -> $MN_DB -> Backup." >&2
  exit 1
fi

DIR="${BACKUP_DIR:-$ROOT/.local/backups}"; mkdir -p "$DIR"; chmod 700 "$DIR" 2>/dev/null || true
LABEL="${1:-manual}"; LABEL="$(echo "$LABEL" | tr -cd 'a-zA-Z0-9-_')"; [ -n "$LABEL" ] || LABEL=manual
FILE="$DIR/mailnex-$(date -u +%Y%m%dT%H%M%SZ)-${LABEL}.sql"
umask 077
# --single-transaction: consistent InnoDB snapshot, no table locks on live sites.
MYSQL_PWD="$MN_PASS" "$MYSQLDUMP" \
  -h "$MN_HOST" -P "$MN_PORT" -u "$MN_USER" \
  --single-transaction --quick --routines --triggers --hex-blob \
  --default-character-set=utf8mb4 \
  "$MN_DB" > "$FILE"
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
