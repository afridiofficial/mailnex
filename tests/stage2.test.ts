// Stage 2 pure logic: training rubric, forecast math, asset generation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { TRAINING_SCENARIOS, scoreTrainingReply, forecastMath,
  signatureAssets, bookingEmbedAssets, landingSectionHtml, PILOT_RUNBOOK,
  PILOT_STOP_RULES } from "../packages/core/src/stage2.ts";

test("training: 7 scenarios, simulated .test people, best choice scores high", () => {
  assert.equal(TRAINING_SCENARIOS.length, 7);
  assert.deepEqual(TRAINING_SCENARIOS.map((s) => s.id),
    ["positive", "price-ask", "have-agency", "send-info", "ooo", "wrong-person", "angry"]);
  for (const s of TRAINING_SCENARIOS) {
    assert.match(s.from, /\.test|simulated/i, s.id);
    const best = [...s.choices].sort((a, b) => b.score - a.score)[0];
    const r = scoreTrainingReply(s.id, { choiceId: best.id });
    assert.ok(r.score >= 80, `${s.id} best=${r.score}`);
    assert.match(r.principle, /nothing was sent/i);
    const worst = [...s.choices].sort((a, b) => a.score - b.score)[0];
    assert.ok(scoreTrainingReply(s.id, { choiceId: worst.id }).score < r.score, s.id);
  }
});

test("training: free text rubric rewards the right moves, punishes traps", () => {
  const angry = scoreTrainingReply("angry",
    { text: "Sorry Ruth, removed — you will not hear from me again. — the owner" });
  assert.ok(angry.score >= 90, String(angry.score));
  const pitch = scoreTrainingReply("angry",
    { text: "Sorry, but your tracking genuinely is broken. One last link: /book — $499 fixed." });
  assert.ok(pitch.score < 40, String(pitch.score));
  const price = scoreTrainingReply("price-ask",
    { text: "Hi Tom — $499 fixed, 7 days, CAPI/GA4/GTM included, 50% to start and 50% on handover. Want the 20-minute review? /book — the owner" });
  assert.ok(price.score >= 85, String(price.score));
  const discount = scoreTrainingReply("price-ask",
    { text: "It is $499 but I can do $349 this week, guaranteed double your revenue." });
  assert.ok(discount.score < price.score - 30, String(discount.score));
  assert.throws(() => scoreTrainingReply("nope", { text: "x" }), /Unknown/);
  assert.throws(() => scoreTrainingReply("positive", {}), /Pick a reply/);
});

test("forecast: care compounds, fix does not, assumptions are inputs", () => {
  const rows = forecastMath({ clientsPerMonth: 2, fixCents: 49900, careCents: 29900,
    upsellCents: 50000, careAttachPct: 50, upsellAttachPct: 25, months: 6 });
  assert.equal(rows.length, 6);
  assert.equal(rows[0].fixCents, 99800);
  assert.equal(rows[0].upsellCents, 25000);
  assert.equal(rows[0].careCents, 29900);          // 1 care client month 1
  assert.equal(rows[5].careCents, 6 * 29900);      // 6 care clients month 6
  assert.ok(rows[5].totalCents > rows[0].totalCents);
  assert.equal(rows[5].cumulativeCents,
    rows.reduce((n, r) => n + r.totalCents, 0));
  const zero = forecastMath({ clientsPerMonth: 0, fixCents: 49900, careCents: 29900,
    upsellCents: 50000, careAttachPct: 50, upsellAttachPct: 25, months: 3 });
  assert.ok(zero.every((r) => r.totalCents === 0));
});

test("assets: signature, embed, landing from offer data, escaped, no fake proof", () => {
  const sig = signatureAssets({ role: "Shopify tracking <b>CRO</b>", site: "example.com",
    line: "Tracking + Conversion Fix" });
  assert.match(sig.text, /MailNex Owner/);
  assert.doesNotMatch(sig.html, /<b>CRO<\/b>/);
  assert.match(sig.html, /&lt;b&gt;/);
  const embed = bookingEmbedAssets("https://book.example.com/");
  assert.match(embed.iframe, /src="https:\/\/book\.example\.com\/book"/);
  assert.match(embed.note, /does not|never|only after/i);
  const offer = { name: "Shopify Tracking + Conversion Fix — 7 Days",
    tagline: "I fix CAPI, GA4 and GTM in 7 days.", description: "desc",
    price: "$499 fixed", priceAmountCents: 49900, currency: "USD", billingType: "fixed",
    paymentTerms: "50% to start, 50% on handover", timelineDays: 7,
    deliverables: ["Server-side CAPI <script>alert(1)</script>"], exclusions: ["Ad management"],
    guarantee: "Events firing or you do not pay the balance.", proofLinks: [] };
  const html = landingSectionHtml(offer,
    { name: "AI Sales Agent", price: "$500 fixed", priceAmountCents: 50000, tagline: "Live in 7 days." },
    { name: "Care Plan", price: "$299/month", priceAmountCents: 29900, billingType: "monthly" });
  assert.match(html, /\$499 fixed/);
  assert.match(html, /\$500 fixed/);
  assert.match(html, /\$299\/month/);
  assert.match(html, /20-Minute Tracking Review/);
  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /does not deploy|paste into the site yourself/i);
});

test("pilot runbook: Day -3..Day 14 with stop-rule thresholds", () => {
  assert.equal(PILOT_RUNBOOK[0].day, "Day −3");
  assert.equal(PILOT_RUNBOOK.at(-1)?.day, "Days 8–14");
  const ids = PILOT_RUNBOOK.flatMap((d) => d.items.map((i) => i.id));
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(PILOT_STOP_RULES.some((r) => /2%/.test(r.threshold)));
  assert.ok(PILOT_STOP_RULES.some((r) => /0\.1%/.test(r.threshold)));
  assert.ok(PILOT_STOP_RULES.some((r) => /5|hour/i.test(r.threshold + r.signal)));
});
