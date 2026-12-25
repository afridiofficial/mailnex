// Wave 7 pure logic — deterministic, no DB, no network, all unit-tested.
// Honesty rules in code: list-health prints its formula and never calls a
// guess a measurement; copy analysis scores what is on the page, not reply
// rates nobody has measured; fuzzy dedupe only SUGGESTS (a human merges);
// invoice math is integer cents; templates ship unconfirmed with brackets
// where only the owner knows the answer — no invented proof or prices.
import crypto from "node:crypto";
import { detectMapping, IMPORT_FIELDS, type ImportField } from "./imports.ts";
import { lintDraft } from "./lint.ts";
import { sha256, spamLint } from "./wave6-pure.ts";
import { isPrivateHost } from "./safe-fetch.ts";

// ===================== 1. Import presets (file upload only) =================
// the owner uploads a file HE exported. Presets only recognise header shapes —
// MailNex never logs into Apollo/Hunter/Clay/Instantly, scrapes them, or
// buys data. Unknown shapes fall back to the existing alias detection.
export interface ImportPreset { id: string; label: string; signatures: string[];
  columns: Partial<Record<ImportField, string[]>>; note: string }
export const IMPORT_PRESETS: ImportPreset[] = [
  { id: "apollo", label: "Apollo export", signatures: ["person linkedin url", "apollo contact id", "email status", "company linkedin url"],
    columns: { email: ["Email"], firstName: ["First Name"], lastName: ["Last Name"], title: ["Title"],
      company: ["Company Name", "Company"], website: ["Website", "Company Website"], country: ["Country", "Company Country"],
      industry: ["Industry"], notes: ["Keywords"] },
    note: "Header shape of an Apollo CSV export the owner made himself. No Apollo login or API in MailNex." },
  { id: "hunter", label: "Hunter export", signatures: ["confidence score", "number of sources", "verification status", "disposable"],
    columns: { email: ["Email address", "Email"], firstName: ["First name"], lastName: ["Last name"], title: ["Position", "Job title"],
      company: ["Organization", "Company"], website: ["Domain", "Website"], country: ["Country"], industry: ["Industry"] },
    note: "Header shape of a Hunter CSV export. Hunter's confidence is kept as a custom field, never treated as MailNex verification." },
  { id: "clay", label: "Clay export", signatures: ["clay", "enriched", "waterfall", "find work email"],
    columns: { email: ["Work Email", "Email", "Find Work Email"], firstName: ["First Name", "Name"], lastName: ["Last Name"],
      title: ["Job Title", "Title"], company: ["Company Name", "Company"], website: ["Company Domain", "Domain", "Website"],
      country: ["Country", "Location"], industry: ["Industry"], platform: ["Ecommerce Platform", "Platform"] },
    note: "Clay tables vary a lot; unmapped enrichment columns are kept verbatim as custom fields." },
  { id: "instantly", label: "Instantly export", signatures: ["instantly", "lead status", "campaign name", "personalization"],
    columns: { email: ["Email"], firstName: ["First Name"], lastName: ["Last Name"], title: ["Job Title", "Title"],
      company: ["Company Name", "Company"], website: ["Website"], country: ["Country"], notes: ["Personalization"] },
    note: "For moving a list the owner already owns out of Instantly. Suppressions should come too — see suppression import." },
  { id: "generic", label: "Generic spreadsheet", signatures: [],
    columns: {}, note: "Alias detection over common header names; the owner confirms the mapping before commit." },
];
const normH = (h: string) => h.toLowerCase().replace(/[\s_-]+/g, " ").trim();
/** Stable signature of a header set, so the same export shape is recognised
 *  next time even if column order changes. */
export const headerSignature = (headers: string[]) =>
  sha256([...headers].map(normH).sort().join("|")).slice(0, 32);

export function detectPreset(headers: string[]): { preset: ImportPreset; confidence: number; matched: string[] } {
  const hs = headers.map(normH); let best: any = null;
  for (const p of IMPORT_PRESETS) {
    if (!p.signatures.length) continue;
    const matched = p.signatures.filter((s) => hs.some((h) => h.includes(s)));
    const cols = Object.values(p.columns).flat().filter((c) => hs.includes(normH(c!))).length;
    const score = matched.length * 3 + cols;
    if (matched.length && (!best || score > best.score)) best = { preset: p, matched, score };
  }
  if (!best) return { preset: IMPORT_PRESETS.at(-1)!, confidence: 0.3, matched: [] };
  return { preset: best.preset, confidence: Math.min(0.95, 0.55 + best.matched.length * 0.15), matched: best.matched };
}
/** Remembered mapping > preset columns > alias detection. Explicit UI mapping
 *  still wins over everything (passed in as `explicit`). */
export function presetMapping(headers: string[], opts: { presetId?: string;
  remembered?: Record<string, string> | null; explicit?: Partial<Record<ImportField, string>> } = {}) {
  const detected = detectPreset(headers);
  const preset = IMPORT_PRESETS.find((p) => p.id === opts.presetId) ?? detected.preset;
  const fromPreset: Partial<Record<ImportField, string>> = {};
  for (const f of IMPORT_FIELDS) {
    const hit = (preset.columns[f] ?? []).map((c) => headers.find((h) => normH(h) === normH(c))).find(Boolean);
    if (hit) fromPreset[f] = hit;
  }
  const remembered = Object.fromEntries(Object.entries(opts.remembered ?? {})
    .filter(([, h]) => headers.includes(h as string))) as Partial<Record<ImportField, string>>;
  const base = { ...detectMapping(headers), ...fromPreset, ...remembered };
  const mapping = detectMapping(headers, { ...base, ...(opts.explicit ?? {}) });
  return { preset: { id: preset.id, label: preset.label, note: preset.note },
    detected: { id: detected.preset.id, confidence: detected.confidence, matched: detected.matched },
    mapping, rememberedApplied: Object.keys(remembered).length > 0,
    signature: headerSignature(headers),
    unmapped: headers.filter((h) => !Object.values(mapping).includes(h)) };
}

/** Google Sheets: ONLY a docs.google.com link the owner pasted, rewritten to the
 *  CSV export of that same document. Anything else is refused before fetch. */
export function googleSheetCsvUrl(raw: string): { url: string; spreadsheetId: string; gid: string } {
  let u: URL; try { u = new URL(String(raw ?? "").trim()); } catch { throw new Error("That is not a Google Sheets link."); }
  if (u.protocol !== "https:" || u.hostname !== "docs.google.com")
    throw new Error("Only an https://docs.google.com Sheets link is accepted — MailNex will not fetch arbitrary URLs for imports.");
  const m = u.pathname.match(/^\/spreadsheets\/d\/([A-Za-z0-9_-]{10,})/);
  if (!m) throw new Error("That docs.google.com link is not a spreadsheet (expected /spreadsheets/d/<id>).");
  const gid = (u.searchParams.get("gid") ?? u.hash.match(/gid=(\d+)/)?.[1] ?? "0").replace(/\D/g, "") || "0";
  return { spreadsheetId: m[1], gid,
    url: `https://docs.google.com/spreadsheets/d/${m[1]}/export?format=csv&gid=${gid}` };
}

// ===================== 2. Fuzzy dedupe (suggestions only) ===================
export function levenshtein(a: string, b: string): number {
  a = a.toLowerCase(); b = b.toLowerCase();
  if (a === b) return 0; if (!a.length) return b.length; if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const cur = [i];
    for (let j = 1; j <= b.length; j++)
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur; }
  return prev[b.length];
}
export const similarity = (a: string, b: string) => {
  const x = String(a ?? "").toLowerCase().replace(/[^a-z0-9]/g, ""), y = String(b ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!x || !y) return 0; if (x === y) return 1;
  return Math.max(0, 1 - levenshtein(x, y) / Math.max(x.length, y.length));
};
export interface DedupeCandidate { id: string; email: string; firstName?: string | null; lastName?: string | null;
  company?: string | null; domain?: string | null; status?: string; createdAt?: any; score?: number | null }
const COMMON_DOMAIN_TYPOS: Record<string, string> = { "gmial.com": "gmail.com", "gmal.com": "gmail.com",
  "gmail.co": "gmail.com", "gmail.con": "gmail.com", "yahooo.com": "yahoo.com", "hotmial.com": "hotmail.com",
  "outlok.com": "outlook.com", "shopfy.com": "shopify.com" };
export const emailTypoHint = (email: string) => {
  const d = String(email).split("@")[1]?.toLowerCase() ?? "";
  return COMMON_DOMAIN_TYPOS[d] ? `"${d}" looks like a typo for ${COMMON_DOMAIN_TYPOS[d]}` : null;
};
/** Pairwise within cheap blocks (same domain, same local part, near domains).
 *  Returns suggestions with reasons; merging is always the owner confirming. */
export function fuzzyDedupe(leads: DedupeCandidate[], opts: { minScore?: number; limit?: number } = {}) {
  const min = opts.minScore ?? 60, out: any[] = [], seen = new Set<string>();
  const rows = leads.slice(0, 5000);
  const consider = (a: DedupeCandidate, b: DedupeCandidate) => {
    if (a.id === b.id || a.email.toLowerCase() === b.email.toLowerCase()) return;
    const key = [a.id, b.id].sort().join(":"); if (seen.has(key)) return; seen.add(key);
    const [la, da] = a.email.toLowerCase().split("@"), [lb, db] = b.email.toLowerCase().split("@");
    const reasons: string[] = []; let score = 0; let kind = "similar";
    const domainSim = da === db ? 1 : similarity(da ?? "", db ?? "");
    const localSim = similarity(la ?? "", lb ?? "");
    const nameA = `${a.firstName ?? ""} ${a.lastName ?? ""}`.trim(), nameB = `${b.firstName ?? ""} ${b.lastName ?? ""}`.trim();
    const nameSim = nameA && nameB ? similarity(nameA, nameB) : 0;
    const companySim = a.company && b.company ? similarity(a.company, b.company) : 0;
    if (da === db && localSim >= 0.75) { score = Math.max(score, 55 + Math.round(localSim * 40)); kind = "email_typo_or_variant";
      reasons.push(`Same domain, similar mailbox names (${la}@ vs ${lb}@, ${Math.round(localSim * 100)}% alike) — could be a typo or two real people.`); }
    if (da !== db && domainSim >= 0.82 && (localSim >= 0.8 || nameSim >= 0.8)) {
      score = Math.max(score, 50 + Math.round(domainSim * 35)); kind = "domain_typo";
      reasons.push(`Domains ${da} and ${db} are ${Math.round(domainSim * 100)}% alike — one may be mistyped.`); }
    if (nameSim >= 0.85 && (da === db || companySim >= 0.8 || (a.domain && a.domain === b.domain))) {
      score = Math.max(score, 45 + Math.round(nameSim * 40)); kind = kind === "similar" ? "same_person" : kind;
      reasons.push(`Names "${nameA}" and "${nameB}" at the same company/domain.`); }
    if (companySim >= 0.9 && da !== db && nameSim >= 0.7) { score = Math.max(score, 62);
      reasons.push(`Same-looking company ("${a.company}" / "${b.company}") and similar person, different domains.`); }
    for (const e of [a.email, b.email]) { const h = emailTypoHint(e); if (h) reasons.push(h + "."); }
    if (score < min || !reasons.length) return;
    // Keep the richer / earlier record by default; the owner can flip it.
    const richness = (l: DedupeCandidate) => (l.firstName ? 2 : 0) + (l.lastName ? 1 : 0) + (l.company ? 2 : 0)
      + ((l.score ?? 0) > 0 ? 2 : 0) + (l.status && l.status !== "new" ? 3 : 0);
    const [keep, drop] = richness(a) >= richness(b) ? [a, b] : [b, a];
    out.push({ keepLeadId: keep.id, dropLeadId: drop.id, keepEmail: keep.email, dropEmail: drop.email,
      kind, score: Math.min(97, score), reasons });
  };
  const blocks = new Map<string, DedupeCandidate[]>();
  const add = (k: string, l: DedupeCandidate) => { if (k) blocks.set(k, [...(blocks.get(k) ?? []), l]); };
  for (const l of rows) { const [local, dom] = l.email.toLowerCase().split("@");
    add(`d:${dom}`, l); add(`l:${(local ?? "").replace(/[^a-z]/g, "").slice(0, 12)}`, l);
    add(`n:${`${l.firstName ?? ""}${l.lastName ?? ""}`.toLowerCase().replace(/[^a-z]/g, "").slice(0, 14)}`, l);
    add(`s:${(dom ?? "").replace(/\.[a-z]+$/, "").slice(0, 6)}`, l); }
  for (const group of blocks.values()) { if (group.length < 2 || group.length > 300) continue;
    for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length; j++) consider(group[i], group[j]); }
  return out.sort((x, y) => y.score - x.score).slice(0, opts.limit ?? 200);
}

// ===================== 3. List health (formula printed) =====================
export const ROLE_LOCALPARTS = ["info", "hello", "contact", "support", "sales", "admin", "team", "office",
  "enquiries", "inquiries", "customerservice", "help", "orders", "shop", "mail", "noreply", "no-reply", "postmaster", "webmaster"];
export const FREE_MAIL = ["gmail.com", "yahoo.com", "hotmail.com", "outlook.com", "aol.com", "icloud.com",
  "protonmail.com", "gmx.com", "mail.com", "yandex.com", "live.com", "msn.com"];
export const isRoleEmail = (e: string) => ROLE_LOCALPARTS.includes(String(e).split("@")[0].toLowerCase().replace(/[._-]/g, ""))
  || ROLE_LOCALPARTS.includes(String(e).split("@")[0].toLowerCase());
export const isFreeMail = (e: string) => FREE_MAIL.includes(String(e).split("@")[1]?.toLowerCase() ?? "");

/** Pre-import health from the dry-run analysis + what the DB already knows.
 *  A transparent penalty score, NOT a deliverability prediction: catch-all
 *  risk is only real where verification actually ran, and says so. */
export function listHealth(input: { total: number; counts: { valid: number; invalid: number;
    duplicateInFile: number; alreadyKnown: number; suppressed: number };
  emails: string[]; withName?: number; withCompany?: number; withWebsite?: number;
  verified?: Record<string, number> | null }) {
  const total = Math.max(0, input.total), emails = input.emails ?? [];
  const role = emails.filter(isRoleEmail).length, free = emails.filter(isFreeMail).length;
  const typos = emails.filter((e) => emailTypoHint(e)).length;
  const domains = new Map<string, number>();
  for (const e of emails) { const d = e.split("@")[1] ?? ""; domains.set(d, (domains.get(d) ?? 0) + 1); }
  const crowded = [...domains.entries()].filter(([, n]) => n >= 4).map(([d, n]) => ({ domain: d, contacts: n }));
  const rate = (n: number, d = total) => d ? Math.round((n / d) * 1000) / 1000 : null;
  const v = input.verified ?? null;
  const catchAll = v ? (v.catch_all ?? 0) : null, verifiedInvalid = v ? (v.invalid ?? 0) : null;
  const penalties: { label: string; count: number; points: number; why: string }[] = [];
  const penalise = (label: string, count: number, weight: number, cap: number, why: string, denom = total) => {
    if (!count || !denom) return;
    penalties.push({ label, count, points: Math.round(Math.min(cap, (count / denom) * weight) * 10) / 10, why }); };
  penalise("invalid or missing email", input.counts.invalid, 120, 45, "Hard bounces waiting to happen; the gate will refuse them, but the list quality is telling you something.");
  penalise("suppressed (do-not-email)", input.counts.suppressed, 80, 25, "People who already said no, bounced, or are clients. Never imported.");
  penalise("duplicates in file", input.counts.duplicateInFile, 40, 12, "Same person twice — usually a merged-export smell.");
  penalise("role addresses (info@/hello@…)", role, 35, 15, "Shared inboxes reply less and complain more; a named founder is worth ten of these.", emails.length);
  penalise("free-mail addresses", free, 25, 10, "Gmail/Yahoo founders exist, but a B2B list full of them is rarely a B2B list.", emails.length);
  penalise("likely domain typos", typos, 60, 10, "gmial.com and friends bounce.", emails.length);
  if (catchAll != null) penalise("verified catch-all", catchAll, 30, 12, "Server accepts everything, so validity is unprovable — slow lane only.", emails.length);
  if (verifiedInvalid != null) penalise("verified invalid", verifiedInvalid, 120, 30, "Verification said no.", emails.length);
  const missingName = input.withName != null ? Math.max(0, emails.length - input.withName) : 0;
  penalise("no first name", missingName, 12, 8, "Personalisation starts weaker.", emails.length);
  const score = total ? Math.max(0, Math.min(100, Math.round(100 - penalties.reduce((s, p) => s + p.points, 0)))) : null;
  const verdict = score == null ? "Empty list — nothing to score."
    : score >= 85 ? "Clean enough to pilot (after verification)."
    : score >= 70 ? "Usable, but clean the flagged rows first."
    : score >= 50 ? "Risky. Verify everything and expect the gates to refuse a lot."
    : "Do not send to this as-is. It will hurt a young domain.";
  return { score, verdict, total,
    counts: { ...input.counts, role, freeMail: free, likelyTypos: typos, missingName,
      withCompany: input.withCompany ?? null, withWebsite: input.withWebsite ?? null,
      catchAll, verifiedInvalid, uniqueDomains: domains.size },
    rates: { invalid: rate(input.counts.invalid), suppressed: rate(input.counts.suppressed),
      duplicate: rate(input.counts.duplicateInFile), role: rate(role, emails.length),
      freeMail: rate(free, emails.length), alreadyKnown: rate(input.counts.alreadyKnown) },
    crowdedDomains: crowded.slice(0, 10), penalties,
    formula: "100 minus capped penalties: invalid up to 45, suppressed 25, verified-invalid 30, duplicates 12, role 15, free-mail 10, typos 10, catch-all 12, missing name 8. Each penalty = share of rows × weight, capped. It scores list hygiene, not inbox placement — nobody can promise that from a CSV.",
    catchAllNote: v ? "Catch-all counts come from verification that actually ran." :
      "Catch-all risk is NOT measured yet — that needs verification. The score does not pretend otherwise." };
}

// ===================== 4. Copy analysis =====================================
const syllables = (w: string) => Math.max(1, (w.toLowerCase().replace(/e$/, "").match(/[aeiouy]+/g) ?? []).length);
export function readingLevel(text: string) {
  const words = String(text).replace(/\{\{[^}]+\}\}/g, "name").match(/[A-Za-z']+/g) ?? [];
  const sentences = Math.max(1, (String(text).match(/[.!?]+(\s|$)/g) ?? []).length);
  if (!words.length) return { words: 0, sentences: 0, avgSentenceWords: 0, flesch: null, grade: null, plain: "Nothing to read yet." };
  const syl = words.reduce((s, w) => s + syllables(w), 0);
  const flesch = Math.round((206.835 - 1.015 * (words.length / sentences) - 84.6 * (syl / words.length)) * 10) / 10;
  const grade = Math.round((0.39 * (words.length / sentences) + 11.8 * (syl / words.length) - 15.59) * 10) / 10;
  return { words: words.length, sentences, avgSentenceWords: Math.round((words.length / sentences) * 10) / 10,
    flesch, grade: Math.max(1, grade),
    plain: flesch >= 70 ? "Easy, conversational English — right for cold email."
      : flesch >= 55 ? "Readable. Shorter sentences would help a busy founder."
      : "Heavy going. Cold email is read on a phone between other things — simplify." };
}
export function subjectTest(subject: string) {
  const s = String(subject ?? "").trim(), words = s.split(/\s+/).filter(Boolean);
  const issues: string[] = [], good: string[] = [];
  if (!s) issues.push("No subject.");
  if (s.length > 60) issues.push(`${s.length} characters — mobile inboxes cut around 40–60.`);
  else if (s.length >= 12) good.push("Length survives a phone inbox.");
  if (words.length > 8) issues.push(`${words.length} words; 2–6 usually reads like a person, not a campaign.`);
  if (/!!|\$\$|FREE|URGENT|ACT NOW/i.test(s)) issues.push("Shouty/spam vocabulary.");
  if (/\b(re|fwd):/i.test(s) && !/^re:/i.test(s)) issues.push("Fake thread marker mid-subject.");
  if (/^(re|fwd):/i.test(s)) issues.push("Starts with Re:/Fwd: — only honest on a real follow-up in the same thread.");
  if (/\{\{\s*(company|firstName)/.test(s)) good.push("Names them or their brand.");
  else if (s) issues.push("Nothing specific to this prospect — a brand name or observed detail earns the open.");
  if (s === s.toUpperCase() && /[A-Z]{4,}/.test(s)) issues.push("ALL CAPS.");
  if (/[\u{1F600}-\u{1F64F}\u{1F680}\u{1F525}\u{1F4B0}]/u.test(s)) issues.push("Emoji in a first cold subject reads as marketing.");
  if (/\?$/.test(s)) good.push("A real question can work — if the body answers it.");
  const score = Math.max(0, Math.min(100, 70 + good.length * 12 - issues.length * 14));
  return { subject: s, characters: s.length, words: words.length, score, issues, good,
    note: "A checklist score, not an open-rate prediction. Opens are machine-polluted anyway; replies are the metric." };
}
export function personalisationScore(input: { subject: string; body: string; claimTrace?: string[] }) {
  const all = `${input.subject}\n${input.body}`; const signals: { label: string; points: number; present: boolean }[] = [];
  const add = (label: string, points: number, present: boolean) => signals.push({ label, points, present });
  add("first name", 10, /\{\{\s*firstName/.test(all) || /^hi [A-Z][a-z]+,/im.test(input.body));
  add("company/brand name", 15, /\{\{\s*company/.test(all));
  add("observed finding slot or claim trace", 30, /\{\{\s*(observation|finding)/.test(all) || (input.claimTrace ?? []).length > 0);
  add("specific page/product/collection mention", 15, /\b(product page|collection|checkout|homepage|cart|PDP)\b/i.test(all));
  add("one clear low-friction question", 15, (input.body.match(/\?/g) ?? []).length >= 1 && (input.body.match(/\?/g) ?? []).length <= 3);
  add("easy no (stop/unsubscribe line)", 15, /not relevant|unsubscribe|reply .?stop/i.test(all));
  const score = signals.filter((s) => s.present).reduce((n, s) => n + s.points, 0);
  return { score, signals, missing: signals.filter((s) => !s.present).map((s) => s.label),
    note: "Personalisation that can be checked on the page. A merge tag is not personalisation until the audit observation behind it is real." };
}
export function analyseCopy(input: { subject: string; body: string; html?: string; claimTrace?: string[];
  observations?: { id: string }[]; step?: number }) {
  const lint = lintDraft(input), spam = spamLint(input), reading = readingLevel(input.body);
  const subject = subjectTest(input.subject), personal = personalisationScore(input);
  const words = reading.words, links = spam.metrics.links, images = spam.metrics.images;
  const suggestions: string[] = [];
  if (words > 125) suggestions.push(`${words} words — cut toward 60–110. One finding, one question.`);
  if (words && words < 35) suggestions.push("Very short. Fine for a bump, thin for a first email with a real finding.");
  if (reading.avgSentenceWords > 20) suggestions.push("Sentences average over 20 words — split them.");
  if (!/\?/.test(input.body)) suggestions.push("No question. A yes/no question is the reply handle.");
  if ((input.body.match(/\bI\b/g) ?? []).length > (input.body.match(/\byou(r)?\b/gi) ?? []).length + 3)
    suggestions.push("More \"I\" than \"you\" — flip the centre of gravity to their store.");
  if (personal.missing.length) suggestions.push(`Missing: ${personal.missing.join(", ")}.`);
  if (/\[|\bTBC\b|PRICE NOT SET/i.test(input.body)) suggestions.push("Brackets/TBC remain — the owner fills those; they must never send.");
  return { lint, spam, reading, subject, personalisation: personal,
    metrics: { words, characters: input.body.length, links, images,
      linkPer100Words: words ? Math.round((links / words) * 1000) / 10 : 0,
      imageTextRatio: words ? Math.round((images / words) * 1000) / 1000 : 0,
      questions: (input.body.match(/\?/g) ?? []).length,
      mergeTags: [...new Set((`${input.subject} ${input.body}`.match(/\{\{\s*[a-zA-Z]+\s*\}\}/g) ?? []))],
      spamWords: spam.metrics.spamWords },
    suggestions,
    sendableShape: lint.clean && spam.clean,
    note: "Deterministic checks only. No invented reply-rate forecast — the learning engine speaks when real sends exist." };
}

// ===================== 5. Money (integer cents, manual only) ================
export interface InvoiceItem { label: string; quantity: number; unitCents: number }
export function invoiceTotals(items: InvoiceItem[], opts: { taxBps?: number; discountCents?: number } = {}) {
  const fin = (v: any, max: number) => Number.isFinite(Number(v)) ? Math.min(max, Math.max(0, Number(v))) : 0;
  const clean = (Array.isArray(items) ? items : []).slice(0, 100).map((i) => ({ label: String(i?.label ?? "").slice(0, 240),
    quantity: Math.round(fin(i?.quantity, 100_000) * 100) / 100,
    unitCents: Math.round(fin(i?.unitCents, 100_000_000)) })).filter((i) => i.label && i.quantity > 0);
  const lines = clean.map((i) => ({ ...i, lineCents: Math.round(i.quantity * i.unitCents) }));
  const subtotalCents = lines.reduce((s, l) => s + l.lineCents, 0);
  const discountCents = Math.max(0, Math.min(subtotalCents, Math.round(fin(opts.discountCents, 2_000_000_000))));
  const taxBps = Math.max(0, Math.min(5000, Math.round(fin(opts.taxBps, 5000)))); // 0–50%, the owner's call
  const taxCents = Math.round(((subtotalCents - discountCents) * taxBps) / 10000);
  return { items: lines, subtotalCents, discountCents, taxBps, taxCents,
    totalCents: subtotalCents - discountCents + taxCents };
}
export const money = (cents: number, currency = "USD") =>
  `${currency} ${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export function nextInvoiceNumber(existing: string[], now = new Date()) {
  const year = now.getUTCFullYear();
  const n = existing.map((x) => x.match(new RegExp(`^INV-${year}-(\\d+)$`))?.[1]).filter(Boolean)
    .map(Number).reduce((a, b) => Math.max(a, b), 0);
  return `INV-${year}-${String(n + 1).padStart(3, "0")}`;
}

// ===================== 6. API keys + webhook HMAC ===========================
export const API_SCOPES = ["read", "write"] as const;
export function newApiKey() {
  const secret = crypto.randomBytes(32).toString("base64url");
  const key = `mnx_${secret}`;
  return { key, prefix: key.slice(0, 12), keyHash: sha256(key) };
}
export const hashApiKey = (key: string) => sha256(String(key ?? "").trim());
export function scopeAllows(scopes: string[], method: string) {
  const read = ["GET", "HEAD"].includes(method.toUpperCase());
  return read ? scopes.includes("read") || scopes.includes("write") : scopes.includes("write");
}
export const WEBHOOK_EVENTS = ["positive_reply", "booking_created", "bounce_spike",
  "proposal_accepted", "invoice_paid", "ops_alert", "test"] as const; // ops_alert: wave-8 box health, opt-in per channel, never prospect data
export function webhookSignature(secret: string, timestamp: string, body: string) {
  return "sha256=" + crypto.createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}
export function verifyWebhookSignature(secret: string, timestamp: string, body: string, given: string) {
  const want = webhookSignature(secret, timestamp, body);
  return given?.length === want.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(want));
}
export const webhookBackoffMs = (attempt: number) => Math.min(6 * 3600e3, 60e3 * 2 ** Math.max(0, attempt - 1));
/** SSRF line for outbound webhooks/alerts: https public, or loopback only
 *  when explicitly a local test. Demo mode refuses external entirely (DB layer). */
export function outboundUrlVerdict(raw: string, opts: { allowLoopback?: boolean } = {}) {
  let u: URL; try { u = new URL(String(raw ?? "")); } catch { return { ok: false, reason: "Not a valid URL." }; }
  const loop = ["127.0.0.1", "localhost", "::1"].includes(u.hostname);
  if (loop) return opts.allowLoopback ? { ok: true, loopback: true, url: u.toString() }
    : { ok: false, reason: "Loopback URLs are only for explicit local tests." };
  if (u.protocol !== "https:") return { ok: false, reason: "https only." };
  if (isPrivateHost(u.hostname))
    return { ok: false, reason: "Private/reserved hosts are refused." };
  if (u.username || u.password) return { ok: false, reason: "No credentials in URLs — use the signing secret." };
  return { ok: true, loopback: false, url: u.toString() };
}

// ===================== 7. Audit diff + enrichment + card ====================
export function auditDiff(before: any, after: any) {
  const obs = (a: any) => new Map(((a?.observations ?? []) as any[]).map((o) => [o.id, o]));
  const b = obs(before), n = obs(after), changes: any[] = [];
  for (const id of new Set([...b.keys(), ...n.keys()])) {
    const x = b.get(id), y = n.get(id);
    if (!x) changes.push({ id, label: y.label, change: "new_observation", before: null, after: y.observed, evidence: y.evidence });
    else if (!y) changes.push({ id, label: x.label, change: "no_longer_checked", before: x.observed, after: null });
    else if (x.observed !== y.observed) changes.push({ id, label: y.label,
      change: y.observed === true ? "now_observed" : y.observed === false ? "no_longer_observed" : "now_uncertain",
      before: x.observed, after: y.observed, evidence: y.evidence, confidence: y.confidence });
  }
  const painsB = new Set(before?.painPointIds ?? []), painsN = new Set(after?.painPointIds ?? []);
  return { changes, unchanged: [...b.keys()].filter((id) => n.has(id) && b.get(id).observed === n.get(id).observed).length,
    painPointsResolved: [...painsB].filter((p) => !painsN.has(p)),
    painPointsNew: [...painsN].filter((p) => !painsB.has(p)),
    platform: { before: before?.platform ?? null, after: after?.platform ?? null },
    confidence: { before: before?.confidence ?? null, after: after?.confidence ?? null },
    speedScore: { before: before?.speed?.score ?? null, after: after?.speed?.score ?? null },
    note: "Page-source observations compared like for like. \"No longer observed\" is not proof it was removed — consent gates and tag managers hide things." };
}
/** Own-website enrichment from an audit the owner already ran. Presence fields
 *  only — no third-party databases, no email harvesting, no people data. */
export function enrichmentFromAudit(findings: any, html = "") {
  const f = findings ?? {}; const obs: any[] = f.observations ?? [];
  const seen = (re: RegExp) => { const o = obs.find((x) => re.test(x.id) || re.test(x.label ?? ""));
    return o ? o.observed : null; };
  const social = (host: string) => { const m = String(html).match(new RegExp(`https?://(?:www\\.)?${host}/[A-Za-z0-9_.\\-/]+`, "i"));
    return m ? m[0].replace(/["'<>].*$/, "") : null; };
  return { platform: f.platform ?? null,
    catalogue: f.catalogue ? { products: f.catalogue.productCount ?? f.catalogue.products ?? null,
      priceBand: f.catalogue.priceBand ?? null, soldOutShare: f.catalogue.soldOutShare ?? null } : null,
    signals: { metaPixel: seen(/meta.*pixel|pixel/i), ga4: seen(/ga4/i), gtm: seen(/gtm|tag manager/i),
      serverSide: seen(/server|capi/i), reviews: seen(/review/i), emailCapture: seen(/email capture|newsletter|klaviyo/i),
      chat: seen(/chat/i), subscriptions: seen(/subscription/i) },
    socialLinks: { instagram: social("instagram\\.com"), facebook: social("facebook\\.com"),
      tiktok: social("tiktok\\.com"), linkedin: social("linkedin\\.com"), youtube: social("youtube\\.com") },
    contactPage: /\/pages\/contact|\/contact\b/i.test(html) ? true : html ? false : null,
    auditConfidence: f.confidence ?? null,
    source: "the owner's own audit of the store's public homepage. No third-party data, no harvested emails." };
}
const xml = (s: any) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const wrapText = (s: string, n: number, max = 3) => {
  const words = String(s).split(/\s+/), lines: string[] = []; let line = "";
  for (const w of words) { if ((line + " " + w).trim().length > n) { lines.push(line.trim()); line = w; } else line += " " + w; }
  if (line.trim()) lines.push(line.trim());
  return lines.slice(0, max).map((l, i) => i === max - 1 && lines.length > max ? l.slice(0, n - 1) + "…" : l);
};
/** Branded audit card SVG. Real findings only, not-observed language kept,
 *  demo labelled on the card itself so a screenshot cannot lie. */
export function auditCardSvg(input: { company: string; domain?: string | null; platform?: string | null;
  findings: string[]; confidence?: number | null; demo?: boolean; date?: string }) {
  const findings = (input.findings ?? []).filter(Boolean).slice(0, 3);
  let y = 252; const blocks: string[] = [];
  for (const [i, f] of findings.entries()) {
    const lines = wrapText(f, 62, 2);
    blocks.push(`<circle cx="76" cy="${y - 6}" r="15" fill="#7257F5"/><text x="76" y="${y}" text-anchor="middle" font-size="16" font-weight="700" fill="#FFFFFF">${i + 1}</text>`);
    for (const l of lines) { blocks.push(`<text x="112" y="${y}" font-size="21" fill="#111827">${xml(l)}</text>`); y += 30; }
    y += 22;
  }
  if (!findings.length) blocks.push(`<text x="64" y="270" font-size="21" fill="#4B5563">No findings recorded yet — run an audit first. This card never invents one.</text>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" font-family="Inter, Arial, sans-serif">
<rect width="1200" height="630" fill="#FFFFFF"/><rect width="1200" height="10" fill="#7257F5"/>
<rect x="64" y="52" width="44" height="44" rx="10" fill="#111827"/><text x="86" y="83" text-anchor="middle" font-size="24" font-weight="800" fill="#FFFFFF">M</text>
<text x="124" y="72" font-size="20" font-weight="700" fill="#111827">MailNex Owner</text>
<text x="124" y="96" font-size="16" fill="#6B7280">example.com · store audit notes</text>
${input.demo ? `<rect x="980" y="52" width="156" height="36" rx="18" fill="#FEF3C7"/><text x="1058" y="76" text-anchor="middle" font-size="16" font-weight="700" fill="#92400E">DEMO DATA</text>` : ""}
<text x="64" y="168" font-size="44" font-weight="800" fill="#111827">${xml(String(input.company).slice(0, 42))}</text>
<text x="64" y="204" font-size="19" fill="#6B7280">${xml([input.domain, input.platform, input.confidence != null ? `audit confidence ${Math.round(input.confidence * 100)}%` : "", input.date].filter(Boolean).join("  ·  "))}</text>
${blocks.join("\n")}
<text x="64" y="578" font-size="16" fill="#6B7280">Observed in public page source. "Could not observe" is not proof something is missing.</text>
<text x="1136" y="578" text-anchor="end" font-size="15" fill="#9CA3AF">Made with MailNex</text></svg>`;
}

// ===================== 8. Loom script (claim-traced) ========================
export function loomScript(input: { firstName?: string | null; company: string; domain?: string | null;
  observations?: any[]; painPoints?: string[]; painPointIds?: string[]; demo?: boolean }) {
  const pains = (input.painPoints ?? []).filter(Boolean).slice(0, 3);
  const ids = (input.painPointIds ?? []).slice(0, pains.length);
  const name = input.firstName?.trim() || "there";
  const beats: { at: string; say: string; show: string }[] = [
    { at: "0:00–0:10", say: `Hi ${name}, I'm the owner. I spent a few minutes on ${input.company}${input.domain ? ` (${input.domain})` : ""} before emailing you — this is that walkthrough, under ninety seconds.`,
      show: "Their homepage, your face small in the corner." },
  ];
  pains.forEach((p, i) => beats.push({ at: `0:${10 + i * 18}–0:${28 + i * 18}`,
    say: `${["First", "Second", "Third"][i]}: ${p} I am careful with wording here — page source can hide things behind consent or a tag manager, so this is what I could and could not observe, not an accusation.`,
    show: "The exact page/section the observation came from. Zoom once, no red arrows everywhere." }));
  if (!pains.length) beats.push({ at: "0:10–0:40",
    say: "Honestly, my audit did not surface a finding strong enough to record a video about. I would rather say that than invent a problem.",
    show: "Nothing. Do not send this video — re-audit or pick a better-fit store." });
  beats.push({ at: pains.length ? "1:05–1:25" : "0:40–0:55",
    say: `If it is useful, I can send the short written breakdown, or we can look at it together for twenty minutes. If the numbers already agree on your side, tell me and I will leave it there. Either way, thanks for watching.`,
    show: "Back to homepage. End clean, no countdown, no pressure." });
  const words = beats.reduce((n, b) => n + b.say.split(/\s+/).length, 0);
  return { title: `${input.company} — ${pains.length || "no"} thing${pains.length === 1 ? "" : "s"} I noticed`,
    beats, script: beats.map((b) => `[${b.at}] ${b.say}\n  Show: ${b.show}`).join("\n\n"),
    claimTrace: ids, words, estimatedSeconds: Math.round((words / 145) * 60),
    ready: pains.length > 0, demo: !!input.demo,
    note: "Every factual line traces to an audit observation id. the owner records it himself — MailNex has no Loom bot and no synthetic voice of him." };
}

// ===================== 9. Help markdown (docs/help convention) ==============
export function parseHelpMarkdown(raw: string, filename = "") {
  const s = String(raw ?? ""); const fm: Record<string, string> = {}; let body = s;
  const m = s.match(/^---\n([\s\S]*?)\n---\n?/);
  if (m) { body = s.slice(m[0].length);
    for (const line of m[1].split("\n")) { const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
      if (kv) fm[kv[1]] = kv[2].replace(/^["']|["']$/g, "").trim(); } }
  const slug = fm.slug || filename.replace(/\.md$/i, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const heading = body.match(/^#\s+(.+)$/m)?.[1]?.trim();
  const firstPara = body.replace(/^#.*$/m, "").trim().split(/\n\s*\n/)[0]?.replace(/\s+/g, " ").slice(0, 280) ?? "";
  return { slug, title: fm.title || heading || slug, category: fm.category || "general",
    summary: fm.summary || firstPara, summaryBn: fm.summary_bn || fm.summaryBn || fm.bangla_summary || null,
    order: Number(fm.order ?? 999), updated: fm.updated || null,
    keywords: (fm.keywords ?? "").replace(/[\[\]"]/g, "").split(",").map((x) => x.trim()).filter(Boolean), body: body.trim(), frontmatter: fm };
}
export function searchHelp(articles: any[], q: string) {
  const terms = String(q ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return articles;
  return articles.map((a) => { const hay = `${a.title} ${a.category} ${a.summary} ${a.summaryBn ?? ""} ${a.body}`.toLowerCase();
      const score = terms.reduce((n, t) => n + (a.title.toLowerCase().includes(t) ? 5 : 0)
        + (hay.split(t).length - 1), 0);
      return { ...a, _score: score }; })
    .filter((a) => a._score > 0).sort((x, y) => y._score - x._score)
    .map(({ _score, ...a }) => a);
}

// ===================== 10. Seeded copy (unconfirmed drafts) =================
// Written for the owner to edit. NO prices as fact, NO clients, NO results —
// brackets and merge tags where a fact is his to supply. `confirmed:false`
// until he says otherwise in the UI.
const T = (slug: string, category: string, name: string, subject: string, body: string, notes: string, confirmed = false) =>
  ({ slug, kind: "template", category, name, subject, body, notes, seeded: true, confirmed,
    variables: [...new Set((`${subject} ${body}`.match(/\{\{\s*([a-zA-Z]+)\s*\}\}/g) ?? []).map((x) => x.replace(/[{}\s]/g, "")))] });
const S = (slug: string, category: string, name: string, body: string, notes: string, confirmed = false) =>
  ({ slug, kind: "snippet", category, name, subject: null as string | null, body, notes, seeded: true, confirmed, variables: [] as string[] });
export const COPY_SEEDS = [
  T("tracking-fix-first", "tracking", "Tracking fix — first email", "{{company}}: one tracking thing I noticed",
    "Hi {{firstName}},\n\n{{observation}}\n\nI fix exactly this for fashion and beauty stores: browser and server events checked side by side, Meta CAPI and GA4 deduplication confirmed, then the numbers verified against real orders before anything else changes.\n\nWant the short breakdown of what I observed and what I would check first?\n\n{{signature}}\n\nNot relevant? Reply \"stop\" and I won't email you again.",
    "Observation must come from a real audit. No price in email one."),
  T("tracking-fix-followup", "tracking", "Tracking fix — concrete follow-up", "Re: {{company}}: one tracking thing I noticed",
    "Hi {{firstName}},\n\nTo be concrete: when browser and server events disagree, ad platforms optimise toward the wrong purchases and reporting arguments start. The fix is measurement first, changes second.\n\nIf your numbers already agree, I will tell you that and stop there. Worth a look for {{company}}?\n\n{{signature}}\n\nNot relevant? Reply \"stop\" and I won't email you again.",
    "Same thread only, so the Re: is honest."),
  T("cro-first", "cro", "CRO — product page finding", "{{company}} product pages",
    "Hi {{firstName}},\n\n{{observation}}\n\nI work on Shopify and WooCommerce conversion for fashion, beauty and lifestyle brands — measured changes, one hypothesis at a time, no redesign theatre.\n\nWant me to send the three changes I would test first, and why?\n\n{{signature}}\n\nNot relevant? Reply \"stop\" and I won't email you again.",
    "Never promise a conversion lift number. Nobody knows it yet."),
  T("ai-agent-first", "ai_agent", "AI agent — demo offer (confirm terms)", "a working demo for {{company}}?",
    "Hi {{firstName}},\n\n{{observation}}\n\nI build AI agents for stores that answer product and order questions from your own catalogue — with a human handoff, not a chatbot guessing.\n\n[the owner: confirm the current demo terms, price and timeline before this is used.]\n\nWant to see what it would look like on {{company}}'s products?\n\n{{signature}}\n\nNot relevant? Reply \"stop\" and I won't email you again.",
    "Terms deliberately blank: the owner's earlier $500/7-day pitch is his to re-confirm, not code's to assert."),
  T("reactivation", "reactivation", "Reactivation — old conversation", "{{company}}, still worth a look?",
    "Hi {{firstName}},\n\nWe spoke a while ago about {{company}} and timing was wrong. I re-checked the store fresh rather than recycling old notes:\n\n{{observation}}\n\nIf it is a priority now, I can send the updated breakdown. If not, a one-word no is genuinely fine.\n\n{{signature}}",
    "Only for people the owner actually spoke to. Re-audit first — the copy says he did."),
  T("referral-ask", "referral", "Referral — wrong person, politely", "who looks after this at {{company}}?",
    "Hi {{firstName}},\n\nI may have the wrong person, and I would rather ask than guess. {{observation}}\n\nWho looks after tracking and the store at {{company}}? Happy to send them the short version directly, or drop it entirely if it is not useful.\n\nThanks either way,\n{{signature}}",
    "A referral becomes a pending suggestion in MailNex, never an auto-enrolment."),
  T("breakup", "breakup", "Breakup — polite close", "last one from me, {{firstName}}",
    "Hi {{firstName}},\n\nLast one from me. If tracking and conversion work is not a priority for {{company}} right now, that is a perfectly good answer and I will leave it there.\n\nIf it becomes one, reply to this email and I will re-check the store fresh.\n\nThanks for reading this far.\n\n{{signature}}",
    "No guilt, no fake deadline. Then actually stop — the sequence ends."),
  T("findings-page", "tracking", "Findings page offer", "{{company}} findings, one page",
    "Hi {{firstName}},\n\nI put what I observed on {{company}} into one private page — including what I could not observe, because page source hides things and I won't pretend otherwise.\n\nWant the link?\n\n{{signature}}\n\nNot relevant? Reply \"stop\" and I won't email you again.",
    "Ask first, link second. Cold links in email one cost deliverability."),
  S("snippet-easy-no", "closers", "Easy no", "Not relevant? Reply \"stop\" and I won't email you again.", "Every cold email. The gate honours it instantly."),
  S("snippet-honest-observation", "honesty", "Not-observed wording", "I could not observe this in the public page source — consent gates and tag managers can hide it, so I am flagging it to check, not claiming it is missing.", "The sentence that keeps an audit email true."),
  S("snippet-no-borrowed-proof", "honesty", "No borrowed proof", "I won't borrow another brand's results to sell you this. I will show you what I observed on your store, what I would fix first, and how we would measure it.", "Use until the owner's proof vault has permissioned results."),
  S("snippet-booking", "closers", "Call, low pressure", "If talking is easier than reading, I keep a few 20-minute slots open — your timezone, no deck, we look at your store together.", "Pair with the /book link only after a reply."),
  S("snippet-price-hold", "objections", "Price question hold", "Fair question. The honest answer depends on what the audit actually finds, so I would rather give you an exact number in writing than a range that means nothing. [the owner writes the exact price here.]", "Price text is always the owner's exact words."),

  // Approved offer sequence (12 Dec 2026): confirmed angles/subjects.
  // Price only after a reply or on the call — none of these carry a price.
  T("offer-email-1-finding", "offer_sequence", "Approved email 1 — The finding", "{{company}} — purchase events",
    "Hi {{firstName}},\n\n{{observation}}\n\nI fix Meta CAPI, GA4 and GTM server-side, plus the top conversion leaks, in 7 days — fixed price, no retainer required.\n\nWant the 2-minute breakdown?\n\n{{signature}}\n\nNot relevant? Reply \"stop\" and I won't email you again.",
    "Approved angle 1. Observation must be claim-traced to the audit. No price.", true),
  T("offer-email-2-cost", "offer_sequence", "Approved email 2 — The cost (day 3)", "Re: {{company}} — purchase events",
    "Hi {{firstName}},\n\nWhen purchase events are missing or double-counted server-side, Meta optimises on incomplete data and spend follows the wrong signal.\n\nThe fix is a fixed-scope 7-day job: Shopify Tracking + Conversion Fix. If your numbers already agree, I will tell you that and stop there.\n\nWorth a look for {{company}}?\n\n{{signature}}\n\nNot relevant? Reply \"stop\" and I won't email you again.",
    "Approved angle 2. Offer named, price still held until reply/call.", true),
  T("offer-email-3-teardown", "offer_sequence", "Approved email 3 — The teardown (day 7)", "recorded this for {{company}}",
    "Hi {{firstName}},\n\nI recorded a short teardown of what I observed on {{company}} — what is firing, what I could not observe, and what I would fix first.\n\nWant me to send it?\n\n{{signature}}\n\nNot relevant? Reply \"stop\" and I won't email you again.",
    "Approved angle 3. Only send if the owner actually recorded it.", true),
  T("offer-email-4-close", "offer_sequence", "Approved email 4 — The close (day 14)", "should I close this?",
    "Hi {{firstName}},\n\nShould I close this? If timing is wrong, that is a perfectly good answer and I will leave it there.\n\nThanks for reading this far.\n\n{{signature}}\n\nNot relevant? Reply \"stop\" and I won't email you again.",
    "Approved angle 4. Polite breakup, door left open.", true),
  S("snippet-booking-approved", "closers", "20-Minute Tracking Review invite",
    "If talking is easier: I do a 20-Minute Tracking Review — I'll walk through what I found on your store, what it's likely costing your ads, and exactly what I'd fix first. No pitch deck, no obligation. You get the findings, the fix order, and a fixed price if you want me to do it.",
    "Approved booking copy (12 Dec 2026). Pair with /book after a reply.", true),
  S("snippet-price-approved", "objections", "Price answer (confirmed offer)",
    "The Shopify Tracking + Conversion Fix is $499 fixed, 7 days from access, 50% to start and 50% on handover. It includes the tracking audit, server-side CAPI + GA4 via GTM tested end-to-end, the top 3 conversion leaks fixed, a before/after report, and 14 days of post-fix monitoring. If I can't get your core events firing correctly server-side within 7 days of receiving access, you don't pay the balance.",
    "Confirmed price — for replies/calls/proposals, never cold email 1. the owner approves exact text before sending.", true),
  S("snippet-agency", "objections", "We have an agency", "That makes sense — most stores your size do. This is narrow measurement work agencies often hand off, and I am happy to send the findings to them directly if that is easier.", "Never trash their agency."),
];
export const TOUCH_TEMPLATES: Record<string, { label: string; template: string; rule: string }> = {
  linkedin: { label: "LinkedIn (manual)", rule: "the owner sends it himself, in LinkedIn, one person at a time. No automation, no scraping, no connection spam.",
    template: "Hi {{firstName}} — I emailed you about one thing I observed on {{company}}'s store. No pitch here; if email is a bad channel, happy to send the two-line version wherever suits you. — the owner" },
  instagram: { label: "Instagram (manual)", rule: "Manual DM from the owner's own account only if the brand is active there. No bots, no mass DMs.",
    template: "Hi, I'm the owner — I work on Shopify tracking/CRO for fashion and beauty brands. I noticed one thing on {{company}}'s store and emailed the details. Worth me sending the short version here?" },
  website: { label: "Website contact form (manual)", rule: "Only where the store invites contact, honest identity, never disguised as a customer enquiry.",
    template: "Hello {{company}} team, I'm MailNex Owner (example.com). I audited your public store pages and found a tracking point worth checking. Who is the right person for the short breakdown? This is a business enquiry, not a customer order." },
  loom: { label: "Loom video (the owner records)", rule: "Script is claim-traced; the owner records his own face and voice. No synthetic clone.",
    template: "Record the generated 60–90 second script, send the link in a reply or follow-up the owner approves." },
  call: { label: "Phone call (manual)", rule: "Only a number the owner legitimately has, business hours in their timezone, stop at the first no.",
    template: "Hi, is {{firstName}} around? I'm the owner — I emailed about one observed tracking point on {{company}}. Twenty seconds to say why, then you decide." },
};

/** PATCH semantics: an absent events field means "leave opt-ins alone".
 *  Only an actual array changes them (filtered to known events); an array
 *  that filters to nothing also leaves the old opt-ins rather than silently
 *  unsubscribing the channel from everything. */
export function alertChannelEventsForPatch(input: any, oldEvents: string[]): string[] {
  if (!Array.isArray(input?.events)) return oldEvents;
  const evts = [...new Set(input.events.filter((e: string) => (WEBHOOK_EVENTS as readonly string[]).includes(e)))] as string[];
  return evts.length ? evts : oldEvents;
}
