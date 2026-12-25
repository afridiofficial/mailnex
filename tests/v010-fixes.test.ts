// v0.10.0 bug fixes: error classification, stale-"sending" sweeper plan,
// deal/task/preview validators, suppression-import domain validation.
// Pure logic only — the DB writes around these helpers are not exercised
// here (no database in unit tests); fictional .test data throughout.
import test from "node:test";
import assert from "node:assert/strict";
import { DEAL_STAGES, STALE_SENDING_MINUTES, TASK_STATUSES, domainErrorOf,
  isStaleSending, parsePreviewParams, planSweep, validateDealPatch,
  validateTaskPatch } from "../packages/core/src/ops.ts";
import { cleanSuppressionDomain, planSuppressionRow } from "../packages/core/src/wave7-db.ts";

const NOW = new Date("2026-12-25T12:00:00Z");
const minsAgo = (m: number) => new Date(+NOW - m * 60e3);

test("domainErrorOf: PilotError-shaped errors keep status/message/code", () => {
  assert.deepEqual(domainErrorOf({ status: 422, message: "No.", code: "NOPE" }),
    { status: 422, message: "No.", code: "NOPE" });
  assert.deepEqual(domainErrorOf({ status: 404, message: "Gone." }),
    { status: 404, message: "Gone.", code: "INVALID" }, "code defaults like the old wrap");
  assert.equal(domainErrorOf({ status: 503, message: "Database is unreachable.", code: "DB_DOWN" })?.status,
    503, "deliberate domain 503 stays a 503, not a generic 500");
  const withChecklist = domainErrorOf({ status: 422, message: "Blocked.", code: "X", checklist: { items: [] } });
  assert.deepEqual(withChecklist?.checklist, { items: [] });
});

test("domainErrorOf: unexpected errors classify as null (wrap rethrows -> 500 + recorded)", () => {
  assert.equal(domainErrorOf(new Error("connect ECONNREFUSED db.internal:3306")), null, "plain Error has no status");
  assert.equal(domainErrorOf(Object.assign(new Error("ER_NO_SUCH_TABLE"), { code: "ER_NO_SUCH_TABLE", errno: 1146 })), null,
    "mysql-style error: code but no HTTP status");
  assert.equal(domainErrorOf(Object.assign(new Error("ENOENT /srv/secret"), { code: "ENOENT" })), null);
  assert.equal(domainErrorOf({ status: 200, message: "ok" }), null, "non-error status is not a domain error");
  assert.equal(domainErrorOf({ status: 302, message: "redirect" }), null);
  assert.equal(domainErrorOf({ status: 400.5, message: "fractional" }), null);
  assert.equal(domainErrorOf({ status: "404", message: "string status" }), null);
  assert.equal(domainErrorOf({ status: 404, message: "" }), null);
  assert.equal(domainErrorOf(null), null);
  assert.equal(domainErrorOf("boom"), null);
  assert.equal(domainErrorOf(undefined), null);
});

test("isStaleSending: only sending rows older than the threshold", () => {
  assert.equal(STALE_SENDING_MINUTES, 30);
  assert.equal(isStaleSending({ status: "sending", createdAt: minsAgo(31) }, NOW), true);
  assert.equal(isStaleSending({ status: "sending", createdAt: minsAgo(30) }, NOW), false, "boundary is not stale");
  assert.equal(isStaleSending({ status: "sending", createdAt: minsAgo(2) }, NOW), false, "in-flight send left alone");
  assert.equal(isStaleSending({ status: "queued", createdAt: minsAgo(600) }, NOW), false);
  assert.equal(isStaleSending({ status: "sent", createdAt: minsAgo(600) }, NOW), false);
  assert.equal(isStaleSending({ status: "failed", createdAt: minsAgo(600) }, NOW), false);
  assert.equal(isStaleSending({ status: "sending", createdAt: "not-a-date" }, NOW), false, "unreadable date never tasks");
  assert.equal(isStaleSending({ status: "sending", createdAt: minsAgo(10) }, NOW, 5), true, "threshold overridable");
});

test("planSweep: stale sending becomes an owner task, never a resend/requeue", () => {
  const actions = planSweep({ now: NOW, sendingMessages: [
    { id: "m-stale", createdAt: minsAgo(90), status: "sending", leadId: "lead-1" },
    { id: "m-fresh", createdAt: minsAgo(3), status: "sending" },
    { id: "m-sent", createdAt: minsAgo(900), status: "sent" },
  ] });
  assert.equal(actions.length, 1);
  assert.equal(actions[0].kind, "message_sending_stale_task");
  assert.equal(actions[0].id, "m-stale");
  assert.equal(actions[0].data?.leadId, "lead-1");
  assert.match(actions[0].message, /NOT auto-resent and NOT requeued/);
  assert.ok(!actions.some((a) => /resend|requeue|redispatch/.test(a.kind) && a.id === "m-stale"),
    "no send-path action for the ambiguous message");
});

test("validateDealPatch: stage enum and finite non-negative value", () => {
  for (const stage of DEAL_STAGES)
    assert.deepEqual(validateDealPatch({ stage }), { ok: true, value: { stage } }, stage);
  assert.equal(validateDealPatch({ stage: "banana" }).ok, false);
  assert.equal(validateDealPatch({ stage: 42 }).ok, false);
  assert.deepEqual(validateDealPatch({}), { ok: true, value: {} }, "empty patch stays a no-op");
  assert.deepEqual(validateDealPatch({ stage: null, valueUsd: null }), { ok: true, value: {} },
    "null = absent, as the old ?? behaviour");
  assert.deepEqual(validateDealPatch({ valueUsd: 0 }), { ok: true, value: { valueUsd: "0" } });
  assert.deepEqual(validateDealPatch({ valueUsd: "1250.50" }), { ok: true, value: { valueUsd: "1250.5" } },
    "numeric string still accepted");
  for (const valueUsd of [-1, "-5", NaN, Infinity, -Infinity, "abc", "", true, {}, []])
    assert.equal(validateDealPatch({ valueUsd }).ok, false, `valueUsd=${String(valueUsd)}`);
});

test("validateTaskPatch: status enum, absent still means done", () => {
  for (const status of TASK_STATUSES)
    assert.deepEqual(validateTaskPatch({ status }), { ok: true, value: { status } }, status);
  assert.deepEqual(validateTaskPatch({}), { ok: true, value: { status: "done" } },
    "long-standing PATCH contract preserved");
  assert.deepEqual(validateTaskPatch({ status: null }), { ok: true, value: { status: "done" } });
  assert.equal(validateTaskPatch({ status: "snoozed" }).ok, false);
  assert.equal(validateTaskPatch({ status: "DONE" }).ok, false, "case-sensitive enum");
  assert.deepEqual(validateTaskPatch({ status: "open", title: "Call the owner" }),
    { ok: true, value: { status: "open", title: "Call the owner" } });
  assert.equal(validateTaskPatch({ title: 42 }).ok, false);
  assert.equal(validateTaskPatch({ title: "  " }).ok, false);
});

test("parsePreviewParams: defaults, clamps, and 400-worthy values", () => {
  assert.deepEqual(parsePreviewParams({}), { ok: true, value: { newLimit: 100 } });
  assert.deepEqual(parsePreviewParams({ newLimit: "", spacingMinutes: "", horizonDays: null }),
    { ok: true, value: { newLimit: 100 } }, "empty = absent, as before");
  assert.deepEqual(parsePreviewParams({ newLimit: "25", spacingMinutes: "15", horizonDays: "3" }),
    { ok: true, value: { newLimit: 25, spacingMinutes: 15, horizonDays: 3 } }, "query strings parse");
  assert.deepEqual(parsePreviewParams({ newLimit: 9999, spacingMinutes: 99999, horizonDays: 9999 }),
    { ok: true, value: { newLimit: 500, spacingMinutes: 1440, horizonDays: 90 } }, "oversized clamps");
  assert.deepEqual(parsePreviewParams({ newLimit: 0 }), { ok: true, value: { newLimit: 0 } });
  assert.deepEqual(parsePreviewParams({ newLimit: 10.9 }), { ok: true, value: { newLimit: 10 } });
  for (const q of [{ newLimit: "abc" }, { newLimit: -1 }, { newLimit: NaN }, { newLimit: Infinity },
    { spacingMinutes: "soon" }, { spacingMinutes: 0 }, { spacingMinutes: -12 },
    { horizonDays: "later" }, { horizonDays: 0 }, { horizonDays: -7 },
    { newLimit: true }, { spacingMinutes: [] }, { horizonDays: {} }])
    assert.equal(parsePreviewParams(q).ok, false, JSON.stringify(q));
});

test("cleanSuppressionDomain: normalises real domains, rejects garbage", () => {
  assert.equal(cleanSuppressionDomain("Example.TEST"), "example.test");
  assert.equal(cleanSuppressionDomain("https://www.example.test/path?q=1"), "example.test");
  assert.equal(cleanSuppressionDomain("mail.example.test:8443"), "mail.example.test");
  assert.equal(cleanSuppressionDomain("example.test."), "example.test", "trailing dot");
  assert.equal(cleanSuppressionDomain("xn--nxasmq6b.example.test"), "xn--nxasmq6b.example.test");
  for (const badDomain of ["", "  ", "localhost", "not a domain", "exa mple.test", "-example.test",
    "example-.test", "example..test", ".example.test", "example.test-", "foo@bar.test",
    "example.123", "192.168.0.1", "under_score.test", "example", null, undefined, 42])
    assert.equal(cleanSuppressionDomain(badDomain), null, String(badDomain));
});

test("planSuppressionRow: invalid domains counted, email+domain reported not dropped", () => {
  assert.deepEqual(planSuppressionRow("person@example.test", ""),
    { action: "email", domain: null, invalidRow: false, invalidDomain: false,
      domainNotImported: false, problems: [] });
  const both = planSuppressionRow("person@example.test", "example.test");
  assert.equal(both.action, "email", "email row kept");
  assert.equal(both.domain, null, "whole domain NOT silently suppressed");
  assert.equal(both.domainNotImported, true, "but reported");
  assert.match(both.problems[0].reason, /domain not imported/);
  const badDomainWithEmail = planSuppressionRow("person@example.test", "not a domain");
  assert.equal(badDomainWithEmail.action, "email");
  assert.equal(badDomainWithEmail.invalidDomain, true);
  assert.match(badDomainWithEmail.problems[0].reason, /invalid domain/);
  assert.deepEqual(planSuppressionRow("", "https://www.example.test/x"),
    { action: "domain", domain: "example.test", invalidRow: false, invalidDomain: false,
      domainNotImported: false, problems: [] });
  const badDomainOnly = planSuppressionRow("", "garbage!!");
  assert.equal(badDomainOnly.action, "skip");
  assert.equal(badDomainOnly.invalidRow, true);
  assert.equal(badDomainOnly.invalidDomain, true);
  const neither = planSuppressionRow("", "");
  assert.equal(neither.action, "skip");
  assert.match(neither.problems[0].reason, /no email or domain/);
  const badEmail = planSuppressionRow("not-an-email", "example.test");
  assert.equal(badEmail.action, "skip");
  assert.equal(badEmail.problems[0].domain, "example.test", "domain on a skipped row is named, not vanished");
});
