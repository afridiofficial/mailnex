#!/usr/bin/env bash
# Shared helpers for MailNex ops scripts. Sourced, never run directly.
# Rules every caller inherits: secrets are never printed, never passed on a
# command line (visible in `ps`), and never written anywhere but the private
# .env at mode 600. Destructive things need an explicit flag, not a default.

ops_root() { (cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd); }
say()  { printf '%s\n' "$*"; }
ok()   { printf '  ok    %s\n' "$*"; }
warn() { printf '  warn  %s\n' "$*" >&2; }
bad()  { printf '  FAIL  %s\n' "$*" >&2; }
die()  { printf '\nRefusing: %s\n' "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

# 32 bytes of hex. Hex on purpose: it survives .env, URLs, YAML and shells
# without quoting surprises, which base64 with +/= does not.
gen_secret() {
  if have openssl; then openssl rand -hex 32
  elif [ -r /dev/urandom ]; then od -An -tx1 -N32 /dev/urandom | tr -d ' \n'; echo
  else die "no openssl and no /dev/urandom — cannot generate a real secret"; fi
}

mem_mb()  { awk '/^MemTotal:/{printf "%d", $2/1024}' /proc/meminfo 2>/dev/null || echo 0; }
swap_mb() { awk '/^SwapTotal:/{printf "%d", $2/1024}' /proc/meminfo 2>/dev/null || echo 0; }
disk_free_gb() { df -Pk "${1:-.}" 2>/dev/null | awk 'NR==2{printf "%d", $4/1048576}'; }
cpu_count() { nproc 2>/dev/null || echo 1; }

port_busy() {  # 0 = something is listening
  if have ss; then ss -ltn 2>/dev/null | awk '{print $4}' | grep -qE "[:.]$1\$"
  elif have netstat; then netstat -ltn 2>/dev/null | awk '{print $4}' | grep -qE "[:.]$1\$"
  else (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null && { exec 3>&- 3<&-; true; } || false; fi
}

confirm() {  # confirm "question" — honours OPS_YES=1, never assumes on a tty-less run
  [ "${OPS_YES:-}" = "1" ] && return 0
  [ -t 0 ] || { warn "not a terminal and --yes was not given: $1"; return 1; }
  printf '%s [y/N] ' "$1"; read -r a; case "$a" in y|Y|yes|YES) return 0;; *) return 1;; esac
}

# env_get KEY FILE — value or empty. Never `source` an .env we did not write.
env_get() { [ -f "$2" ] || return 0; sed -n "s/^$1=//p" "$2" | tail -1; }

# env_set KEY VALUE FILE — replace or append, keeping mode 600. The value
# travels through the environment, not argv, so it stays out of `ps`.
env_set() {
  local key="$1" file="$3"; OPS_VALUE="$2" OPS_KEY="$key" OPS_FILE="$file" node -e '
    const fs=require("fs"); const {OPS_KEY:k,OPS_VALUE:v,OPS_FILE:f}=process.env;
    let s=""; try{s=fs.readFileSync(f,"utf8")}catch{}
    const line=`${k}=${v}`;
    s = new RegExp(`^${k}=.*$`,"m").test(s) ? s.replace(new RegExp(`^${k}=.*$`,"m"), line)
        : (s && !s.endsWith("\n") ? s+"\n" : s) + line + "\n";
    fs.writeFileSync(f,s,{mode:0o600}); fs.chmodSync(f,0o600);'
}

compose_file() { echo "${MAILNEX_COMPOSE_FILE:-docker-compose.prod.yml}"; }
dc() { docker compose -f "$(compose_file)" "$@"; }

wait_health() {  # wait_health URL SECONDS LABEL
  local url="$1" secs="${2:-180}" label="${3:-MailNex}" i=0
  while [ "$i" -lt "$secs" ]; do
    if curl -fsS --max-time 4 "$url" 2>/dev/null | grep -q '"ok":true'; then
      ok "$label healthy after ${i}s"; return 0; fi
    sleep 3; i=$((i+3))
  done
  bad "$label did not become healthy in ${secs}s ($url)"; return 1
}

app_version() { node -e 'console.log(require(process.argv[1]).version)' "$(ops_root)/package.json" 2>/dev/null || echo unknown; }
