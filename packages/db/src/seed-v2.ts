// Clean realistic DEMO seed v2 (Wave 7). Fictional .test brands, simulated
// replies, demo-labelled money — a believable first run without smoke-test
// residue, and without pretending any of it is real performance.
// Run through scripts/demo-seed-v2.sh (backup first, --confirm required).
// the owner facts: example.com positioning + the approved offer sheet (12 Dec 2026).
import crypto from "node:crypto";
import { sql } from "drizzle-orm";
import { audits, availabilityRules, bookings, campaigns, carePlans, clients, companies, db, deals,
  domains, drafts, enrollments, events, invoices, leadLists, leads, mailboxes, manualTouches,
  meetingTypes, messages, notifications, offers, ownerProfile, pool, projects, savedSegments,
  sequenceSteps, suppressions, tasks, threads, verifications, ensureApprovedOffers, offerSnapshotOf } from "./index.ts";

const [tables]: any = await pool.query("select table_name as t from information_schema.tables where table_schema=database() and table_name <> 'app_locks'");
await pool.query("set foreign_key_checks=0");
for (const r of tables) await pool.query("truncate table `"+r.t+"`");
await pool.query("set foreign_key_checks=1");

await db.insert(ownerProfile).values({ id: 1, name: "MailNex Owner", website: "example.com",
  headline: "Web developer, digital marketing professional and e-commerce specialist for fashion, beauty and lifestyle brands",
  services: ["Next.js/React", "Shopify/WooCommerce", "Server-side Meta CAPI / GA4 / GTM tracking", "CRO", "Meta/Google performance marketing"],
  signature: "MailNex Owner\nexample.com", targetNiche: "Shopify fashion & beauty brands",
  targetCountries: ["US", "GB"], dailySendCap: 50, automationMode: "autopilot", paused: false, approvalRequired: false });
const approved = await ensureApprovedOffers("seed-v2");
const primary = approved["shopify-tracking-conversion-fix-7-days"];
const [d1] = await db.insert(domains).values({ domain: "outreach-demo.test", spfOk: true, dkimOk: true, dmarcOk: true, mxOk: true, healthScore: 80 }).returning();
const boxes = await db.insert(mailboxes).values([
  { domainId: d1.id, email: "owner@outreach-demo.test", displayName: "MailNex Owner", provider: "local-mailpit", status: "healthy", dailyCap: 15 },
  { domainId: d1.id, email: "hello@outreach-demo.test", displayName: "MailNex Owner", provider: "local-mailpit", status: "warming", dailyCap: 10 },
]).returning();

const BRANDS: [string, string, string, string, number, string][] = [
  ["Demo Velvet Fashion", "velvet-fashion.test", "fashion", "US", 88, "Sara"],
  ["Demo Glow Beauty", "glow-beauty.test", "beauty", "US", 84, "Lena"],
  ["Demo Linen Co", "linen-co.test", "lifestyle", "GB", 76, "Maya"],
  ["Demo Silk Road", "silk-road.test", "fashion", "US", 71, "Noor"],
  ["Demo Pure Skin", "pure-skin.test", "beauty", "GB", 90, "Elena"],
  ["Demo Atelier North", "atelier-north.test", "fashion", "US", 65, "Jonas"],
  ["Demo Amber Jewellery", "amber-jewellery.test", "jewellery", "GB", 79, "Priya"],
  ["Demo Casa Textiles", "casa-textiles.test", "lifestyle", "US", 62, "Marco"],
  ["Demo Bloom Skincare", "bloom-skincare.test", "beauty", "US", 82, "Aisha"],
  ["Demo Northwind Apparel", "northwind-apparel.test", "fashion", "US", 58, "Tom"],
  ["Demo Petal Fragrance", "petal-fragrance.test", "beauty", "GB", 74, "Ines"],
  ["Demo Harbor Swim", "harbor-swim.test", "fashion", "US", 68, "Kate"],
];
const obs = (capi: boolean, reviews: boolean) => [
  { id: "platform.shopify", label: "Shopify storefront", observed: true, confidence: 0.95, evidence: "DEMO fixture: cdn.shopify.com in source" },
  { id: "tracking.meta.pixel", label: "Meta pixel", observed: true, confidence: 0.9, evidence: "DEMO fixture: fbq init" },
  { id: "tracking.ga4", label: "GA4", observed: true, confidence: 0.85, evidence: "DEMO fixture: gtag config" },
  { id: "tracking.server_side", label: "Server-side / CAPI signs", observed: capi, confidence: capi ? 0.8 : 0.55, evidence: capi ? "DEMO fixture: event_id seen" : "DEMO fixture: no event_id/CAPI signs in source (could be hidden)" },
  { id: "cro.reviews", label: "Reviews app", observed: reviews, confidence: 0.7, evidence: "DEMO fixture" },
  { id: "cro.email_capture", label: "Email capture", observed: true, confidence: 0.8, evidence: "DEMO fixture: newsletter form" },
];
const leadRows: any[] = [], companyRows: any[] = [];
for (const [i, [name, domain, industry, country, score, first]] of BRANDS.entries()) {
  const [c] = await db.insert(companies).values({ name, domain, platform: "shopify", industry, country,
    signals: { demo: true } }).returning(); companyRows.push(c);
  const capi = i % 4 === 3, reviews = i % 3 !== 0;
  const pains = [!capi && "I could not observe server-side CAPI / event deduplication signs in the public page source (demo fixture).",
    !reviews && "I could not observe a reviews app on product pages (demo fixture).",
    "Mobile product pages look heavy in source — many scripts before content (demo fixture)."].filter(Boolean) as string[];
  await db.insert(audits).values({ companyId: c.id, status: "demo_fixture_complete",
    findings: { demo: true, demoFixture: true, url: `https://${domain}/`, platform: "shopify",
      observations: obs(capi, reviews), painPoints: pains,
      painPointIds: pains.map((_, j) => ["pp.server_side", "pp.reviews", "pp.speed"][j]),
      confidence: 0.72, speed: { htmlBytes: 240000 + i * 9000, scripts: 34 + i, images: 28, score: 58 + (score % 18) } },
    painPoints: pains });
  const [l] = await db.insert(leads).values({ companyId: c.id, email: `${first.toLowerCase()}@${domain}`,
    firstName: first, title: "Founder", country, source: "demo-seed-v2", legalBasis: "demo_only",
    status: i < 8 ? "verified" : "new", icpScore: score, listTag: "DEMO starter list",
    timezone: country === "GB" ? "Europe/London" : "America/New_York", tags: ["demo"] }).returning();
  leadRows.push(l);
  if (i < 9) await db.insert(verifications).values({ leadId: l.id, provider: "mock",
    status: i === 8 ? "catch_all" : "valid", detail: { demo: true, note: "Mock verification — demo only." } });
}
await db.insert(leadLists).values({ name: "DEMO starter list", filename: "demo-seed-v2", source: "demo_seed",
  rowsTotal: 12, rowsInserted: 12, rowsSkipped: 0, rowsInvalid: 0 });
await db.insert(savedSegments).values({ name: "DEMO US/GB score 70+", description: "Starter segment from the demo seed.",
  criteria: { countries: ["US", "GB"], minScore: 70 } });
await db.insert(suppressions).values([
  { email: "never@blocked.test", reason: "manual", note: "demo suppression" },
  { domain: "competitor-demo.test", reason: "competitor", note: "demo" }]);

const [camp] = await db.insert(campaigns).values({ offerId: primary.id, offerVersion: primary.version, offerSnapshot: offerSnapshotOf(primary), name: "DEMO — Shopify tracking audit",
  offer: primary.tagline, icp: "Shopify fashion/beauty, running Meta ads", status: "draft", dailyCap: 30,
  segment: { countries: ["US", "GB"], minScore: 70 }, sendWindow: { days: [1, 2, 3, 4, 5], startHour: 9, endHour: 16, timezoneMode: "prospect_local" },
  pilotSize: 40, isPilot: true }).returning();
const STEPS = [
  [1, 0, "The finding", "{{company}} — purchase events",
    "Hi {{firstName}},\n\n{{observation}}\n\nWant the short breakdown of what I observed and what I would check first?\n\n{{signature}}\n\nNot relevant? Reply \"stop\" and I won't email you again."],
  [2, 3, "The cost", "Re: {{company}} — purchase events",
    "Hi {{firstName}},\n\nConcretely: browser and server events side by side, deduplication confirmed, numbers verified against real orders. If they already agree, I will tell you and stop.\n\nWorth a look?\n\n{{signature}}"],
  [3, 7, "The teardown", "recorded this for {{company}}",
    "Hi {{firstName}},\n\nHappy to put the findings on one private page — including what I could not observe.\n\nWant the link?\n\n{{signature}}"],
  [4, 14, "The close", "should I close this?",
    "Hi {{firstName}},\n\nLast one from me. If timing is wrong, that is a perfectly good answer.\n\nThanks for reading.\n\n{{signature}}"],
] as const;
for (const [stepNumber, delayDays, angle, subject, body] of STEPS)
  await db.insert(sequenceSteps).values({ campaignId: camp.id, stepNumber, delayDays, angle, subject, body });
for (const l of leadRows.slice(0, 3))
  await db.insert(drafts).values({ leadId: l.id, campaignId: camp.id, kind: "cold_email",
    subject: `${companyRows[leadRows.indexOf(l)].name}: one tracking thing I noticed`,
    body: `Hi ${l.firstName},\n\n[DEMO DRAFT] I could not observe server-side CAPI signs in the public page source — consent or a tag manager can hide them, so this is a check, not a claim.\n\nWant the short breakdown?\n\nMailNex Owner\nexample.com\n\nNot relevant? Reply "stop" and I won't email you again.`,
    status: "pending_approval", confidence: 82, claimTrace: ["tracking.server_side"], stepNumber: 1 });

// One simulated thread + booking + pipeline, labelled everywhere.
const [thread] = await db.insert(threads).values({ leadId: leadRows[1].id,
  subject: "Re: Demo Glow Beauty: one tracking thing I noticed", classification: "asks_for_findings" }).returning();
await db.insert(messages).values([
  { threadId: thread.id, mailboxId: boxes[0].id, direction: "outbound", fromEmail: boxes[0].email,
    toEmail: leadRows[1].email, subject: thread.subject!, kind: "cold", leadId: leadRows[1].id,
    campaignId: camp.id, step: 1, status: "sent_local_mailpit", sentAt: new Date(Date.now() - 2 * 86400e3),
    bodyText: "[DEMO] Simulated first email in local Mailpit. No real email exists.", idempotencyKey: "seed-v2-cold-1" },
  { threadId: thread.id, direction: "inbound", fromEmail: leadRows[1].email, toEmail: boxes[0].email,
    subject: thread.subject!, kind: "reply", leadId: leadRows[1].id, status: "received_demo",
    bodyText: "[DEMO SIMULATED REPLY] Interesting — send the breakdown please.", idempotencyKey: "seed-v2-reply-1" },
]);
await db.insert(enrollments).values({ campaignId: camp.id, leadId: leadRows[1].id, mailboxId: boxes[0].id,
  status: "replied", currentStep: 2, lastSentAt: new Date(Date.now() - 2 * 86400e3) });
const [mt] = await db.insert(meetingTypes).values([
  { slug: "discovery", name: "20-Minute Tracking Review", offerId: primary.id, description: primary.bookingSub, durationMinutes: 20, bufferMinutes: 10, minimumNoticeHours: 12, maxPerDay: 4 },
  { slug: "audit-review", name: "30-min Shopify audit review", durationMinutes: 30, bufferMinutes: 15, minimumNoticeHours: 12, maxPerDay: 3 },
]).returning();
for (const d of [0, 1, 2, 3, 4])
  await db.insert(availabilityRules).values([{ weekday: d, startTime: "10:00", endTime: "18:00" },
    { weekday: d, startTime: "20:00", endTime: "23:00" }]);
const start = new Date(Date.now() + 3 * 86400e3); start.setUTCHours(15, 0, 0, 0);
await db.insert(bookings).values({ meetingTypeId: mt.id, leadId: leadRows[1].id, campaignId: camp.id,
  name: "Lena (DEMO)", email: leadRows[1].email, timezone: "America/New_York", startsAt: start,
  endsAt: new Date(+start + 20 * 60000), status: "confirmed",
  manageToken: crypto.createHash("sha256").update(`demo-seed-v2-${Date.now().toString(36)}-not-a-real-booking`).digest("hex"), notes: "DEMO booking from seed v2." });
await db.insert(deals).values([
  { leadId: leadRows[1].id, stage: "call_booked", valueUsd: "0", notes: "DEMO pipeline row. Value 0 until the owner confirms pricing." },
  { leadId: leadRows[4].id, stage: "replied", valueUsd: "0", notes: "DEMO pipeline row." }]);
await db.insert(tasks).values({ leadId: leadRows[1].id, title: "DEMO: prepare call brief for Lena", dueAt: start });
await db.insert(manualTouches).values({ leadId: leadRows[0].id, channel: "loom",
  title: "DEMO: record 75-second Loom for Demo Velvet Fashion",
  template: "Generate the claim-traced script in MailNex, record it yourself.",
  dueAt: new Date(Date.now() + 86400e3), remindAt: new Date(Date.now() + 86400e3) });

// One clearly-demo client so Clients/Money screens are not empty theatre.
const [client] = await db.insert(clients).values({ name: "Demo Client (fictional)", companyName: "DEMO Studio",
  email: "client@demo-studio.test", status: "active", startedAt: new Date(),
  notes: "Fictional seed client. Delete or ignore — not a real client, not proof." }).returning();
const [project] = await db.insert(projects).values({ clientId: client.id, name: "DEMO tracking fix",
  status: "active", startedAt: new Date(), dueAt: new Date(Date.now() + 14 * 86400e3),
  deliverables: [
    { id: "d1", label: "Access confirmed (store, GTM, GA4, Meta)", done: true, doneAt: new Date().toISOString() },
    { id: "d2", label: "Baseline: browser vs server events, real orders", done: false },
    { id: "d3", label: "Server-side events + deduplication", done: false },
    { id: "d4", label: "Verified against real orders with the client", done: false },
    { id: "d5", label: "Handover note", done: false }] }).returning();
await db.insert(invoices).values({ clientId: client.id, projectId: project.id, number: "DEMO-001",
  status: "draft", currency: "USD",
  items: [{ label: "DEMO line — not the owner's price, edit or delete", quantity: 1, unitCents: 0, lineCents: 0 }],
  notes: "Draft demo invoice at zero on purpose: MailNex never invents an amount." });
await db.insert(carePlans).values({ clientId: client.id, name: "DEMO care plan", amountCents: 0,
  notes: "Zero until the owner sets a real amount." });
await db.insert(notifications).values({ kind: "system", title: "Clean demo seed v2 loaded",
  body: "12 fictional .test brands, one simulated reply and booking, zero real email. External sending is off." });
await db.insert(events).values({ type: "seed.v2_completed", data: { demo: true, leads: leadRows.length } });
console.log(`seed v2: MailNex Owner, ${leadRows.length} fictional .test brands, 1 draft campaign, 1 simulated thread/booking, 1 fictional client at $0. External sending OFF.`);
await pool.end();
