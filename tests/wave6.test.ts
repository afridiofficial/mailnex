// Wave 6 pure tests. Synthetic numbers live HERE, never seeded into demo.
import test from "node:test";
import assert from "node:assert/strict";
import { gzipSync, deflateRawSync } from "node:zlib";
import { assignVariant, betaEstimate, compareVariants, dataState, subjectStyle, scoreBand } from "../packages/core/src/learning.ts";
import { buildIcs, extractReferral, forecastRange, parseDmarcXml, parseOooReturn, rampAdjust,
  spamLint, threadSignals, toCsv, totpAt, unpackDmarc, verifyTotp, base32Encode } from "../packages/core/src/wave6-pure.ts";
import { lintDraft } from "../packages/core/src/lint.ts";
import { parseProviderSseLine, chatCompletionsStream } from "../packages/ai/src/client.ts";
import { routeIntent } from "../packages/core/src/agent/mock.ts";

test("shrinkage: 3/40 is not 7.5%, interval is wide, state refuses", () => {
  const e = betaEstimate(3, 40, "reply");
  assert.equal(e.rawRate, 0.075);
  assert.ok(e.shrunkRate < 0.075 && e.shrunkRate > 0.04, String(e.shrunkRate));
  assert.ok(e.credible90.high - e.credible90.low > 0.05);
  assert.equal(e.state, "not_enough_data");
  assert.match(e.plain, /Not enough data/);
  assert.equal(betaEstimate(0, 0).rawRate, null);
});
test("thresholds: sends AND outcomes, both lines", () => {
  assert.equal(dataState(500, 2), "not_enough_data");
  assert.equal(dataState(49, 20), "not_enough_data");
  assert.equal(dataState(50, 3), "exploratory");
  assert.equal(dataState(199, 30), "exploratory");
  assert.equal(dataState(200, 9), "exploratory");
  assert.equal(dataState(200, 10), "decision_ready");
});
test("no winner at small n however pretty; real separation can win", () => {
  const small = compareVariants({ label: "A", outcomes: 6, n: 40 }, { label: "B", outcomes: 0, n: 40 }, "positive");
  assert.equal(small.winner, null); assert.match(small.verdict, /No winner/);
  const big = compareVariants({ label: "A", outcomes: 60, n: 600 }, { label: "B", outcomes: 18, n: 600 }, "positive");
  assert.equal(big.winner, "A");
  const close = compareVariants({ label: "A", outcomes: 30, n: 600 }, { label: "B", outcomes: 28, n: 600 }, "positive");
  assert.equal(close.winner, null); assert.match(close.verdict, /too close/);
});
test("variant assignment deterministic, stable, roughly balanced, weighted", () => {
  const c = "11111111-1111-1111-1111-111111111111";
  assert.deepEqual(assignVariant(c, "lead-1"), assignVariant(c, "lead-1"));
  const counts: any = {};
  for (let i = 0; i < 4000; i++) { const v = assignVariant(c, `lead-${i}`).variantLabel; counts[v] = (counts[v] ?? 0) + 1; }
  assert.ok(Math.abs(counts.A - 2000) < 180, JSON.stringify(counts));
  let a = 0;
  for (let i = 0; i < 4000; i++) if (assignVariant(c, `l${i}`, [{ label: "A", weight: 80 }, { label: "B", weight: 20 }]).variantLabel === "A") a++;
  assert.ok(a > 3000 && a < 3400, String(a));
});
test("subject style and score bands", () => {
  assert.equal(subjectStyle("Quick one?"), "question");
  assert.equal(subjectStyle("Glow: one thing"), "label_colon");
  assert.equal(subjectStyle("3 events"), "with_number");
  assert.equal(scoreBand(85), "80-100"); assert.equal(scoreBand(null), "unscored");
});

const NOW = new Date("2026-12-11T10:00:00Z"); // Friday
test("OOO explicit, range end, weekday, relative, unparseable", () => {
  assert.equal(parseOooReturn("I am out of office, returning 5 January 2027.", NOW).date, "2027-01-05");
  assert.equal(parseOooReturn("Away 2026-12-20 to 2027-01-05.", NOW).date, "2027-01-05");
  assert.equal(parseOooReturn("On leave from 20 December 2026 until 5 January 2027.", NOW).rule, "range_end");
  assert.equal(parseOooReturn("Back Monday.", NOW).date, "2026-12-14");
  assert.equal(parseOooReturn("Back on 5 January.", NOW).date, "2027-01-05");
  assert.equal(parseOooReturn("Away, back in two weeks.", NOW).date, "2026-12-25");
  const u = parseOooReturn("I am currently out of the office.", NOW);
  assert.equal(u.date, null); assert.equal(u.rule, "unparseable_default_7d");
  assert.equal(u.resumeAt.slice(0, 10), "2026-12-18");
  assert.equal(parseOooReturn("returning 5 January 2027", NOW).resumeAt.slice(0, 10), "2027-01-07");
});
test("referral extraction: email, name, nothing invented", () => {
  assert.equal(extractReferral("Not me — talk to Sarah Chen, sarah@glow.test, she handles e-commerce.")?.email, "sarah@glow.test");
  assert.ok(extractReferral("You want our marketing manager. Speak to Priya Patel.")?.name);
  assert.equal(extractReferral("Not interested, thanks."), null);
});
test("thread urgency/SLA rules labelled", () => {
  const s = threadSignals({ classification: "meeting_ready", body: "Yes please, this week?",
    lastInboundAt: new Date(NOW.getTime() - 3 * 60e3), now: NOW });
  assert.equal(s.sla?.state, "inside_5_min"); assert.ok(s.urgency >= 85);
  const old = threadSignals({ classification: "interested", body: "interested",
    lastInboundAt: new Date(NOW.getTime() - 30 * 3600e3), now: NOW });
  assert.equal(old.sla?.state, "waiting_too_long");
  assert.equal(threadSignals({ classification: "complaint", body: "spam" }).sentiment, "negative");
});
test("spam lint depth blocks and warnings", () => {
  const bad = spamLint({ subject: "FREE MONEY WINNER!!!", body: "CLICK HERE https://bit.ly/x https://a.test https://b.test $$$" });
  assert.equal(bad.clean, false); assert.ok(bad.blocks.length >= 3);
  const html = spamLint({ subject: "Hi", body: "A short honest note about your store and one observed thing.",
    html: `<div style="display:none">hidden</div><img src=x><img src=y>` });
  assert.ok(html.blocks.some((b) => /Hidden/.test(b)));
  const ok = spamLint({ subject: "Glow: one thing I noticed", body: "Hi Sarah, I could not observe a server event in the page source. Want the short breakdown? Reply stop and I will not email again." });
  assert.equal(ok.clean, true, ok.blocks.join("|"));
  assert.equal(lintDraft({ subject: "Hi", body: "Hello there, this is a plain note with enough words to be credible and a way out. Reply stop please, thanks for reading this today.", html: `<script>x</script>` }).clean, false);
});
test("TOTP RFC 6238 vectors (SHA-1, 8 digits) + verify window", () => {
  const secret = Buffer.from("12345678901234567890");
  assert.equal(totpAt(secret, 59_000, 8), "94287082");
  assert.equal(totpAt(secret, 1111111109_000, 8), "07081804");
  assert.equal(totpAt(secret, 1234567890_000, 8), "89005924");
  assert.equal(totpAt(secret, 2000000000_000, 8), "69279037");
  const b32 = base32Encode(secret);
  const code = totpAt(b32, NOW.getTime());
  assert.ok(verifyTotp(b32, code, NOW.getTime()));
  assert.ok(verifyTotp(b32, code, NOW.getTime() + 30_000));
  assert.equal(verifyTotp(b32, "000000", NOW.getTime()), code === "000000");
  assert.equal(verifyTotp(b32, "12345", NOW.getTime()), false);
});
test("ics: UTC instants, escaping, alarm, no token", () => {
  const ics = buildIcs({ uid: "x@example.com", title: "Call, with; punctuation",
    startsAt: "2026-12-15T04:00:00Z", endsAt: "2026-12-15T04:20:00Z", now: NOW,
    attendeeEmail: "a@brand.test", timezoneNote: "10:00 Asia/Dhaka" });
  assert.match(ics, /DTSTART:20261215T040000Z/);
  assert.match(ics, /Call\\, with\\; punctuation/);
  assert.match(ics, /BEGIN:VALARM/); assert.ok(ics.endsWith("\r\n"));
});
const DMARC = `<?xml version="1.0"?><feedback><report_metadata><org_name>google.com</org_name><report_id>123</report_id><date_range><begin>1765000000</begin><end>1765086400</end></date_range></report_metadata><policy_published><domain>outreach.example</domain><p>none</p><sp>none</sp><pct>100</pct></policy_published><record><row><source_ip>209.85.1.1</source_ip><count>42</count><policy_evaluated><disposition>none</disposition><dkim>pass</dkim><spf>pass</spf></policy_evaluated></row><identifiers><header_from>outreach.example</header_from></identifiers><auth_results><dkim><domain>outreach.example</domain><result>pass</result><selector>google</selector></dkim><spf><domain>outreach.example</domain><result>pass</result></spf></auth_results></record><record><row><source_ip>203.0.113.9</source_ip><count>8</count><policy_evaluated><disposition>none</disposition><dkim>fail</dkim><spf>fail</spf></policy_evaluated></row><identifiers><header_from>outreach.example</header_from></identifiers><auth_results></auth_results></record></feedback>`;
test("DMARC XML + gz + zip, XXE refused", () => {
  const r = parseDmarcXml(DMARC);
  assert.equal(r.domain, "outreach.example"); assert.equal(r.summary.messages, 50);
  assert.equal(r.summary.alignedPass, 42); assert.equal(r.summary.alignedFail, 8);
  assert.equal(parseDmarcXml(unpackDmarc(gzipSync(Buffer.from(DMARC)), "r.xml.gz")).summary.messages, 50);
  // minimal zip, one deflated entry
  const name = Buffer.from("report.xml"), data = deflateRawSync(Buffer.from(DMARC));
  const head = Buffer.alloc(30); head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(8, 8);
  head.writeUInt32LE(data.length, 18); head.writeUInt32LE(DMARC.length, 22); head.writeUInt16LE(name.length, 26);
  const zip = Buffer.concat([head, name, data]);
  assert.equal(parseDmarcXml(unpackDmarc(zip, "r.zip")).orgName, "google.com");
  assert.throws(() => parseDmarcXml(`<!DOCTYPE x [<!ENTITY e "x">]><feedback/>`), /refused/);
  assert.throws(() => parseDmarcXml("<html/>"), /not a DMARC/);
});
test("ramp: complaint halves, thin holds, ceiling holds, clean advances", () => {
  assert.equal(rampAdjust({ currentCap: 20, targetCap: 30, ceiling: 30, sent7d: 100, hardBounces7d: 0, complaints7d: 1 }).action, "step_back");
  assert.equal(rampAdjust({ currentCap: 10, targetCap: 30, ceiling: 30, sent7d: 6, hardBounces7d: 0, complaints7d: 0 }).action, "hold");
  assert.equal(rampAdjust({ currentCap: 30, targetCap: 50, ceiling: 30, sent7d: 200, hardBounces7d: 1, complaints7d: 0 }).nextCap, 30);
  assert.equal(rampAdjust({ currentCap: 10, targetCap: 30, ceiling: 30, sent7d: 70, hardBounces7d: 1, complaints7d: 0 }).nextCap, 15);
  assert.equal(rampAdjust({ currentCap: 20, targetCap: 30, ceiling: 30, sent7d: 100, hardBounces7d: 6, complaints7d: 0 }).action, "step_back");
});
test("forecast ranges keep uncertainty and assumptions", () => {
  const f = forecastRange({ sendablePerDay: 20, days: 30, replyRate: { low: .02, high: .08 },
    positiveShare: { low: .15, high: .4 }, bookedShare: { low: .25, high: .6 }, openDeals: 2, basis: "stated bands" });
  assert.equal(f.sends, 600); assert.ok(f.calls.high > f.calls.low);
  assert.equal(f.assumptions.basis, "stated bands");
});
test("csv escapes quotes and formula injection", () => {
  const csv = toCsv([{ a: '=HYPERLINK("x")', b: 'he said "hi", twice' }], ["a", "b"]);
  assert.match(csv, /'=HYPERLINK/); assert.match(csv, /"he said ""hi"", twice"/);
});
test("provider SSE parsing + streaming client (fake fetch, untested live)", async () => {
  assert.equal(parseProviderSseLine("data: [DONE]"), "done");
  const c: any = parseProviderSseLine(`data: {"choices":[{"delta":{"content":"Hi"},"finish_reason":null}]}`);
  assert.equal(c.delta, "Hi");
  const body = `data: {"choices":[{"delta":{"content":"Hel"}}]}\n\ndata: {"choices":[{"delta":{"content":"lo"},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":2}}\n\ndata: [DONE]\n`;
  const chunks: any[] = [];
  for await (const x of chatCompletionsStream({ provider: "deepseek", baseUrl: "https://x.test",
    apiKey: "k", model: "deepseek-chat", messages: [], fetchFn: async () => new Response(body, { status: 200 }) as any }))
    chunks.push(x);
  assert.equal(chunks.map((x) => x.delta).join(""), "Hello");
  assert.equal(chunks[1].usage.tokensIn, 3);
});
test("mock routes wave 6 commands", () => {
  assert.equal(routeIntent("what is working?").tool, "what_is_working");
  assert.equal(routeIntent("morning brief").tool, "get_morning_brief");
  assert.equal(routeIntent("forecast next month").tool, "get_forecast");
  assert.equal(routeIntent("show proposals").tool, "list_proposals");
});
