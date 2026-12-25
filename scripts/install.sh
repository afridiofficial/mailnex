#!/usr/bin/env bash
# MailNex one-command installer.
#
#   curl -fsSL https://raw.githubusercontent.com/afridiofficial/mailnex/main/scripts/install.sh | bash
#   curl -fsSL .../install.sh | bash -s -- --domain app.your-domain.com \
#        --tracking-domain t.your-outreach.com --email you@your-domain.com
#   bash scripts/install.sh --dry-run        # from a cloned repo: change nothing
#
# What it does: preflight (OS, arch, RAM, disk, ports, git, Docker), clones
# https://github.com/afridiofficial/mailnex.git into /opt/mailnex (or
# $MAILNEX_DIR / --dir) when you are not already in a MailNex checkout, then
# hands over to scripts/install-vps.sh, which generates secrets on this
# machine, builds, migrates and health-gates API + web.
#
# Demo-safe by default and fail-closed: SENDING_MODE=demo and
# EXTERNAL_SENDING_ENABLED=false come from install-vps.sh; this script never
# enables external sending, never prints a secret, and never installs Docker
# silently (get.docker.com runs only with --yes or after you answer yes).
# Re-running is safe: an existing checkout is reused, existing .env secrets
# are never overwritten. aaPanel (no Docker) users: use
# scripts/install-aapanel.sh instead — see docs/DEPLOYMENT.md.
set -euo pipefail

REPO_URL="https://github.com/afridiofficial/mailnex.git"
DRY=0; YES=0; DOMAIN=""; TRACKING=""; EMAIL=""; DIR="${MAILNEX_DIR:-}"
say()  { printf '%s\n' "$*"; }
ok()   { printf '  ok    %s\n' "$*"; }
warn() { printf '  warn  %s\n' "$*" >&2; }
die()  { printf '\nRefusing: %s\n' "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

usage() {
  cat <<'EOF'
MailNex installer — demo-safe, one command.

  install.sh [--domain app.example.com] [--tracking-domain t.example.com]
             [--email you@example.com] [--dir /opt/mailnex]
             [--dry-run] [--yes] [--help]

  --domain           dashboard hostname (bare, DNS must point here; enables
                     the https/Caddy profile). Omit for loopback-only demo.
  --tracking-domain  pixel/click hostname (subdomain of the outreach domain)
  --email            ACME/Let's Encrypt contact email
  --dir              install folder (default: current checkout, else
                     $MAILNEX_DIR, else /opt/mailnex)
  --dry-run          preflight + print what would happen; change nothing
  --yes              answer yes to prompts (incl. Docker install). Without
                     it, Docker is installed only if you confirm.
  --help             this text

Demo mode stays on (SENDING_MODE=demo, EXTERNAL_SENDING_ENABLED=false)
until you change .env yourself. Nothing here enables external sending.
EOF
}
while [ $# -gt 0 ]; do case "$1" in
  --dry-run) DRY=1;; --yes|-y) YES=1;;
  --domain) DOMAIN="${2:-}"; shift;; --tracking-domain) TRACKING="${2:-}"; shift;;
  --email) EMAIL="${2:-}"; shift;; --dir) DIR="${2:-}"; shift;;
  -h|--help) usage; exit 0;;
  *) die "unknown option: $1 (try --help)";;
esac; shift; done
for d in "$DOMAIN" "$TRACKING"; do
  [ -z "$d" ] || printf '%s' "$d" | grep -qE '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$' \
    || die "'$d' is not a bare hostname (no https://, no path, no port)"; done
[ -z "$EMAIL" ] || printf '%s' "$EMAIL" | grep -qE '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' \
  || die "'$EMAIL' does not look like an email address"

confirm() {  # never assumes yes on a tty-less run without --yes
  [ "$YES" = 1 ] && return 0
  [ -t 0 ] || { warn "not a terminal and --yes was not given: $1"; return 1; }
  printf '%s [y/N] ' "$1"; read -r a; case "$a" in y|Y|yes|YES) return 0;; *) return 1;; esac
}
is_checkout() { [ -f "$1/docker-compose.prod.yml" ] && [ -f "$1/scripts/install-vps.sh" ] && [ -f "$1/package.json" ]; }

# Where are we? A real script file inside a checkout, the cwd being one,
# an explicit --dir, or the default /opt/mailnex (curl|bash case: $0 is bash).
SCRIPT_DIR=""
case "${BASH_SOURCE[0]:-}" in */*) SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" 2>/dev/null && pwd || true)";; esac
CHECKOUT=""
if [ -n "$DIR" ]; then CHECKOUT="$DIR"
elif [ -n "$SCRIPT_DIR" ] && is_checkout "$SCRIPT_DIR/.."; then CHECKOUT="$(cd "$SCRIPT_DIR/.." && pwd)"
elif is_checkout "$PWD"; then CHECKOUT="$PWD"
else CHECKOUT="/opt/mailnex"; fi

say "MailNex installer$([ "$DRY" = 1 ] && echo ' (DRY RUN: nothing will change)')"
say "  folder: $CHECKOUT   domain: ${DOMAIN:-none yet}   tracking: ${TRACKING:-none yet}"
say "  mode: demo (SENDING_MODE=demo, EXTERNAL_SENDING_ENABLED=false) — external sending stays OFF"
say ""
say "Preflight"
OS="unknown"; [ -r /etc/os-release ] && OS="$(. /etc/os-release 2>/dev/null; echo "${PRETTY_NAME:-unknown}")"
ARCH="$(uname -m 2>/dev/null || echo unknown)"
say "  os    $OS  ·  arch $ARCH"
case "$OS" in *Ubuntu*|*Debian*) ok "supported OS (Ubuntu/Debian)";;
  *) warn "tested target is Ubuntu 22.04/24.04 or Debian; Docker is the only hard requirement, continuing";; esac
case "$ARCH" in x86_64|amd64|aarch64|arm64) ok "arch $ARCH";;
  *) warn "arch $ARCH is untested — container images may not exist for it";; esac
RAM_MB="$(awk '/^MemTotal:/{printf "%d", $2/1024}' /proc/meminfo 2>/dev/null || echo 0)"
DISK_PATH="$CHECKOUT"; while [ ! -d "$DISK_PATH" ] && [ "$DISK_PATH" != "/" ]; do DISK_PATH="$(dirname "$DISK_PATH")"; done
DISK_GB="$(df -Pk "$DISK_PATH" 2>/dev/null | awk 'NR==2{printf "%d", $4/1048576}')"
say "  ram   ${RAM_MB:-0} MB   free disk ${DISK_GB:-?} GB"
[ "${RAM_MB:-0}" -ge 3500 ] && ok "4 GB class: comfortable" \
  || { [ "${RAM_MB:-0}" -ge 1700 ] && warn "2 GB class: workable, swap strongly advised (install-vps.sh offers it)" \
       || warn "under 2 GB RAM: the build will likely be OOM-killed. 2 GB minimum, 4 GB recommended"; }
[ "${DISK_GB:-0}" -ge 15 ] && ok "disk headroom fine" \
  || warn "under 15 GB free: Docker images plus backups will fill this. 40 GB+ is the sane floor"
port_busy() {
  if have ss; then ss -ltn 2>/dev/null | awk '{print $4}' | grep -qE "[:.]$1\$"
  elif have netstat; then netstat -ltn 2>/dev/null | awk '{print $4}' | grep -qE "[:.]$1\$"
  else (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null && { exec 3>&- 3<&-; true; } || false; fi
}
if [ -n "$DOMAIN" ]; then
  for p in 80 443; do
    if port_busy "$p"; then warn "port $p is already in use — Caddy cannot get a certificate until it is free (old nginx/apache? aaPanel? then use scripts/install-aapanel.sh)"
    else ok "port $p free"; fi
  done
else say "  ports 80/443 not checked (no domain: loopback-only demo, SSH tunnel in)"; fi

NEED_CLONE=0; is_checkout "$CHECKOUT" || NEED_CLONE=1
if have git; then ok "git $(git --version | awk '{print $3}')"
elif [ "$NEED_CLONE" = 1 ]; then die "git is not installed and MailNex must be cloned. Install it (sudo apt-get install -y git) and re-run. Nothing was changed."
else warn "git not found — fine for this checkout, but updates via --git will need it"; fi

if have docker && docker compose version >/dev/null 2>&1; then
  ok "$(docker --version) · compose present"
  docker info >/dev/null 2>&1 || warn "docker installed but this user cannot talk to it: sudo usermod -aG docker \$USER, then log out/in (root-equivalent group — your call)"
elif [ "$DRY" = 1 ]; then
  say "  would ask (or use --yes), then install Docker via https://get.docker.com — never silently"
else
  say "  Docker is not installed. The official convenience script is https://get.docker.com"
  say "  (review it first if you like; install-vps.sh also offers Docker's apt repo)."
  if confirm "Install Docker now via get.docker.com?"; then
    curl -fsSL https://get.docker.com | sh
    have docker || die "Docker install finished but 'docker' is not on PATH — open a new shell and re-run"
    ok "Docker installed"
  else
    die "Docker is required for this path. Install it your way and re-run, or use scripts/install-aapanel.sh on aaPanel. Nothing was changed."
  fi
fi

say ""
if [ "$NEED_CLONE" = 1 ]; then
  if [ -e "$CHECKOUT" ] && [ -n "$(ls -A "$CHECKOUT" 2>/dev/null)" ]; then
    die "$CHECKOUT exists, is not empty, and is not a MailNex checkout. Pick another --dir. Nothing was changed."
  fi
  if [ "$DRY" = 1 ]; then
    say "Would clone $REPO_URL into $CHECKOUT, then delegate to scripts/install-vps.sh"
  else
    PARENT="$(dirname "$CHECKOUT")"
    if [ ! -w "$PARENT" ] && [ "$(id -u)" != 0 ]; then
      if have sudo && confirm "Create $CHECKOUT with sudo and give it to $USER?"; then
        sudo mkdir -p "$CHECKOUT" && sudo chown "$(id -u):$(id -g)" "$CHECKOUT"
      else die "cannot write $PARENT. Re-run with sudo, or use --dir \"\$HOME/mailnex\". Nothing was changed."; fi
    fi
    say "Cloning MailNex into $CHECKOUT ..."
    git clone "$REPO_URL" "$CHECKOUT" || die "git clone failed (network? repo not public yet?). Nothing was installed."
    is_checkout "$CHECKOUT" || die "clone finished but $CHECKOUT does not look like MailNex — refusing to continue"
    ok "cloned"
  fi
else
  ok "existing MailNex checkout reused: $CHECKOUT (re-running is safe; update later with scripts/update.sh --git)"
fi

# Delegate. Flags are rebuilt from validated values, never eval'd.
ARGS=()
[ "$DRY" = 1 ] && ARGS+=(--dry-run)
[ "$YES" = 1 ] && ARGS+=(--yes)
[ -n "$DOMAIN" ] && ARGS+=(--domain "$DOMAIN")
[ -n "$TRACKING" ] && ARGS+=(--tracking-domain "$TRACKING")
[ -n "$EMAIL" ] && ARGS+=(--email "$EMAIL")
say ""
if [ "$DRY" = 1 ] && [ "$NEED_CLONE" = 1 ]; then
  say "Would run: (cd $CHECKOUT && bash scripts/install-vps.sh ${ARGS[*]:-})"
  say "DRY RUN complete — nothing was changed, cloned, installed or started."
  exit 0
fi
say "Handing over to scripts/install-vps.sh ..."
# ${ARGS[@]+...} keeps bash 4.2 + set -u happy with an empty array.
bash "$CHECKOUT/scripts/install-vps.sh" ${ARGS[@]+"${ARGS[@]}"}

cat <<'EOF'

Provider SMTP reality (demo sends to Mailpit either way; this matters
before any pilot): Hetzner blocks outbound ports 25/465 on new accounts
by default — port 587 usually works, or ask support to unblock after
your first invoice. DigitalOcean blocks SMTP ports (25/465/587) on
droplets by default and generally will not lift the block for cold
outreach — if you are on DigitalOcean, plan an external relay or a
different host before pilot, not after.
Next steps are printed above by install-vps.sh: set the owner password,
enrol 2FA before going public, and take a first backup
(bash scripts/backup.sh).
EOF
