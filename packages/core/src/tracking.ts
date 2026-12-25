// Open/click tracking — the honest version.
//
// Why there were no open stats before this wave: MailNex sent plain text
// only, with no pixel and no rewritten links, so opens were never measured
// (and the dashboard refused to print a fake 0%). This module adds the
// measurement, with the caveats built into the math rather than a footnote:
//
//  · OFF by default, per campaign. Plain text is still always sent; the
//    HTML alternative exists only when tracking is on for that campaign.
//  · Apple Mail Privacy Protection pre-fetches every pixel, Gmail proxies
//    images, and corporate scanners (SafeLinks/Proofpoint/Mimecast…) open
//    and click before a human sees the mail. Every event is CLASSIFIED and
//    rates are reported human-likely AND raw, never one blended lie.
//  · A rate needs tracked sends. No tracked sends = null + a state word
//    ('tracking_off' / 'not_measured'), never 0%.
//  · Tokens are HMAC-signed and opaque (uuids only, no email). Click
//    destinations are resolved server-side from an allowlist — the query
//    string is never consulted, so this can never become an open redirector.
//  · No raw IP is stored. ip_hash = sha256(secret + ip).
import crypto from "node:crypto";
import { appSecret } from "./secrets.ts";
import { tzDayKey, tzDays } from "./analytics.ts";

export type TrackingType = "open" | "click" | "audit_view" | "booking_view";
export type LinkKind = "audit" | "booking" | "site";
export type EventClass = "human_likely" | "machine_apple_mpp" | "machine_gmail_proxy"
  | "scanner" | "too_fast" | "unknown";
export const MACHINE_CLASSES: EventClass[] = ["machine_apple_mpp", "machine_gmail_proxy", "scanner", "too_fast"];

// ---- signed opaque tokens ---------------------------------------------------
export interface TrackingPayload { m: string; t: "open" | "click"; l?: LinkKind } // messageId, type, linkKind
const b64 = (s: string) => Buffer.from(s).toString("base64url");
const sign = (payload: string, secret: string) =>
  crypto.createHmac("sha256", secret).update(`mailnex-tracking.${payload}`).digest("base64url");

export function makeTrackingToken(p: TrackingPayload, secret = appSecret()): string {
  const payload = b64(JSON.stringify(p));
  return `${payload}.${sign(payload, secret)}`;
}
/** Timing-safe verify. Any tamper, truncation or wrong secret = null. */
export function verifyTrackingToken(token: string, secret = appSecret()): TrackingPayload | null {
  const [payload, sig] = String(token ?? "").split(".");
  if (!payload || !sig) return null;
  const expected = Buffer.from(sign(payload, secret));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  try {
    const p = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!/^[0-9a-f-]{36}$/i.test(p.m ?? "") || !["open", "click"].includes(p.t)) return null;
    if (p.l && !["audit", "booking", "site"].includes(p.l)) return null;
    return p as TrackingPayload;
  } catch { return null; }
}
export const hashIp = (ip: string | undefined | null, secret = appSecret()) =>
  ip ? crypto.createHash("sha256").update(`${secret}.${ip}`).digest("hex").slice(0, 32) : null;

// ---- classification ---------------------------------------------------------
// Patterns are the public, documented fingerprints. Apple MPP is the hard
// one: Apple fetches through its own proxy with a plain Mozilla UA, so UA
// alone cannot always prove it — the ApplePrivateRelay / MPP hints and the
// too-fast rule catch the obvious share, and the API says the rest is why
// open rate is a direction, not a number to steer by. Replies and booked
// calls stay the real scoreboard.
const SCANNERS: [RegExp, string][] = [
  [/safelinks|microsoft.*defender|office365|ms-office|bingpreview/i, "microsoft_safelinks"],
  [/proofpoint|urldefense|ppurl/i, "proofpoint"],
  [/mimecast/i, "mimecast"],
  [/barracuda/i, "barracuda"],
  [/cisco|ironport|url\.reputation/i, "cisco"],
  [/symantec|messagelabs|broadcom/i, "symantec"],
  [/fireeye|trellix|forcepoint|trendmicro|fortinet|zscaler/i, "security_scanner"],
  [/headlesschrome|phantomjs|puppeteer|playwright|curl\/|wget|python-requests|go-http-client|okhttp|libwww|httpclient|axios|node-fetch/i, "script"],
  [/bot\b|crawler|spider|slurp|preview|scanner|validator|monitor|uptime/i, "bot"],
];
export function uaClass(ua: string | undefined | null): string {
  const s = String(ua ?? "");
  if (!s.trim()) return "none";
  if (/GoogleImageProxy|ggpht|google.*proxy/i.test(s)) return "gmail_proxy";
  if (/ApplePrivateRelay|MailPrivacyProtection|apple.*mpp/i.test(s)) return "apple_mpp";
  for (const [re, name] of SCANNERS) if (re.test(s)) return name;
  if (/iPhone|iPad|Macintosh.*AppleWebKit/i.test(s) && /Mail|CFNetwork|Darwin/i.test(s)) return "apple_mail";
  if (/Outlook|Microsoft Office|MSOffice/i.test(s)) return "outlook";
  if (/Android/i.test(s)) return "android";
  if (/Mozilla\//.test(s)) return "browser";
  return "other";
}
export function classifyEvent(input: { userAgent?: string | null; sentAt?: Date | null;
  at?: Date; headers?: Record<string, string | undefined> }): { classification: EventClass; uaClass: string; reason: string } {
  const ua = String(input.userAgent ?? ""); const cls = uaClass(ua); const at = input.at ?? new Date();
  const seconds = input.sentAt ? (at.getTime() - input.sentAt.getTime()) / 1000 : null;
  if (cls === "gmail_proxy") return { classification: "machine_gmail_proxy", uaClass: cls,
    reason: "Gmail image proxy fetched it — a person may have opened it, but Gmail hides who and exactly when." };
  if (cls === "apple_mpp" || /private-relay|mask\.icloud/i.test(String(input.headers?.["x-forwarded-host"] ?? "")))
    return { classification: "machine_apple_mpp", uaClass: cls,
      reason: "Apple Mail Privacy Protection pre-fetches pixels whether or not anyone reads the email." };
  if (SCANNERS.some(([, n]) => n === cls))
    return { classification: "scanner", uaClass: cls,
      reason: "A security scanner or script fetched it before (or instead of) a person." };
  if (seconds != null && seconds >= 0 && seconds < 10)
    return { classification: "too_fast", uaClass: cls,
      reason: `${Math.max(0, Math.round(seconds))}s after sending — no human reads that fast; a filter or proxy did this.` };
  if (!ua.trim()) return { classification: "unknown", uaClass: cls, reason: "No user agent was sent, so this cannot be judged." };
  if (cls === "apple_mail" && seconds != null && seconds < 120)
    return { classification: "machine_apple_mpp", uaClass: cls,
      reason: "Apple Mail within two minutes of sending is usually Mail Privacy Protection pre-fetching, not a read." };
  return { classification: "human_likely", uaClass: cls,
    reason: "Looks like a real mail client at a human time. Still a hint, not proof — proxies blur this." };
}

/** The ONLY click destinations, resolved server-side. There is no parameter
 *  here a request can influence beyond the signed link kind, which is the
 *  whole point: an attacker-supplied ?url= is simply never read. */
export function clickDestination(kind: LinkKind | undefined, bases: { webBaseUrl: string; siteUrl: string },
  freshAuditToken?: string | null, signedRef?: string | null): string | null {
  const web = bases.webBaseUrl.replace(/\/+$/, "");
  // The signed ref lets /book report a booking_view for THIS message only;
  // anonymous visitors carry no ref and are never tracked.
  if (kind === "booking") return signedRef ? `${web}/book?ref=${encodeURIComponent(signedRef)}` : `${web}/book`;
  if (kind === "audit") return freshAuditToken ? `${web}/a/${freshAuditToken}` : null;
  if (kind === "site") {
    try { const u = new URL(bases.siteUrl);
      return ["http:", "https:"].includes(u.protocol) ? u.toString() : null; } catch { return null; }
  }
  return null;
}

// ---- HTML alternative (only when a campaign tracks) ------------------------
export const escapeHtml = (s: string) => String(s ?? "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Which of OUR links a URL in the copy is, if any. Unsubscribe is
 *  deliberately absent: the opt-out must work directly, untracked, always. */
export function ownLinkKind(url: string): LinkKind | null {
  if (/unsubscribe|\/u\//i.test(url)) return null;
  if (/\/a\/[A-Za-z0-9_-]+/.test(url) || /\/api\/public\/audit\//.test(url)) return "audit";
  if (/(^|\/)book(\b|\/|\?)/.test(url)) return "booking";
  try { const h = new URL(url).hostname.toLowerCase(); if (h === "example.com" || h === "www.example.com") return "site"; } catch { /* not a URL */ }
  return null;
}

/** Simple, personal-looking HTML from the plain text: paragraphs, our links
 *  rewritten to signed click tokens (when clicks are on), pixel last.
 *  No images, no tables, no marketing template — this is a 1:1 email. */
export function buildHtmlAlternative(input: { text: string; messageId: string; baseUrl: string;
  trackOpens: boolean; trackClicks: boolean; secret?: string }): string {
  const secret = input.secret ?? appSecret();
  const base = input.baseUrl.replace(/\/+$/, "");
  const linkify = (escaped: string) => escaped.replace(
    /(https?:\/\/[^\s<"]+|\/book\b|\/a\/[A-Za-z0-9_-]+)/g, (raw) => {
      const url = raw.replace(/&amp;/g, "&").replace(/[.,)]+$/, "");
      const tail = raw.slice(url.length);
      if (/unsubscribe|\/u\//i.test(url)) return `<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>${tail}`;
      const kind = ownLinkKind(url);
      if (kind && input.trackClicks) {
        const token = makeTrackingToken({ m: input.messageId, t: "click", l: kind }, secret);
        const label = kind === "booking" ? "Book a time" : kind === "audit" ? "See the findings" : "example.com";
        return `<a href="${base}/t/c/${token}">${/^https?:/.test(url) && url.length < 60 ? escapeHtml(url.replace(/^https?:\/\//, "")) : label}</a>${tail}`;
      }
      return /^https?:/.test(url) ? `<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>${tail}` : raw;
    });
  const paragraphs = String(input.text ?? "").split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
    .map((p) => `<p style="margin:0 0 14px">${linkify(escapeHtml(p)).replace(/\n/g, "<br>")}</p>`).join("\n");
  const pixel = input.trackOpens
    ? `\n<img src="${base}/t/o/${makeTrackingToken({ m: input.messageId, t: "open" }, secret)}" width="1" height="1" alt="" style="display:none">` : "";
  return `<!doctype html><html><body style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.55;color:#111827">\n${paragraphs}${pixel}\n</body></html>`;
}

// ---- stats math (pure, unit-tested) -----------------------------------------
export interface TrackedMessage { id: string; kind: string; campaignId?: string | null; step?: number | null;
  mailboxId?: string | null; trackOpens: boolean; trackClicks: boolean; sentAt?: Date | null; createdAt: Date }
export interface TrackingRow { type: string; messageId?: string | null; campaignId?: string | null;
  step?: number | null; classification: string; linkKind?: string | null; demo?: boolean; createdAt: Date }

const uniq = (rows: TrackingRow[]) => new Set(rows.map((r) => r.messageId).filter(Boolean)).size;
const r4 = (n: number) => Math.round(n * 10000) / 10000;

/** One measured-or-not block. `state` is what the UI prints instead of a
 *  number when there is nothing honest to print. */
export function measuredRate(input: { unique: number; denominator: number; anyTrackingOn: boolean;
  what: string }) {
  if (input.denominator > 0)
    return { measured: true, state: "measured" as const, rate: r4(input.unique / input.denominator),
      unique: input.unique, denominator: input.denominator,
      note: input.denominator < 100
        ? `n=${input.denominator} tracked sends — too small to steer by. ${input.what}`
        : input.what };
  return { measured: false, rate: null, unique: input.unique, denominator: 0,
    state: (input.anyTrackingOn ? "not_measured" : "tracking_off") as "not_measured" | "tracking_off",
    note: input.anyTrackingOn
      ? "Tracking is on, but nothing tracked has been sent yet, so there is no rate — not 0%."
      : "Tracking is off for every campaign, so opens and clicks were never measured. This is not 0%." };
}

export function trackingStats(input: { messages: TrackedMessage[]; events: TrackingRow[];
  campaigns: { id: string; name: string; status?: string; trackOpens: boolean; trackClicks: boolean }[];
  mailboxes?: { id: string; email: string }[]; days?: number; now?: Date; demo?: boolean }) {
  const now = input.now ?? new Date(); const days = input.days ?? 30;
  const dayKeys = tzDays(days, now); const window = new Set(dayKeys);
  // `days` is a real Asia/Dhaka cohort window, not just the chart length:
  // sends and events outside it do not leak into the headline counts.
  const messages = input.messages.filter((m) => window.has(tzDayKey(m.sentAt ?? m.createdAt)));
  const events = input.events.filter((e) => window.has(tzDayKey(e.createdAt)));
  const cold = messages.filter((m) => ["cold", "followup"].includes(m.kind));
  const trackedOpens = cold.filter((m) => m.trackOpens);
  const trackedClicks = cold.filter((m) => m.trackClicks);
  const coldIds = new Set(cold.map((m) => m.id));
  const of = (type: string, pool = events) => pool.filter((e) => e.type === type);
  const coldEvents = events.filter((e) => e.messageId && coldIds.has(e.messageId));
  const human = (rows: TrackingRow[]) => rows.filter((e) => e.classification === "human_likely");
  const machine = (rows: TrackingRow[]) => rows.filter((e) => (MACHINE_CLASSES as string[]).includes(e.classification));
  const anyOpensOn = input.campaigns.some((c) => c.trackOpens);
  const anyClicksOn = input.campaigns.some((c) => c.trackClicks);

  const block = (type: "open" | "click", tracked: TrackedMessage[], anyOn: boolean, what: string) => {
    const rows = of(type, coldEvents);
    return {
      total: rows.length, uniqueRaw: uniq(rows),
      humanLikely: { total: human(rows).length, unique: uniq(human(rows)) },
      machine: { total: machine(rows).length, unique: uniq(machine(rows)),
        byClass: Object.fromEntries([...new Set(machine(rows).map((r) => r.classification))]
          .map((c) => [c, machine(rows).filter((r) => r.classification === c).length])) },
      unknown: rows.filter((r) => r.classification === "unknown").length,
      // Headline = human-likely. Raw kept beside it, labelled, because
      // hiding the machine share would be its own kind of lie.
      ...measuredRate({ unique: uniq(human(rows)), denominator: tracked.length, anyTrackingOn: anyOn, what }),
      rawRate: tracked.length ? r4(uniq(rows) / tracked.length) : null,
      rawNote: "Raw includes Apple/Gmail proxies and scanners. Never compare it with another tool's headline.",
    };
  };
  const opens = block("open", trackedOpens, anyOpensOn,
    "Human-likely unique opens ÷ tracked cold+follow-up sends. Apple MPP means even this overstates reads.");
  const clicks = { ...block("click", trackedClicks, anyClicksOn,
      "Human-likely unique clicks ÷ tracked cold+follow-up sends. Scanners click links too."),
    byLink: Object.fromEntries(["audit", "booking", "site"].map((k) =>
      [k, of("click", coldEvents).filter((e) => e.linkKind === k).length])) };

  // Demo test sends are measured SEPARATELY, so a Mailpit proof can never
  // dress itself up as prospect behaviour.
  const testMsgs = messages.filter((m) => m.kind === "test" && (m.trackOpens || m.trackClicks));
  const testIds = new Set(testMsgs.map((m) => m.id));
  const testEvents = events.filter((e) => e.messageId && testIds.has(e.messageId));

  const group = (key: (m: TrackedMessage) => string | null | undefined, label: (k: string) => string) => {
    const keys = [...new Set(cold.map(key).filter(Boolean) as string[])];
    return keys.map((k) => {
      const mine = cold.filter((m) => key(m) === k); const ids = new Set(mine.map((m) => m.id));
      const ev = events.filter((e) => e.messageId && ids.has(e.messageId));
      const oT = mine.filter((m) => m.trackOpens).length, cT = mine.filter((m) => m.trackClicks).length;
      return { id: k, label: label(k), sent: mine.length, trackedOpens: oT, trackedClicks: cT,
        opensUniqueHuman: uniq(human(of("open", ev))), clicksUniqueHuman: uniq(human(of("click", ev))),
        openRate: oT ? r4(uniq(human(of("open", ev))) / oT) : null,
        clickRate: cT ? r4(uniq(human(of("click", ev))) / cT) : null };
    }).sort((a, b) => b.sent - a.sent);
  };
  const campName = new Map(input.campaigns.map((c) => [c.id, c.name]));
  const boxName = new Map((input.mailboxes ?? []).map((m) => [m.id, m.email]));
  const perDay = (rows: { createdAt: Date }[]) => {
    const m = new Map(dayKeys.map((k) => [k, 0]));
    for (const r of rows) { const k = tzDayKey(r.createdAt); if (m.has(k)) m.set(k, m.get(k)! + 1); }
    return m;
  };
  const dSent = perDay(trackedOpens.length || trackedClicks.length
    ? [...new Map([...trackedOpens, ...trackedClicks].map((m) => [m.id, { createdAt: m.sentAt ?? m.createdAt }])).values()] : []);
  const dOpen = perDay(human(of("open", coldEvents))); const dClick = perDay(human(of("click", coldEvents)));
  const dMachine = perDay(machine(of("open", coldEvents)));

  return {
    demo: !!input.demo, timezone: "Asia/Dhaka", windowDays: days,
    tracking: { campaignsWithOpens: input.campaigns.filter((c) => c.trackOpens).length,
      campaignsWithClicks: input.campaigns.filter((c) => c.trackClicks).length,
      campaigns: input.campaigns.length, anyOpensOn, anyClicksOn,
      coldSent: cold.length, trackedOpenSends: trackedOpens.length, trackedClickSends: trackedClicks.length },
    opens, clicks,
    openRate: opens.rate, clickRate: clicks.rate, ctr: clicks.rate,
    auditViews: { total: of("audit_view").length,
      humanLikely: human(of("audit_view")).length,
      note: "Private audit page loads. A scanner can load this too, so human-likely is the number to look at." },
    bookingViews: { total: of("booking_view").length,
      note: "Only counted when a visitor arrives with a campaign/lead token — anonymous /book visitors are not tracked." },
    byCampaign: group((m) => m.campaignId, (k) => campName.get(k) ?? "Campaign")
      .map((r) => ({ ...r, trackOpens: input.campaigns.find((c) => c.id === r.id)?.trackOpens ?? false,
        trackClicks: input.campaigns.find((c) => c.id === r.id)?.trackClicks ?? false })),
    byStep: group((m) => (m.step ? String(m.step) : null), (k) => `Step ${k}`)
      .map((r) => ({ ...r, step: Number(r.id) })).sort((a, b) => a.step - b.step),
    byMailbox: group((m) => m.mailboxId, (k) => boxName.get(k) ?? "Mailbox"),
    byDay: dayKeys.map((date) => ({ date, trackedSent: dSent.get(date) ?? 0,
      opensHuman: dOpen.get(date) ?? 0, opensMachine: dMachine.get(date) ?? 0, clicksHuman: dClick.get(date) ?? 0 })),
    demoTest: { trackedSends: testMsgs.length, opens: of("open", testEvents).length,
      opensUnique: uniq(of("open", testEvents)), clicks: of("click", testEvents).length,
      note: "Test sends to Mailpit/.test only, kept out of every rate above. This is the proof the pixel works, not prospect data." },
    definitions: {
      openRate: "Human-likely unique opens ÷ cold+follow-up sends that had open tracking ON at send time. Null with a state word when nothing tracked was sent.",
      clickRate: "Human-likely unique clicks ÷ cold+follow-up sends that had click tracking ON. Only our own audit/booking/site links are ever rewritten.",
      humanLikely: "A real-looking mail client at a human time. Apple MPP and Gmail proxy blur this, so treat opens as a direction.",
      machine: "Apple MPP pre-fetch, Gmail image proxy, security scanners (SafeLinks/Proofpoint/Mimecast…) and anything under 10 seconds.",
      scoreboard: "Replies, positive replies and booked calls decide things. Opens never pause, scale or send anything in MailNex.",
    },
    caveats: [
      "Apple Mail Privacy Protection pre-fetches pixels for most Apple Mail users, read or not.",
      "Gmail proxies images, so open time and place are hidden and repeats collapse.",
      "Corporate scanners open and click before delivery; classification catches the known fingerprints, not all of them.",
      "An HTML part with a pixel can hurt deliverability slightly versus plain text — that is why tracking is off by default and per campaign.",
      ...(input.demo ? ["Demo: everything lands in Mailpit. Any open here is you or a test, never a prospect."] : []),
    ],
  };
}
export type TrackingStats = ReturnType<typeof trackingStats>;

/** 1x1 transparent GIF. */
export const PIXEL_GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
