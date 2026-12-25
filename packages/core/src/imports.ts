// List import pipeline (S1-6): CSV and XLSX go through the SAME preview /
// mapping / dry-run / commit analysis, so a spreadsheet cannot bypass a check
// a CSV gets. XLSX via read-excel-file (maintained, ~2.8 MB unpacked, read-only
// — exceljs is several times larger and also writes, which we never need).
// Pure analysis here; the API does the DB writes and re-checks suppression.

import { readSheet } from "read-excel-file/node";

export type Row = Record<string, string>;
export const IMPORT_FIELDS = ["email", "firstName", "lastName", "title", "company", "website", "country", "industry", "platform", "notes"] as const;
export type ImportField = typeof IMPORT_FIELDS[number];

const ALIASES: Record<ImportField, string[]> = {
  email: ["email", "emailaddress", "workemail", "e-mail", "mail", "contactemail"],
  firstName: ["firstname", "first", "name", "contactname", "givenname"],
  lastName: ["lastname", "last", "surname", "familyname"],
  title: ["title", "role", "position", "jobtitle"],
  company: ["company", "companyname", "brand", "store", "storename", "organisation", "organization", "business"],
  website: ["website", "domain", "url", "storeurl", "companydomain", "site"],
  country: ["country", "countrycode", "market"],
  industry: ["industry", "niche", "category", "vertical"],
  platform: ["platform", "tech", "ecommerceplatform"],
  notes: ["notes", "note", "comment", "comments"],
};
const norm = (h: string) => h.toLowerCase().replace(/[\s_-]+/g, "");

/** Explicit mapping (field -> header, from the UI) wins; otherwise alias match. */
export function detectMapping(headers: string[], explicit: Partial<Record<ImportField, string>> = {}): Partial<Record<ImportField, string>> {
  const out: Partial<Record<ImportField, string>> = {};
  for (const f of IMPORT_FIELDS) {
    if (explicit[f] && headers.includes(explicit[f]!)) { out[f] = explicit[f]; continue; }
    const hit = headers.find((h) => ALIASES[f].includes(norm(h)) || ALIASES[f].includes(h.toLowerCase().trim()));
    if (hit) out[f] = hit;
  }
  return out;
}

export function parseCsvText(text: string): { headers: string[]; rows: Row[] } {
  const rows: string[][] = []; let row: string[] = [], cur = "", q = false;
  const s = String(text ?? "").replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) { const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(cur); cur = ""; }
    else if (c === "\n") { row.push(cur); rows.push(row); row = []; cur = ""; }
    else if (c !== "\r") cur += c; }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return tableToRows(rows);
}

export function tableToRows(table: unknown[][]): { headers: string[]; rows: Row[] } {
  const clean = (table ?? []).filter((r) => Array.isArray(r) && r.some((c) => c != null && String(c).trim() !== ""));
  if (clean.length > 20001) throw new Error("Over 20,000 rows — split the list. Quality beats one giant upload.");
  const [head, ...body] = clean;
  if ((head ?? []).length > 200) throw new Error("Over 200 columns — that is not a lead list shape MailNex can map safely.");
  // Duplicate headers used to silently overwrite each other in the row
  // object (data loss). Suffix repeats so every column survives.
  const seenH = new Map<string, number>();
  const headers = (head ?? []).map((h, i) => {
    const base = String(h ?? "").trim() || `column_${i + 1}`;
    const n = (seenH.get(base.toLowerCase()) ?? 0) + 1; seenH.set(base.toLowerCase(), n);
    return n > 1 ? `${base} (${n})` : base;
  });
  const cell = (v: unknown) => (v == null ? "" : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim()).slice(0, 5000);
  return { headers, rows: body.map((r) => Object.fromEntries(headers.map((h, i) => [h, cell(r[i])]))) };
}

/** Zip-bomb / traversal pre-scan for .xlsx (a zip): walk the central
 *  directory and refuse absurd entry counts, total uncompressed size, or
 *  path-escaping names BEFORE the parser inflates anything. */
export function assertSafeZip(buffer: Buffer | Uint8Array): void {
  const buf = Buffer.from(buffer);
  // Find End Of Central Directory (last 64KB).
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--)
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("That spreadsheet zip has no central directory — it may be corrupt.");
  const entries = buf.readUInt16LE(eocd + 10);
  if (entries > 200) throw new Error(`Spreadsheet zip has ${entries} entries — refused (a real .xlsx has a handful).`);
  let off = buf.readUInt32LE(eocd + 16), totalUncompressed = 0;
  for (let n = 0; n < entries; n++) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50)
      throw new Error("That spreadsheet zip directory is malformed — refused.");
    const uncompressed = buf.readUInt32LE(off + 24);
    const nameLen = buf.readUInt16LE(off + 28), extraLen = buf.readUInt16LE(off + 30),
      commentLen = buf.readUInt16LE(off + 32);
    const name = buf.subarray(off + 46, off + 46 + nameLen).toString();
    if (name.includes("..") || name.startsWith("/") || name.startsWith("\\"))
      throw new Error("That spreadsheet zip contains a path-escaping entry — refused.");
    totalUncompressed += uncompressed;
    if (totalUncompressed > 50 * 1024 * 1024)
      throw new Error("Spreadsheet unpacks to over 50 MB — refused (zip-bomb posture). Split the list.");
    off += 46 + nameLen + extraLen + commentLen;
  }
}

/** First sheet by default; sheet name/index selectable. Size-capped by caller. */
export async function parseXlsx(buffer: Buffer | Uint8Array, sheet?: number | string): Promise<{ headers: string[]; rows: Row[]; sheet: string | number }> {
  if (!buffer?.length) throw new Error("That spreadsheet was empty.");
  if (buffer.length > 10 * 1024 * 1024) throw new Error("Spreadsheet is over 10 MB. Split the list — quality beats one giant upload.");
  // .xlsx is a zip: PK\x03\x04. A renamed .csv/.xls gets a plain answer, not a stack trace.
  if (!(buffer[0] === 0x50 && buffer[1] === 0x4b))
    throw new Error("That file is not a real .xlsx (old .xls and renamed CSVs look like this). Save it as .xlsx or upload the CSV.");
  assertSafeZip(buffer);
  let data: unknown[][];
  try { data = await readSheet(Buffer.from(buffer), sheet as any) as unknown[][]; }
  catch (e: any) { throw new Error(`Could not read that spreadsheet: ${String(e?.message ?? e).slice(0, 200)}`); }
  return { ...tableToRows(data), sheet: sheet ?? 1 };
}

export interface AnalyzedLead {
  rowNumber: number; email: string; firstName?: string; lastName?: string; title?: string;
  company?: string; website?: string; country?: string; industry?: string; platform?: string; notes?: string;
  customFields: Row;
}
export interface ImportAnalysis {
  headers: string[]; mapping: Partial<Record<ImportField, string>>; total: number;
  valid: AnalyzedLead[]; counts: { valid: number; invalid: number; duplicateInFile: number; alreadyKnown: number; suppressed: number };
  problems: { row: number; reason: string; email?: string }[]; unmappedColumns: string[]; note: string;
}

const COUNTRIES: Record<string, string> = { "united states": "US", usa: "US", america: "US", "united kingdom": "GB", uk: "GB", britain: "GB", england: "GB", canada: "CA", australia: "AU", ireland: "IE", germany: "DE", netherlands: "NL", france: "FR" };
export const normalizeCountry = (c?: string) => {
  if (!c?.trim()) return undefined;
  const t = c.trim();
  return COUNTRIES[t.toLowerCase()] ?? (t.length === 2 ? t.toUpperCase() : t.toUpperCase().slice(0, 2));
};
export const cleanDomain = (w?: string) => w?.trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/[/?#].*$/, "").toLowerCase() || undefined;

/**
 * Dry-run analysis shared by CSV + XLSX. Suppressed/known sets come from the DB
 * (emails AND domains). Custom fields = every unmapped column, kept verbatim,
 * so the owner's own list columns are never thrown away.
 */
export function analyzeImport(input: { headers: string[]; rows: Row[] }, opts: {
  mapping?: Partial<Record<ImportField, string>>;
  suppressedEmails?: Iterable<string>; suppressedDomains?: Iterable<string>; existingEmails?: Iterable<string>;
  problemLimit?: number;
} = {}): ImportAnalysis {
  const mapping = detectMapping(input.headers, opts.mapping);
  const mapped = new Set(Object.values(mapping));
  const supE = new Set([...(opts.suppressedEmails ?? [])].map((e) => e.toLowerCase()));
  const supD = new Set([...(opts.suppressedDomains ?? [])].map((d) => d.toLowerCase()));
  const known = new Set([...(opts.existingEmails ?? [])].map((e) => e.toLowerCase()));
  const seen = new Set<string>();
  const valid: AnalyzedLead[] = []; const problems: ImportAnalysis["problems"] = [];
  const counts = { valid: 0, invalid: 0, duplicateInFile: 0, alreadyKnown: 0, suppressed: 0 };
  const limit = opts.problemLimit ?? 50;
  const problem = (row: number, reason: string, email?: string) => { if (problems.length < limit) problems.push({ row, reason, email }); };

  input.rows.forEach((r, i) => {
    const rowNumber = i + 2; // header is row 1, like the spreadsheet shows
    const get = (f: ImportField) => (mapping[f] ? (r[mapping[f]!] ?? "").trim() : "") || undefined;
    const email = (get("email") ?? "").toLowerCase().replace(/^mailto:/, "").replace(/[<>\s]/g, "");
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { counts.invalid++; problem(rowNumber, email ? "invalid email" : "missing email", email || undefined); return; }
    if (seen.has(email)) { counts.duplicateInFile++; problem(rowNumber, "duplicate in this file", email); return; }
    seen.add(email);
    if (supE.has(email) || supD.has(email.split("@")[1])) { counts.suppressed++; problem(rowNumber, "suppressed (do-not-email) — never imported", email); return; }
    if (known.has(email)) { counts.alreadyKnown++; problem(rowNumber, "already in the system", email); return; }
    let firstName = get("firstName"), lastName = get("lastName");
    if (firstName && !lastName && mapping.firstName && /^(name|contact)/i.test(mapping.firstName) && firstName.includes(" ")) {
      const parts = firstName.split(/\s+/); firstName = parts[0]; lastName = parts.slice(1).join(" ");
    }
    valid.push({ rowNumber, email, firstName, lastName, title: get("title"), company: get("company"),
      website: cleanDomain(get("website")), country: normalizeCountry(get("country")),
      industry: get("industry"), platform: get("platform")?.toLowerCase(), notes: get("notes"),
      customFields: Object.fromEntries(Object.entries(r).filter(([k, v]) => !mapped.has(k) && v !== "")) });
  });
  counts.valid = valid.length;
  return { headers: input.headers, mapping, total: input.rows.length, valid, counts, problems,
    unmappedColumns: input.headers.filter((h) => !mapped.has(h)),
    note: mapping.email ? "Dry run: nothing is imported until you commit. Unmapped columns are kept as custom fields."
      : "No email column found. Pick which column holds the email address, then preview again." };
}
