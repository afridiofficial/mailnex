// Wave 2: health state machine, rules floors, undo, sweeper, audit depth, IMAP fixtures.
import test from "node:test";
import assert from "node:assert/strict";
import { costPerCall, nextMailboxState, planSweep, planUndo, weeklyReportDraft } from "../packages/core/src/ops.ts";
import { validateRules, RULE_FLOORS } from "../packages/core/src/rules.ts";
import { analyzeProductsJson, auditPdpHtml, fetchProductsJson, mergeAuditDepth, speedBasics } from "../packages/core/src/audit-depth.ts";
import { auditHtml } from "../packages/core/src/audit.ts";
import { parseRawEmail, processSyncBatch, stripQuoted, syncRange, testImapConnection } from "../packages/email/src/imap.ts";

const NOW = new Date("2026-12-15T15:00:00Z");
const dns = { spfOk: true, dkimOk: true, dmarcOk: true, mxOk: true };

test("health state machine: rest, burn is final, disconnected needs reconnect, rest returns to warming", () => {
  assert.equal(nextMailboxState({ status: "healthy", ...dns, sent30d: 200, bounces30d: 2, now: NOW }).to, "healthy");
  const bouncy = nextMailboxState({ status: "healthy", ...dns, sent30d: 100, bounces30d: 6, now: NOW });
  assert.equal(bouncy.to, "resting"); assert.ok(bouncy.restedUntil && +bouncy.restedUntil > +NOW + 6 * 86400e3);
  assert.equal(nextMailboxState({ status: "burned", ...dns, sent30d: 500, bounces30d: 0, now: NOW }).to, "burned", "perfect score cannot un-burn");
  assert.equal(nextMailboxState({ status: "healthy", ...dns, authFailed: true, now: NOW }).to, "disconnected");
  assert.equal(nextMailboxState({ status: "disconnected", ...dns, sent30d: 200, now: NOW }).to, "disconnected");
  assert.equal(nextMailboxState({ status: "healthy", ...dns, complaints7d: 2, complaints30d: 2, sent30d: 200, now: NOW }).to, "burned");
  const back = nextMailboxState({ status: "resting", ...dns, sent30d: 30, bounces30d: 0, restedUntil: new Date(+NOW - 86400e3), now: NOW });
  assert.equal(back.to, "warming", "never straight back to healthy"); assert.ok(back.capCeiling <= 15);
  assert.equal(nextMailboxState({ status: "resting", ...dns, restedUntil: new Date(+NOW + 86400e3), now: NOW }).to, "resting");
  assert.equal(nextMailboxState({ status: "warming", ...dns, warmingDays: 20, sent30d: 150, bounces30d: 1, now: NOW }).to, "healthy");
  const demo = nextMailboxState({ status: "healthy", demo: true, now: NOW });
  assert.equal(demo.to, "healthy"); assert.match(demo.message, /Demo/);
  assert.equal(nextMailboxState({ status: "healthy", sent30d: 5, now: NOW }).to, "resting", "no DNS at all rests a real mailbox");
});

test("rules floors cannot loosen, only tighten", () => {
  for (const [key, f] of Object.entries(RULE_FLOORS)) {
    if (f.max != null) {
      const v = validateRules({ [key]: f.max * 10 + 1 });
      assert.equal(v.ok, false, key); assert.equal(v.effective[key], f.default, `${key} keeps the safe default`);
    }
  }
  assert.equal(validateRules({ daily_cap_per_mailbox: 10 }).effective.daily_cap_per_mailbox, 10, "tightening works");
  assert.equal(validateRules({ campaign_bounce_pause: 0.5 }).ok, false, "50% bounces is not a setting");
  assert.equal(validateRules({ made_up_rule: 1 }).ok, false);
});

test("undo: reversible only, suppressions/sent/burned/won protected", () => {
  assert.ok(planUndo({ action: "mailbox.rested", data: { mailboxId: "m", previous: "healthy", to: "resting" }, createdAt: NOW }, NOW).ok);
  assert.equal(planUndo({ action: "mailbox.health_changed", data: { previous: "healthy", to: "burned" }, createdAt: NOW }, NOW).code, "BURNED_IS_FINAL");
  assert.equal(planUndo({ action: "suppression.added", createdAt: NOW }, NOW).code, "SUPPRESSION_IMMUTABLE");
  assert.equal(planUndo({ action: "message.sent_local", createdAt: NOW }, NOW).code, "ALREADY_SENT");
  assert.equal(planUndo({ action: "deal.stage_changed", data: { previous: "call_booked", to: "won" }, createdAt: NOW }, NOW).ok, false);
  assert.ok(planUndo({ action: "campaign.paused_by_rule", data: { campaignId: "c", previous: "active" }, createdAt: NOW }, NOW).ok);
  assert.equal(planUndo({ action: "draft.rejected", data: { draftId: "d" }, createdAt: new Date(+NOW - 30 * 86400e3) }, NOW).code, "TOO_OLD");
  assert.equal(planUndo({ action: "draft.rejected", data: { draftId: "d" }, createdAt: NOW, undoneAt: NOW }, NOW).code, "ALREADY_UNDONE");
});

test("sweeper: re-dispatch, reminder repair, no auto-resend, heartbeat", () => {
  const actions = planSweep({ now: NOW,
    outboxUndispatched: [{ id: "o1", createdAt: new Date(+NOW - 10 * 60e3), queue: "sender", dedupeKey: "k" },
      { id: "o2", createdAt: NOW, queue: "sender", dedupeKey: "k2" }],
    bookingsUpcoming: [{ id: "b1", startsAt: new Date(+NOW + 2 * 86400e3), status: "confirmed", reminderKinds: ["24h"] }],
    remindersDue: [{ id: "r1", dueAt: new Date(+NOW - 60e3), bookingStatus: "cancelled" },
      { id: "r2", dueAt: new Date(+NOW - 60e3), bookingStatus: "confirmed", startsAt: new Date(+NOW + 3600e3) }],
    queuedMessages: [{ id: "m1", createdAt: new Date(+NOW - 90 * 60e3), status: "queued" }],
    enrollmentsStuck: [{ id: "e1", nextSendAt: null, status: "active" }],
    workerHeartbeatAt: new Date(+NOW - 20 * 60e3), deadLetters24h: 7 });
  const kinds = actions.map((a) => a.kind);
  for (const k of ["outbox_redispatch", "reminder_create", "reminder_cancel", "reminder_send", "message_stuck_task", "enrollment_reschedule", "worker_heartbeat_stale", "dead_letters_alert"])
    assert.ok(kinds.includes(k), k);
  assert.equal(kinds.filter((k) => k === "outbox_redispatch").length, 1, "fresh outbox rows left alone");
  assert.match(actions.find((a) => a.kind === "message_stuck_task")!.message, /NOT auto-resent/);
});

test("cost per call carries sample size; weekly draft is honest demo wording", () => {
  assert.equal(costPerCall({ spendUsd: 50, bookedCalls: 0, prospectsSent: 90 }).costPerBookedCallUsd, null);
  const small = costPerCall({ spendUsd: 50, bookedCalls: 2, prospectsSent: 90 });
  assert.equal(small.costPerBookedCallUsd, 25); assert.equal(small.sampleSize.enoughToDecide, false);
  assert.match(small.note, /weather report/);
  assert.equal(costPerCall({ spendUsd: 50, bookedCalls: 5, prospectsSent: 400 }).sampleSize.enoughToDecide, true);
  const w = weeklyReportDraft({ sent: 10, replies: 1, positive: 1, booked: 1, won: 0, bounces: 0, unsubscribes: 0, reviewQueue: 2, spendUsd: 0, demo: true });
  assert.match(w.body, /DEMO numbers/); assert.equal(w.draft, true);
});

const PRODUCTS = { products: [
  { title: "Serum", handle: "serum", vendor: "Glow", product_type: "Skincare", published_at: "2026-12-01T00:00:00Z",
    body_html: "<p>" + "word ".repeat(60) + "</p>", images: [{ src: "a.jpg" }],
    variants: [{ price: "48.00", available: true }, { price: "72.00", available: false }] },
  { title: "Cream", handle: "cream", vendor: "Glow", product_type: "Skincare", published_at: "2026-11-01T00:00:00Z",
    body_html: "<p>Nice cream.</p>", images: [], variants: [{ price: "32.00", available: false }] },
  { title: "Oil", handle: "oil", vendor: "Glow", product_type: "Skincare", published_at: "2026-10-01T00:00:00Z",
    body_html: "<p>" + "word ".repeat(40) + "</p>", images: [{ src: "b.jpg" }], variants: [{ price: "120.00", available: true }] },
] };

test("audit depth: products.json catalogue signals with evidence", () => {
  const c = analyzeProductsJson(PRODUCTS, { now: NOW });
  assert.equal(c.productCount, 3); assert.equal(c.variantCount, 4);
  assert.equal(c.priceMin, 32); assert.equal(c.priceMax, 120); assert.equal(c.soldOutShare, 0.5);
  assert.ok(c.observations.every((o) => o.evidence.length > 10 && o.confidence > 0));
  assert.equal(c.observations.find((o) => o.id === "catalog.sold_out_share")?.observed, true);
  assert.match(c.observations.find((o) => o.id === "catalog.recent_activity")!.evidence, /actively trading/);
  assert.equal(analyzeProductsJson({}).productCount, 0, "empty feed claims nothing");
  assert.equal(analyzeProductsJson(null).priceMedian, null);
});

test("audit depth: PDP signals, honest absence, merge, speed basics labelled", () => {
  const bare = auditPdpHtml(`<html><body><h1>Serum</h1><form action="/cart/add"><button>Add to cart</button></form>
    <span>$48.00</span><img src="a.jpg"><img src="b.jpg"></body></html>`, "https://glow.test/products/serum");
  assert.equal(bare.observations.find((o) => o.id === "pdp.add_to_cart")?.observed, true);
  assert.equal(bare.observations.find((o) => o.id === "pdp.product_schema")?.observed, false);
  assert.ok(bare.painPointIds.includes("pp.pdp_no_product_schema"));
  for (const p of bare.painPoints) assert.match(p, /could not observe|Most product images/, "absence is never asserted as fact");
  const rich = auditPdpHtml(`<script type="application/ld+json">{"@type":"Product","aggregateRating":{}}</script>
    <form action="/cart/add">Add to cart $48</form><p>Free shipping, 30-day returns</p>
    <img src="a.jpg" alt="Serum bottle"><script>fbq('track','ViewContent')</script>`, "https://glow.test/products/serum");
  assert.equal(rich.observations.find((o) => o.id === "pdp.product_schema")?.observed, true);
  assert.equal(rich.observations.find((o) => o.id === "pdp.shipping_returns")?.observed, true);
  const base = auditHtml(`<script src="https://cdn.shopify.com/x.js"></script><meta name="viewport" content="x">` + "x".repeat(600), "https://glow.test/");
  const merged = mergeAuditDepth(base, { catalogue: analyzeProductsJson(PRODUCTS, { now: NOW }), pdp: bare,
    speed: speedBasics({ responseMs: 2400, htmlBytes: 900_000, scripts: 60, images: 40, headers: { "content-encoding": "br" } }) });
  assert.ok(merged.observations.length > base.observations.length + 8);
  assert.match(merged.observations.find((o) => o.id === "speed.response_ms")!.evidence, /not a lab speed test/);
  assert.equal(new Set(merged.observations.map((o) => o.id)).size, merged.observations.length, "no duplicate observation ids");
});

test("audit depth: SSRF guards refuse private/reserved/http before any fetch", async () => {
  await assert.rejects(fetchProductsJson("https://127.0.0.1"), /private/);
  await assert.rejects(fetchProductsJson("https://169.254.169.254"), /private/);
  await assert.rejects(fetchProductsJson("https://store.test"), /private|reserved/);
  await assert.rejects(fetchProductsJson("http://example.com"), /https/);
});

const RAW = [
  "From: Sarah Khan <sarah@glow.test>", "To: owner@outreach-demo.test",
  "Subject: Re: tracking gap on Glow", "Message-ID: <reply-1@glow.test>",
  "In-Reply-To: <abc@outreach-demo.test>", "References: <abc@outreach-demo.test>",
  "Date: Tue, 15 Dec 2026 15:00:00 +0000", "MIME-Version: 1.0",
  'Content-Type: multipart/mixed; boundary="B1"', "",
  "--B1", 'Content-Type: text/plain; charset="utf-8"', "Content-Transfer-Encoding: quoted-printable", "",
  "This is interesting =E2=80=94 can you send the findings?", "Happy to have a call Thursday.", "",
  "On Mon, 14 Dec 2026, the owner wrote:", "> I could not observe server-side signals...", "",
  "--B1", 'Content-Type: application/pdf; name="deck.pdf"', 'Content-Disposition: attachment; filename="deck.pdf"', "",
  "JVBERi0xLjQ=", "--B1--", "",
].join("\r\n");

test("IMAP fixtures: parse, quoted strip, attachments names only, dedupe/UIDVALIDITY", () => {
  const m = parseRawEmail(RAW, { folder: "INBOX", uid: 101 });
  assert.equal(m.from, "sarah@glow.test"); assert.equal(m.rfcMessageId, "reply-1@glow.test");
  assert.equal(m.inReplyTo, "abc@outreach-demo.test");
  assert.match(m.bodyText, /send the findings/);
  assert.doesNotMatch(m.bodyText, /could not observe/, "quoted history stripped before classification");
  assert.deepEqual(m.attachments.map((a) => a.filename), ["deck.pdf"]);
  assert.equal(stripQuoted("Yes please.\n\n> old\nSent from my iPhone"), "Yes please.");
  const own = { ...m, uid: 102, from: "owner@outreach-demo.test", rfcMessageId: "own-1" };
  const dupe = { ...m, uid: 103 };
  const batch = processSyncBatch({ folder: "INBOX", uidValidity: 7, messages: [m, own, dupe],
    state: { INBOX: { uidValidity: 7, lastUid: 100 } }, ownEmails: ["owner@outreach-demo.test"] });
  assert.equal(batch.fresh.length, 1); assert.equal(batch.state.INBOX.lastUid, 103);
  assert.deepEqual(batch.skipped.map((s) => s.reason).sort(), ["already synced (Message-ID)", "own message"]);
  const rebuilt = processSyncBatch({ folder: "INBOX", uidValidity: 9, messages: [{ ...m, uid: 3 }],
    state: { INBOX: { uidValidity: 7, lastUid: 500 } }, seenMessageIds: [] });
  assert.deepEqual(rebuilt.resyncFolders, ["INBOX"]); assert.equal(rebuilt.fresh.length, 1, "rebuilt folder resyncs instead of skipping everything");
  assert.equal(syncRange({ uidValidity: 7, lastUid: 100 }, 7, NOW).kind, "uid");
  assert.equal(syncRange(undefined, 7, NOW).kind, "since");
  assert.match((syncRange({ uidValidity: 7, lastUid: 100 }, 9, NOW) as any).reason, /UIDVALIDITY/);
});

test("IMAP connection test refuses in demo and contacts nothing", async () => {
  const before = { ...process.env };
  try {
    delete process.env.SENDING_MODE; delete process.env.EXTERNAL_SENDING_ENABLED;
    const r = await testImapConnection({ preset: "google", username: "a@b.com", password: "x" });
    assert.equal(r.ok, false); assert.match(r.detail, /demo|Mailpit/i); assert.equal(r.untestedLive, true);
    process.env.SENDING_MODE = "pilot"; process.env.EXTERNAL_SENDING_ENABLED = "true";
    const noCreds = await testImapConnection({ username: "a@b.com" });
    assert.equal(noCreds.ok, false); assert.match(noCreds.detail, /imapflow|encrypted/);
  } finally { process.env = before; }
});
