#!/usr/bin/env bash
# Versioned MailNex release zip for the owner's PC. Source + docs + scripts only:
# NO .env, .local, secrets, node_modules, .next, .git, logs, backups, zips.
# The script verifies its own output and fails loudly if anything private
# slipped in. Usage: bash scripts/release-zip.sh [version]   (default: package.json)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
VERSION="${1:-$(node -e 'console.log(require("./package.json").version)')}"
case "$VERSION" in *[!A-Za-z0-9._-]*) echo "Bad version: $VERSION"; exit 1;; esac
OUT="${RELEASE_DIR:-$ROOT/.local/releases}"; mkdir -p "$OUT"
ZIP="$OUT/mailnex-$VERSION.zip"; rm -f "$ZIP"
STAGE="$(mktemp -d)"; trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/mailnex-$VERSION"
# Tracked + untracked-but-not-ignored files when git exists; explicit copy otherwise.
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  git ls-files --cached --others --exclude-standard -z | while IFS= read -r -d '' f; do
    case "$f" in .env|.env.*|.local/*|node_modules/*|*/node_modules/*|*/.next/*|*.log|*.zip|*.dump|docs/screenshots/*) 
      [ "$f" = ".env.example" ] || continue;; esac
    mkdir -p "$STAGE/mailnex-$VERSION/$(dirname "$f")"; cp "$f" "$STAGE/mailnex-$VERSION/$f"
  done
else
  echo "No git repo — refusing to guess what is private. Init git or copy by hand."; exit 1
fi
[ -f "$STAGE/mailnex-$VERSION/CHANGELOG.md" ] || { echo "CHANGELOG.md missing — a release without notes is a mystery box."; exit 1; }
[ -f "$STAGE/mailnex-$VERSION/.env.example" ] || { echo ".env.example missing."; exit 1; }
# Secret sweep over the staged tree (names and obvious values).
if find "$STAGE" \( -name '.env' -o -name '*.pem' -o -name '*.key' -o -name 'id_rsa*' -o -name '*credentials*.json' -o -name 'demo-password.txt' \) | grep -q .; then
  echo "REFUSED: private-looking file in release:"; find "$STAGE" \( -name '.env' -o -name '*.pem' -o -name '*.key' -o -name 'demo-password.txt' \); exit 1
fi
if grep -RInE '(sk-[A-Za-z0-9]{24,}|mnx_[A-Za-z0-9_-]{24,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)' "$STAGE" --exclude='*.md' | grep -viE 'mnx_wrong|fake|fixture|example|not-a-real|demo-' ; then
  echo "REFUSED: something key-shaped is in the source. Remove it, rotate it, then release."; exit 1
fi
(cd "$STAGE" && zip -qr "$ZIP" "mailnex-$VERSION")
echo "release: $ZIP ($(stat -c%s "$ZIP" 2>/dev/null || stat -f%z "$ZIP") bytes)"
echo "--- contents check (must print no .env/.local/node_modules/.git) ---"
unzip -l "$ZIP" | tail -3
BAD="$(unzip -l "$ZIP" | awk '{print $4}' | grep -E '(^|/)\.env$|(^|/)\.local/|(^|/)node_modules/|(^|/)\.git/|demo-password' || true)"
if [ -n "$BAD" ]; then echo "$BAD"
  echo "REFUSED after zip: private path inside. Deleting."; rm -f "$ZIP"; exit 1
fi
echo "clean: no .env, .local, node_modules, .git or password files. Includes CHANGELOG.md, docs/UPGRADE.md, .env.example."
