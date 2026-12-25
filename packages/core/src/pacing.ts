// Follow-up pacing + scheduler depth (04-WORKERS-QUEUES §4, 07 §6, S1-14/S3-8).
//
// ONE planner, two callers: the worker's due-follow-ups job and the campaign
// preview API both call planSends(), so the preview cannot promise a schedule
// the scheduler would not produce (a unit test pins that they agree).
// Planning is NOT permission: every planned send still goes through canSend()
// + finalCheck() in the sender, suppression last. The planner only answers
// who / what / when / which mailbox, respecting:
//   follow-ups before new prospects (and new starts limited to the capacity
//   left after reserving due follow-ups), rolling 24h caps (mailbox, campaign,
//   global), per-mailbox spacing with seeded jitter, prospect-local send
//   windows, sticky mailbox per sequence, catch-all slow lane.
// The ONLY way past the send window is the explicit demoWindowOverride flag,
// which callers may set only in demo mode (the worker enforces that).

import { capacityPlan, countryTimezone, isInSendWindow, jitterMinutes, nextSendWindow, type SendWindow } from "./schedule.ts";

export interface PlanCandidate {
  id: string;                    // enrollment id, or lead id for a new start
  leadId?: string; email: string; country?: string | null; timezone?: string | null;
  step: number; dueAt?: Date | null; mailboxId?: string | null;  // sticky if set
  subject?: string; campaignId?: string; score?: number;
  verification?: string | null; suppressed?: boolean; leadStatus?: string;
  lane?: "normal" | "slow";
  mailboxPool?: string[];          // campaign pool: empty = any eligible mailbox
  window?: SendWindow;             // campaign window, prospect-local
}
export interface PlanMailbox {
  id: string; email: string; status: string; dailyCap: number;
  healthScore?: number | null;
  /** Actual send timestamps in (at least) the last 24h — rolling caps need times, not counts. */
  sentAt?: Date[];
}
export interface PlanOptions {
  now?: Date; spacingMinutes?: number; globalCap?: number; campaignCaps?: Record<string, number>;
  window?: SendWindow; demoWindowOverride?: boolean;
  catchAllPerMailboxPerDay?: number; horizonDays?: number; limitNewToCapacity?: boolean;
  sequenceSteps?: number;
}
export interface PlannedSend {
  candidateId: string; leadId?: string; email: string; step: number; isFollowUp: boolean;
  mailboxId: string; mailboxEmail: string; sendAt: Date; timezone: string;
  subject?: string; campaignId?: string; lane: "normal" | "slow"; idempotencyKey: string;
}
export interface SkippedSend { candidateId: string; email: string; code: string; reason: string }

const DAY = 86400e3;
export const laneFor = (c: PlanCandidate): "normal" | "slow" =>
  c.lane ?? (c.verification === "catch_all" || c.verification === "risky" ? "slow" : "normal");

/** Count of timestamps in the rolling 24h ending at t (exclusive of t-24h, inclusive of t). */
export const rollingCount = (times: number[], t: number) => times.filter((x) => x > t - DAY && x <= t).length;
/** Earliest t' >= t at which a rolling-24h cap has room again. */
export function capFreeAt(times: number[], t: number, cap: number): number {
  let cur = t;
  for (let i = 0; i < 200; i++) {
    const inWin = times.filter((x) => x > cur - DAY && x <= cur).sort((a, b) => a - b);
    if (inWin.length < cap) return cur;
    cur = inWin[inWin.length - cap] + DAY + 60e3; // oldest blocking send drops out
  }
  return cur;
}

export function planSends(candidates: PlanCandidate[], mailboxes: PlanMailbox[], opts: PlanOptions = {}):
  { planned: PlannedSend[]; skipped: SkippedSend[]; summary: Record<string, unknown> } {
  const now = opts.now ?? new Date();
  const spacing = (opts.spacingMinutes ?? 12) * 60e3;
  const slowCap = opts.catchAllPerMailboxPerDay ?? 2;
  const horizon = now.getTime() + (opts.horizonDays ?? 7) * DAY;
  const skipped: SkippedSend[] = [];
  const skip = (c: PlanCandidate, code: string, reason: string) => skipped.push({ candidateId: c.id, email: c.email, code, reason });

  const eligible = mailboxes.filter((m) => ["healthy", "warming"].includes(m.status) && (m.healthScore == null || m.healthScore >= 60));
  const boxTimes = new Map(eligible.map((m) => [m.id, (m.sentAt ?? []).map((d) => +d).sort((a, b) => a - b)]));
  const boxSlow = new Map(eligible.map((m) => [m.id, [] as number[]]));
  const campaignTimes = new Map<string, number[]>();
  const globalTimes: number[] = mailboxes.flatMap((m) => (m.sentAt ?? []).map((d) => +d)).sort((a, b) => a - b);

  // Hard exclusions first (the sender re-checks all of these; preview must not hide them).
  const live: PlanCandidate[] = [];
  for (const c of candidates) {
    if (c.suppressed || c.leadStatus === "suppressed") skip(c, "SUPPRESSED", "On the do-not-email list — never scheduled.");
    else if (c.verification === "invalid") skip(c, "EMAIL_INVALID", "Verification says this address does not exist — invalid never enrolls or sends.");
    else if (["replied", "bounced", "unsubscribed", "call_booked", "client", "finished"].includes(c.leadStatus ?? ""))
      skip(c, "LEAD_STATUS", `Lead is ${c.leadStatus}; sequence is over.`);
    else live.push(c);
  }
  if (!eligible.length) {
    for (const c of live) skip(c, "NO_MAILBOX", "No healthy or warming mailbox — nothing can send.");
    return { planned: [], skipped, summary: { planned: 0, followUps: 0, newProspects: 0, note: "No eligible mailbox." } };
  }

  const followUps = live.filter((c) => c.step > 1).sort((a, b) => (+(a.dueAt ?? now)) - (+(b.dueAt ?? now)) || a.id.localeCompare(b.id));
  let fresh = live.filter((c) => c.step <= 1).sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || a.id.localeCompare(b.id));
  // Follow-up reservation: new starts only get the capacity follow-ups don't need.
  const plan = capacityPlan({ mailboxes: mailboxes.map((m) => ({ dailyCap: m.dailyCap, status: m.status })),
    followUpsDue: followUps.length, sequenceSteps: opts.sequenceSteps ?? 4, globalCap: opts.globalCap });
  if (opts.limitNewToCapacity !== false && fresh.length > plan.newProspectsToday) {
    for (const c of fresh.slice(plan.newProspectsToday))
      skip(c, "CAPACITY_RESERVED", `Held back today: follow-ups are reserved first (${plan.followUpReserved} slots), so only ${plan.newProspectsToday} new prospect(s) start. Not lost — first in line tomorrow.`);
    fresh = fresh.slice(0, plan.newProspectsToday);
  }

  const planned: PlannedSend[] = [];
  for (const c of [...followUps, ...fresh]) {
    const lane = laneFor(c);
    const tz = c.timezone || countryTimezone(c.country);
    const sticky = c.mailboxId ? eligible.find((m) => m.id === c.mailboxId) : undefined;
    if (c.mailboxId && !sticky) { // sticky mailbox resting/burned: sequences wait, threads stay intact
      skip(c, "STICKY_MAILBOX_UNAVAILABLE", "Its mailbox is resting, burned or disconnected. The sequence waits rather than moving mailbox mid-thread.");
      continue;
    }
    const pool = c.mailboxPool?.length ? eligible.filter((m) => c.mailboxPool!.includes(m.id)) : eligible;
    if (!sticky && !pool.length) { skip(c, "POOL_UNAVAILABLE", "No mailbox in this campaign's pool is healthy or warming. It will not borrow another campaign's mailbox."); continue; }
    const box = sticky ?? [...pool].sort((a, b) =>
      (rollingCount(boxTimes.get(a.id)!, +now) / Math.max(1, a.dailyCap)) - (rollingCount(boxTimes.get(b.id)!, +now) / Math.max(1, b.dailyCap))
      || a.id.localeCompare(b.id))[0];
    const times = boxTimes.get(box.id)!;
    const campTimes = c.campaignId ? (campaignTimes.get(c.campaignId) ?? campaignTimes.set(c.campaignId, []).get(c.campaignId)!) : null;
    const campCap = c.campaignId ? opts.campaignCaps?.[c.campaignId] : undefined;
    const gap = lane === "slow" ? spacing * 3 : spacing;

    let t = Math.max(+now, c.dueAt ? +c.dueAt : +now) + jitterMinutes(c.id, 20) * 60e3 * (c.dueAt && +c.dueAt > +now ? 1 : 0);
    let ok = false;
    for (let i = 0; i < 60 && t <= horizon; i++) {
      const before = t;
      if (!opts.demoWindowOverride && !isInSendWindow(new Date(t), tz, c.window ?? opts.window))
        t = +nextSendWindow(new Date(t), tz, c.window ?? opts.window) + jitterMinutes(c.id, 30) * 60e3;
      t = capFreeAt(times, t, box.dailyCap);
      if (opts.globalCap) t = capFreeAt(globalTimes, t, opts.globalCap);
      if (campTimes && campCap) t = capFreeAt(campTimes, t, campCap);
      if (lane === "slow") t = capFreeAt(boxSlow.get(box.id)!, t, Math.max(1, slowCap));
      // Spacing: no other send from this mailbox within `gap` either side.
      const clash = times.filter((x) => Math.abs(x - t) < gap).sort((a, b) => b - a)[0];
      if (clash != null) t = clash + gap + jitterMinutes(c.id + i, 5) * 60e3;
      if (t === before) { ok = true; break; }
    }
    if (!ok || t > horizon) { skip(c, "BEYOND_HORIZON", `No slot inside the ${opts.horizonDays ?? 7}-day horizon under caps, spacing and the prospect's send window.`); continue; }
    times.push(t); times.sort((a, b) => a - b);
    globalTimes.push(t); campTimes?.push(t);
    if (lane === "slow") boxSlow.get(box.id)!.push(t);
    planned.push({ candidateId: c.id, leadId: c.leadId, email: c.email, step: c.step, isFollowUp: c.step > 1,
      mailboxId: box.id, mailboxEmail: box.email, sendAt: new Date(t), timezone: tz, subject: c.subject,
      campaignId: c.campaignId, lane, idempotencyKey: `${c.id}:step${c.step}:send` });
  }
  planned.sort((a, b) => +a.sendAt - +b.sendAt || a.candidateId.localeCompare(b.candidateId));
  return { planned, skipped, summary: {
    planned: planned.length, followUps: planned.filter((p) => p.isFollowUp).length,
    newProspects: planned.filter((p) => !p.isFollowUp).length, slowLane: planned.filter((p) => p.lane === "slow").length,
    skipped: skipped.length, capacity: plan, demoWindowOverride: !!opts.demoWindowOverride,
    note: "Same planSends() the worker runs. Every send still passes canSend + finalCheck at send time, suppression last.",
  } };
}

// --- Redis slot reservation (Lua, atomic) -----------------------------------
// Two workers racing for the last slot of a mailbox: exactly one wins. The
// script checks rolling-24h cap AND spacing on the mailbox zset, plus the
// global cap, and writes both zsets — all in one Redis step, no read-then-write
// window. Same member again = idempotent success (crash/restart safe).
export const RESERVE_SLOT_LUA = `
-- KEYS[1]=mailbox zset KEYS[2]=global zset
-- ARGV: slot_ms, mailbox_cap, spacing_ms, member, global_cap (0=none)
local slot=tonumber(ARGV[1]); local cap=tonumber(ARGV[2]); local spacing=tonumber(ARGV[3])
local member=ARGV[4]; local gcap=tonumber(ARGV[5]); local DAY=86400000
local existing=redis.call('ZSCORE',KEYS[1],member)
if existing then return {1,'already_reserved',tonumber(existing)} end
redis.call('ZREMRANGEBYSCORE',KEYS[1],'-inf',slot-DAY-3600000)
local inwin=redis.call('ZRANGEBYSCORE',KEYS[1],slot-DAY+1,slot,'WITHSCORES')
if (#inwin/2) >= cap then return {0,'mailbox_cap',tonumber(inwin[2])+DAY+60000} end
local near=redis.call('ZRANGEBYSCORE',KEYS[1],slot-spacing+1,slot+spacing-1,'WITHSCORES')
if #near > 0 then return {0,'spacing',tonumber(near[#near])+spacing} end
if gcap > 0 then
  redis.call('ZREMRANGEBYSCORE',KEYS[2],'-inf',slot-DAY-3600000)
  local g=redis.call('ZRANGEBYSCORE',KEYS[2],slot-DAY+1,slot,'WITHSCORES')
  if (#g/2) >= gcap then return {0,'global_cap',tonumber(g[2])+DAY+60000} end
end
redis.call('ZADD',KEYS[1],slot,member)
if gcap > 0 then redis.call('ZADD',KEYS[2],slot,member) end
redis.call('PEXPIRE',KEYS[1],DAY+7*DAY); redis.call('PEXPIRE',KEYS[2],DAY+7*DAY)
return {1,'reserved',slot}`;

export interface RedisLike { eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown> }
export const slotKey = (mailboxId: string) => `ces:slots:mbx:${mailboxId}`;
export const GLOBAL_SLOT_KEY = "ces:slots:global";

export async function reserveSendSlot(redis: RedisLike, input: {
  mailboxId: string; slotAt: Date; dailyCap: number; spacingMinutes?: number;
  idempotencyKey: string; globalCap?: number; keyPrefix?: string;
}): Promise<{ ok: boolean; code: string; slotAt?: Date; retryAt?: Date }> {
  const p = input.keyPrefix ?? "";
  const r = await redis.eval(RESERVE_SLOT_LUA, 2, p + slotKey(input.mailboxId), p + GLOBAL_SLOT_KEY,
    +input.slotAt, input.dailyCap, (input.spacingMinutes ?? 12) * 60e3, input.idempotencyKey, input.globalCap ?? 0) as [number, string, number];
  return r[0] === 1
    ? { ok: true, code: r[1], slotAt: new Date(Number(r[2])) }
    : { ok: false, code: r[1], retryAt: new Date(Number(r[2])) };
}

/** Permanent send failure returns the capacity (04 §4). */
export async function releaseSendSlot(redis: RedisLike & { zrem(k: string, m: string): Promise<unknown> },
  mailboxId: string, idempotencyKey: string, keyPrefix = "") {
  await redis.zrem(keyPrefix + slotKey(mailboxId), idempotencyKey);
  await redis.zrem(keyPrefix + GLOBAL_SLOT_KEY, idempotencyKey);
}

/** Next step due date: delay days, then into the prospect's window (04 §4). */
export function nextStepDueAt(from: Date, delayDays: number, tz: string, seed: string, opts: { window?: SendWindow; demoWindowOverride?: boolean } = {}): Date {
  const base = new Date(+from + delayDays * DAY);
  if (opts.demoWindowOverride) return base;
  const inWin = nextSendWindow(base, tz, opts.window);
  return new Date(+inWin + jitterMinutes(seed, 45) * 60e3);
}
export const SEQUENCE_DELAY_DAYS = [0, 3, 7, 14]; // PRD 4-step; delays from step 1
