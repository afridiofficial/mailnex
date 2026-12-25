// Timezones, send windows, mailbox choice, capacity and health.
// Pure functions, Intl only (no Luxon dependency). Times in the DB stay UTC;
// conversion happens here at the edge. Never use new Date().getHours() for this.

export interface SendWindow { startHour?: number; endHour?: number; days?: number[] }

/** PRD default: weekdays, 09:00–16:00 in the PROSPECT's local time. Days: 0=Sun … 6=Sat. */
export const DEFAULT_WINDOW: Required<SendWindow> = { startHour: 9, endHour: 16, days: [1, 2, 3, 4, 5] };

const ZONES: Record<string, string> = {
  US: "America/New_York", GB: "Europe/London", UK: "Europe/London", AU: "Australia/Sydney",
  CA: "America/Toronto", DE: "Europe/Berlin", IE: "Europe/Dublin", NZ: "Pacific/Auckland",
  NL: "Europe/Amsterdam", FR: "Europe/Paris", AE: "Asia/Dubai", BD: "Asia/Dhaka", IN: "Asia/Kolkata",
  SG: "Asia/Singapore", ZA: "Africa/Johannesburg", ES: "Europe/Madrid", IT: "Europe/Rome", SE: "Europe/Stockholm",
};

/** Country → representative timezone. SPEC: big countries use their main business zone
 *  (US = Eastern) unless the lead carries a real timezone; unknown = UTC, never Dhaka. */
export function countryTimezone(c?: string | null): string {
  return (c && ZONES[c.trim().toUpperCase()]) || "UTC";
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function localParts(now: Date, tz: string): { day: number; hour: number; minute: number } {
  let f = formatters.get(tz);
  if (!f) {
    try { f = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }); }
    catch { f = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }); }
    formatters.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(now).map((x) => [x.type, x.value]));
  return { day: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday), hour: Number(p.hour) % 24, minute: Number(p.minute) };
}

export function isInSendWindow(now: Date, tz: string, win?: SendWindow): boolean {
  const w = { ...DEFAULT_WINDOW, ...win };
  const { day, hour, minute } = localParts(now, tz);
  const mins = hour * 60 + minute;
  return w.days.includes(day) && mins >= w.startHour * 60 && mins < w.endHour * 60;
}

/** `from` itself if already inside the window, else the next window opening.
 *  15-minute search from the UTC hour: exact for every real UTC offset (all are
 *  multiples of 15 min), DST included, and cheap (≤ 8 days of steps). */
export function nextSendWindow(from: Date, tz: string, win?: SendWindow): Date {
  if (isInSendWindow(from, tz, win)) return new Date(from);
  const base = Math.floor(from.getTime() / 3600e3) * 3600e3;
  for (let i = 1; i <= 8 * 24 * 4; i++) {
    const c = new Date(base + i * 15 * 60e3);
    if (c.getTime() <= from.getTime()) continue;
    if (isInSendWindow(c, tz, win)) return c;
  }
  return new Date(from.getTime() + 24 * 3600e3); // unreachable for any sane window
}

/** Small deterministic jitter so sends don't all land on the hour (no spintax, no tricks —
 *  just not robotically simultaneous). Seeded by a string so retries keep the same slot. */
export function jitterMinutes(seed: string, max = 45): number {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return Math.abs(h) % (max + 1);
}

/** Eligible = healthy/warming, under its rolling cap, health not known-bad.
 *  Best = healthy and lightly loaded: health minus a load penalty. Sticky per sequence
 *  is the caller's job (assign once at enrollment). */
export function chooseMailbox<T extends { id: string; status: string; dailyCap: number; healthScore?: number | null; sentLast24h?: number }>(boxes: T[]): T | undefined {
  const eligible = boxes.filter(
    (b) => ["healthy", "warming"].includes(b.status) && (b.sentLast24h ?? 0) < b.dailyCap && (b.healthScore == null || b.healthScore >= 60),
  );
  const rank = (b: T) => (b.healthScore ?? 70) + (b.status === "healthy" ? 5 : 0) - ((b.sentLast24h ?? 0) / Math.max(1, b.dailyCap)) * 50;
  return eligible.sort((a, b) => rank(b) - rank(a) || a.id.localeCompare(b.id))[0];
}

/**
 * How many NEW prospects can start today without starving follow-ups
 * (07-SENDING-DELIVERABILITY §6): use 80% of eligible capacity, reserve the
 * follow-ups already due, the rest is for new prospects. If more than 1 in 5
 * mailboxes is resting/burned/disconnected, start nobody new — follow-ups continue.
 */
export function capacityPlan(input: { mailboxes: { dailyCap: number; status: string }[]; followUpsDue: number; sequenceSteps?: number; globalCap?: number }): { totalCap: number; followUpReserved: number; newProspectsToday: number; note: string } {
  const eligible = input.mailboxes.filter((m) => ["healthy", "warming"].includes(m.status));
  const raw = eligible.reduce((s, m) => s + m.dailyCap, 0);
  const totalCap = input.globalCap != null ? Math.min(raw, input.globalCap) : raw;
  const usable = Math.floor(totalCap * 0.8);
  const followUpReserved = Math.min(usable, Math.max(0, input.followUpsDue));
  const unhealthy = input.mailboxes.length - eligible.length;
  const steps = input.sequenceSteps ?? 4;
  if (!eligible.length) return { totalCap, followUpReserved: 0, newProspectsToday: 0, note: "No healthy or warming mailbox — nothing can send. Reconnect or add a mailbox." };
  if (unhealthy / input.mailboxes.length > 0.2)
    return { totalCap, followUpReserved, newProspectsToday: 0, note: `${unhealthy} of ${input.mailboxes.length} mailboxes are resting, burned or disconnected (more than 1 in 5), so no new prospects start today. Follow-ups still go out.` };
  const newProspectsToday = Math.max(0, usable - followUpReserved);
  return {
    totalCap, followUpReserved, newProspectsToday,
    note: `${eligible.length} mailbox(es), ${totalCap} emails/day cap, using 80% (${usable}) to stay safe. ${followUpReserved} reserved for follow-ups due, so ${newProspectsToday} new prospect(s) can start today. Each new prospect means up to ${steps} emails over the sequence, so this number shrinks as follow-ups build up — that is expected, not a bug.`,
  };
}

/** 0–100 mailbox health (07 §5, adapted to the inputs we actually have):
 *  DNS 35 · bounce rate 25 · complaints 20 · state 20. <60 rest, <30 burned. */
export function mailboxHealthScore(input: { spfOk?: boolean; dkimOk?: boolean; dmarcOk?: boolean; mxOk?: boolean; bounceRate?: number; complaints?: number; sent?: number; status?: string }): { score: number; reasons: string[] } {
  const reasons: string[] = [];
  let score = 0;
  const dns: [boolean | undefined, number, string][] = [
    [input.spfOk, 8, "SPF"], [input.dkimOk, 12, "DKIM"], [input.dmarcOk, 8, "DMARC"], [input.mxOk, 7, "MX"],
  ];
  for (const [ok, pts, name] of dns) {
    if (ok) score += pts;
    else reasons.push(ok === false ? `${name} record is missing or wrong (-${pts})` : `${name} has not been checked yet (-${pts})`);
  }
  const sent = input.sent ?? 0;
  const rate = input.bounceRate == null ? 0 : input.bounceRate > 1 ? input.bounceRate / 100 : input.bounceRate;
  if (sent < 20) { score += 25; if (sent) reasons.push(`Only ${sent} sends so far — too few to judge bounce rate`); }
  else if (rate < 0.01) score += 25;
  else if (rate < 0.02) { score += 18; reasons.push(`Bounce rate ${(rate * 100).toFixed(1)}% is creeping up`); }
  else if (rate < 0.03) { score += 10; reasons.push(`Bounce rate ${(rate * 100).toFixed(1)}% is high — check list quality`); }
  else reasons.push(`Bounce rate ${(rate * 100).toFixed(1)}% is over the 3% safety line`);
  if ((input.complaints ?? 0) === 0) score += 20;
  else reasons.push(`${input.complaints} spam complaint(s) in the last 30 days (-20)`);
  const statePts: Record<string, number> = { healthy: 20, warming: 14, resting: 5, burned: 0, disconnected: 0 };
  score += input.status ? (statePts[input.status] ?? 10) : 15;
  if (input.status === "burned" || input.status === "disconnected") reasons.push(`Mailbox is ${input.status}`);
  if (input.status === "warming") reasons.push("Still warming up — cap stays low on purpose");
  score = Math.max(0, Math.min(100, Math.round(score)));
  if (!reasons.length) reasons.push("DNS clean, bounces low, no complaints.");
  return { score, reasons };
}
