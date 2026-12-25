#!/usr/bin/env bash
# MailNex install for aaPanel VPS — Node + PM2, NO Docker (0.9.3-mysql).
# Database: the MySQL you already have in aaPanel. You create ONE new
# database + user by clicks first (guide Step 5B.4); this script never
# creates, drops or edits any other database, and never touches aaPanel
# sites or Nginx configs. No PostgreSQL is installed. Redis is still
# required (aaPanel Redis if it is already running, else apt redis-server),
# localhost only. aaPanel stays the public door (SSL + reverse proxy).
#
# Usage:
#   bash scripts/install-aapanel.sh --dry-run     # check only, change nothing
#   bash scripts/install-aapanel.sh               # install (asks questions)
#   bash scripts/install-aapanel.sh --yes         # install, no questions
#   bash scripts/install-aapanel.sh --domain mailnex.example.com
#
# MySQL settings (from aaPanel -> Database -> Add database, guide Step 5B.4).
# Pass them as environment variables, or the script asks (password hidden):
#   MYSQL_DB=mailnex MYSQL_USER=mailnex MYSQL_PASSWORD='...' \
#     bash scripts/install-aapanel.sh --domain mailnex.example.com
# The password is never printed, never put on a command line, and is written
# only into ./.env (mode 600) inside DATABASE_URL.
# Optional: MYSQL_HOST (default 127.0.0.1), MYSQL_PORT (default 3306),
#           REDIS_PASSWORD (only if your aaPanel Redis already has one).
#
# Ubuntu/Debian only. CentOS/Alma/Rocky: script stops with a clear message.
# Keep the old mailnex-0.9.2.zip (PostgreSQL) as a fallback. It is a
# different database: do not mix its .env or backups with this version.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"

DRY=0; YES=0; DOMAIN=""
MYSQL_DB="${MYSQL_DB:-mailnex}"
MYSQL_USER="${MYSQL_USER:-mailnex}"
MYSQL_HOST="${MYSQL_HOST:-127.0.0.1}"
MYSQL_PORT="${MYSQL_PORT:-3306}"
# MYSQL_PASSWORD / REDIS_PASSWORD come from the environment only (or a
# hidden prompt below). Never accept a password as a --flag: flags show in ps.
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY=1 ;;
    --yes|-y) YES=1 ;;
    --domain) DOMAIN="${2:-}"; shift ;;
    --mysql-db) MYSQL_DB="${2:-}"; shift ;;
    --mysql-user) MYSQL_USER="${2:-}"; shift ;;
    --mysql-host) MYSQL_HOST="${2:-}"; shift ;;
    --mysql-port) MYSQL_PORT="${2:-}"; shift ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done

say()  { printf '\n== %s\n' "$*"; }
ok()   { printf '  OK  %s\n' "$*"; }
warn() { printf '  !!  %s\n' "$*"; }
die()  { printf '\nSTOP: %s\n' "$*" >&2; exit 1; }
run()  { if [ "$DRY" = 1 ]; then echo "  [dry-run] $*"; else echo "  + $*"; "$@"; fi; }
ask()  { # ask "question" -> 0 yes
  [ "$YES" = 1 ] && return 0
  [ "$DRY" = 1 ] && return 0
  printf '  %s [y/N] ' "$1"; read -r a </dev/tty || a=""
  case "$a" in y|Y|yes|YES) return 0 ;; *) return 1 ;; esac
}
SUDO=""; [ "$(id -u)" != 0 ] && SUDO="sudo"
env_get() { [ -f .env ] || return 0; grep -E "^$1=" .env 2>/dev/null | head -1 | cut -d= -f2-; }
# Set one non-secret key in .env (replace or append). Never use for secrets.
env_set() { # env_set KEY VALUE
  if grep -qE "^$1=" .env 2>/dev/null; then
    sed -i "s|^$1=.*|$1=$2|" .env
  else
    printf '%s=%s\n' "$1" "$2" >> .env
  fi
}

# MySQL client: PATH first, then aaPanel's own copy. Client only — this
# script never installs a MySQL server and never touches other databases.
find_bin() { # find_bin mysql -> path or empty
  if command -v "$1" >/dev/null 2>&1; then command -v "$1"
  elif [ -x "/www/server/mysql/bin/$1" ]; then echo "/www/server/mysql/bin/$1"
  elif [ -x "/usr/bin/$1" ]; then echo "/usr/bin/$1"; fi
}

say "MailNex aaPanel install (no Docker, MySQL)"
echo "  Folder: $ROOT"
echo "  First: back up your aaPanel websites + MySQL databases in aaPanel."
echo "  This script uses ONE MySQL database you made for MailNex ($MYSQL_DB)."
echo "  It never edits aaPanel sites, Nginx configs, or any other database."

# --- 1. OS -----------------------------------------------------------------
say "1. Check server"
OS_ID=""; OS_LIKE=""
[ -r /etc/os-release ] && . /etc/os-release && OS_ID="${ID:-}" && OS_LIKE="${ID_LIKE:-}"
case " $OS_ID $OS_LIKE " in
  *" ubuntu "*|*" debian "*) ok "OS: ${PRETTY_NAME:-$OS_ID}" ;;
  *) die "This script is for Ubuntu/Debian. Your OS looks like '${PRETTY_NAME:-unknown}'.
  Nothing was changed. Ask Muse for help with your server system." ;;
esac

RAM_MB=$(awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo 2>/dev/null || echo 0)
DISK_MB=$(df -Pm "$ROOT" | awk 'NR==2 {print $4}')
ok "Free RAM: ${RAM_MB} MB (MailNex needs about 700 MB; 1-2 GB free is good)"
[ "$RAM_MB" -lt 700 ] && warn "Low free RAM. Build may fail. Add swap or free RAM first."
ok "Free disk here: ${DISK_MB} MB (want 3 GB+ free)"
[ "$DISK_MB" -lt 3000 ] && warn "Low disk. Free space first."

for p in 53000 54000; do
  if command -v ss >/dev/null && ss -ltn 2>/dev/null | grep -q "127.0.0.1:$p "; then
    warn "Port $p is already in use (MailNex already running? or another app)."
  else ok "Port $p free"; fi
done
MYSQL_BIN="$(find_bin mysql)"
if [ -n "$MYSQL_BIN" ]; then ok "MySQL client found: $MYSQL_BIN"
else warn "MySQL client not found in PATH or /www/server/mysql/bin. Install the client only (sudo apt-get install -y mysql-client), or import database/mailnex-mysql.sql by hand in aaPanel/phpMyAdmin (guide Step 5B.4)."; fi
if command -v ss >/dev/null && ss -ltn 2>/dev/null | grep -qE "[:.]3306 "; then
  ok "MySQL port 3306 is listening (keep it closed to the public)"
else warn "Nothing listening on 3306 yet. Start MySQL in aaPanel first (guide Step 5B.4)."; fi
[ -d /www/server/panel ] && ok "aaPanel found — left alone. You add the database and site by clicks (guide Step 5B)."

# An old PostgreSQL .env (0.9.2) must never be reused silently here.
if [ -f .env ]; then
  case "$(env_get DATABASE_URL)" in
    mysql://*|mysql2://*) ok ".env already exists with a MySQL DATABASE_URL — left exactly as it is" ;;
    postgres://*|postgresql://*)
      if [ "$DRY" = 1 ]; then
        warn ".env is PostgreSQL (0.9.2). A real run would STOP here: back it up, keep the 0.9.2 zip as fallback, then remove/rename .env and run again with your MySQL settings. Dry run continues."
      else
        die ".env is PostgreSQL (0.9.2), but this version uses MySQL.
  Nothing was changed. Back up .env and the old database, keep the
  mailnex-0.9.2.zip as your fallback, then rename .env (mv .env .env.pg-backup)
  and run this script again with MYSQL_DB / MYSQL_USER / MYSQL_PASSWORD."
      fi ;;
    *) warn ".env exists but DATABASE_URL is not mysql:// — check it before you go on." ;;
  esac
fi

# --- 2. Node 22 + PM2 -------------------------------------------------------
say "2. Node.js and PM2"
NODE_OK=0
if command -v node >/dev/null; then
  V=$(node -v); MAJOR=$(echo "$V" | sed 's/^v//;s/\..*//')
  ok "Node $V found"
  [ "$MAJOR" -ge 22 ] 2>/dev/null && NODE_OK=1 || warn "Node is old. MailNex needs Node 22 or newer."
else warn "Node not found."; fi

if [ "$NODE_OK" = 0 ]; then
  echo "  Install Node 22 LTS from NodeSource (official Node repo)."
  if ask "Install Node 22 now?"; then
    run bash -c "curl -fsSL https://deb.nodesource.com/setup_22.x | $SUDO -E bash -"
    run $SUDO apt-get install -y nodejs
  else die "Node 22 is needed. Install it in aaPanel App Store (Node.js version manager), then run this again."; fi
fi
if command -v pm2 >/dev/null; then ok "PM2 found: $(pm2 -v 2>/dev/null || echo yes)"
else
  if ask "Install PM2 (keeps MailNex running)?"; then run $SUDO npm install -g pm2
  else die "PM2 is needed. Install: sudo npm install -g pm2"; fi
fi

# --- 3. Redis (still required) ----------------------------------------------
# aaPanel Redis already running -> use it as it is, touch nothing.
# No Redis -> apt redis-server, localhost + password (step 5).
say "3. Redis (MailNex queue — still required, localhost only)"
REDIS_RUNNING=0; REDIS_NEEDS_AUTH=0
if command -v redis-cli >/dev/null; then
  PING="$(redis-cli -h 127.0.0.1 -p 6379 ping 2>&1 || true)"
  case "$PING" in
    PONG) REDIS_RUNNING=1 ;;
    *NOAUTH*|*WRONGPASS*) REDIS_RUNNING=1; REDIS_NEEDS_AUTH=1 ;;
  esac
elif command -v ss >/dev/null && ss -ltn 2>/dev/null | grep -qE "127\.0\.0\.1:6379 |\[::1\]:6379 "; then
  REDIS_RUNNING=1
fi
NEED_APT=""
[ "$REDIS_RUNNING" = 1 ] || command -v redis-server >/dev/null || NEED_APT="$NEED_APT redis-server"
command -v curl >/dev/null || NEED_APT="$NEED_APT curl"
command -v openssl >/dev/null || NEED_APT="$NEED_APT openssl"
if [ "$REDIS_RUNNING" = 1 ]; then
  ok "Redis already running on 127.0.0.1:6379 (aaPanel Redis is fine) — left as it is"
  [ "$REDIS_NEEDS_AUTH" = 1 ] && echo "  It asks for a password: pass REDIS_PASSWORD=... when you run this script."
  echo "  Check in aaPanel: Redis bind is 127.0.0.1 only. Never open 6379 to the public."
fi
if [ -n "$NEED_APT" ]; then
  echo "  Missing:$NEED_APT"
  if ask "Install with apt now?"; then
    run $SUDO apt-get update
    # shellcheck disable=SC2086
    run $SUDO apt-get install -y $NEED_APT
  else die "Install first: sudo apt-get install -y$NEED_APT  (or install Redis in aaPanel App Store, bind 127.0.0.1, then run this again)"; fi
elif [ "$REDIS_RUNNING" = 0 ]; then ok "Redis, curl, openssl present"; fi
if [ "$DRY" = 0 ] && [ "$REDIS_RUNNING" = 0 ]; then
  $SUDO systemctl enable --now redis-server >/dev/null 2>&1 || true
fi

# --- 4. Private settings (.env) ---------------------------------------------
say "4. Private settings (.env)"
mkdir -p logs .local/backups
if [ -f .env ]; then
  ok ".env already exists — secrets left exactly as they are"
  chmod 600 .env || true
  # DEMO_MODE is obsolete (demo derives from SENDING_MODE alone) and ignored
  # by the app; remove the dead switch so nobody trusts it. Non-secret line.
  if grep -q '^DEMO_MODE=' .env; then
    if [ "$DRY" = 1 ]; then echo "  [dry-run] remove obsolete DEMO_MODE line from .env"
    else sed -i '/^DEMO_MODE=/d' .env; chmod 600 .env || true; ok "removed obsolete DEMO_MODE line (demo = SENDING_MODE=demo)"; fi
  fi
  # A pre-made .env can miss the public domain, which made login redirect
  # to localhost:53000 behind aaPanel (seen live 2026-12-15). When --domain
  # is given, refresh only these four non-secret public-address keys.
  if [ -n "$DOMAIN" ]; then
    case "$DOMAIN" in
      *[!A-Za-z0-9.-]*|.*|*..*) die "--domain must be a plain domain like mailnex.example.com (you gave: $DOMAIN)" ;;
    esac
    if [ "$DRY" = 1 ]; then
      echo "  [dry-run] set APP_DOMAIN/WEB_ORIGIN/WEB_BASE_URL/TRACKING_BASE_URL to https://$DOMAIN in .env"
    else
      env_set APP_DOMAIN "$DOMAIN"
      env_set WEB_ORIGIN "https://$DOMAIN"
      env_set WEB_BASE_URL "https://$DOMAIN"
      env_set TRACKING_BASE_URL "https://$DOMAIN"
      chmod 600 .env || true
      ok "Public address in .env set to https://$DOMAIN (no secret keys touched)"
    fi
  fi
elif [ "$DRY" = 1 ]; then
  echo "  [dry-run] ask for MySQL database/user/password (hidden), then create .env (mode 600)"
  echo "  [dry-run] DATABASE_URL=mysql://$MYSQL_USER:****@$MYSQL_HOST:$MYSQL_PORT/$MYSQL_DB"
else
  # Database + user names: simple names only, so the URL stays safe.
  case "$MYSQL_DB" in *[!A-Za-z0-9_]*) die "MYSQL_DB must use only letters, numbers and _ (you gave a name with other characters).";; esac
  case "$MYSQL_USER" in *[!A-Za-z0-9_]*) die "MYSQL_USER must use only letters, numbers and _.";; esac
  if [ "$YES" = 0 ]; then
    printf '  MySQL database name [%s]: ' "$MYSQL_DB"; read -r a </dev/tty || a=""; [ -n "$a" ] && MYSQL_DB="$a"
    printf '  MySQL user name [%s]: ' "$MYSQL_USER"; read -r a </dev/tty || a=""; [ -n "$a" ] && MYSQL_USER="$a"
  fi
  if [ -z "${MYSQL_PASSWORD:-}" ]; then
    [ "$YES" = 1 ] && die "No MySQL password given. Make the database in aaPanel first (guide Step 5B.4), then run:
  MYSQL_DB=$MYSQL_DB MYSQL_USER=$MYSQL_USER MYSQL_PASSWORD='your-password' bash scripts/install-aapanel.sh"
    printf '  MySQL password for %s (hidden, from aaPanel Step 5B.4): ' "$MYSQL_USER"
    read -rs MYSQL_PASSWORD </dev/tty || MYSQL_PASSWORD=""; echo
    [ -n "$MYSQL_PASSWORD" ] || die "Empty MySQL password. Make the database in aaPanel first (guide Step 5B.4), save its password in your password manager, then run this again."
  fi
  # URL-encode user/password via the environment, never argv, never printed.
  ENC_USER="$(MN_V="$MYSQL_USER" node -e 'console.log(encodeURIComponent(process.env.MN_V))')"
  ENC_PASS="$(MN_V="$MYSQL_PASSWORD" node -e 'console.log(encodeURIComponent(process.env.MN_V))')"
  if [ "$REDIS_RUNNING" = 1 ] && [ "$REDIS_NEEDS_AUTH" = 0 ] && [ ! -f /etc/redis/redis.conf ]; then
    # aaPanel Redis, no password, not ours to reconfigure.
    REDIS_PASS=""; REDIS_URL="redis://127.0.0.1:6379"
    warn "Using your aaPanel Redis with no password. That is OK only because it listens on 127.0.0.1. Never open 6379."
  elif [ "$REDIS_RUNNING" = 1 ] && [ "$REDIS_NEEDS_AUTH" = 1 ]; then
    REDIS_PASS="${REDIS_PASSWORD:-}"
    if [ -z "$REDIS_PASS" ] && [ "$YES" = 0 ]; then
      printf '  Redis password (hidden): '; read -rs REDIS_PASS </dev/tty || REDIS_PASS=""; echo
    fi
    [ -n "$REDIS_PASS" ] || die "Your Redis asks for a password. Run again with REDIS_PASSWORD='...' (from aaPanel Redis settings)."
    ENC_REDIS="$(MN_V="$REDIS_PASS" node -e 'console.log(encodeURIComponent(process.env.MN_V))')"
    REDIS_URL="redis://:${ENC_REDIS}@127.0.0.1:6379"
  else
    REDIS_PASS=$(openssl rand -hex 24)
    REDIS_URL="redis://:${REDIS_PASS}@127.0.0.1:6379"
  fi
  APP_SECRET=$(openssl rand -hex 32)
  MAIL_KEY=$(openssl rand -hex 32)
  umask 077
  cat > .env <<EOF
NODE_ENV=production
SENDING_MODE=demo
EXTERNAL_SENDING_ENABLED=false
AUTH_REQUIRED=true
SCHEDULER_TICK=on
TZ=Asia/Dhaka
DATABASE_URL=mysql://${ENC_USER}:${ENC_PASS}@${MYSQL_HOST}:${MYSQL_PORT}/${MYSQL_DB}
MYSQL_DB=${MYSQL_DB}
MYSQL_USER=${MYSQL_USER}
MYSQL_HOST=${MYSQL_HOST}
MYSQL_PORT=${MYSQL_PORT}
REDIS_URL=${REDIS_URL}
REDIS_PASSWORD=${REDIS_PASS}
API_HOST=127.0.0.1
API_PORT=54000
WEB_PORT=53000
API_URL=http://127.0.0.1:54000
NEXT_PUBLIC_API_URL=http://127.0.0.1:54000
APP_SECRET=${APP_SECRET}
MAILBOX_ENCRYPTION_KEY=${MAIL_KEY}
AI_PROVIDER=mock
VERIFICATION_PROVIDER=mock
SMTP_HOST=127.0.0.1
SMTP_PORT=51025
MAILPIT_HTTP=http://127.0.0.1:58025
EOF
  if [ -n "$DOMAIN" ]; then
    cat >> .env <<EOF
APP_DOMAIN=${DOMAIN}
WEB_ORIGIN=https://${DOMAIN}
WEB_BASE_URL=https://${DOMAIN}
TRACKING_BASE_URL=https://${DOMAIN}
EOF
  fi
  chmod 600 .env
  unset MYSQL_PASSWORD ENC_PASS
  ok ".env created (mode 600). Sending is OFF (demo)."
  echo "  Never share .env. Never put it in chat, git, or screenshots."
fi

# --- 5. MySQL check + first import, Redis password --------------------------
say "5. Check MySQL database '$MYSQL_DB' and import tables if empty"
if [ "$DRY" = 1 ]; then
  echo "  [dry-run] test MySQL login as $MYSQL_USER@$MYSQL_HOST:$MYSQL_PORT (password hidden, via MYSQL_PWD)"
  echo "  [dry-run] if database/mailnex-mysql.sql exists and '$MYSQL_DB' has no tables, import it"
  echo "  [dry-run] if tables already exist, import nothing (safe to run again)"
  echo "  [dry-run] apt Redis only: set localhost bind + password from .env"
else
  # Read the connection back from .env so re-runs use the same settings.
  DB_URL="$(env_get DATABASE_URL)"
  case "$DB_URL" in mysql://*|mysql2://*) ;; *) die "DATABASE_URL in .env is not mysql://. Fix .env by hand or rename it and run this script again.";; esac
  # Parse with node; password travels in the environment, never argv/logs.
  eval "$(MN_URL="$DB_URL" node -e '
    const u = new URL(process.env.MN_URL);
    const q = (s) => "'"'"'" + String(s).replace(/'"'"'/g, "'"'"'\\'"'"''"'"'") + "'"'"'";
    console.log("MN_HOST=" + q(u.hostname || "127.0.0.1"));
    console.log("MN_PORT=" + q(u.port || "3306"));
    console.log("MN_USER=" + q(decodeURIComponent(u.username)));
    console.log("MN_DB=" + q(decodeURIComponent(u.pathname.slice(1))));
    console.log("MN_PASS=" + q(decodeURIComponent(u.password)));
  ')"
  MYSQL_DB="$MN_DB"; MYSQL_USER="$MN_USER"; MYSQL_HOST="$MN_HOST"; MYSQL_PORT="$MN_PORT"
  MYSQL_BIN="$(find_bin mysql)"
  if [ -z "$MYSQL_BIN" ]; then
    warn "No MySQL client, so the login test and SQL import are skipped."
    echo "  Import database/mailnex-mysql.sql by hand: aaPanel -> Database ->"
    echo "  $MYSQL_DB -> Import (or phpMyAdmin -> Import). Guide Step 5B.4."
    echo "  The migrate step below still tests the real connection."
  else
    if ! MYSQL_PWD="$MN_PASS" "$MYSQL_BIN" -h "$MN_HOST" -P "$MN_PORT" -u "$MN_USER" \
        -e "SELECT 1" "$MN_DB" >/dev/null 2>&1; then
      die "Cannot log in to MySQL database '$MN_DB' as '$MN_USER' at $MN_HOST:$MN_PORT.
  Check in aaPanel -> Database: the database and user exist, the password
  matches .env, and access permission allows this server (127.0.0.1 / local).
  Do not edit other databases. Fix this one, then run this script again."
    fi
    ok "MySQL login OK: database '$MN_DB', user '$MN_USER' (password not shown)"
    TABLES="$(MYSQL_PWD="$MN_PASS" "$MYSQL_BIN" -N -h "$MN_HOST" -P "$MN_PORT" -u "$MN_USER" \
      -e "SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA='$MN_DB'" 2>/dev/null || echo "?")"
    if [ -f database/mailnex-mysql.sql ]; then
      if [ "$TABLES" = "0" ]; then
        echo "  Importing database/mailnex-mysql.sql into '$MN_DB' ..."
        MYSQL_PWD="$MN_PASS" "$MYSQL_BIN" -h "$MN_HOST" -P "$MN_PORT" -u "$MN_USER" \
          "$MN_DB" < database/mailnex-mysql.sql \
          || die "SQL import failed. Import database/mailnex-mysql.sql by hand in aaPanel/phpMyAdmin (guide Step 5B.4), then run this script again."
        ok "Tables imported from database/mailnex-mysql.sql"
      else
        ok "Database already has $TABLES tables — import skipped (nothing overwritten)"
      fi
    else
      warn "database/mailnex-mysql.sql not found — the migrate step below makes the tables."
    fi
  fi
  unset MN_PASS DB_URL
  # Redis password: only for the apt Redis we own. aaPanel Redis is left alone.
  REDIS_PASS="$(env_get REDIS_PASSWORD)"
  CONF=/etc/redis/redis.conf
  if [ -n "$REDIS_PASS" ] && [ -f "$CONF" ] && command -v redis-server >/dev/null; then
    [ -f "$CONF.mailnex-backup" ] || $SUDO cp "$CONF" "$CONF.mailnex-backup"
    $SUDO sed -i -E "s/^#? ?bind .*/bind 127.0.0.1 -::1/" "$CONF"
    $SUDO sed -i -E "s/^#? ?protected-mode .*/protected-mode yes/" "$CONF"
    if grep -qE "^requirepass " "$CONF"; then
      $SUDO sed -i -E "s|^requirepass .*|requirepass ${REDIS_PASS}|" "$CONF"
    else echo "requirepass ${REDIS_PASS}" | $SUDO tee -a "$CONF" >/dev/null; fi
    $SUDO systemctl restart redis-server
    ok "Redis (apt): localhost only, password set"
  elif [ "$REDIS_RUNNING" = 1 ]; then
    ok "Redis already running — config left alone. Keep 6379 closed to the public."
  else
    warn "Redis password not set (no REDIS_PASSWORD or no $CONF). Check Redis is localhost-only."
  fi
fi

# --- 6. Build ----------------------------------------------------------------
say "6. Install packages and build (first time takes some minutes)"
run npm ci --no-audit --no-fund
if [ "$DRY" = 1 ]; then echo "  [dry-run] npm run build (web)"
else
  (cd apps/web && NODE_OPTIONS=--max-old-space-size=1024 npx next build) \
    || die "Web build failed. Most common cause: low RAM. Add 2 GB swap, then run this script again. Nothing else was changed."
  ok "Web build done"
fi

# --- 7. Database tables + owner ---------------------------------------------
say "7. Database tables and your login"
if [ "$DRY" = 1 ]; then echo "  [dry-run] db:migrate (safe to run again) + init-owner --if-missing"
else
  node --env-file=.env node_modules/tsx/dist/cli.mjs packages/db/src/migrate.ts
  node --env-file=.env node_modules/tsx/dist/cli.mjs packages/db/src/init-owner.ts --if-missing
  ok "Tables ready. Owner ready (password set in that step if it was new)."
fi

# --- 8. PM2 start -------------------------------------------------------------
say "8. Start MailNex with PM2"
if [ "$DRY" = 1 ]; then echo "  [dry-run] pm2 startOrReload ecosystem.config.cjs && pm2 save"
else
  pm2 startOrReload ecosystem.config.cjs
  pm2 save
  echo "  To start MailNex after a server reboot, run the command PM2 prints:"
  pm2 startup systemd -u "$(whoami)" --hp "$HOME" || warn "pm2 startup needs sudo; run: sudo env PATH=\$PATH pm2 startup"
  pm2 save
fi

# --- 9. Health check -----------------------------------------------------------
say "9. Check it works"
if [ "$DRY" = 1 ]; then echo "  [dry-run] curl API health + web login (install FAILS if either is down)"
else
  API_OK=0; WEB_OK=0
  for i in $(seq 1 45); do
    curl -fsS --max-time 3 http://127.0.0.1:54000/health 2>/dev/null | grep -q '"ok":true' && { API_OK=1; break; }
    sleep 2
  done
  for i in $(seq 1 30); do
    CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 http://127.0.0.1:53000/login 2>/dev/null || echo 000)"
    case "$CODE" in 2*|3*) WEB_OK=1; break;; esac
    sleep 2
  done
  echo "  API:  $(curl -s --max-time 5 http://127.0.0.1:54000/health || echo DOWN)"
  echo "  Web:  HTTP ${CODE:-000}  (want 200)"
  pm2 status || true
  if [ "$API_OK" != 1 ] || [ "$WEB_OK" != 1 ]; then
    die "MailNex did not come up healthy (API ok=$API_OK, web ok=$WEB_OK) — NOT done.
  Look: pm2 logs --lines 60   and   pm2 status
  Common causes: MySQL/Redis not running, .env DATABASE_URL wrong, port
  53000/54000 taken by another app. Fix that one thing, then run this
  script again (safe to re-run). Sending is still OFF (demo)."
  fi
  ok "API and web both healthy"
fi

say "Next: aaPanel clicks (guide Step 5B.7 and 5B.8)"
cat <<EOF
  1. DNS: A record  mailnex.your-domain -> this VPS IP
  2. aaPanel -> Website -> Add site: that name, Pure static,
     database: Do not create (your '$MYSQL_DB' MySQL database already exists)
  3. SSL -> Let's Encrypt -> Apply, then Force HTTPS
  4. Reverse proxy -> target http://127.0.0.1:53000
  5. Paste the Nginx snippet from the guide (opens/clicks -> API)
  6. Firewall: only 80, 443, SSH open. Never open 53000/54000/3306/6379.
  7. Open https://your-name and log in. Sending is still OFF (demo).
  8. Demo mail catcher (Mailpit): demo sends go to SMTP 127.0.0.1:51025
     and are read at http://127.0.0.1:58025 — but aaPanel has no Docker
     profile to start it for you, and this script does not install it.
     Install Mailpit yourself (single binary: mailpit.axllent.org, run
     it bound to 127.0.0.1 only, e.g. under PM2/systemd), or accept that
     demo sends fail closed with the reason named. Never open 51025 or
     58025 to the public. External sending stays OFF either way.
EOF
echo "Done."
