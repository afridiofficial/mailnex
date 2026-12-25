// Sending-domain DNS checks (07-SENDING-DELIVERABILITY §4).
// Plain language out, never throws: a domain with no records is a normal Tuesday
// during setup, not an exception. Any of MX/SPF/DKIM/DMARC failing makes the mailbox
// ineligible (gate DNS_FAILING) — that decision lives in gates.ts, not here.

import { Resolver } from "node:dns/promises";

export interface DnsCheck { ok: boolean; detail: string; record?: string }
export interface DnsReport { domain: string; spf: DnsCheck; dkim: DnsCheck; dmarc: DnsCheck; mx: DnsCheck; pass: boolean; checkedAt: string }

const resolver = new Resolver({ timeout: 5000, tries: 2 });
const txt = async (name: string): Promise<string[]> => {
  try { return (await resolver.resolveTxt(name)).map((parts) => parts.join("")); }
  catch { return []; }
};

/** DKIM selectors worth trying when the owner hasn't told us his provider yet. */
export const COMMON_DKIM_SELECTORS = ["google", "selector1", "selector2", "default", "k1", "mail", "dkim", "s1", "zoho", "protonmail"];

export async function checkDns(domain: string, selector?: string): Promise<DnsReport> {
  const d = (domain ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^@/, "");
  const done = (spf: DnsCheck, dkim: DnsCheck, dmarc: DnsCheck, mx: DnsCheck): DnsReport =>
    ({ domain: d, spf, dkim, dmarc, mx, pass: spf.ok && dkim.ok && dmarc.ok && mx.ok, checkedAt: new Date().toISOString() });
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d)) {
    const bad = { ok: false, detail: `"${domain}" is not a domain name, so there is nothing to check.` };
    return done(bad, bad, bad, bad);
  }

  const [rootTxt, dmarcTxt, mxRecords] = await Promise.all([
    txt(d),
    txt(`_dmarc.${d}`),
    resolver.resolveMx(d).catch(() => [] as { exchange: string; priority: number }[]),
  ]);

  // SPF: exactly one, and it must end in a policy. Two SPF records = permanent error
  // at the receiver, which is the single most common self-inflicted setup wound.
  const spfRecords = rootTxt.filter((r) => /^v=spf1\b/i.test(r.trim()));
  let spf: DnsCheck;
  if (!spfRecords.length) spf = { ok: false, detail: `No SPF record on ${d}. Add a TXT record like: v=spf1 include:_spf.google.com ~all (use your provider's include).` };
  else if (spfRecords.length > 1) spf = { ok: false, detail: `${spfRecords.length} SPF records on ${d}. Receivers treat that as a permanent error — merge them into one TXT record.`, record: spfRecords.join(" | ") };
  else {
    const r = spfRecords[0];
    const lookups = (r.match(/\b(include:|a\b|mx\b|ptr\b|exists:|redirect=)/g) ?? []).length;
    if (!/[~\-?]all\b/.test(r)) spf = { ok: false, detail: "SPF record has no ~all or -all at the end, so it says nothing about other senders.", record: r };
    else if (/\+all\b/.test(r)) spf = { ok: false, detail: "SPF ends in +all, which authorises the whole internet to send as you. Change it to ~all.", record: r };
    else if (lookups > 10) spf = { ok: false, detail: `SPF needs ${lookups} DNS lookups; the limit is 10 and receivers stop there. Remove unused includes.`, record: r };
    else spf = { ok: true, detail: `One SPF record, ${lookups} lookup(s), ends in ${r.match(/[~\-?]all/)?.[0]}.`, record: r };
  }

  // DKIM: the owner's selector if he gave one, otherwise the usual suspects.
  let dkim: DnsCheck = { ok: false, detail: "" };
  const selectors = selector ? [selector] : COMMON_DKIM_SELECTORS;
  for (const s of selectors) {
    const records = await txt(`${s}._domainkey.${d}`);
    const r = records.find((x) => /v=DKIM1|p=[A-Za-z0-9+/=]{40,}/.test(x));
    if (!r) continue;
    const key = r.match(/p=([A-Za-z0-9+/=]+)/)?.[1] ?? "";
    if (!key) { dkim = { ok: false, detail: `DKIM selector "${s}" exists but its public key (p=) is empty — that key has been revoked. Generate a new one.`, record: r.slice(0, 120) }; break; }
    const bits = key.length > 350 ? 2048 : 1024;
    dkim = { ok: true, detail: `DKIM selector "${s}" published, about ${bits}-bit${bits === 1024 ? " — 2048 is worth doing while you are in DNS anyway" : ""}.`, record: `${s}._domainkey.${d}` };
    break;
  }
  if (!dkim.detail)
    dkim = { ok: false, detail: selector
      ? `No DKIM key at ${selector}._domainkey.${d}. Turn DKIM on in your mail provider, then publish the TXT record it gives you.`
      : `No DKIM key found on ${d} (tried ${COMMON_DKIM_SELECTORS.join(", ")}). Turn DKIM on in your mail provider and publish its TXT record — unsigned cold email goes to spam.` };

  const dmarcRecord = dmarcTxt.find((r) => /^v=DMARC1\b/i.test(r.trim()));
  let dmarc: DnsCheck;
  if (!dmarcRecord) dmarc = { ok: false, detail: `No DMARC record at _dmarc.${d}. Start with: v=DMARC1; p=none; rua=mailto:you@${d} — then tighten after 30 clean days.` };
  else {
    const policy = dmarcRecord.match(/\bp\s*=\s*(none|quarantine|reject)\b/i)?.[1]?.toLowerCase();
    dmarc = policy
      ? { ok: true, detail: `DMARC present with p=${policy}${policy === "none" ? " (fine while ramping; move to quarantine after 30 clean days)" : ""}${/rua=/.test(dmarcRecord) ? ", reports going somewhere" : ", but no rua= so nobody sees the reports"}.`, record: dmarcRecord }
      : { ok: false, detail: "DMARC record exists but has no readable p= policy.", record: dmarcRecord };
  }

  const mx: DnsCheck = mxRecords.length
    ? { ok: true, detail: `Mail can come back: ${mxRecords.sort((a, b) => a.priority - b.priority).map((r) => r.exchange).slice(0, 3).join(", ")}.`, record: mxRecords.map((r) => `${r.priority} ${r.exchange}`).join(", ") }
    : { ok: false, detail: `No MX records on ${d}, so replies and bounces have nowhere to go. A sending domain that cannot receive looks disposable.` };

  return done(spf, dkim, dmarc, mx);
}
