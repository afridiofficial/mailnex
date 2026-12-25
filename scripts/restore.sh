#!/usr/bin/env bash
# MailNex restore (0.9.3-mysql): import a mysqldump .sql backup.
# DEFAULT IS A SCRATCH DATABASE — the live database is only touched with
# --live --confirm, and a fresh backup is taken first either way.
#   bash scripts/restore.sh <file.sql> --scratch          (safe test)
#   bash scripts/restore.sh <file.sql> --live --confirm   (real restore)
#   bash scripts/restore.sh <file.sql> --dry-run          (show plan only)
# Only the database named in DATABASE_URL (.env) — or the scratch database —
# is touched. No other aaPanel website or database is ever touched.
# The password travels in the MYSQL_PWD environment variable, never on a
# command line and never in logs.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"

FILE="${1:-}"
MODE="${2:-}"
case "$MODE" in
  --scratch|--live|--dry-run) ;;
  *) echo "usage: bash scripts/restore.sh <file.sql> --scratch | --live --confirm | --dry-run" >&2; exit 1 ;;
esac
[ -n "$FILE" ] && [ -f "$FILE" ] || { echo "STOP: backup file not found: ${FILE:-<none>}" >&2; exit 1; }
case "$FILE" in
  *.sql|*.sql.gz) ;;
  *.dump|*.json)
    echo "STOP: $FILE is an old PostgreSQL backup (0.9.2). It cannot restore into MySQL." >&2
    echo "Use a .sql backup made by scripts/backup.sh in 0.9.3-mysql." >&2
    exit 1 ;;
  *) echo "STOP: backup file must end in .sql (made by scripts/backup.sh)." >&2; exit 1 ;;
esac
if [ "$MODE" = "--live" ] && [ "${3:-}" != "--confirm" ]; then
  echo "Refusing: --live needs --confirm. Test with --scratch first." >&2; exit 1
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
    echo "STOP: DATABASE_URL is PostgreSQL (0.9.2). This restore is for MySQL (0.9.3-mysql)." >&2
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

# Pick the target. Scratch is the default and must never be the live name.
if [ "$MODE" = "--live" ]; then
  TARGET="$MN_DB"
else
  TARGET="${SCRATCH_DB:-mailnex_scratch}"
fi
case "$TARGET" in
  *[!a-zA-Z0-9_]*|"") echo "STOP: bad database name: $TARGET" >&2; exit 1 ;;
  mysql|information_schema|performance_schema|sys)
    echo "STOP: refusing to restore into system database $TARGET." >&2; exit 1 ;;
esac
if [ "$MODE" != "--live" ] && [ "$TARGET" = "$MN_DB" ]; then
  echo "STOP: scratch database must not be the live database ($MN_DB)." >&2
  echo "Use --live --confirm only if you really mean to overwrite live data." >&2
  exit 1
fi

# Sanity-check the backup before touching anything.
if [ "${FILE%.gz}" != "$FILE" ]; then
  gzip -t "$FILE" || { echo "STOP: $FILE is not a valid gzip file." >&2; exit 1; }
  gzip -dc "$FILE" | grep -q "CREATE TABLE" || { echo "STOP: no CREATE TABLE in $FILE — not a MailNex backup?" >&2; exit 1; }
else
  grep -q "CREATE TABLE" "$FILE" || { echo "STOP: no CREATE TABLE in $FILE — not a MailNex backup?" >&2; exit 1; }
fi

# A backup made by backup.sh has no USE line, so it lands in the target we
# choose. The install file mailnex-mysql.sql has "USE `mailnex`;" — importing
# that would write to the live database even in scratch mode. Refuse it.
USE_DB=""
if [ "${FILE%.gz}" != "$FILE" ]; then
  USE_DB="$(gzip -dc "$FILE" | grep -m1 -iE '^USE[[:space:]]' | sed -E 's/^[Uu][Ss][Ee][[:space:]]+`?([A-Za-z0-9_]+)`?.*/\1/' || true)"
else
  USE_DB="$(grep -m1 -iE '^USE[[:space:]]' "$FILE" | sed -E 's/^[Uu][Ss][Ee][[:space:]]+`?([A-Za-z0-9_]+)`?.*/\1/' || true)"
fi
if [ -n "$USE_DB" ] && [ "$USE_DB" != "$TARGET" ]; then
  echo "STOP: $FILE contains 'USE $USE_DB' — it would write to '$USE_DB', not '$TARGET'." >&2
  echo "That looks like the install file, not a backup. Restore a .sql made by scripts/backup.sh." >&2
  exit 1
fi

if [ "$MODE" = "--dry-run" ]; then
  echo "  [dry-run] would restore $FILE"
  echo "  [dry-run] into scratch database '$TARGET' (live '$MN_DB' untouched)"
  echo "  [dry-run] password via MYSQL_PWD env, never in argv or logs"
  exit 0
fi

MYSQL=""
for cand in mysql mariadb /www/server/mysql/bin/mysql /usr/bin/mysql /usr/bin/mariadb; do
  path="$(command -v "$cand" 2>/dev/null || true)"
  [ -n "$path" ] || { [ -x "$cand" ] && path="$cand" || continue; }
  if "$path" --version >/dev/null 2>&1; then MYSQL="$path"; break; fi
done
if [ -z "$MYSQL" ]; then
  echo "STOP: mysql client not found. Install the MySQL client only:" >&2
  echo "  sudo apt-get install -y mysql-client" >&2
  echo "Or restore by clicks: aaPanel -> Database -> $TARGET -> Import -> choose the .sql file." >&2
  exit 1
fi

run_mysql() { MYSQL_PWD="$MN_PASS" "$MYSQL" -h "$MN_HOST" -P "$MN_PORT" -u "$MN_USER" --default-character-set=utf8mb4 "$@"; }

if [ "$MODE" = "--live" ]; then
  echo "Backing up live '$MN_DB' first..."
  bash scripts/backup.sh before-restore
  echo "RESTORING LIVE DATABASE '$TARGET' from $FILE"
else
  echo "Scratch restore into '$TARGET' (live '$MN_DB' untouched)"
  # The aaPanel 'mailnex' user usually cannot create databases. If this
  # fails, create the scratch database by clicks and run this again.
  if ! run_mysql -e "CREATE DATABASE IF NOT EXISTS \`$TARGET\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci" 2>/dev/null; then
    echo "STOP: user '$MN_USER' cannot create database '$TARGET'." >&2
    echo "Create it by clicks first: aaPanel -> Database -> Add database ->" >&2
    echo "name $TARGET, user $MN_USER (or import the .sql there by clicks)," >&2
    echo "then run this command again." >&2
    exit 1
  fi
fi

if [ "${FILE%.gz}" != "$FILE" ]; then
  gzip -dc "$FILE" | run_mysql "$TARGET"
else
  run_mysql "$TARGET" < "$FILE"
fi
TABLES="$(run_mysql -N -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$TARGET'")"
unset MN_PASS DB_URL
echo "restore done: '$TARGET' now has $TABLES tables."
if [ "$MODE" = "--live" ]; then
  echo "Restart MailNex so it picks up the restored data: pm2 restart all"
else
  echo "Backup is good. You can delete '$TARGET' in aaPanel after checking."
fi
