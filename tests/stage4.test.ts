// Stage 4: security/bug-hunt regressions + property tests (fast-check,
// MIT, pinned — docs/GITHUB-RESEARCH.md). Parsers must never throw on
// hostile input, money must stay integer-bounded, SSRF classification must
// refuse every non-unicast range, zip bombs die during inflation.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import zlib from "node:zlib";
import fc from "fast-check";
import { isPrivateHost, resolvePublicHttps } from "../packages/core/src/safe-fetch.ts";
import { parseCsvText, tableToRows, assertSafeZip, analyzeImport } from "../packages/core/src/imports.ts";
import { parseDmarcXml, unpackDmarc, parseOooReturn, buildIcs, toCsv,
  totpAt, totpCounterFor, newTotpSecret } from "../packages/core/src/wave6-pure.ts";
import { invoiceTotals, outboundUrlVerdict } from "../packages/core/src/wave7-pure.ts";
import { cleanOfferInput } from "../packages/core/src/offers.ts";
import { makeTrackingToken, verifyTrackingToken } from "../packages/core/src/tracking.ts";

const root = new URL("..", import.meta.url).pathname;
const read = (p: string) => fs.readFileSync(root + p, "utf8");

test("SSRF: every non-unicast range refused, public unicast allowed", () => {
  for (const h of ["127.0.0.1", "10.0.0.5", "172.16.0.1", "172.31.255.1", "192.168.1.1",
    "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255",
    "::1", "::", "fe80::1", "fe90::1", "febf::1", "fc00::1", "fd12::1",
    "::ffff:127.0.0.1", "::ffff:10.0.0.1", "2001:db8::1", "192.0.2.1", "198.51.100.1",
    "localhost", "x.localhost", "db.internal", "host.local", "a.test", "intranet",
    "2130706433", "0x7f000001", "0177.0.0.1", ""])
    assert.equal(isPrivateHost(h), true, h);
  for (const h of ["8.8.8.8", "1.1.1.1", "93.184.216.34", "2606:4700:4700::1111",
    "example.com", "shop.example.co.uk", "example.com"])
    assert.equal(isPrivateHost(h), false, h);
});

test("SSRF: resolvePublicHttps refuses private/http/credential URLs pre-connect", async () => {
  await assert.rejects(() => resolvePublicHttps("https://127.0.0.1/admin"), /private/);
  await assert.rejects(() => resolvePublicHttps("https://[::ffff:127.0.0.1]/"), /private/);
  await assert.rejects(() => resolvePublicHttps("http://example.com/"), /https/);
  await assert.rejects(() => resolvePublicHttps("https://user:pass@example.com/"), /credentials/);
  await assert.rejects(() => resolvePublicHttps("https://169.254.169.254/latest/meta-data/"), /private/);
});

test("property: isPrivateHost never throws and IP literals classify sanely", () => {
  fc.assert(fc.property(fc.string(), (s) => { isPrivateHost(s); return true; }), { numRuns: 500 });
  fc.assert(fc.property(
    fc.tuple(fc.integer({ min: 1, max: 223 }), fc.integer({ min: 0, max: 255 }),
      fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 })),
    ([a, b, c, d]) => {
      const priv = a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31)
        || (a === 192 && b === 168) || (a === 169 && b === 254)
        || (a === 100 && b >= 64 && b <= 127) || a >= 224;
      // documentation ranges also refused; only assert the private direction
      return !priv || isPrivateHost(`${a}.${b}.${c}.${d}`);
    }), { numRuns: 500 });
});

test("DMARC: gzip/zip bombs refused during inflation, traversal refused", () => {
  const bomb = zlib.gzipSync(Buffer.alloc(20 * 1024 * 1024, 65));
  assert.ok(bomb.length < 100_000, "bomb is small on the wire");
  assert.throws(() => unpackDmarc(bomb, "r.xml.gz"), /over 10 MB/);
  // hand-built stored zip with traversal entry name
  const name = Buffer.from("../../evil.xml"); const data = Buffer.from("<feedback/>");
  const head = Buffer.alloc(30); head.writeUInt32LE(0x04034b50, 0);
  head.writeUInt16LE(0, 8); head.writeUInt32LE(data.length, 18);
  head.writeUInt16LE(name.length, 26);
  assert.throws(() => unpackDmarc(Buffer.concat([head, name, data]), "r.zip"), /escape/);
  assert.throws(() => parseDmarcXml("<!DOCTYPE x [<!ENTITY e 'x'>]><feedback/>"), /DOCTYPE/);
  const ok = parseDmarcXml(`<feedback><report_metadata><org_name>g</org_name><begin>99999999999</begin></report_metadata>
    <policy_published><domain>x.com</domain><p>none</p></policy_published>
    <record><row><source_ip>1.2.3.4</source_ip><count>-5</count><policy_evaluated><dkim>pass</dkim></policy_evaluated></row>
    <identifiers><header_from>x.com</header_from></identifiers></record></feedback>`);
  assert.equal(ok.periodStart, null, "absurd epoch does not crash");
  assert.equal(ok.records[0].count, 0, "negative count clamped");
});

test("XLSX zip pre-scan: entry count / uncompressed size / traversal", () => {
  const mk = (entries: { name: string; uncompressed: number }[]) => {
    const parts: Buffer[] = []; let offset = 0;
    for (const e of entries) {
      const name = Buffer.from(e.name);
      const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0);
      cd.writeUInt32LE(e.uncompressed, 24); cd.writeUInt16LE(name.length, 28);
      parts.push(cd, name); offset += 46 + name.length;
    }
    const eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(entries.length, 10); eocd.writeUInt32LE(0, 16);
    return Buffer.concat([...parts, eocd]);
  };
  assertSafeZip(mk([{ name: "xl/worksheets/sheet1.xml", uncompressed: 1000 }]));
  assert.throws(() => assertSafeZip(mk([{ name: "../evil", uncompressed: 1 }])), /path-escaping/);
  assert.throws(() => assertSafeZip(mk([{ name: "a.xml", uncompressed: 60 * 1024 * 1024 }])), /50 MB/);
  assert.throws(() => assertSafeZip(mk(Array.from({ length: 201 }, (_, i) => ({ name: `f${i}`, uncompressed: 1 })))), /entries/);
});

test("CSV/import: duplicate headers survive, caps enforced, parser total", () => {
  const { headers, rows } = parseCsvText("email,email,company\na@b.test,c@d.test,Brand\n");
  assert.deepEqual(headers, ["email", "email (2)", "company"]);
  assert.equal(rows[0]["email (2)"], "c@d.test");
  assert.throws(() => tableToRows([["email"], ...Array.from({ length: 20001 }, () => ["a@b.test"])]), /20,000/);
  fc.assert(fc.property(fc.string({ maxLength: 2000 }), (s) => {
    const r = parseCsvText(s); return Array.isArray(r.rows) && Array.isArray(r.headers);
  }), { numRuns: 300 });
  fc.assert(fc.property(fc.array(fc.record({
    email: fc.string(), company: fc.string(),
  }), { maxLength: 50 }), (rows) => {
    const a = analyzeImport({ headers: ["email", "company"], rows });
    return a.counts.valid + a.counts.invalid + a.counts.duplicateInFile
      + a.counts.alreadyKnown + a.counts.suppressed === a.total;
  }), { numRuns: 200 });
});

test("OOO: impossible dates and absurd horizons fall back safely", () => {
  const now = new Date("2026-12-12T00:00:00Z");
  assert.equal(parseOooReturn("back 2027-02-31", now).date, null);
  assert.equal(parseOooReturn("back in 99999 weeks", now).date, null);
  assert.equal(parseOooReturn("away until 5 January 2027", now).date, "2027-01-05");
  fc.assert(fc.property(fc.string({ maxLength: 500 }), (s) => {
    const r = parseOooReturn(s, now);
    return r.resumeAt >= now.toISOString()
      && +new Date(r.resumeAt) < +now + 200 * 86400e3;
  }), { numRuns: 300 });
});

test("money: invoice totals bounded, integer, NaN-proof (property)", () => {
  fc.assert(fc.property(
    fc.array(fc.record({ label: fc.string({ minLength: 1, maxLength: 20 }),
      quantity: fc.double({ min: -10, max: 1e9, noNaN: false }),
      unitCents: fc.double({ min: -1e9, max: 1e12, noNaN: false }) }), { maxLength: 20 }),
    fc.double({ noNaN: false }), fc.double({ noNaN: false }),
    (items, taxBps, discountCents) => {
      const t = invoiceTotals(items as any, { taxBps, discountCents });
      return [t.subtotalCents, t.taxCents, t.totalCents, t.discountCents]
        .every((n) => Number.isInteger(n) && n >= 0 && n < 2 ** 53)
        && t.totalCents === t.subtotalCents - t.discountCents + t.taxCents;
    }), { numRuns: 300 });
});

test("offer validation: NaN/negative/absurd rejected, sane accepted", () => {
  assert.throws(() => cleanOfferInput({ name: "Xy", description: "zz", priceAmount: -5 }), /non-negative/);
  assert.throws(() => cleanOfferInput({ name: "Xy", description: "zz", priceAmount: "abc" }), /non-negative/);
  assert.throws(() => cleanOfferInput({ name: "Xy", description: "zz", timelineDays: "abc" }), /Timeline/);
  assert.throws(() => cleanOfferInput({ name: "Xy", description: "zz", currency: "US1" }), /Currency/);
  assert.throws(() => cleanOfferInput({ name: "Xy", description: "zz", validFrom: "not-a-date" }), /real date/);
  assert.throws(() => cleanOfferInput({ name: "Xy", description: "zz",
    validFrom: "2027-02-01", validUntil: "2027-01-01" }), /never be valid/);
  assert.throws(() => cleanOfferInput({ name: "" }, true), /needs a name/);
  const ok = cleanOfferInput({ name: "Tracking fix", description: "Events firing", priceAmount: 499 });
  assert.equal(ok.priceAmountCents, 49900);
  fc.assert(fc.property(fc.object({ maxDepth: 2 }), (o) => {
    try { cleanOfferInput(o as any, true); } catch (e: any) {
      if (!/Offer|Price|Timeline|Currency|date|name|Status|Kind|Proof|capacity|details|valid/i.test(e.message)) throw e;
    }
    return true;
  }), { numRuns: 200 });
});

test("tracking tokens: tamper/truncation/wrong secret all null (property)", () => {
  const secret = "s".repeat(40);
  const tok = makeTrackingToken({ m: "123e4567-e89b-12d3-a456-426614174000", t: "open" }, secret);
  assert.equal(verifyTrackingToken(tok, secret)?.t, "open");
  assert.equal(verifyTrackingToken(tok, "x".repeat(40)), null);
  fc.assert(fc.property(fc.string({ maxLength: 200 }), (s) =>
    verifyTrackingToken(s, secret) === null || s === tok), { numRuns: 300 });
  fc.assert(fc.property(fc.integer({ min: 0, max: tok.length - 1 }), (i) => {
    const mutated = tok.slice(0, i) + (tok[i] === "A" ? "B" : "A") + tok.slice(i + 1);
    return verifyTrackingToken(mutated, secret) === null;
  }), { numRuns: 200 });
});

test("TOTP counter: replay claim data is exact", () => {
  const secret = newTotpSecret(); const now = 1_800_000_000_000;
  const code = totpAt(secret, now);
  assert.equal(totpCounterFor(secret, code, now), Math.floor(now / 30000));
  assert.equal(totpCounterFor(secret, "000000" === code ? "111111" : "000000", now), null);
  assert.equal(totpCounterFor(secret, "abcdef", now), null);
});

test("ICS/CSV injection: CRLF and formulas neutralised", () => {
  const ics = buildIcs({ uid: "x\r\nBEGIN:VEVENT", title: "Hi\r\nDTSTART:20200101",
    startsAt: new Date(), endsAt: new Date(), attendeeEmail: "a@b.test\r\nX-Evil:1" });
  assert.ok(!ics.includes("\r\nBEGIN:VEVENT\r\nBEGIN"), "no injected event");
  assert.ok(!/^X-Evil:/m.test(ics.replace(/\r\n /g, "")));
  const csv = toCsv([{ a: "=2+2", b: "+cmd", c: "@SUM(A1)", d: "ok" }], ["a", "b", "c", "d"]);
  assert.match(csv, /'=2\+2/); assert.match(csv, /'\+cmd/); assert.match(csv, /'@SUM/);
});

test("webhook verdict: private/mapped/credential URLs refused", () => {
  for (const u of ["https://127.0.0.1/hook", "https://[::ffff:127.0.0.1]/hook",
    "https://10.0.0.1/hook", "https://user:pass@example.com/hook",
    "http://example.com/hook", "https://db.internal/hook"])
    assert.equal(outboundUrlVerdict(u).ok, false, u);
  assert.equal(outboundUrlVerdict("https://hooks.example.com/x").ok, true);
});

test("source guards: fail-closed 2FA, claim-before-send, slot validation, no //evil markdown", () => {
  const phase = read("apps/api/src/phase.ts");
  assert.doesNotMatch(phase, /catch\(\(\)=>\(\{required:false,ok:true\}\)\)/);
  assert.match(phase, /fail CLOSED/);
  assert.match(phase, /CURRENT_PASSWORD_REQUIRED/);
  assert.match(read("apps/worker/src/index.ts"), /claim-before-send/);
  assert.match(read("apps/api/src/extra.ts"), /SLOT_NOT_OFFERED/);
  assert.doesNotMatch(read("apps/api/src/extra.ts"), /leadId:b\.data\.leadId/);
  for (const f of ["apps/web/app/agent/page.tsx", "apps/web/app/wave7.tsx"])
    assert.match(read(f), /\(\?!/, f + " markdown refuses protocol-relative links");
  assert.match(read("packages/core/src/safe-fetch.ts"), /lookup:/);
  assert.match(read("packages/db/migrations/0009_quiet_gabe_jones.sql"), /last_totp_counter/);
});
