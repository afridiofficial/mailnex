#!/usr/bin/env bash
# What MailNex actually costs in memory, measured — not estimated.
#   bash scripts/measure-ram.sh [--warm]
# PSS (proportional set size) is the honest number: shared pages split
# between the processes sharing them. RSS sums double-count and scare you.
# --warm hits /login, /book and /health first, because a cold Next.js
# process that has served nothing is not the process you will live with.
set -uo pipefail
[ "${1:-}" = "--warm" ] && for _ in 1 2 3 4 5; do
  curl -s -o /dev/null --max-time 5 http://127.0.0.1:53000/login
  curl -s -o /dev/null --max-time 5 http://127.0.0.1:53000/book
  curl -s -o /dev/null --max-time 5 http://127.0.0.1:54000/health
done && sleep 2

if command -v docker >/dev/null && docker ps --format '{{.Names}}' 2>/dev/null | grep -q mailnex; then
  echo "Docker containers (this is the number that matters on a VPS):"
  docker stats --no-stream --format '  {{.Name}}\t{{.MemUsage}}\t{{.MemPerc}}\tCPU {{.CPUPerc}}' \
    $(docker ps --format '{{.Names}}' | grep mailnex)
  echo
fi
echo "Processes on this machine (PSS / RSS):"
python3 - <<'PY'
import os, re, collections
groups = collections.defaultdict(lambda: [0, 0, 0])
def label(cmd):
    if 'apps/api' in cmd and '--import' in cmd: return 'api (node)'
    if 'apps/worker' in cmd and '--import' in cmd: return 'worker (node)'
    if 'next-server' in cmd: return 'web (next-server)'
    if 'esbuild' in cmd: return 'esbuild services (tsx)'
    if 'npm exec' in cmd or 'npm run' in cmd: return 'npm wrappers (avoidable)'
    if '/.bin/tsx' in cmd or 'tsx/dist' in cmd: return 'tsx CLI wrappers (avoidable)'
    if 'postgres' in cmd: return 'postgres (all backends)'
    if 'redis-server' in cmd: return 'redis'
    if 'mailpit' in cmd: return 'mailpit (demo only)'
    if 'caddy' in cmd: return 'caddy'
    return None
for pid in filter(str.isdigit, os.listdir('/proc')):
    try:
        cmd = open(f'/proc/{pid}/cmdline', 'rb').read().replace(b'\0', b' ').decode(errors='ignore').strip()
        if not cmd or 'measure-ram' in cmd: continue
        g = label(cmd)
        if not g: continue
        roll = open(f'/proc/{pid}/smaps_rollup').read()
        pss = int(re.search(r'^Pss:\s+(\d+)', roll, re.M).group(1))
        rss = int(re.search(r'^Rss:\s+(\d+)', roll, re.M).group(1))
    except Exception:
        continue
    groups[g][0] += pss; groups[g][1] += rss; groups[g][2] += 1
total = lean = 0
for g, (pss, rss, n) in sorted(groups.items(), key=lambda x: -x[1][0]):
    print(f"  {g:<34} {pss/1024:7.0f} MB PSS  {rss/1024:7.0f} MB RSS  ({n} proc)")
    total += pss
    if 'avoidable' not in g: lean += pss
print(f"  {'TOTAL as running here':<34} {total/1024:7.0f} MB PSS")
print(f"  {'TOTAL without npm/tsx wrappers':<34} {lean/1024:7.0f} MB PSS   <- what the Docker image runs")
if not groups: print("  nothing of MailNex is running on this machine")
PY
echo
free -m 2>/dev/null | head -3
echo "Idle is not peak: a 1,000-row import, an audit sweep and the Next.js"
echo "BUILD all spike well above this. Sizing advice: docs/DEPLOYMENT.md §2."
