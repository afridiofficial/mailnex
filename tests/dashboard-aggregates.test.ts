import test from "node:test";
import assert from "node:assert/strict";
import { ageHours, avgOrNull, buildFunnel, countBy, pageParams, ratio, redactTokens,
  scoreBands, speedToReplyHours, stepFromIdempotencyKey, toCents } from "../packages/core/src/dashboard.ts";

test("dashboard: unmeasured rates are null, counted zeros stay zero", () => {
  assert.deepEqual(ratio(0, 0).value, null);
  assert.equal(ratio(0, 40).value, 0);            // 0 of 40 is a real 0
  assert.equal(ratio(2, 16).value, 0.125);
  assert.equal(ratio(1, 3).value, 0.3333);
  assert.equal(ratio(5, 0).value, null);
  assert.match(ratio(0, 0).note!, /Not measured/);
  assert.equal(avgOrNull([]), null);
  assert.equal(avgOrNull([null, undefined]), null);
  assert.equal(avgOrNull([83, null, 83]), 83);      // nulls are not zeroes
  assert.equal(avgOrNull([0.71, 0.8], "percent"), 75.5);
  assert.equal(toCents("1500.00"), 150000);
  assert.equal(toCents(null), 0); assert.equal(toCents("junk"), 0);
});

test("dashboard: funnel refuses conversions that would mislead", () => {
  const f = buildFunnel([
    { key: "uploaded", label: "Uploaded", count: 31 },
    { key: "verified", label: "Verified", count: 10 },
    { key: "positive", label: "Positive", count: 1 },
    { key: "booked", label: "Booked", count: 8 },   // public /book: different population
    { key: "proposal", label: "Proposal", count: 0 },
    { key: "won", label: "Won", count: 0 },
  ]);
  assert.equal(f[0].conversionFromPrevious, null);
  assert.equal(f[1].conversionFromPrevious, 0.3226);
  assert.equal(f[2].conversionFromPrevious, 0.1);
  assert.equal(f[3].conversionFromPrevious, null);  // never 800%
  assert.match(f[3].note!, /different populations/);
  assert.equal(f[4].conversionFromPrevious, 0);     // 0 of 8 is counted
  assert.equal(f[5].conversionFromPrevious, null);  // previous is 0
  assert.equal(buildFunnel([{ key: "a", label: "A", count: 5 },
    { key: "b", label: "B", count: 5 }])[1].conversionFromPrevious, 1);
});

test("dashboard: score bands, countBy, ages, paging", () => {
  const bands = scoreBands([0, 39, 40, 59, 60, 74, 75, 89, 90, 100, null, 140, -5]);
  assert.deepEqual(bands.map((b) => b.count), [4, 2, 2, 2, 3]); // null=0, 140 clamped, -5 clamped
  assert.equal(bands.reduce((s, b) => s + b.count, 0), 13);
  assert.deepEqual(countBy(["US", "US", null, "", "GB"]),
    [{ label: "Not set", count: 2 }, { label: "US", count: 2 }, { label: "GB", count: 1 }]);
  const now = new Date("2026-12-11T15:00:00Z");
  assert.equal(ageHours("2026-12-11T13:30:00Z", now), 1.5);
  assert.equal(ageHours("2026-12-12T00:00:00Z", now), 0);
  assert.equal(ageHours(null, now), null);
  assert.deepEqual(pageParams({}), { limit: 50, offset: 0 });
  assert.deepEqual(pageParams({ limit: "9999", offset: "-4" }), { limit: 200, offset: 0 });
  assert.deepEqual(pageParams({ limit: "x", offset: "25" }), { limit: 50, offset: 25 });
});

test("dashboard: step attribution and speed-to-reply are recorded, not guessed", () => {
  assert.equal(stepFromIdempotencyKey("autopilot-8ac40e7c-3af7-4fb4-a557-4fe5f104e40a-step1"), 1);
  assert.equal(stepFromIdempotencyKey("c641315e-6213-47f1-bdf0-28b97b29bf18:step2:send"), 2);
  assert.equal(stepFromIdempotencyKey("demo-send-6"), null);
  assert.equal(stepFromIdempotencyKey("send-demo-send-test-1797000695460"), null);
  assert.equal(stepFromIdempotencyKey(null), null);
  const at = (h: number) => new Date(Date.UTC(2026, 11, 11, h));
  assert.equal(speedToReplyHours([{ threadId: "t", direction: "inbound", at: at(9) }]), null);
  assert.equal(speedToReplyHours([
    { threadId: "t", direction: "inbound", at: at(9) },
    { threadId: "t", direction: "inbound", at: at(10) },   // clock runs from the first
    { threadId: "t", direction: "outbound", at: at(13) },
    { threadId: "u", direction: "inbound", at: at(9) },
    { threadId: "u", direction: "outbound", at: at(11) },
    { threadId: null, direction: "outbound", at: at(23) },
  ]), 3);
});

test("dashboard: live tokens never survive into an API response", () => {
  const body = "Not relevant? Unsubscribe: http://127.0.0.1:54000/api/public/unsubscribe/h3DgjZBnOSUavYrTG--laloogr6sFLLd\n"
    + "Audit: http://x/a/AbCdEfGhIjKlMnOpQrSt  Manage: http://x/api/booking/manage/secretToken123";
  const out = redactTokens(body);
  assert.ok(!out.includes("h3DgjZBn") && !out.includes("AbCdEfGh") && !out.includes("secretToken123"));
  assert.match(out, /\[redacted\]/);
  assert.equal(redactTokens("plain copy, example.com"), "plain copy, example.com");
});
