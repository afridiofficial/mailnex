#!/usr/bin/env bash
# Public DEMO tunnel: web origin only (53000). API/Postgres/Redis/Mailpit stay loopback.
# Requires auth: refuses to start unless AUTH_REQUIRED=true, the unauthenticated
# API returns 401, and a private page redirects to login.
#
# Wave 8 review — what a quick tunnel is and is not:
#  - It IS a public HTTPS URL to your login page. "Nobody knows the URL" is
#    not security; scanners find trycloudflare hostnames. Password + lockout
#    + 2FA are the security. Turn 2FA on first, stop the tunnel when done.
#  - Tracking CANNOT work through it: /t/* is served by the API (54000) and
#    Next only rewrites /api/*. Pixels and clicks would 404. That is fine
#    for looking at the demo on your phone and fatal for a pilot — a pilot
#    needs a real domain and deploy/Caddyfile. Never put a trycloudflare URL
#    in TRACKING_BASE_URL or WEB_BASE_URL: it changes on every restart, so
#    every link already sitting in an inbox dies with it.
#  - The API trusts X-Forwarded-* (Fastify trustProxy). Through this tunnel
#    the only path to it is Next's server-side proxy, so that stays sane.
#    Tunnelling 54000 directly would let anyone forge their IP past the
#    rate limits and lockout. Do not.
#  - A NAMED Cloudflare tunnel (your domain, Cloudflare Access in front) is
#    a legitimate way to run MailNex on a PC without opening router ports —
#    see docs/DEPLOYMENT.md §6. It still does not fix a sleeping PC.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"; L="$ROOT/.local"; mkdir -p "$L/logs" "$L/pids" "$L/bin"
case "${1:-status}" in
 start)
   grep -q '^AUTH_REQUIRED=true' .env || { echo "REFUSING: AUTH_REQUIRED is not true in .env"; exit 1; }
   CODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 http://127.0.0.1:54000/api/stats)
   [ "$CODE" = "401" ] || { echo "REFUSING: unauthenticated API returned $CODE, expected 401"; exit 1; }
   WEB=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 http://127.0.0.1:53000/today)
   case "$WEB" in 307|302|401) ;; *) echo "REFUSING: private page /today returned $WEB unauthenticated, expected a redirect to login"; exit 1;; esac
   grep -q '^EXTERNAL_SENDING_ENABLED=true' .env && echo "WARNING: external sending is ON and you are about to publish the login page. 2FA had better be on."
   echo "This publishes your login page to the internet until you run: bash scripts/tunnel.sh stop"
   echo "Tracking (/t/*) will NOT work through it, and the URL changes on restart."
   [ -x "$L/bin/cloudflared" ] || { echo "cloudflared missing in .local/bin"; exit 1; }
   if [ -f "$L/pids/tunnel.pid" ] && kill -0 "$(cat $L/pids/tunnel.pid)" 2>/dev/null; then echo "already running: $(cat $L/tunnel-url.txt 2>/dev/null)"; exit 0; fi
   : > "$L/logs/tunnel.log"
   nohup "$L/bin/cloudflared" tunnel --no-autoupdate --url http://127.0.0.1:53000 >"$L/logs/tunnel.log" 2>&1 &
   echo $! > "$L/pids/tunnel.pid"
   for i in $(seq 1 30); do URL=$(grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' "$L/logs/tunnel.log" | grep -v 'api.trycloudflare' | head -1); [ -n "$URL" ] && break; sleep 2; done
   [ -n "${URL:-}" ] || { echo "tunnel did not produce a URL; see .local/logs/tunnel.log"; tail -n 20 "$L/logs/tunnel.log"; exit 1; }
   echo "$URL" > "$L/tunnel-url.txt"; echo "$URL" ;;
 stop)
   [ -f "$L/pids/tunnel.pid" ] && kill "$(cat $L/pids/tunnel.pid)" 2>/dev/null; rm -f "$L/pids/tunnel.pid" "$L/tunnel-url.txt"; echo "tunnel stopped" ;;
 status)
   if [ -f "$L/pids/tunnel.pid" ] && kill -0 "$(cat $L/pids/tunnel.pid)" 2>/dev/null; then echo "running: $(cat $L/tunnel-url.txt 2>/dev/null)"; else echo "stopped"; fi ;;
 url) cat "$L/tunnel-url.txt" 2>/dev/null || echo "no tunnel" ;;
 *) echo "usage: tunnel.sh start|stop|status|url"; exit 1 ;;
esac
