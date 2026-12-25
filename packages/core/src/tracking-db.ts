// DB side of tracking: record one event, load the stats inputs. The math
// itself is pure in tracking.ts so it is unit-tested without Postgres.
import { desc, eq } from "drizzle-orm";
import { campaigns, db, mailboxes, messages, trackingEvents } from "@ces/db";
import { config } from "@ces/shared";
import { classifyEvent, hashIp, trackingStats, type TrackingType } from "./tracking.ts";

export async function recordTrackingEvent(input: { type: TrackingType;
  message?: { id: string; leadId?: string | null; campaignId?: string | null; enrollmentId?: string | null;
    step?: number | null; sentAt?: Date | null; createdAt?: Date } | null;
  leadId?: string | null; campaignId?: string | null; linkKind?: string | null;
  userAgent?: string | null; ip?: string | null; headers?: Record<string, string | undefined> }) {
  const m = input.message ?? null;
  const judged = classifyEvent({ userAgent: input.userAgent, sentAt: m?.sentAt ?? m?.createdAt ?? null,
    headers: input.headers });
  const [row] = await db.insert(trackingEvents).values({
    type: input.type, messageId: m?.id ?? null, leadId: input.leadId ?? m?.leadId ?? null,
    campaignId: input.campaignId ?? m?.campaignId ?? null, enrollmentId: m?.enrollmentId ?? null,
    step: m?.step ?? null, linkKind: input.linkKind ?? null, uaClass: judged.uaClass,
    userAgent: String(input.userAgent ?? "").slice(0, 300) || null,
    ipHash: hashIp(input.ip), classification: judged.classification,
    demo: config.sendingMode === "demo",
  }).returning();
  return { event: row, ...judged };
}

export async function loadTrackingStats(opts: { days?: number; recentLimit?: number } = {}) {
  const days = Math.min(365, Math.max(1, Math.floor(opts.days ?? 30)));
  const [msgRows, eventRows, campRows, boxRows] = await Promise.all([
    db.select({ id: messages.id, kind: messages.kind, campaignId: messages.campaignId, step: messages.step,
      mailboxId: messages.mailboxId, trackOpens: messages.trackOpens, trackClicks: messages.trackClicks,
      sentAt: messages.sentAt, createdAt: messages.createdAt, direction: messages.direction })
      .from(messages),
    db.select().from(trackingEvents).orderBy(desc(trackingEvents.createdAt)).limit(20000),
    db.select({ id: campaigns.id, name: campaigns.name, status: campaigns.status,
      trackOpens: campaigns.trackOpens, trackClicks: campaigns.trackClicks }).from(campaigns),
    db.select({ id: mailboxes.id, email: mailboxes.email }).from(mailboxes),
  ]);
  const stats = trackingStats({ messages: msgRows.filter((m) => m.direction === "outbound"),
    events: eventRows, campaigns: campRows, mailboxes: boxRows, days, demo: config.sendingMode === "demo" });
  const campName = new Map(campRows.map((c) => [c.id, c.name]));
  return { ...stats,
    campaigns: campRows,
    recentEvents: eventRows.slice(0, opts.recentLimit ?? 30).map((e) => ({
      id: e.id, type: e.type, at: e.createdAt, classification: e.classification, uaClass: e.uaClass,
      linkKind: e.linkKind, step: e.step, campaignId: e.campaignId,
      campaignName: e.campaignId ? campName.get(e.campaignId) ?? null : null,
      leadId: e.leadId, messageId: e.messageId, demo: e.demo })), // ipHash/UA stay in the DB
  };
}
export const trackingEventsForLead = (leadId: string) =>
  db.select().from(trackingEvents).where(eq(trackingEvents.leadId, leadId))
    .orderBy(desc(trackingEvents.createdAt)).limit(100);
