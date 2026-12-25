#!/usr/bin/env bash
# Everything that is yours, in one folder you can walk away with.
#
#   bash scripts/export-everything.sh [--dry-run] [--out DIR]
#
# MailNex is your system, so leaving it — or moving it, or handing it to a
# future you — should not need anyone's permission or an API. This collects
# a fresh database backup, the exact source version, your help/copy/docs
# edits, a dependency list and a manifest with checksums.
#
# It does NOT include .env. Secrets in an export folder are secrets in a
# zip in your Downloads six months later. --include-env exists for a real
# migration and refuses unless the export is encrypted with age/gpg.
# Prospect CSVs: use Reports -> exports in the app (they are permissioned
# and labelled); the database backup here already contains everything raw.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
. scripts/lib-ops.sh

DRY=0; OUT=""; INCLUDE_ENV=0
while [ $# -gt 0 ]; do case "$1" in
  --dry-run) DRY=1;; --out) OUT="${2:-}"; shift;; --include-env) INCLUDE_ENV=1;;
  -h|--help) sed -n '2,16p' "$0"; exit 0;; *) die "unknown option: $1";;
esac; shift; done
OUT="${OUT:-$ROOT/.local/exports/mailnex-export-$(date -u +%Y%m%dT%H%M%SZ)}"
AGE_R="${BACKUP_AGE_RECIPIENT:-$(env_get BACKUP_AGE_RECIPIENT .env)}"
[ "$INCLUDE_ENV" = 1 ] && [ -z "$AGE_R" ] && \
  die "--include-env needs BACKUP_AGE_RECIPIENT: secrets only travel encrypted"
say "Export -> $OUT$([ "$DRY" = 1 ] && echo ' (DRY RUN)')"
if [ "$DRY" = 1 ]; then
  say "  would collect: fresh DB backup · source zip (scripts/release-zip.sh, self-verified"
  say "  clean) · docs/help + docs/copy-library as edited · SBOM + licences · version,"
  say "  git commit, table counts and sha256 manifest. .env: $([ "$INCLUDE_ENV" = 1 ] && echo 'encrypted only' || echo 'NOT included')."
  exit 0
fi
mkdir -p "$OUT"; chmod 700 "$OUT"; umask 077
BACKUP_DIR="$OUT" bash scripts/backup.sh export
RELEASE_DIR="$OUT" bash scripts/release-zip.sh >/dev/null && ok "source zip (verified: no .env, no .local, no keys)"
for d in docs/help docs/copy-library; do [ -d "$d" ] && cp -R "$d" "$OUT/$(basename "$d")"; done
node scripts/sbom.mjs --out "$OUT" >/dev/null && ok "SBOM + licence list"
[ -f .local/logs/restore-rehearsals.log ] && cp .local/logs/restore-rehearsals.log "$OUT/"
{
  echo "MailNex export"; echo "created:  $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "version:  $(app_version)"
  echo "git:      $(git rev-parse HEAD 2>/dev/null || echo 'not a git checkout')"
  echo "mode:     $(env_get SENDING_MODE .env || echo demo) (external sending state is in .env, which is not here)"
  echo "restore:  docs/DISASTER-RECOVERY.md — install, restore the backup into scratch"
  echo "          first, compare counts, only then go live. You also need APP_SECRET"
  echo "          and MAILBOX_ENCRYPTION_KEY from your own password manager, or saved"
  echo "          mailbox/AI credentials in this backup cannot be decrypted."
  echo; echo "files:"
  (cd "$OUT" && find . -type f ! -name MANIFEST.txt -print0 | sort -z | xargs -0 sha256sum 2>/dev/null || true)
} > "$OUT/MANIFEST.txt"
if [ "$INCLUDE_ENV" = 1 ]; then
  have age || die "age is not installed"
  age --recipient "$AGE_R" --output "$OUT/env.age" .env; chmod 600 "$OUT/env.age"
  ok ".env included, age-encrypted only"
fi
say ""; say "Export ready: $OUT"
say "It contains prospect data. Treat the folder the way you would treat the database."
