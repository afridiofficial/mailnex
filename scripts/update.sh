#!/usr/bin/env bash
# Update MailNex without gambling: backup first, snapshot the code, apply,
# rebuild, migrate, prove health — and put the old code back if it fails.
#
#   bash scripts/update.sh --from ~/mailnex-0.8.0.zip --dry-run
#   bash scripts/update.sh --from ~/mailnex-0.8.0.zip
#   bash scripts/update.sh --git            # private repo, fast-forward only
#   bash scripts/update.sh --rollback       # last code snapshot, by hand
#
# The database is the honest part: migrations here are forward-only and
# additive, so old code usually runs fine on a newer schema, but there is
# no "down" migration and this script will NOT auto-restore a database.
# Auto-restoring over live data at 3am because a healthcheck was slow is
# how you lose the replies that arrived in between. If data really must go
# back, that is scripts/restore.sh --live --confirm, by you, awake.
#
# Never update on a sending day you cannot afford to lose, and never during
# US/UK hours if a pilot is running. Friday morning Dhaka is a good slot.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
. scripts/lib-ops.sh

DRY=0; FROM=""; GIT=0; ROLLBACK=0; CF="$(compose_file)"; PROFILES="${MAILNEX_PROFILES:-}"; PROFILES_FLAG=0
while [ $# -gt 0 ]; do case "$1" in
  --dry-run) DRY=1;; --from) FROM="${2:-}"; shift;; --git) GIT=1;;
  --rollback) ROLLBACK=1;; --compose) CF="${2:-}"; shift;;
  --profiles) PROFILES="${2:-}"; PROFILES_FLAG=1; shift;; --yes) OPS_YES=1; export OPS_YES;;
  -h|--help) sed -n '2,20p' "$0"; exit 0;; *) die "unknown option: $1";;
esac; shift; done
# Remember the compose profiles the installer used: --profiles flag wins,
# then $MAILNEX_PROFILES, then MAILNEX_PROFILES in .env (written by
# install-vps.sh), else detect (domain -> https, demo -> demo/Mailpit).
# Accept both "--profile https --profile demo" and plain "https demo".
if [ "$PROFILES_FLAG" = 0 ] && [ -z "$PROFILES" ]; then PROFILES="$(env_get MAILNEX_PROFILES .env)"; fi
if [ -z "$PROFILES" ]; then
  [ -n "$(env_get APP_DOMAIN .env)" ] && PROFILES="https"
  case "$(env_get SENDING_MODE .env)" in ""|demo) PROFILES="$PROFILES demo";; esac
fi
case "$PROFILES" in *--profile*) ;; *) PROFILES="$(printf '%s' "$PROFILES" | sed 's/  */ /g;s/^ //;s/ $//' | sed 's/\b\(https\|demo\|backup\)\b/--profile \1/g')";; esac
# aaPanel guard: PM2/aaPanel installs have no Docker stack to rebuild here.
# Refuse early instead of backing up and then "restarting" nothing.
RUNNING=""
if have docker; then RUNNING="$(docker compose -f "$CF" $PROFILES ps --status running --services 2>/dev/null || true)"; fi
if [ -z "$RUNNING" ] && { [ -d /www/server/panel ] || { have pm2 && pm2 jlist 2>/dev/null | grep -qi mailnex; }; }; then
  die "this looks like an aaPanel/PM2 install (no Docker compose stack running).
  Use: bash scripts/update-aapanel.sh   (backup, packages, build, PM2 reload)
  Nothing was changed."
fi
wait_web() {
  local i=0 code
  while [ "$i" -lt "${1:-180}" ]; do
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 4 http://127.0.0.1:53000/login 2>/dev/null || echo 000)
    case "$code" in 2*|3*) ok "web healthy after ${i}s (HTTP $code on /login)"; return 0;; esac
    sleep 3; i=$((i+3))
  done
  bad "web did not answer on http://127.0.0.1:53000/login in ${1:-180}s"; return 1
}
health_gate() { wait_health http://127.0.0.1:54000/health "${1:-300}" "${2:-API}" && wait_web 180; }
SNAP_DIR="$ROOT/.local/rollbacks"; mkdir -p "$SNAP_DIR"
restart_stack() {
  have docker || { warn "no Docker here — restart MailNex your usual way (scripts/dev.sh)"; return 0; }
  # shellcheck disable=SC2086
  docker compose -f "$CF" $PROFILES up -d --build
}

if [ "$ROLLBACK" = 1 ]; then
  LAST="$(ls -1t "$SNAP_DIR"/code-*.tar.gz 2>/dev/null | head -1 || true)"
  [ -n "$LAST" ] || die "no code snapshot in $SNAP_DIR"
  say "Rollback code to $(basename "$LAST")  (.env, .local and the database are not touched)"
  [ "$DRY" = 1 ] && { say "  DRY RUN: nothing changed."; exit 0; }
  confirm "Restore that code and rebuild?" || die "stopped"
  bash scripts/backup-scheduled.sh --label before-rollback || warn "backup failed — continuing only because code rollback does not touch data"
  tar -xzf "$LAST" -C "$ROOT"; restart_stack
  health_gate 240 "API after rollback" || die "still unhealthy. Logs: docker compose -f $CF logs --tail 80 api web"
  say "Rolled back. Schema stays at the newer version (additive migrations); see docs/UPGRADE.md."
  exit 0
fi

[ -n "$FROM" ] || [ "$GIT" = 1 ] || die "give --from <release.zip>, --git, or --rollback"
[ -z "$FROM" ] || [ -f "$FROM" ] || die "no such file: $FROM"
OLD="$(app_version)"
say "MailNex update: $OLD -> $([ -n "$FROM" ] && basename "$FROM" || echo 'git fast-forward')$([ "$DRY" = 1 ] && echo ' (DRY RUN)')"
MODE="$(env_get SENDING_MODE .env)"; EXT="$(env_get EXTERNAL_SENDING_ENABLED .env)"
say "  mode ${MODE:-demo} · external sending ${EXT:-false} · compose $CF ${PROFILES}"
if [ "$EXT" = "true" ]; then
  warn "EXTERNAL SENDING IS ON. An update restarts the worker mid-queue. The gates"
  warn "re-check every send and idempotency keys prevent doubles, but the calm way"
  warn "is: kill switch on, wait for the queue to drain, update, check, kill switch off."
  [ "$DRY" = 1 ] || confirm "Update with sending on anyway?" || die "stopped — good instinct"
fi
if [ "$DRY" = 1 ]; then
  say "  would: 1) full backup  2) tar the current code to .local/rollbacks/"
  say "         3) verify the new source carries no .env/.local/keys  4) copy it over,"
  say "            never touching .env .local .git node_modules  5) show new .env.example keys"
  say "         6) rebuild + migrate on API boot  7) health-gate API + web, else restore old code"
  say "  DRY RUN: nothing changed."; exit 0
fi

say "1. Backup"; bash scripts/backup-scheduled.sh --label "before-update-$OLD"
say "2. Code snapshot"
SNAP="$SNAP_DIR/code-$(date -u +%Y%m%dT%H%M%SZ)-$OLD.tar.gz"
tar -czf "$SNAP" --exclude=.env --exclude=.local --exclude=.git --exclude=node_modules \
    --exclude=apps/web/.next --exclude='*/node_modules' .
ok "$(basename "$SNAP") ($(stat -c%s "$SNAP" 2>/dev/null || stat -f%z "$SNAP") bytes)"
ls -1t "$SNAP_DIR"/code-*.tar.gz | tail -n +6 | xargs -r rm -f   # keep five

say "3. New source"
if [ "$GIT" = 1 ]; then
  git rev-parse --is-inside-work-tree >/dev/null 2>&1 || die "not a git checkout"
  [ -z "$(git status --porcelain --untracked-files=no)" ] || \
    die "you have local changes to tracked files. Commit or stash them first — an update must not eat your edits."
  git fetch --tags --quiet
  git merge --ff-only '@{u}' || die "not a fast-forward. Your branch and the remote disagree; resolve that by hand, not in an update script."
  ok "git $(git rev-parse --short HEAD)"
else
  have unzip || die "unzip is not installed (sudo apt install unzip)"
  STAGE="$(mktemp -d)"; trap 'rm -rf "$STAGE"' EXIT
  unzip -q "$FROM" -d "$STAGE"
  SRC="$(find "$STAGE" -maxdepth 2 -name package.json -printf '%h\n' | head -1)"
  [ -n "$SRC" ] || die "that zip has no package.json near the top — is it a MailNex release?"
  # A release zip must never carry secrets. If this one does, it is not ours.
  if find "$SRC" \( -name .env -o -name '*.pem' -o -name '*.key' -o -name 'id_rsa*' -o -name demo-password.txt \) | grep -q .; then
    die "the zip contains secret-looking files. Refusing it entirely — find out where it came from."
  fi
  [ -d "$SRC/.local" ] && die "the zip contains .local/ (someone's data). Refusing."
  NEW="$(node -e 'console.log(require(process.argv[1]).version)' "$SRC/package.json")"
  say "  $OLD -> $NEW"
  [ -f "$SRC/CHANGELOG.md" ] && sed -n '1,25p' "$SRC/CHANGELOG.md"
  confirm "Apply $NEW over this folder (.env and .local untouched)?" || die "stopped before changing anything"
  if have rsync; then
    rsync -a --delete --exclude=.env --exclude=.local --exclude=.git \
      --exclude=node_modules --exclude=apps/web/.next --exclude='*/node_modules' "$SRC/" "$ROOT/"
  else
    warn "no rsync: copying over the top (files deleted upstream will linger)"
    (cd "$SRC" && tar -cf - --exclude=.env --exclude=.local .) | tar -xf - -C "$ROOT"
  fi
  ok "source applied"
fi

say "4. New settings?"
if [ -f .env.example ] && [ -f .env ]; then
  MISSING="$(comm -23 <(grep -oE '^[A-Z][A-Z0-9_]*=' .env.example | tr -d = | sort -u) \
                      <(grep -oE '^[A-Z][A-Z0-9_]*=' .env | tr -d = | sort -u) || true)"
  [ -n "$MISSING" ] && { say "  in .env.example but not your .env (all optional unless the changelog says otherwise):"
                         echo "$MISSING" | sed 's/^/    /'; } || ok "nothing new"
fi

say "5. Rebuild, migrate, prove it"
if ! restart_stack || ! health_gate 300 "API"; then
  bad "the new version did not come up healthy. Putting the old code back."
  tar -xzf "$SNAP" -C "$ROOT"; restart_stack || true
  if health_gate 240 "API after rollback"; then
    die "update failed and was rolled back to $OLD. Database untouched by the rollback (migrations that ran are additive). Logs above are the evidence — keep them."
  fi
  die "update failed AND rollback is not healthy. Do not delete anything. docs/DISASTER-RECOVERY.md, and your backup from step 1 is the floor."
fi
curl -fsS http://127.0.0.1:54000/health; echo
cat <<EOF

Updated to $(app_version). Check with your own eyes before you trust it:
  login works · dashboard counts match before · suppression count unchanged
  a draft still shows its claim trace · worker heartbeat fresh · mode still
  ${MODE:-demo} and external sending still ${EXT:-false}
Keep $SNAP for a week. Rollback: bash scripts/update.sh --rollback
EOF
