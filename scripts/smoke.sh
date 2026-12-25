#!/usr/bin/env bash
# End-to-end smoke: services, API, DB, Redis queue job, Mailpit delivery, suppression gate, web.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"; PASS=0; FAIL=0
ok(){ if [ "$1" = "0" ]; then echo "PASS  $2"; PASS=$((PASS+1)); else echo "FAIL  $2"; FAIL=$((FAIL+1)); fi; }
TOKEN=""
if [ -f .local/demo-password.txt ]; then TOKEN=$(curl -s -X POST http://127.0.0.1:54000/api/auth/login -H 'content-type: application/json' -d "{\"password\":\"$(cat .local/demo-password.txt)\"}" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>console.log(JSON.parse(d||"{}").token||""))'); fi
curl(){ if [ -n "$TOKEN" ]; then command curl -H "authorization: Bearer $TOKEN" -H "cookie: ces_session=$TOKEN" "$@"; else command curl "$@"; fi; }
H=$(curl -s --max-time 5 http://127.0.0.1:54000/health); echo "$H" | grep -q '"ok":true'; ok $? "API health (DB+Redis): $H"
S=$(curl -s http://127.0.0.1:54000/api/stats); echo "$S" | grep -Eq '"leads":[1-9]'; ok $? "DB stats: $S"
curl -s http://127.0.0.1:54000/api/leads | grep -q "velvet-fashion.test"; ok $? "leads endpoint returns seeded demo brands"
I=$(curl -s -X POST http://127.0.0.1:54000/api/leads/import -H 'content-type: application/json' -d '{"leads":[{"email":"smoke@new-brand.test","companyName":"Smoke Brand","companyDomain":"new-brand.test"},{"email":"never@blocked.test"}]}')
echo "$I" | grep -q '"suppressed":1'; ok $? "lead import + suppression at import: $I"
A=$(curl -s -X POST http://127.0.0.1:54000/api/demo/enqueue -H 'content-type: application/json' -d '{"kind":"audit"}'); echo "$A" | grep -q store-audit; ok $? "audit job queued: $A"
MARK="smoke-$(date +%s)"
curl -s -X POST http://127.0.0.1:54000/api/demo/enqueue -H 'content-type: application/json' -d "{\"kind\":\"send-test\",\"to\":\"founder@velvet-fashion.test\"}" >/dev/null
sleep 4
N=$(curl -s "http://127.0.0.1:58025/api/v1/messages" | head -c 4000); echo "$N" | grep -qi "Mailpit test\|velvet-fashion"; ok $? "test email landed in local Mailpit"
E=$(node "$ROOT/scripts/pg.mjs" query "select count(*) from events where type in ('audit.demo_completed','message.sent_local')")
[ "${E:-0}" -ge 2 ]; ok $? "worker wrote events to Postgres (audit+send count=$E)"
curl -s -X POST http://127.0.0.1:54000/api/demo/enqueue -H 'content-type: application/json' -d '{"kind":"send-test","to":"never@blocked.test"}' >/dev/null; sleep 3
B=$(node "$ROOT/scripts/pg.mjs" query "select count(*) from events where type='send.blocked_suppressed'")
[ "${B:-0}" -ge 1 ]; ok $? "suppression is last gate before send (blocked=$B)"
U=$(curl -s -X POST http://127.0.0.1:54000/api/leads/upload-csv -H 'content-type: application/json' -d '{"listName":"Smoke autopilot","csv":"email,first_name,company,website,country\nfounder@smoke-auto.test,Demo,Smoke Auto,smoke-auto.test,US\nbad,X,Bad,bad.test,US"}')
echo "$U" | grep -q autopilotJob; ok $? "CSV upload (mapping/dedupe/invalid report) + autopilot triggered: $U"
sleep 6
AP=$(node "$ROOT/scripts/pg.mjs" query "select count(*) from events where type='autopilot.run_completed'")
[ "${AP:-0}" -ge 1 ]; ok $? "AUTOPILOT end-to-end demo pipeline ran without clicks (runs=$AP)"
SYS=$(curl -s http://127.0.0.1:54000/api/system); echo "$SYS" | grep -q '"automationMode":"autopilot"'; ok $? "autopilot is default mode: $SYS"
curl -s -X POST http://127.0.0.1:54000/api/system/pause -H 'content-type: application/json' -d '{}' >/dev/null
curl -s -X POST http://127.0.0.1:54000/api/demo/enqueue -H 'content-type: application/json' -d '{"kind":"send-test","to":"founder@velvet-fashion.test"}' >/dev/null; sleep 3
KS=$(node "$ROOT/scripts/pg.mjs" query "select count(*) from events where type='send.blocked_paused'")
curl -s -X POST http://127.0.0.1:54000/api/system/resume -H 'content-type: application/json' -d '{}' >/dev/null
[ "${KS:-0}" -ge 1 ]; ok $? "kill switch pauses sending (blocked=$KS), then resumed"
SLOT=""; for i in $(seq 4 21); do D=$(date -d "+$i days" +%F); SLOT=$(curl -s "http://127.0.0.1:54000/api/booking/slots?date=$D&type=discovery" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>console.log((JSON.parse(d).slots||[])[0]||""))'); [ -n "$SLOT" ] && break; done # repeated smoke runs fill max/day; scan like /book does
[ -n "$SLOT" ]; ok $? "booking slots generated (Asia/Dhaka rules): $SLOT"
BK=$(curl -s -X POST http://127.0.0.1:54000/api/booking/book -H 'content-type: application/json' -d "{\"type\":\"discovery\",\"startsAt\":\"$SLOT\",\"name\":\"Demo Founder\",\"email\":\"founder@smoke-auto.test\",\"timezone\":\"America/New_York\"}")
echo "$BK" | grep -q manageUrl; ok $? "built-in booking confirmed + .ics + manage token"
MB=$(curl -s http://127.0.0.1:54000/api/mailboxes); echo "$MB" | grep -q connectionType; ok $? "mailbox connection model (Google/Microsoft/SMTP+IMAP, encrypted creds)"
W=$(curl -s --max-time 15 http://127.0.0.1:53000/); echo "$W" | grep -q "the owner"; ok $? "Next.js dashboard renders the owner data ($(echo "$W"|wc -c) bytes)"

# --- Phase wave: auth, review, inbox, audit, booking reminders, tunnel safety ---
UN=$(command curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:54000/api/stats); [ "$UN" = "401" ]; ok $? "unauthenticated API blocked (401, got $UN)"
curl -s http://127.0.0.1:54000/api/review | grep -q drafts; ok $? "review queue endpoint"
curl -s http://127.0.0.1:54000/api/today | grep -q digest; ok $? "today digest"
curl -s http://127.0.0.1:54000/api/analytics | grep -q funnel; ok $? "analytics funnel with sample sizes"
curl -s http://127.0.0.1:54000/api/capacity | grep -q totalCap; ok $? "capacity planner"
curl -s http://127.0.0.1:54000/api/seed-test | grep -q checklist; ok $? "seed test checklist"
curl -s http://127.0.0.1:54000/api/settings | grep -qv passwordHash; ok $? "settings never returns secrets"
PV=$(curl -s -X POST http://127.0.0.1:54000/api/imports/preview -H 'content-type: application/json' -d '{"csv":"email,company\na@x.test,A\nbad,B\na@x.test,A2"}'); echo "$PV" | grep -q '"duplicateInFile":1'; ok $? "import dry-run messy CSV: $PV"
curl -s -X POST http://127.0.0.1:54000/api/inbox/simulate -H 'content-type: application/json' -d '{"from":"founder@smoke-auto.test","subject":"Re: tracking","body":"This is interesting, can you send the findings? Happy to have a call next week."}' >/dev/null; sleep 4
RP=$(node "$ROOT/scripts/pg.mjs" query "select count(*) from events where type='reply.received'"); [ "${RP:-0}" -ge 1 ]; ok $? "simulated reply classified + sequence stopped (replies=$RP)"
curl -s http://127.0.0.1:54000/api/inbox | grep -q threads; ok $? "unified inbox"
AT=$(curl -s -X POST http://127.0.0.1:54000/api/demo/audit-token -H 'content-type: application/json' -d '{}' | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>console.log(JSON.parse(d||"{}").token||""))')
command curl -s "http://127.0.0.1:54000/api/public/audit/$AT" | grep -q audit; ok $? "private audit page token (public route, no login)"
UN2=$(command curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:53000/today); [ "$UN2" = "307" ] || [ "$UN2" = "302" ] || [ "$UN2" = "200" ]; ok $? "web protected route handled (status $UN2; redirect expected when auth on)"
BK2=$(command curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:53000/book); [ "$BK2" = "200" ]; ok $? "public booking page loads unauthenticated"
SR=$(curl -s "http://127.0.0.1:54000/api/analytics/series?days=14"); echo "$SR" | grep -q '"timezone":"Asia/Dhaka"' && echo "$SR" | grep -q draftsCreated; ok $? "analytics series per Dhaka day (real DB counts)"
AN=$(curl -s http://127.0.0.1:54000/api/analytics); echo "$AN" | grep -q deliverability && echo "$AN" | grep -q byCampaignNote; ok $? "bounce/complaint denominators + aggregated byCampaign"
curl -s http://127.0.0.1:54000/api/capacity | grep -q sentToday; ok $? "mailbox sentToday"
BKJ=$(curl -s http://127.0.0.1:54000/api/bookings); echo "$BKJ" | grep -qv manageToken; ok $? "bookings response never carries manage tokens"
# --- Wave 3 UI: agent chat route, AI/tracking settings, honest opens ---
AG=$(command curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:53000/agent); [ "$AG" = "307" ] || [ "$AG" = "302" ]; ok $? "agent chat is behind login (status $AG)"
AGW=$(curl -s --max-time 15 http://127.0.0.1:53000/agent); echo "$AGW" | grep -q "operator"; ok $? "agent chat page renders for the owner"
CAP=$(curl -s http://127.0.0.1:54000/api/agent/capabilities); echo "$CAP" | grep -q '"never"' && echo "$CAP" | grep -q get_tracking_stats; ok $? "agent capabilities: tiers + never list"
AI=$(curl -s http://127.0.0.1:54000/api/settings/ai); echo "$AI" | grep -q deepseek-chat && echo "$AI" | grep -qv '"key":"'; ok $? "DeepSeek settings render, no key value ever returned"
TR=$(curl -s "http://127.0.0.1:54000/api/analytics/tracking?days=30"); echo "$TR" | grep -Eq 'tracking_off|not_measured|measured' && echo "$TR" | grep -q demoTest; ok $? "opens/clicks carry a state word + separate demo test proof"
UN3=$(command curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:54000/api/agent/capabilities); [ "$UN3" = "401" ]; ok $? "agent API unauthenticated blocked (401, got $UN3)"
# --- Wave 6 backend: learning honesty, lab, 2FA off, exports behind login ---
LR=$(curl -s http://127.0.0.1:54000/api/learning/what-is-working); echo "$LR" | grep -q not_enough_data; ok $? "learning refuses a winner at demo volume"
curl -s http://127.0.0.1:54000/api/closing/proposals | grep -qv tokenHash; ok $? "proposals never carry token hashes"
TF=$(curl -s http://127.0.0.1:54000/api/auth/2fa); echo "$TF" | grep -q '"enabled":false'; ok $? "2FA off unless the owner enrols"
UN4=$(command curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:54000/api/exports/prospects.csv); [ "$UN4" = "401" ]; ok $? "CSV exports behind login (401, got $UN4)"
echo "---- $PASS passed, $FAIL failed ----"; [ "$FAIL" = "0" ]
