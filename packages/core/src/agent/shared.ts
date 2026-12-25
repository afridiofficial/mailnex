// Lookups every tool shares. The model may pass an id or a human name
// ("pause the Shopify campaign"); ambiguity is an error with the options,
// never a guess — acting on the wrong campaign is worse than asking.
import { desc, eq, like } from "drizzle-orm";
import { bookings, campaigns, db, deals, leads, mailboxes, ownerProfile, tasks, threads } from "@ces/db";
import { config } from "@ces/shared";
import { ToolError } from "./types.ts";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const demo = () => config.sendingMode === "demo";
export const demoNote = () => demo()
  ? "Demo: Mailpit only, simulated replies, mock AI/verification unless a key is set. Counts are real database counts."
  : "Real database counts at request time.";
export async function profile() { const [p] = await db.select().from(ownerProfile); return p; }

async function one<T extends { id: string }>(rows: T[], what: string, label: (r: T) => string, asked: string) {
  if (!rows.length) throw new ToolError(`No ${what} matches "${asked}". List them first rather than guessing.`);
  if (rows.length > 1) throw new ToolError(`"${asked}" matches ${rows.length} ${what}s: ${rows.slice(0, 6).map(label).join(" · ")}. Ask the owner which one.`);
  return rows[0];
}
export async function findCampaign(ref: string) {
  if (UUID.test(ref)) { const [c] = await db.select().from(campaigns).where(eq(campaigns.id, ref));
    if (c) return c; throw new ToolError("That campaign id does not exist."); }
  const all = await db.select().from(campaigns).orderBy(desc(campaigns.createdAt));
  const exact = all.filter((c) => c.name.toLowerCase() === ref.toLowerCase());
  return one(exact.length ? exact : all.filter((c) => c.name.toLowerCase().includes(ref.toLowerCase())),
    "campaign", (c) => `${c.name} (${c.status})`, ref);
}
export async function findLead(ref: string) {
  if (UUID.test(ref)) { const [l] = await db.select().from(leads).where(eq(leads.id, ref));
    if (l) return l; throw new ToolError("That prospect id does not exist."); }
  const rows = await db.select().from(leads).where(like(leads.email, `%${ref}%`)).limit(10);
  const exact = rows.filter((l) => l.email.toLowerCase() === ref.toLowerCase());
  return one(exact.length ? exact : rows, "prospect", (l) => l.email, ref);
}
export async function findMailbox(ref: string) {
  if (UUID.test(ref)) { const [m] = await db.select().from(mailboxes).where(eq(mailboxes.id, ref));
    if (m) return m; throw new ToolError("That mailbox id does not exist."); }
  const rows = await db.select().from(mailboxes).where(like(mailboxes.email, `%${ref}%`)).limit(10);
  const exact = rows.filter((m) => m.email.toLowerCase() === ref.toLowerCase());
  return one(exact.length ? exact : rows, "mailbox", (m) => `${m.email} (${m.status})`, ref);
}
export async function findById(table: any, id: string, what: string) {
  if (!UUID.test(String(id))) throw new ToolError(`That is not a ${what} id. Look it up with a read tool first.`);
  const [row] = await db.select().from(table).where(eq(table.id, id));
  if (!row) throw new ToolError(`That ${what} does not exist any more.`);
  return row;
}
export const findTask = (id: string) => findById(tasks, id, "task");
export const findDeal = (id: string) => findById(deals, id, "deal");
export const findBooking = (id: string) => findById(bookings, id, "booking");
export const findThread = (id: string) => findById(threads, id, "thread");
export const limitOf = (v: any, fallback = 20, max = 100) =>
  Math.min(max, Math.max(1, Math.floor(Number(v ?? fallback)) || fallback));
