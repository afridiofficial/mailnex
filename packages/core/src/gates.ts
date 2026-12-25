// Pure send gates (docs/development/10-AUTOMATION-RULES.md §2, AGENTS.md hard rules).
// No I/O. AI never decides to send; code applies these gates to a fully-loaded context.
// Order matters for the reported reason, and SUPPRESSION IS ALWAYS CHECKED LAST,
// immediately before the provider call. There is no override / force flag anywhere.
//
// PRD defaults win over dev docs: US + UK first, but the allowed-country list is an
// INPUT (allowedCountries) — AU/CA/DE etc. are not hard-locked in code, the owner can
// widen the list in settings without a code change.

export type SendingMode = "demo" | "pilot" | "live";

export interface GateContext {
  now?: Date;
  killSwitch: boolean;
  sendingMode: SendingMode;
  externalSendingEnabled: boolean;
  dnsPass?: boolean;
  to: string;
  country?: string | null;
  allowedCountries?: string[];
  leadStatus?: string;
  verification?: string | null;
  campaignStatus?: string;
  draftApproved?: boolean;
  /** 0–1, or 0–100 (drafts.confidence is an integer in the DB) — both accepted. */
  confidence?: number | null;
  confidenceThreshold?: number;
  lintClean?: boolean;
  mailboxStatus?: string;
  mailboxHealth?: number | null;
  sentLast24h?: number;
  dailyCap?: number;
  campaignSentToday?: number;
  campaignCap?: number;
  globalSentToday?: number;
  globalCap?: number;
  signature?: string | null;
  businessAddress?: string | null;
  suppressed?: boolean;
  suppressionReason?: string;
  idempotencyKey?: string;
  alreadySent?: boolean;
  isFollowUp?: boolean;
  inSendWindow?: boolean;
  /** Advisory only — the demo guard trusts the ADDRESS, never a caller-supplied flag. */
  demoRecipient?: boolean;
  /** Booking confirmation / reminder owed to someone who booked. See canSend(). */
  transactional?: boolean;
  /** Why no public HTTPS unsubscribe address could be resolved
   *  (deploy-config.ts resolveMailPublicBase), or null when one could.
   *  The worker — the only send path — always sets this. Undefined means a
   *  caller that is not about to put a link in an inbox (previews, planning),
   *  so it is not blocked here; the worker re-checks at send time regardless. */
  unsubscribeUrlProblem?: string | null;
}

export type GateDecision =
  | { kind: "allow" }
  | { kind: "defer" | "review" | "block"; code: string; message: string; action?: string; until?: Date };

export const DEFAULT_ALLOWED_COUNTRIES = ["US", "GB"];
export const DEFAULT_CONFIDENCE_THRESHOLD = 0.75;

/** Demo recipients: reserved / local domains only. Nothing real can receive these. */
export const isDemoRecipient = (email: string): boolean => {
  const host = (email.trim().toLowerCase().split("@")[1] ?? "").replace(/[>\s]+$/, "");
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".test") ||
    host.endsWith(".example") ||
    host.endsWith(".invalid") ||
    host === "example.com" || host.endsWith(".example.com") ||
    host === "example.org" || host.endsWith(".example.org") ||
    host === "example.net" || host.endsWith(".example.net")
  );
};

const normCountry = (c: string) => {
  const u = c.trim().toUpperCase();
  return u === "UK" || u === "UNITED KINGDOM" ? "GB" : u === "USA" || u === "UNITED STATES" ? "US" : u;
};
const norm01 = (n: number) => (n > 1 ? n / 100 : n);
const validEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.trim()) || /^[^\s@]+@localhost$/.test(e.trim());

type Fail = Exclude<GateDecision, { kind: "allow" }>;
const block = (code: string, message: string, action?: string): Fail => ({ kind: "block", code, message, action });
const defer = (code: string, message: string, until?: Date): Fail => ({ kind: "defer", code, message, until });
const review = (code: string, message: string): Fail => ({ kind: "review", code, message });

/** The 3-condition environment rule (AGENTS.md #3), shared by canSend and finalCheck. */
function environment(ctx: GateContext): Fail | null {
  if (!validEmail(ctx.to ?? "")) return block("INVALID_EMAIL", `"${ctx.to}" is not a valid email address.`, "reject_lead");
  if (ctx.sendingMode === "demo") {
    return isDemoRecipient(ctx.to)
      ? null
      : block("DEMO_ENV", `Demo mode: only .test / example / localhost recipients can be emailed. Refusing ${ctx.to}.`, "stop");
  }
  if (!ctx.externalSendingEnabled)
    return block("EXTERNAL_SENDING_DISABLED", `Sending mode is ${ctx.sendingMode} but external sending is switched off in settings.`, "stop");
  if (ctx.dnsPass !== true)
    return block("DNS_FAILING", "The sending mailbox has not passed SPF / DKIM / DMARC / MX checks, so it cannot send real email yet.", "stop");
  return null;
}

/**
 * Full gate pipeline for a cold send.
 *
 * Transactional mail (booking confirmations + reminders) is owed to the person who
 * booked, so per 10-AUTOMATION-RULES §5 it CONTINUES during the kill switch and
 * bypasses campaign / caps / send-window / confidence / verification / country.
 * It does NOT bypass the demo-recipient guard, the 3-condition environment rule,
 * duplicate detection, or a burned/disconnected mailbox.
 * SPEC: transactional mail is also not blocked by cold-outreach suppression — the
 * booker asked for this specific message after any opt-out. Complaints are handled
 * by cancelling the booking, not by silently eating a confirmation.
 */
export function canSend(ctx: GateContext): GateDecision {
  const now = ctx.now ?? new Date();
  const real = ctx.sendingMode !== "demo";

  if (ctx.transactional) {
    return (
      environment(ctx) ??
      (ctx.alreadySent ? block("DUPLICATE", "This message was already sent (same idempotency key).", "stop") : null) ??
      (ctx.mailboxStatus === "burned" || ctx.mailboxStatus === "disconnected"
        ? block("MAILBOX_UNAVAILABLE", `Mailbox is ${ctx.mailboxStatus}; reconnect it before sending.`, "stop")
        : null) ?? { kind: "allow" }
    );
  }

  // 1. Kill switch. SPEC: defer (not a permanent block) so enrollments survive a pause.
  if (ctx.killSwitch)
    return defer("KILL_SWITCH", "Kill switch is on — all cold sending is paused. Booking confirmations and reminders still go out.", new Date(now.getTime() + 10 * 60e3));

  // 2. Environment: demo guard, or pilot/live + external sending on + DNS passing.
  const env = environment(ctx);
  if (env) return env;

  // 3. Idempotency — a crash and restart must never double-send.
  if (ctx.alreadySent) return block("DUPLICATE", "This exact message was already sent (same idempotency key).", "stop");

  // 3b. A real email must carry a WORKING opt-out. This is the gate that
  //     would have caught the hard-coded 127.0.0.1 List-Unsubscribe: no
  //     reachable public HTTPS base, no send, however green everything else
  //     is. Block, not defer — retrying in an hour fixes no DNS or .env, and
  //     a loud blocked action is what gets the owner to set the variable.
  //     Transactional mail never reaches here (no unsubscribe header: the
  //     booker asked for that specific message), and demo is exempt because
  //     loopback IS the correct address inside Mailpit.
  if (real && ctx.unsubscribeUrlProblem)
    return block("NO_PUBLIC_UNSUBSCRIBE_URL", ctx.unsubscribeUrlProblem, "stop");

  // 4. Owner profile. Real cold email needs an honest signature + business address.
  //    Demo skips this so the local pipeline works before the owner fills settings in.
  if (real && !ctx.signature?.trim()) return block("NO_SIGNATURE", "Add your email signature in Settings before real sending.", "stop");
  if (real && !ctx.businessAddress?.trim()) return block("NO_ADDRESS", "Add your business address in Settings — real cold email must identify the sender.", "stop");

  // 5. Campaign state.
  if (ctx.campaignStatus === "paused") return defer("CAMPAIGN_PAUSED", "Campaign is paused.", new Date(now.getTime() + 3600e3));
  if (ctx.campaignStatus && !["active", "running", "sending", "live"].includes(ctx.campaignStatus))
    return block("CAMPAIGN_NOT_ACTIVE", `Campaign is "${ctx.campaignStatus}", not active.`, "stop");

  // 6. Lead state. ("suppressed" is deliberately NOT here — suppression is checked last.)
  const dead: Record<string, string> = {
    replied: "they already replied", bounced: "their address bounced", unsubscribed: "they unsubscribed",
    call_booked: "they already booked a call", booked: "they already booked a call", client: "they are already a client",
    finished: "their sequence already finished", lost: "they were marked lost",
  };
  if (ctx.leadStatus && dead[ctx.leadStatus]) return block("LEAD_STATUS", `Not sending: ${dead[ctx.leadStatus]}.`, "stop");

  // 7. Country — allowed list is an input (default US + GB), never hard-locked.
  const allowed = (ctx.allowedCountries?.length ? ctx.allowedCountries : DEFAULT_ALLOWED_COUNTRIES).map(normCountry);
  if (ctx.country) {
    if (!allowed.includes(normCountry(ctx.country)))
      return block("COUNTRY_NOT_ALLOWED", `${normCountry(ctx.country)} is not in the allowed countries (${allowed.join(", ")}). Add it in Settings if you want to prospect there.`, "reject_lead");
  } else if (real) {
    return review("COUNTRY_UNKNOWN", "We don't know this lead's country, so we can't check the rules or send window. the owner to confirm.");
  }

  // 8. Verification. Demo tolerates unknown; real sending never sends unverified.
  const v = ctx.verification ?? undefined;
  if (v === "invalid") return block("EMAIL_INVALID", "Verification says this address does not exist.", "reject_lead");
  if (real) {
    if (v === "catch_all" || v === "risky") return review("VERIFICATION_RISKY", `Address is ${v.replace("_", "-")} — it may bounce. the owner to decide (slow lane only).`);
    if (v !== "valid") return defer("VERIFICATION_PENDING", "Address has not been verified yet. Real email is never sent unverified.", new Date(now.getTime() + 3600e3));
  }

  // 9. Draft: approved, lint-clean, confident enough. Fail = review queue, never send.
  if (ctx.lintClean === false) return review("LINT_FAILED", "The draft failed the copy linter (untraced claim, spam language or a merge tag). Fix it in review.");
  if (ctx.draftApproved === false) return review("DRAFT_NOT_APPROVED", "This draft has not been approved yet.");
  if (ctx.confidence != null) {
    const threshold = norm01(ctx.confidenceThreshold ?? DEFAULT_CONFIDENCE_THRESHOLD);
    if (norm01(ctx.confidence) < threshold)
      return review("LOW_CONFIDENCE", `Draft confidence ${norm01(ctx.confidence).toFixed(2)} is below the ${threshold.toFixed(2)} autopilot line — the owner to check it.`);
  }

  // 10. Mailbox eligibility. SPEC: health is skipped in demo (the local Mailpit
  //     mailbox has no DNS and would score 0, which would break the demo pipeline).
  if (ctx.mailboxStatus === "burned") return block("MAILBOX_BURNED", "This mailbox is burned and must not send again.", "stop");
  if (ctx.mailboxStatus === "disconnected") return block("MAILBOX_DISCONNECTED", "Mailbox is disconnected — reconnect it (app password may have been revoked).", "stop");
  if (ctx.mailboxStatus === "resting") return defer("MAILBOX_RESTING", "Mailbox is resting to recover its reputation.", new Date(now.getTime() + 24 * 3600e3));
  if (real && ctx.mailboxHealth != null) {
    if (ctx.mailboxHealth < 30) return block("MAILBOX_BURNED", `Mailbox health ${ctx.mailboxHealth}/100 is below 30 — treat it as burned.`, "stop");
    if (ctx.mailboxHealth < 60) return defer("MAILBOX_HEALTH_LOW", `Mailbox health ${ctx.mailboxHealth}/100 is below 60 — resting it instead of sending.`, new Date(now.getTime() + 24 * 3600e3));
  }

  // 11. Prospect-local send window.
  if (ctx.inSendWindow === false) return defer("OUTSIDE_SEND_WINDOW", "Outside the prospect's local send window (weekdays, daytime). Waiting for the next window.");

  // 12. Caps — rolling 24h mailbox cap first, then campaign, then global.
  const tomorrow = new Date(now.getTime() + 3600e3); // rolling window: re-check hourly, scheduler recomputes exactly
  if (ctx.dailyCap != null && (ctx.sentLast24h ?? 0) >= ctx.dailyCap)
    return defer("MAILBOX_CAP", `Mailbox already sent ${ctx.sentLast24h} of its ${ctx.dailyCap} emails in the last 24 hours.`, tomorrow);
  if (ctx.campaignCap != null && (ctx.campaignSentToday ?? 0) >= ctx.campaignCap)
    return defer("CAMPAIGN_CAP", `Campaign already sent ${ctx.campaignSentToday} of its ${ctx.campaignCap} emails today.`, tomorrow);
  if (ctx.globalCap != null && (ctx.globalSentToday ?? 0) >= ctx.globalCap)
    return defer("GLOBAL_CAP", `Daily limit reached: ${ctx.globalSentToday} of ${ctx.globalCap} emails sent today.`, tomorrow);

  // 13. SUPPRESSION — LAST, always. No override.
  if (ctx.suppressed || ctx.leadStatus === "suppressed")
    return block("SUPPRESSED", `This address or its domain is on the do-not-email list${ctx.suppressionReason ? ` (${ctx.suppressionReason})` : ""}. It will never be emailed again.`, "stop");

  return { kind: "allow" };
}

/**
 * Fresh re-read immediately before the provider call. Catches anything that changed
 * while the job sat in the queue (kill switch flipped, reply landed, unsubscribe).
 * Suppression last here too.
 */
export function finalCheck(ctx: GateContext & { enrollmentActive?: boolean }): { ok: true } | { ok: false; reason: string; code: string } {
  const fail = (code: string, reason: string) => ({ ok: false as const, reason, code });
  if (ctx.killSwitch && !ctx.transactional) return fail("KILL_SWITCH", "Kill switch is on.");
  const env = environment(ctx);
  if (env) return fail(env.code, env.message);
  if (ctx.enrollmentActive === false && !ctx.transactional) return fail("ENROLLMENT_INACTIVE", "Enrollment is no longer active (replied, bounced, booked or stopped).");
  if (ctx.mailboxStatus === "burned" || ctx.mailboxStatus === "disconnected")
    return fail("MAILBOX_UNAVAILABLE", `Mailbox is ${ctx.mailboxStatus}.`);
  if (ctx.alreadySent) return fail("DUPLICATE", "Already sent (same idempotency key).");
  if (!ctx.transactional && ctx.sendingMode !== "demo" && ctx.unsubscribeUrlProblem)
    return fail("NO_PUBLIC_UNSUBSCRIBE_URL", ctx.unsubscribeUrlProblem);
  if (!ctx.transactional && (ctx.suppressed || ctx.leadStatus === "suppressed"))
    return fail("SUPPRESSED", `Suppressed${ctx.suppressionReason ? ` (${ctx.suppressionReason})` : ""} — never email again.`);
  return { ok: true };
}
