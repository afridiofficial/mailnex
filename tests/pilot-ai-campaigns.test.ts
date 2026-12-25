// Pilot wave: AI routing with fake fetch (no key, nothing spent), campaign
// sequence/cap rules, planner pool/window, mailbox DNS/ramp, audit depth.
import test from "node:test";
import assert from "node:assert/strict";
import { analyzeAuditRouted, classifyReplyRouted, draftReplyRouted, generateSequence,
  inventedNumbers, polishWeeklyReport, validateAiSequence } from "../packages/core/src/ai-pipelines.ts";
import { cleanSteps, cleanWindow, renderTemplate } from "../packages/core/src/campaigns.ts";
import { planSends } from "../packages/core/src/pacing.ts";
import { dnsRecordsToAdd, rampSchedule } from "../packages/core/src/mailbox-plan.ts";
import { auditCartHtml, auditCollectionHtml, auditExportHtml, auditExportMarkdown,
  auditRateLimit, homepageExtras } from "../packages/core/src/audit-more.ts";
import { TOOLS, toolByName } from "../packages/core/src/agent/run.ts";
import { DEFAULT_SETTINGS } from "../packages/core/src/app-settings.ts";

const runtime = (over: any = {}) => ({ live: true, provider: "deepseek", model: "deepseek-chat",
  apiKey: "fake-test-key-never-real", settings: { ...DEFAULT_SETTINGS.ai, provider: "deepseek" }, ...over });
const fetchReturning = (content: string, status = 200) => async () =>
  new Response(status === 200
    ? JSON.stringify({ model: "deepseek-chat", choices: [{ message: { content }, finish_reason: "stop" }],
        usage: { prompt_tokens: 100, completion_tokens: 50 } })
    : JSON.stringify({ error: "nope" }), { status });
const input: any = { company: "Glow Studio", firstName: "Sarah",
  painPoints: ["Your Meta pixel is in the page source, but I could not observe server-side signals there."],
  painPointIds: ["pp.no_server_side_signals"],
  observations: [{ id: "tracking.meta.pixel" }, { id: "tracking.server_side.signals" }],
  offer: "I fix server-side tracking for Shopify beauty brands", auditConfidence: 0.7, score: 80 };
const goodStep = (step: number) => ({ step, angle: "x",
  subject: step === 1 ? "Glow Studio: one thing I noticed" : "Re: Glow Studio: one thing I noticed",
  body: `Hi Sarah,\n\nYour Meta pixel is in the page source, but I could not observe server-side signals there, so some events may be missing.\n\nI fix server-side tracking for Shopify beauty brands and can send the short breakdown.\n\nWant me to send it over?\n\nMailNex Owner\n\nNot relevant? Reply "stop" and I won't email you again.`,
  claimTrace: ["pp.no_server_side_signals"] });

test("AI drafts: good DeepSeek output accepted, tokens/cost recorded", async () => {
  const recorded: any[] = [];
  const r = await generateSequence(input, { runtime: runtime(), retries: 0,
    record: async (x: any) => { recorded.push(x); return 0.0001; },
    fetchFn: fetchReturning(JSON.stringify({ steps: [1, 2, 3, 4].map(goodStep) })) as any });
  assert.equal(r.meta.source, "ai"); assert.equal(r.steps.length, 4);
  assert.equal(r.meta.tokensIn, 100); assert.equal(recorded[0].task, "drafts");
  assert.equal(recorded[0].provider, "deepseek");
});

test("AI drafts: malformed JSON, invented claim and invented number all fall back", async () => {
  const bad = await generateSequence(input, { runtime: runtime(), retries: 0,
    fetchFn: fetchReturning("sure! here is your sequence...") as any });
  assert.equal(bad.meta.source, "fallback"); assert.equal(bad.meta.code, "AI_MALFORMED");
  assert.equal(bad.steps.length, 4, "honest mock sequence still there");

  const invented = [1, 2, 3, 4].map(goodStep);
  invented[0].claimTrace = ["pp.they_lose_thousands"];
  const r2 = await generateSequence(input, { runtime: runtime(), retries: 0,
    fetchFn: fetchReturning(JSON.stringify({ steps: invented })) as any });
  assert.equal(r2.meta.code, "AI_OUTPUT_REJECTED"); assert.match(r2.meta.reason!, /never made/);

  const numbers = [1, 2, 3, 4].map(goodStep);
  numbers[1].body = numbers[1].body.replace("short breakdown", "breakdown — brands see 38% more revenue");
  const r3 = await generateSequence(input, { runtime: runtime(), retries: 0,
    fetchFn: fetchReturning(JSON.stringify({ steps: numbers })) as any });
  assert.equal(r3.meta.code, "AI_OUTPUT_REJECTED", "untraced result number rejected by lint");
  assert.ok(!r3.steps.some((s) => s.body.includes("38%")));
});

test("AI routing: budget stop, 401 and 429 never send and never leak the key", async () => {
  const budget = await generateSequence(input, { runtime: { live: false, provider: "deepseek",
    model: "deepseek-chat", reason: "This month's AI estimate reached your budget, so no call was made." } });
  assert.equal(budget.meta.source, "mock"); assert.match(budget.meta.reason!, /budget/);
  for (const status of [401, 429]) {
    const r = await generateSequence(input, { runtime: runtime(), retries: 0,
      fetchFn: fetchReturning("", status) as any });
    assert.equal(r.meta.source, "fallback", String(status));
    assert.ok(!JSON.stringify(r.meta).includes("fake-test-key"), "key never in meta/errors");
    assert.equal(r.steps.length, 4);
  }
});

test("classification: rules safety first, model only for ambiguity, enum enforced", async () => {
  let called = 0;
  const spy = async (...a: any[]) => { called++; return (fetchReturning("{}") as any)(...a); };
  const stop = await classifyReplyRouted({ body: "stop" }, { runtime: runtime(), fetchFn: spy as any });
  assert.equal(stop.classification.category, "unsubscribe"); assert.equal(called, 0, "model never asked");
  const complaint = await classifyReplyRouted({ body: "This is unsolicited. How did you get my email? GDPR." },
    { runtime: runtime(), fetchFn: spy as any });
  assert.equal(complaint.classification.category, "complaint"); assert.equal(called, 0);

  const ai = await classifyReplyRouted({ body: "Hmm, maybe. Our dev left last month and things are a bit of a mess." },
    { runtime: runtime(), retries: 0,
      fetchFn: fetchReturning(JSON.stringify({ category: "interested", confidence: 0.99, reason: "pain, no dev" })) as any });
  assert.equal(ai.classification.category, "interested");
  assert.ok(ai.classification.confidence <= 0.9, "model confidence is capped");

  const rogue = await classifyReplyRouted({ body: "Hmm, maybe. Things are a mess here." },
    { runtime: runtime(), retries: 0,
      fetchFn: fetchReturning(JSON.stringify({ category: "unsubscribe", confidence: 1 })) as any });
  assert.notEqual(rogue.classification.source, "ai", "model cannot suppress people on a guess");
});

test("reply draft + audit + report: invented content rejected, template stands", async () => {
  const price = await draftReplyRouted({ category: "objection", firstName: "Jo", inboundBody: "How much?" },
    { runtime: runtime(), retries: 0, fetchFn: fetchReturning(JSON.stringify({
      subject: "Re: price", body: "Hi Jo, it is only $299 and brands double revenue. Reply stop to opt out.", claimTrace: [] })) as any });
  assert.equal(price.meta.code, "AI_OUTPUT_REJECTED"); assert.ok(!price.draft.body.includes("$299"));
  assert.equal(price.needsthe owner, true);

  const audit: any = { url: "https://glow.test", platform: "shopify",
    observations: [{ id: "tracking.meta.pixel", label: "Meta pixel", observed: true, confidence: 0.95, evidence: "Found fbq init" }] };
  const a = await analyzeAuditRouted(audit, { runtime: runtime(), retries: 0,
    fetchFn: fetchReturning(JSON.stringify({ summary: "Losing 42000 dollars a month.",
      priorities: [{ observationId: "invented.id", why: "x", fix: "y" }] })) as any });
  assert.equal(a.meta.code, "AI_OUTPUT_REJECTED");

  const template: any = { title: "Weekly report (draft)", body: "Sent 40 · replies 3 · booked 1",
    metrics: { sent: 40, replies: 3, booked: 1 } };
  const rep = await polishWeeklyReport(template, { runtime: runtime(), retries: 0,
    fetchFn: fetchReturning(JSON.stringify({ headline: "60% open rate!", bullets: ["Great"], nextActions: [] })) as any });
  assert.equal(rep.ai.code, "AI_OUTPUT_REJECTED"); assert.equal(rep.body, template.body);
  assert.deepEqual(inventedNumbers("sent 40, up 38%", ["Sent 40"]), ["38"]);
});

test("sequence validation + steps rules + templates", () => {
  assert.equal(validateAiSequence({ steps: [goodStep(1)] }, input).ok, false, "wrong step count");
  assert.throws(() => cleanSteps([{ stepNumber: 1, delayDays: 2, subject: "x", body: "y" }]), /day 0/);
  assert.throws(() => cleanSteps([
    { stepNumber: 1, delayDays: 0, subject: "x", body: "y" },
    { stepNumber: 2, delayDays: 0, subject: "x", body: "y" }]), /increase/);
  assert.equal(cleanSteps([{ stepNumber: 1, delayDays: 0, subject: "x", body: "y", enabled: true }]).length, 1);
  assert.throws(() => cleanWindow({ days: [1], startHour: 16, endHour: 9 }), /end hour/);
  assert.equal(renderTemplate("Hi {{firstName}} {{nonsense}}", { firstName: "Jo" }), "Hi Jo {{nonsense}}",
    "unknown tags stay visible for the linter");
});

test("planner: campaign pool is a wall, campaign window is prospect-local", () => {
  const now = new Date("2026-12-15T15:00:00Z"); // Tue 10:00 New York
  const boxes = [
    { id: "a", email: "a@x.test", status: "healthy", dailyCap: 20, sentAt: [] },
    { id: "b", email: "b@x.test", status: "healthy", dailyCap: 20, sentAt: [] }];
  const pooled = planSends([{ id: "1", email: "f@brand.test", country: "US", step: 2, dueAt: now,
    mailboxPool: ["b"] }], boxes, { now, limitNewToCapacity: false });
  assert.equal(pooled.planned[0]?.mailboxId, "b");
  const stranded = planSends([{ id: "1", email: "f@brand.test", country: "US", step: 2, dueAt: now,
    mailboxPool: ["gone"] }], boxes, { now, limitNewToCapacity: false });
  assert.equal(stranded.planned.length, 0);
  assert.equal(stranded.skipped[0].code, "POOL_UNAVAILABLE");
});

test("mailbox DNS records are exact where knowable, honest where not; ramp is real", () => {
  const g = dnsRecordsToAdd("outreach.example.com",
    { id: "google", label: "Google Workspace", spfInclude: "_spf.google.com", dkimSelector: "google" });
  assert.equal(g.records[0].value, "v=spf1 include:_spf.google.com ~all");
  assert.equal(g.records[1].value, null, "DKIM key is never invented");
  assert.match(g.records[1].host, /google\._domainkey/);
  assert.match(g.records[2].value!, /p=none/);
  const ramp = rampSchedule({ targetCap: 50, ceiling: 30, startedAt: "2026-12-01" });
  assert.ok(ramp.schedule.every((s) => s.dailyCap <= 30 && s.pilotDailyCap <= 10));
  assert.match(ramp.note, /no fake conversations/);
});

test("audit depth: collection/cart/extras from source, exports escape, rate limit", () => {
  const col = auditCollectionHtml(`<h1>Dresses</h1>${Array.from({ length: 14 },
    (_, i) => `<a href="/products/dress-${i}">x</a>`).join("")}`, "https://x.test/collections/all");
  assert.ok(col.painPointIds.includes("pp.collection_no_filters"));
  const cart = auditCartHtml("<h1>Cart</h1><p>Your cart</p>", "https://x.test/cart");
  assert.ok(cart.painPointIds.includes("pp.cart_no_shipping_bar"));
  assert.match(cart.note, /checkout was never touched/);
  const extras = homepageExtras(`<link rel="canonical" href="https://x.test"><script type="application/ld+json">{"@type":"Organization"}</script><img src="a.jpg">`);
  assert.equal(extras.find((o) => o.id === "seo.canonical")?.observed, true);
  assert.equal(extras.find((o) => o.id === "seo.org_schema")?.observed, true);
  const a: any = { url: "https://x.test", platform: "shopify", confidence: 0.7,
    painPoints: ["<script>alert(1)</script>"], observations: col.observations };
  assert.ok(!auditExportHtml(a).includes("<script>alert"), "export escapes store text");
  assert.match(auditExportMarkdown(a), /could not observe/);
  const host = `rate-${Date.now()}.test`;
  assert.equal(auditRateLimit(host, 1000).ok, true);
  assert.equal(auditRateLimit(host, 1500).ok, false, "one fetch per 2s per store");
});

test("pilot tools: tiers by consequence, still no never-tool", () => {
  assert.equal(toolByName("get_launch_checklist")?.tier, "read");
  assert.equal(toolByName("edit_sequence_step")?.tier, "write_safe");
  assert.equal(toolByName("regenerate_draft")?.tier, "write_safe");
  for (const n of ["commit_import", "prepare_pilot", "archive_campaign", "reschedule_booking", "send_seed_test", "launch_campaign"])
    assert.equal(toolByName(n)?.tier, "confirm", n);
  assert.ok(!TOOLS.some((t) => /bypass|override|reveal|force_send|external_sending|scrape/i.test(t.name)));
  assert.equal(new Set(TOOLS.map((t) => t.name)).size, TOOLS.length);
});
