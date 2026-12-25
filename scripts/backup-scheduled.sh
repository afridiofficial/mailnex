#!/usr/bin/env bash
# MailNex scheduled backup: dump -> encrypt -> retain -> copy off the box.
#
#   bash scripts/backup-scheduled.sh --dry-run
#   bash scripts/backup-scheduled.sh                 # what cron runs
#   bash scripts/backup-scheduled.sh --label before-pilot --keep-local
#
# Cron (05:00 Dhaka, after the US day, before you wake up) — `crontab -e`:
#   CRON_TZ=Asia/Dhaka
#   0 5 * * * cd /home/you/mailnex && bash scripts/backup-scheduled.sh >> .local/logs/backup.log 2>&1
# Weekly proof that the newest backup actually restores:
#   30 5 * * 5 cd /home/you/mailnex && bash scripts/restore-rehearsal.sh --newest >> .local/logs/backup.log 2>&1
#
# Config lives in .env (all optional; no keys in this file, ever):
#   BACKUP_DIR=.local/backups
#   BACKUP_AGE_RECIPIENT=age1...        preferred: public key, no passphrase
#   BACKUP_GPG_RECIPIENT=you@example.com
#   BACKUP_PASSPHRASE_FILE=/path/outside/the/repo  (mode 600, last resort)
#   BACKUP_RCLONE_REMOTE=r2:mailnex-backups        R2 / B2 / S3 / Drive...
#   BACKUP_S3_URI=s3://bucket/mailnex              aws cli, its own config
#   BACKUP_KEEP_DAILY=14  BACKUP_KEEP_WEEKLY=8  BACKUP_KEEP_MONTHLY=6
#
# A backup that has never been restored is a hope. A backup that only exists
# on the VPS it protects is a smaller hope. Both are said out loud below.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
. scripts/lib-ops.sh

DRY=0; LABEL=scheduled; KEEP_LOCAL=0
while [ $# -gt 0 ]; do case "$1" in
  --dry-run) DRY=1;; --label) LABEL="${2:-manual}"; shift;;
  --keep-local) KEEP_LOCAL=1;; -h|--help) sed -n '2,28p' "$0"; exit 0;;
  *) die "unknown option: $1";;
esac; shift; done
LABEL="$(echo "$LABEL" | tr -cd 'a-zA-Z0-9-_')"; [ -n "$LABEL" ] || LABEL=manual
cfg() { local v="${!1:-}"; [ -n "$v" ] || v="$(env_get "$1" .env)"; echo "$v"; }
DIR="$(cfg BACKUP_DIR)"; DIR="${DIR:-$ROOT/.local/backups}"
AGE_R="$(cfg BACKUP_AGE_RECIPIENT)"; GPG_R="$(cfg BACKUP_GPG_RECIPIENT)"
PASS_F="$(cfg BACKUP_PASSPHRASE_FILE)"; RCLONE_R="$(cfg BACKUP_RCLONE_REMOTE)"
S3="$(cfg BACKUP_S3_URI)"
KD="$(cfg BACKUP_KEEP_DAILY)"; KW="$(cfg BACKUP_KEEP_WEEKLY)"; KM="$(cfg BACKUP_KEEP_MONTHLY)"
KD="${KD:-14}"; KW="${KW:-8}"; KM="${KM:-6}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BASE="mailnex-${STAMP}-${LABEL}"

say "MailNex backup $BASE$([ "$DRY" = 1 ] && echo ' (DRY RUN)')"
say "  dir $DIR · retention ${KD} daily / ${KW} weekly / ${KM} monthly"
say "  encryption: $([ -n "$AGE_R" ] && echo 'age (recipient)' || ([ -n "$GPG_R" ] && echo 'gpg (recipient)' || ([ -n "$PASS_F" ] && echo 'gpg passphrase file' || echo 'NONE CONFIGURED')))"
say "  off-box:    ${RCLONE_R:+rclone $RCLONE_R}${S3:+aws $S3}$([ -z "$RCLONE_R$S3" ] && echo 'NONE — this backup dies with this machine')"
if [ "$DRY" = 1 ]; then
  say "  would: dump the database (MySQL: mysqldump via scripts/backup.sh;"
  say "         old Docker/PostgreSQL path only for a postgres:// DATABASE_URL),"
  say "         file it under daily/ (+weekly/ on Friday, monthly/ on the 1st),"
  say "         prune to retention, then copy off-box. Nothing changed."
  exit 0
fi
mkdir -p "$DIR/daily" "$DIR/weekly" "$DIR/monthly"; chmod 700 "$DIR" 2>/dev/null || true
umask 077
RAW=""

# 1. Dump. MySQL (0.9.3-mysql, aaPanel): scripts/backup.sh runs mysqldump
#    with the password in MYSQL_PWD, never argv. The Docker/PostgreSQL
#    branch below is only for an old postgres:// DATABASE_URL (0.9.2).
DB_URL="$(cfg DATABASE_URL)"
CF="$(compose_file)"
if case "$DB_URL" in mysql://*|mysql2://*) true;; *) false;; esac; then
  say "  MySQL database — using scripts/backup.sh (mysqldump)"
  OUT="$(BACKUP_DIR="$DIR/daily" bash scripts/backup.sh "$LABEL")"; say "  $OUT"
  RAW="$(echo "$OUT" | sed -n 's/.*backup written: \([^ ]*\).*/\1/p' | head -1)"
  [ -f "${RAW:-}" ] || die "backup.sh did not report a file"
elif have docker && docker compose -f "$CF" ps --status running --services 2>/dev/null | grep -qx postgres; then
  RAW="$DIR/daily/$BASE.dump"
  # Password never on a command line: the container already has it in env,
  # and local socket auth inside the official image needs none.
  docker compose -f "$CF" exec -T postgres \
    pg_dump --format=custom --no-owner -U mailnex mailnex > "$RAW"
  ok "pg_dump (postgres container) -> $(basename "$RAW")"
else
  say "  Docker/postgres container not running — using scripts/backup.sh"
  OUT="$(BACKUP_DIR="$DIR/daily" bash scripts/backup.sh "$LABEL")"; say "  $OUT"
  RAW="$(echo "$OUT" | sed -n 's/.*backup written: \([^ ]*\).*/\1/p' | head -1)"
  [ -f "${RAW:-}" ] || die "backup.sh did not report a file"
fi
SIZE="$(stat -c%s "$RAW" 2>/dev/null || stat -f%z "$RAW")"
[ "$SIZE" -gt 1024 ] || die "backup is $SIZE bytes — that is an error message, not a database. Kept at $RAW for inspection."
chmod 600 "$RAW"
# Integrity before encryption: a corrupt encrypted backup is discovered late.
if have sha256sum; then (cd "$(dirname "$RAW")" && sha256sum "$(basename "$RAW")") > "$RAW.sha256"; fi

# 2. Encrypt. age with a recipient is the recommendation: the VPS can create
#    backups it cannot read, so a compromised VPS does not hand over history.
FINAL="$RAW"
if [ -n "$AGE_R" ] && have age; then
  age --recipient "$AGE_R" --output "$RAW.age" "$RAW"; FINAL="$RAW.age"
elif [ -n "$GPG_R" ] && have gpg; then
  gpg --batch --yes --trust-model always --encrypt --recipient "$GPG_R" --output "$RAW.gpg" "$RAW"; FINAL="$RAW.gpg"
elif [ -n "$PASS_F" ] && have gpg; then
  [ -f "$PASS_F" ] || die "BACKUP_PASSPHRASE_FILE does not exist"
  [ "$(stat -c %a "$PASS_F" 2>/dev/null || echo 600)" = 600 ] || warn "passphrase file is not mode 600"
  gpg --batch --yes --pinentry-mode loopback --passphrase-file "$PASS_F" \
      --symmetric --cipher-algo AES256 --output "$RAW.gpg" "$RAW"; FINAL="$RAW.gpg"
else
  [ -n "$AGE_R$GPG_R$PASS_F" ] && die "encryption configured but age/gpg is not installed — refusing to quietly write plaintext"
  warn "UNENCRYPTED backup. It contains prospect data and encrypted mailbox credentials."
  warn "  age-keygen -o key.txt   (keep key.txt OFF this machine)  then put the"
  warn "  public key in .env as BACKUP_AGE_RECIPIENT=age1..."
fi
if [ "$FINAL" != "$RAW" ]; then
  chmod 600 "$FINAL"
  [ "$KEEP_LOCAL" = 1 ] || rm -f "$RAW"
  ok "encrypted -> $(basename "$FINAL")$([ "$KEEP_LOCAL" = 1 ] && echo ' (plaintext kept, you asked)')"
fi

# Checksum the file that actually travels, too.
[ "$FINAL" != "$RAW" ] && have sha256sum && (cd "$(dirname "$FINAL")" && sha256sum "$(basename "$FINAL")") > "$FINAL.sha256"

# 3. Retention. Friday weekly (Dhaka weekend), 1st monthly. Pruning only ever
#    touches files this script's naming pattern owns.
[ "$(TZ=Asia/Dhaka date +%u)" = 5 ] && cp -p "$FINAL" "$DIR/weekly/"
[ "$(TZ=Asia/Dhaka date +%d)" = 01 ] && cp -p "$FINAL" "$DIR/monthly/"
prune() { # prune DIR KEEP
  ls -1t "$1"/mailnex-*.sql* "$1"/mailnex-*.dump* "$1"/mailnex-*.json* 2>/dev/null | grep -v '\.sha256$' \
    | tail -n +$(( $2 + 1 )) | while read -r f; do rm -f "$f" "$f.sha256"; say "  pruned $(basename "$f")"; done || true
}
prune "$DIR/daily" "$KD"; prune "$DIR/weekly" "$KW"; prune "$DIR/monthly" "$KM"
# The in-app Ops screen scans BACKUP_DIR itself, not subfolders. Hardlink the
# newest into the root (same inode, no extra disk) so the app and the disk
# agree, and keep only the newest few there.
ln -f "$FINAL" "$DIR/$(basename "$FINAL")" 2>/dev/null || cp -p "$FINAL" "$DIR/"
ls -1t "$DIR"/mailnex-* 2>/dev/null | grep -v '\.sha256$' | tail -n +4 | xargs -r rm -f || true

# 4. Off the box. Credentials belong to rclone/aws config, never to .env here.
if [ -n "$RCLONE_R" ]; then
  have rclone || die "BACKUP_RCLONE_REMOTE set but rclone is not installed"
  rclone copy "$FINAL" "$RCLONE_R/daily/" --checksum && ok "copied to $RCLONE_R/daily/"
fi
if [ -n "$S3" ]; then
  have aws || die "BACKUP_S3_URI set but the aws cli is not installed"
  aws s3 cp "$FINAL" "$S3/daily/$(basename "$FINAL")" --only-show-errors && ok "copied to $S3/daily/"
fi
[ -z "$RCLONE_R$S3" ] && warn "local only. Cloudflare R2 / Backblaze B2 free tiers are bigger than this database will be for years — docs/DISASTER-RECOVERY.md §3"

say ""
say "backup: $FINAL ($SIZE bytes before encryption)"
say "Prove it: import the newest .sql into a scratch MySQL database (aaPanel -> Database -> Add database mailnex_scratch -> Import). Never test over live data."
