import test from "node:test";
import assert from "node:assert/strict";
import { clampDays, tzDays, tzDayKey, buildSeries, rateWithDenominator, aggregateCampaigns } from "../packages/core/src/analytics.ts";

// 11 Dec 2026, 21:00 Dhaka = 15:00 UTC. Dhaka is UTC+6, no DST.
const now = new Date("2026-12-11T15:00:00Z");
test("series: days clamp and Dhaka calendar", () => {
  assert.equal(clampDays("28"), 28); assert.equal(clampDays(undefined), 28);
  assert.equal(clampDays("9999"), 90); assert.equal(clampDays("-3"), 28); assert.equal(clampDays("x"), 28);
  const d = tzDays(14, now);
  assert.equal(d.length, 14); assert.equal(d[13], "2026-12-11"); assert.equal(d[0], "2026-11-28");
  assert.equal(new Set(d).size, 14);
  // 19:30 UTC on the 10th is already the 11th in Dhaka — the whole point.
  assert.equal(tzDayKey(new Date("2026-12-10T19:30:00Z")), "2026-12-11");
  assert.equal(tzDayKey(new Date("2026-12-10T17:59:00Z")), "2026-12-10");
});
test("series: real counts, honest zeros, out-of-window dropped", () => {
  const s = buildSeries(3, {
    sent: ["2026-12-10T19:30:00Z", "2026-12-11T02:00:00Z", "2026-11-01T02:00:00Z", null],
    replies: ["2026-12-10T10:00:00Z"], positive: [], booked: ["2026-12-11T05:00:00Z"],
    blocked: ["2026-12-09T05:00:00Z", "2026-12-09T06:00:00Z"], draftsCreated: ["bad-date" as any],
  }, now);
  assert.deepEqual(s.map((x) => x.date), ["2026-12-09", "2026-12-10", "2026-12-11"]);
  assert.deepEqual(s.map((x) => x.sent), [0, 0, 2]);
  assert.deepEqual(s.map((x) => x.replies), [0, 1, 0]);
  assert.deepEqual(s.map((x) => x.positive), [0, 0, 0]);
  assert.deepEqual(s.map((x) => x.booked), [0, 0, 1]);
  assert.deepEqual(s.map((x) => x.blocked), [2, 0, 0]);
  assert.deepEqual(s.map((x) => x.draftsCreated), [0, 0, 0]);
});
test("rates keep denominators; unmeasured is null, never 0%", () => {
  assert.equal(rateWithDenominator(0, 0).rate, null);
  assert.match(rateWithDenominator(0, 0).note, /Not measured/);
  assert.deepEqual(rateWithDenominator(3, 100).rate, 0.03);
  assert.match(rateWithDenominator(1, 12).note, /n=12.*too small/);
  assert.equal(rateWithDenominator(0, 250).rate, 0); // counted zero IS 0
});
test("byCampaign: exact sends, distinct leads, no fake zeroes from raw rows", () => {
  const [a, b] = aggregateCampaigns({
    campaigns: [{ id: "c1", name: "Fashion US", status: "active" }, { id: "c2", name: "Beauty UK", status: "draft" }],
    enrollments: [
      { id: "e1", campaignId: "c1", leadId: "l1" }, { id: "e2", campaignId: "c1", leadId: "l2" },
      { id: "e3", campaignId: "c2", leadId: "l3" }],
    outbound: [{ enrollmentId: "e1" }, { enrollmentId: "e1" }, { enrollmentId: "e2" }, { enrollmentId: null }, { enrollmentId: "ghost" }],
    inboundLeadIds: ["l1", "l1", "l9", null], positiveLeadIds: ["l1"],
    bookings: [{ campaignId: "c2", leadId: "l1" }, { campaignId: null, leadId: "l2" }],
  });
  assert.deepEqual([a.prospects, a.sent, a.replied, a.positive, a.booked], [2, 3, 1, 1, 1]);
  assert.deepEqual([b.prospects, b.sent, b.replied, b.positive, b.booked], [1, 0, 0, 0, 1]);
});
