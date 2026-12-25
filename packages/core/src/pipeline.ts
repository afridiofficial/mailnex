// Pipeline writes shared by the API and the agent, so "won" means the same
// thing whoever clicks it.
import { and, eq } from "drizzle-orm";
import { db, deals, enrollments, leads, suppressions } from "@ces/db";
import { normalizeEmail } from "@ces/shared";

/** A client must NEVER get another cold email: person + company domain
 *  suppressed, sequences finished, in the same call that marks the win. */
export async function markDealWon(dealId: string) {
  const [before] = await db.select().from(deals).where(eq(deals.id, dealId));
  if (!before) throw new Error("Deal not found.");
  const [deal] = await db.update(deals).set({ stage: "won" }).where(eq(deals.id, dealId)).returning();
  let clientSuppression: any = null;
  if (deal.leadId) { // idempotent: re-marking a win re-asserts the suppression, never removes it
    const [lead] = await db.select().from(leads).where(eq(leads.id, deal.leadId));
    if (lead) {
      await db.insert(suppressions).values({ email: normalizeEmail(lead.email), reason: "client",
        note: "Won deal — client, never cold-email again" }).onConflictDoNothing();
      const domain = lead.email.split("@")[1];
      if (domain && !/gmail|outlook|yahoo|hotmail|icloud/.test(domain))
        await db.insert(suppressions).values({ domain, reason: "client", note: "Won deal — client domain" }).onConflictDoNothing();
      await db.update(leads).set({ status: "client" }).where(eq(leads.id, lead.id));
      await db.update(enrollments).set({ status: "finished" })
        .where(and(eq(enrollments.leadId, lead.id), eq(enrollments.status, "active")));
      clientSuppression = { email: lead.email, domain,
        note: "Client suppressed from all cold email (person + company domain), sequences finished." };
    }
  }
  return { deal, previous: before.stage, clientSuppression };
}
