import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { countryTimezone, isInSendWindow, nextSendWindow, chooseMailbox, capacityPlan, mailboxHealthScore, jitterMinutes } from "../packages/core/src/schedule.ts";
import { classifyInbound, parseBounce, autoActionFor, extractReturnDate } from "../packages/core/src/classify.ts";

const fx = JSON.parse(readFileSync(new URL("./fixtures/inbound.json", import.meta.url), "utf8"));

test("country timezones, unknown is UTC not Dhaka", () => {
  assert.equal(countryTimezone("US"), "America/New_York");
  assert.equal(countryTimezone("GB"), "Europe/London");
  assert.equal(countryTimezone("uk"), "Europe/London");
  assert.equal(countryTimezone("AU"), "Australia/Sydney");
  assert.equal(countryTimezone("CA"), "America/Toronto");
  assert.equal(countryTimezone("DE"), "Europe/Berlin");
  assert.equal(countryTimezone(null), "UTC");
  assert.equal(countryTimezone("ZZ"), "UTC");
});

test("send window is prospect-local, weekdays 09–16, DST included", () => {
  const ny = "America/New_York", london = "Europe/London";
  assert.equal(isInSendWindow(new Date("2026-12-15T15:00:00Z"), ny), true);   // Tue 10:00 EST
  assert.equal(isInSendWindow(new Date("2026-12-15T13:00:00Z"), ny), false);  // Tue 08:00 EST
  assert.equal(isInSendWindow(new Date("2026-12-15T21:00:00Z"), ny), false);  // Tue 16:00 EST, window closed
  assert.equal(isInSendWindow(new Date("2026-12-12T15:00:00Z"), ny), false);  // Saturday
  assert.equal(isInSendWindow(new Date("2026-12-15T10:00:00Z"), london), true);
  assert.equal(isInSendWindow(new Date("2027-07-13T13:00:00Z"), ny), true);   // Tue 09:00 EDT (DST)
  assert.equal(isInSendWindow(new Date("2027-07-13T08:00:00Z"), london), true); // Tue 09:00 BST
  assert.equal(isInSendWindow(new Date("2026-12-15T15:00:00Z"), ny, { days: [2, 3, 4], startHour: 9, endHour: 12 }), true);
  assert.equal(isInSendWindow(new Date("2026-12-14T15:00:00Z"), ny, { days: [2, 3, 4] }), false); // Monday, Tue–Thu campaign
  assert.equal(isInSendWindow(new Date("2026-12-15T15:00:00Z"), "Not/AZone"), true); // falls back to UTC, never throws
});

test("nextSendWindow: now if inside, Monday 09:00 local from a weekend, exact on the hour", () => {
  const inside = new Date("2026-12-15T15:37:00Z");
  assert.equal(nextSendWindow(inside, "America/New_York").toISOString(), inside.toISOString());
  assert.equal(nextSendWindow(new Date("2026-12-12T10:00:00Z"), "Europe/London").toISOString(), "2026-12-14T09:00:00.000Z");
  assert.equal(nextSendWindow(new Date("2026-12-15T22:00:00Z"), "America/New_York").toISOString(), "2026-12-16T14:00:00.000Z"); // Wed 09:00 EST
  assert.equal(nextSendWindow(new Date("2026-12-15T02:00:00Z"), "Asia/Kolkata").toISOString(), "2026-12-15T03:30:00.000Z"); // 09:00 IST, half-hour offset
});

test("chooseMailbox skips capped, resting, burned and unhealthy boxes", () => {
  const boxes = [
    { id: "a", status: "healthy", dailyCap: 20, healthScore: 95, sentLast24h: 20 },
    { id: "b", status: "resting", dailyCap: 20, healthScore: 99, sentLast24h: 0 },
    { id: "c", status: "healthy", dailyCap: 20, healthScore: 45, sentLast24h: 0 },
    { id: "d", status: "healthy", dailyCap: 20, healthScore: 90, sentLast24h: 18 },
    { id: "e", status: "warming", dailyCap: 10, healthScore: 85, sentLast24h: 0 },
  ];
  assert.equal(chooseMailbox(boxes)?.id, "e"); // lightly loaded beats nearly-full
  assert.equal(chooseMailbox(boxes.slice(0, 3)), undefined);
  assert.equal(chooseMailbox([{ id: "x", status: "warming", dailyCap: 5 }])?.id, "x"); // unknown health is allowed
});

test("capacity reserves follow-ups first and stops new prospects when mailboxes are hurt", () => {
  const healthy = Array.from({ length: 5 }, () => ({ dailyCap: 20, status: "healthy" }));
  const plan = capacityPlan({ mailboxes: healthy, followUpsDue: 30, sequenceSteps: 4 });
  assert.equal(plan.totalCap, 100);
  assert.equal(plan.followUpReserved, 30);
  assert.equal(plan.newProspectsToday, 50); // 80% usable − 30 reserved
  assert.match(plan.note, /80%/);
  assert.equal(capacityPlan({ mailboxes: healthy, followUpsDue: 500 }).newProspectsToday, 0);
  assert.equal(capacityPlan({ mailboxes: healthy, followUpsDue: 0, globalCap: 40 }).totalCap, 40);
  const hurt = capacityPlan({ mailboxes: [...healthy.slice(0, 3), { dailyCap: 20, status: "resting" }, { dailyCap: 20, status: "burned" }], followUpsDue: 5 });
  assert.equal(hurt.newProspectsToday, 0);
  assert.equal(hurt.followUpReserved, 5);
  assert.match(hurt.note, /Follow-ups still go out/);
  assert.equal(capacityPlan({ mailboxes: [], followUpsDue: 3 }).newProspectsToday, 0);
});

test("mailbox health: clean DNS scores high, complaints and bounces sink it", () => {
  const good = mailboxHealthScore({ spfOk: true, dkimOk: true, dmarcOk: true, mxOk: true, bounceRate: 0.004, complaints: 0, sent: 400, status: "healthy" });
  assert.equal(good.score, 100);
  const bad = mailboxHealthScore({ spfOk: true, dkimOk: false, dmarcOk: false, mxOk: true, bounceRate: 0.06, complaints: 2, sent: 400, status: "resting" });
  assert.ok(bad.score < 30, String(bad.score));
  assert.ok(bad.reasons.some((r) => /DKIM/.test(r)) && bad.reasons.some((r) => /complaint/.test(r)));
  assert.ok(mailboxHealthScore({ spfOk: true, dkimOk: true, dmarcOk: true, mxOk: true, sent: 4, bounceRate: 0.25, status: "warming" }).score >= 90); // too few sends to judge
  assert.equal(jitterMinutes("enr1-step1"), jitterMinutes("enr1-step1"));
  assert.ok(jitterMinutes("enr1-step1") <= 45);
});

test("bounce taxonomy", () => {
  assert.deepEqual([parseBounce(fx.hardBounce.body).kind, parseBounce(fx.hardBounce.body).code], ["hard", "5.1.1"]);
  assert.equal(parseBounce(fx.softBounceFull.body).kind, "soft");
  assert.equal(parseBounce("550 5.4.5 Daily user sending limit exceeded").kind, "rate_limited");
  assert.equal(parseBounce("535 5.7.8 Username and Password not accepted, authentication failed").kind, "auth");
  assert.equal(parseBounce("550 5.7.26 This message does not have authentication information or fails DMARC").kind, "content");
  assert.equal(parseBounce("450 4.2.0 Temporary failure").kind, "soft");
  assert.equal(parseBounce("something odd happened").kind, "unknown");
});

test("inbound fixtures classify correctly, with return dates and high stakes", () => {
  const c = (k: string) => classifyInbound(fx[k]);
  assert.equal(c("hardBounce").category, "hard_bounce");
  assert.equal(c("softBounceFull").category, "soft_bounce");
  assert.equal(c("delayed").category, "soft_bounce");
  assert.equal(c("ooo").category, "out_of_office");
  assert.equal(c("ooo").returnDate, "2027-01-05");
  assert.equal(c("stop").category, "unsubscribe");
  assert.ok(c("stop").confidence >= 0.99);
  assert.equal(c("complaint").category, "complaint");
  assert.equal(c("complaint").highStakes, true);
  assert.equal(c("findings").category, "asks_for_findings");
  assert.equal(c("meeting").category, "meeting_ready");
  assert.equal(c("price").category, "objection");
  assert.equal(c("price").highStakes, true);
  assert.equal(c("notNow").category, "not_now");
  assert.equal(c("wrongPerson").category, "wrong_person");
  assert.equal(c("ticket").category, "auto_reply");
  assert.equal(classifyInbound({ subject: "Re: hello", body: "Hmm." }).category, "other");
  assert.equal(classifyInbound({ body: "Please unsubscribe me and stop emailing this address." }).category, "unsubscribe");
  assert.equal(classifyInbound({ body: "Sounds interesting, tell me more about how this works." }).category, "interested");
  assert.equal(extractReturnDate("back on January 5th, 2027"), "2027-01-05");
  assert.equal(extractReturnDate("returning 2027-02-14"), "2027-02-14");
});

test("a complaint that also says unsubscribe is a complaint, not a quiet opt-out", () => {
  assert.equal(classifyInbound({ body: "Unsubscribe me. This is spam and I am reporting this to the ICO." }).category, "complaint");
});

test("auto-actions: price and complaints always need the owner, demo never auto-sends", () => {
  for (const mode of ["demo", "manual", "assisted", "autopilot"]) {
    assert.equal(autoActionFor("complaint", mode).needsthe owner, true, mode);
    assert.equal(autoActionFor("complaint", mode).autoSendAllowed, false, mode);
    assert.equal(autoActionFor("objection", mode).needsthe owner, true, mode);
    assert.equal(autoActionFor("objection", mode).autoSendAllowed, false, mode);
  }
  assert.equal(autoActionFor("unsubscribe").suppress, "unsubscribe");
  assert.equal(autoActionFor("hard_bounce").suppress, "hard_bounce");
  assert.equal(autoActionFor("out_of_office").stopSequence, false);
  assert.equal(autoActionFor("auto_reply").stopSequence, false);
  assert.equal(autoActionFor("interested", "demo").needsthe owner, true);
  assert.equal(autoActionFor("meeting_ready", "demo").needsthe owner, true);
  assert.equal(autoActionFor("meeting_ready", "demo").autoSendAllowed, false);
  assert.equal(autoActionFor("meeting_ready", "autopilot").autoSendAllowed, true);
  assert.ok(autoActionFor("other").createTask);
});
