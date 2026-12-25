// Wave 7 unit tests: presets/memory signatures, fuzzy dedupe, list health
// formula, copy analysis, invoice cents, API-key hashing/scopes, webhook
// HMAC, audit diff, help markdown, Loom claim trace, seeds honesty.
import test from "node:test";
import assert from "node:assert/strict";
import { COPY_SEEDS, analyseCopy, auditCardSvg, auditDiff, detectPreset, enrichmentFromAudit,
  fuzzyDedupe, googleSheetCsvUrl, hashApiKey, headerSignature, invoiceTotals, isFreeMail,
  isRoleEmail, listHealth, loomScript, newApiKey, nextInvoiceNumber, outboundUrlVerdict,
  parseHelpMarkdown, personalisationScore, presetMapping, readingLevel, scopeAllows,
  searchHelp, similarity, subjectTest, verifyWebhookSignature, webhookBackoffMs,
  webhookSignature } from "../packages/core/src/wave7-pure.ts";

test("presets recognise Apollo/Hunter/Clay/Instantly header shapes, generic otherwise", () => {
  const apollo = ["First Name", "Last Name", "Title", "Company Name", "Email", "Email Status", "Person Linkedin Url", "Website", "Country"];
  assert.equal(detectPreset(apollo).preset.id, "apollo");
  const m = presetMapping(apollo);
  assert.equal(m.mapping.email, "Email"); assert.equal(m.mapping.company, "Company Name");
  assert.ok(m.unmapped.includes("Person Linkedin Url"), "extra columns kept, not dropped");
  assert.equal(detectPreset(["Email address", "First name", "Confidence score", "Number of sources", "Domain"]).preset.id, "hunter");
  assert.equal(detectPreset(["Name", "Work Email", "Company Domain", "Find Work Email", "Industry"]).preset.id, "clay");
  assert.equal(detectPreset(["Email", "First Name", "Personalization", "Campaign Name", "Lead Status"]).preset.id, "instantly");
  assert.equal(detectPreset(["Email", "Brand", "Notes"]).preset.id, "generic");
});

test("mapping memory: signature ignores column order, remembered beats preset, explicit beats all", () => {
  const a = ["Email", "Brand", "Country"], b = ["Country", "Email", "Brand"];
  assert.equal(headerSignature(a), headerSignature(b));
  const headers = ["Email", "Company Name", "Trading Name"];
  const r = presetMapping(headers, { remembered: { company: "Trading Name" } });
  assert.equal(r.mapping.company, "Trading Name"); assert.equal(r.rememberedApplied, true);
  const e = presetMapping(headers, { remembered: { company: "Trading Name" }, explicit: { company: "Company Name" } });
  assert.equal(e.mapping.company, "Company Name");
});

test("google sheets: docs.google.com only, gid kept, everything else refused", () => {
  const ok = googleSheetCsvUrl("https://docs.google.com/spreadsheets/d/abcDEF123_-xyz/edit#gid=42");
  assert.match(ok.url, /export\?format=csv&gid=42$/);
  for (const bad of ["https://evil.example/spreadsheets/d/abcDEF123456", "http://docs.google.com/spreadsheets/d/abcDEF123456",
    "https://docs.google.com/document/d/abcDEF123456", "https://127.0.0.1/x", "not a url"])
    assert.throws(() => googleSheetCsvUrl(bad), /docs\.google\.com|not a Google|not a spreadsheet/);
});

test("fuzzy dedupe suggests typos and same person, leaves distinct founders alone", () => {
  const rows = [
    { id: "1", email: "sara@velvet.test", firstName: "Sara", lastName: "Khan", company: "Velvet", status: "verified", score: 80 },
    { id: "2", email: "sarra@velvet.test", firstName: "Sara", lastName: "Khan", company: "Velvet", status: "new" },
    { id: "3", email: "omar@velvet.test", firstName: "Omar", lastName: "Rahim", company: "Velvet", status: "new" },
    { id: "4", email: "lena@glowbeauty.test", firstName: "Lena", company: "Glow Beauty", status: "new" },
    { id: "5", email: "lena@glow-beauty.test", firstName: "Lena", company: "Glow Beauty", status: "new" },
    { id: "6", email: "x@gmial.com", firstName: "X", status: "new" },
  ];
  const found = fuzzyDedupe(rows as any);
  assert.ok(found.some((f) => [f.keepLeadId, f.dropLeadId].sort().join() === "1,2"), JSON.stringify(found));
  assert.equal(found.find((f) => [f.keepLeadId, f.dropLeadId].includes("1"))!.keepLeadId, "1", "richer record kept");
  assert.ok(!found.some((f) => [f.keepLeadId, f.dropLeadId].includes("3")), "Omar is a different person");
  assert.ok(found.every((f) => f.reasons.length && f.score <= 97), "reasons always, never certainty");
  assert.ok(similarity("velvet", "velvet") === 1 && similarity("sara", "omar") < 0.6);
});

test("list health: transparent penalties, catch-all unmeasured until verified", () => {
  const clean = listHealth({ total: 100, counts: { valid: 100, invalid: 0, duplicateInFile: 0, alreadyKnown: 0, suppressed: 0 },
    emails: Array.from({ length: 100 }, (_, i) => `founder${i}@brand${i}.test`), withName: 100 });
  assert.equal(clean.score, 100); assert.equal(clean.counts.catchAll, null);
  assert.match(clean.catchAllNote, /NOT measured/); assert.match(clean.formula, /not inbox placement/);
  const dirty = listHealth({ total: 100, counts: { valid: 60, invalid: 25, duplicateInFile: 10, alreadyKnown: 0, suppressed: 5 },
    emails: [...Array.from({ length: 30 }, (_, i) => `info@b${i}.test`),
      ...Array.from({ length: 30 }, (_, i) => `person${i}@gmail.com`)], withName: 10,
    verified: { catch_all: 20, invalid: 5 } });
  assert.ok(dirty.score! < 50, String(dirty.score));
  assert.match(dirty.verdict, /Do not send|Risky/);
  assert.ok(dirty.penalties.some((p) => /catch-all/.test(p.label)));
  assert.equal(listHealth({ total: 0, counts: { valid: 0, invalid: 0, duplicateInFile: 0, alreadyKnown: 0, suppressed: 0 }, emails: [] }).score, null);
  assert.ok(isRoleEmail("hello@x.test") && !isRoleEmail("sara@x.test") && isFreeMail("a@gmail.com"));
});

test("copy analysis: reading, subject, personalisation, spam, no forecast", () => {
  const good = analyseCopy({ subject: "{{company}}: one tracking thing I noticed",
    body: "Hi {{firstName}},\n\n{{observation}}\n\nI check browser and server events side by side on the product page and checkout, then verify against real orders.\n\nWant the short breakdown?\n\n{{signature}}\n\nNot relevant? Reply \"stop\" and I won't email you again." });
  assert.ok(good.personalisation.score >= 85, JSON.stringify(good.personalisation));
  assert.ok(good.reading.words > 35 && good.subject.score >= 70);
  assert.match(good.note, /No invented reply-rate/);
  const bad = analyseCopy({ subject: "FREE URGENT ACT NOW!!! AMAZING EXCLUSIVE LIMITED TIME OFFER FOR YOU TODAY",
    body: "Click here https://bit.ly/x https://a.example https://b.example guaranteed 100% cash bonus winner!!!" });
  assert.equal(bad.sendableShape, false);
  assert.ok(bad.spam.blocks.length >= 2 && bad.subject.issues.length >= 2);
  assert.ok(readingLevel("Short clear sentences work. Founders read on phones.").flesch! >
    readingLevel("The implementation of comprehensive server-side event deduplication infrastructure necessitates meticulous configuration of heterogeneous attribution methodologies across interconnected advertising ecosystems.").flesch!);
  assert.match(subjectTest("Re: hello").issues.join(" "), /only honest/);
  assert.equal(personalisationScore({ subject: "hi", body: "buy stuff" }).score, 0);
});

test("seeded copy: approved-offer templates confirmed, rest unconfirmed, no fake proof", () => {
  // Stage 1 (12 Dec 2026): the owner approved the offer sheet, so the
  // offer_sequence/booking/price seeds are confirmed; everything else
  // stays an unconfirmed draft. The only price anywhere is the confirmed
  // $499, and only in the reply/call price snippet — never cold email.
  assert.ok(COPY_SEEDS.every((s) => s.seeded));
  const confirmed = COPY_SEEDS.filter((s) => s.confirmed);
  assert.ok(confirmed.length >= 6 && confirmed.every((s) =>
    s.category === "offer_sequence" || s.slug.startsWith("snippet-booking-approved") || s.slug === "snippet-price-approved"));
  const cold = COPY_SEEDS.filter((s) => s.category === "offer_sequence").map((s) => s.body).join("\n");
  assert.doesNotMatch(cold, /\$\d/, "no price in approved cold sequence");
  const all = COPY_SEEDS.map((s) => `${s.subject} ${s.body}`).join("\n");
  assert.doesNotMatch(all, /\d+%\s*(more|increase|lift|revenue)|clients like|testimonial/i);
  assert.match(COPY_SEEDS.find((s) => s.slug === "ai-agent-first")!.body, /\[the owner: confirm/);
  for (const cat of ["tracking", "cro", "ai_agent", "reactivation", "referral", "breakup"])
    assert.ok(COPY_SEEDS.some((s) => s.category === cat), cat);
});

test("invoice math is integer cents; discount capped; numbering per year", () => {
  const t = invoiceTotals([{ label: "Tracking fix", quantity: 1, unitCents: 99999 },
    { label: "Hours", quantity: 2.5, unitCents: 4000 }], { taxBps: 500, discountCents: 999999 });
  assert.equal(t.subtotalCents, 109999); assert.equal(t.discountCents, 109999); assert.equal(t.totalCents, 0);
  const t2 = invoiceTotals([{ label: "Fix", quantity: 1, unitCents: 100000 }], { taxBps: 750 });
  assert.equal(t2.taxCents, 7500); assert.equal(t2.totalCents, 107500);
  assert.equal(invoiceTotals([{ label: "", quantity: 1, unitCents: 5 }]).items.length, 0);
  assert.equal(nextInvoiceNumber(["INV-2026-001", "INV-2026-009", "INV-2025-040"], new Date("2026-12-11")), "INV-2026-010");
});

test("API keys: hashed, prefixed, scopes enforced by method", () => {
  const k = newApiKey();
  assert.match(k.key, /^mnx_/); assert.equal(k.keyHash, hashApiKey(k.key));
  assert.ok(!k.keyHash.includes(k.key.slice(4, 20)));
  assert.notEqual(newApiKey().key, k.key);
  assert.ok(scopeAllows(["read"], "GET") && !scopeAllows(["read"], "POST") && scopeAllows(["write"], "DELETE"));
});

test("webhook HMAC verifies, tampering fails, backoff caps, SSRF line holds", () => {
  const body = JSON.stringify({ event: "invoice_paid" });
  const sig = webhookSignature("s3cret", "1700000000", body);
  assert.ok(verifyWebhookSignature("s3cret", "1700000000", body, sig));
  assert.ok(!verifyWebhookSignature("s3cret", "1700000000", body + " ", sig));
  assert.ok(!verifyWebhookSignature("wrong", "1700000000", body, sig));
  assert.equal(webhookBackoffMs(1), 60000); assert.ok(webhookBackoffMs(20) <= 6 * 3600e3);
  assert.equal(outboundUrlVerdict("https://hooks.example.com/x").ok, true);
  for (const bad of ["http://hooks.example.com/x", "https://192.168.1.5/x", "https://x.local/y",
    "https://user:pass@hooks.example.com/x", "https://169.254.169.254/latest"])
    assert.equal(outboundUrlVerdict(bad).ok, false, bad);
  assert.equal(outboundUrlVerdict("http://127.0.0.1:9999/x", { allowLoopback: true }).loopback, true);
});

test("audit diff and enrichment keep not-observed honesty", () => {
  const before = { platform: "shopify", confidence: 0.7, painPointIds: ["pp.capi"],
    observations: [{ id: "tracking.meta.pixel", label: "Meta pixel", observed: true },
      { id: "tracking.server", label: "Server-side", observed: false, evidence: "none in source" }] };
  const after = { platform: "shopify", confidence: 0.8, painPointIds: [],
    observations: [{ id: "tracking.meta.pixel", label: "Meta pixel", observed: true },
      { id: "tracking.server", label: "Server-side", observed: true, evidence: "event_id seen", confidence: 0.8 }] };
  const d = auditDiff(before, after);
  assert.equal(d.changes[0].change, "now_observed");
  assert.deepEqual(d.painPointsResolved, ["pp.capi"]); assert.equal(d.unchanged, 1);
  assert.match(d.note, /not proof/);
  const e = enrichmentFromAudit(after, '<a href="https://instagram.com/velvet">ig</a><a href="/pages/contact">c</a>');
  assert.equal(e.platform, "shopify"); assert.match(e.socialLinks.instagram!, /instagram\.com\/velvet/);
  assert.equal(e.contactPage, true); assert.match(e.source, /no harvested emails/i);
});

test("loom script traces claims and refuses to perform without findings", () => {
  const s = loomScript({ firstName: "Sara", company: "Velvet", domain: "velvet.test",
    painPoints: ["I could not observe server-side event signs in the page source."],
    painPointIds: ["pp.server_side"], demo: true });
  assert.deepEqual(s.claimTrace, ["pp.server_side"]); assert.equal(s.ready, true);
  assert.ok(s.estimatedSeconds >= 35 && s.estimatedSeconds <= 120, String(s.estimatedSeconds));
  const none = loomScript({ company: "Velvet", painPoints: [] });
  assert.equal(none.ready, false); assert.match(none.script, /Do not send this video/);
});

test("audit card SVG escapes, labels demo, never invents findings", () => {
  const svg = auditCardSvg({ company: "Velvet <script>", findings: ["Could not observe CAPI signs & dedup"], demo: true });
  assert.match(svg, /DEMO DATA/); assert.doesNotMatch(svg, /<script>/); assert.match(svg, /&amp;/);
  assert.match(auditCardSvg({ company: "X", findings: [] }), /never invents one/);
});

test("help markdown frontmatter, Bangla summary, search ranking", () => {
  const a = parseHelpMarkdown("---\ntitle: Warming a mailbox\nslug: warming\ncategory: deliverability\nsummary_bn: ধীরে ধীরে পাঠান।\norder: 2\n---\n# Warming\n\nSend slowly, watch bounces.", "x.md");
  assert.equal(a.slug, "warming"); assert.match(a.summaryBn!, /[\u0980-\u09FF]/, "Bangla summary survives"); assert.equal(a.order, 2);
  const b = parseHelpMarkdown("# Booking\n\nSlots and timezones.", "booking-basics.md");
  assert.equal(b.slug, "booking-basics"); assert.equal(b.title, "Booking");
  assert.equal(searchHelp([b, a], "mailbox bounces")[0].slug, "warming");
  assert.equal(searchHelp([a, b], "zzzz").length, 0);
});
