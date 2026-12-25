#!/usr/bin/env bash
# Idempotent bootstrap: user-space Postgres + Redis + Mailpit under .local/
# No Docker/apt needed (Muse VM has no Docker and the Ubuntu mirror is blocked).
# Safe to re-run after a VM replacement: code+data live in ~, binaries re-download.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; L="$ROOT/.local"
mkdir -p "$L"/{dl,bin,logs,redis,mailpit,run,pids}
PG_VER="17.5.0-beta.15"; REDIS_VER="7.4.1"
if [ ! -x "$L/postgres/bin/postgres" ]; then
  echo "== PostgreSQL 17 (npm @embedded-postgres/linux-x64@$PG_VER)"
  cd "$L/dl"; [ -f pg.tgz ] || { npm pack "@embedded-postgres/linux-x64@$PG_VER" --silent >/dev/null; mv embedded-postgres-linux-x64-*.tgz pg.tgz; }
  mkdir -p "$L/postgres"; tar xzf pg.tgz -C "$L/postgres" --strip-components=2 package/native
fi
# embedded-postgres ships libs without symlinks (pg-symlinks.json)
node -e 'const fs=require("fs"),path=require("path");const root=process.argv[1];try{for(const l of JSON.parse(fs.readFileSync(path.join(root,"pg-symlinks.json"),"utf8"))){const src=path.join(root,l.source.replace(/^native\//,"")),dst=path.join(root,l.target.replace(/^native\//,""));try{fs.unlinkSync(dst)}catch{} fs.symlinkSync(path.basename(src),dst)}}catch(e){console.error("symlinks",e.message)}' "$L/postgres"
if [ ! -x "$L/bin/redis-server" ]; then
  echo "== Redis $REDIS_VER (compile from download.redis.io, libc malloc)"
  cd "$L/dl"; [ -f "redis-$REDIS_VER.tar.gz" ] || curl -fsSL -O "https://download.redis.io/releases/redis-$REDIS_VER.tar.gz"
  [ -d "redis-$REDIS_VER" ] || tar xzf "redis-$REDIS_VER.tar.gz"
  make -C "redis-$REDIS_VER" -j2 MALLOC=libc BUILD_TLS=no >/dev/null
  cp "redis-$REDIS_VER/src/redis-server" "redis-$REDIS_VER/src/redis-cli" "$L/bin/"
fi
if [ ! -x "$L/bin/mailpit" ]; then
  echo "== Mailpit (GitHub release, local mail catcher)"
  cd "$L/dl"; curl -fsSL -o mailpit.tar.gz "https://github.com/axllent/mailpit/releases/latest/download/mailpit-linux-amd64.tar.gz"
  tar xzf mailpit.tar.gz; mv mailpit "$L/bin/mailpit"; chmod +x "$L/bin/mailpit"
fi
# Postgres runs via user namespace in services.sh (no system user needed)
[ -f "$ROOT/.env" ] || cp "$ROOT/.env.example" "$ROOT/.env"
if [ ! -d "$ROOT/node_modules" ]; then echo "== npm install"; cd "$ROOT" && npm install --no-audit --no-fund; fi
echo "bootstrap ok:"; "$L/postgres/bin/postgres" --version; "$L/bin/redis-server" --version; "$L/bin/mailpit" version
