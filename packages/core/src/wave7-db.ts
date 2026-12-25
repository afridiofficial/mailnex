// Wave 7 services, part 1: onboarding/help, list superpowers, manual
// touches, copy lab. Gates stay above everything here: imports go through
// the same analyzeImport + suppression re-check, merges never un-suppress,
// touches are human tasks (no bots), copy seeds are unconfirmed drafts.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { audits, campaigns, companies, copyTemplates, db, dedupeSuggestions, domains, drafts,
  enrollments, importMappings, leadLists, leads, mailboxes, manualTouches, offers, operatorState,
  ownerProfile, savedSegments, suppressions, tasks, threads, messages, bookings, deals, trackingEvents } from "@ces/db";
import { config, normalizeEmail } from "@ces/shared";
import { logAction, logEvent, suppressionCheck } from "./index.ts";
import { aiKeyStatus } from "./app-settings.ts";
import { inventedNumbers, routedJson } from "./ai-pipelines.ts";
import { PilotError, cleanSegment, eligibleProspects, latestAuditForLead, notify, renderTemplate } from "./campaigns.ts";
import { analyzeImport, parseCsvText, parseXlsx } from "./imports.ts";
import { latestVerifications, suppressionSets } from "./planning-db.ts";
import { mustId } from "./wave6-db.ts";
import { COPY_SEEDS, IMPORT_PRESETS, TOUCH_TEMPLATES, analyseCopy, auditCardSvg, enrichmentFromAudit,
  fuzzyDedupe, googleSheetCsvUrl, headerSignature, listHealth, loomScript, parseHelpMarkdown,
  presetMapping, searchHelp } from "./wave7-pure.ts";

import { safeFetchHttps } from "./safe-fetch.ts";
export const isDemo = () => config.sendingMode === "demo";
export async function stateGet(key: string): Promise<Record<string, any>> {
  const [r] = await db.select().from(operatorState).where(eq(operatorState.key, key));
  return (r?.data as any) ?? {};
}
export async function stateSet(key: string, data: Record<string, any>) {
  await db.insert(operatorState).values({ key, data, updatedAt: new Date() })
    .onConflictDoUpdate({ target: operatorState.key, set: { data, updatedAt: new Date() } });
  return data;
}
export async function mustRow(table: any, id: string, what: string) {
  const [r] = await db.select().from(table).where(eq(table.id, mustId(id, what)));
  if (!r) throw new PilotError(`${what[0].toUpperCase() + what.slice(1)} not found.`, 404, "NOT_FOUND");
  return r;
}

// ============================ 1. ONBOARDING + HELP ==========================
export const ONBOARDING_STEPS = [
  { id: "profile", label: "Your profile and signature", href: "/settings", skippable: false,
    why: "Every email and public page leads with MailNex Owner. A business address is required before real sending." },
  { id: "offer", label: "Confirm your offer and price", href: "/settings", skippable: true,
    why: "MailNex ships editable drafts and will not invent a price. Skip for now and proposals simply refuse to send." },
  { id: "mailbox", label: "Connect a sending mailbox", href: "/mailboxes", skippable: true,
    why: "A real mailbox on an outreach domain — never example.com. Demo Mailpit does not count." },
  { id: "dns", label: "SPF, DKIM, DMARC and MX green", href: "/deliverability", skippable: true,
    why: "The send gate refuses pilot/live mail until DNS passes. This is protection, not bureaucracy." },
  { id: "ai", label: "AI key (optional)", href: "/settings", skippable: true,
    why: "DeepSeek or compatible, budget hard-stop first. Mock/rules mode works without spending anything." },
  { id: "list", label: "Upload your first real list", href: "/upload", skippable: true,
    why: "Your own CSV/XLSX/Sheet, dry-run first, list health before commit, verification before enrolment." },
  { id: "pilot", label: "Run one small reviewed pilot", href: "/pilot", skippable: true,
    why: "40-ish prospects, every draft read by you. Software is done; proof is this step." },
] as const;

export async function onboardingState() {
  const saved = await stateGet("onboarding");
  const [[p], offerRows, boxes, doms, lists, camps, keys] = await Promise.all([
    db.select().from(ownerProfile), db.select().from(offers), db.select().from(mailboxes),
    db.select().from(domains), db.select().from(leadLists), db.select().from(campaigns), aiKeyStatus()]);
  const realBoxes = boxes.filter((b) => !/\.test$|local-mailpit/.test(`${b.email} ${b.provider}`));
  const evidence: Record<string, { done: boolean; detail: string }> = {
    profile: { done: !!(p?.name && p?.signature && p?.businessAddress),
      detail: p?.businessAddress ? "Name, signature and business address set." : "Business address still missing — required before pilot/live sending." },
    offer: { done: offerRows.some((o) => o.editableDraft === false && o.price && !/TBC|draft/i.test(o.price)),
      detail: offerRows.length ? `${offerRows.length} offer(s), still editable drafts until you confirm price and terms.` : "No offer yet." },
    mailbox: { done: realBoxes.length > 0, detail: realBoxes.length ? `${realBoxes.length} real mailbox(es).` : "Only demo Mailpit mailboxes so far." },
    dns: { done: doms.some((d) => !d.domain.endsWith(".test") && d.spfOk && d.dkimOk && d.dmarcOk && d.mxOk),
      detail: "A non-demo domain with SPF+DKIM+DMARC+MX all observed." },
    ai: { done: Object.values(keys).some((k: any) => k.status === "set"), detail: "Optional. Mock/rules until a key is saved on your machine." },
    list: { done: lists.some((l) => !/smoke|demo|wave/i.test(l.name)), detail: `${lists.length} import(s) recorded; demo/smoke lists do not count.` },
    pilot: { done: camps.some((c) => c.launchedAt && config.sendingMode !== "demo"),
      detail: config.sendingMode === "demo" ? "Demo mode: a launched demo campaign is plumbing, not a pilot." : "A launched pilot/live campaign." },
  };
  const steps = ONBOARDING_STEPS.map((s) => { const manual = saved.steps?.[s.id];
    const status = evidence[s.id].done ? "done" : manual?.status === "skipped" ? "skipped"
      : manual?.status === "done" ? "marked_done" : "todo";
    return { ...s, status, evidence: evidence[s.id].detail, evidenceDone: evidence[s.id].done,
      note: manual?.note ?? null, at: manual?.at ?? null }; });
  const done = steps.filter((s) => s.status === "done" || s.status === "marked_done").length;
  return { steps, done, total: steps.length, skipped: steps.filter((s) => s.status === "skipped").length,
    percent: Math.round((done / steps.length) * 100), dismissed: !!saved.dismissed,
    dismissedAt: saved.dismissedAt ?? null,
    next: steps.find((s) => s.status === "todo") ?? null, demo: isDemo(),
    note: "Evidence beats checkboxes: a step reads done when the database proves it. \"Marked done\" is your word, labelled as such. Skipping the offer is fine — MailNex just keeps refusing to invent a price." };
}
export async function updateOnboardingStep(stepId: string, input: { status?: string; note?: string }, actor = "owner") {
  const step = ONBOARDING_STEPS.find((s) => s.id === stepId);
  if (!step) throw new PilotError("No such onboarding step.", 404, "NOT_FOUND");
  const status = String(input.status ?? "done");
  if (!["done", "skipped", "todo"].includes(status)) throw new PilotError("Status is done, skipped or todo.");
  if (status === "skipped" && !step.skippable)
    throw new PilotError("Profile cannot be skipped — real sending needs your name, signature and business address.", 422, "NOT_SKIPPABLE");
  const saved = await stateGet("onboarding");
  saved.steps = { ...(saved.steps ?? {}), [stepId]: { status, note: input.note?.slice(0, 400) ?? null, at: new Date().toISOString() } };
  await stateSet("onboarding", saved);
  await logAction("onboarding.step", { step: stepId, status }, actor);
  return onboardingState();
}
export async function dismissOnboarding(dismissed = true, actor = "owner") {
  const saved = await stateGet("onboarding");
  await stateSet("onboarding", { ...saved, dismissed, dismissedAt: dismissed ? new Date().toISOString() : null });
  await logAction(dismissed ? "onboarding.dismissed" : "onboarding.reopened", {}, actor);
  return onboardingState();
}

/** Help lives as markdown in docs/help/*.md (frontmatter title/slug/category/
 *  summary/summary_bn/order) so content can be edited without a migration.
 *  Absent directory = graceful empty state, never a crash. */
export function helpDir() {
  return process.env.MAILNEX_HELP_DIR || path.join(process.cwd(), "docs/help");
}
export function loadHelp(dir = helpDir()) {
  if (!existsSync(dir)) return { articles: [] as any[], available: false,
    note: "No docs/help directory yet. Articles are markdown files there; the API picks them up with no restart." };
  const articles = readdirSync(dir).filter((f) => f.endsWith(".md") && !/^readme/i.test(f))
    .map((f) => { try { return { ...parseHelpMarkdown(readFileSync(path.join(dir, f), "utf8"), f), file: f }; }
      catch { return null; } }).filter(Boolean)
    .sort((a: any, b: any) => a.category.localeCompare(b.category) || a.order - b.order || a.title.localeCompare(b.title));
  return { articles, available: articles.length > 0,
    note: articles.length ? "Served from docs/help/*.md at request time." : "docs/help exists but has no articles yet." };
}
export async function helpList(opts: { q?: string; category?: string } = {}) {
  const { articles, available, note } = loadHelp();
  let rows = opts.category ? articles.filter((a) => a.category === opts.category) : articles;
  if (opts.q) rows = searchHelp(rows, opts.q);
  const tips = await stateGet("tips");
  return { available, note, categories: [...new Set(articles.map((a) => a.category))],
    articles: rows.map(({ body, frontmatter, ...a }: any) => a),
    total: rows.length, dismissedTips: tips.dismissed ?? [] };
}
export function helpArticle(slug: string) {
  const { articles, note } = loadHelp();
  const a = articles.find((x) => x.slug === String(slug).toLowerCase());
  if (!a) throw new PilotError(`No help article "${slug}". ${note}`, 404, "NOT_FOUND");
  return { article: a };
}
export async function dismissTip(tipId: string, dismissed = true) {
  const id = String(tipId ?? "").slice(0, 120);
  if (!id) throw new PilotError("Which tip?");
  const tips = await stateGet("tips"); const set = new Set<string>(tips.dismissed ?? []);
  dismissed ? set.add(id) : set.delete(id);
  await stateSet("tips", { dismissed: [...set] });
  return { dismissedTips: [...set] };
}

// ============================ 2. LIST SUPERPOWERS ===========================
export async function rememberedMapping(headers: string[]) {
  const [r] = await db.select().from(importMappings).where(eq(importMappings.signature, headerSignature(headers)));
  return r ?? null;
}
export async function rememberMapping(input: { headers: string[]; mapping: Record<string, string>;
  preset?: string; sourceLabel?: string }, actor = "owner") {
  const signature = headerSignature(input.headers);
  const existing = await rememberedMapping(input.headers);
  const values = { signature, headers: input.headers, mapping: input.mapping,
    preset: input.preset ?? null, sourceLabel: input.sourceLabel?.slice(0, 160) ?? null,
    timesUsed: (existing?.timesUsed ?? 0) + 1, updatedAt: new Date() };
  const [r] = await db.insert(importMappings).values(values)
    .onConflictDoUpdate({ target: importMappings.signature, set: values }).returning();
  await logAction("import.mapping_remembered", { signature, preset: input.preset ?? null }, actor);
  return { mapping: r, note: "Same header shape next time = this mapping applied automatically, still shown for confirmation." };
}
/** One preview door for CSV/XLSX/Sheet text: preset + memory + dry-run +
 *  list health. Writes nothing unless `remember` is set. */
export async function importPreview(body: any = {}) {
  const format = String(body.format ?? (body.base64 ? "xlsx" : "csv")).toLowerCase();
  const table = format === "xlsx" ? await parseXlsx(Buffer.from(String(body.base64 ?? ""), "base64"), body.sheet)
    : parseCsvText(String(body.csv ?? ""));
  if (!table.headers.length) throw new PilotError("That file has no header row MailNex can read.");
  const remembered = await rememberedMapping(table.headers);
  const p = presetMapping(table.headers, { presetId: body.preset,
    remembered: (remembered?.mapping as any) ?? null, explicit: body.mapping });
  const [sup, existing] = await Promise.all([suppressionSets(), db.select({ email: leads.email }).from(leads)]);
  const a = analyzeImport(table, { mapping: p.mapping, suppressedEmails: sup.emails,
    suppressedDomains: sup.domains, existingEmails: existing.map((e) => e.email) });
  const health = listHealth({ total: a.total, counts: a.counts, emails: a.valid.map((l) => l.email),
    withName: a.valid.filter((l) => l.firstName).length,
    withCompany: a.valid.filter((l) => l.company).length,
    withWebsite: a.valid.filter((l) => l.website).length });
  if (body.remember && a.mapping.email)
    await rememberMapping({ headers: table.headers, mapping: a.mapping as any, preset: p.preset.id, sourceLabel: body.sourceLabel });
  return { format, headers: table.headers, preset: p.preset, detected: p.detected,
    rememberedApplied: p.rememberedApplied, signature: p.signature, mapping: a.mapping,
    unmappedColumns: a.unmappedColumns, total: a.total, counts: a.counts,
    problems: a.problems.slice(0, 50), sample: a.valid.slice(0, 10), health, note: a.note,
    presets: IMPORT_PRESETS.map(({ id, label, note }) => ({ id, label, note })),
    boundary: "File upload only. Presets recognise export header shapes; MailNex never logs into Apollo/Hunter/Clay/Instantly or buys/scrapes data." };
}
/** Google Sheets public/link-shared CSV. Demo refuses the network call
 *  plainly (fixture path for tests); live code is allowlist + caps. */
export async function importGoogleSheet(body: any = {}, deps: { fetchFn?: typeof fetch } = {}) {
  let target; try { target = googleSheetCsvUrl(String(body.url ?? "")); }
  catch (e: any) { throw new PilotError(e.message, 422, "SHEET_URL_REFUSED"); }
  if (body.fixtureCsv) return { source: "fixture", spreadsheetId: target.spreadsheetId, gid: target.gid,
    untestedLive: true, ...(await importPreview({ ...body, csv: body.fixtureCsv, format: "csv" })),
    note: "Fixture CSV through the real preview pipeline. The live Google fetch is code-complete and untested live." };
  if (isDemo() && !deps.fetchFn)
    throw new PilotError("Demo mode does not fetch Google Sheets. The importer is ready (docs.google.com allowlist, CSV export, size cap) and untested live — download the CSV, or run this in pilot mode on your machine.", 422, "DEMO_NO_EXTERNAL_FETCH");
  // Stage 4: safeFetchHttps validates+ pins every redirect hop before the
  // request (old code followed first, checked after, and read the whole
  // body into memory before slicing). Final host still allowlisted.
  let status: number, finalUrl: string, csv: string;
  if (deps.fetchFn) {
    const res = await deps.fetchFn(target.url, { redirect: "follow", signal: AbortSignal.timeout(15_000),
      headers: { "user-agent": "MailNex/1.0 (owner list import; example.com)", accept: "text/csv" } });
    status = res.status; finalUrl = res.url || target.url;
    csv = (await res.text()).slice(0, 10_000_000);
    if (!(res as any).ok) throw new PilotError(`Google answered ${status}. Is the sheet shared as "anyone with the link can view"? Private sheets need OAuth, which MailNex does not pretend to have.`, 422, "SHEET_UNREADABLE");
  } else {
    const r = await safeFetchHttps(target.url, { maxBytes: 10_000_000, timeoutMs: 15_000,
      headers: { "user-agent": "MailNex/1.0 (owner list import; example.com)", accept: "text/csv" } });
    status = r.status; finalUrl = r.url; csv = r.text;
    if (!r.ok) throw new PilotError(`Google answered ${status}. Is the sheet shared as "anyone with the link can view"? Private sheets need OAuth, which MailNex does not pretend to have.`, 422, "SHEET_UNREADABLE");
  }
  const final = new URL(finalUrl);
  if (!["docs.google.com", "doc-0s-0s-sheets.googleusercontent.com"].includes(final.hostname)
    && !final.hostname.endsWith(".googleusercontent.com"))
    throw new PilotError("Google redirected somewhere unexpected — import refused.", 422, "SHEET_REDIRECT_REFUSED");
  if (/^\s*<!doctype html/i.test(csv)) throw new PilotError("Google returned a sign-in page, not CSV. Share the sheet by link or download the CSV.", 422, "SHEET_PRIVATE");
  return { source: "google_sheets_csv", spreadsheetId: target.spreadsheetId, gid: target.gid,
    untestedLive: !deps.fetchFn ? false : true, ...(await importPreview({ ...body, csv, format: "csv" })),
    csvForCommit: body.includeCsv ? csv : undefined,
    note: "Preview only. Commit through the normal import commit so suppression is re-checked at write time." };
}

export async function scanDedupe(opts: { minScore?: number } = {}, actor = "owner") {
  const rows = await db.select({ lead: leads, company: companies }).from(leads)
    .leftJoin(companies, eq(leads.companyId, companies.id)).limit(5000);
  const found = fuzzyDedupe(rows.map(({ lead, company }) => ({ id: lead.id, email: lead.email,
    firstName: lead.firstName, lastName: lead.lastName, company: company?.name, domain: company?.domain,
    status: lead.status, score: lead.icpScore, createdAt: lead.createdAt })), opts);
  let created = 0;
  for (const f of found) {
    const r = await db.insert(dedupeSuggestions).values({ keepLeadId: f.keepLeadId, dropLeadId: f.dropLeadId,
      kind: f.kind, score: f.score, reasons: f.reasons }).onConflictDoNothing().returning();
    if (r.length) created++;
  }
  await logAction("dedupe.scanned", { prospects: rows.length, found: found.length, created }, actor);
  return { scanned: rows.length, found: found.length, created, suggestions: await listDedupe(),
    note: "Suggestions only. Nothing merges until the owner confirms a pair — two founders at one store are not a duplicate." };
}
export async function listDedupe(status = "pending") {
  const rows = await db.select().from(dedupeSuggestions)
    .where(status === "all" ? undefined as any : eq(dedupeSuggestions.status, status))
    .orderBy(desc(dedupeSuggestions.score)).limit(200);
  const ids = [...new Set(rows.flatMap((r) => [r.keepLeadId, r.dropLeadId]))];
  const people = ids.length ? await db.select().from(leads).where(inArray(leads.id, ids)) : [];
  const byId = new Map(people.map((p) => [p.id, { id: p.id, email: p.email, firstName: p.firstName,
    lastName: p.lastName, status: p.status, score: p.icpScore, listTag: p.listTag }]));
  return rows.map((r) => ({ ...r, keep: byId.get(r.keepLeadId) ?? null, drop: byId.get(r.dropLeadId) ?? null }));
}
/** Confirm = move history onto the keeper, then delete the duplicate lead.
 *  Suppression is never weakened: if either address was suppressed, BOTH
 *  stay suppressed and the keeper is marked suppressed. */
export async function decideDedupe(id: string, decision: "confirm" | "reject",
  input: { keepLeadId?: string } = {}, actor = "owner") {
  const s = await mustRow(dedupeSuggestions, id, "dedupe suggestion");
  if (s.status !== "pending") throw new PilotError(`Already ${s.status}.`, 422, "ALREADY_DECIDED");
  if (decision === "reject") {
    const [r] = await db.update(dedupeSuggestions).set({ status: "rejected", decidedAt: new Date() })
      .where(eq(dedupeSuggestions.id, s.id)).returning();
    await logAction("dedupe.rejected", { id: s.id }, actor); return { suggestion: r, merged: false };
  }
  let keepId = s.keepLeadId, dropId = s.dropLeadId;
  if (input.keepLeadId && [s.keepLeadId, s.dropLeadId].includes(input.keepLeadId)) {
    keepId = input.keepLeadId; dropId = keepId === s.keepLeadId ? s.dropLeadId : s.keepLeadId; }
  const keep = await mustRow(leads, keepId, "prospect"), drop = await mustRow(leads, dropId, "prospect");
  const [supKeep, supDrop] = await Promise.all([suppressionCheck(keep.email), suppressionCheck(drop.email)]);
  const suppressed = supKeep.suppressed || supDrop.suppressed;
  // History moves; unique enrolments that would collide are dropped, counted.
  const keepEnr = new Set((await db.select().from(enrollments).where(eq(enrollments.leadId, keepId))).map((e) => e.campaignId));
  let enrolmentsMoved = 0, enrolmentsDropped = 0;
  for (const e of await db.select().from(enrollments).where(eq(enrollments.leadId, dropId))) {
    if (keepEnr.has(e.campaignId)) { await db.delete(enrollments).where(eq(enrollments.id, e.id)); enrolmentsDropped++; }
    else { await db.update(enrollments).set({ leadId: keepId }).where(eq(enrollments.id, e.id)); enrolmentsMoved++; }
  }
  for (const t of [drafts, threads, messages, bookings, deals, tasks, manualTouches, trackingEvents] as any[])
    await db.update(t).set({ leadId: keepId }).where(eq(t.leadId, dropId)).catch(() => {});
  await db.update(leads).set({
    firstName: keep.firstName ?? drop.firstName, lastName: keep.lastName ?? drop.lastName,
    title: keep.title ?? drop.title, country: keep.country ?? drop.country,
    companyId: keep.companyId ?? drop.companyId, timezone: keep.timezone ?? drop.timezone,
    tags: [...new Set([...(keep.tags as string[] ?? []), ...(drop.tags as string[] ?? [])])],
    customFields: { ...(drop.customFields as any ?? {}), ...(keep.customFields as any ?? {}),
      mergedFrom: drop.email, mergedAt: new Date().toISOString() },
    ...(suppressed ? { status: "suppressed" as const } : {}),
  }).where(eq(leads.id, keepId));
  if (suppressed) // the dropped address keeps its own suppression row forever
    await db.insert(suppressions).values({ email: drop.email, reason: "manual",
      note: "Merged duplicate of a suppressed prospect — suppression preserved." }).onConflictDoNothing();
  await db.delete(dedupeSuggestions).where(eq(dedupeSuggestions.id, s.id));
  await db.delete(leads).where(eq(leads.id, dropId));
  await logAction("dedupe.merged", { keep: keep.email, dropped: drop.email, suppressed, enrolmentsMoved, enrolmentsDropped }, actor);
  return { merged: true, keep: { id: keepId, email: keep.email }, droppedEmail: drop.email,
    suppressed, enrolmentsMoved, enrolmentsDropped,
    note: suppressed ? "One side was suppressed, so the keeper is suppressed too. A merge can never resurrect a no."
      : "History moved onto the keeper; the duplicate prospect row is gone and the merge is in the audit log." };
}

export async function suppressionCsv() {
  const rows = await db.select().from(suppressions).orderBy(asc(suppressions.createdAt));
  const esc = (v: any) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  return { filename: "mailnex-suppressions.csv", count: rows.length,
    csv: ["email,domain,reason,note,created_at",
      ...rows.map((r) => [r.email, r.domain, r.reason, r.note, r.createdAt?.toISOString()].map(esc).join(","))].join("\n") + "\n",
    note: "Take this with you if you ever leave MailNex. A do-not-email list belongs to the people on it, not the tool." };
}
const SUP_REASONS = ["unsubscribed", "hard_bounce", "complaint", "manual", "client", "competitor", "do_not_contact"];
/** Normalise a suppression domain, or null if it could never match a real
 *  sender domain. A garbage domain row suppresses nobody while looking like
 *  protection, so format is validated, not just lowercased. Mirrors the
 *  single-add route (index.ts): scheme/www/path stripped, dot + TLD required. */
export function cleanSuppressionDomain(raw: any): string | null {
  if (typeof raw !== "string") return null;
  const d = raw.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[/?#].*$/, "")
    .replace(/:\d+$/, "").replace(/\.$/, "").replace(/^www\./, "");
  if (!d || d.length > 253 || d.includes("@") || d.includes("..")) return null;
  const labels = d.split(".");
  if (labels.length < 2 || labels.some((l) => !l || l.length > 63
    || !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(l))) return null;
  if (!/^([a-z]{2,}|xn--[a-z0-9-]+)$/.test(labels.at(-1)!)) return null;
  return d;
}
/** One import row, decided purely. An email row never also suppresses its
 *  domain column (exports often carry both; whole-domain suppression must be
 *  its own deliberate row) — but that is now reported, never silent. */
export function planSuppressionRow(email: string, rawDomain: string): {
  action: "email" | "domain" | "skip"; domain: string | null;
  invalidRow: boolean; invalidDomain: boolean; domainNotImported: boolean;
  problems: { email?: string; domain?: string; reason: string }[];
} {
  const hasDomain = !!rawDomain?.trim();
  const domain = hasDomain ? cleanSuppressionDomain(rawDomain) : null;
  const base = { domain: null as string | null, invalidRow: false, invalidDomain: false,
    domainNotImported: false, problems: [] as { email?: string; domain?: string; reason: string }[] };
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
    return { ...base, action: "skip", invalidRow: true,
      problems: [{ email, ...(hasDomain ? { domain: rawDomain.trim() } : {}), reason: "invalid email" }] };
  if (email) {
    if (!hasDomain) return { ...base, action: "email" };
    if (!domain) return { ...base, action: "email", invalidDomain: true,
      problems: [{ email, domain: rawDomain.trim(), reason: "invalid domain (email suppression kept)" }] };
    return { ...base, action: "email", domainNotImported: true,
      problems: [{ email, domain, reason: "domain not imported: row kept as email suppression only — import the domain on its own row to suppress the whole domain" }] };
  }
  if (!hasDomain) return { ...base, action: "skip", invalidRow: true,
    problems: [{ reason: "no email or domain" }] };
  if (!domain) return { ...base, action: "skip", invalidRow: true, invalidDomain: true,
    problems: [{ domain: rawDomain.trim(), reason: "invalid domain" }] };
  return { ...base, action: "domain", domain };
}
export async function importSuppressions(body: any = {}, actor = "owner") {
  const { rows } = parseCsvText(String(body.csv ?? ""));
  if (!rows.length) throw new PilotError("No rows found. Expected a CSV with email and/or domain columns.");
  let added = 0, already = 0, invalid = 0, invalidDomains = 0, domainsNotImported = 0;
  const problems: any[] = [];
  for (const [i, r] of rows.entries()) {
    const get = (...ks: string[]) => { const k = Object.keys(r).find((x) => ks.includes(x.toLowerCase().trim())); return k ? r[k]?.trim() : ""; };
    const email = get("email", "email address", "e-mail")?.toLowerCase();
    const plan = planSuppressionRow(email, get("domain") ?? "");
    if (plan.invalidRow) invalid++;
    if (plan.invalidDomain) invalidDomains++;
    if (plan.domainNotImported) domainsNotImported++;
    for (const p of plan.problems) problems.push({ row: i + 2, ...p });
    if (plan.action === "skip") continue;
    const rawReason = get("reason", "status", "type")?.toLowerCase().replace(/[\s-]/g, "_");
    const reason = (SUP_REASONS.includes(rawReason) ? rawReason
      : /unsub|opt.?out/.test(rawReason) ? "unsubscribed" : /bounce|invalid/.test(rawReason) ? "hard_bounce"
      : /spam|complaint/.test(rawReason) ? "complaint" : "manual") as any;
    const inserted = await db.insert(suppressions).values({
      email: plan.action === "email" ? email : null,
      domain: plan.action === "domain" ? plan.domain : null,
      reason, note: (get("note", "notes") || "Imported suppression list").slice(0, 400) })
      .onConflictDoNothing().returning();
    inserted.length ? added++ : already++;
    if (plan.action === "email") await db.update(leads).set({ status: "suppressed" }).where(eq(leads.email, email));
  }
  await logAction("suppressions.imported", { added, already, invalid, invalidDomains, domainsNotImported }, actor);
  return { added, already, invalid, invalidDomains, domainsNotImported, problems: problems.slice(0, 30),
    note: "Imported suppressions bind immediately: enrolment, scheduler and the final send check all read this table. Unsubscribe/complaint/hard-bounce rows stay immutable." };
}

export async function listSegments() {
  const rows = await db.select().from(savedSegments).orderBy(asc(savedSegments.name));
  const out = [];
  for (const r of rows) { const e = await eligibleProspects(r.criteria);
    out.push({ ...r, matched: e.matched, eligibleCount: e.eligibleCount, slowLane: e.slowLane, excluded: e.excluded }); }
  return { segments: out, note: "Counts are live and use the same canEnroll() as enrolment — suppressed/invalid never inflate a segment." };
}
export async function saveSegment(input: any, id?: string, actor = "owner") {
  const name = String(input.name ?? "").trim().slice(0, 160);
  if (!name && !id) throw new PilotError("Name the segment something future-you will recognise.");
  const criteria = cleanSegment(input.criteria ?? input.segment ?? {});
  let row;
  if (id) { const old = await mustRow(savedSegments, id, "segment");
    [row] = await db.update(savedSegments).set({ name: name || old.name,
      description: input.description ?? old.description,
      criteria: Object.keys(criteria).length ? criteria : old.criteria, updatedAt: new Date() })
      .where(eq(savedSegments.id, old.id)).returning(); }
  else { try { [row] = await db.insert(savedSegments).values({ name, description: input.description?.slice(0, 500), criteria }).returning(); }
    catch { throw new PilotError(`A segment called "${name}" already exists. Edit it instead.`, 422, "SEGMENT_EXISTS"); } }
  await logAction("segment.saved", { name: row.name }, actor);
  const e = await eligibleProspects(row.criteria);
  return { segment: { ...row, matched: e.matched, eligibleCount: e.eligibleCount, slowLane: e.slowLane, excluded: e.excluded, sample: e.sample } };
}
export async function deleteSegment(id: string, actor = "owner") {
  const r = await mustRow(savedSegments, id, "segment");
  await db.delete(savedSegments).where(eq(savedSegments.id, r.id));
  await logAction("segment.deleted", { name: r.name }, actor);
  return { deleted: true, name: r.name, note: "Only the saved filter is gone. Prospects and campaigns are untouched." };
}

export async function enrichLead(leadId: string, actor = "owner") {
  const lead = await mustRow(leads, leadId, "prospect");
  const audit = await latestAuditForLead(lead);
  if (!audit) throw new PilotError("No audit for this store yet. Enrichment comes from the owner's own audit — MailNex does not buy or scrape third-party data.", 422, "NO_AUDIT");
  const enrichment = { ...enrichmentFromAudit(audit.findings), auditId: audit.id,
    auditAt: audit.createdAt, demo: !!(audit.findings as any)?.demoFixture || /demo/.test(audit.status) };
  const [company] = lead.companyId ? await db.select().from(companies).where(eq(companies.id, lead.companyId)) : [null];
  if (company) await db.update(companies).set({
    platform: company.platform ?? enrichment.platform,
    signals: { ...(company.signals as any ?? {}), enrichment } }).where(eq(companies.id, company.id));
  await logAction("lead.enriched_own_audit", { lead: lead.email, auditId: audit.id }, actor);
  return { leadId: lead.id, email: lead.email, company: company?.name ?? null, enrichment };
}
export async function dataQuality() {
  const [rows, vers, sup, auditRows, pending] = await Promise.all([
    db.select({ lead: leads, company: companies }).from(leads).leftJoin(companies, eq(leads.companyId, companies.id)),
    latestVerifications(), db.select().from(suppressions), db.select().from(audits),
    db.select().from(dedupeSuggestions).where(eq(dedupeSuggestions.status, "pending"))]);
  const audited = new Set(auditRows.map((a) => a.companyId));
  const n = rows.length; const count = (f: (r: any) => boolean) => rows.filter(f).length;
  const byVerification: Record<string, number> = {};
  for (const { lead } of rows) { const s = vers.get(lead.id)?.status ?? "unchecked"; byVerification[s] = (byVerification[s] ?? 0) + 1; }
  const health = listHealth({ total: n, emails: rows.map((r) => r.lead.email),
    counts: { valid: n, invalid: count((r) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r.lead.email)),
      duplicateInFile: 0, alreadyKnown: 0, suppressed: count((r) => r.lead.status === "suppressed") },
    withName: count((r) => !!r.lead.firstName), withCompany: count((r) => !!r.company),
    withWebsite: count((r) => !!r.company?.domain),
    verified: Object.keys(byVerification).some((k) => k !== "unchecked") ? byVerification : null });
  return { prospects: n, companies: new Set(rows.map((r) => r.company?.id).filter(Boolean)).size,
    missing: { firstName: count((r) => !r.lead.firstName), company: count((r) => !r.company),
      website: count((r) => !r.company?.domain), country: count((r) => !r.lead.country),
      title: count((r) => !r.lead.title), audit: count((r) => !r.company || !audited.has(r.company.id)),
      verification: byVerification.unchecked ?? 0 },
    byVerification, byStatus: Object.fromEntries([...new Set(rows.map((r) => r.lead.status))]
      .map((s) => [s, count((r) => r.lead.status === s)])),
    suppressions: sup.length, dedupePending: pending.length, health, demo: isDemo(),
    lists: await db.select().from(leadLists).orderBy(desc(leadLists.createdAt)).limit(20),
    note: "Real rows, demo/smoke included and labelled by mode. Verification \"unchecked\" is a fact, not a zero." };
}

// ============================ 3. MANUAL TOUCHES =============================
/** Profile links are rendered as hrefs — https only, never javascript:/data:. */
export function cleanProfileUrl(v: any): string | null {
  if (v == null || v === "") return null;
  const u = String(v).slice(0, 500);
  if (!/^https:\/\/[^\s]+$/i.test(u)) throw new PilotError("Profile URL must be a full https:// link.", 422, "BAD_PROFILE_URL");
  return u;
}
export async function createTouch(input: any, actor = "owner") {
  const lead = await mustRow(leads, input.leadId, "prospect");
  const channel = String(input.channel ?? "linkedin");
  if (!TOUCH_TEMPLATES[channel]) throw new PilotError(`Channel must be one of: ${Object.keys(TOUCH_TEMPLATES).join(", ")}.`);
  const [company] = lead.companyId ? await db.select().from(companies).where(eq(companies.id, lead.companyId)) : [null];
  const sup = await suppressionCheck(lead.email);
  if (sup.suppressed && !input.allowSuppressed)
    throw new PilotError(`${lead.email} is suppressed (${(sup as any).reason}). A manual touch is not a loophole around a no.`, 422, "SUPPRESSED");
  const template = renderTemplate(String(input.template ?? TOUCH_TEMPLATES[channel].template),
    { firstName: lead.firstName ?? undefined, company: company?.name ?? undefined });
  const [r] = await db.insert(manualTouches).values({ leadId: lead.id,
    campaignId: input.campaignId ? mustId(input.campaignId, "campaign") : null, channel,
    title: String(input.title ?? `${TOUCH_TEMPLATES[channel].label}: ${company?.name ?? lead.email}`).slice(0, 240),
    template, profileUrl: cleanProfileUrl(input.profileUrl),
    dueAt: input.dueAt ? new Date(input.dueAt) : new Date(Date.now() + 86400e3),
    remindAt: input.remindAt ? new Date(input.remindAt) : input.dueAt ? new Date(input.dueAt) : new Date(Date.now() + 86400e3),
    notes: input.notes?.slice(0, 1000) ?? null }).returning();
  await logAction("touch.created", { channel, lead: lead.email }, actor);
  return { touch: r, rule: TOUCH_TEMPLATES[channel].rule,
    note: "A task for the owner's own hands. MailNex has no LinkedIn/Instagram bot, no auto-DM, no scraping — on purpose." };
}
export async function listTouches(opts: { status?: string; leadId?: string; due?: boolean } = {}) {
  let rows = await db.select({ touch: manualTouches, lead: leads, company: companies }).from(manualTouches)
    .leftJoin(leads, eq(manualTouches.leadId, leads.id))
    .leftJoin(companies, eq(leads.companyId, companies.id))
    .orderBy(asc(manualTouches.dueAt)).limit(300);
  if (opts.status) rows = rows.filter((r) => r.touch.status === opts.status);
  if (opts.leadId) rows = rows.filter((r) => r.touch.leadId === opts.leadId);
  if (opts.due) rows = rows.filter((r) => r.touch.status === "open" && r.touch.dueAt && +r.touch.dueAt <= Date.now());
  return { touches: rows.map(({ touch, lead, company }) => ({ ...touch,
      lead: lead ? { id: lead.id, email: lead.email, firstName: lead.firstName } : null,
      company: company?.name ?? null, rule: TOUCH_TEMPLATES[touch.channel]?.rule })),
    templates: TOUCH_TEMPLATES,
    counts: { open: rows.filter((r) => r.touch.status === "open").length,
      done: rows.filter((r) => r.touch.status === "done").length,
      skipped: rows.filter((r) => r.touch.status === "skipped").length } };
}
export async function updateTouch(id: string, input: any, actor = "owner") {
  const t = await mustRow(manualTouches, id, "manual touch");
  const status = input.status ? String(input.status) : t.status;
  if (!["open", "done", "skipped"].includes(status)) throw new PilotError("Status is open, done or skipped.");
  const [r] = await db.update(manualTouches).set({ status,
    doneAt: status === "done" ? new Date() : status === "open" ? null : t.doneAt,
    notes: input.notes?.slice(0, 1000) ?? t.notes, template: input.template ?? t.template,
    profileUrl: input.profileUrl !== undefined ? cleanProfileUrl(input.profileUrl) : t.profileUrl,
    dueAt: input.dueAt ? new Date(input.dueAt) : t.dueAt,
    remindAt: input.remindAt ? new Date(input.remindAt) : t.remindAt })
    .where(eq(manualTouches.id, t.id)).returning();
  await logAction(`touch.${status}`, { touchId: t.id, channel: t.channel }, actor);
  await logEvent(`touch.${status}`, { channel: t.channel, title: t.title }, "lead", t.leadId);
  return { touch: r, timeline: "Recorded on the prospect timeline as an event." };
}
/** Worker tick: due manual touches become one in-app notification each. */
export async function touchReminders(now = new Date()) {
  const due = (await db.select().from(manualTouches).where(eq(manualTouches.status, "open")))
    .filter((t) => t.remindAt && +t.remindAt <= +now && !t.remindedAt);
  for (const t of due) {
    await notify("manual_touch", `Manual touch due: ${t.title}`,
      `${TOUCH_TEMPLATES[t.channel]?.label ?? t.channel}. Your hands, your account — MailNex only reminds.`, "lead", t.leadId);
    await db.update(manualTouches).set({ remindedAt: now }).where(eq(manualTouches.id, t.id));
  }
  return { reminded: due.length };
}

export async function generateLoomScript(leadId: string, opts: { save?: boolean } = {}, deps: any = {}, actor = "owner") {
  const lead = await mustRow(leads, leadId, "prospect");
  const [company] = lead.companyId ? await db.select().from(companies).where(eq(companies.id, lead.companyId)) : [null];
  const audit = await latestAuditForLead(lead);
  if (!audit) throw new PilotError("No audit yet — a Loom script without observations would be theatre. Run the audit first.", 422, "NO_AUDIT");
  const f: any = audit.findings ?? {};
  const base = loomScript({ firstName: lead.firstName, company: company?.name ?? lead.email,
    domain: company?.domain, observations: f.observations ?? [],
    painPoints: (audit.painPoints as string[])?.length ? audit.painPoints as string[] : f.painPoints ?? [],
    painPointIds: f.painPointIds ?? [], demo: !!f.demoFixture || /demo/.test(audit.status) });
  // AI may smooth delivery wording only; facts/ids stay rules-owned and any
  // invented number discards the whole model version.
  const r = await routedJson("drafts",
    `Smooth this 60-90 second video script for spoken delivery. Return {"script":"...","opening":"..."}. Keep every factual claim exactly as given, add no number, client, result or price, keep "could not observe" honesty.`,
    { script: base.script, claimTrace: base.claimTrace }, deps);
  let ai: any = r.meta, script = base.script;
  if (r.ok) { const text = String(r.value?.script ?? "");
    const invented = inventedNumbers(text, [base.script]);
    if (text.length > 200 && !invented.length && !/\bguarantee|\$\d|%\s*(more|increase|lift)/i.test(text)) script = text;
    else ai = { ...r.meta, source: "fallback", code: "AI_OUTPUT_REJECTED",
      reason: `Model script invented numbers or promises (${invented.join(", ") || "shape"}). Rules script stands.` }; }
  let draft = null;
  if (opts.save !== false) {
    [draft] = await db.insert(drafts).values({ leadId: lead.id, kind: "loom_script",
      subject: base.title, body: script, status: "pending_approval", claimTrace: base.claimTrace,
      confidence: base.ready ? 85 : 30,
      reviewReason: base.ready ? "Loom script — the owner reads, edits, records it himself." : "No strong finding. Do not record this." }).returning();
    await db.update(audits).set({ videoScript: script }).where(eq(audits.id, audit.id));
  }
  await logAction("loom.script_generated", { lead: lead.email, ready: base.ready, seconds: base.estimatedSeconds }, actor);
  return { ...base, script, ai, draft, auditId: audit.id };
}
export async function auditCard(leadId: string) {
  const lead = await mustRow(leads, leadId, "prospect");
  const [company] = lead.companyId ? await db.select().from(companies).where(eq(companies.id, lead.companyId)) : [null];
  const audit = await latestAuditForLead(lead);
  const f: any = audit?.findings ?? {};
  const svg = auditCardSvg({ company: company?.name ?? lead.email, domain: company?.domain,
    platform: f.platform ?? company?.platform,
    findings: ((audit?.painPoints as string[])?.length ? audit!.painPoints as string[] : f.painPoints ?? []),
    confidence: f.confidence ?? null, demo: isDemo() || !!f.demoFixture,
    date: audit ? new Date(audit.createdAt).toISOString().slice(0, 10) : undefined });
  return { svg, hasAudit: !!audit, auditId: audit?.id ?? null,
    note: "Operator-side card from real audit rows. Demo is printed on the card. Sharing it is the owner's manual choice — no public token is minted here." };
}

// ============================ 4. COPY LAB ===================================
export async function ensureCopySeeds() {
  for (const s of COPY_SEEDS)
    await db.insert(copyTemplates).values(s as any).onConflictDoNothing();
  return db.select().from(copyTemplates).orderBy(asc(copyTemplates.kind), asc(copyTemplates.category), asc(copyTemplates.name));
}
export async function listCopy(opts: { kind?: string; category?: string } = {}) {
  let rows = await ensureCopySeeds();
  if (opts.kind) rows = rows.filter((r) => r.kind === opts.kind);
  if (opts.category) rows = rows.filter((r) => r.category === opts.category);
  return { items: rows.map((r) => ({ ...r,
      analysis: r.kind === "template" ? (() => { const a = analyseCopy({ subject: r.subject ?? "", body: r.body });
        return { words: a.metrics.words, personalisation: a.personalisation.score, subjectScore: a.subject.score,
          reading: a.reading.plain, suggestions: a.suggestions }; })() : null })),
    categories: [...new Set(rows.map((r) => r.category))],
    note: "Approved-offer templates (offer_sequence, confirmed) carry the 12 Dec 2026 angles with price held until reply/call. Older seeded drafts stay unconfirmed: brackets are the owner's to fill, lint blocks them, and no proof is invented anywhere." };
}
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "copy";
export async function saveCopy(input: any, id?: string, actor = "owner") {
  const kind = input.kind === "snippet" ? "snippet" : "template";
  const body = String(input.body ?? "").slice(0, 12000);
  if (!body.trim() && !id) throw new PilotError("The copy itself is empty.");
  const variables = [...new Set((`${input.subject ?? ""} ${body}`.match(/\{\{\s*([a-zA-Z]+)\s*\}\}/g) ?? [])
    .map((x: string) => x.replace(/[{}\s]/g, "")))];
  let row;
  if (id) { const old = await mustRow(copyTemplates, id, "copy item");
    [row] = await db.update(copyTemplates).set({
      name: input.name?.slice(0, 200) ?? old.name, category: input.category?.slice(0, 80) ?? old.category,
      subject: input.subject !== undefined ? input.subject : old.subject,
      body: body || old.body, notes: input.notes ?? old.notes,
      confirmed: typeof input.confirmed === "boolean" ? input.confirmed : old.confirmed,
      active: typeof input.active === "boolean" ? input.active : old.active,
      variables: body ? variables : old.variables, updatedAt: new Date() })
      .where(eq(copyTemplates.id, old.id)).returning(); }
  else { const name = String(input.name ?? "Untitled copy").slice(0, 200);
    let slug = slugify(input.slug ?? name);
    if ((await db.select().from(copyTemplates).where(eq(copyTemplates.slug, slug))).length)
      slug = `${slug}-${Date.now().toString(36)}`;
    [row] = await db.insert(copyTemplates).values({ slug, kind, name,
      category: String(input.category ?? "general").slice(0, 80), subject: input.subject ?? null,
      body, variables, notes: input.notes?.slice(0, 1000) ?? null,
      confirmed: input.confirmed === true }).returning(); }
  await logAction("copy.saved", { slug: row.slug, kind: row.kind, confirmed: row.confirmed }, actor);
  return { item: row, analysis: row.kind === "template" ? analyseCopy({ subject: row.subject ?? "", body: row.body }) : null };
}
export async function deleteCopy(id: string, actor = "owner") {
  const r = await mustRow(copyTemplates, id, "copy item");
  await db.delete(copyTemplates).where(eq(copyTemplates.id, r.id));
  await logAction("copy.deleted", { slug: r.slug }, actor);
  return { deleted: true, slug: r.slug };
}
export async function copyCoach(input: any, deps: any = {}) {
  const subject = String(input.subject ?? ""), body = String(input.body ?? "");
  if (!body.trim()) throw new PilotError("Give the coach a draft to read.");
  const analysis = analyseCopy({ subject, body, html: input.html, claimTrace: input.claimTrace ?? [] });
  const r = await routedJson("drafts",
    `Coach this cold email for the owner. Return {"verdict":"one sentence","fixes":["..."],"rewrite":"optional tighter version keeping every fact and merge tag, or empty"}. Add no fact, number, client, result or price. Keep brackets/merge tags.`,
    { subject, body, checks: { suggestions: analysis.suggestions, lint: analysis.lint.issues,
      spam: [...analysis.spam.blocks, ...analysis.spam.warnings], reading: analysis.reading,
      personalisation: analysis.personalisation } }, deps);
  let coach: any = { verdict: analysis.sendableShape
      ? "Clean shape. The question now is whether the observation behind it is strong enough."
      : "Not sendable yet — the deterministic checks below are the reasons, not taste.",
    fixes: [...analysis.lint.issues, ...analysis.spam.blocks, ...analysis.suggestions], rewrite: "" };
  let ai: any = r.meta;
  if (r.ok) { const v = r.value; const text = `${v?.verdict ?? ""} ${(v?.fixes ?? []).join(" ")} ${v?.rewrite ?? ""}`;
    const invented = inventedNumbers(String(v?.rewrite ?? ""), [subject, body]);
    if (typeof v?.verdict === "string" && Array.isArray(v.fixes) && !invented.length)
      coach = { verdict: v.verdict, fixes: v.fixes.map(String).slice(0, 10), rewrite: String(v.rewrite ?? "") };
    else ai = { ...r.meta, source: "fallback", code: "AI_OUTPUT_REJECTED",
      reason: "Model rewrite invented numbers or broke shape. Deterministic coach stands." }; }
  return { analysis, coach, ai,
    note: "Coach, not sender. A rewrite still goes through lint, claim trace and the owner's review before any gate sees it." };
}
export { sql };
