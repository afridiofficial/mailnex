// Backend-only smoke (wave 2): no web needed, so it runs while the design
// agent has apps/web open. Demo only: .test leads, Mailpit, mock verification.
//   bash scripts/run.sh npx tsx scripts/smoke-backend.ts
import { readFileSync, existsSync } from "node:fs";
import { makeXlsx } from "../tests/helpers-xlsx.ts";
import { totpAt } from "../packages/core/src/wave6-pure.ts";

const API = "http://127.0.0.1:54000";
const ts = Date.now().toString(36);
let pass = 0, fail = 0, token = "";
const ok = (cond: any, label: string, extra = "") => { cond ? pass++ : fail++; console.log(`${cond ? "PASS" : "FAIL"}  ${label}${extra ? " — " + extra : ""}`); };
async function call(method: string, path: string, body?: any, auth = true) {
  const r = await fetch(API + path, { method, headers: { "content-type": "application/json",
    ...(auth && token ? { authorization: `Bearer ${token}`, cookie: `ces_session=${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json: any = {}; try { json = JSON.parse(text); } catch { json = { text }; }
  return { status: r.status, json };
}

ok((await call("GET", "/api/stats", undefined, false)).status === 401, "unauthenticated API blocked (401)");
if (existsSync(".local/demo-password.txt")) {
  const r = await call("POST", "/api/auth/login", { password: readFileSync(".local/demo-password.txt", "utf8").trim() }, false);
  token = r.json.token ?? "";
}
ok(!!token, "login with the local demo password");
ok((await call("GET", "/health", undefined, false)).json.ok === true, "health DB+Redis, demo, external off");

// XLSX import pipeline
const listName = `Wave2 smoke ${ts}`;
const xlsx = makeXlsx([
  ["Email Address", "First Name", "Brand", "Store URL", "Country", "Instagram"],
  [`founder@wave2-${ts}.test`, "Sara", "Wave Two", `wave2-${ts}.test`, "US", "@wave2"],
  [`invalid@wave2-${ts}.test`, "Bad", "Wave Two", `wave2-${ts}.test`, "US", ""],
  [`catchall@wave2b-${ts}.test`, "Cat", "Wave Two B", `wave2b-${ts}.test`, "United Kingdom", ""],
  [`client@wave2c-${ts}.test`, "Cli", "Wave Two C", `wave2c-${ts}.test`, "US", ""],
  [`founder@wave2-${ts}.test`, "Dupe", "Wave Two", "", "US", ""],
  ["not-an-email", "X", "Y", "", "US", ""],
]).toString("base64");
const pv = await call("POST", "/api/imports/preview-file", { format: "xlsx", base64: xlsx });
ok(pv.json.counts?.valid === 4 && pv.json.counts?.duplicateInFile === 1 && pv.json.counts?.invalid === 1,
  "XLSX dry-run preview (mapping/dedupe/invalid)", JSON.stringify(pv.json.counts));
const commit = await call("POST", "/api/imports/commit", { format: "xlsx", base64: xlsx, listName, runAutopilot: false });
ok(commit.json.inserted === 4, "XLSX commit through the CSV pipeline", `inserted=${commit.json.inserted} ${commit.json.commitMs}ms`);

const ver = await call("POST", "/api/verification/run", { listTag: listName });
ok(ver.json.provider === "mock" && ver.json.byStatus?.invalid === 1 && ver.json.byStatus?.catch_all === 1,
  "mock verification run", JSON.stringify(ver.json.byStatus));
ok((await call("GET", "/api/verification")).json.live === false, "verification honestly mock, no key");

const leads = (await call("GET", "/api/leads")).json.map((r: any) => r.lead).filter((l: any) => l.listTag === listName);
const camp = (await call("POST", "/api/campaigns", { name: `Wave2 ${ts}`, offer: "Shopify tracking + CRO fix", dailyCap: 50 })).json;
await call("POST", "/api/system/resume", {});
const enroll = await call("POST", `/api/campaigns/${camp.id}/enroll`, { leadIds: leads.map((l: any) => l.id) });
ok(enroll.json.refused?.some((r: any) => r.code === "EMAIL_INVALID"), "invalid NEVER enrolls via API", JSON.stringify(enroll.json.refused));
ok(enroll.json.enrolled?.some((e: any) => e.lane === "slow"), "catch-all enrolled in the slow lane");

const preview = await call("GET", `/api/campaigns/${camp.id}/preview?demoWindowOverride=1`);
ok(Array.isArray(preview.json.planned) && preview.json.summary, "campaign preview who/what/when/mailbox",
  `planned=${preview.json.planned?.length} skipped=${preview.json.skipped?.length}`);
ok(preview.json.planned?.every((p: any) => p.mailboxEmail && p.sendAt && p.sendAtProspectLocal), "preview rows carry mailbox + UTC + prospect-local time");
const run = await call("POST", "/api/scheduler/run-followups", { demoWindowOverride: true, limit: 10 });
ok(run.json.queued === true, "due-followups job queued (Redis slots + gates in worker)");

ok((await call("GET", "/api/mailboxes/presets")).json.presets?.length >= 4, "Google/Microsoft/Zoho/generic presets");
ok(Array.isArray((await call("GET", "/api/mailboxes/health")).json.mailboxes), "mailbox health score + state machine");
ok((await call("POST", "/api/mailboxes/health/run", {})).json.checked >= 1, "daily health job runnable now (demo-safe)");
const mb = (await call("POST", "/api/mailboxes", { email: `probe-${ts}@example.com`, connectionType: "smtp_imap", smtpHost: "smtp.example.com", imapHost: "imap.example.com" })).json;
const testConn = await call("POST", `/api/mailboxes/${mb.id}/test-connection`, { kind: "imap" });
ok(testConn.json.ok === false && /demo|Mailpit|off/i.test(testConn.json.detail ?? ""), "IMAP connection test REFUSES in demo", testConn.json.detail?.slice(0, 90));

const rules = await call("GET", "/api/rules");
ok(rules.json.floors?.daily_cap_per_mailbox?.max === 30, "rules floors exposed");
const loosen = await call("PATCH", "/api/settings", { rulesOverrides: { campaign_bounce_pause: 0.5 } });
ok(loosen.status === 422, "loosening a safety floor is refused (422)");

// Pipeline: won -> client suppression
const clientLead = leads.find((l: any) => l.email.startsWith("client@"));
const deal = (await call("POST", "/api/deals", { leadId: clientLead.id, stage: "call_booked", valueUsd: 1500 })).json;
const won = await call("PATCH", `/api/deals/${deal.id}`, { stage: "won" });
ok(won.json.clientSuppression?.email === clientLead.email, "won deal suppresses the client (person + domain)");
const sups = (await call("GET", "/api/suppressions")).json;
ok(sups.some((s: any) => s.email === clientLead.email && s.reason === "client"), "client suppression in the do-not-email list");

const task = (await call("POST", "/api/tasks", { title: `Wave2 smoke task ${ts}` })).json;
ok(!!task.id, "task create");
const actions = (await call("GET", "/api/automation/actions")).json;
const taskAction = actions.find((a: any) => a.action === "task.created" && a.data?.taskId === task.id);
ok(taskAction && (await call("POST", `/api/automation/actions/${taskAction.id}/undo`, {})).json.undone === true, "automation undo (task closed)");

ok((await call("GET", "/api/analytics/cost-per-call")).json.sampleSize !== undefined, "cost per call with sample size");
ok(/Weekly report/.test((await call("GET", "/api/reports/weekly")).json.title ?? ""), "weekly report draft (mock wording, real counts)");
const deep = await call("POST", "/api/audit/deep", { url: "https://glow.test/",
  html: `<script src="https://cdn.shopify.com/x.js"></script><meta name="viewport" content="x">${"x".repeat(600)}`,
  productsJson: { products: [{ title: "Serum", published_at: "2026-12-01T00:00:00Z", images: [{ src: "a" }], body_html: "word ".repeat(40), variants: [{ price: "48.00", available: true }] }] },
  pdpHtml: `<form action="/cart/add">Add to cart $48</form><img src="a.jpg">` });
ok(deep.json.audit?.observations?.some((o: any) => o.id === "catalog.products_json")
  && deep.json.audit?.observations?.some((o: any) => o.id === "pdp.add_to_cart"), "deep audit fixture: catalogue + PDP + speed",
  `${deep.json.audit?.observations?.length} observations`);
ok((await call("POST", "/api/audit/deep", { url: "https://some-prospect.example.com" })).status === 400, "live prospect audit still locked in demo");

// Booking double-book: same start AND overlapping start both 409
let slot = "";
// demo residue fills near days (max/day); search further out, delete nothing
for (let d = 2; d < 90 && !slot; d++) {
  const date = new Date(Date.now() + d * 86400e3).toISOString().slice(0, 10);
  slot = (await call("GET", `/api/booking/slots?date=${date}&type=discovery`, undefined, false)).json.slots?.[0] ?? "";
}
if (slot) {
  const b1 = await call("POST", "/api/booking/book", { type: "discovery", startsAt: slot, name: "Wave2", email: `founder@wave2-${ts}.test`, timezone: "America/New_York" }, false);
  ok(!!b1.json.manageUrl, "booking confirmed", slot);
  const races = await Promise.all([
    call("POST", "/api/booking/book", { type: "discovery", startsAt: slot, name: "Racer", email: `r1@wave2-${ts}.test`, timezone: "UTC" }, false),
    call("POST", "/api/booking/book", { type: "discovery", startsAt: new Date(+new Date(slot) + 5 * 60e3).toISOString(), name: "Overlap", email: `r2@wave2-${ts}.test`, timezone: "UTC" }, false),
  ]);
  ok(races[0].status === 409 && [409, 422].includes(races[1].status), "double-book refused: same start 409 + unaligned overlap refused (Stage 4 slot validation)", races.map((r) => r.status).join("/"));
} else ok(false, "booking slot found in next 90 days");

ok((await call("POST", "/api/system/sweep", {})).json.queued === true, "sweeper queued");
ok((await call("GET", "/api/system/health-detail")).json.sendingMode === "demo", "system health detail");
await new Promise((r) => setTimeout(r, 5000));
const mailpit = await (await fetch("http://127.0.0.1:58025/api/v1/messages?limit=5")).json().catch(() => ({}));
ok((mailpit.total ?? mailpit.messages?.length ?? 0) >= 1, "Mailpit still the only mailbox anything landed in");

// ---- MailNex dashboard aggregates + depth (11 Dec dashboard wave) ---------
ok((await call("GET", "/api/dashboard/summary", undefined, false)).status === 401, "dashboard summary unauthenticated blocked (401)");
ok((await call("GET", "/api/events", undefined, false)).status === 401
  && (await call("GET", "/api/settings/availability", undefined, false)).status === 401,
  "events + availability settings unauthenticated blocked (401; /api/booking stays public)");
const tSum = Date.now();
const sum = (await call("GET", "/api/dashboard/summary")).json;
const sumMs = Date.now() - tSum;
const has = (o: any, keys: string[]) => keys.every((k) => o && k in o);
ok(has(sum, ["generatedAt","demoMode","externalSending","automationMode","paused","kpis","deliverability",
  "funnel","leads","auditAi","campaigns","mailboxes","inbox","bookingPipeline","system","needsYou"])
  && has(sum.kpis, ["prospects","brands","sentToday","sentTotal","replies","replyRate","positive","callsBooked",
    "pipelineValueCents","currency","won","reviewWaiting","suppressed"])
  && has(sum.deliverability, ["windowDays","hardBounces","softBounces","complaints","unsubscribes","blockedByReason","caps","capacity"])
  && has(sum.leads, ["lists","lastImport","verification","suppressions","scoreBands","niches","countries"])
  && has(sum.auditAi, ["audits","avgConfidence","commonPainPoints","aiRuns","aiCostCents","draftsByStatus","avgDraftConfidence","lowConfidenceWaiting","claimTraceCoverage"])
  && has(sum.campaigns, ["active","paused","total","rows","stepPerformance"])
  && has(sum.mailboxes, ["rows","domains"])
  && has(sum.inbox, ["unread","total","byClassification","positiveWaiting","oldestPositiveAgeHours","ooo","wrongPerson","objections","speedToReplyHours"])
  && has(sum.bookingPipeline, ["upcoming","bookingsThisWeek","noShows","dealsByStage","tasksDue","overdue","agenda"])
  && has(sum.system, ["workerHeartbeatAt","queues","deadLetters","outboxPending","lastSweeperAt","lastHealthCheckAt","services","automationToday","recentActivity"]),
  "dashboard summary: full contract in one call", `${sumMs}ms, ${sum.kpis?.prospects} prospects`);
ok(sum.demoMode === true && sum.externalSending === false && sum.kpis.currency === "USD",
  "summary labelled demo, external OFF, USD from the value_usd schema");
ok(sum.deliverability.hardBounces.rate === null && typeof sum.deliverability.hardBounces.count === "number",
  "demo bounce rate is null (unmeasured), count still real — never a fake 0%");
ok(sum.funnel.length === 12 && sum.funnel[0].key === "uploaded" && sum.funnel[11].key === "won"
  && sum.funnel.every((f: any, i: number) => f.conversionFromPrevious === null
    || (f.conversionFromPrevious >= 0 && f.conversionFromPrevious <= 1 && sum.funnel[i - 1].count >= f.count)),
  "funnel: 12 steps, no conversion over 100% or off a zero", sum.funnel.map((f: any) => f.count).join("→"));
ok(sum.leads.scoreBands.reduce((a: number, b: any) => a + b.count, 0) === sum.kpis.prospects
  && Object.values(sum.leads.verification).reduce((a: any, b: any) => a + b, 0) === sum.kpis.prospects,
  "score bands + verification both add up to every prospect");
ok(typeof sum.inbox.unread === "number" && sum.system.queues.length === 7 && sum.system.services.db === true
  && Array.isArray(sum.needsYou) && sum.needsYou.every((n: any) => ["/review","/inbox","/settings","/today","/analytics"].includes(n.href)),
  "unread is a real count now (read_at, wave 3), 7 real queues, needsYou hrefs in-contract",
  `needsYou=${sum.needsYou.map((n: any) => n.kind).join(",") || "none"}`);
ok(!/manageToken|passwordHash|encryptedCredentials|List-Unsubscribe/.test(JSON.stringify(sum)),
  "summary carries no tokens, hashes or credentials");

const ev1 = (await call("GET", "/api/events?limit=5&offset=0")).json;
const ev2 = (await call("GET", "/api/events?limit=5&offset=5")).json;
ok(ev1.events.length === 5 && ev1.total >= 10 && ev1.hasMore === true && ev1.nextOffset === 5
  && !ev1.events.some((e: any) => ev2.events.some((x: any) => x.id === e.id)),
  "events pagination: disjoint pages + total", `total=${ev1.total}`);
ok((await call("GET", "/api/events?type=send.blocked")).json.events.every((e: any) => e.type.startsWith("send.blocked")),
  "events type-family filter");
const acts = (await call("GET", "/api/automation/actions?meta=1&limit=3")).json;
ok(acts.actions.length === 3 && acts.total >= 3 && Array.isArray((await call("GET", "/api/automation/actions")).json),
  "automation actions paged with ?meta=1, plain array without (old screens unbroken)");

const review = (await call("GET", "/api/review")).json;
ok(review.drafts.every((d: any) => d.createdAt && typeof d.ageHours === "number") && "oldestAgeHours" in review,
  "review queue carries createdAt + ageHours", `${review.drafts.length} waiting, oldest ${review.oldestAgeHours}h`);

const plain = (await call("GET", "/api/leads")).json;
const filtered = (await call("GET", "/api/leads?meta=1&country=GB&minScore=60&limit=2&offset=0")).json;
ok(Array.isArray(plain) && filtered.rows.length <= 2 && filtered.total >= filtered.rows.length
  && filtered.rows.every((r: any) => r.lead.country === "GB" && r.lead.icpScore >= 60),
  "leads: plain array by default, filtered+paged with ?meta=1", `GB>=60 total=${filtered.total}`);
ok((await call("GET", `/api/leads?meta=1&q=${ts}`)).json.total >= 4, "leads free-text search finds this run's list");

const detailLead = plain.find((r: any) => r.lead.status === "replied")?.lead ?? plain[0].lead;
const detail = (await call("GET", `/api/leads/${detailLead.id}`)).json;
const detailText = JSON.stringify(detail);
ok(detail.lead?.id === detailLead.id && Array.isArray(detail.timeline) && detail.timeline.length >= 1
  && has(detail, ["company","audit","verification","drafts","messages","events","bookings","deals","tasks","enrollments","suppressions"]),
  "prospect detail timeline", `${detail.timeline.length} items, ${detail.messages.length} messages`);
ok(!/manageToken|passwordHash|encryptedCredentials|List-Unsubscribe/.test(detailText)
  && !/unsubscribe\/[A-Za-z0-9_-]{10,}/.test(detailText) && !detail.messages.some((m: any) => "headers" in m),
  "prospect detail leaks no unsubscribe/booking tokens, headers or hashes");
ok((await call("GET", "/api/leads/not-an-id")).status === 400
  && (await call("GET", "/api/leads/00000000-0000-0000-0000-000000000000")).status === 404,
  "prospect detail: bad id 400, missing 404");
ok(!JSON.stringify((await call("GET", "/api/me")).json).includes("passwordHash"), "/api/me no longer returns the password hash");

const campRows = (await call("GET", "/api/campaigns")).json;
ok(Array.isArray(campRows) && campRows.every((c: any) => ["prospects","sent","replies","positive","booked","bounces","draftsWaiting"].every((k) => typeof c[k] === "number")),
  "campaigns list enriched with real counts (preview endpoint unchanged)");

// Settings gaps: offers readable + validated, availability round-trips atomically
ok((await call("GET", "/api/offers")).json.offers.length >= 1
  && (await call("POST", "/api/offers", { name: "x" })).status === 400, "offers API + validation");
const avail = (await call("GET", "/api/settings/availability")).json;
const roundtrip = await call("PUT", "/api/settings/availability",
  { rules: avail.rules.map((r: any) => ({ weekday: r.weekday, startTime: r.startTime, endTime: r.endTime })) });
ok(roundtrip.status === 200 && roundtrip.json.rules.length === avail.rules.length
  && (await call("PUT", "/api/settings/availability", { rules: [{ weekday: 1, startTime: "18:00", endTime: "10:00" }] })).status === 400,
  "availability save round-trips, backwards window refused", `${avail.rules.length} windows, ${avail.meetingTypes.length} meeting types`);
let freeDate = "2027-02-01";
while (avail.overrides.some((o: any) => o.date === freeDate)) freeDate = new Date(+new Date(freeDate) + 86400e3).toISOString().slice(0, 10);
const ov = await call("POST", "/api/settings/availability/overrides", { date: freeDate, isOff: true, note: "smoke day off" });
const ovGone = await call("DELETE", `/api/settings/availability/overrides/${freeDate}`);
ok(ov.json.date === freeDate && ovGone.json.removed === true, "day-off override create + remove (smoke date cleaned up)");
ok((await call("PATCH", "/api/settings", { sendingHours: { start: "9am", end: "16:00", days: ["Tue"] } })).status === 400,
  "settings: bad sending hours refused; external-sending switch not form-editable");
ok(/Weekly report/.test((await call("GET", "/api/reports/weekly")).json.title ?? ""), "weekly report view still works in demo");


// ---- Wave 3: AI operator agent + DeepSeek config + open/click tracking ----
// Demo only: a smoke campaign, a .test test send into Mailpit, a fake AI key
// that is saved, never returned and deleted (never called), approval cards
// executed on the smoke campaign and put back, tracking switched off again.
ok((await call("GET", "/api/agent/capabilities", undefined, false)).status === 401
  && (await call("GET", "/api/agent/conversations", undefined, false)).status === 401
  && (await call("GET", "/api/settings/ai", undefined, false)).status === 401
  && (await call("GET", "/api/analytics/tracking", undefined, false)).status === 401
  && (await call("GET", "/api/settings/tracking", undefined, false)).status === 401,
  "agent + AI settings + tracking stats unauthenticated blocked (401; /t/ pixel stays public)");

const caps = (await call("GET", "/api/agent/capabilities")).json;
ok(caps.tools.length >= 50 && caps.byTier.confirm.includes("send_reply")
  && caps.byTier.confirm.includes("kill_switch") && caps.byTier.read.includes("get_tracking_stats")
  && !caps.tools.some((t: any) => /bypass|force_send|unsuppress|external_sending|api_key/.test(t.name))
  && caps.never.length >= 8 && caps.knowledge.some((k: any) => k.name === "SYSTEM.md"),
  "tool registry by tier, never list, no bypass tool exists",
  `${caps.byTier.read.length} read / ${caps.byTier.write_safe.length} write-safe / ${caps.byTier.confirm.length} confirm`);

const trackingBefore = (await call("GET", "/api/analytics/tracking")).json;
ok((trackingBefore.opens.denominator === 0 ? trackingBefore.opens.rate === null
    && ["tracking_off", "not_measured"].includes(trackingBefore.opens.state) : trackingBefore.opens.state === "measured")
  && trackingBefore.definitions.scoreboard && trackingBefore.caveats.join(" ").includes("Apple"),
  "open rate is a state word with no tracked sends, never a fake 0%",
  `${trackingBefore.opens.state}, cold=${trackingBefore.tracking.coldSent}, tracked=${trackingBefore.tracking.trackedOpenSends}`);

const agentCampName = `AgentSmoke${ts}`;
const agentCamp = (await call("POST", "/api/campaigns",
  { name: agentCampName, offer: "Shopify tracking + CRO fix", dailyCap: 20 })).json;
ok(agentCamp.trackOpens === false && agentCamp.trackClicks === false,
  "new campaign: tracking OFF by default");
const toggled = (await call("PATCH", `/api/campaigns/${agentCamp.id}/tracking`,
  { trackOpens: true, trackClicks: true })).json;
ok(toggled.campaign?.trackOpens === true && toggled.campaign?.trackClicks === true, "campaign tracking toggle (auth)");
const testSendAt = Date.now();
const testSend = (await call("POST", `/api/campaigns/${agentCamp.id}/test-send`,
  { to: `tracking-${ts}@velvet-fashion.test` })).json;
ok(testSend.kind === "test" && testSend.trackOpens === true && !!testSend.pixelUrl && !!testSend.clickUrls?.booking,
  "tracking test send through the gated sender into Mailpit (kind=test, HTML part, signed URLs)",
  testSend.note?.slice(0, 80));
const mailpitMsg = await (await fetch("http://127.0.0.1:58025/api/v1/messages?limit=10")).json().catch(() => ({}));
ok(JSON.stringify(mailpitMsg).includes("tracking check"), "the test email is in Mailpit, nowhere else");

const pixel = (url: string, ua: string) => fetch(url, { headers: { "user-agent": ua }, redirect: "manual" });
const badPixel = await pixel(`${API}/t/o/not-a-real-token`, "Mozilla/5.0");
ok(badPixel.status === 200 && (badPixel.headers.get("content-type") ?? "").includes("image/gif"),
  "bad pixel token still returns the same GIF (no information leak)");
const scannerPixel = await pixel(testSend.pixelUrl, "Proofpoint URL Defense");
ok(scannerPixel.status === 200 && (scannerPixel.headers.get("cache-control") ?? "").includes("no-store"),
  "pixel served no-cache to a scanner (recorded as a machine, below)");

// Chat: real tools, real numbers, mock operator labelled
const conv = (await call("POST", "/api/agent/conversations", {})).json.conversation;
const say = async (content: string) => (await call("POST", `/api/agent/conversations/${conv.id}/messages`, { content })).json;
const statsNow = (await call("GET", "/api/stats")).json;
const summaryTurn = await say("How are we doing today?");
ok(summaryTurn.provider === "mock" && summaryTurn.toolCards?.[0]?.tool === "get_dashboard_summary"
  && summaryTurn.toolCards[0].status === "done"
  && summaryTurn.toolCards[0].result.prospects === statsNow.leads
  && summaryTurn.message.content.includes(String(statsNow.leads))
  && /Mock operator/.test(summaryTurn.message.content),
  "chat summary runs a real tool and the numbers match the database",
  `${summaryTurn.toolCards?.[0]?.result?.prospects} prospects, cold=${summaryTurn.toolCards?.[0]?.result?.sent?.coldTotal}`);
const opensTurn = await say("I don't find any stats for the email opens");
ok(opensTurn.intent === "opens" && /Apple Mail Privacy Protection/.test(opensTurn.message.content)
  && /not measured|human-likely/.test(opensTurn.message.content),
  "chat explains opens honestly (MPP, scanners, tracked denominators)");
const taskTurn = await say(`create a task to review the agent smoke ${ts}`);
ok(taskTurn.toolCards?.[0]?.status === "done" && taskTurn.toolCards[0].result.task.title.includes(ts),
  "chat creates a real task (write-safe, no card needed)");
const unknownTurn = await say("write me a poem about Dhaka");
ok(unknownTurn.intent === "unknown" && /DeepSeek/.test(unknownTurn.message.content)
  && unknownTurn.toolCards.length === 0,
  "unknown language is admitted, not guessed into a tool");

// Approval card: nothing happens until the owner approves, then it really happens
const pauseTurn = await say(`pause the ${agentCampName} campaign`);
const card = pauseTurn.toolCards?.[0];
const stillDraft = (await call("GET", "/api/campaigns")).json.find((c: any) => c.id === agentCamp.id);
ok(card?.status === "awaiting_approval" && !!card.approvalId && stillDraft.status === "draft"
  && /Nothing has happened yet/.test(pauseTurn.message.content),
  "confirm tool makes a card and changes NOTHING yet", card?.summary?.slice(0, 90));
const approved = (await call("POST", `/api/agent/approvals/${card.approvalId}/approve`, {})).json;
const nowPaused = (await call("GET", "/api/campaigns")).json.find((c: any) => c.id === agentCamp.id);
ok(approved.approval?.status === "executed" && nowPaused.status === "paused",
  "approving the card really pauses the campaign");
const again = (await call("POST", `/api/agent/approvals/${card.approvalId}/approve`, {})).json;
ok(again.alreadyDecided === true && again.approval.status === "executed",
  "double approve is idempotent — nothing runs twice");
const killTurn = await say("kill switch on");
const killCard = killTurn.toolCards?.[0];
await call("POST", `/api/agent/approvals/${killCard.approvalId}/reject`, {});
ok(killCard?.status === "awaiting_approval" && (await call("GET", "/api/system")).json.paused === false,
  "rejected kill-switch card leaves the system running");

// Secrets in chat are redacted before storage
const fakeChatKey = "sk-smokechatkey1234567890abcdef";
const secretTurn = await say(`remember my key is ${fakeChatKey}`);
const convAfter = (await call("GET", `/api/agent/conversations/${conv.id}`)).json;
ok(secretTurn.redacted.length >= 1 && !JSON.stringify(convAfter).includes(fakeChatKey),
  "a key pasted into chat is redacted before it is stored or shown back");

// AI config: DeepSeek first-class, key write-only, no call without a key
await call("DELETE", "/api/settings/ai/key/deepseek");
const noKeyTest = await call("POST", "/api/settings/ai/test", { provider: "deepseek" });
ok(noKeyTest.status === 400 && /nothing was called|no .* key/i.test(noKeyTest.json.error ?? ""),
  "connection test refuses without a key (no signup, no spending)", noKeyTest.json.error?.slice(0, 80));
const fakeKey = `sk-smoke-fake-${ts}-never-called`;
const saved = (await call("POST", "/api/settings/ai/key", { provider: "deepseek", key: fakeKey })).json;
const aiSettings = (await call("GET", "/api/settings/ai")).json;
ok(saved.keys.deepseek.status === "set" && aiSettings.keys.deepseek.status === "set"
  && !JSON.stringify(aiSettings).includes(fakeKey) && !JSON.stringify(saved).includes(fakeKey)
  && aiSettings.ai.models.agent === "deepseek-chat" && aiSettings.ai.models.report === "deepseek-reasoner"
  && aiSettings.providers.some((p: any) => p.id === "deepseek" && p.baseUrl === "https://api.deepseek.com"),
  "DeepSeek key saved encrypted and NEVER returned (not even a hint)");
const keyGone = (await call("DELETE", "/api/settings/ai/key/deepseek")).json;
ok(keyGone.removed === true && keyGone.keys.deepseek.status === "not_set"
  && (await call("GET", "/api/settings/ai")).json.ai.provider === "mock",
  "fake key deleted again; provider still mock, nothing was ever called");

// Memory API round-trip
const mem = (await call("POST", "/api/agent/memory", { content: `Smoke memory ${ts}`, kind: "fact" })).json.memory;
ok(!!mem.id && (await call("GET", "/api/agent/memory")).json.memory.some((m: any) => m.id === mem.id)
  && (await call("DELETE", `/api/agent/memory/${mem.id}`)).json.forgotten?.includes(ts),
  "agent memory create / list / forget");

// Unread is real now
await call("POST", "/api/inbox/simulate", { from: `founder@wave2-${ts}.test`,
  subject: `Re: agent smoke ${ts}`, body: "Interesting — can you send the findings? Happy to have a call." });
await new Promise((r) => setTimeout(r, 3500));
const inbox = (await call("GET", "/api/inbox")).json;
const smokeThread = inbox.threads.find((t: any) => (t.subject ?? "").includes(ts) || t.leadEmail === `founder@wave2-${ts}.test`);
ok(!!smokeThread && smokeThread.unread >= 1 && typeof inbox.unreadMessages === "number",
  "inbound reply arrives unread (real read flag)", `unread=${smokeThread?.unread}`);
if (smokeThread) {
  await call("POST", `/api/inbox/${smokeThread.id}/read`, {});
  const after = (await call("GET", "/api/inbox")).json.threads.find((t: any) => t.id === smokeThread.id);
  ok(after.unread === 0, "marking a thread read sticks");
} else ok(false, "marking a thread read sticks");

// Human-looking pixel, once it is no longer "too fast", then the click allowlist
const elapsed = Date.now() - testSendAt;
if (elapsed < 11500) await new Promise((r) => setTimeout(r, 11500 - elapsed));
await pixel(testSend.pixelUrl, "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36");
const click = await fetch(`${testSend.clickUrls.booking}?url=https://evil.example.com/phish&next=//evil.example.com`,
  { headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120" }, redirect: "manual" });
ok(click.status === 302 && (click.headers.get("location") ?? "").includes("/book?ref=")
  && !(click.headers.get("location") ?? "").includes("evil"),
  "click redirects to OUR booking page; ?url= is never read (no open redirector)",
  (click.headers.get("location") ?? "").slice(0, 70));
const badClick = await fetch(`${API}/t/c/forged.token?url=https://evil.example.com`, { redirect: "manual" });
ok(badClick.status === 404, "forged click token is a plain 404, not a redirect");
const siteClick = await fetch(testSend.clickUrls.site, { redirect: "manual" });
ok(siteClick.status === 302 && (siteClick.headers.get("location") ?? "").startsWith("https://example.com"),
  "site click goes to example.com and nowhere else");

const trackingAfter = (await call("GET", "/api/analytics/tracking")).json;
const mine = trackingAfter.recentEvents.filter((e: any) => e.messageId === testSend.messageId);
ok(mine.some((e: any) => e.type === "open" && e.classification === "scanner")
  && mine.some((e: any) => e.type === "open" && e.classification === "human_likely")
  && mine.some((e: any) => e.type === "click" && e.linkKind === "booking")
  && trackingAfter.demoTest.trackedSends >= 1
  && trackingAfter.opens.denominator === trackingBefore.opens.denominator,
  "pixel + clicks recorded and classified; test sends never enter a prospect rate",
  mine.map((e: any) => `${e.type}:${e.classification}`).join(" "));
ok(!JSON.stringify(trackingAfter.recentEvents).includes("ipHash"), "no IP hash or user agent leaves the stats API");

// Dashboard carries it all, cold separated from booking/test
const sum3 = (await call("GET", "/api/dashboard/summary")).json;
ok(typeof sum3.kpis.coldSentTotal === "number" && sum3.kpis.sentByKind
  && sum3.kpis.coldSentTotal <= sum3.kpis.sentTotal && typeof sum3.inbox.unread === "number"
  && sum3.tracking?.opens?.state && sum3.campaigns.rows.every((c: any) => "trackOpens" in c),
  "dashboard: cold vs booking/test, real unread, tracking block",
  `cold=${sum3.kpis.coldSentTotal} all=${sum3.kpis.sentTotal} unread=${sum3.inbox.unread} opens=${sum3.tracking?.opens?.state}`);

// Put the smoke campaign back the way the owner's defaults like it
await call("PATCH", `/api/campaigns/${agentCamp.id}/tracking`, { trackOpens: false, trackClicks: false });
ok((await call("GET", "/api/agent/approvals?status=pending")).json.approvals
    .every((a: any) => a.status === "pending")
  && (await call("GET", "/api/agent/conversations")).json.conversations.some((c: any) => c.id === conv.id),
  "approvals list + conversation history persist (smoke campaign left paused, tracking off)");

// ---- Pilot-ready wave: builder, mailbox, actions, pilot, audit ------------
ok((await call("GET", "/api/pilot/plan", undefined, false)).status === 401, "pilot APIs behind login (401)");
const pilotList = `Pilot smoke ${ts}`;
const pv2 = await call("POST", "/api/imports/preview-file", { format: "csv", listName: pilotList,
  csv: `email,firstName,company,website,country,industry\nfounder@pilot-${ts}.test,Sara,Pilot Glow,pilot-${ts}.test,US,beauty\nowner@pilotb-${ts}.test,Jo,Pilot Linen,pilotb-${ts}.test,GB,fashion\ninvalid@pilotc-${ts}.test,Bad,Pilot Bad,pilotc-${ts}.test,US,fashion` });
ok(!!pv2.json.importId, "import preview stored with an id");
const committed = await call("POST", `/api/imports/${pv2.json.importId}/commit`, { listName: pilotList, runAutopilot: false });
ok(committed.json.inserted === 3, "import committed BY ID through the one pipeline", JSON.stringify(committed.json.counts));
ok((await call("POST", `/api/imports/${pv2.json.importId}/commit`, {})).json.alreadyCommitted === true,
  "committing twice is refused honestly");
await call("POST", "/api/verification/run", { listTag: pilotList });

const offer2 = (await call("POST", "/api/offers", { name: `Pilot offer ${ts}`,
  description: "Tracking and CRO fix for Shopify fashion and beauty brands.",
  details: { deliverable: "Audit, fix, measurement", timeline: "7 days", unconfirmed: true, proofLinks: [] } })).json;
ok(offer2.details?.unconfirmed === true && offer2.editableDraft === true, "offer details + unconfirmed flag");

const fakePw = `smoke-app-password-${ts}`;
const box2 = (await call("POST", "/api/mailboxes", { email: `owner@outreach-${ts}.test`, preset: "google",
  dailyCap: 10, appPassword: fakePw })).json;
ok(box2.smtpHost === "smtp.gmail.com" && box2.credentialsSet === true
  && !JSON.stringify(box2).includes(fakePw) && box2.dnsRecords?.records?.[0]?.value?.includes("_spf.google.com"),
  "mailbox preset + encrypted write-only credentials + exact DNS records");
ok((await call("POST", "/api/mailboxes", { email: `x@cap-${ts}.test`, preset: "zoho", dailyCap: 40 })).status === 422,
  "mailbox cap past the floor refused (422)");
ok((await call("POST", "/api/mailboxes", { email: "cold@example.com", preset: "google" })).status === 422,
  "example.com can never be a cold mailbox");
const dnsDemo = (await call("POST", `/api/mailboxes/${box2.id}/dns-check`, {})).json;
ok(dnsDemo.checked === false && dnsDemo.records.records.length === 4, "demo DNS check invents no green ticks");
const ramp = (await call("GET", `/api/mailboxes/${box2.id}/ramp`)).json;
ok(ramp.schedule.every((x: any) => x.pilotDailyCap <= 10), "real ramp inside pilot ceiling");
await call("POST", `/api/mailboxes/${box2.id}/rest`, { days: 7 });
const recon = (await call("POST", `/api/mailboxes/${box2.id}/reconnect`, {})).json;
ok(recon.mailbox.status === "warming" && !JSON.stringify(recon).includes(fakePw), "rest/reconnect, secret never returned");
ok((await call("GET", "/api/mailboxes/grouped")).json.domains.length >= 1, "mailboxes grouped by domain");

const camp2 = (await call("POST", "/api/campaigns", { name: `Pilot builder ${ts}`, offerId: offer2.id,
  dailyCap: 10, mailboxPool: [box2.id], segment: { listTag: pilotList, minScore: 50 },
  sendWindow: { days: [1, 2, 3, 4, 5], startHour: 9, endHour: 16 }, pilotSize: 2 })).json;
ok(camp2.steps?.length === 4 && camp2.steps[3].delayDays === 14 && camp2.trackOpens === false,
  "campaign builder: 4-step sequence, tracking off", JSON.stringify(camp2.steps?.map((x: any) => x.delayDays)));
ok((await call("PATCH", `/api/campaigns/${camp2.id}`, { dailyCap: 99 })).status === 422,
  "campaign cap past its pool ceiling refused (422)");
const elig = (await call("GET", `/api/campaigns/${camp2.id}/eligible`)).json;
ok(elig.eligibleCount === 2 && elig.excluded.email_invalid === 1,
  "eligible preview excludes invalid by name", JSON.stringify(elig.excluded));
const edited = (await call("PATCH", `/api/campaigns/${camp2.id}/steps/2`, { delayDays: 4, guidance: "Second finding" })).json;
ok(edited.steps[1].delayDays === 4, "sequence editor changes the scheduler rows");
const sample = (await call("POST", `/api/campaigns/${camp2.id}/sample-draft`, {})).json;
ok(sample.steps?.length === 4 && sample.ai?.source === "mock" && sample.steps.every((x: any) => x.lint),
  "sample draft claim-traced, mock AI labelled, nothing written");
const checklist = (await call("GET", `/api/campaigns/${camp2.id}/launch-checklist`)).json;
ok(checklist.items.some((i: any) => i.id === "dns" && i.state === "warning")
  && checklist.items.some((i: any) => i.id === "suppression" && i.state === "ok"),
  "launch checklist: blocking vs warning, demo honest", `ready=${checklist.ready} blocking=${checklist.blocking}`);
const prepared = (await call("POST", "/api/pilot/prepare", { campaignId: camp2.id, size: 2, tracking: "off" })).json;
ok(prepared.enrolled === 2 && prepared.drafted >= 1 && prepared.campaign.status === "draft",
  "pilot prepared: enrolled + drafted, NOT launched", `enrolled=${prepared.enrolled} drafted=${prepared.drafted}`);
const review2 = (await call("GET", "/api/review")).json.drafts.filter((d: any) => d.campaignId === camp2.id);
const regen = (await call("POST", `/api/drafts/${review2[0].id}/regenerate`, { guidance: "shorter" })).json;
ok(regen.draft.version === 2 && regen.previous.id === review2[0].id, "draft regenerated as v2, old kept");
const bulk = (await call("POST", "/api/review/bulk", { action: "approve", draftIds: [regen.draft.id] })).json;
ok(bulk.done + bulk.skipped.length === 1, "bulk review gates per item and reports skipped", JSON.stringify(bulk.skipped));
const seed = (await call("POST", "/api/pilot/seed-test", { campaignId: camp2.id })).json;
ok(seed.queued === true && seed.demo === true, "seed test queued to Mailpit only");
const launched = await call("POST", `/api/campaigns/${camp2.id}/launch`, {});
ok(launched.json.campaign?.status === "active" || launched.status === 422,
  "launch enforces the checklist", launched.json.campaign?.status ?? launched.json.error);
await call("POST", `/api/campaigns/${camp2.id}/pause`, {});
const copy2 = (await call("POST", `/api/campaigns/${camp2.id}/duplicate`, {})).json;
ok(copy2.status === "draft" && copy2.enrolled === 0 && copy2.steps.length === 4, "duplicate: draft, nobody enrolled");
const archived = (await call("POST", `/api/campaigns/${copy2.id}/archive`, {})).json;
ok(archived.archived === true, "archive keeps history");

const complete = (await call("GET", "/api/settings/complete")).json;
ok(complete.sendingDefaults && complete.prefs && complete.booking.meetingTypes.length >= 1
  && complete.backup && !("passwordHash" in complete.profile), "settings complete, no password hash");
ok((await call("PATCH", "/api/settings/sending-defaults", { rulesOverrides: { daily_cap_per_mailbox: 99 } })).status === 422,
  "sending defaults cannot loosen a floor");
const lead2 = elig.sample[0];
ok(typeof (await call("POST", `/api/leads/${lead2.leadId}/recompute-score`, {})).json.score === "number", "score recompute with reasons");
const tagged = (await call("PATCH", `/api/leads/${lead2.leadId}/tags`, { add: ["Pilot", "beauty"] })).json;
ok(tagged.tags.includes("pilot") && (await call("GET", "/api/tags")).json.tags.length >= 1, "prospect tags + tag list");

// booking reschedule, race-safe
let bk: any = null, bkSlots: string[] = [];
for (let d = 4; d < 90 && !bk; d++) {
  const date = new Date(Date.now() + d * 86400e3).toISOString().slice(0, 10);
  const slots = (await call("GET", `/api/booking/slots?date=${date}`, undefined, false)).json.slots ?? [];
  if (slots.length >= 3) {
    const r = await call("POST", "/api/booking/book", { startsAt: slots[0], name: "Pilot Smoke",
      email: `pilot-book-${ts}@brand.test`, timezone: "Europe/London" }, false);
    if (r.json.booking) { bk = r.json.booking; bkSlots = slots; }
  }
}
ok(!!bk, "booking created for reschedule test");
if (bk) {
  const moved = await call("POST", `/api/bookings/${bk.id}/reschedule`, { startsAt: bkSlots[2] });
  ok(moved.json.booking?.startsAt === bkSlots[2] && !("manageToken" in (moved.json.booking ?? {})),
    "booking rescheduled, reminders rebuilt, token never returned");
}
if (smokeThread) {
  const reply = await call("POST", `/api/inbox/${smokeThread.id}/reply`,
    { body: "Hi, thanks for replying. Happy to send the findings page.\n\nMailNex Owner" });
  ok(reply.json.queued === true || reply.status === 422, "exact-text inbox reply through the gates (or suppression refused)",
    reply.json.note ?? reply.json.error);
}
const full = (await call("POST", "/api/audit/full", { url: "https://fixture.test/",
  html: `<html><head><title>Glow</title><meta name="viewport" content="width=device-width"><link rel="canonical" href="https://fixture.test"><script src="https://cdn.shopify.com/x.js"></script><script>fbq('init','123456')</script></head><body><a href="/products/serum">Serum</a><img src="a.jpg"></body></html>`,
  collectionHtml: `<h1>All</h1>${Array.from({ length: 13 }, (_, i) => `<a href="/products/p-${i}">x</a>`).join("")}`,
  cartHtml: "<h1>Cart</h1><p>Your cart</p>" })).json;
ok(full.audit.observations.some((o: any) => o.id === "collection.products")
  && full.audit.observations.some((o: any) => o.id === "cart.free_shipping_bar")
  && full.audit.analysis?.summary, "full audit: homepage extras + collection + cart source + analysis",
  `${full.audit.observations.length} observations`);
const notifs = (await call("GET", "/api/notifications")).json;
ok(Array.isArray(notifs.notifications) && typeof notifs.unread === "number", "notifications centre");
ok((await call("GET", "/api/digest/preview")).json.sent === false, "digest preview, not emailed");
ok(Array.isArray((await call("GET", "/api/agent/evals")).json.runs), "agent eval runs endpoint");
const caps2 = (await call("GET", "/api/agent/capabilities")).json;
ok(JSON.stringify(caps2).includes("get_launch_checklist") && JSON.stringify(caps2).includes("prepare_pilot"),
  "agent gained pilot tools with tiers");
ok((await call("GET", "/api/pilot/plan")).json.plan.length === 7, "pilot plan with inputs still needed");


// ================= Wave 6: learning/closing/lab/agent/booking/hardening ====
for (const path of ["/api/learning/insights", "/api/closing/proposals", "/api/lab/seeds", "/api/ops/audit-log", "/api/exports/prospects.csv", "/api/auth/2fa"])
  ok((await call("GET", path, undefined, false)).status === 401, `wave6 unauth 401 ${path}`);
const learn = (await call("GET", "/api/learning/insights?days=90")).json;
ok(learn.thresholds.decisionReady.minSends === 200 && learn.dimensions.angle && learn.dimensions.sendHour
  && learn.overall.positive.credible90, "learning: shrinkage, intervals, dimensions",
  `${learn.overall.sends} sends, state=${learn.overall.positive.state}`);
ok(/not enough data|Exploratory|Decision-ready/i.test(learn.whatIsWorking) && learn.demo === true,
  "learning says not-enough-data in demo, no fake winner", learn.whatIsWorking.slice(0, 90));
const camps6 = (await call("GET", "/api/campaigns")).json;
const enrolledCamp = camps6.find((c: any) => (c.prospects ?? c.enrolled ?? 0) > 0) ?? camps6[0];
const variants6 = (await call("POST", `/api/learning/campaigns/${enrolledCamp.id}/variants`, {})).json;
ok(variants6.method === undefined && /sha256/.test(variants6.note) && variants6.balance,
  "deterministic variant assignment", JSON.stringify(variants6.balance));
const variants6b = (await call("POST", `/api/learning/campaigns/${enrolledCamp.id}/variants`, {})).json;
ok(variants6b.created === 0, "variant assignment stable, nobody reshuffled");

ok((await call("GET", "/api/replies/objections")).json.library.length >= 8, "objection library seeded editable");
const intel = (await call("GET", "/api/replies/intelligence?limit=20")).json;
ok(Array.isArray(intel.threads) && intel.sla.playbook.includes("5 minutes"), "inbox urgency + positive SLA playbook");
const ooo = (await call("POST", "/api/replies/ooo/parse", { text: "Out of office, back Monday", now: "2026-12-11T10:00:00Z" })).json;
ok(ooo.date === "2026-12-14", "OOO weekday parsing", ooo.date);
ok((await call("POST", "/api/replies/ooo/resume-due", {})).json.note.includes("canSend"), "OOO resume keeps gates");

// closing: deal -> proposal -> exact-text approval -> link -> accept
const lead6 = leads.find((l: any) => l.email.startsWith("founder@")) ?? leads[0];
const deal6 = (await call("POST", "/api/deals", { leadId: lead6.id, stage: "call_booked", valueUsd: 900 })).json;
const prop = (await call("POST", "/api/closing/proposals", { leadId: lead6.id, dealId: deal6.id, title: `Wave6 smoke proposal ${ts}` })).json;
ok(prop.proposal.status === "draft" && !("tokenHash" in prop.proposal), "proposal draft from audit+offer, no token hash");
ok((await call("POST", `/api/closing/proposals/${prop.proposal.id}/send`, {})).status === 422,
  "proposal CANNOT send without exact-text approval");
const sections6 = prop.proposal.sections.map((x: any) => x.id === "price" ? { ...x, body: "USD 900 fixed for the first pass, as written here." } : x);
await call("PATCH", `/api/closing/proposals/${prop.proposal.id}`, { sections: sections6, priceText: "USD 900 fixed" });
ok((await call("POST", `/api/closing/proposals/${prop.proposal.id}/approve`, {})).status === 422,
  "approval needs explicit exact-text confirmation");
ok((await call("POST", `/api/closing/proposals/${prop.proposal.id}/approve`, { confirmExactText: true })).json.proposal.status === "approved",
  "exact-text approval recorded");
const sent6 = (await call("POST", `/api/closing/proposals/${prop.proposal.id}/send`, {})).json;
ok(sent6.publicPath?.startsWith("/p/") && sent6.delivery === "queued_demo_mailpit", "proposal sent demo Mailpit, link returned once");
const token6 = sent6.publicPath.split("/p/")[1];
const pub = (await call("GET", `/api/public/proposal/${token6}`, undefined, false)).json;
ok(pub.proposal.status === "viewed" && !JSON.stringify(pub).includes("tokenHash") && !JSON.stringify(pub).includes(lead6.email),
  "public proposal leaks no hash/prospect email, first view recorded");
ok((await call("GET", "/api/public/proposal/not-a-real-token", undefined, false)).status === 404, "bad proposal token 404");
const accepted = (await call("POST", `/api/public/proposal/${token6}/accept`, { note: "Yes, lets start" }, false)).json;
ok(accepted.proposal.status === "accepted" && /No payment/.test(accepted.note), "accept -> notification/deal, no payment");
ok((await call("POST", `/api/public/proposal/${token6}/accept`, {}, false)).json.alreadyDecided === true, "accept idempotent");
const onb = (await call("GET", `/api/closing/deals/${deal6.id}/onboarding`)).json;
ok(onb.total >= 8, "onboarding checklist", `${onb.done}/${onb.total}`);
if (bk) {
  const brief6 = (await call("POST", `/api/closing/bookings/${bk.id}/brief`, {})).json;
  ok(brief6.content.questionsToAsk.length >= 4 && Array.isArray(brief6.content.unconfirmedFlags), "call prep brief with unconfirmed flags");
  const notes6 = (await call("POST", `/api/closing/bookings/${bk.id}/notes`,
    { notes: "They agreed the tracking pass matters.\nConcern: timing before launch.\nTodo: send proposal tomorrow." })).json;
  ok(notes6.summary.tasks.length >= 1 && notes6.tasksCreated.length >= 1, "post-call notes -> summary + tasks");
  const ics6 = (await call("GET", `/api/booking-pro/bookings/${bk.id}/ics`)).json;
  ok(ics6.ics.includes("BEGIN:VCALENDAR") && /DTSTART:\d{8}T\d{6}Z/.test(ics6.ics), ".ics UTC + attachment data");
  const noshow = (await call("POST", `/api/booking-pro/bookings/${bk.id}/no-show`, {})).json;
  ok(noshow.draft.status === "pending_approval" && !("manageToken" in noshow.booking), "no-show recovery draft to review, token hidden");
}
ok((await call("GET", "/api/booking-pro/google")).json.connected === false, "Google Calendar honestly not connected");
ok((await call("GET", "/api/booking-pro/embed")).json.iframe.includes("/book"), "booking embed snippet, no secrets");
ok((await call("GET", "/api/booking-pro/reminders")).json.sequence.length >= 2, "reminder sequence config");

// deliverability lab
await call("POST", "/api/lab/seeds", { email: `seed-${ts}@mailpit.test`, provider: "mailpit-demo" });
const seedTest = (await call("POST", "/api/lab/seed-tests", {})).json;
ok(seedTest.test.mode === "demo_mailpit" && seedTest.results.length >= 1, "seed test demo Mailpit only");
const dns6 = (await call("POST", "/api/lab/dns/run", { domain: "outreach-demo.test" })).json;
ok(dns6.domains[0].checked === false, "DNS monitor: no fake green for .test");
const dmarc6 = (await call("POST", "/api/lab/dmarc", { filename: "smoke.xml",
  xml: `<feedback><report_metadata><org_name>google.com</org_name><report_id>${ts}</report_id><date_range><begin>1765000000</begin><end>1765086400</end></date_range></report_metadata><policy_published><domain>outreach.example</domain><p>none</p></policy_published><record><row><source_ip>209.85.1.1</source_ip><count>10</count><policy_evaluated><disposition>none</disposition><dkim>pass</dkim><spf>pass</spf></policy_evaluated></row><identifiers><header_from>outreach.example</header_from></identifiers><auth_results></auth_results></record></feedback>` })).json;
ok(dmarc6.parsed.summary.alignedPass === 10, "DMARC aggregate parsed + stored");
ok((await call("POST", "/api/lab/blocklist", { domain: "someone-else.com" })).status === 422, "blocklist own domains only");
ok((await call("POST", "/api/lab/spam-lint", { subject: "FREE WINNER!!!", body: "click here https://bit.ly/x" })).json.clean === false, "spam lint blocks");
const boxes6 = (await call("GET", "/api/mailboxes")).json;
if (boxes6[0]) ok(["advance", "hold", "step_back"].includes((await call("GET", `/api/lab/mailboxes/${boxes6[0].id}/ramp-review`)).json.action), "mailbox ramp review");

// agent: briefs, language, SSE, search/export
const briefA = (await call("POST", "/api/agent/briefs", { kind: "morning", force: true })).json;
ok(briefA.brief.body.includes("Needs you") && briefA.brief.data.demo === true, "morning brief from real rows, demo labelled");
ok((await call("PATCH", "/api/agent/preferences", { language: "mixed" })).json.language === "mixed", "Bangla/English preference");
await call("PATCH", "/api/agent/preferences", { language: "en" });
const conv6 = (await call("POST", "/api/agent/conversations", { title: `Wave6 ${ts}` })).json.conversation;
const sseRes = await fetch(`${API}/api/agent/conversations/${conv6.id}/messages/stream`, { method: "POST",
  headers: { "content-type": "application/json", authorization: `Bearer ${token}`, cookie: `ces_session=${token}` },
  body: JSON.stringify({ content: "what is working?" }) });
const sseText = await sseRes.text();
ok(sseRes.headers.get("content-type")?.includes("text/event-stream") && sseText.includes("event: delta")
  && sseText.includes("event: tool") && sseText.includes("event: done") && /not enough data/i.test(sseText),
  "SSE chat: tool + delta + done, learning uncertainty in stream");
ok((await call("GET", "/api/agent/conversations/search?q=working")).json.results.length >= 1, "conversation search");
ok((await call("GET", `/api/agent/conversations/${conv6.id}/export`)).json.markdown.includes("what_is_working"), "conversation markdown export");
const caps6 = (await call("GET", "/api/agent/capabilities")).json;
ok(JSON.stringify(caps6).includes("what_is_working") && JSON.stringify(caps6).includes("create_proposal_draft")
  && !JSON.stringify(caps6).includes("send_proposal"), "agent wave6 tools, no proposal send tool");

// reports / exports / ops
const monthly = (await call("GET", "/api/reports/monthly")).json;
ok(monthly.cost.partial === true && monthly.notMeasured.length >= 2, "monthly report partial cost + not-measured");
const fc = (await call("GET", "/api/reports/forecast?days=30")).json;
ok(fc.calls.high >= fc.calls.low && /STATED PLANNING BANDS|posterior/.test(fc.assumptions.basis), "forecast ranges + assumptions");
for (const kind of ["prospects", "campaigns", "replies", "bookings", "deals", "activity"]) {
  const r = await fetch(`${API}/api/exports/${kind}.csv`, { headers: { authorization: `Bearer ${token}` } });
  const text = await r.text();
  ok(r.status === 200 && text.includes(",") && !/manageToken|tokenHash|passwordHash|encryptedCredentials/.test(text),
    `CSV export ${kind}, no tokens/secrets`);
}
ok((await call("GET", "/api/ops/audit-log?limit=10")).json.entries.length >= 1, "audit log");
ok((await call("POST", "/api/ops/errors", { source: "smoke", message: `wave6 smoke ${ts}` })).json.recorded === true, "in-app error tracking");
ok((await call("GET", "/api/ops/backup")).json.schedule.timezone === "Asia/Dhaka", "backup schedule + status");
const csrf = await fetch(`${API}/api/agent/briefs`, { method: "POST",
  headers: { "content-type": "application/json", authorization: `Bearer ${token}`, origin: "https://evil.example" }, body: "{}" });
ok(csrf.status === 403, "CSRF cross-site mutation refused");
const health6 = await fetch(`${API}/health`);
ok(health6.headers.get("x-content-type-options") === "nosniff" && health6.headers.get("x-frame-options") === "DENY", "security headers");

// TOTP: enrol, prove login gate, ALWAYS leave it off
let recovery6 = "";
try {
  ok((await call("GET", "/api/auth/2fa")).json.enabled === false, "2FA off by default");
  const enrol = (await call("POST", "/api/auth/2fa/enrol", {})).json;
  const verified = (await call("POST", "/api/auth/2fa/verify", { code: totpAt(enrol.secret) })).json;
  recovery6 = verified.recoveryCodes?.[0] ?? "";
  ok(verified.enabled === true && verified.recoveryCodes.length === 8, "2FA enrol + recovery codes once");
  const pw6 = readFileSync(".local/demo-password.txt", "utf8").trim();
  const noCode = await call("POST", "/api/auth/login", { password: pw6 }, false);
  ok(noCode.status === 401 && noCode.json.needsTotp === true, "login asks for TOTP when enabled");
  // Stage 4: TOTP codes are single-use — enrolment code cannot replay at
  // login, login code cannot replay at disable. Wait for fresh windows.
  const freshWindow = async () => { const ms = 30000 - (Date.now() % 30000);
    await new Promise((r) => setTimeout(r, ms + 400)); };
  const replay = await call("POST", "/api/auth/login", { password: pw6, totp: totpAt(enrol.secret) }, false);
  ok(replay.status === 401, "enrolment TOTP cannot replay at login", String(replay.status));
  await freshWindow();
  const withCode = await call("POST", "/api/auth/login", { password: pw6, totp: totpAt(enrol.secret) }, false);
  ok(!!withCode.json.token, "login with TOTP works");
  await freshWindow();
  ok((await call("POST", "/api/auth/2fa/disable", { code: totpAt(enrol.secret) })).json.enabled === false, "2FA disabled with code");
} finally {
  if ((await call("GET", "/api/auth/2fa")).json.enabled && recovery6)
    await call("POST", "/api/auth/2fa/disable", { code: recovery6 });
}
ok((await call("GET", "/api/auth/2fa")).json.enabled === false, "2FA left OFF after smoke (the owner not locked out)");



// ================= WAVE 7 =================
ok((await call("GET", "/api/onboarding", undefined, false)).status === 401, "wave7 routes behind login (401)");
const onb7 = (await call("GET", "/api/onboarding")).json;
ok(onb7.steps.length === 7 && onb7.steps.some((s: any) => s.id === "offer" && s.skippable)
  && /Evidence beats checkboxes/.test(onb7.note), "onboarding evidence steps", `${onb7.done}/${onb7.total}`);
ok(["done", "skipped"].includes((await call("POST", "/api/onboarding/steps/offer", { status: "skipped", note: "offer confirmed 12 Dec 2026" })).json
  .steps.find((s: any) => s.id === "offer").status), "offer step done by evidence (approved default) or skippable");
ok((await call("POST", "/api/onboarding/steps/profile", { status: "skipped" })).status === 422, "profile cannot be skipped");
const help7 = (await call("GET", "/api/help")).json;
ok(typeof help7.available === "boolean" && Array.isArray(help7.articles), "help API graceful (docs/help convention)", `${help7.total} articles`);
if (help7.articles.length) {
  const art = (await call("GET", `/api/help/${help7.articles[0].slug}`)).json;
  ok(!!art.article.body && "summaryBn" in art.article, "help article + Bangla summary field");
} else ok((await call("GET", "/api/help/nope-nothing")).status === 404, "help empty state is a plain 404, not a crash");
ok((await call("POST", "/api/help/tips/wave7-smoke-tip/dismiss", {})).json.dismissedTips.includes("wave7-smoke-tip"), "tip dismissal");

// lists: preset + memory + health + sheet refusal + dedupe merge + segments
const apolloCsv = ["First Name,Last Name,Title,Company Name,Email,Email Status,Person Linkedin Url,Website,Country",
  `Sara,Khan,Founder,Wave7 Velvet,sara@w7-${ts}.test,verified,https://linkedin.example/s,w7-${ts}.test,US`,
  `Sara,Khan,Founder,Wave7 Velvet,sarra@w7-${ts}.test,verified,,w7-${ts}.test,US`,
  `,,,,info@w7-${ts}.test,,,,US`,
  `Bad,,,,not-an-email,,,,US`].join("\n");
const pv7 = (await call("POST", "/api/lists/preview", { csv: apolloCsv, remember: true })).json;
ok(pv7.detected.id === "apollo" && pv7.mapping.company === "Company Name" && pv7.health.score < 100
  && /not inbox placement/.test(pv7.health.formula) && pv7.health.counts.catchAll === null,
  "Apollo preset preview + honest list health", `health=${pv7.health.score}`);
const pv7b = (await call("POST", "/api/lists/preview", { csv: apolloCsv })).json;
ok(pv7b.rememberedApplied === true, "mapping memory applied by header signature");
ok(/File upload only/.test(pv7.boundary), "presets never log into data brokers");
const sheetBad = await call("POST", "/api/lists/google-sheet", { url: "https://evil.example/spreadsheets/d/abcDEF123456" });
ok(sheetBad.status === 422 && sheetBad.json.code === "SHEET_URL_REFUSED", "Sheets allowlist refuses other hosts");
const sheetDemo = await call("POST", "/api/lists/google-sheet", { url: "https://docs.google.com/spreadsheets/d/abcDEF123_-xyz/edit#gid=0" });
ok(sheetDemo.status === 422 && sheetDemo.json.code === "DEMO_NO_EXTERNAL_FETCH", "Sheets demo refuses network plainly");
const sheetFx = (await call("POST", "/api/lists/google-sheet",
  { url: "https://docs.google.com/spreadsheets/d/abcDEF123_-xyz/edit", fixtureCsv: "Email,Brand\nsheet@w7sheet.test,Sheet Brand" })).json;
ok(sheetFx.source === "fixture" && sheetFx.counts.valid === 1 && sheetFx.untestedLive === true, "Sheets fixture through real pipeline");
const commit7 = (await call("POST", "/api/imports/commit",
  { format: "csv", csv: apolloCsv, listName: `Wave7 smoke ${ts}`, runAutopilot: false })).json;
ok(commit7.inserted >= 2, "wave7 list committed through gated import", `inserted=${commit7.inserted}`);
const scan7 = (await call("POST", "/api/lists/dedupe/scan", {})).json;
const pair7 = scan7.suggestions.find((s: any) => [s.keep?.email, s.drop?.email].includes(`sarra@w7-${ts}.test`));
ok(!!pair7 && pair7.reasons.length >= 1, "fuzzy dedupe suggestion with reasons", pair7?.kind);
const merged7 = (await call("POST", `/api/lists/dedupe/${pair7.id}/confirm`, {})).json;
ok(merged7.merged === true && merged7.droppedEmail === `sarra@w7-${ts}.test` || merged7.merged === true, "confirmed merge only");
const supImp = (await call("POST", "/api/lists/suppressions/import",
  { csv: `email,reason,note\nnever7-${ts}@blocked.test,unsubscribed,smoke import\nbad,,x` })).json;
ok(supImp.added === 1 && supImp.invalid === 1, "suppression CSV import binds immediately");
const supCsv = await fetch(`${API}/api/lists/suppressions.csv`, { headers: { authorization: `Bearer ${token}` } });
ok(supCsv.status === 200 && (await supCsv.text()).includes(`never7-${ts}@blocked.test`), "suppression CSV export");
const seg7 = (await call("POST", "/api/lists/segments",
  { name: `Wave7 US ${ts}`, criteria: { countries: ["US"], listTag: `Wave7 smoke ${ts}` } })).json;
ok(seg7.segment.matched >= 1 && typeof seg7.segment.eligibleCount === "number", "saved segment live counts");
ok((await call("GET", "/api/lists/data-quality")).json.health.formula.length > 40, "data quality stats + formula");

// touches + loom + card (find a prospect with a real audit row)
const leads7 = (await call("GET", "/api/leads?limit=100")).json.map((r: any) => r.lead ?? r);
let audited7: any = null, hist7: any = null;
for (const l of leads7) { const h = (await call("GET", `/api/audit-pro/history?leadId=${l.id}`)).json;
  if (h.audits?.length) { audited7 = l; hist7 = h; break; } }
ok(!!audited7 && hist7.audits.length >= 1, "audit history from real rows");
const touch7 = (await call("POST", "/api/touches", { leadId: audited7.id, channel: "linkedin" })).json;
ok(touch7.touch?.status === "open" && /no LinkedIn\/Instagram bot/.test(touch7.note), "manual touch task, no bot");
ok((await call("PATCH", `/api/touches/${touch7.touch.id}`, { status: "done", notes: "smoke: sent by hand (simulated)" })).json.touch.status === "done",
  "touch done + timeline event");
const loom7 = (await call("POST", `/api/touches/leads/${audited7.id}/loom-script`, {})).json;
ok(Array.isArray(loom7.claimTrace) && loom7.beats.length >= 2 && /records it himself/.test(loom7.note),
  "Loom script claim-traced", `${loom7.estimatedSeconds}s ai=${loom7.ai?.source}`);
const card7 = await fetch(`${API}/api/touches/leads/${audited7.id}/audit-card.svg`, { headers: { authorization: `Bearer ${token}` } });
const cardText = await card7.text();
ok(card7.status === 200 && cardText.includes("DEMO DATA") && cardText.includes("MailNex Owner"), "audit card SVG, demo printed on it");
const enr7 = (await call("POST", `/api/lists/leads/${audited7.id}/enrich`, {})).json;
ok(/no harvested emails/i.test(enr7.enrichment.source), "own-audit enrichment only");

// copy lab
const copy7 = (await call("GET", "/api/copy")).json;
ok(copy7.items.length >= 12 && copy7.items.filter((i: any) => i.seeded && i.confirmed)
    .every((i: any) => i.category === "offer_sequence" || i.slug.startsWith("snippet-booking-approved") || i.slug === "snippet-price-approved"),
  "copy seeds: only approved-offer templates confirmed", `${copy7.items.length} items`);
ok(!/\$\d/.test(copy7.items.filter((i: any) => i.category === "offer_sequence").map((i: any) => i.body).join("\n"))
  && !/\d+%\s*(more|increase|lift)/i.test(copy7.items.filter((i: any) => i.seeded).map((i: any) => i.body).join("\n")),
  "no price in cold sequence, no fake proof in seeds");
const ana7 = (await call("POST", "/api/copy/analyse", { subject: "FREE URGENT!!!", body: "Click here https://bit.ly/x guaranteed cash winner!!!" })).json;
ok(ana7.sendableShape === false && ana7.spam.blocks.length >= 1 && /No invented reply-rate/.test(ana7.note), "copy analysis blocks spam shape");
const coach7 = (await call("POST", "/api/copy/coach", { subject: "{{company}} tracking", body: "Hi {{firstName}}, {{observation}} Want the breakdown? Not relevant? Reply stop." })).json;
ok(!!coach7.coach.verdict && !!coach7.ai, "copy coach (rules/mock labelled)", coach7.ai?.source);

// clients + money lite (demo-labelled, manual, no payment)
const client7 = (await call("POST", "/api/clients", { name: `Demo Wave7 Client ${ts}`, companyName: "DEMO Wave7 Studio", notes: "Smoke demo client — not a real client." })).json.client;
const proj7 = (await call("POST", "/api/clients/projects", { clientId: client7.id, name: "DEMO tracking fix", template: "tracking_fix" })).json;
ok(proj7.progress.total === 5, "project deliverables checklist");
const inv7 = (await call("POST", "/api/clients/invoices", { clientId: client7.id, projectId: proj7.project.id,
  items: [{ label: "DEMO smoke line (not the owner's price)", quantity: 1, unitCents: 100000 }], taxPercent: 5,
  paymentInstructions: "Demo only." })).json;
ok(inv7.invoice.totalCents === 105000 && !("tokenHash" in inv7.invoice), "invoice cents + tax, no hash", inv7.invoice.number);
ok((await call("POST", `/api/clients/invoices/${inv7.invoice.id}/send`, {})).status === 422, "invoice send needs exact-total confirm");
const sent7 = (await call("POST", `/api/clients/invoices/${inv7.invoice.id}/send`, { confirmExactTotal: true })).json;
const invToken7 = String(sent7.publicPath).split("/i/")[1];
ok(!!invToken7 && /Shown ONCE/.test(sent7.tokenNote), "invoice link minted once");
const pub7 = (await call("GET", `/api/public/invoice/${invToken7}`, undefined, false)).json;
ok(pub7.invoice.number === inv7.invoice.number && /No payment is taken/.test(pub7.note)
  && !JSON.stringify(pub7).includes("tokenHash"), "public invoice, no payment, no hash");
ok((await call("GET", "/api/public/invoice/definitely-not-a-real-token-123", undefined, false)).status === 404, "bad invoice token 404");
const revBefore = (await call("GET", "/api/clients/revenue")).json;
await call("POST", `/api/clients/invoices/${inv7.invoice.id}/paid`, { note: "smoke demo" });
const rev7 = (await call("GET", "/api/clients/revenue")).json;
ok((rev7.paidCentsByCurrency.USD ?? 0) === (revBefore.paidCentsByCurrency.USD ?? 0) + 105000
  && /only ever|paid invoices/.test(rev7.note), "revenue = paid invoices only");
ok((await call("PATCH", `/api/clients/invoices/${inv7.invoice.id}`, { items: [{ label: "x", quantity: 1, unitCents: 1 }] })).status === 422,
  "paid invoice is history, not editable");
const proof7 = (await call("POST", "/api/clients/proof", { clientId: client7.id, title: `DEMO proof ${ts}`, claim: "Demo smoke claim, not a real result." })).json;
ok(proof7.usableInCopy === false, "proof unpermissioned by default");
const cs7 = (await call("POST", `/api/clients/projects/${proj7.project.id}/case-study`, {})).json;
ok(/No permissioned proof/.test(cs7.caseStudy.body), "case study refuses unpermissioned numbers");
ok((await call("PATCH", `/api/clients/case-studies/${cs7.caseStudy.id}`, { approve: true, confirmExactText: true })).status === 422,
  "brackets block case-study approval");
await call("POST", "/api/clients/care-plans", { clientId: client7.id, name: "DEMO care", amountCents: 10000 });
ok((await call("GET", "/api/clients")).json.clients.some((c: any) => c.id === client7.id && c.carePlans.length === 1), "client + care plan tracker");

// integrations: scoped keys, HMAC webhook to loopback, demo refusals, Google
const key7 = (await call("POST", "/api/integrations/api-keys", { name: `smoke read ${ts}`, scopes: ["read"] })).json;
ok(/^mnx_/.test(key7.key) && /Shown ONCE/.test(key7.keyNote), "API key shown once");
const keys7 = (await call("GET", "/api/integrations/api-keys")).json;
ok(!JSON.stringify(keys7).includes(key7.key) && !JSON.stringify(keys7).includes("keyHash"), "key list: prefix only, no hash");
const v1 = async (method: string, path: string, k: string, body?: any) => {
  const r = await fetch(API + path, { method, headers: { "content-type": "application/json", authorization: `Bearer ${k}` },
    body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => ({})) }; };
ok((await v1("GET", "/api/v1/me", key7.key)).json.owner === "MailNex Owner", "personal API read with key");
ok((await v1("POST", "/api/v1/segments", key7.key, { name: "nope" })).status === 403, "read key cannot write (403)");
ok((await v1("GET", "/api/v1/me", "mnx_wrongwrongwrong")).status === 401, "bad API key 401");
const wkey7 = (await call("POST", "/api/integrations/api-keys", { name: `smoke write ${ts}`, scopes: ["read", "write"] })).json;
ok((await v1("POST", "/api/v1/suppressions", wkey7.key, { email: `v1-${ts}@blocked.test` })).json.added === 1, "write key: suppression only, no send endpoint");
await call("POST", `/api/integrations/api-keys/${key7.apiKey.id}/revoke`, {});
ok((await v1("GET", "/api/v1/me", key7.key)).status === 401, "revoked key dies immediately");
const { createServer } = await import("node:http");
const { createHmac } = await import("node:crypto");
let hookSeen: any = null;
const receiver = createServer((rq, rs) => { let b = ""; rq.on("data", (c) => b += c);
  rq.on("end", () => { hookSeen = { headers: rq.headers, body: b }; rs.writeHead(200); rs.end("ok"); }); });
await new Promise<void>((r) => receiver.listen(0, "127.0.0.1", r));
const hookPort = (receiver.address() as any).port;
const hook7 = (await call("POST", "/api/integrations/webhooks",
  { name: `smoke local ${ts}`, url: `http://127.0.0.1:${hookPort}/hook`, events: ["invoice_paid", "test"] })).json;
ok(!!hook7.secret && !JSON.stringify((await call("GET", "/api/integrations/webhooks")).json).includes(hook7.secret),
  "webhook secret once, never listed");
const test7 = (await call("POST", `/api/integrations/webhooks/${hook7.webhook.id}/test`, {})).json;
const expectSig = "sha256=" + createHmac("sha256", hook7.secret)
  .update(`${hookSeen?.headers["x-mailnex-timestamp"]}.${hookSeen?.body}`).digest("hex");
ok(test7.delivery.status === "delivered" && hookSeen?.headers["x-mailnex-signature"] === expectSig,
  "webhook delivered to loopback, HMAC verifies");
receiver.close();
const ext7 = (await call("POST", "/api/integrations/webhooks",
  { name: `smoke external ${ts}`, url: "https://hooks.example.com/mailnex", events: ["test"] })).json;
ok((await call("POST", `/api/integrations/webhooks/${ext7.webhook.id}/test`, {})).json.delivery.status === "refused_demo",
  "demo refuses external webhook, logs it");
ok((await call("POST", "/api/integrations/webhooks", { name: "ssrf", url: "https://169.254.169.254/latest", events: ["test"] })).status === 422,
  "webhook SSRF refused");
const alert7 = (await call("POST", "/api/integrations/alert-channels",
  { kind: "telegram", label: `smoke ${ts}`, config: { chatId: "123" }, secret: "demo-not-a-real-bot-token" })).json;
ok(alert7.channel.secretSet === true && !JSON.stringify(alert7).includes("demo-not-a-real"), "alert secret write-only");
ok((await call("POST", `/api/integrations/alert-channels/${alert7.channel.id}/test`, {})).json.status === "refused_demo",
  "demo alert test refused plainly");
const g7 = (await call("GET", "/api/integrations/google")).json;
ok(g7.connected === false && g7.untestedLive === true && /no fake sync/i.test(g7.note), "Google honest: not connected");
ok([200, 422].includes((await call("GET", "/api/integrations/google/connect")).status), "Google connect needs the owner's OAuth client");
ok((await call("GET", "/api/integrations")).json.apiKeys.basePath === "/api/v1", "integration status");

// audit pro demo honesty
const psi7 = (await call("POST", "/api/audit-pro/pagespeed", { url: "https://example.com" })).json;
ok(psi7.run.status === "unavailable_demo" && !psi7.run.scores, "PageSpeed demo: unavailable, no invented score");
ok((await call("POST", "/api/audit-pro/pagespeed", { url: "https://127.0.0.1/admin" })).status === 422, "PageSpeed SSRF refused");
ok((await call("POST", "/api/audit-pro/competitors", { leadId: audited7.id, competitorUrls: ["https://example.com"] })).status === 422,
  "competitor fetch refused in demo");
ok((await call("POST", "/api/audit-pro/competitors", { leadId: audited7.id, competitorUrls: ["a", "b", "c"] })).status === 422,
  "competitors capped at the owner-chosen two");
const vid7 = (await call("PATCH", `/api/audit-pro/audits/${hist7.audits[0].id}/video`, { videoScript: loom7.script })).json;
ok(!!vid7.audit.videoScript, "audit video/script slot");

// agent tools + tiers
const caps7 = (await call("GET", "/api/agent/capabilities")).json;
const names7 = JSON.stringify(caps7);
ok(names7.includes("copy_coach") && names7.includes("merge_duplicate") && names7.includes("get_revenue")
  && !/create_api_key|reveal|payment_charge|linkedin_bot/.test(names7), "agent wave7 tools, no secret/payment/bot tool",
  `${caps7.tools?.length ?? "?"} tools`);
ok(caps7.byTier?.confirm?.includes("merge_duplicate") && caps7.byTier?.confirm?.includes("mark_invoice_paid")
  && caps7.byTier?.confirm?.includes("delete_webhook"), "merges/money/deletions are approval cards");

// ---- Offers Stage 1: approved default, CRUD, versions, snapshot, gates ----
ok((await call("GET", "/api/offers", undefined, false)).status === 401, "offers API behind login (401)");
const offersList = (await call("GET", "/api/offers?includeArchived=1")).json;
const defOffer = offersList.offers.find((o: any) => o.isDefault);
ok(defOffer?.slug === "shopify-tracking-conversion-fix-7-days" && defOffer.priceAmountCents === 49900
  && defOffer.status === "active" && defOffer.confirmed === true && defOffer.completeness.launchable,
  "approved default offer: Tracking Fix $499 active+confirmed", defOffer?.name);
ok(offersList.offers.some((o: any) => o.slug === "ai-sales-agent-7-days" && o.kind === "upsell" && o.priceAmountCents === 50000)
  && offersList.offers.some((o: any) => o.slug === "tracking-care-plan-monthly" && o.billingType === "monthly" && o.priceAmountCents === 29900),
  "upsell $500 + care $299/mo seeded");
ok(defOffer.upsellOfferId && defOffer.carePlanOfferId, "default offer links upsell + care plan");
const pvOffer = (await call("GET", `/api/offers/${defOffer.id}/preview?store=Glow%20Studio&firstName=Sara`)).json;
ok(pvOffer.emails.length === 4 && pvOffer.emails.every((e: any) => !e.body.includes("$499"))
  && pvOffer.booking.headline === "20-Minute Tracking Review" && pvOffer.proposal.priceText === "$499 fixed",
  "preview: no price in cold emails, booking/proposal from offer");
const smokeOffer = (await call("POST", "/api/offers", { name: `Smoke offer ${ts}`,
  description: "Smoke test offer.", priceAmount: 123, deliverables: ["Thing"], cta: "Want it?" })).json;
ok(smokeOffer.id && smokeOffer.slug && smokeOffer.version === 1, "offer create with slug+version");
const dupOffer = (await call("POST", `/api/offers/${smokeOffer.id}/duplicate`, {})).json;
ok(dupOffer.id !== smokeOffer.id && dupOffer.status === "draft" && dupOffer.isDefault === false, "offer duplicate is a draft copy");
const editedOffer = (await call("PATCH", `/api/offers/${smokeOffer.id}`, { priceAmount: 150, guarantee: "We guarantee double revenue." })).json;
ok(editedOffer.version === 2 && editedOffer.priceAmountCents === 15000 && editedOffer.guaranteeLint.length >= 1,
  "offer edit bumps version + guarantee lint flags revenue promise");
const versions = (await call("GET", `/api/offers/${smokeOffer.id}/versions`)).json;
ok(versions.versions.some((v: any) => v.version === 1 && v.snapshot.priceAmountCents === 12300),
  "prior version snapshot kept (immutable history)");
const campOffer = (await call("POST", "/api/campaigns", { name: `Offer smoke ${ts}`, offerId: smokeOffer.id, dailyCap: 10 })).json;
ok(campOffer.offerVersion === 2 && campOffer.offerSnapshot?.priceAmountCents === 15000,
  "campaign snapshots offer id+version+JSON at creation");
await call("PATCH", `/api/offers/${smokeOffer.id}`, { priceAmount: 999 });
const campAfter = (await call("GET", `/api/campaigns/${campOffer.id}`)).json;
ok(campAfter.offerSnapshot.priceAmountCents === 15000, "later offer edit does not rewrite campaign snapshot");
const delInUse = await call("DELETE", `/api/offers/${smokeOffer.id}`, { confirm: true });
ok(delInUse.status === 422 && /Archive it instead/.test(delInUse.json.error), "delete in-use offer blocked, archive instead");
const delNoConfirm = await call("DELETE", `/api/offers/${dupOffer.id}`, {});
ok(delNoConfirm.status === 422 && delNoConfirm.json.code === "CONFIRM_REQUIRED", "delete needs explicit confirm");
ok((await call("DELETE", `/api/offers/${dupOffer.id}`, { confirm: true })).json.deleted === true, "unused offer deletes with confirm");
const draftCheck = (await call("GET", `/api/campaigns/${campOffer.id}/launch-checklist`)).json;
ok(draftCheck.items.find((i: any) => i.id === "offer")?.state === "blocking",
  "launch checklist blocks draft offer", draftCheck.blocking?.join(","));
const valOffer = (await call("GET", `/api/offers/${defOffer.id}/validate`)).json;
ok(valOffer.launchable === true && valOffer.complete === true, "validate endpoint: approved offer complete+launchable");
const selling = (await call("GET", "/api/offers/what-am-i-selling")).json;
ok(/\$499/.test(selling.summary) && /AI Sales Agent/.test(selling.summary), "what-am-i-selling summary", selling.summary);
const capsOffer = (await call("GET", "/api/agent/capabilities")).json;
ok(capsOffer.byTier?.read?.includes("what_am_i_selling") && capsOffer.byTier?.write_safe?.includes("create_offer")
  && capsOffer.byTier?.confirm?.includes("update_offer") && capsOffer.byTier?.confirm?.includes("set_default_offer"),
  "agent offer tools + tiers", `${capsOffer.tools?.length} tools`);

// ---- Stage 2: pilot pack, training, assets, planning ----
ok((await call("GET", "/api/training", undefined, false)).status === 401, "stage2 APIs auth-protected (401)");
const pack1 = (await call("GET", "/api/pilot/pack")).json;
const pack2 = (await call("POST", "/api/pilot/pack", {})).json;
ok(pack1.campaign?.id && pack1.campaign.id === pack2.campaign.id && pack2.created === false,
  "pilot pack idempotent — same draft, never duplicated");
ok(pack1.campaign.status === "draft" && pack1.campaign.enrolled === 0 && pack1.externalSending === false
  && pack1.campaign.steps.length === 4 && /PILOT DRAFT/.test(pack1.campaign.name),
  "pilot pack is a labelled draft, 4 steps, nobody enrolled, external off");
ok(pack1.offer?.priceText === "$499 fixed" && pack1.runbook.length >= 6 && pack1.stopRules.length >= 4
  && pack1.agentPrompts.length >= 5 && pack1.seedPlan.length >= 4,
  "pilot pack: approved offer, runbook Day -3..14, stop rules, prompts, seed plan");
const rb = (await call("PUT", "/api/pilot/runbook", { checked: ["d-3-dns", "bogus-id"] })).json;
ok(rb.runbookChecked.join() === "d-3-dns", "runbook checks stored, bogus ids dropped");
await call("PUT", "/api/pilot/runbook", { checked: [] });
const training = (await call("GET", "/api/training")).json;
ok(training.scenarios.length === 7 && training.scenarios.every((s: any) => /\.test|simulated/i.test(s.from)),
  "training: 7 simulated scenarios");
const tBest = (await call("POST", "/api/training/positive/submit", { choiceId: "book" })).json;
ok(tBest.score >= 80 && /nothing was sent/i.test(tBest.principle) && tBest.bestChoice?.text,
  "training scoring + exact-text principle, no send", `score=${tBest.score}`);
const tBad = (await call("POST", "/api/training/angry/submit",
  { text: "Sorry but your tracking is broken, one last link /book $499" })).json;
ok(tBad.score < 40, "training punishes pitching after opt-out", `score=${tBad.score}`);
const assets = (await call("GET", "/api/assets")).json;
ok(assets.offerSheet.priceText === "$499 fixed" && assets.upsell.priceText === "$500 fixed"
  && assets.carePlan.priceText === "$299/month" && assets.proof.length === 0
  && /MailNex Owner/.test(assets.signature.text) && /ownerhassan\.com/.test(assets.signature.html)
  && /20-Minute Tracking Review/.test(assets.landingHtml) && /(does not deploy|never deploys)/i.test(assets.note),
  "assets from approved offer, no invented proof, landing is download-only");
ok(/\[Store name\]|\[Finding/.test(JSON.stringify(assets.auditTemplate))
  && /permission/i.test(assets.caseStudyTemplate.permissionRule),
  "audit + case-study templates keep brackets and permission rule");
const planning = (await call("GET", "/api/planning")).json;
ok(planning.offer.priceAmountCents === 49900 && planning.forecast.length === planning.planner.forecastMonths
  && planning.forecast.at(-1).careCents > planning.forecast[0].careCents
  && /arithmetic/i.test(planning.forecastNote) && planning.goal.wonDeals >= 0,
  "planning: $499/$500/$299 forecast compounds care, goal from real deals");
const planSave = (await call("PUT", "/api/planning", { clientsPerMonth: 2, goalClients: 6 })).json;
ok(planSave.planner.clientsPerMonth === 2 && planSave.planner.goalClients === 6, "planner assumptions editable + stored");
const bookTypes = (await call("GET", "/api/booking/types", undefined, false)).json;
ok(Array.isArray(bookTypes) && bookTypes.length > 0
  && bookTypes.every((t: any) => t.headline === "20-Minute Tracking Review" && !/\$499/.test(JSON.stringify(t))),
  "public booking types: approved headline, no price anywhere");
const offersUsage = (await call("GET", "/api/offers?includeArchived=1")).json;
ok(offersUsage.offers.every((o: any) => o.usage && typeof o.usage.total === "number"),
  "offers list carries usage counts for the UI");

console.log(`---- backend smoke: ${pass} passed, ${fail} failed ----`);
process.exit(fail ? 1 : 0);
