// Wave 6 pure logic: OOO dates, referrals, thread urgency, spam-content
// lint depth, TOTP (RFC 6238, node crypto only), .ics, DMARC aggregate
// parsing (XML/gz/zip with node:zlib — no new dependency), mailbox ramp
// auto-adjust, forecast ranges, CSV. All deterministic and unit-tested;
// anything guessed is labelled with its rule and confidence.
import crypto from "node:crypto";
import { gunzipSync, inflateRawSync } from "node:zlib";
import { extractReturnDate } from "./classify.ts";

const DAY = 86400e3;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

/** OOO return date, robustly: explicit ISO/long dates, ranges (the END is
 *  the return), "back Monday", "in two weeks", "5 January" (year inferred
 *  forward), unparseable -> null (caller pauses +7d and says so). */
export function parseOooReturn(text: string, now = new Date()):
  { date: string | null; confidence: number; rule: string; resumeAt: string } {
  const t = String(text ?? "").replace(/(\d)(st|nd|rd|th)\b/gi, "$1");
  const done = (d: Date | null, confidence: number, rule: string) => {
    // Stage 4: an OOO pause is capped at 180 days — "in 99999 weeks" or a
    // year-2099 typo must not silently shelve a prospect for decades.
    const base = d && d.getTime() > now.getTime() - DAY && d.getTime() < now.getTime() + 180 * DAY ? d : null;
    // Resume 2 days after they are back (never into a full Monday inbox);
    // unknown return = +7 days, labelled.
    const resume = base ? new Date(base.getTime() + 2 * DAY) : new Date(now.getTime() + 7 * DAY);
    return { date: base ? isoDay(base) : null, confidence: base ? confidence : 0,
      rule: base ? rule : "unparseable_default_7d", resumeAt: resume.toISOString() };
  };
  // Range: "away 20 December 2026 to 5 January 2027" / ISO ranges — end wins.
  const dates: Date[] = [];
  // Real calendar dates only: 2027-02-31 must not roll over into March.
  const real = (y: number, mo: number, d: number) => {
    const dt = new Date(Date.UTC(y, mo, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo && dt.getUTCDate() === d ? dt : null; };
  for (const m of t.matchAll(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/g)) {
    const d = real(+m[1], +m[2] - 1, +m[3]); if (d) dates.push(d); }
  for (const m of t.matchAll(/\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(20\d{2})\b/gi)) {
    const d = real(+m[3], MONTHS[m[2].toLowerCase()], +m[1]); if (d) dates.push(d); }
  for (const m of t.matchAll(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2}),?\s+(20\d{2})\b/gi)) {
    const d = real(+m[3], MONTHS[m[1].toLowerCase()], +m[2]); if (d) dates.push(d); }
  const future = dates.filter((d) => d.getTime() > now.getTime() - DAY).sort((x, y) => x.getTime() - y.getTime());
  if (future.length >= 2 && /\b(to|until|through|-|–|—)\b/.test(t)) return done(future[future.length - 1], 0.9, "range_end");
  if (future.length) return done(future[future.length - 1], 0.95, "explicit_date");
  const single = extractReturnDate(t);
  if (single) return done(new Date(single + "T00:00:00Z"), 0.95, "explicit_date");
  // "back on 5 January" / "returning January 5" — year inferred forward.
  let m = t.match(/\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i)
    || t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})\b/i);
  if (m) {
    const day = /^\d/.test(m[1]) ? +m[1] : +m[2];
    const mon = MONTHS[(/^\d/.test(m[1]) ? m[2] : m[1]).toLowerCase()];
    let d = new Date(Date.UTC(now.getUTCFullYear(), mon, day));
    if (d.getUTCDate() !== day || d.getUTCMonth() !== mon) return done(null, 0, "unparseable");
    if (d.getTime() <= now.getTime() - DAY) d = new Date(Date.UTC(now.getUTCFullYear() + 1, mon, day));
    return done(d, 0.8, "day_month_year_inferred");
  }
  if (/\btomorrow\b/i.test(t)) return done(new Date(now.getTime() + DAY), 0.85, "tomorrow");
  m = t.match(/\bin\s+(a|one|two|three|four|\d+)\s+(day|week)s?\b/i);
  if (m) { const n = ({ a: 1, one: 1, two: 2, three: 3, four: 4 } as any)[m[1].toLowerCase()] ?? +m[1];
    return done(new Date(now.getTime() + n * (/week/i.test(m[2]) ? 7 : 1) * DAY), 0.7, "relative"); }
  m = t.match(/\b(?:back|return(?:ing|s)?|in the office|from)\s+(?:on\s+)?(next\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i)
    || t.match(/\b(next\s+)(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i);
  if (m) {
    const target = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"].indexOf(m[2].toLowerCase());
    let add = (target - now.getUTCDay() + 7) % 7;
    if (add === 0 || m[1]) add = add === 0 ? 7 : add; // "back Monday" on Monday = next week
    return done(new Date(now.getTime() + add * DAY), 0.75, "weekday");
  }
  if (/\bnext week\b/i.test(t)) return done(new Date(now.getTime() + 7 * DAY), 0.5, "next_week");
  return done(null, 0, "unparseable");
}

/** Referral extraction from a wrong-person reply. SUGGESTION only — the
 *  caller stores it pending; the owner confirms, suppression/verification
 *  gates still apply, nobody is auto-enrolled. */
export function extractReferral(text: string):
  { email: string | null; name: string | null; role: string | null; confidence: number; rule: string } | null {
  const t = String(text ?? "");
  const email = t.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0]?.toLowerCase() ?? null;
  const named = t.match(/\b(?:[Tt]alk|[Ss]peak|[Rr]each out|[Ww]rite|[Ee]mail|[Cc]ontact|[Aa]sk|[Tt]ry|cc(?:'d|ing)?|[Ll]ooping in|[Cc]opying)\s+(?:to\s+|in\s+)?([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/)
    || t.match(/\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\s+(?:handles|looks after|runs|owns|is our|deals with)/)
    || t.match(/\bour\s+([a-z ]{3,30}?)\s+(?:is|,)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/);
  const role = t.match(/\b(head of [a-z]+|e-?commerce (?:manager|lead|director)|marketing (?:manager|director|lead)|founder|owner|director|manager|developer|growth lead)\b/i)?.[1] ?? null;
  if (!email && !named) return null;
  const name = named ? (named[2] && /^[A-Z]/.test(named[2]) ? named[2] : named[1]) : null;
  return { email, name: name && !/^(The|Our|You|I|We|Hi|Thanks)$/.test(name) ? name : null,
    role, confidence: email ? 0.9 : 0.6, rule: email ? "email_in_reply" : "name_in_reply" };
}

/** Thread urgency + sentiment: transparent rules, labelled as rules. */
export function threadSignals(input: { classification?: string | null; body?: string;
  lastInboundAt?: Date | string | null; answered?: boolean; now?: Date }) {
  const now = input.now ?? new Date();
  const body = String(input.body ?? "");
  const cls = input.classification ?? "other";
  const ageHours = input.lastInboundAt ? Math.max(0, (now.getTime() - new Date(input.lastInboundAt).getTime()) / 3600e3) : null;
  const positive = ["interested", "meeting_ready", "asks_for_findings"].includes(cls);
  let score = cls === "complaint" ? 100 : cls === "meeting_ready" ? 90 : positive ? 80
    : cls === "objection" ? 65 : cls === "wrong_person" ? 40 : cls === "other" ? 50 : 15;
  const reasons: string[] = [`class ${cls}`];
  if (/\b(today|tomorrow|this week|urgent|asap|before|deadline|launch|black friday)\b/i.test(body)) { score += 10; reasons.push("time words in the reply"); }
  if (/\b(price|proposal|quote|how much)\b/i.test(body)) { score += 8; reasons.push("price/proposal — the owner exact text"); }
  if (ageHours != null && positive && !input.answered && ageHours > 4) { score += 10; reasons.push(`positive reply waiting ${Math.round(ageHours)}h`); }
  if (input.answered) { score = Math.min(score, 20); reasons.push("already answered"); }
  score = Math.max(0, Math.min(100, score));
  const warm = (body.match(/\b(thanks|thank you|great|love|appreciate|interesting|yes|please|happy)\b/gi) ?? []).length;
  const cold = (body.match(/\b(no|not|stop|spam|never|remove|annoying|unsolicited)\b/gi) ?? []).length;
  const sentiment = cls === "complaint" || cls === "unsubscribe" ? "negative"
    : positive && warm >= cold ? "positive" : cold > warm + 1 ? "negative" : warm > cold ? "positive" : "neutral";
  const sla = positive && !input.answered ? {
    targetMinutes: 5, stretchNote: "Positive reply in under 5 minutes is the playbook target while the owner is awake; overnight, first thing. A target, not a promise the code can keep alone.",
    ageMinutes: ageHours == null ? null : Math.round(ageHours * 60),
    breached: ageHours == null ? null : ageHours * 60 > 5,
    state: ageHours == null ? "unknown" : ageHours * 60 <= 5 ? "inside_5_min" : ageHours <= 4 ? "same_morning" : "waiting_too_long",
  } : null;
  return { urgency: score, urgencyLabel: score >= 85 ? "now" : score >= 60 ? "today" : score >= 35 ? "this_week" : "low",
    sentiment, reasons, ageHours: ageHours == null ? null : Math.round(ageHours * 10) / 10, sla,
    method: "rules (class + time words + age), not a model" };
}

/** Spam-content lint depth. Blocks = things filters/humans punish hard;
 *  warnings = judgement calls. Integrated into lintDraft as well. */
export function spamLint(input: { subject: string; body: string; html?: string }) {
  const blocks: string[] = [], warnings: string[] = [];
  const body = String(input.body ?? ""), subject = String(input.subject ?? ""), html = String(input.html ?? "");
  const all = `${subject}\n${body}`;
  const links = (all.match(/https?:\/\/[^\s)"'<>]+/gi) ?? []);
  const domains = [...new Set(links.map((l) => { try { return new URL(l).hostname; } catch { return "?"; } }))];
  if (links.length > 2) blocks.push(`${links.length} links in one cold email.`);
  else if (links.length === 2) warnings.push("Two links — one is cleaner.");
  if (domains.length > 1) warnings.push(`Links point at ${domains.length} different domains (${domains.join(", ")}).`);
  if (/\b(bit\.ly|tinyurl\.com|t\.co|goo\.gl|ow\.ly|is\.gd|buff\.ly|rebrand\.ly|shorturl)\b/i.test(all))
    blocks.push("URL shortener — filters and humans both distrust these.");
  if (/https?:\/\/\d{1,3}(\.\d{1,3}){3}/.test(all)) blocks.push("Link to a bare IP address.");
  const capsWords = all.replace(/\b(GA4|GTM|CAPI|CRO|SEO|PDP|DTC|UK|US|AI)\b/g, "").match(/\b[A-Z]{4,}\b/g) ?? [];
  if (capsWords.length >= 3) blocks.push(`Shouting: ${capsWords.length} ALL-CAPS words.`);
  else if (capsWords.length) warnings.push(`ALL-CAPS word(s): ${[...new Set(capsWords)].join(", ")}.`);
  const letters = body.replace(/[^A-Za-z]/g, "");
  const capsRatio = letters.length ? (body.replace(/[^A-Z]/g, "").length / letters.length) : 0;
  if (capsRatio > 0.3) blocks.push(`${Math.round(capsRatio * 100)}% of the letters are capitals.`);
  const bangs = (all.match(/!/g) ?? []).length;
  if (/!!/.test(all) || bangs > 2) blocks.push(`${bangs} exclamation marks.`);
  else if (bangs === 2) warnings.push("Two exclamation marks is one too many for cold email.");
  const spamWords = [...new Set((all.match(/\b(free|act now|winner|congratulations|exclusive|limited time|buy now|click here|guarantee[ds]?|risk[- ]free|100%|cash|bonus|discount|offer expires|urgent|dear friend|make money|no obligation|special promotion)\b/gi) ?? []).map((s) => s.toLowerCase()))];
  if (spamWords.length >= 3) blocks.push(`Spam-filter vocabulary pile-up: ${spamWords.join(", ")}.`);
  else if (spamWords.length) warnings.push(`Spam-filter words: ${spamWords.join(", ")}.`);
  let htmlRatio: number | null = null, images = 0;
  if (html) {
    images = (html.match(/<img\b/gi) ?? []).length;
    const textLen = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().length;
    htmlRatio = html.length ? Math.round((1 - textLen / html.length) * 100) / 100 : null;
    if (images > 1) warnings.push(`${images} images in a cold email — the tracking pixel (if on) should be the only one.`);
    if (images >= 1 && textLen < 200) blocks.push("Image-heavy, text-light HTML: the classic spam shape.");
    if (htmlRatio != null && htmlRatio > 0.8) warnings.push(`HTML is ${Math.round(htmlRatio * 100)}% markup — keep the alternative simple.`);
    if (/<(script|form|iframe)\b/i.test(html)) blocks.push("Script/form/iframe in email HTML. Never.");
    if (/display\s*:\s*none|font-size\s*:\s*0|color\s*:\s*#fff(?:fff)?\b[^}]*background[^}]*#fff/i.test(html))
      blocks.push("Hidden text in the HTML. Filters treat that as deception, because it is.");
  }
  if (/\$\$\$|€€€|£££|💰|🤑/.test(all)) blocks.push("Money punctuation/emoji.");
  return { blocks, warnings, metrics: { links: links.length, linkDomains: domains, capsRatio: Math.round(capsRatio * 100) / 100,
    exclamations: bangs, spamWords, images, htmlMarkupRatio: htmlRatio },
    clean: blocks.length === 0 };
}

// ---- TOTP, RFC 4226/6238, SHA-1, 30s, 6 digits, node crypto only ---------
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function base32Encode(buf: Buffer): string {
  let bits = 0, value = 0, out = "";
  for (const b of buf) { value = (value << 8) | b; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
export function base32Decode(s: string): Buffer {
  const clean = String(s).toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0, value = 0; const out: number[] = [];
  for (const ch of clean) { const i = B32.indexOf(ch); if (i < 0) throw new Error("That is not a base32 secret.");
    value = (value << 5) | i; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
export function totpAt(secret: Buffer | string, timeMs = Date.now(), digits = 6, period = 30): string {
  const key = typeof secret === "string" ? base32Decode(secret) : secret;
  const counter = Math.floor(timeMs / 1000 / period);
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac("sha1", key).update(msg).digest();
  const offset = h[h.length - 1] & 0x0f;
  const code = ((h[offset] & 0x7f) << 24) | (h[offset + 1] << 16) | (h[offset + 2] << 8) | h[offset + 3];
  return String(code % 10 ** digits).padStart(digits, "0");
}
export function verifyTotp(secretBase32: string, code: string, now = Date.now(), window = 1): boolean {
  return totpCounterFor(secretBase32, code, now, window) !== null;
}
/** Which 30s counter a code belongs to (Stage 4 replay guard: a code is
 *  single-use, so the caller claims the counter atomically in the DB). */
export function totpCounterFor(secretBase32: string, code: string, now = Date.now(), window = 1): number | null {
  const c = String(code ?? "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(c)) return null;
  for (let w = -window; w <= window; w++) {
    const expected = totpAt(secretBase32, now + w * 30_000);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(c)))
      return Math.floor((now + w * 30_000) / 30_000);
  }
  return null;
}
export const newTotpSecret = () => base32Encode(crypto.randomBytes(20));
export const totpUri = (secret: string, account = "MailNex Owner") =>
  `otpauth://totp/${encodeURIComponent("MailNex:" + account)}?secret=${secret}&issuer=MailNex&algorithm=SHA1&digits=6&period=30`;
export const hashRecoveryCode = (code: string) =>
  crypto.createHash("sha256").update(String(code).toUpperCase().replace(/[\s-]/g, "")).digest("hex");

// ---- .ics ------------------------------------------------------------------
const icsEsc = (s: string) => String(s ?? "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const icsUtc = (d: Date | string) => new Date(d).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
export function buildIcs(input: { uid: string; title: string; startsAt: Date | string; endsAt: Date | string;
  description?: string; location?: string; organizerName?: string; organizerEmail?: string;
  attendeeName?: string; attendeeEmail?: string; status?: string; now?: Date; timezoneNote?: string }) {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//MailNex//MailNex Owner//EN",
    "CALSCALE:GREGORIAN", `METHOD:${input.status === "cancelled" ? "CANCEL" : "REQUEST"}`, "BEGIN:VEVENT",
    `UID:${icsEsc(String(input.uid)).replace(/:/g, "-")}`, `DTSTAMP:${icsUtc(input.now ?? new Date())}`,
    // UTC instants (…Z) are unambiguous in every calendar; the human timezone
    // travels in the description so nobody has to do maths.
    `DTSTART:${icsUtc(input.startsAt)}`, `DTEND:${icsUtc(input.endsAt)}`,
    `SUMMARY:${icsEsc(input.title)}`,
    `STATUS:${input.status === "cancelled" ? "CANCELLED" : "CONFIRMED"}`];
  if (input.location) lines.push(`LOCATION:${icsEsc(input.location)}`);
  const desc = [input.description, input.timezoneNote].filter(Boolean).join("\n");
  if (desc) lines.push(`DESCRIPTION:${icsEsc(desc)}`);
  if (input.organizerEmail) lines.push(`ORGANIZER;CN=${icsEsc(input.organizerName ?? "MailNex Owner")}:mailto:${String(input.organizerEmail).replace(/[\r\n\s]/g, "")}`);
  if (input.attendeeEmail) lines.push(`ATTENDEE;CN=${icsEsc(input.attendeeName ?? "")};ROLE=REQ-PARTICIPANT;RSVP=FALSE:mailto:${String(input.attendeeEmail).replace(/[\r\n\s]/g, "")}`);
  lines.push("BEGIN:VALARM", "TRIGGER:-PT60M", "ACTION:DISPLAY", `DESCRIPTION:${icsEsc(input.title)}`, "END:VALARM",
    "END:VEVENT", "END:VCALENDAR");
  // RFC 5545 folding at 73 chars
  return lines.flatMap((l) => l.length <= 73 ? [l]
    : [l.slice(0, 73), ...((l.slice(73).match(/.{1,72}/g) ?? []).map((c) => " " + c))]).join("\r\n") + "\r\n";
}

// ---- DMARC aggregate reports ----------------------------------------------
const tag = (xml: string, name: string) =>
  xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, "i"))?.[1]?.trim()
    ?.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&") ?? null;
/** RFC 7489 aggregate XML. Regex parsing is deliberate: the schema is small,
 *  fixed and machine-written; a full XML dependency buys nothing here.
 *  Entity/DOCTYPE payloads are refused before parsing (XXE posture). */
const dmarcDate = (v: string | null) => { const n = Number(v);
  return v && Number.isFinite(n) && n > 0 && n < 4102444800 ? new Date(n * 1000).toISOString() : null; };
export function parseDmarcXml(xml: string) {
  const s = String(xml ?? "");
  if (/<!DOCTYPE|<!ENTITY/i.test(s)) throw new Error("That XML carries a DOCTYPE/ENTITY — refused. Real DMARC aggregate reports never do.");
  if (!/<feedback[\s>]/i.test(s)) throw new Error("That is not a DMARC aggregate report (no <feedback> root).");
  const meta = s.match(/<report_metadata>[\s\S]*?<\/report_metadata>/i)?.[0] ?? "";
  const policy = s.match(/<policy_published>[\s\S]*?<\/policy_published>/i)?.[0] ?? "";
  const begin = tag(meta, "begin"), end = tag(meta, "end");
  const records = [...s.matchAll(/<record>[\s\S]*?<\/record>/gi)].map((m) => {
    const r = m[0];
    const evaluated = r.match(/<policy_evaluated>[\s\S]*?<\/policy_evaluated>/i)?.[0] ?? "";
    const auth = r.match(/<auth_results>[\s\S]*?<\/auth_results>/i)?.[0] ?? "";
    const dkim = [...auth.matchAll(/<dkim>[\s\S]*?<\/dkim>/gi)].map((x) => ({ domain: tag(x[0], "domain"), result: tag(x[0], "result"), selector: tag(x[0], "selector") }));
    const spf = [...auth.matchAll(/<spf>[\s\S]*?<\/spf>/gi)].map((x) => ({ domain: tag(x[0], "domain"), result: tag(x[0], "result") }));
    return { sourceIp: tag(r, "source_ip"), count: Math.min(1_000_000_000, Math.max(0, Math.floor(Number(tag(r, "count") ?? 0) || 0))),
      disposition: tag(evaluated, "disposition"), dkimAligned: tag(evaluated, "dkim"),
      spfAligned: tag(evaluated, "spf"), headerFrom: tag(r, "header_from"), dkim, spf };
  });
  const messages = records.reduce((n, r) => n + r.count, 0);
  const pass = records.filter((r) => r.dkimAligned === "pass" || r.spfAligned === "pass").reduce((n, r) => n + r.count, 0);
  return { orgName: tag(meta, "org_name"), reportId: tag(meta, "report_id"), domain: tag(policy, "domain"),
    policy: { p: tag(policy, "p"), sp: tag(policy, "sp"), pct: tag(policy, "pct") },
    periodStart: dmarcDate(begin), periodEnd: dmarcDate(end),
    records,
    summary: { messages, alignedPass: pass, alignedFail: messages - pass,
      passRate: messages ? Math.round((pass / messages) * 1000) / 1000 : null,
      sources: records.map((r) => ({ ip: r.sourceIp, count: r.count, disposition: r.disposition,
        dkim: r.dkimAligned, spf: r.spfAligned })).sort((a, b) => b.count - a.count),
      note: "Aligned pass = DKIM or SPF alignment passed for that source. Failing sources you do not recognise are usually forwarders or someone spoofing the domain — look before tightening p=." } };
}
/** .xml / .xml.gz / .zip with node:zlib only. Zip = local-header walk,
 *  store+deflate, first .xml entry; hard size caps (zip-bomb posture). */
export function unpackDmarc(buf: Buffer, filename = ""): string {
  if (buf.length > 5 * 1024 * 1024) throw new Error("Report over 5 MB — refused. Aggregate reports are kilobytes.");
  const cap = (b: Buffer) => { if (b.length > 10 * 1024 * 1024) throw new Error("Unpacked report over 10 MB — refused."); return b.toString("utf8"); };
  // Stage 4: maxOutputLength stops a zip/gzip bomb DURING inflation; the old
  // code expanded fully in memory and only then checked the size.
  const inflate = (fn: (b: Buffer, o: any) => Buffer, data: Buffer) => {
    try { return cap(fn(data, { maxOutputLength: 10 * 1024 * 1024 })); }
    catch (e: any) { if (/maxOutputLength|too large|ERR_BUFFER_TOO_LARGE/i.test(String(e?.code ?? e?.message)))
      throw new Error("Unpacked report over 10 MB — refused (decompression bomb posture)."); throw e; } };
  if (buf[0] === 0x1f && buf[1] === 0x8b) return inflate(gunzipSync, buf);
  if (buf[0] === 0x50 && buf[1] === 0x4b) {
    let off = 0;
    while (off + 30 <= buf.length && buf.readUInt32LE(off) === 0x04034b50) {
      const method = buf.readUInt16LE(off + 8), csize = buf.readUInt32LE(off + 18);
      const nlen = buf.readUInt16LE(off + 26), elen = buf.readUInt16LE(off + 28);
      const name = buf.subarray(off + 30, off + 30 + nlen).toString();
      const start = off + 30 + nlen + elen;
      if (csize === 0 && method === 8) throw new Error("That zip uses data descriptors MailNex does not unpack — unzip it and upload the XML.");
      const data = buf.subarray(start, start + csize);
      if (name.includes("..") || name.startsWith("/") || name.startsWith("\\"))
        throw new Error("That zip entry name tries to escape its folder — refused.");
      if (/\.xml$/i.test(name)) return method === 8 ? inflate(inflateRawSync, data)
        : method === 0 ? cap(data) : (() => { throw new Error(`Zip compression method ${method} is not supported — upload the XML.`); })();
      off = start + csize;
    }
    throw new Error("No XML entry found in that zip.");
  }
  return cap(buf);
}

// ---- ramp auto-adjust / forecast / csv -------------------------------------
/** Advance / hold / step back. Floors intact: never past the ceiling the
 *  caller passes from the rules, a complaint always steps back, thin data
 *  holds (no news is not good news at 6 sends). */
export function rampAdjust(input: { currentCap: number; targetCap: number; ceiling: number;
  sent7d: number; hardBounces7d: number; complaints7d: number; daysAtCap?: number }) {
  const ceiling = Math.min(input.ceiling, input.targetCap);
  const bounceRate = input.sent7d ? input.hardBounces7d / input.sent7d : null;
  if (input.complaints7d > 0)
    return { action: "step_back" as const, nextCap: Math.max(5, Math.floor(input.currentCap / 2)),
      reason: `${input.complaints7d} complaint(s) in 7 days. Halve the cap and read the complaint before anything else.`, bounceRate };
  if (bounceRate != null && input.sent7d >= 30 && bounceRate > 0.03)
    return { action: "step_back" as const, nextCap: Math.max(5, Math.floor(input.currentCap * 0.6)),
      reason: `Hard bounces ${(bounceRate * 100).toFixed(1)}% of ${input.sent7d} (7d) — past the 3% line. Step back and fix the list, not the cap.`, bounceRate };
  if (input.sent7d < 30)
    return { action: "hold" as const, nextCap: input.currentCap,
      reason: `Only ${input.sent7d} sends in 7 days — too thin to earn a raise. Hold.`, bounceRate };
  if ((input.daysAtCap ?? 7) < 7)
    return { action: "hold" as const, nextCap: input.currentCap, reason: "Less than a week at this cap. Ramps move weekly.", bounceRate };
  if (input.currentCap >= ceiling)
    return { action: "hold" as const, nextCap: input.currentCap, reason: `Already at the ceiling (${ceiling}/day). More volume means another mailbox, never a bigger cap.`, bounceRate };
  return { action: "advance" as const, nextCap: Math.min(ceiling, input.currentCap + 5),
    reason: `Clean week (${input.sent7d} sends, ${input.hardBounces7d} hard bounces, no complaints). +5/day, ceiling ${ceiling}.`, bounceRate };
}

/** Forecast with the uncertainty left IN: ranges from stated rate bands,
 *  assumptions printed, refuses to pretend demo history is a base rate. */
export function forecastRange(input: { sendablePerDay: number; days: number;
  replyRate: { low: number; high: number }; positiveShare: { low: number; high: number };
  bookedShare: { low: number; high: number }; openDeals: number; basis: string }) {
  const sends = Math.max(0, input.sendablePerDay) * Math.max(0, input.days);
  const band = (lo: number, hi: number) => ({ low: Math.floor(lo), high: Math.ceil(hi) });
  const replies = band(sends * input.replyRate.low, sends * input.replyRate.high);
  const positives = band(replies.low * input.positiveShare.low, replies.high * input.positiveShare.high);
  const calls = band(positives.low * input.bookedShare.low, positives.high * input.bookedShare.high);
  return { sends, replies, positives, calls, openDeals: input.openDeals,
    assumptions: { sendablePerDay: input.sendablePerDay, days: input.days, replyRate: input.replyRate,
      positiveShareOfReplies: input.positiveShare, bookedShareOfPositives: input.bookedShare, basis: input.basis },
    note: "Ranges, not a promise. The low end is a real possibility, not a formality — plan cash on the low end and time on the high end." };
}

export function toCsv(rows: Record<string, any>[], columns: string[]): string {
  const cell = (v: any) => {
    let s = v == null ? "" : v instanceof Date ? v.toISOString() : Array.isArray(v) ? v.join("; ") : typeof v === "object" ? JSON.stringify(v) : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // spreadsheet formula injection
    return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  return [columns.join(","), ...rows.map((r) => columns.map((c) => cell(r[c])).join(","))].join("\n") + "\n";
}
export const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
