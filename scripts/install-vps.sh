#!/usr/bin/env bash
# MailNex on an Ubuntu 22.04/24.04 VPS — one command, idempotent, honest.
#
#   bash scripts/install-vps.sh --dry-run
#   bash scripts/install-vps.sh --domain app.your-domain.com \
#        --tracking-domain t.your-outreach.com --email you@your-domain.com
#   bash scripts/install-vps.sh                      # no domain yet: loopback
#                                                    # only, demo profile, SSH tunnel in
#
# What it does: checks the box, offers swap on a small one, installs Docker
# only if you say yes, generates real secrets ON THIS MACHINE into .env
# (mode 600, never printed, never overwritten), builds, migrates, waits for
# health, and tells you the two things only you can do (password, 2FA).
#
# What it will never do: enable external sending, seed demo data without
# --seed-demo, open a firewall port, change SSH, sign you up for anything,
# or print a secret. Hardening is a separate, reviewed step:
# scripts/harden-vps.sh. Re-running this script is safe and is the fix for
# most half-finished installs.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
# shellcheck source=scripts/lib-ops.sh
. scripts/lib-ops.sh

# lib-ops env_set/app_version use node; a Docker-only VPS may not have it.
# Pure-bash fallbacks (values here are hex secrets, hostnames, URLs, emails).
if ! have node; then
  app_version() { sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' package.json | head -1; }
  env_set() {  # env_set KEY VALUE FILE
    local esc; esc=$(printf '%s' "$2" | sed 's/[&|\\]/\\&/g')
    if grep -q "^$1=" "$3" 2>/dev/null; then sed -i "s|^$1=.*|$1=$esc|" "$3"
    else printf '%s=%s\n' "$1" "$2" >> "$3"; fi
    chmod 600 "$3"
  }
fi
wait_web() {  # web has no {"ok":true}; a 200/3xx on /login is the proof
  local i=0 code
  while [ "$i" -lt "${1:-180}" ]; do
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 4 http://127.0.0.1:53000/login 2>/dev/null || echo 000)
    case "$code" in 2*|3*) ok "web healthy after ${i}s (HTTP $code on /login)"; return 0;; esac
    sleep 3; i=$((i+3))
  done
  bad "web did not answer on http://127.0.0.1:53000/login in ${1:-180}s"; return 1
}

DRY=0; DOMAIN=""; TRACKING=""; EMAIL=""; SEED=0; SWAP_GB=""; NO_DOCKER_INSTALL=0; PROFILES=""
while [ $# -gt 0 ]; do case "$1" in
  --dry-run) DRY=1;; --yes) OPS_YES=1; export OPS_YES;;
  --domain) DOMAIN="${2:-}"; shift;; --tracking-domain) TRACKING="${2:-}"; shift;;
  --email) EMAIL="${2:-}"; shift;; --seed-demo) SEED=1;;
  --swap-gb) SWAP_GB="${2:-}"; shift;; --no-docker-install) NO_DOCKER_INSTALL=1;;
  -h|--help) sed -n '2,22p' "$0"; exit 0;;
  *) die "unknown option: $1 (try --help)";;
esac; shift; done
for d in "$DOMAIN" "$TRACKING"; do
  [ -z "$d" ] || echo "$d" | grep -qE '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$' \
    || die "'$d' is not a bare hostname (no https://, no path, no port)"; done
run() { if [ "$DRY" = 1 ]; then say "  would run: $*"; else "$@"; fi; }

say "MailNex $(app_version) — VPS install$([ "$DRY" = 1 ] && echo ' (DRY RUN: nothing will change)')"
say "  folder: $ROOT   domain: ${DOMAIN:-none yet}   tracking: ${TRACKING:-none yet}"
say ""
say "1. The box"
OS="$(. /etc/os-release 2>/dev/null; echo "${PRETTY_NAME:-unknown}")"
say "  os    $OS  ·  $(cpu_count) vCPU  ·  arch $(uname -m)"
case "$OS" in *Ubuntu\ 22*|*Ubuntu\ 24*|*Debian*) ok "supported OS";;
  *) warn "tested target is Ubuntu 22.04/24.04; this may still work — Docker is the only real requirement";; esac
RAM="$(mem_mb)"; SWAP="$(swap_mb)"; DISK="$(disk_free_gb "$ROOT")"
say "  ram   ${RAM} MB   swap ${SWAP} MB   free disk ${DISK} GB"
# Measured 12 Dec 2026: the running stack is ~0.7 GB PSS without wrappers,
# ~1.0 GB as the demo runs it. The BUILD is the spike, not the app.
if   [ "$RAM" -ge 3500 ]; then ok "4 GB class: comfortable, build and run at the same time"
elif [ "$RAM" -ge 1700 ]; then warn "2 GB class: workable for one operator, tight at build time — swap is not optional (docs/DEPLOYMENT.md §2)"
elif [ "$RAM" -gt 0 ];     then bad "under 2 GB: MailNex will swap itself to death. 2 GB minimum, 4 GB recommended."
     [ "$DRY" = 1 ] || confirm "Continue anyway?" || die "stopped at your request"
else warn "could not read /proc/meminfo"; fi
[ "${DISK:-0}" -ge 15 ] && ok "disk: images ~2-3 GB, database starts ~100 MB, backups are the growth" \
  || warn "under 15 GB free: Docker images plus backups will fill this. 40 GB+ is the sane floor"
for p in 80 443 53000 54000; do
  if port_busy "$p"; then
    case "$p" in 80|443) [ -n "$DOMAIN" ] && warn "port $p is already in use — Caddy cannot get a certificate until it is free (old nginx/apache?)" || ok "port $p busy, but no domain was given";;
                 *) warn "port $p is in use — MailNex already running? Re-running is fine; something else there is not";; esac
  else ok "port $p free"; fi
done

say ""
say "2. Swap"
if [ "$SWAP" -ge 1024 ]; then ok "${SWAP} MB already there"
elif [ "$RAM" -ge 7000 ] && [ -z "$SWAP_GB" ]; then ok "plenty of RAM; a 2 GB swapfile is still cheap insurance (--swap-gb 2)"
else
  GB="${SWAP_GB:-4}"
  say "  A ${GB} GB swapfile turns 'the build got OOM-killed at 2am' into 'the build was slow'."
  say "  It is not extra RAM for daily use — if MailNex swaps in normal operation, buy RAM."
  if [ "$DRY" = 1 ]; then say "  would run: fallocate -l ${GB}G /swapfile && chmod 600 && mkswap && swapon && add to /etc/fstab + vm.swappiness=10"
  elif confirm "Create a ${GB} GB swapfile (needs sudo)?"; then
    sudo fallocate -l "${GB}G" /swapfile || sudo dd if=/dev/zero of=/swapfile bs=1M count=$((GB*1024)) status=none
    sudo chmod 600 /swapfile; sudo mkswap /swapfile >/dev/null; sudo swapon /swapfile
    grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
    sudo sysctl -q vm.swappiness=10; echo 'vm.swappiness=10' | sudo tee /etc/sysctl.d/99-mailnex.conf >/dev/null
    ok "swap on, swappiness 10"
  else warn "no swap. On 2 GB the first build may be killed — re-run with --swap-gb 4 if it is"; fi
fi

say ""
say "3. Docker"
if have docker && docker compose version >/dev/null 2>&1; then
  ok "$(docker --version) · $(docker compose version --short 2>/dev/null || echo compose)"
  docker info >/dev/null 2>&1 || warn "docker is installed but this user cannot talk to it: sudo usermod -aG docker \$USER, then log out and back in (that group is root-equivalent — your call)"
elif [ "$NO_DOCKER_INSTALL" = 1 ]; then die "Docker missing and --no-docker-install given"
elif [ "$DRY" = 1 ]; then say "  would ask, then run: Docker's official apt repository setup + docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin"
else
  say "  Docker is not installed. This uses Docker's own apt repository (not Ubuntu's"
  say "  older docker.io, not a curl-pipe-to-shell). It needs sudo and a few minutes."
  confirm "Install Docker Engine + Compose plugin now?" || die "Docker is required; install it your way and re-run"
  sudo apt-get update -qq
  sudo apt-get install -y -qq ca-certificates curl gnupg
  sudo install -m 0755 -d /etc/apt/keyrings
  # shellcheck disable=SC1091
  . /etc/os-release
  curl -fsSL "https://download.docker.com/linux/${ID}/gpg" | sudo gpg --dearmor --yes -o /etc/apt/keyrings/docker.gpg
  sudo chmod a+r /etc/apt/keyrings/docker.gpg
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/${ID} ${VERSION_CODENAME} stable" \
    | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
  sudo apt-get update -qq
  sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  sudo systemctl enable --now docker
  ok "Docker installed. If the next step says permission denied: sudo usermod -aG docker \$USER and log in again."
fi

say ""
say "4. Private settings (.env)"
if [ -f .env ]; then
  ok ".env already exists — existing secrets are never regenerated or overwritten"
  [ -n "$(env_get POSTGRES_PASSWORD .env)" ] && [ -z "$(env_get MYSQL_PASSWORD .env)" ] \
    && warn "this .env is from the PostgreSQL era: MySQL secrets will be added alongside; old data does not migrate itself (docs/UPGRADE.md)"
  for k in MYSQL_PASSWORD MYSQL_ROOT_PASSWORD REDIS_PASSWORD APP_SECRET MAILBOX_ENCRYPTION_KEY; do
    if [ -z "$(env_get "$k" .env)" ]; then
      if [ "$DRY" = 1 ]; then say "  would generate missing $k into .env (value never printed)"
      else env_set "$k" "$(gen_secret)" .env; ok "generated missing $k (shown to nobody)"; fi
    fi
  done
  if [ -z "$(env_get DATABASE_URL .env)" ]; then
    if [ "$DRY" = 1 ]; then say "  would set DATABASE_URL=mysql://mailnex:<MYSQL_PASSWORD>@mysql:3306/mailnex"
    else env_set DATABASE_URL "mysql://mailnex:$(env_get MYSQL_PASSWORD .env)@mysql:3306/mailnex" .env
         env_set MYSQL_DB mailnex .env; env_set MYSQL_USER mailnex .env
         env_set MYSQL_HOST mysql .env; env_set MYSQL_PORT 3306 .env
         ok "DATABASE_URL set for the compose mysql service"; fi
  fi
  [ -n "$(env_get SENDING_MODE .env)" ] || { [ "$DRY" = 1 ] || env_set SENDING_MODE demo .env; }
  [ -n "$(env_get EXTERNAL_SENDING_ENABLED .env)" ] || { [ "$DRY" = 1 ] || env_set EXTERNAL_SENDING_ENABLED false .env; }
  [ "$(stat -c %a .env 2>/dev/null || echo 600)" = 600 ] || { warn ".env was not mode 600"; run chmod 600 .env; }
  # Non-secret settings you just asked for DO get recorded, or re-running
  # with --domain after a loopback install would silently do nothing.
  if [ -n "$DOMAIN$TRACKING$EMAIL" ]; then
    if [ "$DRY" = 1 ]; then say "  would record (non-secret only): ${DOMAIN:+APP_DOMAIN/WEB_ORIGIN/WEB_BASE_URL=$DOMAIN }${TRACKING:+TRACKING_DOMAIN/TRACKING_BASE_URL=$TRACKING }${EMAIL:+ACME_EMAIL}"
    else
      [ -n "$DOMAIN" ] && { env_set APP_DOMAIN "$DOMAIN" .env; env_set WEB_ORIGIN "https://$DOMAIN" .env; env_set WEB_BASE_URL "https://$DOMAIN" .env; }
      [ -n "$TRACKING" ] && { env_set TRACKING_DOMAIN "$TRACKING" .env; env_set TRACKING_BASE_URL "https://$TRACKING" .env; }
      [ -n "$EMAIL" ] && env_set ACME_EMAIL "$EMAIL" .env
      ok "domain settings recorded; secrets untouched"
    fi
  fi
elif [ "$DRY" = 1 ]; then
  say "  would create .env (mode 600) with five fresh 32-byte secrets generated here:"
  say "    MYSQL_PASSWORD MYSQL_ROOT_PASSWORD REDIS_PASSWORD APP_SECRET MAILBOX_ENCRYPTION_KEY"
  say "    DATABASE_URL=mysql://mailnex:<MYSQL_PASSWORD>@mysql:3306/mailnex (password not shown)"
  say "    SENDING_MODE=demo  EXTERNAL_SENDING_ENABLED=false  AUTH_REQUIRED=true  TZ=Asia/Dhaka"
  [ -n "$DOMAIN" ] && say "    APP_DOMAIN=$DOMAIN WEB_ORIGIN=https://$DOMAIN WEB_BASE_URL=https://$DOMAIN"
  [ -n "$TRACKING" ] && say "    TRACKING_DOMAIN=$TRACKING TRACKING_BASE_URL=https://$TRACKING"
else
  umask 077; : > .env; chmod 600 .env
  cat >> .env <<EOF
# MailNex private settings — generated $(date -u +%Y-%m-%d) on this machine.
# NEVER commit, paste, screenshot or email this file. Losing APP_SECRET /
# MAILBOX_ENCRYPTION_KEY means reconnecting mailboxes and re-entering keys,
# and every tracking link already in an inbox dies. Back it up encrypted,
# somewhere that is not this VPS (docs/DISASTER-RECOVERY.md).
NODE_ENV=production
TZ=Asia/Dhaka
SENDING_MODE=demo
EXTERNAL_SENDING_ENABLED=false
AUTH_REQUIRED=true
DEMO_WINDOW_OVERRIDE=false
SCHEDULER_TICK=on
AI_PROVIDER=mock
VERIFICATION_PROVIDER=mock
EOF
  for k in MYSQL_PASSWORD MYSQL_ROOT_PASSWORD REDIS_PASSWORD APP_SECRET MAILBOX_ENCRYPTION_KEY; do
    env_set "$k" "$(gen_secret)" .env; done
  env_set MYSQL_DB mailnex .env; env_set MYSQL_USER mailnex .env
  env_set MYSQL_HOST mysql .env; env_set MYSQL_PORT 3306 .env
  env_set DATABASE_URL "mysql://mailnex:$(env_get MYSQL_PASSWORD .env)@mysql:3306/mailnex" .env
  [ -n "$DOMAIN" ] && { env_set APP_DOMAIN "$DOMAIN" .env
    env_set WEB_ORIGIN "https://$DOMAIN" .env; env_set WEB_BASE_URL "https://$DOMAIN" .env; }
  [ -n "$TRACKING" ] && { env_set TRACKING_DOMAIN "$TRACKING" .env
    env_set TRACKING_BASE_URL "https://$TRACKING" .env; }
  [ -n "$EMAIL" ] && env_set ACME_EMAIL "$EMAIL" .env
  [ "$RAM" -lt 3500 ] && [ "$RAM" -gt 0 ] && \
    say "  small box: MySQL defaults are fine; the app, not the database, needs the RAM"
  ok ".env created, mode 600, five secrets generated here and shown to nobody"
fi

say ""
say "5. HTTPS config"
if [ -z "$DOMAIN" ]; then
  say "  No domain: MailNex will listen on 127.0.0.1 only. Reach it with an SSH tunnel:"
  say "    ssh -L 53000:127.0.0.1:53000 you@your-vps     then open http://127.0.0.1:53000"
  say "  That is a perfectly good way to run the demo for a week. Add DNS later"
  say "  (docs/DNS-CHECKLIST.md) and re-run with --domain."
else
  PROFILES="--profile https"
  ok "Caddy will get a certificate for $DOMAIN by itself, IF DNS already points here and 80/443 are open"
  if have getent; then
    IP="$(getent hosts "$DOMAIN" | awk '{print $1}' | head -1 || true)"
    [ -n "${IP:-}" ] && say "  DNS says $DOMAIN -> $IP (check that is this box: curl -s ifconfig.me)" \
                     || warn "$DOMAIN does not resolve yet — Caddy will retry, but fix DNS first (docs/DNS-CHECKLIST.md)"
  fi
  if [ -n "$TRACKING" ]; then
    if have getent; then
      TIP="$(getent hosts "$TRACKING" | awk '{print $1}' | head -1 || true)"
      [ -n "${TIP:-}" ] && say "  DNS says $TRACKING -> $TIP (must be this box too, or no certificate)" \
                        || warn "$TRACKING does not resolve yet — Caddy will retry, but fix DNS first (docs/DNS-CHECKLIST.md)"
    fi
    if grep -q '^#| ' deploy/Caddyfile; then
      if [ "$DRY" = 1 ]; then say "  would back up deploy/Caddyfile to deploy/Caddyfile.mailnex-backup, then uncomment the tracking-host block"
      else
        # deploy/Caddyfile is a TRACKED file: back it up first so this edit is
        # reversible (cp deploy/Caddyfile.mailnex-backup deploy/Caddyfile) and
        # visible in `git diff` instead of a silent irreversible mutation.
        [ -f deploy/Caddyfile.mailnex-backup ] || cp deploy/Caddyfile deploy/Caddyfile.mailnex-backup
        sed -i 's/^#| //' deploy/Caddyfile
        ok "tracking host enabled in deploy/Caddyfile ($TRACKING serves /t/* only); original kept at deploy/Caddyfile.mailnex-backup"
      fi
    else ok "tracking host already enabled in deploy/Caddyfile"; fi
  else warn "no tracking domain: pixels will use $DOMAIN. Fine for a pilot with tracking off; fix before volume"; fi
fi
# Demo mode needs the catcher, or sends fail closed instead of landing anywhere.
MODE="$(env_get SENDING_MODE .env)"; [ -n "$MODE" ] || MODE=demo
[ "$MODE" = demo ] && PROFILES="$PROFILES --profile demo"
# Remember the profiles so scripts/update.sh restarts the same stack
# (https+demo with a domain in demo mode) instead of guessing.
if [ "$DRY" = 1 ]; then say "  would record MAILNEX_PROFILES=\"$PROFILES\" in .env for update.sh"
elif [ -f .env ]; then env_set MAILNEX_PROFILES "$PROFILES" .env; fi

say ""
say "6. Build and start  (first build: minutes, mostly Next.js; later starts: seconds)"
if [ "$DRY" = 1 ]; then
  say "  would run: docker compose -f docker-compose.prod.yml $PROFILES up -d --build"
  say "  would wait: http://127.0.0.1:54000/health until {\"ok\":true} (migrations run on API boot), then web http://127.0.0.1:53000/login"
  if [ "$SEED" = 1 ]; then say "  would run: docker compose -f docker-compose.prod.yml exec api npm run db:seed  (fictional demo data, your explicit choice)"
  else say "  would run: docker compose -f docker-compose.prod.yml exec -it api node --import tsx packages/db/src/init-owner.ts --if-missing  (ONE owner row, password prompted hidden, zero demo rows)"; fi
else
  # shellcheck disable=SC2086
  docker compose -f docker-compose.prod.yml $PROFILES up -d --build
  wait_health http://127.0.0.1:54000/health 240 "API" || {
    say ""; docker compose -f docker-compose.prod.yml ps || true
    say ""; docker compose -f docker-compose.prod.yml logs --tail 40 api || true
    die "API not healthy. The log above usually names it plainly. Nothing was sent anywhere."; }
  wait_web 180 || {
    say ""; docker compose -f docker-compose.prod.yml ps || true
    say ""; docker compose -f docker-compose.prod.yml logs --tail 40 web || true
    die "API is healthy but the web app is not answering. Nothing was sent anywhere."; }
  docker compose -f docker-compose.prod.yml ps
  if [ "$SEED" = 1 ]; then
    docker compose -f docker-compose.prod.yml exec -T api npm run db:seed
    ok "demo data seeded (.test brands only, external sending still off)"
  elif [ -t 0 ]; then
    say "  Creating your owner account (one row, no demo data; password typed hidden, twice):"
    docker compose -f docker-compose.prod.yml exec -it api node --import tsx packages/db/src/init-owner.ts --if-missing \
      || warn "owner init did not complete - re-run the init-owner command printed below"
  else
    warn "no terminal here, so no password was prompted for. Run the init-owner command below in a real terminal."
  fi
fi

cat <<EOF

7. The two things only you can do
   a) Owner account, if step 6 did not already create it (one row, zero
      demo rows, password typed hidden, stored hashed, never in chat):
        docker compose -f docker-compose.prod.yml exec -it api node --import tsx packages/db/src/init-owner.ts --if-missing
      Add --booking-defaults for Sun-Thu Dhaka hours, or set hours in the UI.
      Forgotten password later: same command with --reset-password.
   b) 2FA, BEFORE this is reachable from the internet: log in, Settings ->
      Security, enrol your authenticator, store the recovery codes offline.
      A public login with only a password is the weakest part of this system.

   Then, in this order:
     bash scripts/harden-vps.sh --dry-run     # firewall, fail2ban, updates
     bash scripts/backup.sh                   # first backup, before you need it
     bash scripts/backup-scheduled.sh --dry-run
     docs/DNS-CHECKLIST.md                    # before any mailbox exists
     docs/DISASTER-RECOVERY.md                # test a restore while it is boring

   Provider SMTP reality (demo sends to Mailpit either way; this is for
   the day you consider pilot): Hetzner blocks outbound 25/465 by default
   on new accounts — port 587 usually works, or ask support to unblock.
   DigitalOcean blocks SMTP ports (25/465/587) on droplets by default and
   generally will not lift it for cold outreach — plan on an external
   relay or a different host before pilot, not after.

   Open: $([ -n "$DOMAIN" ] && echo "https://$DOMAIN" || echo "http://127.0.0.1:53000 (through the SSH tunnel above)")
   Mode: $MODE · external sending: OFF unless you changed .env yourself.
   This installer did not open a port, touch SSH, or enable sending.

   Undo:  docker compose -f docker-compose.prod.yml down          (data kept)
          docker compose -f docker-compose.prod.yml down -v       (DATA DELETED)
          Back up first: bash scripts/backup-scheduled.sh
EOF
[ "$DRY" = 1 ] && say "DRY RUN complete — nothing was changed, installed or started."
exit 0
