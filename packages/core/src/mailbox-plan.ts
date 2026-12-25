// Mailbox setup guidance + honest ramp. No fake warmup, no warmup pools, no
// manufactured engagement: a ramp is just a cap that rises slowly while real
// bounces/complaints stay clean, and health can rest the mailbox at any step.

export interface PresetLike { id: string; label: string; spfInclude?: string; dkimSelector?: string; note?: string }

/** Exact records to add, provider-aware. DKIM keys can only come from the
 *  provider — this says so instead of inventing a key. */
export function dnsRecordsToAdd(domain: string, preset?: PresetLike | null, reportTo?: string) {
  const d = String(domain).toLowerCase().trim();
  const include = preset?.spfInclude;
  return {
    domain: d, provider: preset?.id ?? "generic",
    records: [
      { type: "TXT", host: d, name: "@", purpose: "SPF — who may send as this domain",
        value: include ? `v=spf1 include:${include} ~all` : null,
        note: include ? "Exactly ONE SPF record. If another service also sends, merge its include into this same record — two SPF records is a permanent error."
          : "Your provider must give you its include (e.g. v=spf1 include:_spf.example.com ~all). MailNex will not guess it." },
      { type: "TXT", host: `${preset?.dkimSelector ?? "<selector>"}._domainkey.${d}`,
        name: `${preset?.dkimSelector ?? "<selector>"}._domainkey`, purpose: "DKIM — cryptographic signature",
        value: null,
        note: `Turn DKIM on in ${preset?.label ?? "your mail provider"} and paste the exact TXT value it generates${preset?.dkimSelector ? ` (selector usually "${preset.dkimSelector}")` : ""}. The key cannot be generated here, and a made-up one would fail every check. Choose 2048-bit if offered.` },
      { type: "TXT", host: `_dmarc.${d}`, name: "_dmarc", purpose: "DMARC — policy + reports",
        value: `v=DMARC1; p=none; rua=mailto:${reportTo ?? `dmarc@${d}`}; adkim=s; aspf=s`,
        note: "Start at p=none and actually read the reports. Move to quarantine, then reject, after about 30 clean days." },
      { type: "MX", host: d, name: "@", purpose: "MX — replies and bounces must come back",
        value: null, note: preset?.id === "google" ? "Google Workspace: smtp.google.com, priority 1 (confirm in the Admin console for your tenant)."
          : preset?.id === "microsoft" ? "Microsoft 365 gives a tenant-specific MX (something.mail.protection.outlook.com) in the admin centre — copy that exact value."
          : preset?.id === "zoho" ? "Zoho: mx.zoho.com (10), mx2.zoho.com (20), mx3.zoho.com (50) — regional accounts differ, confirm in Zoho."
          : "Copy the MX records from your provider. A sending domain that cannot receive looks disposable." },
    ],
    warnings: [
      "Never send cold email from example.com — outreach lives on its own domains.",
      "DNS can take minutes to hours. Re-run the check; MailNex reads the real records, not your intentions.",
      "Add a real website or redirect and a working inbox on the domain. Empty domains look disposable to people too.",
    ],
  };
}

/** Real ramp: small, reviewed, rises only on clean signals. Caps never pass
 *  the safety ceiling, and pilot stays at the pilot ceiling. */
export function rampSchedule(input: { targetCap?: number; ceiling?: number; pilotCeiling?: number;
  startedAt?: string | Date | null; isPilot?: boolean } = {}) {
  const ceiling = Math.max(1, Math.min(input.ceiling ?? 30, 30));
  const target = Math.max(1, Math.min(input.targetCap ?? 20, ceiling));
  const pilotCap = Math.max(1, Math.min(input.pilotCeiling ?? 10, 10));
  const steps = [3, 5, 8, 10, 15, 20, 25, 30].filter((n) => n < target);
  const caps = [...new Set([...steps, target])];
  const start = input.startedAt ? new Date(input.startedAt) : null;
  const schedule = caps.map((cap, i) => ({ week: i + 1, dailyCap: cap,
    from: start ? new Date(+start + i * 7 * 86400e3).toISOString().slice(0, 10) : null,
    pilotDailyCap: Math.min(cap, pilotCap),
    rule: i === 0 ? "Reviewed pilot sends only. Read every reply and bounce yourself."
      : "Rise only if the previous week was clean: bounces under 2%, zero complaints, DNS still green. Otherwise stay or rest." }));
  const todayCap = start
    ? schedule[Math.min(schedule.length - 1, Math.max(0, Math.floor((Date.now() - +start) / (7 * 86400e3))))]
    : schedule[0];
  return { targetCap: target, ceiling, pilotCeiling: pilotCap, startedAt: start?.toISOString() ?? null,
    schedule, current: todayCap,
    note: "This is a cap schedule, not warmup theatre: no fake conversations, no pools, no manufactured opens. Health rules can rest the mailbox at any week, and the ramp does not argue." };
}
