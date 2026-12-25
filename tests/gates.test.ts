// Send gates: the tests that must never be allowed to fail quietly.
// Run: npx tsx --test tests/*.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { canSend, finalCheck, isDemoRecipient, type GateContext } from "../packages/core/src/gates.ts";

const demo = (over: Partial<GateContext> = {}): GateContext => ({
  now: new Date("2026-12-15T15:00:00Z"), killSwitch: false, sendingMode: "demo",
  externalSendingEnabled: false, to: "sarah@glowstudio.test", country: "US",
  leadStatus: "enrolled", campaignStatus: "active", draftApproved: true, lintClean: true,
  confidence: 0.88, mailboxStatus: "healthy", sentLast24h: 3, dailyCap: 15,
  inSendWindow: true, idempotencyKey: "enr1-step1", ...over,
});
const live = (over: Partial<GateContext> = {}): GateContext => demo({
  sendingMode: "live", externalSendingEnabled: true, dnsPass: true, to: "sarah@glowstudio.com",
  verification: "valid", signature: "MailNex Owner", businessAddress: "Dhaka, Bangladesh",
  mailboxHealth: 92, ...over,
});
const code = (d: ReturnType<typeof canSend>) => (d.kind === "allow" ? "ALLOW" : d.code);

test("demo happy path allows a .test recipient with no verification and no DNS", () => {
  assert.deepEqual(canSend(demo()), { kind: "allow" });
  assert.equal(canSend(demo({ verification: "unknown", dnsPass: false, mailboxHealth: 0 })).kind, "allow");
});

test("demo guard: only .test / example / localhost, and a caller flag cannot override it", () => {
  for (const to of ["a@x.test", "a@example.com", "a@sub.example.org", "a@localhost", "a@x.example"]) assert.equal(isDemoRecipient(to), true, to);
  for (const to of ["sarah@glowstudio.com", "a@test.com", "a@example.com.evil.com", "a@gmail.com"]) assert.equal(isDemoRecipient(to), false, to);
  assert.equal(code(canSend(demo({ to: "sarah@glowstudio.com" }))), "DEMO_ENV");
  assert.equal(code(canSend(demo({ to: "sarah@glowstudio.com", demoRecipient: true }))), "DEMO_ENV");
});

test("kill switch stops cold mail but booking confirmations still go out", () => {
  const d = canSend(demo({ killSwitch: true }));
  assert.equal(d.kind, "defer");
  assert.equal(code(d), "KILL_SWITCH");
  assert.equal(canSend(demo({ killSwitch: true, transactional: true, campaignStatus: "paused", inSendWindow: false, sentLast24h: 99, confidence: 0.1 })).kind, "allow");
  // ...but transactional never escapes the demo guard or duplicate detection
  assert.equal(code(canSend(demo({ killSwitch: true, transactional: true, to: "real@person.com" }))), "DEMO_ENV");
  assert.equal(code(canSend(demo({ transactional: true, alreadySent: true }))), "DUPLICATE");
  // a booker who once opted out of cold mail still gets the confirmation they asked for
  assert.equal(canSend(demo({ transactional: true, suppressed: true })).kind, "allow");
});

test("3-condition rule: pilot/live needs mode AND external sending AND passing DNS", () => {
  assert.equal(canSend(live()).kind, "allow");
  assert.equal(code(canSend(live({ externalSendingEnabled: false }))), "EXTERNAL_SENDING_DISABLED");
  assert.equal(code(canSend(live({ dnsPass: false }))), "DNS_FAILING");
  assert.equal(code(canSend(live({ dnsPass: undefined }))), "DNS_FAILING");
  assert.equal(code(canSend(live({ sendingMode: "pilot", dnsPass: false }))), "DNS_FAILING");
  assert.equal(canSend(live({ sendingMode: "pilot" })).kind, "allow");
});

test("suppression is checked LAST, and still blocks when everything else passes", () => {
  const d = canSend(live({ suppressed: true, suppressionReason: "unsubscribe" }));
  assert.equal(d.kind, "block");
  assert.equal(code(d), "SUPPRESSED");
  assert.match(d.kind === "allow" ? "" : d.message, /unsubscribe/);
  // every earlier problem is reported before suppression
  assert.equal(code(canSend(live({ suppressed: true, killSwitch: true }))), "KILL_SWITCH");
  assert.equal(code(canSend(live({ suppressed: true, dnsPass: false }))), "DNS_FAILING");
  assert.equal(code(canSend(live({ suppressed: true, alreadySent: true }))), "DUPLICATE");
  assert.equal(code(canSend(live({ suppressed: true, confidence: 0.4 }))), "LOW_CONFIDENCE");
  assert.equal(code(canSend(live({ suppressed: true, sentLast24h: 15 }))), "MAILBOX_CAP");
  assert.equal(code(canSend(live({ suppressed: true, inSendWindow: false }))), "OUTSIDE_SEND_WINDOW");
  assert.equal(code(canSend(live({ leadStatus: "suppressed" }))), "SUPPRESSED");
});

test("caps defer, in mailbox → campaign → global order", () => {
  assert.equal(code(canSend(demo({ sentLast24h: 15, dailyCap: 15 }))), "MAILBOX_CAP");
  assert.equal(canSend(demo({ sentLast24h: 15 })).kind, "defer");
  assert.equal(code(canSend(demo({ campaignSentToday: 50, campaignCap: 50 }))), "CAMPAIGN_CAP");
  assert.equal(code(canSend(demo({ globalSentToday: 60, globalCap: 60 }))), "GLOBAL_CAP");
  assert.equal(canSend(demo({ sentLast24h: 14, campaignSentToday: 49, campaignCap: 50 })).kind, "allow");
});

test("low confidence and dirty lint go to review, never to send (0–1 and 0–100 both work)", () => {
  assert.equal(canSend(demo({ confidence: 0.74 })).kind, "review");
  assert.equal(code(canSend(demo({ confidence: 74 }))), "LOW_CONFIDENCE");
  assert.equal(canSend(demo({ confidence: 88 })).kind, "allow");
  assert.equal(canSend(demo({ confidence: 0.75 })).kind, "allow");
  assert.equal(code(canSend(demo({ confidence: 0.8, confidenceThreshold: 0.9 }))), "LOW_CONFIDENCE");
  assert.equal(code(canSend(demo({ lintClean: false }))), "LINT_FAILED");
  assert.equal(code(canSend(demo({ draftApproved: false }))), "DRAFT_NOT_APPROVED");
});

test("duplicate idempotency key blocks, in every mode", () => {
  assert.equal(code(canSend(demo({ alreadySent: true }))), "DUPLICATE");
  assert.equal(canSend(live({ alreadySent: true })).kind, "block");
});

test("countries: US+GB by default, but the list is an input, not a lock", () => {
  assert.equal(canSend(demo({ country: "GB" })).kind, "allow");
  assert.equal(canSend(demo({ country: "UK" })).kind, "allow");
  assert.equal(code(canSend(demo({ country: "AU" }))), "COUNTRY_NOT_ALLOWED");
  assert.equal(canSend(demo({ country: "AU", allowedCountries: ["US", "GB", "AU", "CA"] })).kind, "allow");
  assert.equal(canSend(live({ country: null })).kind, "review");
});

test("verification: demo tolerates unknown, real sending never sends unverified", () => {
  assert.equal(code(canSend(live({ verification: "unknown" }))), "VERIFICATION_PENDING");
  assert.equal(code(canSend(live({ verification: null }))), "VERIFICATION_PENDING");
  assert.equal(canSend(live({ verification: "catch_all" })).kind, "review");
  assert.equal(code(canSend(live({ verification: "invalid" }))), "EMAIL_INVALID");
  assert.equal(code(canSend(demo({ verification: "invalid" }))), "EMAIL_INVALID");
});

test("mailbox state and health", () => {
  assert.equal(code(canSend(demo({ mailboxStatus: "burned" }))), "MAILBOX_BURNED");
  assert.equal(code(canSend(demo({ mailboxStatus: "disconnected" }))), "MAILBOX_DISCONNECTED");
  assert.equal(canSend(demo({ mailboxStatus: "resting" })).kind, "defer");
  assert.equal(canSend(live({ mailboxHealth: 59 })).kind, "defer");
  assert.equal(code(canSend(live({ mailboxHealth: 59 }))), "MAILBOX_HEALTH_LOW");
  assert.equal(canSend(live({ mailboxHealth: 20 })).kind, "block");
});

test("lead and campaign state, owner profile, window", () => {
  for (const leadStatus of ["replied", "bounced", "unsubscribed", "call_booked", "client"])
    assert.equal(code(canSend(demo({ leadStatus }))), "LEAD_STATUS", leadStatus);
  assert.equal(canSend(demo({ campaignStatus: "paused" })).kind, "defer");
  assert.equal(code(canSend(demo({ campaignStatus: "draft" }))), "CAMPAIGN_NOT_ACTIVE");
  assert.equal(code(canSend(live({ businessAddress: null }))), "NO_ADDRESS");
  assert.equal(code(canSend(live({ signature: " " }))), "NO_SIGNATURE");
  assert.equal(canSend(demo({ inSendWindow: false })).kind, "defer");
  assert.equal(code(canSend(demo({ to: "not-an-email" }))), "INVALID_EMAIL");
});

test("finalCheck re-reads the things that change while a job queues, suppression last", () => {
  assert.deepEqual(finalCheck({ ...live(), enrollmentActive: true }), { ok: true });
  assert.equal(finalCheck({ ...live(), killSwitch: true, suppressed: true }).ok, false);
  assert.equal((finalCheck({ ...live(), killSwitch: true, suppressed: true }) as { code: string }).code, "KILL_SWITCH");
  assert.equal((finalCheck({ ...live(), enrollmentActive: false, suppressed: true }) as { code: string }).code, "ENROLLMENT_INACTIVE");
  assert.equal((finalCheck({ ...live(), mailboxStatus: "burned", suppressed: true }) as { code: string }).code, "MAILBOX_UNAVAILABLE");
  assert.equal((finalCheck({ ...live(), alreadySent: true, suppressed: true }) as { code: string }).code, "DUPLICATE");
  assert.equal((finalCheck({ ...live(), suppressed: true, suppressionReason: "complaint" }) as { code: string }).code, "SUPPRESSED");
  assert.equal((finalCheck({ ...demo(), to: "real@person.com" }) as { code: string }).code, "DEMO_ENV");
  assert.deepEqual(finalCheck({ ...demo(), transactional: true, killSwitch: true, enrollmentActive: false }), { ok: true });
});
