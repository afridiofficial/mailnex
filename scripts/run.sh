#!/usr/bin/env bash
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
_DB="${DATABASE_URL:-}"; set -a; [ -f .env ] && . ./.env; set +a; [ -n "$_DB" ] && export DATABASE_URL="$_DB"; exec "$@"
