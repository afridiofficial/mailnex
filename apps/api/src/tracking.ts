// Tracking routes: the public pixel/click endpoints, the authenticated
// stats + toggles, a demo test send, and inbox read flags.
//
// Public endpoints are deliberately boring: the pixel ALWAYS returns the
// same 1x1 GIF (bad token, unknown message, suppressed person — identical
// response, nothing recorded for a bad token, no information leak), and
// the click endpoint resolves its destination server-side from an
// allowlist. No query parameter is ever read as a URL, so this cannot be
// used as an open redirector (unit + smoke tested). A suppressed person's
// old pixel still loads — responding is not resurrecting; nothing is
// re-enrolled, un-suppressed or emailed because an image was fetched.
import crypto from "node:crypto";
import { z } from "zod";
import { and, desc, eq, isNull } from "drizzle-orm";
import { audits, campaigns, db, leads, messages, publicTokens, threads } from "@ces/db";
import { config, normalizeEmail, QUEUES } from "@ces/shared";
import { PIXEL_GIF, clickDestination, getSettings, hasAppSecret, loadTrackingStats, logAction,
  makeTrackingToken, queues, recordTrackingEvent, saveSettings, trackingBaseUrl,
  verifyTrackingToken, webBaseUrl, clientIp } from "@ces/core";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

// Simple in-memory limiter: tracking is the one unauthenticated write, so a
// loop fetching a pixel must not be able to fill the table. Per IP+token,
// 30/minute, and a refused pixel still returns the GIF.
const hits = new Map<string, { n: number; reset: number }>();
export function trackingRateOk(key: string, limit = 30, now = Date.now()): boolean {
  let h = hits.get(key);
  if (!h || h.reset < now) { h = { n: 0, reset: now + 60_000 }; hits.set(key, h); }
  if (hits.size > 5000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  return ++h.n <= limit;
}
// req.ip already honours trustProxy; CF-Connecting-IP is opt-in (deploy-config.ts).
const ua = (req: any) => String(req.headers["user-agent"] ?? "") || null;

export async function registerTracking(app: any) {
  app.get("/t/o/:token", async (req: any, reply: any) => {
    reply.header("content-type", "image/gif").header("cache-control", "no-store, no-cache, must-revalidate, private")
      .header("pragma", "no-cache").header("expires", "0");
    try {
      const payload = hasAppSecret() ? verifyTrackingToken(String(req.params.token)) : null;
      if (payload?.t === "open" && trackingRateOk(`${clientIp(req)}.${payload.m}`)) {
        const [m] = await db.select().from(messages).where(eq(messages.id, payload.m));
        if (m?.trackOpens) await recordTrackingEvent({ type: "open", message: m, userAgent: ua(req), ip: clientIp(req) });
      }
    } catch { /* a pixel must never 500 into someone's inbox */ }
    return reply.send(PIXEL_GIF);
  });

  app.get("/t/c/:token", async (req: any, reply: any) => {
    const settings = (await getSettings()).tracking;
    const bases = { webBaseUrl: webBaseUrl(settings), siteUrl: settings.siteUrl };
    const payload = hasAppSecret() ? verifyTrackingToken(String(req.params.token)) : null;
    // Bad/expired token: a plain 404 page, no redirect anywhere. req.query
    // is never consulted — ?url=, ?next=, ?redirect= all do nothing.
    if (!payload || payload.t !== "click" || !payload.l)
      return reply.code(404).header("content-type", "text/html; charset=utf-8")
        .send("<!doctype html><title>Link not available</title><p style=\"font-family:sans-serif\">This link is not available. You can reach MailNex Owner at example.com.</p>");
    const [m] = await db.select().from(messages).where(eq(messages.id, payload.m));
    if (!m) return reply.code(404).header("content-type", "text/html; charset=utf-8")
      .send("<!doctype html><title>Link not available</title><p style=\"font-family:sans-serif\">This link is not available.</p>");
    if (trackingRateOk(`${clientIp(req)}.${payload.m}.${payload.l}`))
      await recordTrackingEvent({ type: "click", message: m, linkKind: payload.l, userAgent: ua(req), ip: clientIp(req) }).catch(() => {});
    // Audit: mint a FRESH private token per click, so no audit token is ever
    // stored in a message body or a tracking URL.
    let fresh: string | null = null;
    if (payload.l === "audit" && m.leadId) {
      const [lead] = await db.select().from(leads).where(eq(leads.id, m.leadId));
      const [audit] = lead?.companyId ? await db.select().from(audits)
        .where(eq(audits.companyId, lead.companyId)).orderBy(desc(audits.createdAt)).limit(1) : [undefined];
      if (audit) {
        fresh = crypto.randomBytes(24).toString("base64url");
        await db.insert(publicTokens).values({ kind: "audit", tokenHash: sha(fresh), auditId: audit.id,
          companyId: audit.companyId, leadId: m.leadId, expiresAt: new Date(Date.now() + 30 * 86400e3) });
      }
    }
    const destination = clickDestination(payload.l, bases, fresh, String(req.params.token));
    if (!destination) return reply.code(410).header("content-type", "text/html; charset=utf-8")
      .send("<!doctype html><title>Findings not available</title><p style=\"font-family:sans-serif\">Those findings are not available any more. Reply to the email and the owner will send them again.</p>");
    return reply.code(302).header("cache-control", "no-store").header("location", destination).send();
  });

  // ---- authenticated --------------------------------------------------------
  app.get("/api/analytics/tracking", async (req: any) => {
    const days = Math.min(365, Math.max(1, Number(req.query?.days ?? 30) || 30));
    const settings = (await getSettings()).tracking;
    return { ...(await loadTrackingStats({ days })),
      config: { ...settings, effectiveTrackingBaseUrl: trackingBaseUrl(settings),
        effectiveWebBaseUrl: webBaseUrl(settings), appSecretSet: hasAppSecret(),
        customDomainNote: "Optional but recommended before real volume: point a subdomain you own (e.g. t.your-outreach-domain.com) at this app with a CNAME, serve it over HTTPS, and set it here. Tracking on the sending domain's own subdomain looks better to filters than a shared host. Code cannot create DNS for you." } };
  });

  app.patch("/api/campaigns/:id/tracking", async (req: any, reply: any) => {
    if (!UUID.test(String(req.params.id))) return reply.code(400).send({ error: "That is not a campaign id." });
    const b = z.object({ trackOpens: z.boolean().optional(), trackClicks: z.boolean().optional() }).safeParse(req.body);
    if (!b.success || !Object.keys(b.data).length) return reply.code(400).send({ error: "Send trackOpens and/or trackClicks." });
    if ((b.data.trackOpens || b.data.trackClicks) && !hasAppSecret())
      return reply.code(400).send({ error: "Set APP_SECRET (32+ characters) in the private .env first — tracking tokens are signed with it, and unsigned tokens would let anyone forge opens." });
    const [before] = await db.select().from(campaigns).where(eq(campaigns.id, req.params.id));
    if (!before) return reply.code(404).send({ error: "Campaign not found." });
    const [c] = await db.update(campaigns).set(b.data).where(eq(campaigns.id, before.id)).returning();
    await logAction("campaign.tracking_changed", { campaignId: c.id, name: c.name,
      previous: { trackOpens: before.trackOpens, trackClicks: before.trackClicks },
      trackOpens: c.trackOpens, trackClicks: c.trackClicks }, "owner");
    return { campaign: c,
      note: "Applies to sends from now on — each message snapshots the setting, so rates only ever divide by sends that could be measured. Tracking adds a simple HTML part; plain text still goes, replies and booking mail are never tracked." };
  });

  app.get("/api/settings/tracking", async () => {
    const s = (await getSettings()).tracking;
    return { tracking: s, effectiveTrackingBaseUrl: trackingBaseUrl(s), effectiveWebBaseUrl: webBaseUrl(s),
      appSecretSet: hasAppSecret(),
      note: "Defaults apply to NEW campaigns only. Off is the shipped default: plain text, no pixel, replies as the scoreboard." };
  });
  app.put("/api/settings/tracking", async (req: any, reply: any) => {
    const url = z.string().max(500).refine((v) => !v || /^https?:\/\/[^\s]+$/.test(v), "a full http(s) URL or empty");
    const b = z.object({ defaultTrackOpens: z.boolean().optional(), defaultTrackClicks: z.boolean().optional(),
      trackingBaseUrl: url.optional(), webBaseUrl: url.optional(), siteUrl: url.optional() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Check the tracking settings — URLs must be full http(s) URLs or empty." });
    const next = await saveSettings({ tracking: b.data });
    await logAction("settings.tracking_updated", { fields: Object.keys(b.data) }, "owner");
    return { tracking: next.tracking, effectiveTrackingBaseUrl: trackingBaseUrl(next.tracking) };
  });

  /** Prove the pixel in Mailpit without touching a prospect. Demo only,
   *  .test only, through the same gated sender, kind='test' so it can never
   *  enter a prospect rate. Returns the test URLs to the logged-in owner. */
  app.post("/api/campaigns/:id/test-send", async (req: any, reply: any) => {
    if (config.sendingMode !== "demo")
      return reply.code(400).send({ error: "Test sends are demo-only for now. In pilot, send yourself a seed email through the pilot checklist instead." });
    if (!UUID.test(String(req.params.id))) return reply.code(400).send({ error: "That is not a campaign id." });
    const [camp] = await db.select().from(campaigns).where(eq(campaigns.id, req.params.id));
    if (!camp) return reply.code(404).send({ error: "Campaign not found." });
    const to = normalizeEmail(String(req.body?.to ?? "tracking-test@velvet-fashion.test"));
    if (!/(\.test|example\.com|localhost)$/.test(to.split("@")[1] ?? ""))
      return reply.code(400).send({ error: "Demo test sends go to .test / example.com / localhost only." });
    const settings = (await getSettings()).tracking;
    const key = `tracking-test-${camp.id}-${Date.now()}`;
    const text = ["Hi there, this is a MailNex tracking test for the campaign below.",
      `Campaign: ${camp.name}`, `Pick a time: ${webBaseUrl(settings)}/book`,
      `More about the owner: ${settings.siteUrl}`,
      "Open it in Mailpit, load the images, click a link — then look at Analytics. Test sends are counted separately and never enter a prospect rate.",
      "- MailNex Owner, example.com"].join("\n\n");
    await queues()[QUEUES.sender].add("tracking-test", { demo: true, to, kind: "test",
      campaignId: camp.id, leadId: req.body?.leadId, approved: true, confidence: 0.9, lintClean: true,
      subject: `[TEST] ${camp.name} — tracking check`, text, idempotencyKey: key });
    let message: any = null;
    for (let i = 0; i < 40 && !message; i++) {
      await new Promise((r) => setTimeout(r, 250));
      [message] = await db.select().from(messages).where(eq(messages.idempotencyKey, key));
    }
    if (!message) return { queued: true, idempotencyKey: key,
      note: "Queued through the gated sender; the worker has not written it yet (paused, or worker down). Check Today for a blocked reason." };
    const base = trackingBaseUrl(settings);
    return { queued: true, messageId: message.id, kind: message.kind, to,
      trackOpens: message.trackOpens, trackClicks: message.trackClicks,
      pixelUrl: message.trackOpens ? `${base}/t/o/${makeTrackingToken({ m: message.id, t: "open" })}` : null,
      clickUrls: message.trackClicks ? Object.fromEntries((["booking", "site", "audit"] as const)
        .map((l) => [l, `${base}/t/c/${makeTrackingToken({ m: message.id, t: "click", l })}`])) : null,
      mailpit: process.env.MAILPIT_HTTP ?? "http://127.0.0.1:58025",
      note: camp.trackOpens || camp.trackClicks
        ? "In Mailpit with an HTML part. Loading the pixel inside 10 seconds counts as too_fast — that is the classifier working, not a bug."
        : "This campaign has tracking OFF, so the test went plain text with no pixel. Switch tracking on and test again." };
  });

  // ---- inbox read flags (unread stops being null) ---------------------------
  app.post("/api/inbox/:id/read", async (req: any, reply: any) => {
    if (!UUID.test(String(req.params.id))) return reply.code(400).send({ error: "That is not a thread id." });
    const [t] = await db.select().from(threads).where(eq(threads.id, req.params.id));
    if (!t) return reply.code(404).send({ error: "Thread not found." });
    const read = req.body?.read !== false;
    const rows = await db.update(messages).set({ readAt: read ? new Date() : null })
      .where(and(eq(messages.threadId, t.id), eq(messages.direction, "inbound"))).returning({ id: messages.id });
    return { threadId: t.id, read, messages: rows.length };
  });
  app.post("/api/inbox/messages/:id/read", async (req: any, reply: any) => {
    if (!UUID.test(String(req.params.id))) return reply.code(400).send({ error: "That is not a message id." });
    const [m] = await db.update(messages).set({ readAt: req.body?.read === false ? null : new Date() })
      .where(eq(messages.id, req.params.id)).returning({ id: messages.id, readAt: messages.readAt });
    return m ?? reply.code(404).send({ error: "Message not found." });
  });
  app.post("/api/inbox/read-all", async () => {
    const rows = await db.update(messages).set({ readAt: new Date() })
      .where(and(eq(messages.direction, "inbound"), isNull(messages.readAt))).returning({ id: messages.id });
    return { read: rows.length };
  });
}
