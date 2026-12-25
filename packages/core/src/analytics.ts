// Honest analytics math. Pure functions so Dhaka-day bucketing, denominators
// and campaign attribution are unit-tested without a database.
// Definitions (also returned by the API, so the UI never has to guess):
//   sent          outbound messages, by sentAt (createdAt fallback)
//   replies       inbound messages, by createdAt
//   positive      classifications interested / meeting_ready / asks_for_findings
//   booked        bookings, by when the booking was made (createdAt), not the call date
//   blocked       events whose type starts with send.blocked
//   draftsCreated drafts, by createdAt
// Zeros are real counted zeros for days in the window, never invented data.
export const POSITIVE = ["interested", "meeting_ready", "asks_for_findings"];
export const ANALYTICS_TZ = "Asia/Dhaka";

export function clampDays(raw: unknown, fallback = 28): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(90, Math.max(1, Math.floor(n)));
}
/** Cached Intl formatters. NEVER construct one per row: measured Wave 8,
 *  200k throwaway DateTimeFormats took a bare Node process from 61 MB to
 *  3.35 GB RSS (ICU native allocations glibc does not return), and 100
 *  dashboard summaries took the API from 294 MB to 5.0 GB RSS with a
 *  158 MB heap. A formatter is immutable and thread-safe to reuse. */
const _formatters = new Map<string, Intl.DateTimeFormat>();
export function cachedDateTimeFormat(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = locale + "|" + JSON.stringify(options);
  let f = _formatters.get(key);
  if (!f) { f = new Intl.DateTimeFormat(locale, options); _formatters.set(key, f); }
  return f;
}
export const tzDayKey = (d: Date, tz = ANALYTICS_TZ) =>
  cachedDateTimeFormat("en-CA", { timeZone: tz }).format(d); // YYYY-MM-DD

/** Last `days` calendar days in tz, ending today in tz. Steps by calendar
 *  date (UTC noon arithmetic) so DST/tz offsets cannot skip or repeat a day. */
export function tzDays(days: number, now = new Date(), tz = ANALYTICS_TZ): string[] {
  const today = tzDayKey(now, tz);
  const base = new Date(today + "T12:00:00Z").getTime();
  return Array.from({ length: days }, (_, i) =>
    new Date(base - (days - 1 - i) * 86400e3).toISOString().slice(0, 10));
}
export function bucketByDay(keys: string[], dates: (Date | string | null | undefined)[], tz = ANALYTICS_TZ): number[] {
  const m = new Map(keys.map((k) => [k, 0]));
  for (const raw of dates) {
    if (!raw) continue;
    const d = raw instanceof Date ? raw : new Date(raw);
    if (Number.isNaN(d.getTime())) continue;
    const k = tzDayKey(d, tz);
    if (m.has(k)) m.set(k, m.get(k)! + 1);
  }
  return keys.map((k) => m.get(k)!);
}
export interface SeriesInputs {
  sent: (Date | string | null)[]; replies: (Date | string | null)[];
  positive: (Date | string | null)[]; booked: (Date | string | null)[];
  blocked: (Date | string | null)[]; draftsCreated: (Date | string | null)[];
}
export function buildSeries(days: number, input: SeriesInputs, now = new Date(), tz = ANALYTICS_TZ) {
  const keys = tzDays(days, now, tz);
  const cols = Object.fromEntries(
    (Object.keys(input) as (keyof SeriesInputs)[]).map((k) => [k, bucketByDay(keys, input[k], tz)])) as Record<keyof SeriesInputs, number[]>;
  return keys.map((date, i) => ({
    date, sent: cols.sent[i], replies: cols.replies[i], positive: cols.positive[i],
    booked: cols.booked[i], blocked: cols.blocked[i], draftsCreated: cols.draftsCreated[i],
  }));
}
/** Rate with its denominator kept attached. null (not 0) when unmeasured. */
export function rateWithDenominator(numerator: number, denominator: number) {
  return {
    count: numerator, denominator,
    rate: denominator > 0 ? Math.round((numerator / denominator) * 10000) / 10000 : null,
    note: denominator === 0 ? "Not measured yet — nothing sent in this window."
      : denominator < 100 ? `n=${denominator} sent — too small to judge; the PRD bounce rule needs 100+ sends.`
      : `n=${denominator} sent.`,
  };
}
export interface CampaignRow { id: string; name: string; status?: string | null }
export function aggregateCampaigns(input: {
  campaigns: CampaignRow[];
  enrollments: { id: string; campaignId: string; leadId: string }[];
  outbound: { enrollmentId?: string | null }[];          // exact attribution
  inboundLeadIds: (string | null | undefined)[];          // by enrolled lead
  positiveLeadIds: (string | null | undefined)[];
  bookings: { campaignId?: string | null; leadId?: string | null }[];
}) {
  const enrCampaign = new Map(input.enrollments.map((e) => [e.id, e.campaignId]));
  return input.campaigns.map((c) => {
    const mine = input.enrollments.filter((e) => e.campaignId === c.id);
    const leadIds = new Set(mine.map((e) => e.leadId));
    const distinct = (ids: (string | null | undefined)[]) =>
      new Set(ids.filter((x): x is string => !!x && leadIds.has(x))).size;
    const sent = input.outbound.filter((m) => m.enrollmentId && enrCampaign.get(m.enrollmentId) === c.id).length;
    const booked = input.bookings.filter((b) =>
      b.campaignId ? b.campaignId === c.id : !!b.leadId && leadIds.has(b.leadId)).length;
    return {
      id: c.id, name: c.name, status: c.status ?? null,
      prospects: leadIds.size, enrolled: mine.length, sent,
      replied: distinct(input.inboundLeadIds), positive: distinct(input.positiveLeadIds), booked,
    };
  });
}
