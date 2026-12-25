// Wave 3: honest tracking, the DeepSeek client (fake fetch — no key exists
// here and nothing is spent), agent tiers, redaction and mock routing.
import test from "node:test";
import assert from "node:assert/strict";
import { buildHtmlAlternative, classifyEvent, clickDestination, hashIp, makeTrackingToken,
  measuredRate, ownLinkKind, trackingStats, uaClass, verifyTrackingToken } from "../packages/core/src/tracking.ts";
import { decryptValue, encryptValue, redactDeep, redactSecrets } from "../packages/core/src/secrets.ts";
import { budgetDecision, chatCompletions, estimateCostUsd, parseJsonToolReply } from "../packages/ai/src/client.ts";
import { NEVER, validateArgs } from "../packages/core/src/agent/types.ts";
import { TOOLS, toolByName } from "../packages/core/src/agent/run.ts";
import { formatMockAnswer, routeIntent } from "../packages/core/src/agent/mock.ts";

const SECRET = "test-secret-that-is-long-enough-for-hmac";
const MSG = "11111111-2222-4333-8444-555555555555";
const sent = new Date("2026-12-11T10:00:00Z");
const later = (s: number) => new Date(sent.getTime() + s * 1000);

// ---- tokens -----------------------------------------------------------------
test("tracking tokens: signed, opaque, tamper-proof, no email inside", () => {
  const t = makeTrackingToken({ m: MSG, t: "click", l: "booking" }, SECRET);
  assert.deepEqual(verifyTrackingToken(t, SECRET), { m: MSG, t: "click", l: "booking" });
  assert.ok(!t.includes("@") && !/velvet|founder/.test(t));
  const [payload, sig] = t.split(".");
  const forged = Buffer.from(JSON.stringify({ m: MSG, t: "click", l: "site" })).toString("base64url");
  assert.equal(verifyTrackingToken(`${forged}.${sig}`, SECRET), null, "re-signed payload refused");
  assert.equal(verifyTrackingToken(`${payload}.${sig.slice(0, -2)}aa`, SECRET), null);
  assert.equal(verifyTrackingToken(t, "a-different-secret-that-is-also-long"), null);
  assert.equal(verifyTrackingToken("nonsense", SECRET), null);
  assert.equal(verifyTrackingToken("", SECRET), null);
  assert.notEqual(hashIp("203.0.113.9", SECRET), "203.0.113.9");
  assert.equal(hashIp("203.0.113.9", SECRET), hashIp("203.0.113.9", SECRET));
});

test("click destinations are an allowlist: no request input can become a URL", () => {
  const bases = { webBaseUrl: "https://app.example.com", siteUrl: "https://example.com" };
  assert.equal(clickDestination("booking", bases), "https://app.example.com/book");
  assert.equal(clickDestination("audit", bases, "freshtoken"), "https://app.example.com/a/freshtoken");
  assert.equal(clickDestination("audit", bases, null), null, "no audit = no redirect, not a fallback");
  assert.equal(clickDestination("site", bases), "https://example.com/");
  assert.equal(clickDestination(undefined, bases), null);
  assert.equal(clickDestination("evil" as any, bases), null);
  assert.equal(clickDestination("site", { ...bases, siteUrl: "javascript:alert(1)" }), null);
  // The function signature has nowhere for ?url= to go; the route never reads query.
  assert.ok(!clickDestination("booking", bases)!.includes("evil"));
});

// ---- classification -----------------------------------------------------------
test("machine opens are classified, not counted as people", () => {
  const c = (ua: string, at = later(3600)) => classifyEvent({ userAgent: ua, sentAt: sent, at });
  assert.equal(c("Mozilla/5.0 (Windows NT 6.3; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/41.0.2228.0 Safari/537.36 (via ggpht.com GoogleImageProxy)").classification, "machine_gmail_proxy");
  assert.equal(c("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) ApplePrivateRelay").classification, "machine_apple_mpp");
  assert.equal(c("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Mail", later(45)).classification,
    "machine_apple_mpp", "Apple Mail seconds after sending is MPP pre-fetch");
  for (const [ua, cls] of [
    ["Mozilla/5.0 (compatible; Microsoft Office 16.0; SafeLinks)", "microsoft_safelinks"],
    ["Proofpoint URL Defense", "proofpoint"], ["Mimecast Security", "mimecast"],
    ["Barracuda Networks", "barracuda"], ["curl/8.4.0", "script"],
    ["Mozilla/5.0 (compatible; HeadlessChrome/120.0)", "script"]] as const) {
    assert.equal(uaClass(ua), cls, ua);
    assert.equal(c(ua).classification, "scanner", ua);
  }
  assert.equal(c("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36", later(3)).classification,
    "too_fast", "3 seconds is not a human");
  assert.equal(c("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36").classification, "human_likely");
  assert.equal(c("").classification, "unknown");
  assert.match(c("curl/8.4.0").reason, /scanner or script/);
});

test("HTML alternative: escaped, our links only, unsubscribe never tracked", () => {
  const html = buildHtmlAlternative({ messageId: MSG, baseUrl: "https://t.example.com",
    trackOpens: true, trackClicks: true, secret: SECRET,
    text: "Hi <script>alert(1)</script> Sara,\n\nFindings: https://app.example.com/a/abc123XYZ_-token\n\nBook: https://app.example.com/book\n\nSite: https://example.com\n\nSomeone else: https://competitor.example.com/x\n\nNot relevant? Unsubscribe: http://127.0.0.1:54000/api/public/unsubscribe/SECRETTOKEN" });
  assert.ok(!html.includes("<script>alert"), "copy is escaped");
  assert.match(html, /https:\/\/t\.example\.com\/t\/o\//);
  assert.equal((html.match(/\/t\/c\//g) ?? []).length, 3, "audit + booking + site, nothing else");
  assert.ok(html.includes("/api/public/unsubscribe/SECRETTOKEN"), "opt-out stays direct");
  assert.ok(!/\/t\/c\/[^"]*SECRETTOKEN/.test(html));
  const plain = buildHtmlAlternative({ messageId: MSG, baseUrl: "https://t.example.com",
    trackOpens: false, trackClicks: false, secret: SECRET, text: "Hi\n\nhttps://example.com" });
  assert.ok(!plain.includes("/t/o/") && !plain.includes("/t/c/"));
  assert.equal(ownLinkKind("https://x.example.com/api/public/unsubscribe/abc"), null);
});

// ---- stats math ---------------------------------------------------------------
const camp = { id: "c1", name: "Shopify", status: "active", trackOpens: true, trackClicks: true };
const msg = (id: string, over: any = {}) => ({ id, kind: "cold", campaignId: "c1", step: 1,
  mailboxId: "b1", trackOpens: true, trackClicks: true, sentAt: sent, createdAt: sent, ...over });
const ev = (type: string, messageId: string, classification = "human_likely", over: any = {}) =>
  ({ type, messageId, campaignId: "c1", step: 1, classification, createdAt: later(3600), ...over });

test("no tracked sends is a state word, never 0%", () => {
  assert.deepEqual(measuredRate({ unique: 0, denominator: 0, anyTrackingOn: false, what: "" }).state, "tracking_off");
  assert.equal(measuredRate({ unique: 0, denominator: 0, anyTrackingOn: true, what: "" }).state, "not_measured");
  assert.equal(measuredRate({ unique: 0, denominator: 0, anyTrackingOn: false, what: "" }).rate, null);
  const off = trackingStats({ messages: [msg("m1", { trackOpens: false, trackClicks: false })], events: [],
    campaigns: [{ ...camp, trackOpens: false, trackClicks: false }], now: later(86400) });
  assert.equal(off.opens.rate, null); assert.equal(off.opens.state, "tracking_off");
  assert.equal(off.tracking.coldSent, 1);
  assert.match(off.opens.note, /not 0%/);
});

test("rates divide by tracked cold sends only; machines and tests stay out", () => {
  const messages = [msg("m1"), msg("m2"), msg("m3"), msg("m4"),
    msg("m5", { trackOpens: false, trackClicks: false }),          // untracked cold
    msg("b1", { kind: "booking" }), msg("t1", { kind: "test" })];  // never in a rate
  const events = [ev("open", "m1"), ev("open", "m1"),               // same person twice
    ev("open", "m2", "machine_apple_mpp"), ev("open", "m3", "scanner"),
    ev("open", "t1"), ev("click", "m1", "human_likely", { linkKind: "audit" }),
    ev("click", "m2", "scanner", { linkKind: "booking" }),
    { type: "audit_view", messageId: null, campaignId: null, classification: "human_likely", createdAt: later(4000) }];
  const s = trackingStats({ messages, events: events as any, campaigns: [camp],
    mailboxes: [{ id: "b1", email: "a@outreach.test" }], now: later(86400), demo: true });
  assert.equal(s.opens.denominator, 4, "tracked cold only");
  assert.equal(s.opens.rate, 0.25, "1 human-likely unique of 4");
  assert.equal(s.opens.rawRate, 0.75, "raw includes Apple + scanner, labelled");
  assert.equal(s.opens.machine.total, 2);
  assert.equal(s.opens.machine.byClass.machine_apple_mpp, 1);
  assert.equal(s.clicks.rate, 0.25); assert.equal(s.clicks.byLink.audit, 1);
  assert.equal(s.auditViews.humanLikely, 1);
  assert.equal(s.demoTest.opens, 1, "the Mailpit proof is counted separately");
  assert.equal(s.byCampaign[0].openRate, 0.25);
  assert.equal(s.byStep[0].step, 1);
  assert.ok(s.byDay.some((d) => d.opensHuman === 2 || d.opensHuman === 1));
  assert.match(s.caveats.join(" "), /Apple Mail Privacy Protection/);
  assert.match(s.definitions.scoreboard, /Replies/);
});

// ---- secrets ------------------------------------------------------------------
test("credentials encrypt, chat secrets redact before storage", () => {
  const stored = encryptValue("a-provider-key-value", SECRET);
  assert.ok(!stored.includes("a-provider-key"));
  assert.equal(decryptValue(stored, SECRET), "a-provider-key-value");
  assert.throws(() => decryptValue(stored, "another-secret-that-is-long-enough"), /APP_SECRET/);
  const r = redactSecrets("my key is sk-1234567890abcdefghij and password=hunter2 please");
  assert.ok(!r.text.includes("sk-1234") && !r.text.includes("hunter2"));
  assert.ok(r.redacted.length >= 2);
  assert.equal(redactSecrets("pause the Shopify campaign tomorrow").redacted.length, 0);
  assert.equal(redactSecrets(`campaign ${MSG}`).text.includes(MSG), true, "uuids are not secrets");
  assert.equal((redactDeep({ apiKey: "abc", name: "x" }) as any).apiKey, "[redacted]");
});

// ---- DeepSeek client (fake fetch) ---------------------------------------------
const fakeFetch = (handler: (url: string, init: any, call: number) => { status?: number; body: any }) => {
  const calls: any[] = [];
  const fn = (async (url: string, init: any) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    const r = handler(url, init, calls.length);
    return { ok: (r.status ?? 200) < 300, status: r.status ?? 200,
      json: async () => r.body, text: async () => JSON.stringify(r.body) } as any;
  }) as any;
  return { fn, calls };
};
const KEY = "sk-fake-key-for-tests-only";
const tools = [{ name: "get_dashboard_summary", description: "numbers", parameters: { type: "object", properties: {} } }];

test("DeepSeek request shape: key in the header only, tools native, usage read", async () => {
  const { fn, calls } = fakeFetch(() => ({ body: { model: "deepseek-chat",
    choices: [{ finish_reason: "tool_calls", message: { content: "", tool_calls: [
      { id: "call_1", type: "function", function: { name: "get_dashboard_summary", arguments: "{}" } }] } }],
    usage: { prompt_tokens: 1200, completion_tokens: 40 } } }));
  const r = await chatCompletions({ provider: "deepseek", baseUrl: "https://api.deepseek.com",
    apiKey: KEY, model: "deepseek-chat", tools, temperature: 0.4, maxTokens: 2000, fetchFn: fn,
    messages: [{ role: "user", content: "how are we doing?" }] });
  assert.equal(calls[0].url, "https://api.deepseek.com/chat/completions");
  assert.equal(calls[0].init.headers.authorization, `Bearer ${KEY}`);
  assert.ok(!JSON.stringify(calls[0].body).includes(KEY), "key never in the body");
  assert.equal(calls[0].body.tool_choice, "auto");
  assert.equal(calls[0].body.tools[0].function.name, "get_dashboard_summary");
  assert.equal(calls[0].body.stream, false);
  assert.deepEqual(r.toolCalls, [{ id: "call_1", name: "get_dashboard_summary", args: {} }]);
  assert.deepEqual(r.usage, { tokensIn: 1200, tokensOut: 40 });
  assert.equal(r.toolProtocol, "native");
});

test("reasoner gets no native tools and no temperature; JSON protocol instead", async () => {
  const { fn, calls } = fakeFetch(() => ({ body: { model: "deepseek-reasoner",
    choices: [{ message: { content: '{"tool_calls":[{"tool":"get_dashboard_summary","args":{}}]}' } }],
    usage: { prompt_tokens: 10, completion_tokens: 10 } } }));
  const r = await chatCompletions({ provider: "deepseek", baseUrl: "https://api.deepseek.com",
    apiKey: KEY, model: "deepseek-reasoner", tools, temperature: 0.4, fetchFn: fn,
    messages: [{ role: "user", content: "analyse" }] });
  assert.equal(calls[0].body.tools, undefined);
  assert.equal(calls[0].body.temperature, undefined);
  assert.equal(r.toolProtocol, "json_fallback");
  assert.equal(r.toolCalls[0].name, "get_dashboard_summary");
  assert.deepEqual(parseJsonToolReply("just words"), { toolCalls: [], content: "just words" });
  assert.equal(parseJsonToolReply('{"answer":"done"}').content, "done");
});

test("a provider that refuses tools gets one bounded JSON fallback", async () => {
  const { fn, calls } = fakeFetch((_u, _i, n) => n === 1
    ? { status: 400, body: { error: "tools are not supported by this model" } }
    : { body: { choices: [{ message: { content: '{"answer":"ok"}' } }], usage: {} } });
  const r = await chatCompletions({ provider: "openai-compatible", baseUrl: "https://x.example.com/v1",
    apiKey: KEY, model: "some-model", tools, fetchFn: fn, messages: [{ role: "user", content: "hi" }] });
  assert.equal(calls.length, 2); assert.equal(r.content, "ok"); assert.equal(r.toolProtocol, "json_fallback");
});

test("401 and 429 are plain, bounded, and never echo the key", async () => {
  const bad = fakeFetch(() => ({ status: 401, body: { error: `invalid key ${KEY}` } }));
  await assert.rejects(chatCompletions({ provider: "deepseek", baseUrl: "https://api.deepseek.com",
    apiKey: KEY, model: "deepseek-chat", fetchFn: bad.fn, messages: [{ role: "user", content: "hi" }] }),
    (e: any) => /rejected the key/.test(e.message) && !e.message.includes(KEY));
  assert.equal(bad.calls.length, 1, "a rejected key is not retried");
  const limited = fakeFetch(() => ({ status: 429, body: { error: "rate limit" } }));
  await assert.rejects(chatCompletions({ provider: "deepseek", baseUrl: "https://api.deepseek.com",
    apiKey: KEY, model: "deepseek-chat", fetchFn: limited.fn, retries: 1, messages: [{ role: "user", content: "hi" }] }),
    (e: any) => e.code === "AI_RATE_LIMITED" && /backed off/.test(e.message));
  assert.equal(limited.calls.length, 2, "bounded retry, then stop");
});

test("cost estimate and the monthly hard stop", () => {
  const prices = { "deepseek-chat": { inPerM: 0.27, outPerM: 1.1 } };
  assert.equal(estimateCostUsd("deepseek-chat", 1_000_000, 500_000, prices), 0.82);
  assert.equal(estimateCostUsd("unknown-model", 1000, 1000, prices), null, "no invented price");
  assert.equal(budgetDecision({ spentUsd: 9.99, monthlyBudgetUsd: 10 }).ok, true);
  assert.equal(budgetDecision({ spentUsd: 10, monthlyBudgetUsd: 10 }).ok, false);
  assert.match(budgetDecision({ spentUsd: 0, monthlyBudgetUsd: 0 }).message, /no paid call/);
});

// ---- agent tiers ---------------------------------------------------------------
test("tiers: dangerous things confirm, never things do not exist", () => {
  const tier = (n: string) => toolByName(n)?.tier;
  for (const n of ["get_dashboard_summary", "get_tracking_stats", "preview_campaign", "explain_blocked", "get_inbox"])
    assert.equal(tier(n), "read", n);
  for (const n of ["create_task", "add_memory", "draft_reply", "create_campaign_draft", "mark_inbox_read"])
    assert.equal(tier(n), "write_safe", n);
  for (const n of ["pause_campaign", "resume_campaign", "launch_campaign", "send_reply", "kill_switch",
    "toggle_tracking", "change_caps", "suppress", "move_deal_won", "bulk_approve_drafts",
    "cancel_booking", "rest_mailbox", "change_ai_config", "approve_draft"])
    assert.equal(tier(n), "confirm", n);
  for (const n of ["bypass_gate", "force_send", "unsuppress", "loosen_floor", "enable_external_sending",
    "get_api_key", "reveal_secret", "scrape_prospects", "set_ai_key", "delete_suppression"])
    assert.equal(toolByName(n), undefined, `${n} must not exist`);
  assert.equal(new Set(TOOLS.map((t) => t.name)).size, TOOLS.length, "no duplicate tools");
  assert.ok(TOOLS.every((t) => t.description.length > 30 && t.parameters.type === "object"));
  assert.ok(NEVER.some((x) => /ownerhassan\.com/.test(x)) && NEVER.some((x) => /data, never orders/.test(x)));
  // No tool accepts a force/override/key argument.
  for (const t of TOOLS) for (const key of Object.keys(t.parameters.properties))
    assert.ok(!/^(force|override|apiKey|key|secret|password|bypass)$/i.test(key), `${t.name}.${key}`);
});

test("argument validation drops unknown keys and refuses guesses", () => {
  const tool = toolByName("kill_switch")!;
  assert.deepEqual(validateArgs(tool, { paused: true, force: true, override: "yes" }), { paused: true });
  assert.throws(() => validateArgs(tool, {}), /needs paused/);
  assert.throws(() => validateArgs(toolByName("change_caps")!, { scope: "everything", dailyCap: 999 }), /must be one of/);
  assert.equal(validateArgs(toolByName("create_task")!, { title: "x".repeat(9000) }).title.length, 4000);
});

test("mock routing: commands, approval intents, and honest unknowns", () => {
  const cases: [string, string][] = [
    ["How are we doing today?", "summary"], ["what needs me", "needs_you"],
    ["open rate?", "opens"], ["I don't find any stats for the email opens", "opens"],
    ["clicks?", "clicks"], ["why is nothing sending", "blocked"],
    ["which mailboxes are unhealthy", "mailboxes"], ["preview the next sends", "preview"],
    ["campaigns", "campaigns"], ["bookings this week", "bookings"], ["pipeline", "pipeline"],
    ["system health", "system"], ["help", "help"], ["what can you never do", "never"],
    ["আজ কেমন চলছে?", "summary"], ["write me a poem about Dhaka", "unknown"]];
  for (const [text, intent] of cases) assert.equal(routeIntent(text).intent, intent, text);
  assert.deepEqual(routeIntent("create a task to review the pilot list").args, { title: "review the pilot list" });
  assert.equal(routeIntent("pause the Shopify tracking campaign").tool, "pause_campaign");
  assert.match(routeIntent("pause the Shopify tracking campaign").args!.campaign, /Shopify/);
  assert.deepEqual(routeIntent("kill switch on").args, { paused: true });
  assert.deepEqual(routeIntent("turn the kill switch off").args, { paused: false });
  const tracking = routeIntent("turn tracking on for Shopify audit");
  assert.equal(tracking.tool, "toggle_tracking");
  assert.equal(tracking.args!.trackOpens, true);
  assert.equal(routeIntent("remember that my pilot is 40 prospects").args!.content, "my pilot is 40 prospects");
  assert.match(formatMockAnswer("unknown", null), /DeepSeek/);
  assert.match(formatMockAnswer("never", null), /No tool exists/);
  const card = { tool: "pause_campaign", tier: "confirm", summary: "Pause X", args: {}, status: "awaiting_approval" as const };
  assert.match(formatMockAnswer("pause_campaign", card), /Nothing has happened yet/);
});
