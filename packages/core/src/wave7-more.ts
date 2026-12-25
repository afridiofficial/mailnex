// Wave 7 services, part 2: clients + money lite, integrations, audit pro.
// Money: records the owner enters and marks paid by hand — NO payment
// processing, no card fields, no revenue that is not a paid invoice.
// Integrations: hashed keys, HMAC webhooks, write-only secrets, demo
// refuses external calls plainly. Google Calendar OAuth is code-complete
// and untested live (no client id exists yet, nothing is faked).
import crypto from "node:crypto";
import { and, asc, desc, eq, gte, inArray } from "drizzle-orm";
import { alertChannels, apiKeys, audits, bookings, carePlans, caseStudies, clients, companies,
  competitorComparisons, credentials, db, deals, events, invoices, leads, messages, ownerProfile,
  pagespeedRuns, projects, proofItems, suppressions, webhookDeliveries, webhooks } from "@ces/db";
import { config } from "@ces/shared";
import { logAction, logEvent } from "./index.ts";
import { auditRateLimit, cachedAudit, storeAuditCache } from "./audit-more.ts";
import { fetchAudit, isPrivateHost } from "./audit.ts";
import { safeFetchHttps } from "./safe-fetch.ts";
import { PilotError, notify } from "./campaigns.ts";
import { decryptValue, encryptValue, hasAppSecret } from "./secrets.ts";
import { mustId } from "./wave6-db.ts";
import { sha256 } from "./wave6-pure.ts";
import { isDemo, mustRow, stateGet, stateSet } from "./wave7-db.ts";
import { API_SCOPES, alertChannelEventsForPatch, WEBHOOK_EVENTS, auditDiff, hashApiKey, invoiceTotals, money, newApiKey,
  nextInvoiceNumber, outboundUrlVerdict, scopeAllows, webhookBackoffMs, webhookSignature } from "./wave7-pure.ts";

// ============================ 5. CLIENTS + MONEY LITE =======================
export async function listClients() {
  const [rows, proj, inv, plans, proof] = await Promise.all([
    db.select().from(clients).orderBy(desc(clients.createdAt)),
    db.select().from(projects), db.select().from(invoices), db.select().from(carePlans),
    db.select().from(proofItems)]);
  return { clients: rows.map((c) => ({ ...c,
      projects: proj.filter((p) => p.clientId === c.id),
      invoices: inv.filter((i) => i.clientId === c.id).map(operatorInvoice),
      carePlans: plans.filter((p) => p.clientId === c.id),
      proof: proof.filter((p) => p.clientId === c.id),
      paidCents: inv.filter((i) => i.clientId === c.id && i.status === "paid").reduce((s, i) => s + i.totalCents, 0) })),
    demo: isDemo(), note: "Clients the owner created (usually from a won deal). Demo rows, if any, are labelled by mode — never presented as real clients." };
}
export async function createClient(input: any, actor = "owner") {
  let lead: any = null, deal: any = null, company: any = null;
  if (input.dealId) { deal = await mustRow(deals, input.dealId, "deal");
    if (!["won", "won_pending_onboarding", "client"].includes(deal.stage) && !input.force)
      throw new PilotError(`That deal is "${deal.stage}", not won. Win it first, or create the client directly if the pipeline is behind reality.`, 422, "DEAL_NOT_WON");
    if (deal.leadId) [lead] = await db.select().from(leads).where(eq(leads.id, deal.leadId)); }
  if (input.leadId) lead = await mustRow(leads, input.leadId, "prospect");
  if (lead?.companyId) [company] = await db.select().from(companies).where(eq(companies.id, lead.companyId));
  if (lead) { const [existing] = await db.select().from(clients).where(eq(clients.leadId, lead.id));
    if (existing) return { client: existing, alreadyClient: true }; }
  const name = String(input.name ?? [lead?.firstName, lead?.lastName].filter(Boolean).join(" ") ?? "").trim();
  if (!name && !company) throw new PilotError("A client needs a name (or a won deal/prospect to take it from).");
  const [c] = await db.insert(clients).values({ leadId: lead?.id ?? null, companyId: company?.id ?? null,
    dealId: deal?.id ?? null, name: name || company.name, companyName: input.companyName ?? company?.name ?? null,
    email: input.email ?? lead?.email ?? null, status: "active", startedAt: new Date(),
    notes: input.notes?.slice(0, 2000) ?? null }).returning();
  if (lead) { // a client never receives cold mail again
    await db.update(leads).set({ status: "client" }).where(eq(leads.id, lead.id));
    await db.insert(suppressions).values({ email: lead.email, reason: "client", note: "Became a client." }).onConflictDoNothing();
    if (company?.domain) await db.insert(suppressions).values({ domain: company.domain, reason: "client", note: "Client domain." }).onConflictDoNothing().catch(() => {});
  }
  await logAction("client.created", { client: c.name, fromDeal: !!deal }, actor);
  await notify("client", `Client opened: ${c.companyName ?? c.name}`, "Cold sequences are suppressed for them. Next: project, deliverables, invoice when you agree it.", "client", c.id).catch(() => {});
  return { client: c, note: "Suppressed from cold outreach immediately (person + domain). No payment anything — invoicing is a record you control." };
}
export async function updateClient(id: string, input: any, actor = "owner") {
  const c = await mustRow(clients, id, "client");
  if (input.status && !["active", "paused", "finished"].includes(input.status)) throw new PilotError("Status is active, paused or finished.");
  const [r] = await db.update(clients).set({ name: input.name ?? c.name, companyName: input.companyName ?? c.companyName,
    email: input.email ?? c.email, status: input.status ?? c.status, notes: input.notes ?? c.notes })
    .where(eq(clients.id, c.id)).returning();
  await logAction("client.updated", { client: r.name, status: r.status }, actor);
  return { client: r };
}
const cleanDeliverables = (raw: any[]) => (Array.isArray(raw) ? raw : []).slice(0, 60).map((d, i) => ({
  id: String(d.id ?? `d${i + 1}`).slice(0, 60), label: String(d.label ?? "").slice(0, 300),
  done: d.done === true, dueAt: d.dueAt ?? null, note: d.note ? String(d.note).slice(0, 500) : null,
  doneAt: d.done ? (d.doneAt ?? new Date().toISOString()) : null })).filter((d) => d.label);
export const PROJECT_TEMPLATES: Record<string, string[]> = {
  tracking_fix: ["Access confirmed (store, GTM, GA4, Meta)", "Baseline: browser vs server events, real orders",
    "Server-side events + deduplication implemented", "Verified against real orders with the client",
    "Handover note: what changed, what to watch"],
  cro: ["Baseline metrics recorded before any change", "Hypotheses agreed in writing", "Changes implemented one at a time",
    "Measurement window agreed", "Results read honestly, including no-difference"],
  ai_agent: ["Catalogue/price list received", "Working demo on their products", "Human handoff rules agreed",
    "Installed + tested with real questions", "Handover and limits explained"],
};
export async function saveProject(input: any, id?: string, actor = "owner") {
  let row;
  if (id) { const old = await mustRow(projects, id, "project");
    if (input.status && !["active", "paused", "done", "cancelled"].includes(input.status)) throw new PilotError("Status is active, paused, done or cancelled.");
    [row] = await db.update(projects).set({ name: input.name ?? old.name, status: input.status ?? old.status,
      dueAt: input.dueAt ? new Date(input.dueAt) : old.dueAt, notes: input.notes ?? old.notes,
      deliverables: input.deliverables ? cleanDeliverables(input.deliverables) : old.deliverables,
      updatedAt: new Date() }).where(eq(projects.id, old.id)).returning(); }
  else { const client = await mustRow(clients, input.clientId, "client");
    const template = PROJECT_TEMPLATES[String(input.template ?? "")];
    [row] = await db.insert(projects).values({ clientId: client.id,
      name: String(input.name ?? "Project").slice(0, 240), status: "active", startedAt: new Date(),
      dueAt: input.dueAt ? new Date(input.dueAt) : null, notes: input.notes?.slice(0, 2000) ?? null,
      deliverables: cleanDeliverables(input.deliverables ?? (template ?? []).map((label) => ({ label }))) }).returning(); }
  await logAction("project.saved", { project: row.name, status: row.status }, actor);
  const d = row.deliverables as any[];
  return { project: row, progress: { done: d.filter((x) => x.done).length, total: d.length },
    templates: Object.keys(PROJECT_TEMPLATES) };
}

export const operatorInvoice = (i: any) => { const { tokenHash, ...rest } = i;
  return { ...rest, hasLink: !!tokenHash, total: money(i.totalCents, i.currency) }; };
export async function listInvoices() {
  const [rows, cs] = await Promise.all([db.select().from(invoices).orderBy(desc(invoices.createdAt)), db.select().from(clients)]);
  const byId = new Map(cs.map((c) => [c.id, c.companyName ?? c.name]));
  return { invoices: rows.map((i) => ({ ...operatorInvoice(i), client: byId.get(i.clientId) ?? null })),
    note: "Token hashes never leave the API. The public link is shown once, when the owner mints it." };
}
export async function saveInvoice(input: any, id?: string, actor = "owner") {
  const totals = invoiceTotals(input.items ?? [], { taxBps: input.taxBps ?? (input.taxPercent != null ? Math.round(Number(input.taxPercent) * 100) : 0),
    discountCents: input.discountCents ?? 0 });
  let row;
  if (id) { const old = await mustRow(invoices, id, "invoice");
    if (["paid", "void"].includes(old.status))
      throw new PilotError(`A ${old.status} invoice is history. Issue a new one or a credit note in words — never quietly rewrite money.`, 422, "INVOICE_FINAL");
    const use = input.items ? totals : { items: old.items, subtotalCents: old.subtotalCents, discountCents: old.discountCents,
      taxBps: old.taxBps, taxCents: old.taxCents, totalCents: old.totalCents };
    [row] = await db.update(invoices).set({ ...use, currency: input.currency ?? old.currency,
      dueAt: input.dueAt ? new Date(input.dueAt) : old.dueAt, notes: input.notes ?? old.notes,
      paymentInstructions: input.paymentInstructions ?? old.paymentInstructions,
      // editing a sent invoice kills the old public link: the client must never
      // see different numbers at the same URL without the owner re-sending
      ...(old.status === "sent" && input.items ? { status: "draft", tokenHash: null, sentAt: null } : {}),
      updatedAt: new Date() }).where(eq(invoices.id, old.id)).returning(); }
  else { const client = await mustRow(clients, input.clientId, "client");
    if (!totals.items.length) throw new PilotError("An invoice needs at least one line the owner priced himself. MailNex never invents an amount.", 422, "ITEMS_REQUIRED");
    const existing = (await db.select({ number: invoices.number }).from(invoices)).map((r) => r.number);
    const number = String(input.number ?? nextInvoiceNumber(existing)).slice(0, 40);
    if (existing.includes(number)) throw new PilotError(`Invoice ${number} already exists.`, 422, "INVOICE_EXISTS");
    [row] = await db.insert(invoices).values({ clientId: client.id,
      projectId: input.projectId ? mustId(input.projectId, "project") : null, number,
      currency: String(input.currency ?? "USD").toUpperCase().slice(0, 3), ...totals,
      issuedAt: input.issuedAt ? new Date(input.issuedAt) : new Date(),
      dueAt: input.dueAt ? new Date(input.dueAt) : new Date(Date.now() + 14 * 86400e3),
      notes: input.notes?.slice(0, 2000) ?? null,
      paymentInstructions: input.paymentInstructions?.slice(0, 2000) ?? null }).returning(); }
  await logAction("invoice.saved", { number: row.number, totalCents: row.totalCents, status: row.status }, actor);
  return { invoice: operatorInvoice(row),
    note: "Draft record. Tax is whatever the owner set (basis points) — MailNex is not his accountant and says so." };
}
/** Mint the private link (once) and mark sent. Delivery is the owner sending
 *  the link himself, or demo Mailpit — never a payment page. */
export async function sendInvoice(id: string, input: any = {}, actor = "owner") {
  const inv = await mustRow(invoices, id, "invoice");
  if (["paid", "void"].includes(inv.status)) throw new PilotError(`A ${inv.status} invoice cannot be sent again.`, 422, "INVOICE_FINAL");
  if (!input.confirmExactTotal)
    throw new PilotError(`Confirm the exact total first: ${money(inv.totalCents, inv.currency)} on ${inv.number}. Money text is always the owner's exact words.`, 422, "EXACT_TOTAL_REQUIRED");
  const token = crypto.randomBytes(32).toString("base64url");
  const [row] = await db.update(invoices).set({ status: "sent", sentAt: new Date(),
    tokenHash: sha256(token), updatedAt: new Date() }).where(eq(invoices.id, inv.id)).returning();
  await logAction("invoice.sent", { number: row.number, totalCents: row.totalCents }, actor);
  return { invoice: operatorInvoice(row), publicPath: `/i/${token}`,
    tokenNote: "Shown ONCE. Only the hash is stored; re-sending mints a fresh link and kills this one. Never log or screenshot it.",
    delivery: "link_only",
    note: "Send the link yourself (email/WhatsApp you control). The page shows the invoice and your payment instructions — it takes no payment." };
}
export async function markInvoice(id: string, status: "paid" | "void" | "sent", input: any = {}, actor = "owner") {
  const inv = await mustRow(invoices, id, "invoice");
  if (status === "paid" && inv.status === "paid") return { invoice: operatorInvoice(inv), alreadyPaid: true };
  if (inv.status === "void") throw new PilotError("A void invoice stays void.", 422, "INVOICE_FINAL");
  const [row] = await db.update(invoices).set({ status,
    paidAt: status === "paid" ? (input.paidAt ? new Date(input.paidAt) : new Date()) : inv.paidAt,
    notes: input.note ? `${inv.notes ?? ""}\n${String(input.note).slice(0, 500)}`.trim() : inv.notes,
    updatedAt: new Date() }).where(eq(invoices.id, inv.id)).returning();
  await logAction(`invoice.${status}`, { number: row.number, totalCents: row.totalCents }, actor);
  if (status === "paid") { await notify("invoice", `Paid: ${row.number} — ${money(row.totalCents, row.currency)}`,
      "Marked paid by hand. Revenue in MailNex is only ever this: paid invoices.", "invoice", row.id).catch(() => {});
    await emitWebhook("invoice_paid", { invoice: row.number, totalCents: row.totalCents, currency: row.currency }).catch(() => {}); }
  return { invoice: operatorInvoice(row) };
}
export async function publicInvoice(token: string) {
  if (!token || String(token).length < 20) throw new PilotError("That invoice link is not valid.", 404, "NOT_FOUND");
  const [inv] = await db.select().from(invoices).where(eq(invoices.tokenHash, sha256(String(token))));
  if (!inv) throw new PilotError("That invoice link is not valid, or a newer link replaced it.", 404, "NOT_FOUND");
  const [client] = await db.select().from(clients).where(eq(clients.id, inv.clientId));
  const [p] = await db.select().from(ownerProfile);
  return { invoice: { number: inv.number, status: inv.status, currency: inv.currency, items: inv.items,
      subtotalCents: inv.subtotalCents, discountCents: inv.discountCents, taxBps: inv.taxBps,
      taxCents: inv.taxCents, totalCents: inv.totalCents, total: money(inv.totalCents, inv.currency),
      issuedAt: inv.issuedAt, dueAt: inv.dueAt, paidAt: inv.paidAt, notes: inv.notes,
      paymentInstructions: inv.paymentInstructions,
      billedTo: client ? { name: client.name, companyName: client.companyName } : null,
      from: { name: p?.name ?? "MailNex Owner", website: p?.website ?? "example.com",
        businessAddress: p?.businessAddress ?? null } },
    note: "This page only shows the invoice. No payment is taken here, no card details are ever asked for — pay exactly as the owner's instructions say, and ask him if anything looks off." };
}
export async function saveCarePlan(input: any, id?: string, actor = "owner") {
  let row;
  if (id) { const old = await mustRow(carePlans, id, "care plan");
    [row] = await db.update(carePlans).set({ name: input.name ?? old.name,
      amountCents: input.amountCents != null ? Math.round(input.amountCents) : old.amountCents,
      status: input.status ?? old.status, notes: input.notes ?? old.notes,
      nextDueAt: input.nextDueAt ? new Date(input.nextDueAt) : old.nextDueAt })
      .where(eq(carePlans.id, old.id)).returning(); }
  else { const client = await mustRow(clients, input.clientId, "client");
    [row] = await db.insert(carePlans).values({ clientId: client.id,
      name: String(input.name ?? "Care plan").slice(0, 200),
      amountCents: Math.max(0, Math.round(Number(input.amountCents) || 0)),
      currency: String(input.currency ?? "USD").toUpperCase().slice(0, 3),
      cadence: ["monthly", "quarterly", "yearly"].includes(input.cadence) ? input.cadence : "monthly",
      nextDueAt: input.nextDueAt ? new Date(input.nextDueAt) : new Date(Date.now() + 30 * 86400e3),
      notes: input.notes?.slice(0, 1000) ?? null }).returning(); }
  await logAction("care_plan.saved", { name: row.name, amountCents: row.amountCents }, actor);
  return { carePlan: row, note: "A tracker and a reminder, not a subscription charge. Each cycle still becomes an invoice the owner approves." };
}
export async function revenueSummary() {
  const [inv, plans, cs] = await Promise.all([db.select().from(invoices), db.select().from(carePlans), db.select().from(clients)]);
  const byCurrency = (rows: any[]) => Object.fromEntries([...new Set(rows.map((r) => r.currency))]
    .map((c) => [c, rows.filter((r) => r.currency === c).reduce((s, r) => s + (r.totalCents ?? r.amountCents ?? 0), 0)]));
  const paid = inv.filter((i) => i.status === "paid"), open = inv.filter((i) => i.status === "sent");
  const months: Record<string, number> = {};
  for (const i of paid) { const k = (i.paidAt ?? i.createdAt).toISOString().slice(0, 7); months[k] = (months[k] ?? 0) + i.totalCents; }
  return { paidCentsByCurrency: byCurrency(paid), paidInvoices: paid.length,
    outstandingCentsByCurrency: byCurrency(open), outstandingInvoices: open.length,
    overdue: open.filter((i) => i.dueAt && +i.dueAt < Date.now()).map((i) => ({ number: i.number, totalCents: i.totalCents, dueAt: i.dueAt })),
    drafts: inv.filter((i) => i.status === "draft").length, byMonthPaidCents: months,
    clients: cs.length, activeClients: cs.filter((c) => c.status === "active").length,
    carePlansActive: plans.filter((p) => p.status === "active").length,
    carePlanMonthlyCentsByCurrency: byCurrency(plans.filter((p) => p.status === "active" && p.cadence === "monthly")),
    demo: isDemo(),
    note: "Revenue = paid invoices only (marked paid by the owner), entered amounts only, per currency (no fake FX). Pipeline value, forecasts and care-plan trackers are never counted as money earned." };
}
export async function saveProof(input: any, id?: string, actor = "owner") {
  if (!id && (!String(input.title ?? "").trim() || !String(input.claim ?? "").trim()))
    throw new PilotError("Proof needs a title and the exact claim, in the owner's words.");
  let row;
  if (id) { const old = await mustRow(proofItems, id, "proof item");
    [row] = await db.update(proofItems).set({ title: input.title ?? old.title, claim: input.claim ?? old.claim,
      metric: input.metric ?? old.metric, permission: typeof input.permission === "boolean" ? input.permission : old.permission,
      permissionNote: input.permissionNote ?? old.permissionNote, sourceNote: input.sourceNote ?? old.sourceNote,
      updatedAt: new Date() }).where(eq(proofItems.id, old.id)).returning(); }
  else [row] = await db.insert(proofItems).values({ clientId: input.clientId ? mustId(input.clientId, "client") : null,
    title: String(input.title).slice(0, 240), claim: String(input.claim).slice(0, 2000),
    metric: input.metric?.slice(0, 300) ?? null, permission: input.permission === true,
    permissionNote: input.permissionNote?.slice(0, 500) ?? null,
    sourceNote: input.sourceNote?.slice(0, 500) ?? null }).returning();
  await logAction("proof.saved", { title: row.title, permission: row.permission }, actor);
  return { proof: row, usableInCopy: row.permission,
    note: row.permission ? "Permissioned: may be cited, with its proof id in the claim trace."
      : "NOT permissioned: stays private. Drafts must not cite it until the client says yes." };
}
export async function listProof() {
  const rows = await db.select().from(proofItems).orderBy(desc(proofItems.createdAt));
  return { proof: rows.map((r) => ({ ...r, proofId: `proof:${r.id}`, usableInCopy: r.permission })),
    permissioned: rows.filter((r) => r.permission).length,
    note: "the owner-entered only. MailNex never generates a testimonial, result or client name." };
}
export async function caseStudyDraft(projectId: string, actor = "owner") {
  const project = await mustRow(projects, projectId, "project");
  const [client] = await db.select().from(clients).where(eq(clients.id, project.clientId));
  const proof = (await db.select().from(proofItems).where(eq(proofItems.clientId, project.clientId)))
    .filter((p) => p.permission);
  const d = (project.deliverables as any[]) ?? [];
  const body = [`# ${client?.companyName ?? client?.name ?? "Client"} — ${project.name}`, "",
    `Status: ${project.status}. Started ${project.startedAt?.toISOString().slice(0, 10) ?? "[date]"}${project.dueAt ? `, due ${project.dueAt.toISOString().slice(0, 10)}` : ""}.`, "",
    "## The problem", "[the owner: what was actually observed before the work — audit findings, in plain words.]", "",
    "## What was done", ...(d.length ? d.map((x) => `- ${x.done ? "✓" : "○"} ${x.label}${x.note ? ` — ${x.note}` : ""}`) : ["[Deliverables were not recorded on the project.]"]), "",
    "## Measured result",
    ...(proof.length ? proof.map((p) => `- ${p.claim}${p.metric ? ` (${p.metric})` : ""}`) :
      ["[No permissioned proof recorded yet. Do not publish a number here until the client agrees and the measurement exists.]"]), "",
    "## What I would do next", "[the owner's honest next step.]"].join("\n");
  const [row] = await db.insert(caseStudies).values({ projectId: project.id,
    title: `${client?.companyName ?? client?.name ?? "Client"} — ${project.name}`, body, status: "draft" }).returning();
  await logAction("case_study.drafted", { project: project.name, permissionedProof: proof.length }, actor);
  return { caseStudy: row, permissionedProof: proof.length,
    note: "Built only from project rows + permissioned proof. Brackets stay until the owner writes them; approval is his exact-text decision." };
}
export async function decideCaseStudy(id: string, input: any = {}, actor = "owner") {
  const old = await mustRow(caseStudies, id, "case study");
  const body = input.body ?? old.body;
  if (input.approve) {
    if (/\[[^\]]+\]/.test(body)) throw new PilotError("Brackets remain in the case study. Fill or remove them before approving — a placeholder is not proof.", 422, "BRACKETS_REMAIN");
    if (!input.confirmExactText) throw new PilotError("Confirm the exact text to approve a case study.", 422, "EXACT_TEXT_REQUIRED");
  }
  const [row] = await db.update(caseStudies).set({ title: input.title ?? old.title, body,
    status: input.approve ? "approved" : input.body ? "draft" : old.status,
    approvedAt: input.approve ? new Date() : input.body ? null : old.approvedAt, updatedAt: new Date() })
    .where(eq(caseStudies.id, old.id)).returning();
  await logAction(input.approve ? "case_study.approved" : "case_study.edited", { title: row.title }, actor);
  return { caseStudy: row, note: "Approved means the owner may publish it himself. MailNex posts nothing anywhere." };
}

// ============================ 6. INTEGRATIONS ===============================
export async function createApiKey(input: any, actor = "owner") {
  const scopes = [...new Set((Array.isArray(input.scopes) ? input.scopes : ["read"])
    .filter((s: string) => (API_SCOPES as readonly string[]).includes(s)))] as string[];
  if (!scopes.length) throw new PilotError("Scopes are read and/or write.");
  const { key, prefix, keyHash } = newApiKey();
  const [row] = await db.insert(apiKeys).values({ name: String(input.name ?? "Personal key").slice(0, 160),
    prefix, keyHash, scopes,
    expiresAt: input.expiresAt ? new Date(input.expiresAt) : null }).returning();
  await logAction("api_key.created", { name: row.name, scopes, prefix }, actor);
  return { apiKey: { id: row.id, name: row.name, prefix, scopes, expiresAt: row.expiresAt, createdAt: row.createdAt },
    key, keyNote: "Shown ONCE, right now. Only a SHA-256 hash is stored — MailNex cannot show it again, and no agent tool can read it. Put it in the other tool's secret store, never in chat or git." };
}
export async function listApiKeys() {
  const rows = await db.select().from(apiKeys).orderBy(desc(apiKeys.createdAt));
  return { keys: rows.map(({ keyHash, ...r }) => r),
    note: "Prefix only. Revoke anything you do not recognise — a personal key is a password with scopes." };
}
export async function revokeApiKey(id: string, actor = "owner") {
  const k = await mustRow(apiKeys, id, "API key");
  const [row] = await db.update(apiKeys).set({ revokedAt: new Date() }).where(eq(apiKeys.id, k.id)).returning();
  await logAction("api_key.revoked", { name: k.name, prefix: k.prefix }, actor);
  const { keyHash, ...safe } = row; return { apiKey: safe, revoked: true };
}
const keyHits = new Map<string, { n: number; reset: number }>();
export async function authenticateApiKey(raw: string, method: string) {
  const key = String(raw ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!key.startsWith("mnx_")) throw new PilotError("A MailNex API key (mnx_…) is required here.", 401, "API_KEY_REQUIRED");
  const [row] = await db.select().from(apiKeys).where(eq(apiKeys.keyHash, hashApiKey(key)));
  if (!row || row.revokedAt) throw new PilotError("That API key is not valid or was revoked.", 401, "API_KEY_INVALID");
  if (row.expiresAt && +row.expiresAt < Date.now()) throw new PilotError("That API key has expired.", 401, "API_KEY_EXPIRED");
  const now = Date.now(); let h = keyHits.get(row.id);
  if (!h || h.reset < now) { h = { n: 0, reset: now + 60000 }; keyHits.set(row.id, h); }
  if (++h.n > 120) throw new PilotError("API key rate limit: 120 requests a minute is plenty for one person.", 429, "RATE_LIMITED");
  if (!scopeAllows(row.scopes as string[], method))
    throw new PilotError(`This key is read-only. ${method} needs a write-scoped key the owner created on purpose.`, 403, "SCOPE_REFUSED");
  await db.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, row.id));
  return row;
}

export async function saveWebhook(input: any, id?: string, actor = "owner") {
  const url = String(input.url ?? "");
  const verdict = outboundUrlVerdict(url, { allowLoopback: true });
  if (url && !verdict.ok) throw new PilotError(verdict.reason!, 422, "WEBHOOK_URL_REFUSED");
  const evts = [...new Set((Array.isArray(input.events) ? input.events : [])
    .filter((e: string) => (WEBHOOK_EVENTS as readonly string[]).includes(e)))] as string[];
  let row, secretOnce: string | undefined;
  if (id) { const old = await mustRow(webhooks, id, "webhook");
    [row] = await db.update(webhooks).set({ name: input.name ?? old.name, url: url || old.url,
      events: alertChannelEventsForPatch(input, old.events as string[]), active: typeof input.active === "boolean" ? input.active : old.active })
      .where(eq(webhooks.id, old.id)).returning(); }
  else { if (!url) throw new PilotError("A webhook needs an https URL (or loopback for a local test).");
    if (!evts.length) throw new PilotError(`Pick at least one event: ${WEBHOOK_EVENTS.join(", ")}.`);
    if (!hasAppSecret()) throw new PilotError("Set APP_SECRET in the private .env first — the signing secret is stored encrypted, never plaintext.", 422, "NO_APP_SECRET");
    secretOnce = String(input.secret ?? crypto.randomBytes(32).toString("base64url"));
    [row] = await db.insert(webhooks).values({ name: String(input.name ?? "Webhook").slice(0, 160),
      url, events: evts, encryptedSecret: encryptValue(secretOnce) }).returning(); }
  await logAction("webhook.saved", { name: row.name, events: row.events }, actor);
  const { encryptedSecret, ...safe } = row;
  return { webhook: { ...safe, secretSet: !!encryptedSecret },
    ...(secretOnce ? { secret: secretOnce, secretNote: "Shown once. Verify deliveries with HMAC-SHA256 over \"<timestamp>.<body>\" (x-mailnex-signature)." } : {}),
    demo: isDemo(), note: isDemo() ? "Demo: deliveries are logged and external URLs are refused. Loopback test only." : "Signed, retried with backoff, every attempt logged." };
}
export async function listWebhooks() {
  const [rows, deliveries] = await Promise.all([db.select().from(webhooks).orderBy(desc(webhooks.createdAt)),
    db.select().from(webhookDeliveries).orderBy(desc(webhookDeliveries.createdAt)).limit(100)]);
  return { webhooks: rows.map(({ encryptedSecret, ...r }) => ({ ...r, secretSet: !!encryptedSecret,
      deliveries: deliveries.filter((d) => d.webhookId === r.id).slice(0, 10) })),
    events: WEBHOOK_EVENTS, demo: isDemo() };
}
export async function deleteWebhook(id: string, actor = "owner") {
  const w = await mustRow(webhooks, id, "webhook");
  await db.delete(webhooks).where(eq(webhooks.id, w.id));
  await logAction("webhook.deleted", { name: w.name }, actor);
  return { deleted: true, name: w.name };
}
/** Queue deliveries for subscribers. Payloads are small facts, never tokens,
 *  bodies of prospect email, or secrets. */
export async function emitWebhook(event: string, data: Record<string, any> = {}) {
  if (!(WEBHOOK_EVENTS as readonly string[]).includes(event)) return { queued: 0 };
  const rows = (await db.select().from(webhooks).where(eq(webhooks.active, true)))
    .filter((w) => (w.events as string[]).includes(event));
  const payload = { event, at: new Date().toISOString(), demo: isDemo(), data };
  for (const w of rows) await db.insert(webhookDeliveries).values({ webhookId: w.id, event, payload, status: "pending" });
  return { queued: rows.length, event };
}
export async function deliverWebhooks(deps: { fetchFn?: typeof fetch; now?: Date } = {}) {
  const now = deps.now ?? new Date();
  const due = (await db.select().from(webhookDeliveries)
    .where(inArray(webhookDeliveries.status, ["pending", "retrying"])).limit(50))
    .filter((d) => !d.nextAttemptAt || +d.nextAttemptAt <= +now);
  const results: any[] = [];
  for (const d of due) {
    const [w] = await db.select().from(webhooks).where(eq(webhooks.id, d.webhookId));
    if (!w || !w.active) continue;
    const verdict = outboundUrlVerdict(w.url, { allowLoopback: true });
    if (isDemo() && !verdict.loopback && !deps.fetchFn) {
      const [r] = await db.update(webhookDeliveries).set({ status: "refused_demo",
        error: "Demo mode: external webhook delivery refused and logged. Nothing left this machine." })
        .where(eq(webhookDeliveries.id, d.id)).returning();
      results.push({ id: r.id, event: d.event, status: r.status }); continue; }
    const body = JSON.stringify(d.payload), ts = String(Math.floor(+now / 1000));
    const secret = w.encryptedSecret ? decryptValue(w.encryptedSecret) : "";
    try {
      // Stage 4: a webhook must not redirect us into the LAN, and a public
      // name resolving private is refused before connecting (pinned DNS).
      // Loopback is the explicit local-test case only, redirects refused.
      const whHeaders = { "content-type": "application/json", "x-mailnex-event": d.event,
        "x-mailnex-timestamp": ts, "x-mailnex-delivery": d.id,
        ...(secret ? { "x-mailnex-signature": webhookSignature(secret, ts, body) } : {}) };
      const res = deps.fetchFn
        ? await deps.fetchFn(w.url, { method: "POST", signal: AbortSignal.timeout(10_000), headers: whHeaders, body })
        : verdict.loopback
          ? await fetch(w.url, { method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000), headers: whHeaders, body })
          : await safeFetchHttps(w.url, { method: "POST", headers: whHeaders, body, maxBytes: 65536, timeoutMs: 10_000, maxRedirects: 0 });
      const ok = res.status >= 200 && res.status < 300;
      const attempts = d.attempts + 1;
      const [r] = await db.update(webhookDeliveries).set(ok
        ? { status: "delivered", attempts, responseStatus: res.status, deliveredAt: now, error: null }
        : { status: attempts >= 6 ? "failed" : "retrying", attempts, responseStatus: res.status,
            error: `Receiver answered ${res.status}.`, nextAttemptAt: new Date(+now + webhookBackoffMs(attempts)) })
        .where(eq(webhookDeliveries.id, d.id)).returning();
      results.push({ id: r.id, event: d.event, status: r.status, responseStatus: res.status });
    } catch (e: any) { const attempts = d.attempts + 1;
      const [r] = await db.update(webhookDeliveries).set({ status: attempts >= 6 ? "failed" : "retrying",
        attempts, error: String(e?.message ?? e).slice(0, 300),
        nextAttemptAt: new Date(+now + webhookBackoffMs(attempts)) })
        .where(eq(webhookDeliveries.id, d.id)).returning();
      results.push({ id: r.id, event: d.event, status: r.status }); }
  }
  return { attempted: results.length, results, demo: isDemo() };
}
export async function testWebhook(id: string, deps: any = {}) {
  const w = await mustRow(webhooks, id, "webhook");
  const [d] = await db.insert(webhookDeliveries).values({ webhookId: w.id, event: "test",
    payload: { event: "test", at: new Date().toISOString(), demo: isDemo(),
      data: { hello: "MailNex test delivery — no prospect data." } }, status: "pending" }).returning();
  const r = await deliverWebhooks(deps);
  const [after] = await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.id, d.id));
  return { delivery: after, ...r };
}
/** Bounce spike = real counts over 24h crossing a stated line. Demo Mailpit
 *  never bounces, so demo honestly reports not measured. */
export async function bounceSpikeCheck(now = new Date()) {
  const since = new Date(+now - 86400e3);
  const sent = (await db.select().from(messages).where(and(eq(messages.direction, "outbound"), gte(messages.createdAt, since))))
    .filter((m) => ["cold", "followup"].includes(m.kind)).length;
  const bounces = (await db.select().from(events).where(gte(events.createdAt, since)))
    .filter((e) => /bounce/i.test(e.type)).length;
  const spike = sent >= 20 && bounces >= 3 && bounces / sent > 0.05;
  if (spike) { await emitWebhook("bounce_spike", { sent24h: sent, bounces24h: bounces });
    await notify("deliverability", "Bounce spike", `${bounces} bounces on ${sent} cold sends in 24h. The floors may already have paused things — check Deliverability.`).catch(() => {}); }
  return { sent24h: sent, bounces24h: bounces, spike, demo: isDemo(),
    note: isDemo() ? "Demo Mailpit never bounces: not measured, not a clean bill of health." : "Line: ≥20 sends, ≥3 bounces, >5% in 24h." };
}

export async function saveAlertChannel(input: any, id?: string, actor = "owner") {
  const kind = String(input.kind ?? "");
  if (!id && !["telegram", "discord", "email"].includes(kind)) throw new PilotError("Channel is telegram, discord or email.");
  const evts = [...new Set((Array.isArray(input.events) ? input.events : ["positive_reply", "booking_created", "bounce_spike"])
    .filter((e: string) => (WEBHOOK_EVENTS as readonly string[]).includes(e)))] as string[];
  // Non-secret config only in jsonb; bot tokens / webhook URLs are secrets.
  const configSafe = { chatId: input.config?.chatId ? String(input.config.chatId).slice(0, 60) : undefined,
    email: input.config?.email ? String(input.config.email).slice(0, 200) : undefined };
  let row;
  if (id) { const old = await mustRow(alertChannels, id, "alert channel");
    [row] = await db.update(alertChannels).set({ label: input.label ?? old.label,
      events: alertChannelEventsForPatch(input, old.events as string[]), active: typeof input.active === "boolean" ? input.active : old.active,
      ...(input.secret ? { encryptedSecret: encryptValue(String(input.secret)) } : {}) })
      .where(eq(alertChannels.id, old.id)).returning(); }
  else { if (input.secret && !hasAppSecret()) throw new PilotError("Set APP_SECRET first — alert secrets are stored encrypted.", 422, "NO_APP_SECRET");
    [row] = await db.insert(alertChannels).values({ kind, label: String(input.label ?? kind).slice(0, 160),
      config: configSafe, events: evts,
      encryptedSecret: input.secret ? encryptValue(String(input.secret)) : null }).returning(); }
  await logAction("alert_channel.saved", { kind: row.kind, label: row.label }, actor);
  const { encryptedSecret, ...safe } = row;
  return { channel: { ...safe, secretSet: !!encryptedSecret },
    note: "Write-only secret: set or not set is all the API will ever say. Telegram = the owner's own bot token + chat id; Discord = his channel webhook; email = his own address." };
}
export async function listAlertChannels() {
  const rows = await db.select().from(alertChannels).orderBy(desc(alertChannels.createdAt));
  return { channels: rows.map(({ encryptedSecret, ...r }) => ({ ...r, secretSet: !!encryptedSecret })), demo: isDemo() };
}
export async function deleteAlertChannel(id: string, actor = "owner") {
  const c = await mustRow(alertChannels, id, "alert channel");
  await db.delete(alertChannels).where(eq(alertChannels.id, c.id));
  await logAction("alert_channel.deleted", { kind: c.kind, label: c.label }, actor);
  return { deleted: true };
}
/** Send one alert. Demo refuses external channels plainly; live code paths
 *  are complete and untested live until the owner adds his own bot/webhook. */
export async function sendAlert(channelId: string, text: string, deps: { fetchFn?: typeof fetch } = {}) {
  const c = await mustRow(alertChannels, channelId, "alert channel");
  if (isDemo() && !deps.fetchFn)
    return { sent: false, status: "refused_demo", channel: c.kind,
      note: "Demo mode: no Telegram/Discord/email alert leaves this machine. The channel config is saved; test it in pilot mode with your own bot." };
  const secret = c.encryptedSecret ? decryptValue(c.encryptedSecret) : "";
  const fetchFn = deps.fetchFn ?? fetch;
  if (c.kind === "telegram") {
    if (!secret || !(c.config as any)?.chatId) throw new PilotError("Telegram needs the owner's bot token (secret) and chat id.", 422, "CHANNEL_INCOMPLETE");
    const res = await fetchFn(`https://api.telegram.org/bot${secret}/sendMessage`, { method: "POST",
      signal: AbortSignal.timeout(10_000), headers: { "content-type": "application/json" },
      redirect: "error", body: JSON.stringify({ chat_id: (c.config as any).chatId, text: text.slice(0, 3500) }) });
    return { sent: res.ok, status: res.ok ? "sent" : `telegram_${res.status}`, untestedLive: !!deps.fetchFn };
  }
  if (c.kind === "discord") {
    const verdict = outboundUrlVerdict(secret);
    if (!secret || !verdict.ok || !/^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\//.test(secret))
      throw new PilotError("Discord secret must be the owner's own discord.com channel webhook URL.", 422, "CHANNEL_INCOMPLETE");
    const res = await fetchFn(secret, { method: "POST", signal: AbortSignal.timeout(10_000),
      headers: { "content-type": "application/json" }, redirect: "error", body: JSON.stringify({ content: text.slice(0, 1900) }) });
    return { sent: res.ok, status: res.ok ? "sent" : `discord_${res.status}`, untestedLive: !!deps.fetchFn };
  }
  return { sent: false, status: "in_app_and_digest",
    note: "Email alerts ride the gated sender/digest in pilot mode (Mailpit in demo). No second, ungated mail path exists." };
}

// ---- Google Calendar OAuth: complete code, untested live -------------------
const gcalEnv = (env = process.env) => ({ clientId: env.GOOGLE_CLIENT_ID?.trim() ?? "",
  clientSecret: env.GOOGLE_CLIENT_SECRET?.trim() ?? "",
  redirectUri: env.GOOGLE_REDIRECT_URI?.trim() || "http://127.0.0.1:54000/api/integrations/google/callback",
  calendarId: env.GOOGLE_CALENDAR_ID?.trim() || "primary" });
export async function googleCalendarOAuthStatus(env = process.env) {
  const e = gcalEnv(env);
  const [row] = await db.select().from(credentials).where(eq(credentials.kind, "google_calendar"));
  return { configured: !!(e.clientId && e.clientSecret), connected: !!row,
    calendarId: e.calendarId, redirectUri: e.redirectUri, untestedLive: true,
    scopes: ["https://www.googleapis.com/auth/calendar.events", "https://www.googleapis.com/auth/calendar.readonly"],
    setup: ["the owner creates a Google Cloud OAuth client (Web) on his own account",
      `Add the redirect URI exactly: ${e.redirectUri}`,
      "Put GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET in the private .env (never chat, never git)",
      "Open Connect in Settings → Integrations and approve on Google's page"],
    note: row ? "Refresh token stored encrypted. Sync code is untested live until the first real booking round-trips."
      : "Not connected. No Google credentials exist in MailNex and no fake sync state is shown. Booking truth today: MailNex availability + .ics." };
}
export async function googleConnectUrl(env = process.env) {
  const e = gcalEnv(env);
  if (!e.clientId || !e.clientSecret)
    throw new PilotError("GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET are not in the private .env yet. the owner creates the OAuth client on his own Google account — MailNex cannot sign up for him.", 422, "GOOGLE_NOT_CONFIGURED");
  const state = crypto.randomBytes(24).toString("base64url");
  await stateSet("google_oauth", { stateHash: sha256(state), expiresAt: Date.now() + 10 * 60000 });
  const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  u.searchParams.set("client_id", e.clientId); u.searchParams.set("redirect_uri", e.redirectUri);
  u.searchParams.set("response_type", "code"); u.searchParams.set("access_type", "offline");
  u.searchParams.set("prompt", "consent"); u.searchParams.set("state", state);
  u.searchParams.set("scope", "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.readonly");
  return { url: u.toString(), note: "Opens Google's own consent page. State is hashed, single-use, 10 minutes." };
}
export async function googleCallback(input: { code?: string; state?: string }, deps: { fetchFn?: typeof fetch; env?: any } = {}) {
  const e = gcalEnv(deps.env ?? process.env);
  const saved = await stateGet("google_oauth");
  if (!input.code || !input.state || saved.stateHash !== sha256(String(input.state)) || (saved.expiresAt ?? 0) < Date.now())
    throw new PilotError("That Google callback state is missing, used or expired. Start the connect flow again.", 422, "OAUTH_STATE");
  await stateSet("google_oauth", {}); // single use, whatever happens next
  const res = await (deps.fetchFn ?? fetch)("https://oauth2.googleapis.com/token", { method: "POST",
    signal: AbortSignal.timeout(15_000), headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code: input.code, client_id: e.clientId, client_secret: e.clientSecret,
      redirect_uri: e.redirectUri, grant_type: "authorization_code" }) });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok || !data.refresh_token)
    throw new PilotError(`Google token exchange failed (${res.status}${data.error ? `: ${data.error}` : ""}). No tokens were stored.`, 422, "OAUTH_EXCHANGE_FAILED");
  const encryptedValue = encryptValue(JSON.stringify({ refreshToken: data.refresh_token,
    scope: data.scope ?? null, connectedAt: new Date().toISOString() }));
  await db.insert(credentials).values({ kind: "google_calendar", encryptedValue, updatedAt: new Date() })
    .onConflictDoUpdate({ target: credentials.kind, set: { encryptedValue, updatedAt: new Date() } });
  await logAction("google_calendar.connected", { calendarId: e.calendarId }, "owner");
  return { connected: true, calendarId: e.calendarId, untestedLive: !!deps.fetchFn,
    note: "Refresh token encrypted at rest, never returned. First real sync is the live test." };
}
async function googleAccessToken(deps: { fetchFn?: typeof fetch; env?: any } = {}) {
  const [row] = await db.select().from(credentials).where(eq(credentials.kind, "google_calendar"));
  if (!row) throw new PilotError("Google Calendar is not connected.", 422, "GOOGLE_NOT_CONNECTED");
  const e = gcalEnv(deps.env ?? process.env);
  const { refreshToken } = JSON.parse(decryptValue(row.encryptedValue));
  const res = await (deps.fetchFn ?? fetch)("https://oauth2.googleapis.com/token", { method: "POST",
    signal: AbortSignal.timeout(15_000), headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: e.clientId, client_secret: e.clientSecret,
      refresh_token: refreshToken, grant_type: "refresh_token" }) });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new PilotError(`Google refresh failed (${res.status}). Reconnect in Settings.`, 422, "GOOGLE_REFRESH_FAILED");
  return { token: data.access_token as string, calendarId: e.calendarId };
}
export async function googleBusy(input: { from: string; to: string }, deps: any = {}) {
  const { token, calendarId } = await googleAccessToken(deps);
  const res = await (deps.fetchFn ?? fetch)("https://www.googleapis.com/calendar/v3/freeBusy", { method: "POST",
    signal: AbortSignal.timeout(15_000),
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ timeMin: new Date(input.from).toISOString(), timeMax: new Date(input.to).toISOString(),
      items: [{ id: calendarId }] }) });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new PilotError(`Google freeBusy failed (${res.status}). Slots are NOT guessed from a failure.`, 422, "GOOGLE_API_FAILED");
  return { busy: data.calendars?.[calendarId]?.busy ?? [], calendarId, untestedLive: !!deps.fetchFn };
}
export async function googlePushBooking(bookingId: string, deps: any = {}) {
  const b = await mustRow(bookings, bookingId, "booking");
  const { token, calendarId } = await googleAccessToken(deps);
  const res = await (deps.fetchFn ?? fetch)(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`,
    { method: "POST", signal: AbortSignal.timeout(15_000),
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ summary: `MailNex call — ${b.name}`,
        description: "Booked through the owner's MailNex booking page.",
        start: { dateTime: new Date(b.startsAt).toISOString() },
        end: { dateTime: new Date(b.endsAt).toISOString() },
        attendees: [{ email: b.email }], iCalUID: `mailnex-${b.id}@example.com` }) });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new PilotError(`Google event create failed (${res.status}). The MailNex booking itself is untouched.`, 422, "GOOGLE_API_FAILED");
  await logAction("google_calendar.event_pushed", { bookingId: b.id }, "owner");
  return { pushed: true, googleEventId: data.id ?? null, htmlLink: data.htmlLink ?? null, untestedLive: !!deps.fetchFn };
}
export async function googleDisconnect(actor = "owner") {
  const rows = await db.delete(credentials).where(eq(credentials.kind, "google_calendar")).returning();
  await logAction("google_calendar.disconnected", { wasConnected: rows.length > 0 }, actor);
  return { disconnected: true, note: "Local token deleted. Also revoke MailNex in Google Account → Third-party access for completeness." };
}
export async function integrationStatus() {
  const [keys, hooks, channels, google] = await Promise.all([
    listApiKeys(), listWebhooks(), listAlertChannels(), googleCalendarOAuthStatus()]);
  return { demo: isDemo(), externalSending: config.externalSendingEnabled,
    apiKeys: { total: keys.keys.length, active: keys.keys.filter((k: any) => !k.revokedAt).length, basePath: "/api/v1" },
    webhooks: { total: hooks.webhooks.length, active: hooks.webhooks.filter((w: any) => w.active).length, events: WEBHOOK_EVENTS },
    alertChannels: channels.channels.map((c: any) => ({ kind: c.kind, label: c.label, secretSet: c.secretSet, active: c.active })),
    googleCalendar: google,
    pagespeed: { keySet: !!process.env.PAGESPEED_API_KEY?.trim(), note: "Optional key; keyless quota may work live. Demo never calls it." },
    sheets: { allowlist: "docs.google.com", untestedLive: true },
    note: "Everything here is the owner's own accounts and keys, added by him. No signups, no spending, no third-party data brokers." };
}

// ============================ 7. AUDIT PRO ==================================
export async function pagespeed(input: { url: string; strategy?: string; companyId?: string; force?: boolean },
  deps: { fetchFn?: typeof fetch; env?: any } = {}) {
  const raw = /^https?:\/\//i.test(input.url) ? input.url : `https://${input.url}`;
  let u: URL; try { u = new URL(raw); } catch { throw new PilotError("That is not a website address."); }
  if (u.protocol !== "https:" || isPrivateHost(u.hostname))
    throw new PilotError("PageSpeed only runs on public https sites.", 422, "SSRF_REFUSED");
  const strategy = input.strategy === "desktop" ? "desktop" : "mobile";
  const [cached] = await db.select().from(pagespeedRuns)
    .where(and(eq(pagespeedRuns.url, u.toString()), eq(pagespeedRuns.strategy, strategy)))
    .orderBy(desc(pagespeedRuns.fetchedAt)).limit(1);
  if (cached?.status === "ok" && !input.force && Date.now() - +cached.fetchedAt < 24 * 3600e3)
    return { run: cached, cached: true };
  if (isDemo() && !deps.fetchFn) {
    const [row] = await db.insert(pagespeedRuns).values({ url: u.toString(), strategy,
      companyId: input.companyId ? mustId(input.companyId, "company") : null, status: "unavailable_demo",
      note: "Demo mode does not call Google. No score is invented — MailNex's own speed basics (bytes/scripts/images) are in the audit and labelled not-Lighthouse." }).returning();
    return { run: row, cached: false, untestedLive: true };
  }
  const limit = auditRateLimit(`psi:${u.hostname}`, Date.now(), 6, 5000);
  if (!limit.ok) throw new PilotError(limit.reason!, 429, "RATE_LIMITED");
  const api = new URL("https://www.googleapis.com/pagespeedonline/v5/runPagespeed");
  api.searchParams.set("url", u.toString()); api.searchParams.set("strategy", strategy);
  for (const c of ["performance", "accessibility", "best-practices", "seo"]) api.searchParams.append("category", c);
  const key = (deps.env ?? process.env).PAGESPEED_API_KEY?.trim();
  if (key) api.searchParams.set("key", key);
  try {
    const res = await (deps.fetchFn ?? fetch)(api, { signal: AbortSignal.timeout(60_000) });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok || !data.lighthouseResult) throw new Error(`PageSpeed answered ${res.status}${data.error?.message ? `: ${String(data.error.message).slice(0, 200)}` : ""}`);
    const cats = data.lighthouseResult.categories ?? {}, auditsL = data.lighthouseResult.audits ?? {};
    const score = (k: string) => cats[k]?.score != null ? Math.round(cats[k].score * 100) : null;
    const metric = (k: string) => auditsL[k] ? { display: auditsL[k].displayValue ?? null, value: auditsL[k].numericValue ?? null } : null;
    const [row] = await db.insert(pagespeedRuns).values({ url: u.toString(), strategy,
      companyId: input.companyId ? mustId(input.companyId, "company") : null, status: "ok",
      scores: { performance: score("performance"), accessibility: score("accessibility"),
        bestPractices: score("best-practices"), seo: score("seo") },
      metrics: { lcp: metric("largest-contentful-paint"), cls: metric("cumulative-layout-shift"),
        tbt: metric("total-blocking-time"), fcp: metric("first-contentful-paint"),
        speedIndex: metric("speed-index"), fieldData: data.loadingExperience?.overall_category ?? null },
      note: `Google PageSpeed Insights (${strategy}, lab data${key ? ", keyed" : ", keyless quota"}). One run varies — quote it with its date, never as a promise.` }).returning();
    return { run: row, cached: false, untestedLive: !!deps.fetchFn };
  } catch (e: any) {
    const [row] = await db.insert(pagespeedRuns).values({ url: u.toString(), strategy, status: "unavailable",
      note: `${String(e?.message ?? e).slice(0, 300)} — recorded as unavailable, not as a score.` }).returning();
    return { run: row, cached: false, untestedLive: !!deps.fetchFn };
  }
}
const signalRow = (label: string, a: any) => ({ label, platform: a?.platform ?? null,
  confidence: a?.confidence ?? null, speedScore: a?.speed?.score ?? null,
  observations: Object.fromEntries(((a?.observations ?? []) as any[]).map((o) => [o.id, o.observed])),
  painPoints: a?.painPoints ?? [] });
export async function competitorComparison(input: any, deps: { auditFn?: (url: string) => Promise<any> } = {}, actor = "owner") {
  const urls = (Array.isArray(input.competitorUrls) ? input.competitorUrls : []).map(String).filter(Boolean);
  if (!urls.length || urls.length > 2)
    throw new PilotError("One or two competitor URLs, chosen by the owner. MailNex does not go hunting for competitors.", 422, "COMPETITORS_1_OR_2");
  let lead: any = null, company: any = null, prospectAudit: any = null;
  if (input.leadId) { lead = await mustRow(leads, input.leadId, "prospect");
    if (lead.companyId) [company] = await db.select().from(companies).where(eq(companies.id, lead.companyId)); }
  if (input.companyId) company = await mustRow(companies, input.companyId, "company");
  if (company) { const [a] = await db.select().from(audits).where(eq(audits.companyId, company.id))
      .orderBy(desc(audits.createdAt)).limit(1); prospectAudit = a?.findings ?? null; }
  const auditOne = async (raw: string) => {
    const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    const host = new URL(url).hostname;
    if (isPrivateHost(host)) throw new PilotError(`Refusing ${host}: private/local/reserved.`, 422, "SSRF_REFUSED");
    if (deps.auditFn) return deps.auditFn(url);
    if (isDemo()) throw new PilotError("Demo mode does not fetch competitor sites. The comparison code (SSRF guards, rate limit, 24h cache) is ready for pilot mode; tests use fixtures.", 422, "DEMO_NO_EXTERNAL_FETCH");
    const cached = await cachedAudit(url, 24); if (cached) return cached;
    const limit = auditRateLimit(host); if (!limit.ok) throw new PilotError(limit.reason!, 429, "RATE_LIMITED");
    const result = await fetchAudit(url); await storeAuditCache(url, result); return result;
  };
  const competitors: any[] = [];
  for (const u of urls) competitors.push({ url: u, ...signalRow(new URL(/^https?:\/\//i.test(u) ? u : `https://${u}`).hostname, await auditOne(u)) });
  const prospect = prospectAudit ? signalRow(company?.name ?? "Prospect", prospectAudit)
    : input.prospectUrl ? signalRow("Prospect", await auditOne(String(input.prospectUrl))) : null;
  if (!prospect) throw new PilotError("No prospect audit to compare against. Audit the store first, or pass prospectUrl.", 422, "NO_AUDIT");
  const ids = [...new Set([prospect, ...competitors].flatMap((r: any) => Object.keys(r.observations)))];
  const table = ids.map((id) => ({ observation: id, prospect: prospect.observations[id] ?? null,
    competitors: competitors.map((c: any) => c.observations[id] ?? null),
    gap: prospect.observations[id] === false && competitors.some((c: any) => c.observations[id] === true) }));
  const result = { prospect, competitors, table, gaps: table.filter((t) => t.gap).map((t) => t.observation),
    demo: isDemo(),
    note: "Public page-source signals only, same observations for everyone. \"Could not observe\" is not \"does not have\" — a gap is a question to ask, not a claim to print. Never name a competitor in cold copy without checking it yourself." };
  const [row] = await db.insert(competitorComparisons).values({ companyId: company?.id ?? null,
    leadId: lead?.id ?? null, urls, result }).returning();
  await logAction("audit.competitor_comparison", { urls, gaps: result.gaps.length }, actor);
  return { comparison: row, ...result };
}
export async function auditHistory(opts: { leadId?: string; companyId?: string }) {
  let companyId = opts.companyId;
  if (opts.leadId) { const lead = await mustRow(leads, opts.leadId, "prospect"); companyId = lead.companyId ?? undefined; }
  if (!companyId) throw new PilotError("Give a prospect or company with a store.", 422, "NO_COMPANY");
  const rows = await db.select().from(audits).where(eq(audits.companyId, mustId(companyId, "company")))
    .orderBy(desc(audits.createdAt)).limit(30);
  return { audits: rows.map((a) => ({ id: a.id, status: a.status, createdAt: a.createdAt,
      platform: (a.findings as any)?.platform ?? null, confidence: (a.findings as any)?.confidence ?? null,
      painPoints: a.painPoints, videoUrl: a.videoUrl, hasVideoScript: !!a.videoScript,
      demo: !!(a.findings as any)?.demoFixture || /demo/.test(a.status) })),
    latestDiff: rows.length >= 2 ? auditDiff(rows[1].findings, rows[0].findings) : null,
    note: rows.length >= 2 ? "Latest vs previous, like for like." : "One audit so far — a diff needs a re-audit." };
}
export async function auditDiffById(beforeId: string, afterId: string) {
  const [b, a] = await Promise.all([mustRow(audits, beforeId, "audit"), mustRow(audits, afterId, "audit")]);
  return { before: { id: b.id, createdAt: b.createdAt, status: b.status },
    after: { id: a.id, createdAt: a.createdAt, status: a.status }, diff: auditDiff(b.findings, a.findings) };
}
export async function setAuditVideo(auditId: string, input: any, actor = "owner") {
  const a = await mustRow(audits, auditId, "audit");
  if (input.videoUrl) { const v = outboundUrlVerdict(String(input.videoUrl));
    if (!v.ok) throw new PilotError(`Video URL refused: ${v.reason}`, 422, "VIDEO_URL_REFUSED"); }
  const [row] = await db.update(audits).set({ videoUrl: input.videoUrl ?? a.videoUrl,
    videoScript: input.videoScript ?? a.videoScript }).where(eq(audits.id, a.id)).returning();
  await logAction("audit.video_slot", { auditId: a.id, hasUrl: !!row.videoUrl }, actor);
  return { audit: { id: row.id, videoUrl: row.videoUrl, videoScript: row.videoScript },
    note: "A slot for the Loom the owner recorded himself. MailNex uploads nothing and clones nobody." };
}
export { asc, logEvent };

/** Worker tick (5 min): manual-touch reminders, webhook delivery/retries
 *  (demo refuses external inside deliverWebhooks), hourly bounce check. */
let lastBounceCheck = 0;
export async function wave7Tick(now = new Date()) {
  const { touchReminders } = await import("./wave7-db.ts");
  const touches = await touchReminders(now).catch(() => ({ reminded: 0 }));
  const hooks = await deliverWebhooks({ now }).catch(() => ({ attempted: 0, results: [] as any[] }));
  let bounce: any = null;
  if (+now - lastBounceCheck > 3600e3) { lastBounceCheck = +now; bounce = await bounceSpikeCheck(now).catch(() => null); }
  return { touches, webhooks: hooks, bounce };
}
