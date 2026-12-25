import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { auditHtml, fetchAudit, isPrivateHost, scoreLead } from "../packages/core/src/audit.ts";
import { lintDraft, draftConfidence } from "../packages/core/src/lint.ts";
import { RULE_FLOORS, validateRules, evaluateRules } from "../packages/core/src/rules.ts";
import { checkDns } from "../packages/core/src/dns.ts";
import { buildDemoSequence } from "../packages/ai/src/sequence.ts";
import { getRealAi, isAiConfigured, AiNotConfiguredError } from "../packages/ai/src/real.ts";
import { buildMessage, createSmtpProvider, decryptSecret, syncImap, MAILBOX_PRESETS, externalSendingAllowed } from "../packages/email/src/adapters.ts";

const html = (n: string) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), "utf8");
const shopify = auditHtml(html("shopify-beauty.html"), "https://glowstudio.test/");
const obs = (a: typeof shopify, id: string) => a.observations.find((o) => o.id === id);

test("Shopify fixture: platform, tracking, CRO signals and honest pain points", () => {
  assert.equal(shopify.platform, "shopify");
  assert.equal(shopify.title, "Glow Studio — Clean Skincare");
  assert.equal(obs(shopify, "tracking.meta.pixel")?.observed, true);
  assert.equal(obs(shopify, "tracking.ga4")?.observed, true);
  assert.equal(obs(shopify, "tracking.gtm")?.observed, true);
  assert.equal(obs(shopify, "tracking.server_side.signals")?.observed, false);
  assert.ok((obs(shopify, "tracking.server_side.signals")?.confidence ?? 1) <= 0.65, "absence in source is never high confidence");
  assert.equal(obs(shopify, "cro.reviews_app")?.observed, true);
  assert.equal(obs(shopify, "cro.email_capture")?.observed, true);
  assert.equal(obs(shopify, "catalog.product_links")?.observed, true);
  assert.ok(shopify.painPointIds.includes("pp.no_server_side_signals"));
  assert.ok(shopify.painPoints.length >= 1 && shopify.painPoints.length <= 3);
  for (const p of shopify.painPoints) {
    assert.doesNotMatch(p, /you (don't|do not) have/i, p);
  }
  assert.match(shopify.painPoints.join(" "), /could not observe/i);
  assert.ok(shopify.speed.scripts >= 6 && shopify.speed.htmlBytes > 500 && shopify.speed.score > 0);
  assert.ok(shopify.confidence > 0.4 && shopify.confidence <= 0.95);
});

test("WooCommerce and plain brochure fixtures", () => {
  const woo = auditHtml(html("woo-fashion.html"), "https://merra.test/");
  assert.equal(woo.platform, "woocommerce");
  assert.equal(obs(woo, "tracking.meta.pixel")?.observed, false);
  assert.ok(woo.painPointIds.includes("pp.no_meta_pixel_observed"));
  const plain = auditHtml(html("plain-brochure.html"), "https://acme.test/");
  assert.equal(plain.platform, "other");
  assert.equal(obs(plain, "site.viewport")?.observed, false);
  assert.ok(plain.painPointIds.includes("pp.not_mobile_ready"));
});

test("duplicate pixel IDs are caught, and tiny HTML gets low confidence", () => {
  const dup = auditHtml(`<html><head><meta name="viewport" content="x"></head><body>cdn.shopify.com <script>fbq('init','111111111');fbq('init','222222222');</script>${"x".repeat(800)}</body></html>`, "https://dup.test/");
  assert.ok(dup.painPointIds.includes("pp.duplicate_pixel"));
  assert.ok(auditHtml("<html></html>", "https://x.test/").confidence <= 0.3);
});

test("fetchAudit refuses private, local and plain-http targets before any request", async () => {
  for (const h of ["localhost", "127.0.0.1", "10.0.0.5", "192.168.1.1", "172.16.0.9", "169.254.169.254", "box.local", "intranet", "::1"]) assert.equal(isPrivateHost(h), true, h);
  assert.equal(isPrivateHost("glowstudio.com"), false);
  await assert.rejects(fetchAudit("https://127.0.0.1/admin"), /private/i);
  await assert.rejects(fetchAudit("https://localhost:3000/"), /private/i);
  await assert.rejects(fetchAudit("http://glowstudio.com/"), /https/i);
});

test("lead scoring puts a real Shopify beauty founder above the line and a brochure below it", () => {
  const good = scoreLead({ audit: shopify, country: "US", title: "Founder", industry: "Beauty", hasWebsite: true });
  assert.ok(good.score >= 75, JSON.stringify(good));
  assert.equal(good.aboveLine, true);
  assert.ok(good.reasons.length > 5);
  const poor = scoreLead({ audit: auditHtml(html("plain-brochure.html"), "https://acme.test/"), country: null, hasWebsite: true });
  assert.equal(poor.aboveLine, false);
  assert.equal(scoreLead({ hasWebsite: false }).aboveLine, false);
});

const clean = { subject: "Glow Studio: one thing I noticed", body: `Hi Sarah,\n\n${shopify.painPoints[0]}\n\nI fix server-side tracking for Shopify beauty brands and measure before and after. Want me to send the short breakdown?\n\nMailNex Owner\n\nNot relevant? Reply "stop" and I won't email you again.`, claimTrace: shopify.painPointIds.slice(0, 1), observations: shopify.observations, step: 1 };

test("linter passes honest copy and blocks the ways cold email lies", () => {
  assert.equal(lintDraft(clean).clean, true, lintDraft(clean).issues.join(" | "));
  const bad = (over: object) => lintDraft({ ...clean, ...over });
  assert.equal(bad({ body: clean.body.replace("Sarah", "{{first_name}}") }).clean, false);
  assert.equal(bad({ body: `${clean.body}\nI guarantee results.` }).clean, false);
  assert.equal(bad({ body: `${clean.body}\nBrands see 38% more tracked revenue.` }).clean, false);
  assert.equal(bad({ body: `${clean.body}\nOne client recovered 18% more events.`, claimTrace: [...clean.claimTrace, "proof:client-a"] }).clean, true);
  assert.equal(bad({ body: "Hi Sarah, you don't have server-side tracking at all and your pixel is broken. Reply stop to opt out of this email please, thanks very much for reading." }).clean, false);
  assert.equal(lintDraft({ subject: "Your store", body: "Hi Sarah, your checkout tracking is missing events and your pixel is losing sales every day. I can fix that quickly for you. Reply stop and I won't email again.", claimTrace: [] }).clean, false);
  assert.equal(bad({ body: `${clean.body}\nGreat to reconnect after our conversation.` }).clean, false);
  assert.equal(bad({ subject: "Re: Glow Studio" }).clean, false);
  assert.equal(bad({ body: `${clean.body}\nhttps://a.test https://b.test` }).clean, false);
  assert.equal(bad({ claimTrace: ["tracking.invented"] }).clean, false);
  assert.equal(bad({ body: `${"word ".repeat(200)} reply stop` }).clean, false);
  assert.ok(lintDraft({ ...clean, subject: "x".repeat(90) }).issues.some((i) => i.startsWith("warning:")));
  assert.equal(lintDraft({ ...clean, subject: "x".repeat(90) }).clean, true, "warnings do not block");
});

test("draft confidence is zero on lint errors and rewards a solid audit", () => {
  assert.equal(draftConfidence({ lintClean: false, auditConfidence: 0.95, score: 95 }), 0);
  assert.ok(draftConfidence({ lintClean: true, auditConfidence: 0.85, score: 85 }) >= 0.75);
  assert.ok(draftConfidence({ lintClean: true, auditConfidence: 0.3, score: 45, lintWarnings: 3 }) < 0.75);
});

test("rule floors: tighten freely, never loosen past the floor, never invent a rule", () => {
  assert.equal(RULE_FLOORS.campaign_bounce_pause.max, 0.05);
  const tightened = validateRules({ campaign_bounce_pause: 0.02, daily_cap_per_mailbox: 12 });
  assert.equal(tightened.ok, true);
  assert.equal(tightened.effective.campaign_bounce_pause, 0.02);
  const reckless = validateRules({ campaign_bounce_pause: 0.2, daily_cap_per_mailbox: 500, draft_confidence_threshold: 0.1, turn_off_suppression: 1 });
  assert.equal(reckless.ok, false);
  assert.equal(reckless.effective.campaign_bounce_pause, 0.03);
  assert.equal(reckless.effective.daily_cap_per_mailbox, 20);
  assert.equal(reckless.errors.length, 4);
  assert.match(reckless.errors.join(" "), /burn a domain/);
});

test("rules fire with sample-size guards, safety first", () => {
  assert.equal(evaluateRules({ campaign_bounce_rate: 0.34, campaign_sends: 3 }).length, 0, "1 bounce in 3 sends is not a crisis");
  const fired = evaluateRules({ campaign_bounce_rate: 0.041, campaign_sends: 120, complaints_7d: 2, mailbox_health: 24, list_invalid_rate: 0.3, list_verified: 200, campaign_positive_count: 0, campaign_prospects_sent: 400 });
  const actions = fired.map((f) => f.action);
  for (const a of ["pause_campaign", "burn_mailbox", "halt_list", "pause_campaign_scaling"]) assert.ok(actions.includes(a), a);
  assert.equal(fired[0].rule.startsWith("complaint") || fired[0].action === "pause_campaign", true);
  assert.match(fired.find((f) => f.rule === "campaign_bounce_pause")?.message ?? "", /list quality/);
  assert.equal(evaluateRules({ campaign_bounce_rate: 0.005, campaign_sends: 500, mailbox_health: 95 }).length, 0);
  assert.equal(evaluateRules({ mailbox_health: 55 })[0].action, "rest_mailbox_7d");
});

test("DNS check never throws and explains itself", async () => {
  const r = await checkDns("not a domain");
  assert.equal(r.pass, false);
  assert.match(r.spf.detail, /not a domain/);
});

test("4-step sequence at 0/3/7/14, traced claims, lint-clean, opt-out every step", () => {
  const steps = buildDemoSequence({ company: "Glow Studio", firstName: "Sarah", painPoints: shopify.painPoints, painPointIds: shopify.painPointIds, offer: "I fix server-side Meta and GA4 tracking for Shopify beauty brands" });
  assert.equal(steps.length, 4);
  assert.deepEqual(steps.map((s) => s.delayDays), [0, 3, 7, 14]);
  assert.deepEqual(steps.map((s) => s.step), [1, 2, 3, 4]);
  assert.ok(!/^re:/i.test(steps[0].subject));
  assert.ok(steps.slice(1).every((s) => s.subject === `Re: ${steps[0].subject}`));
  assert.deepEqual(steps[0].claimTrace, [shopify.painPointIds[0]]);
  for (const s of steps) {
    assert.match(s.body, /Reply "stop"/);
    assert.doesNotMatch(s.body, /\{\{|guarantee|\d+\s*%|you don't have/i, s.body);
    const lint = lintDraft({ subject: s.subject, body: s.body, claimTrace: s.claimTrace, observations: shopify.observations, step: s.step });
    assert.equal(lint.clean, true, `step ${s.step}: ${lint.issues.join(" | ")}`);
  }
  const noAudit = buildDemoSequence({ company: "Mystery Co", painPoints: [], offer: "I fix tracking" });
  assert.equal(noAudit.length, 4);
  assert.doesNotMatch(noAudit[0].body, /pixel is|missing|broken/i);
});

test("message headers: stable Message-ID, one-click unsubscribe, real threading", () => {
  const m = buildMessage({ from: "MailNex Owner <owner@example.com>", to: "sarah@glowstudio.com", subject: "Re: Glow Studio", text: "Hi", idempotencyKey: "enr1-step2", unsubscribeUrl: "https://go.example.com/u/abc", inReplyTo: "<root@example.com>", references: ["<root@example.com>"] });
  assert.equal(m.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  assert.match(m.headers["List-Unsubscribe"], /<https:\/\/go\.ownerhassan\.com\/u\/abc>, <mailto:owner@getowner\.com\?subject=unsubscribe>/);
  assert.match(m.messageId, /^<[a-f0-9]{32}@getowner\.com>$/);
  assert.equal(m.headers["In-Reply-To"], "<root@example.com>");
  assert.equal(m.headers["References"], "<root@example.com>");
  assert.equal(m.headers["X-Idempotency-Key"], "enr1-step2");
  const again = buildMessage({ from: "owner@example.com", to: "sarah@glowstudio.com", subject: "x", text: "y", idempotencyKey: "enr1-step2" });
  assert.equal(again.messageId, m.messageId, "a crash-retry is recognisably the same message");
  assert.equal(again.headers["List-Unsubscribe"], undefined);
});

test("real SMTP cannot be constructed in demo, and IMAP says why instead of faking it", async () => {
  const before = { ...process.env };
  try {
    delete process.env.SENDING_MODE; delete process.env.EXTERNAL_SENDING_ENABLED;
    assert.equal(externalSendingAllowed().ok, false);
    assert.throws(() => createSmtpProvider({ preset: "google", username: "owner@example.com", password: "x" }), /Mailpit is the only sender/);
    process.env.SENDING_MODE = "pilot";
    assert.throws(() => createSmtpProvider({ preset: "google", username: "a@b.com", password: "x" }), /EXTERNAL_SENDING_ENABLED/);
    await assert.rejects(syncImap({ username: "a@b.com" }), /off|imapflow/i);
    process.env.EXTERNAL_SENDING_ENABLED = "true";
    const provider = createSmtpProvider({ preset: "google", username: "owner@example.com", password: "app-password-for-a-unit-test" });
    assert.equal(provider.name, "smtp-google");
    assert.throws(() => createSmtpProvider({ host: "127.0.0.1", username: "a@b.com", password: "x" }), /Mailpit/);
    await assert.rejects(syncImap({ username: "a@b.com" }), /imapflow/);
  } finally { process.env = before; }
  assert.equal(MAILBOX_PRESETS.google.smtpPort, 465);
  assert.equal(MAILBOX_PRESETS.microsoft.smtpPort, 587);
  assert.equal(MAILBOX_PRESETS.generic.imapPort, 993);
});

test("mailbox secret decryption matches the API's AES-256-GCM format exactly", () => {
  const key = "unit-test-encryption-key-that-is-long-enough";
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", crypto.createHash("sha256").update(key).digest(), iv);
  const enc = Buffer.concat([c.update("abcd efgh ijkl mnop", "utf8"), c.final()]);
  const stored = [iv, c.getAuthTag(), enc].map((b) => b.toString("base64")).join("."); // apps/api/src/extra.ts encryptSecret()
  assert.equal(decryptSecret(stored, key), "abcd efgh ijkl mnop");
  assert.throws(() => decryptSecret(stored, "a-completely-different-key-that-is-also-long"), /would not decrypt/);
  assert.throws(() => decryptSecret("garbage", key), /expected encrypted format/);
  assert.throws(() => decryptSecret(stored, "short"), /MAILBOX_ENCRYPTION_KEY/);
});

test("real AI without a key fails loudly, never with invented output", () => {
  const before = process.env.AI_API_KEY;
  delete process.env.AI_API_KEY;
  try {
    assert.equal(isAiConfigured(), false);
    assert.throws(() => getRealAi(), AiNotConfiguredError);
  } finally { if (before) process.env.AI_API_KEY = before; }
});

test("server-side signals, when present, remove that pain point instead of selling it anyway", () => {
  const a = auditHtml(html("shopify-beauty.html").replace("</head>", `<script>fbq('track','Purchase',{value:1},{eventID:'abc-123'});</script></head>`), "https://glowstudio.test/");
  assert.equal(obs(a, "tracking.server_side.signals")?.observed, true);
  assert.ok(!a.painPointIds.includes("pp.no_server_side_signals"));
});

test("proof is used only when the owner supplied it, and carries its ID", () => {
  const withProof = buildDemoSequence({ company: "Glow Studio", painPoints: shopify.painPoints, painPointIds: shopify.painPointIds, offer: "I fix tracking", proof: { id: "proof:client-a", text: "For one Shopify beauty brand, server events recovered orders Meta had been missing" }, bookingUrl: "https://example.com/book" });
  assert.ok(withProof[2].claimTrace.includes("proof:client-a"));
  assert.match(withProof[2].body, /not promising Glow Studio the same number/);
  assert.match(withProof[2].body, /ownerhassan\.com\/book/);
  assert.doesNotMatch(withProof[0].body, /https?:\/\//, "step 1 stays link-free");
});

test("linter catches shortened links, leaked undefined and shouty subjects", () => {
  assert.equal(lintDraft({ ...clean, body: `${clean.body}\nhttps://bit.ly/abc` }).clean, false);
  assert.equal(lintDraft({ ...clean, body: clean.body.replace("Sarah", "undefined") }).clean, false);
  assert.ok(lintDraft({ ...clean, subject: "GLOW STUDIO tracking" }).issues.some((i) => /ALL-CAPS/.test(i)));
  assert.equal(lintDraft({ ...clean, subject: "URGENT: last chance" }).clean, false);
});

test("rules: DNS failure and complaint escalation", () => {
  assert.equal(evaluateRules({ dns_check_failed: 1 })[0].action, "mark_mailboxes_ineligible");
  assert.equal(evaluateRules({ complaints_7d: 1 })[0].action, "suppress_domain");
  assert.equal(evaluateRules({ complaints_7d: 2 })[0].action, "pause_campaign");
  assert.equal(validateRules({ complaint_pause_count: 9 }).effective.complaint_pause_count, 2);
});
