#!/usr/bin/env bash
# Tests for the deployment layer itself. No Docker, no network, no data.
#   bash scripts/ops-test.sh
# These assert PROPERTIES, not formatting: production Postgres has no host
# port, secrets are required rather than defaulted, nothing enables sending,
# tracking routes to the API, dry runs change nothing, and the dangerous
# scripts refuse the dangerous thing. A compose edit that quietly publishes
# Redis should fail here, loudly, before it fails on the internet.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
PASS=0; FAIL=0
t() { if eval "$2" >/dev/null 2>&1; then PASS=$((PASS+1)); echo "  ok   $1";
      else FAIL=$((FAIL+1)); echo "  FAIL $1"; fi; }
has()  { grep -q -- "$2" "$1"; }
hasnt(){ ! grep -q -- "$2" "$1"; }

echo "Shell syntax"
for f in scripts/*.sh; do t "bash -n $f" "bash -n '$f'"; done
for f in scripts/load-test.mjs scripts/sbom.mjs scripts/health-worker.mjs scripts/ops-sql.mjs; do
  t "node --check $f" "node --check '$f'"; done

echo "Compose parses and keeps its promises"
t "both compose files are valid YAML with the expected services" "python3 - <<'PY'
import yaml, sys
d = yaml.safe_load(open('docker-compose.yml')); p = yaml.safe_load(open('docker-compose.prod.yml'))
assert set(d['services']) == {'postgres','redis','mailpit','api','worker','web','backup'}, d['services'].keys()
assert set(p['services']) == {'postgres','redis','mailpit','api','worker','web','caddy','backup'}
# production: the database and Redis are unreachable from the host, full stop
for s in ('postgres','redis','mailpit','worker'):
    assert 'ports' not in p['services'][s], f'prod {s} publishes a port'
# mailpit and caddy are opt-in profiles, never default
assert p['services']['mailpit']['profiles'] == ['demo']
assert p['services']['caddy']['profiles'] == ['https']
# every published app port is loopback, in both files
for name, cfg in (('demo', d), ('prod', p)):
    for s, v in cfg['services'].items():
        for port in v.get('ports', []):
            if s == 'caddy': continue
            assert str(port).startswith('127.0.0.1:'), f'{name} {s} publishes {port}'
# healthchecks, restart, log caps, memory ceilings everywhere they matter
for cfg in (d, p):
    for s in ('postgres','redis','api','worker','web'):
        v = cfg['services'][s]
        assert 'healthcheck' in v and v['restart'] == 'unless-stopped', s
        assert 'mem_limit' in v and 'logging' in v, s
    for s in ('api','worker','web'):
        v = cfg['services'][s]
        assert v['read_only'] is True and v['cap_drop'] == ['ALL'], s
        assert 'no-new-privileges:true' in v['security_opt'], s
# demo by default, sending off by default, auth on, in both files
for cfg in (d, p):
    e = cfg['x-app-env']
    assert 'demo' in e['SENDING_MODE'] and 'false' in e['EXTERNAL_SENDING_ENABLED']
    assert e['AUTH_REQUIRED'] == 'true'
# production secrets are required, not defaulted
e = p['x-app-env']
for k in ('DATABASE_URL','REDIS_URL','APP_SECRET','MAILBOX_ENCRYPTION_KEY'):
    assert ':?' in e[k], f'prod {k} has a fallback secret'
assert 'mailnex_local_only' not in open('docker-compose.prod.yml').read()
# no npm/npx wrappers left holding memory in the runtime commands
for cfg in (d, p):
    for s in ('api','worker','web'):
        c = str(cfg['services'][s]['command'])
        assert 'npx' not in c and 'npm run' not in c, f'{s}: {c}'
# redis never evicts queue jobs to make room
for cfg in (d, p): assert 'noeviction' in str(cfg['services']['redis']['command'])
print('compose properties hold')
PY"

echo "Image"
t "runs as non-root"            "has Dockerfile '^USER node'"
t "demo + sending off in image" "has Dockerfile 'SENDING_MODE=demo EXTERNAL_SENDING_ENABLED=false'"
t "Next built at image time"    "has Dockerfile 'BUILD_WEB'"
t "no secrets baked in"         "hasnt Dockerfile 'APP_SECRET='"
t "dockerignore excludes .env"  "grep -qx '.env' .dockerignore"
t "gitignore excludes backups"  "git check-ignore -q x.dump.age && git check-ignore -q .env && git check-ignore -q .local/x"
t "env.example still tracked"   "! git check-ignore -q .env.example"

echo "Proxy routing (the part that bites)"
t "Caddy sends /t/* to the API"     "grep -A3 '@tracking path /t' deploy/Caddyfile | grep -q 'api:54000'"
t "Caddy sends the rest to web"     "has deploy/Caddyfile 'reverse_proxy web:53000'"
t "Caddy masks tokens in logs"      "has deploy/Caddyfile 'token]'"
t "Caddy sets HSTS, not CSP"        "has deploy/Caddyfile 'Strict-Transport-Security' && hasnt deploy/Caddyfile 'Content-Security-Policy \"'"
t "tracking host 404s the rest"     "has deploy/Caddyfile 'respond \"Not found\" 404'"
t "nginx routes /t/ to the API"     "grep -A3 'location /t/' deploy/nginx.conf.example | grep -q mailnex_api"
t "nginx forwards the scheme"       "has deploy/nginx.conf.example 'X-Forwarded-Proto'"
t "nginx does not buffer SSE"       "has deploy/nginx.conf.example 'proxy_buffering off'"

echo "Scripts refuse the dangerous thing"
t "chaos is demo-only"              "has scripts/chaos.sh 'Chaos drills are demo-only'"
t "chaos backs up first"            "has scripts/chaos.sh 'before-chaos'"
t "rehearsal has no --live"         "has scripts/restore-rehearsal.sh 'there is no --live here'"
t "rehearsal refuses real DB names" "has scripts/restore-rehearsal.sh 'is a real one'"
t "update never auto-restores data" "has scripts/update.sh 'will NOT auto-restore a database'"
t "update refuses a zip with keys"  "has scripts/update.sh 'secret-looking files'"
t "harden needs --apply"            "has scripts/harden-vps.sh 'nothing will change'"
t "harden will not lock you out"    "has scripts/harden-vps.sh 'would lock you out'"
t "installer never overwrites .env" "has scripts/install-vps.sh 'never regenerated under you'"
t "installer asks before Docker"    "has scripts/install-vps.sh 'Install Docker Engine'"
t "load test is loopback-only"      "node scripts/load-test.mjs --web http://example.com --dry-run; [ \$? -ne 0 ]"
t "export keeps .env out by default" "has scripts/export-everything.sh 'secrets only travel encrypted'"
t "tunnel checks a private page"    "has scripts/tunnel.sh '/today'"
t "no script enables sending"       "! grep -rn 'EXTERNAL_SENDING_ENABLED=true' scripts/*.sh scripts/*.ps1 | grep -vE 'WARNING|die|warn|never|#|echo|say|if '"
t "no secret printed by installers" "! grep -nE 'echo.*\\\$\\(gen_secret|Write-Host.*New-Secret' scripts/install-vps.sh scripts/install-pc.ps1"

echo "Dry runs change nothing"
BEFORE="$(git status --porcelain | sort | sha256sum)"
t "install-vps --dry-run"      "bash scripts/install-vps.sh --dry-run --domain app.example.com --tracking-domain t.example.com"
t "install-vps rejects a URL"  "! bash scripts/install-vps.sh --dry-run --domain https://app.example.com"
t "harden --dry-run"           "bash scripts/harden-vps.sh --dry-run"
t "backup --dry-run"           "bash scripts/backup-scheduled.sh --dry-run"
t "consumer --dry-run"         "bash scripts/backup-consumer.sh --dry-run"
t "export --dry-run"           "bash scripts/export-everything.sh --dry-run"
t "update --dry-run"           "bash scripts/update.sh --git --dry-run"
t "chaos plan"                 "bash scripts/chaos.sh"
t "load test --dry-run"        "node scripts/load-test.mjs --dry-run"
t "pin-images without Docker"  "bash scripts/pin-images.sh"
AFTER="$(git status --porcelain | sort | sha256sum)"
t "the tree is unchanged by dry runs" "[ '$BEFORE' = '$AFTER' ]"

echo "Docs exist and say the honest part"
for f in docs/DEPLOYMENT.md docs/WHERE-TO-RUN-MAILNEX.md docs/DISASTER-RECOVERY.md \
         docs/DNS-CHECKLIST.md docs/VPS-SECURITY.md docs/GITHUB-PRIVATE-REPO.md; do
  t "$f" "[ -s '$f' ]"; done
t "deployment admits Docker is untested" "has docs/DEPLOYMENT.md 'no Docker'"
t "prices are labelled not-quotes"       "has docs/WHERE-TO-RUN-MAILNEX.md 'not quotes'"
t "2 GB question answered"               "has docs/DEPLOYMENT.md 'is 2 GB enough'"
t "npm audit gap stated"                 "has docs/VPS-SECURITY.md 'could not be run'"

echo
echo "ops tests: $PASS passed, $FAIL failed"
[ "$FAIL" = 0 ]
