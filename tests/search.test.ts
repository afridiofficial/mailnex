// v0.10.0: campaigns/drafts search-filter helpers (pure).
import test from "node:test";
import assert from "node:assert/strict";
import { draftFilters, filterCampaignRows, pageWindow, wantsMeta } from "../apps/api/src/search.ts";

const rows = [
  { id: "1", name: "Shopify Tracking Fix", offer: "7-day fix", status: "active" },
  { id: "2", name: "Beauty CRO", offer: "Audit", status: "draft" },
  { id: "3", name: "shopify speed", offer: "Speed", status: "paused" },
];

test("campaigns: no params reproduces the old full array", () => {
  const r = filterCampaignRows(rows, {});
  assert.equal(r.total, 3); assert.deepEqual(r.rows.map((x: any) => x.id), ["1", "2", "3"]);
});

test("campaigns: q matches name/offer case-insensitively, status filters exactly", () => {
  assert.deepEqual(filterCampaignRows(rows, { q: "SHOPIFY" }).rows.map((x: any) => x.id), ["1", "3"]);
  assert.deepEqual(filterCampaignRows(rows, { q: "audit" }).rows.map((x: any) => x.id), ["2"]);
  assert.deepEqual(filterCampaignRows(rows, { status: "active" }).rows.map((x: any) => x.id), ["1"]);
  assert.equal(filterCampaignRows(rows, { status: "bogus" }).total, 0);
});

test("campaigns: limit/offset page with honest hasMore", () => {
  const r = filterCampaignRows(rows, { limit: 2, offset: 2 });
  assert.equal(r.rows.length, 1); assert.equal(r.hasMore, false); assert.equal(r.total, 3);
  assert.equal(filterCampaignRows(rows, { limit: 1 }).hasMore, true);
});

test("drafts: valid filters normalize, invalid status is an error", () => {
  const ok: any = draftFilters({ status: "approved", kind: "cold_email", campaignId: "c1", q: "  hello " });
  assert.equal(ok.error, null); assert.equal(ok.status, "approved");
  assert.equal(ok.kind, "cold_email"); assert.equal(ok.campaignId, "c1"); assert.equal(ok.needle, "hello");
  assert.match((draftFilters({ status: "bogus" }) as any).error, /status must be one of/);
  const none: any = draftFilters({});
  assert.equal(none.status, null); assert.equal(none.limit, 500); assert.equal(none.offset, 0);
});

test("pageWindow clamps nonsense instead of producing NaN limits", () => {
  assert.deepEqual(pageWindow({ limit: "abc", offset: "-5" }), { limit: 500, offset: 0 });
  assert.deepEqual(pageWindow({ limit: 99999, offset: 3.9 }), { limit: 500, offset: 3 });
  assert.equal(wantsMeta({ meta: "1" }), true);
  assert.equal(wantsMeta({}), false);
});
