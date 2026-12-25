# MailNex — the owner's private system (single owner, not SaaS).
# One image, three commands (api / worker / web). Simpler than three images
# for one operator, and the layers are shared so it costs no extra disk.
#
# Wave 8 changes, and why:
#  - Next is built at IMAGE build time, not on every web-container start.
#    Before, a restart on a small VPS meant minutes of `next build` (the
#    single biggest memory spike in this system) while the site was down.
#    The build needs no API: private pages are client components and the
#    token pages are force-dynamic. --build-arg BUILD_WEB=0 skips it
#    (api/worker-only image; the web service then will not start).
#  - Runs as the unprivileged `node` user. Compose adds a read-only rootfs.
#  - Node 24, matching the runtime this was actually developed/tested on
#    (engines says >=20; the old image said 22, which nothing had tested).
#  - No mysqldump in this image ON PURPOSE: backups run mysqldump inside
#    the mysql container (scripts/backup-scheduled.sh) or fall back to the
#    logical JSON backup. The app itself is MySQL (Drizzle mysql2).
FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    npm_config_update_notifier=false
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY packages/ai/package.json packages/ai/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/email/package.json packages/email/
COPY packages/shared/package.json packages/shared/
# devDependencies are kept deliberately: tsx IS the production runtime here
# (the API and worker run TypeScript directly) and drizzle-kit runs
# migrations. Pruning them saves disk and breaks the app.
RUN npm ci --no-audit --no-fund && npm cache clean --force
COPY --chown=node:node . .
ARG BUILD_WEB=1
# Next rewrites() are baked into .next/routes-manifest.json at BUILD time,
# so a runtime API_URL alone cannot repoint /api/*. Default matches compose
# (service `api`); override with --build-arg API_URL=... for other layouts.
ARG API_URL=http://api:54000
ENV API_URL=$API_URL
# Build-time heap cap: on a 2 GB box an uncapped Next build is what invites
# the OOM killer. 1024 MB plus swap is the small-box setting; raise it if
# you have the RAM (docker compose build --build-arg WEB_BUILD_HEAP_MB=2048).
ARG WEB_BUILD_HEAP_MB=1024
RUN if [ "$BUILD_WEB" = "1" ]; then \
      NODE_OPTIONS="--max-old-space-size=$WEB_BUILD_HEAP_MB" npm --workspace @ces/web run build; \
    fi \
 && mkdir -p /app/.local/backups /app/apps/web/.next/cache \
 && chown -R node:node /app/.local /app/apps/web/.next
# Demo by default, always. Real sending needs SENDING_MODE=pilot|live AND
# EXTERNAL_SENDING_ENABLED=true AND green DNS — three switches, in code.
# No image, compose file or installer in this repo flips them for you.
ENV SENDING_MODE=demo EXTERNAL_SENDING_ENABLED=false AUTH_REQUIRED=true \
    HOME=/tmp TMPDIR=/tmp TZ=Asia/Dhaka
USER node
# Direct node, not `npx tsx`: measured 12 Dec 2026, the npm+tsx wrapper
# chain costs ~77 MB of PSS per service before a line of MailNex runs.
CMD ["node", "--import", "tsx", "apps/api/src/index.ts"]
