#!/usr/bin/env bash
# Record the exact container images you actually pulled.
#   bash scripts/pin-images.sh
# Compose uses readable tags (pg17, 7.4-alpine, 2-alpine). Tags move.
# Digests do not — but a digest written by someone who never pulled the
# image is a guess, which is why this script exists instead of hard-coded
# hashes. Run it after a successful install, keep the output with your
# backups, and paste digests into compose if you want frozen images.
set -uo pipefail
command -v docker >/dev/null || { echo "No Docker on this machine — run this on the PC/VPS after the first pull."; exit 0; }
for img in pgvector/pgvector:pg17 redis:7.4-alpine caddy:2-alpine axllent/mailpit:latest node:24-bookworm-slim; do
  d="$(docker image inspect --format '{{index .RepoDigests 0}}' "$img" 2>/dev/null)"
  [ -n "$d" ] && echo "$d" || echo "$img   (not pulled here yet)"
done
echo
echo "MailNex itself: $(docker image inspect --format '{{.Id}} created {{.Created}}' mailnex:local 2>/dev/null || echo 'not built here')"
echo "Update images deliberately (docker compose pull, then up -d, then watch"
echo "health), never automatically at 3am. Postgres major upgrades are a"
echo "migration project with a backup and a rehearsal, not a tag change."
