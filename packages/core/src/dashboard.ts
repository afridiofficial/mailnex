// Pure aggregate math for the MailNex dashboard summary. No I/O, so the
// honesty rules are unit-tested: a rate with nothing behind it is null
// (never a fake 0%), a funnel step that counts a different population
// gets no conversion, and averages over no observations are null.
// Scales, fixed here so the UI never guesses:
//   rates / conversions / coverage values .... 0–1
//   confidence averages ...................... 0–100
//   money .................................... integer cents (schema: value_usd)

export const round4 = (n: number) => Math.round(n * 10000) / 10000;
const round1 = (n: number) => Math.round(n * 10) / 10;

/** {value,numerator,denominator}. value null when denominator is 0. */
export function ratio(numerator: number, denominator: number, note?: string) {
  return {
    value: denominator > 0 ? round4(numerator / denominator) : null,
    numerator, denominator,
    ...(note || denominator === 0
      ? { note: note ?? "Not measured yet — denominator is zero." } : {}),
  };
}

/** Average of the observations that exist; null when there are none. */
export function avgOrNull(values: (number | null | undefined)[], scale: "raw" | "percent" = "raw") {
  const xs = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (!xs.length) return null;
  const mean = xs.reduce((s, v) => s + v, 0) / xs.length;
  return round1(scale === "percent" ? mean * 100 : mean);
}

export function ageHours(at: Date | string | null | undefined, now = new Date()): number | null {
  if (!at) return null;
  const t = at instanceof Date ? at.getTime() : new Date(at).getTime();
  return Number.isNaN(t) ? null : round1(Math.max(0, (now.getTime() - t) / 3600e3));
}

/** USD numeric/string from the DB -> integer cents. Junk/null is 0 cents
 *  only because the column defaults to 0; it is never an invented value. */
export function toCents(usd: string | number | null | undefined): number {
  const n = Number(usd ?? 0);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

export interface FunnelStep { key: string; label: string; count: number; definition?: string }
/** Conversion from the previous step, ONLY when it means something:
 *  previous 0 -> null; count > previous -> null (the steps count different
 *  populations, e.g. bookings made on the public page vs positive threads,
 *  so a >100% "conversion" would be a lie). First step is always null. */
export function buildFunnel(steps: FunnelStep[]) {
  return steps.map((s, i) => {
    const prev = i ? steps[i - 1] : null;
    let conversionFromPrevious: number | null = null;
    let note: string | undefined;
    if (!prev) note = "Start of the funnel.";
    else if (prev.count === 0) note = `No rate — nothing at "${prev.label}" yet.`;
    else if (s.count > prev.count)
      note = `No rate — ${s.count} here vs ${prev.count} at "${prev.label}"; the steps count different populations, so a percentage would mislead.`;
    else conversionFromPrevious = round4(s.count / prev.count);
    return { key: s.key, label: s.label, count: s.count, conversionFromPrevious,
      ...(s.definition ? { definition: s.definition } : {}), ...(note ? { note } : {}) };
  });
}

/** ICP score bands. Null score counts as unscored 0 (the column default),
 *  scores are clamped into 0–100 so a stray 140 cannot vanish. */
export const SCORE_BANDS: [string, number, number][] = [
  ["0–39", 0, 39], ["40–59", 40, 59], ["60–74", 60, 74], ["75–89", 75, 89], ["90–100", 90, 100],
];
export function scoreBands(scores: (number | null | undefined)[]) {
  const out = SCORE_BANDS.map(([label]) => ({ label, count: 0 }));
  for (const raw of scores) {
    const s = Math.min(100, Math.max(0, typeof raw === "number" && Number.isFinite(raw) ? raw : 0));
    const i = SCORE_BANDS.findIndex(([, lo, hi]) => s >= lo && s <= hi);
    if (i >= 0) out[i].count++;
  }
  return out;
}

/** [{label,count}] sorted desc, blanks become "Not set" (said, not hidden). */
export function countBy(labels: (string | null | undefined)[], limit = 12) {
  const m = new Map<string, number>();
  for (const l of labels) {
    const k = (l ?? "").trim() || "Not set";
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return [...m.entries()].map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)).slice(0, limit);
}

/** Sequence step recorded in a send's idempotency key ("…-step1",
 *  "…:step2:send"). Messages have no step column; this is the record the
 *  sender actually wrote. Untagged sends (demo tests, booking mail) -> null. */
export function stepFromIdempotencyKey(key: string | null | undefined): number | null {
  const m = /(?:^|[-_:])step(\d{1,2})(?:$|[-_:])/.exec(key ?? "");
  const n = m ? Number(m[1]) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= 12 ? n : null;
}

export interface ThreadMessage { threadId?: string | null; direction: string; at: Date }
/** Mean hours from an inbound message to the next outbound in the same
 *  thread. null when no thread has ever been answered — not 0. */
export function speedToReplyHours(messages: ThreadMessage[]): number | null {
  const byThread = new Map<string, ThreadMessage[]>();
  for (const m of messages) {
    if (!m.threadId) continue;
    byThread.set(m.threadId, [...(byThread.get(m.threadId) ?? []), m]);
  }
  const gaps: number[] = [];
  for (const rows of byThread.values()) {
    const sorted = [...rows].sort((a, b) => a.at.getTime() - b.at.getTime());
    let waiting: Date | null = null;
    for (const m of sorted) {
      if (m.direction === "inbound") waiting ??= m.at;
      else if (waiting) { gaps.push((m.at.getTime() - waiting.getTime()) / 3600e3); waiting = null; }
    }
  }
  return gaps.length ? round1(gaps.reduce((s, v) => s + v, 0) / gaps.length) : null;
}

/** Bounded limit/offset for list endpoints (never unbounded, never negative). */
export function pageParams(q: any, fallback = 50, max = 200) {
  const n = (v: any, d: number) => (Number.isFinite(Number(v)) && v !== undefined && v !== "" ? Math.floor(Number(v)) : d);
  return {
    limit: Math.min(max, Math.max(1, n(q?.limit, fallback))),
    offset: Math.max(0, n(q?.offset, 0)),
  };
}

/** Strip bearer-style tokens out of stored copy before it leaves the API.
 *  Outbound bodies contain a live one-click unsubscribe URL and headers
 *  carry the same token; the dashboard must never hand either back. */
export function redactTokens(text: string | null | undefined): string {
  return String(text ?? "")
    .replace(/(\/api\/public\/(?:unsubscribe|audit)\/)[A-Za-z0-9_-]+/g, "$1[redacted]")
    .replace(/(\/(?:u|a)\/)[A-Za-z0-9_-]{16,}/g, "$1[redacted]")
    .replace(/(\/api\/booking\/manage\/)[A-Za-z0-9_-]+/g, "$1[redacted]")
    .replace(/(\/t\/[oc]\/)[A-Za-z0-9_.-]+/g, "$1[redacted]");
}
