// Wave 2: pacing/slots (incl. real Redis races), verification, import pipeline.
import test from "node:test";
import assert from "node:assert/strict";
import { planSends, reserveSendSlot, capFreeAt, nextStepDueAt, type PlanCandidate, type PlanMailbox } from "../packages/core/src/pacing.ts";
import { isInSendWindow } from "../packages/core/src/schedule.ts";
import { canEnroll, getVerifier, invalidRate, isVerificationFresh, mapMillionVerifier, millionVerifier, mockVerifier } from "../packages/core/src/verification.ts";
import { analyzeImport, detectMapping, parseCsvText, parseXlsx } from "../packages/core/src/imports.ts";
import { makeXlsx } from "./helpers-xlsx.ts";

const NOW = new Date("2026-12-15T15:00:00Z"); // Tuesday 10:00 New York
const box = (over: Partial<PlanMailbox> = {}): PlanMailbox => ({ id: "mb1", email: "a@out.test", status: "healthy", dailyCap: 15, healthScore: 90, sentAt: [], ...over });
const cand = (i: number, over: Partial<PlanCandidate> = {}): PlanCandidate =>
  ({ id: `c${i}`, leadId: `l${i}`, email: `p${i}@brand${i}.test`, country: "US", step: 2, dueAt: NOW, score: 80 - i, subject: "Re: tracking", ...over });

test("planner: follow-ups first, spacing, sticky mailbox, prospect window, skipped reasons", () => {
  const boxes = [box(), box({ id: "mb2", email: "b@out.test" })];
  const r = planSends([
    cand(1, { mailboxId: "mb2" }), cand(2), cand(3, { step: 1, score: 99 }),
    cand(4, { suppressed: true }), cand(5, { verification: "invalid" }),
    cand(6, { mailboxId: "gone" }), cand(7, { leadStatus: "replied" }),
  ], boxes, { now: NOW });
  assert.equal(r.planned.find((p) => p.candidateId === "c1")?.mailboxId, "mb2", "sticky mailbox kept mid-sequence");
  assert.deepEqual(r.skipped.map((s) => s.code).sort(), ["EMAIL_INVALID", "LEAD_STATUS", "STICKY_MAILBOX_UNAVAILABLE", "SUPPRESSED"]);
  for (const p of r.planned) assert.ok(isInSendWindow(p.sendAt, p.timezone), `${p.email} inside prospect window`);
  const perBox = new Map<string, number[]>();
  for (const p of r.planned) perBox.set(p.mailboxId, [...(perBox.get(p.mailboxId) ?? []), +p.sendAt].sort((a, b) => a - b));
  for (const times of perBox.values()) for (let i = 1; i < times.length; i++)
    assert.ok(times[i] - times[i - 1] >= 12 * 60e3, "at least 12 minutes between sends from one mailbox");
  assert.ok(r.planned.filter((p) => p.isFollowUp).length >= 2);
});

test("planner: rolling 24h cap pushes past the oldest send, not to midnight; global cap too", () => {
  const sentAt = [0, 1, 2].map((i) => new Date(+NOW - 23 * 3600e3 + i * 3600e3)); // cap 3, oldest 23h ago
  assert.equal(capFreeAt(sentAt.map((d) => +d), +NOW, 3), +sentAt[0] + 86400e3 + 60e3);
  const r = planSends([cand(1)], [box({ dailyCap: 3, sentAt })], { now: NOW });
  assert.ok(+r.planned[0].sendAt >= +sentAt[0] + 86400e3, "waits for the rolling window");
  assert.ok(isInSendWindow(r.planned[0].sendAt, "America/New_York"));
  const g = planSends([cand(1), cand(2), cand(3)], [box(), box({ id: "mb2", email: "b@out.test" })],
    { now: NOW, globalCap: 2, demoWindowOverride: true });
  const firstDay = g.planned.filter((p) => +p.sendAt < +NOW + 86400e3 - 3600e3);
  assert.ok(firstDay.length <= 2, `global rolling cap holds (${firstDay.length})`);
});

test("planner: follow-up reservation starves new prospects, never follow-ups; catch-all slow lane", () => {
  const followUps = Array.from({ length: 10 }, (_, i) => cand(i));
  const fresh = Array.from({ length: 10 }, (_, i) => cand(100 + i, { step: 1 }));
  const r = planSends([...fresh, ...followUps], [box({ dailyCap: 15 })], { now: NOW, horizonDays: 10 });
  assert.equal(r.planned.filter((p) => p.isFollowUp).length, 10, "every due follow-up planned");
  assert.ok(r.skipped.some((s) => s.code === "CAPACITY_RESERVED"), "extra new prospects held with a plain reason");
  assert.ok((r.summary.newProspects as number) <= 2, "80% of 15 = 12, minus 10 reserved = 2 new");
  const slow = planSends(Array.from({ length: 5 }, (_, i) => cand(i, { verification: "catch_all" })),
    [box({ dailyCap: 30 })], { now: NOW, demoWindowOverride: true, catchAllPerMailboxPerDay: 2, horizonDays: 10 });
  assert.ok(slow.planned.every((p) => p.lane === "slow"));
  const day1 = slow.planned.filter((p) => +p.sendAt <= +NOW + 86400e3);
  assert.ok(day1.length <= 3, `slow lane trickles (${day1.length} in first 24h incl. boundary)`);
});

test("planner: weekend/night due dates land in the next prospect window; demo override is explicit", () => {
  const sat = new Date("2026-12-19T04:00:00Z");
  const r = planSends([cand(1, { dueAt: sat })], [box()], { now: sat });
  assert.ok(isInSendWindow(r.planned[0].sendAt, "America/New_York"));
  assert.ok(+r.planned[0].sendAt > +sat + 86400e3, "not Saturday night");
  const demo = planSends([cand(1, { dueAt: sat })], [box()], { now: sat, demoWindowOverride: true });
  assert.ok(+demo.planned[0].sendAt < +sat + 3600e3, "only the explicit flag bypasses");
  assert.equal(demo.summary.demoWindowOverride, true);
  const due = nextStepDueAt(NOW, 3, "Europe/London", "enr1");
  assert.ok(isInSendWindow(due, "Europe/London"));
});

test("preview == scheduler: identical inputs give identical plans (one planSends)", () => {
  const input = () => planSends([cand(1), cand(2, { country: "GB" }), cand(3, { step: 1 }), cand(4, { verification: "catch_all" })],
    [box(), box({ id: "mb2", email: "b@out.test", sentAt: [new Date(+NOW - 3600e3)] })], { now: NOW });
  assert.deepEqual(JSON.parse(JSON.stringify(input())), JSON.parse(JSON.stringify(input())));
});

test("Redis slot reservation races: exactly cap winners, one spacing winner, idempotent", async (t) => {
  const { default: IORedis } = await import("ioredis");
  const redis = new IORedis(process.env.REDIS_URL ?? "redis://127.0.0.1:56379", { maxRetriesPerRequest: 1, lazyConnect: true, retryStrategy: () => null, enableOfflineQueue: false });
  redis.on("error", () => {});
  try { await redis.connect(); } catch { redis.disconnect(); t.skip("Redis not running in this environment"); return; }
  const prefix = `test:${Date.now()}:`;
  try {
    const capRace = await Promise.all(Array.from({ length: 20 }, (_, i) =>
      reserveSendSlot(redis, { mailboxId: "m1", slotAt: new Date(+NOW + i * 15 * 60e3), dailyCap: 5, spacingMinutes: 12, idempotencyKey: `cap-${i}`, keyPrefix: prefix })));
    assert.equal(capRace.filter((r) => r.ok).length, 5, "20 racers, cap 5, exactly 5 slots");
    assert.ok(capRace.filter((r) => !r.ok).every((r) => r.retryAt instanceof Date));
    const spacingRace = await Promise.all(Array.from({ length: 10 }, (_, i) =>
      reserveSendSlot(redis, { mailboxId: "m2", slotAt: NOW, dailyCap: 30, spacingMinutes: 12, idempotencyKey: `sp-${i}`, keyPrefix: prefix })));
    assert.equal(spacingRace.filter((r) => r.ok).length, 1, "same instant, one winner");
    const winner = spacingRace.findIndex((r) => r.ok);
    const again = await reserveSendSlot(redis, { mailboxId: "m2", slotAt: NOW, dailyCap: 30, idempotencyKey: `sp-${winner}`, keyPrefix: prefix });
    assert.equal(again.ok, true); assert.equal(again.code, "already_reserved", "crash/restart safe");
    const global = await Promise.all(Array.from({ length: 8 }, (_, i) =>
      reserveSendSlot(redis, { mailboxId: `g${i}`, slotAt: new Date(+NOW + i * 60e3), dailyCap: 30, spacingMinutes: 0, idempotencyKey: `gl-${i}`, globalCap: 3, keyPrefix: prefix })));
    assert.equal(global.filter((r) => r.ok).length, 3, "global cap across mailboxes");
  } finally {
    const keys = await redis.keys(prefix + "*"); if (keys.length) await redis.del(...keys);
    redis.disconnect();
  }
});

test("verification: mock deterministic, invalid never enrolls any mode, stale/catch-all rules", async () => {
  const v = mockVerifier();
  assert.equal((await v.verify("sarah@glow.test")).status, "valid");
  assert.equal((await v.verify("invalid@glow.test")).status, "invalid");
  assert.equal((await v.verify("noreply@glow.test")).status, "invalid");
  assert.equal((await v.verify("catchall@glow.test")).status, "catch_all");
  assert.equal((await v.verify("info@glow.test")).status, "risky");
  assert.equal((await v.verify("not-an-email")).status, "invalid");
  assert.equal((await v.verify("sarah@glow.test")).detail.mock, true, "mock says it is a mock");
  for (const mode of ["demo", "pilot", "live"] as const) {
    const d = canEnroll({ email: "x@y.test", verification: "invalid", mode });
    assert.equal(d.ok, false, mode); if (!d.ok) assert.equal(d.code, "EMAIL_INVALID");
  }
  assert.equal(canEnroll({ email: "x@y.test", verification: "valid", suppressed: true }).ok, false);
  assert.equal(canEnroll({ email: "x@y.test", mode: "live" }).ok, false, "unverified never sends real");
  assert.equal(canEnroll({ email: "x@y.test", mode: "demo" }).ok, true);
  const slow = canEnroll({ email: "x@y.com", verification: "catch_all", checkedAt: NOW, mode: "pilot", now: NOW });
  assert.ok(slow.ok && slow.lane === "slow");
  const stale = canEnroll({ email: "x@y.com", verification: "valid", checkedAt: new Date(+NOW - 91 * 86400e3), mode: "pilot", now: NOW });
  assert.equal(stale.ok, false); if (!stale.ok) assert.equal(stale.code, "VERIFICATION_STALE");
  assert.ok(isVerificationFresh(new Date(+NOW - 89 * 86400e3), NOW));
  assert.equal(invalidRate([{ status: "invalid" }, { status: "valid" }, { status: "unknown" }]).rate, 0.5);
  assert.equal(getVerifier({}).name, "mock", "no key = mock, never a silent live call");
});

test("MillionVerifier adapter: mapping + fake fetch, key never in errors (untested live)", async () => {
  assert.equal(mapMillionVerifier("a@b.com", { result: "ok" }).status, "valid");
  assert.equal(mapMillionVerifier("a@b.com", { result: "ok", role: true }).status, "risky");
  assert.equal(mapMillionVerifier("a@b.com", { result: "catch_all" }).status, "catch_all");
  assert.equal(mapMillionVerifier("a@b.com", { result: "invalid" }).status, "invalid");
  assert.equal(mapMillionVerifier("a@b.com", { result: "something-new" }).status, "unknown", "unknown shapes never become valid");
  assert.throws(() => millionVerifier({ apiKey: "" }), /VERIFICATION_API_KEY/);
  const fake = (async () => new Response(JSON.stringify({ result: "ok", quality: "good", credits: 42 }), { status: 200 })) as typeof fetch;
  const r = await millionVerifier({ apiKey: "unit-test-key", fetchFn: fake }).verify("A@B.com");
  assert.equal(r.status, "valid"); assert.equal(r.email, "a@b.com"); assert.equal(r.detail.untestedLive, true);
  const boom = (async () => new Response("no", { status: 401 })) as typeof fetch;
  await assert.rejects(millionVerifier({ apiKey: "SECRET-KEY-VALUE", fetchFn: boom }).verify("a@b.com"),
    (e: Error) => !e.message.includes("SECRET-KEY-VALUE"));
});

test("import: mapping aliases + explicit, custom fields kept, messy rows classified", () => {
  assert.equal(detectMapping(["Work Email", "Brand", "Store URL"]).email, "Work Email");
  const a = analyzeImport(parseCsvText(
    "email,Name,company,website,country,instagram,my_notes\n" +
    "Sarah@Glow.test,Sarah Khan,Glow,https://www.glow.test/shop,United Kingdom,@glow,met at expo\n" +
    "sarah@glow.test,Dupe,Glow,glow.test,UK,,\nbad-email,X,Y,,US,,\nnever@blocked.test,N,B,,US,,\nknown@x.test,K,X,,US,,\n"),
    { suppressedDomains: ["blocked.test"], existingEmails: ["known@x.test"] });
  assert.deepEqual(a.counts, { valid: 1, invalid: 1, duplicateInFile: 1, alreadyKnown: 1, suppressed: 1 });
  assert.equal(a.valid[0].email, "sarah@glow.test");
  assert.equal(a.valid[0].firstName, "Sarah"); assert.equal(a.valid[0].lastName, "Khan");
  assert.equal(a.valid[0].website, "glow.test"); assert.equal(a.valid[0].country, "GB");
  assert.equal(a.valid[0].customFields.instagram, "@glow", "the owner's own columns are never thrown away");
});

test("import: 1,000-row messy XLSX through the same pipeline as CSV, with timing", async () => {
  const rows: (string | number)[][] = [["Email Address", "First Name", "Brand", "Store URL", "Country", "Monthly Traffic", "Source Note"]];
  for (let i = 0; i < 1000; i++) {
    if (i % 20 === 0) rows.push([`not-an-email-${i}`, "Bad", "Bad Co", "", "US", i, "messy"]);            // 50 invalid
    else if (i % 20 === 1) rows.push([`founder1@brand1.test`, "Dupe", "Brand 1", "brand1.test", "US", i, "dupe"]); // dupes of i=1
    else if (i % 25 === 2) rows.push([`person${i}@blocked.test`, "No", "Blocked", "blocked.test", "US", i, "suppressed"]);
    else rows.push([`founder${i}@brand${i}.test`, `F${i}`, `Brand ${i}`, `https://brand${i}.test/`, i % 2 ? "US" : "United Kingdom", 1000 + i, `note ${i}`]);
  }
  const t0 = Date.now();
  const table = await parseXlsx(makeXlsx(rows));
  const parseMs = Date.now() - t0;
  const t1 = Date.now();
  const a = analyzeImport(table, { suppressedDomains: ["blocked.test"] });
  const analyzeMs = Date.now() - t1;
  console.log(`  [import] 1000-row XLSX parse ${parseMs}ms, analysis ${analyzeMs}ms, counts ${JSON.stringify(a.counts)}`);
  assert.equal(a.total, 1000);
  assert.equal(a.counts.invalid, 50);
  assert.ok(a.counts.duplicateInFile >= 48, `dupes ${a.counts.duplicateInFile}`);
  assert.ok(a.counts.suppressed >= 30);
  assert.equal(a.counts.valid + a.counts.invalid + a.counts.duplicateInFile + a.counts.suppressed + a.counts.alreadyKnown, 1000);
  assert.ok(a.valid[0].customFields["Monthly Traffic"] !== undefined, "numeric custom field kept");
  assert.ok(parseMs + analyzeMs < 10_000, "fast enough on this VM");
  // Same data as CSV => same verdicts (one pipeline).
  const csv = rows.map((r) => r.join(",")).join("\n");
  const b = analyzeImport(parseCsvText(csv), { suppressedDomains: ["blocked.test"] });
  assert.deepEqual(b.counts, a.counts);
  await assert.rejects(parseXlsx(Buffer.from("email,company\na@b.test,B")), /not a real \.xlsx/);
});
