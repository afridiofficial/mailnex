// Wave 8 critical backend fixes: no dead unsubscribe ever ships, forwarded
// headers are believed only from our own proxy, booking mail has an explicit
// provider (and cold mail can never borrow it), and a fresh database gets one
// owner with zero demo rows. The first group is the regression test for a
// hard-coded http://127.0.0.1:54000 List-Unsubscribe in the worker.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { clientIp, parseTrustProxy, publicBaseProblem, resolveMailPublicBase,
  unsubscribePageUrl, unsubscribeUrl } from "../packages/core/src/deploy-config.ts";
import { canSend, finalCheck, type GateContext } from "../packages/core/src/gates.ts";
import { getSender, transactionalStatus } from "../packages/email/src/index.ts";
import { hashOwnerPassword, ownerInitValues, passwordProblem } from "../packages/db/src/init-owner.ts";

const WEB = "https://app.mailnex-demo.dev";
const TRACKING = "https://t.mailnex-demo.dev";

// --- 1. Public mail URLs --------------------------------------------------------

test("demo: loopback header + loopback page, clickable from Mailpit, API_URL never consulted", () => {
  const r = resolveMailPublicBase("demo", {}, { API_URL: "http://api:54000", API_PORT: "54000", WEB_PORT: "53000" });
  assert.equal(r.base, "http://127.0.0.1:54000");
  assert.equal(r.webBase, "http://127.0.0.1:53000");
  assert.equal(r.problem, null);
  // a tunnel demo shows the real links it was given
  const t = resolveMailPublicBase("demo", {}, { WEB_BASE_URL: "https://demo.trycloudflare.com/" });
  assert.equal(t.webBase, "https://demo.trycloudflare.com");
  assert.equal(t.base, "https://demo.trycloudflare.com", "Next rewrites /api/*, so the endpoint works there");
});

test("pilot/live with nothing configured: refuse, with the fix named — never a loopback fallback", () => {
  for (const mode of ["pilot", "live"] as const) {
    const r = resolveMailPublicBase(mode, {}, { API_URL: "http://api:54000" });
    assert.equal(r.base, null); assert.equal(r.webBase, null);
    assert.match(r.problem!, /dead opt-out/);
    assert.match(r.problem!, /WEB_BASE_URL=https:\/\//);
    assert.ok(!/127\.0\.0\.1|api:54000/.test(JSON.stringify([r.base, r.webBase])));
  }
});

test("pilot: every unreachable or insecure base is refused by name", () => {
  const bad: [string, RegExp][] = [
    ["http://127.0.0.1:54000", /HTTPS/],
    ["https://127.0.0.1:54000", /loopback/],
    ["https://localhost:53000", /localhost/],
    ["https://api:54000", /single-label/],
    ["https://mailpit:8025", /single-label/],
    ["https://172.18.0.4:54000", /private/],
    ["https://192.168.1.20", /private/],
    ["https://10.0.0.5", /private/],
    ["https://203.0.113.9", /bare IP/],
    ["http://app.example.com", /RFC 8058/],
    ["https://app.outreach-demo.test", /not a public domain/],
    ["https://app.example.com", /placeholder/],
    ["https://box.local", /not a public domain/],
    ["https://user:secret@app.example.com", /credentials/],
    ["https://app.example.com/?x=1", /query/],
    ["app.example.com", /not a URL/],
    ["https://[::1]:54000", /loopback/],
  ];
  for (const [value, why] of bad) {
    const r = resolveMailPublicBase("pilot", {}, { WEB_BASE_URL: value, PUBLIC_URL: value });
    assert.equal(r.base, null, value);
    assert.match(r.problem!, why, value);
    assert.ok(publicBaseProblem(value), value);
  }
});

test("pilot: tracking host carries header/pixel, web host carries the page a human clicks", () => {
  const r = resolveMailPublicBase("pilot", {}, { TRACKING_BASE_URL: TRACKING + "/", WEB_BASE_URL: WEB });
  assert.equal(r.base, TRACKING); assert.equal(r.source, "TRACKING_BASE_URL");
  assert.equal(r.webBase, WEB); assert.equal(r.problem, null); assert.deepEqual(r.skipped, []);
  assert.equal(unsubscribeUrl(r.base!, "tok_1"), `${TRACKING}/api/public/unsubscribe/tok_1`,
    "the shipped Caddy/nginx tracking host proxies exactly this path to the API");
  assert.equal(unsubscribePageUrl(r.webBase!, "tok_1"), `${WEB}/u/tok_1`,
    "human link is the button page: the endpoint GET does not unsubscribe");
  assert.ok(!JSON.stringify(r).includes("127.0.0.1"));
});

test("pilot: tracking alone is not enough, web alone is; settings and PUBLIC_URL count", () => {
  const only = resolveMailPublicBase("pilot", {}, { TRACKING_BASE_URL: TRACKING });
  assert.equal(only.base, null, "the tracking host 404s /u/<token>");
  assert.match(only.problem!, /404s the \/u\/<token> page/);
  const web = resolveMailPublicBase("live", {}, { PUBLIC_URL: WEB });
  assert.equal(web.base, WEB); assert.equal(web.webSource, "PUBLIC_URL");
  const settings = resolveMailPublicBase("pilot",
    { trackingBaseUrl: TRACKING, webBaseUrl: WEB }, {});
  assert.equal(settings.base, TRACKING); assert.equal(settings.webBase, WEB);
  // env is a deployment fact and beats settings
  const both = resolveMailPublicBase("pilot", { webBaseUrl: "https://old.mailnex-demo.dev" }, { WEB_BASE_URL: WEB });
  assert.equal(both.webBase, WEB);
});

test("pilot: an unusable tracking host falls back to web but is reported, not hidden", () => {
  const r = resolveMailPublicBase("pilot", {}, { TRACKING_BASE_URL: "http://127.0.0.1:54000", WEB_BASE_URL: WEB });
  assert.equal(r.base, WEB); assert.equal(r.problem, null);
  assert.equal(r.skipped.length, 1);
  assert.equal(r.skipped[0].source, "TRACKING_BASE_URL");
  assert.match(r.skipped[0].reason, /HTTPS/);
});

test("the worker itself contains no hard-coded inbox address any more", () => {
  const src = readFileSync(new URL("../apps/worker/src/index.ts", import.meta.url), "utf8");
  assert.ok(!/127\.0\.0\.1:\d+\/api\/public\/unsubscribe/.test(src), "the original bug");
  assert.ok(!/List-Unsubscribe"\]=`http/.test(src));
  assert.match(src, /unsubscribeUrlProblem:transactional\?null:mailBase\.problem/);
  assert.match(src, /unsubscribePageUrl\(mailBase\.webBase,token\)/);
  assert.match(src, /getSender\(\{transactional\}\)/);
});

const live = (over: Partial<GateContext> = {}): GateContext => ({
  now: new Date("2026-12-15T15:00:00Z"), killSwitch: false, sendingMode: "pilot",
  externalSendingEnabled: true, dnsPass: true, to: "sarah@glowstudio.com", country: "US",
  leadStatus: "enrolled", campaignStatus: "active", draftApproved: true, lintClean: true,
  confidence: 0.88, mailboxStatus: "healthy", mailboxHealth: 92, sentLast24h: 3, dailyCap: 15,
  inSendWindow: true, verification: "valid", signature: "MailNex Owner",
  businessAddress: "Dhaka, Bangladesh", unsubscribeUrlProblem: null, ...over });

test("gate: green everything + no public unsubscribe URL = blocked, in canSend AND finalCheck", () => {
  assert.equal(canSend(live()).kind, "allow");
  const problem = resolveMailPublicBase("pilot", {}, {}).problem;
  const d = canSend(live({ unsubscribeUrlProblem: problem }));
  assert.equal(d.kind, "block", "not defer: retrying in an hour fixes no .env");
  assert.equal(d.kind === "allow" ? "" : d.code, "NO_PUBLIC_UNSUBSCRIBE_URL");
  assert.match(d.kind === "allow" ? "" : d.message, /WEB_BASE_URL/);
  const fin = finalCheck(live({ unsubscribeUrlProblem: problem }));
  assert.equal(fin.ok, false); assert.equal(fin.ok ? "" : fin.code, "NO_PUBLIC_UNSUBSCRIBE_URL");
  // booking mail carries no unsubscribe header, so it is not held hostage
  assert.equal(canSend(live({ transactional: true, unsubscribeUrlProblem: problem })).kind, "allow");
  assert.equal(finalCheck(live({ transactional: true, unsubscribeUrlProblem: problem })).ok, true);
  // demo loopback is correct, and previews that never mail a link are not blocked
  assert.equal(canSend(live({ sendingMode: "demo", to: "a@b.test", unsubscribeUrlProblem: problem })).kind, "allow");
  assert.equal(canSend(live({ unsubscribeUrlProblem: undefined })).kind, "allow");
  // suppression is still last: a suppressed person with a broken URL reports the URL first
  assert.equal((canSend(live({ unsubscribeUrlProblem: problem, suppressed: true })) as any).code, "NO_PUBLIC_UNSUBSCRIBE_URL");
});

// --- 4. trustProxy ---------------------------------------------------------------

test("trustProxy: default is our own proxy only, never everyone", () => {
  const d = parseTrustProxy({});
  assert.deepEqual(d.value, ["loopback", "uniquelocal"]);
  assert.equal(d.source, "default"); assert.equal(d.warning, null);
  assert.match(d.description, /never a public peer/);
  assert.equal(parseTrustProxy({ TRUST_PROXY: "false" }).value, false);
  assert.equal(parseTrustProxy({ TRUST_PROXY: "0" }).value, false);
  assert.deepEqual(parseTrustProxy({ TRUST_PROXY: "loopback, 172.18.0.0/16" }).value,
    ["loopback", "172.18.0.0/16"]);
  const all = parseTrustProxy({ TRUST_PROXY: "true" });
  assert.equal(all.value, true);
  assert.match(all.warning!, /login lockout and rate limits can be forged/);
});

test("trustProxy: hop counts and nonsense stop the API instead of being guessed", () => {
  assert.throws(() => parseTrustProxy({ TRUST_PROXY: "2" }), /Fastify fails closed on hop counts/);
  assert.throws(() => parseTrustProxy({ TRUST_PROXY: "caddy" }), /not understood.*caddy/);
  assert.throws(() => parseTrustProxy({ TRUST_PROXY: "loopback,evil.example.com" }), /evil\.example\.com/);
});

test("clientIp: req.ip wins; CF-Connecting-IP is opt-in and must be one real IP", () => {
  const req = { ip: "203.0.113.7", headers: { "cf-connecting-ip": "198.51.100.9" } };
  assert.equal(clientIp(req, {}), "203.0.113.7", "a direct caller cannot forge a fresh identity");
  assert.equal(clientIp(req, { TRUST_CF_CONNECTING_IP: "true" }), "198.51.100.9");
  assert.equal(clientIp({ ip: "203.0.113.7", headers: { "cf-connecting-ip": "1.2.3.4, 5.6.7.8" } },
    { TRUST_CF_CONNECTING_IP: "true" }), "203.0.113.7");
  assert.equal(clientIp({}, {}), "local");
});

// --- 3. Transactional provider ----------------------------------------------------

const SMTP = { SENDING_MODE: "pilot", EXTERNAL_SENDING_ENABLED: "true",
  TRANSACTIONAL_PROVIDER: "smtp", TRANSACTIONAL_SMTP_HOST: "smtp.provider.example.net",
  TRANSACTIONAL_SMTP_PORT: "587", TRANSACTIONAL_FROM: "MailNex Owner <hello@mail.example.com>",
  TRANSACTIONAL_SMTP_USER: "owner", TRANSACTIONAL_SMTP_PASSWORD: "not-a-real-secret" };

test("transactional defaults: demo Mailpit, pilot/live none and loud about it", async () => {
  const demo = transactionalStatus({});
  assert.equal(demo.provider, "mailpit"); assert.equal(demo.ready, true);
  for (const mode of ["pilot", "live"]) {
    const st = transactionalStatus({ SENDING_MODE: mode, EXTERNAL_SENDING_ENABLED: "true" });
    assert.equal(st.provider, "none"); assert.equal(st.ready, false);
    assert.match(st.problem!, /booking itself is still saved/);
    await assert.rejects(getSender({ transactional: true }, { SENDING_MODE: mode, EXTERNAL_SENDING_ENABLED: "true" })
      .send({ from: "a@b.com", to: "c@d.com", subject: "s", text: "t", idempotencyKey: "k" }),
      /NOT sent.*No transactional mail provider/s);
  }
  assert.match(transactionalStatus({ TRANSACTIONAL_PROVIDER: "sendgrid" }).problem!, /not one of mailpit, smtp or none/);
});

test("transactional refusals: Mailpit in pilot, SMTP in demo, external off, half-configured", () => {
  assert.match(transactionalStatus({ SENDING_MODE: "pilot", TRANSACTIONAL_PROVIDER: "mailpit" }).problem!,
    /swallow real booking confirmations/);
  assert.match(transactionalStatus({ ...SMTP, SENDING_MODE: "demo" }).problem!, /nothing real leaves/);
  assert.match(transactionalStatus({ ...SMTP, EXTERNAL_SENDING_ENABLED: "false" }).problem!,
    /booking mail cannot leave either/);
  assert.match(transactionalStatus({ ...SMTP, TRANSACTIONAL_SMTP_HOST: "" }).problem!, /HOST is not set/);
  assert.match(transactionalStatus({ ...SMTP, TRANSACTIONAL_SMTP_HOST: "mailpit" }).problem!, /local demo sink/);
  assert.match(transactionalStatus({ ...SMTP, TRANSACTIONAL_FROM: "" }).problem!, /never from whichever cold mailbox/);
  assert.match(transactionalStatus({ ...SMTP, TRANSACTIONAL_SMTP_PASSWORD: "" }).problem!, /Only one of/);
  assert.match(transactionalStatus({ ...SMTP, TRANSACTIONAL_SMTP_PORT: "smtp" }).problem!, /not a port/);
  const ok = transactionalStatus(SMTP);
  assert.equal(ok.ready, true); assert.equal(ok.authConfigured, true);
  assert.ok(!JSON.stringify(ok).includes("not-a-real-secret"), "status never carries the password");
});

test("cold mail can never borrow the transactional account", async () => {
  assert.throws(() => getSender({}, SMTP), /transactional SMTP account is deliberately not a cold-mail route/);
  assert.throws(() => getSender({ transactional: false }, SMTP), /no real provider is configured/);
  assert.equal(getSender({}, {}).name, "mailpit-local", "demo cold behaviour unchanged");
  const tx = getSender({ transactional: true }, SMTP);
  assert.equal(tx.name, "transactional-smtp");
  // even if a job were mislabelled transactional, the message itself gives it away
  await assert.rejects(tx.send({ from: "owner@outreach.com", to: "sarah@glowstudio.com",
    subject: "quick one", text: "hi", idempotencyKey: "k",
    headers: { "List-Unsubscribe": `<${TRACKING}/api/public/unsubscribe/x>` } }),
    /outreach never goes through the transactional account/);
});

// --- 2. Owner init -----------------------------------------------------------------

test("owner init: one safe row, nothing invented, hash the login can verify", () => {
  const hash = hashOwnerPassword("a-long-test-passphrase");
  const v: any = ownerInitValues({}, hash);
  assert.equal(v.id, 1); assert.equal(v.name, "MailNex Owner");
  assert.equal(v.paused, true); assert.equal(v.externalSendingEnabled, false);
  assert.equal(v.approvalRequired, true);
  assert.equal(v.businessAddress, null, "gate blocks real cold mail until the owner fills it");
  assert.deepEqual(v.targetCountries, ["US", "GB"]);
  assert.ok(!JSON.stringify(v).includes("a-long-test-passphrase"));
  const [salt, h] = hash.split(":");
  assert.equal(crypto.scryptSync("a-long-test-passphrase", salt, 64).toString("hex"), h,
    "same salt:scrypt format apps/api/src/phase.ts verifyPassword() reads");
  assert.notEqual(hashOwnerPassword("a-long-test-passphrase"), hash, "fresh salt every time");
  assert.equal((ownerInitValues({ dailySendCap: 99999 }, hash) as any).dailySendCap, 500);
  assert.equal((ownerInitValues({ name: "  the owner  ", businessAddress: "Dhaka" }, hash) as any).businessAddress, "Dhaka");
});

test("owner init passwords: missing, short and obvious are refused in English", () => {
  assert.match(passwordProblem(undefined)!, /--password-stdin/);
  assert.match(passwordProblem("short")!, /at least 10/);
  assert.match(passwordProblem("mailnex-is-great")!, /attacker tries first/);
  assert.equal(passwordProblem("correct horse battery staple"), null);
});

test("init-owner writes no demo table and never takes a password from argv", () => {
  const src = readFileSync(new URL("../packages/db/src/init-owner.ts", import.meta.url), "utf8");
  for (const table of ["leads", "companies", "campaigns", "mailboxes", "domains", "offers", "suppressions", "drafts"])
    assert.ok(!new RegExp(`insert\\(${table}\\)`).test(src), table);
  assert.ok(!/--password(?!-stdin)/.test(src.replace(/--password-stdin/g, "")), "argv is visible in ps");
  assert.match(src, /onConflictDoNothing/);
});
