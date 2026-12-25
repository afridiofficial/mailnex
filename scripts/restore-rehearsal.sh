#!/usr/bin/env bash
# Prove a MailNex backup restores — into a SCRATCH database, always.
#
#   bash scripts/restore-rehearsal.sh --newest
#   bash scripts/restore-rehearsal.sh .local/backups/daily/mailnex-....dump.age
#   bash scripts/restore-rehearsal.sh --newest --identity ~/.config/age/key.txt
#
# This script has no --live flag on purpose. Rehearsing and restoring are
# different acts with different blast radii, and the one you run from cron
# should be incapable of the other. Real restore: scripts/restore.sh
# --live --confirm, by hand, after reading docs/DISASTER-RECOVERY.md.
#
# Encrypted backups need the private key, which should NOT live on the VPS.
# So the honest weekly rhythm is: cron proves the local dump restores (or
# you keep a rehearsal key), and once a month you pull an off-box encrypted
# copy onto your PC and rehearse it there. Said plainly rather than faked.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
. scripts/lib-ops.sh

FILE=""; NEWEST=0; IDENTITY="${BACKUP_AGE_IDENTITY:-}"; DRY=0
while [ $# -gt 0 ]; do case "$1" in
  --newest) NEWEST=1;; --identity) IDENTITY="${2:-}"; shift;; --dry-run) DRY=1;;
  -h|--help) sed -n '2,18p' "$0"; exit 0;; --*) die "unknown option: $1 (there is no --live here, deliberately)";;
  *) FILE="$1";;
esac; shift; done
DIR="${BACKUP_DIR:-$(env_get BACKUP_DIR .env)}"; DIR="${DIR:-$ROOT/.local/backups}"
if [ "$NEWEST" = 1 ]; then
  FILE="$(ls -1t "$DIR"/daily/mailnex-* "$DIR"/mailnex-* 2>/dev/null | grep -v '\.sha256$' | head -1 || true)"
  [ -n "$FILE" ] || die "no backup found under $DIR — run scripts/backup-scheduled.sh first"
fi
[ -f "${FILE:-}" ] || die "usage: restore-rehearsal.sh --newest | <backup file>"
SCRATCH="${SCRATCH_DB:-mailnex_restore_test}"
case "$SCRATCH" in mailnex|postgres|template*) die "scratch database name '$SCRATCH' is a real one. No.";; esac
say "Rehearsal: $(basename "$FILE") -> scratch database '$SCRATCH' (live data untouched)"
[ "$DRY" = 1 ] && { say "  DRY RUN: would decrypt to a mode-600 temp file if needed, restore with scripts/restore.sh --scratch, print counts, and log the result."; exit 0; }

TMP=""; cleanup() { [ -n "$TMP" ] && rm -rf "$TMP"; }; trap cleanup EXIT
PLAIN="$FILE"
case "$FILE" in
  *.age)
    have age || die "age is not installed"
    [ -n "$IDENTITY" ] || die "encrypted backup: pass --identity <age private key>. It should not be stored on the VPS — rehearse this one on your PC."
    TMP="$(mktemp -d)"; chmod 700 "$TMP"; PLAIN="$TMP/$(basename "${FILE%.age}")"
    age --decrypt --identity "$IDENTITY" --output "$PLAIN" "$FILE"; chmod 600 "$PLAIN"; ok "decrypted to a private temp file";;
  *.gpg|*.asc)
    have gpg || die "gpg is not installed"
    TMP="$(mktemp -d)"; chmod 700 "$TMP"; PLAIN="$TMP/$(basename "${FILE%.*}")"
    if [ -n "${BACKUP_PASSPHRASE_FILE:-}" ]; then
      gpg --batch --yes --pinentry-mode loopback --passphrase-file "$BACKUP_PASSPHRASE_FILE" --output "$PLAIN" --decrypt "$FILE"
    else gpg --batch --yes --output "$PLAIN" --decrypt "$FILE"; fi
    chmod 600 "$PLAIN"; ok "decrypted to a private temp file";;
esac
[ -f "$FILE.sha256" ] && have sha256sum && \
  (cd "$(dirname "$FILE")" && sha256sum -c "$(basename "$FILE").sha256" >/dev/null) && ok "checksum matches"

START="$(date +%s)"
SCRATCH_DB="$SCRATCH" bash scripts/restore.sh "$PLAIN" --scratch
TOOK=$(( $(date +%s) - START ))
mkdir -p .local/logs
printf '%s  OK  %s  scratch=%s  %ss\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$(basename "$FILE")" "$SCRATCH" "$TOOK" \
  >> .local/logs/restore-rehearsals.log
say ""
say "Rehearsal passed in ${TOOK}s. That number is most of your real recovery time;"
say "the rest is DNS and you noticing. Logged to .local/logs/restore-rehearsals.log"
say "Scratch database '$SCRATCH' is left in place so you can look at it. Drop it when bored."
