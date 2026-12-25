// Mailbox health state machine, automation undo, self-healing sweeper plans
// (S3-5/S3-6/S3-10, 07 §5, 10 §4/§6). Pure decisions; worker/API apply them
// and log an automation_action for every change, with the previous value, so
// undo is data — not a guess.

import { mailboxHealthScore } from "./schedule.ts";
import { DEFAULT_RULES } from "./rules.ts";

export type MailboxStatus = "warming" | "healthy" | "resting" | "burned" | "disconnected";
export interface HealthInput {
  status: MailboxStatus | string; spfOk?: boolean; dkimOk?: boolean; dmarcOk?: boolean; mxOk?: boolean;
  sent30d?: number; bounces30d?: number; complaints30d?: number; complaints7d?: number;
  restedUntil?: Date | string | null; authFailed?: boolean; warmingDays?: number; now?: Date;
  rules?: Record<string, number>; demo?: boolean;
}
export interface HealthDecision {
  score: number; reasons: string[]; from: string; to: MailboxStatus; changed: boolean;
  restedUntil: Date | null; capCeiling: number; message: string;
}

/**
 * State machine. Burned is terminal (a human retires/replaces it; code never
 * warms a burned mailbox back). Disconnected only leaves via a successful
 * reconnect test, never via a good score. Resting returns to WARMING, not
 * healthy, after its rest and only if the score recovered. Demo mailboxes
 * (Mailpit, no DNS) are reported but never auto-rested — that would break the
 * demo pipeline for a score that means nothing.
 */
export function nextMailboxState(input: HealthInput): HealthDecision {
  const now = input.now ?? new Date();
  const r = { ...DEFAULT_RULES, ...(input.rules ?? {}) };
  const sent = input.sent30d ?? 0;
  const bounceRate = sent ? (input.bounces30d ?? 0) / sent : 0;
  const { score, reasons } = mailboxHealthScore({ spfOk: input.spfOk, dkimOk: input.dkimOk, dmarcOk: input.dmarcOk,
    mxOk: input.mxOk, bounceRate, complaints: input.complaints30d ?? 0, sent, status: input.status });
  const from = input.status;
  const rest = (days: number) => new Date(+now + days * 86400e3);
  const done = (to: MailboxStatus, message: string, restedUntil: Date | null = null): HealthDecision =>
    ({ score, reasons, from, to, changed: to !== from, restedUntil,
       capCeiling: to === "healthy" ? r.daily_cap_per_mailbox : to === "warming" ? Math.min(15, r.daily_cap_per_mailbox) : 0, message });

  if (from === "burned") return done("burned", "Burned is final. Retire this mailbox and domain; do not try to warm it back.");
  if (input.authFailed) return done("disconnected", "The provider rejected the login (app password revoked, or OAuth now required). Reconnect it — nothing sends from it meanwhile.");
  if (from === "disconnected") return done("disconnected", "Disconnected until a connection test succeeds. A good score cannot reconnect a mailbox.");
  if (input.demo) return done(from as MailboxStatus, "Demo Mailpit mailbox: health is shown for shape only and never auto-rests it.");
  if ((input.complaints7d ?? 0) >= r.complaint_pause_count || score < r.mailbox_health_burn)
    return done("burned", `Health ${score}/100${(input.complaints7d ?? 0) >= r.complaint_pause_count ? ` and ${input.complaints7d} complaints this week` : ""}. Treated as burned — protecting the other mailboxes matters more than this one.`);
  if (sent >= 50 && bounceRate > r.mailbox_bounce_rest)
    return done("resting", `Bounces are ${(bounceRate * 100).toFixed(1)}% over ${sent} sends. Resting 7 days; its sequences wait rather than move, so threads stay intact. Check list quality first.`, rest(7));
  const dnsVals = [input.spfOk, input.dkimOk, input.dmarcOk, input.mxOk];
  if (dnsVals.some((v) => v === false) || dnsVals.every((v) => v === undefined))
    return done("resting", dnsVals.every((v) => v === undefined)
      ? "DNS has never been checked for this mailbox. Resting it until SPF/DKIM/DMARC/MX are green — unchecked is not the same as fine."
      : "SPF, DKIM, DMARC or MX is failing. Resting until the record is fixed; sending through broken DNS burns the domain.", rest(1));
  if (score < r.mailbox_health_rest)
    return done("resting", `Health ${score}/100 is below the ${r.mailbox_health_rest} line. Resting 7 days instead of spending reputation.`, rest(7));
  if (from === "resting") {
    const until = input.restedUntil ? new Date(input.restedUntil) : null;
    if (until && until > now) return done("resting", `Still resting until ${until.toISOString().slice(0, 10)}.`, until);
    return done("warming", "Rest finished and health recovered. Back as WARMING with a low cap, not straight to healthy.");
  }
  if (from === "warming" && (input.warmingDays ?? 0) >= 14 && score >= 80 && bounceRate < 0.02)
    return done("healthy", "Two clean weeks of warming, DNS green, bounces low. Healthy, cap can rise inside the safety ceiling.");
  return done(from as MailboxStatus, score >= 80 ? "Healthy. Nothing to do." : "Inside the lines; keep watching the reasons.");
}

// --- Undo -------------------------------------------------------------------
// Only reversible, non-safety actions undo. A suppression for unsubscribe /
// complaint / hard bounce can NEVER be undone here (people who said no stay
// no), a sent email cannot be unsent, and a burned mailbox stays burned.
export interface UndoPlan { ok: boolean; code: string; message: string; effect?: { kind: string; [k: string]: unknown } }
export function planUndo(action: { action: string; data?: Record<string, any> | null; createdAt?: Date | string; undoneAt?: Date | string | null }, now = new Date()): UndoPlan {
  const d = action.data ?? {};
  const no = (code: string, message: string): UndoPlan => ({ ok: false, code, message });
  const yes = (message: string, effect: UndoPlan["effect"]): UndoPlan => ({ ok: true, code: "UNDO", message, effect });
  if (action.undoneAt) return no("ALREADY_UNDONE", "This was already undone.");
  if (action.createdAt && +now - +new Date(action.createdAt) > 7 * 86400e3)
    return no("TOO_OLD", "Over 7 days old. Change it deliberately in the UI instead of undoing blind.");
  switch (action.action) {
    case "campaign.paused_by_rule": case "campaign.paused":
      return yes("Campaign resumes. The rule that paused it will fire again if the numbers are still bad — that is on purpose.",
        { kind: "campaign_status", campaignId: d.campaignId, status: d.previous ?? "active" });
    case "mailbox.rested": case "mailbox.health_changed":
      if (d.to === "burned") return no("BURNED_IS_FINAL", "A burned mailbox is never un-burned by undo. Retire it.");
      if (!d.previous) return no("NO_PREVIOUS", "No previous state was recorded, so there is nothing safe to restore.");
      return yes(`Mailbox goes back to ${d.previous}. Tomorrow's health job will re-judge it on the numbers.`,
        { kind: "mailbox_status", mailboxId: d.mailboxId, status: d.previous, restedUntil: null });
    case "task.created": case "autopilot.review_queue":
      return d.taskId ? yes("Task closed.", { kind: "task_status", taskId: d.taskId, status: "done" })
        : no("NOTHING_TO_UNDO", "This log line created no single task to close.");
    case "draft.rejected":
      return yes("Draft returns to the review queue.", { kind: "draft_status", draftId: d.draftId, status: "pending_approval" });
    case "deal.stage_changed":
      if (d.to === "won") return no("WON_HAS_SUPPRESSION", "Winning suppressed the client from cold email. Undo the stage in the pipeline deliberately; the client suppression stays until you remove it yourself.");
      return d.previous ? yes(`Deal goes back to ${d.previous}.`, { kind: "deal_stage", dealId: d.dealId, stage: d.previous })
        : no("NO_PREVIOUS", "No previous stage recorded.");
    case "system.paused_kill_switch":
      return yes("Kill switch released.", { kind: "kill_switch", paused: false });
    case "suppression.added": case "reply.received":
      return no("SUPPRESSION_IMMUTABLE", "Suppressions from unsubscribes, complaints and hard bounces are immutable. A manual one can be removed on the suppression screen, deliberately.");
    case "message.sent_local": case "message.sent":
      return no("ALREADY_SENT", "A sent email cannot be unsent. The kill switch stops the next ones.");
    default:
      return no("NOT_UNDOABLE", `"${action.action}" has no safe automatic undo. The log line stays as the record.`);
  }
}

// --- Sweeper ----------------------------------------------------------------
export interface SweepAction { kind: string; id?: string; message: string; data?: Record<string, unknown> }
/** Self-healing decisions (10 §6). Conservative: re-dispatch and re-queue are
 *  idempotent by dedupe key; anything ambiguous becomes a task, never a resend. */
export function planSweep(input: {
  now?: Date;
  outboxUndispatched?: { id: string; createdAt: Date | string; queue: string; dedupeKey: string }[];
  remindersDue?: { id: string; dueAt: Date | string; sentAt?: Date | string | null; bookingStatus?: string; startsAt?: Date | string }[];
  bookingsUpcoming?: { id: string; startsAt: Date | string; status: string; reminderKinds?: string[] }[];
  queuedMessages?: { id: string; createdAt: Date | string; status: string }[];
  sendingMessages?: { id: string; createdAt: Date | string; status: string; leadId?: string | null }[];
  enrollmentsStuck?: { id: string; nextSendAt?: Date | string | null; status: string }[];
  workerHeartbeatAt?: Date | string | null; deadLetters24h?: number;
  reminderSequence?: { kind: string; offsetHours: number; enabled: boolean }[];
}): SweepAction[] {
  const now = input.now ?? new Date(); const out: SweepAction[] = [];
  const ageMin = (d: Date | string) => (+now - +new Date(d)) / 60e3;
  for (const o of input.outboxUndispatched ?? [])
    if (ageMin(o.createdAt) > 2) out.push({ kind: "outbox_redispatch", id: o.id, data: { queue: o.queue, dedupeKey: o.dedupeKey },
      message: `Outbox row for ${o.queue} sat undispatched ${Math.round(ageMin(o.createdAt))} min. Re-dispatching (job id = dedupe key, so a double add is a no-op).` });
  for (const b of input.bookingsUpcoming ?? []) {
    if (b.status !== "confirmed" || +new Date(b.startsAt) <= +now) continue;
    for (const [kind, ms] of (input.reminderSequence?.filter((r) => r.enabled).map((r) => [r.kind, r.offsetHours * 3600e3] as const) ?? [["24h", 86400e3], ["1h", 3600e3]] as const))
      if (!(b.reminderKinds ?? []).includes(kind))
        out.push({ kind: "reminder_create", id: b.id, data: { reminderKind: kind, dueAt: new Date(+new Date(b.startsAt) - ms).toISOString() },
          message: `Booking was missing its ${kind} reminder. Created it.` });
  }
  for (const r of input.remindersDue ?? []) {
    if (r.sentAt || +new Date(r.dueAt) > +now) continue;
    if (r.bookingStatus && r.bookingStatus !== "confirmed")
      out.push({ kind: "reminder_cancel", id: r.id, message: "Reminder for a cancelled booking — dropped, not sent." });
    else if (r.startsAt && +new Date(r.startsAt) <= +now)
      out.push({ kind: "reminder_cancel", id: r.id, message: "The call already started; a late reminder helps nobody." });
    else out.push({ kind: "reminder_send", id: r.id, message: "Due booking reminder queued (transactional: it goes out even during the kill switch)." });
  }
  for (const m of input.queuedMessages ?? [])
    if (m.status === "queued" && ageMin(m.createdAt) > 30)
      out.push({ kind: "message_stuck_task", id: m.id, message: `A message sat "queued" for ${Math.round(ageMin(m.createdAt))} min. NOT auto-resent (that is how double-sends happen) — a task asks the owner/the Sent-folder check to confirm. Live Sent check needs IMAP.` });
  // Crash after the claim-before-send insert (worker index.ts) leaves the row
  // "sending" forever: the send may or may not have reached SMTP, so this is
  // NEVER auto-resent or auto-requeued — only an owner task to check the
  // Sent folder / provider first. createdAt is the claim time (a reclaimed
  // failed row keeps its first-attempt time, so age can overstate; a task is
  // the safe false positive, a resend is not).
  for (const m of input.sendingMessages ?? [])
    if (isStaleSending(m, now))
      out.push({ kind: "message_sending_stale_task", id: m.id,
        data: { ...(m.leadId ? { leadId: m.leadId } : {}), ageMinutes: Math.round(ageMin(m.createdAt)) },
        message: `A message has sat "sending" for ${Math.round(ageMin(m.createdAt))} min — the worker may have crashed after claiming it, before or after SMTP accepted it. NOT auto-resent and NOT requeued (that is how double-sends happen) — a task asks the owner to check the Sent folder/provider, then mark it sent or failed deliberately.` });
  for (const e of input.enrollmentsStuck ?? [])
    if (e.status === "active" && !e.nextSendAt)
      out.push({ kind: "enrollment_reschedule", id: e.id, message: "Active enrollment with no next send time (crash mid-schedule). Put back in front of the scheduler; gates still decide." });
  if (input.workerHeartbeatAt !== undefined) {
    const stale = !input.workerHeartbeatAt || ageMin(input.workerHeartbeatAt) > 5;
    if (stale) out.push({ kind: "worker_heartbeat_stale", message: "Worker heartbeat is missing or over 5 minutes old. Sending, replies and reminders are paused until it is back — restart the worker." });
  }
  if ((input.deadLetters24h ?? 0) >= 5)
    out.push({ kind: "dead_letters_alert", data: { count: input.deadLetters24h }, message: `${input.deadLetters24h} jobs dead-lettered in 24h. Something is systematically wrong; read the newest error before scaling anything.` });
  return out;
}

// --- v0.10.0 hardening: pure validators + error classification -------------
// Kept here (pure, DB-free) so API routes and unit tests share one truth.

/** Minutes a claimed ("sending") message may sit before the sweeper tasks
 *  the owner. SMTP hand-off is seconds; 30 min means crash, not slow. */
export const STALE_SENDING_MINUTES = 30;
export function isStaleSending(
  m: { status: string; createdAt: Date | string }, now = new Date(),
  thresholdMinutes = STALE_SENDING_MINUTES): boolean {
  if (m.status !== "sending") return false;
  const age = (+now - +new Date(m.createdAt)) / 60e3;
  return Number.isFinite(age) && age > thresholdMinutes;
}

/** Known domain error (PilotError/OfferError shape: integer HTTP status +
 *  owner-facing message + code) vs unexpected. API wraps return the domain
 *  error as-is and RETHROW everything else, so the generic handler answers
 *  a plain 500 and records it — DB/file error text never reaches a client.
 *  Structural on purpose: importing PilotError here would pull the DB into
 *  this pure module. A status outside 400-599 is not a domain error. */
export interface DomainError { status: number; message: string; code: string; checklist?: unknown }
export function domainErrorOf(e: unknown): DomainError | null {
  if (!e || typeof e !== "object") return null;
  const { status, message, code, checklist } = e as Record<string, unknown>;
  if (typeof status !== "number" || !Number.isInteger(status) || status < 400 || status > 599) return null;
  if (typeof message !== "string" || !message) return null;
  return { status, message, code: typeof code === "string" && code ? code : "INVALID",
    ...(checklist !== undefined ? { checklist } : {}) };
}

/** Pipeline stages: the 8 board stages (web pipeline + dashboard ALL_STAGES)
 *  plus won_pending_onboarding, which proposal-accept sets internally. */
export const DEAL_STAGES = ["replied", "qualified", "call_booked", "call_done",
  "proposal_sent", "won", "lost", "nurture", "won_pending_onboarding"] as const;
/** Owner tasks are only ever open or done (agent update_task enum agrees). */
export const TASK_STATUSES = ["open", "done"] as const;

export type Validated<T> = { ok: true; value: T } | { ok: false; error: string };
const bad = (error: string): Validated<never> => ({ ok: false, error });

export function validateDealPatch(body: any): Validated<{ stage?: string; valueUsd?: string }> {
  const out: { stage?: string; valueUsd?: string } = {};
  if (body?.stage !== undefined && body?.stage !== null) { // null = absent, as before
    if (!(DEAL_STAGES as readonly string[]).includes(body.stage))
      return bad(`Stage must be one of: ${DEAL_STAGES.join(", ")}.`);
    out.stage = body.stage;
  }
  if (body?.valueUsd !== undefined && body?.valueUsd !== null) {
    const v = typeof body.valueUsd === "number" ? body.valueUsd
      : typeof body.valueUsd === "string" && body.valueUsd.trim() !== "" ? Number(body.valueUsd) : NaN;
    if (!Number.isFinite(v) || v < 0) return bad("Deal value must be a number of 0 or more.");
    out.valueUsd = String(v);
  }
  return { ok: true, value: out };
}

export function validateTaskPatch(body: any): Validated<{ status: string; title?: string }> {
  const status = body?.status ?? "done"; // absent = done: the long-standing PATCH contract
  if (!(TASK_STATUSES as readonly string[]).includes(status))
    return bad(`Task status must be one of: ${TASK_STATUSES.join(", ")}.`);
  if (body?.title !== undefined && (typeof body.title !== "string" || !body.title.trim()))
    return bad("Task title must be non-empty text.");
  return { ok: true, value: { status, ...(body?.title !== undefined ? { title: body.title } : {}) } };
}

/** Scheduler-preview numbers. Absent/empty = planner default; present but
 *  NaN/negative/zero (spacing, horizon) is a 400, never silently planned
 *  around; oversized values clamp (newLimit already clamped at 500). */
export function parsePreviewParams(q: any): Validated<{
  newLimit: number; spacingMinutes?: number; horizonDays?: number }> {
  const num = (name: string, raw: any): Validated<number | undefined> => {
    if (raw === undefined || raw === null || raw === "") return { ok: true, value: undefined };
    if (typeof raw !== "number" && typeof raw !== "string") return bad(`${name} must be a number.`);
    const v = Number(raw);
    if (!Number.isFinite(v)) return bad(`${name} must be a number.`);
    return { ok: true, value: v };
  };
  const nl = num("newLimit", q?.newLimit); if (!nl.ok) return nl;
  if (nl.value !== undefined && nl.value < 0) return bad("newLimit must be 0 or more.");
  const sp = num("spacingMinutes", q?.spacingMinutes); if (!sp.ok) return sp;
  if (sp.value !== undefined && sp.value <= 0) return bad("spacingMinutes must be more than 0.");
  const hz = num("horizonDays", q?.horizonDays); if (!hz.ok) return hz;
  if (hz.value !== undefined && hz.value <= 0) return bad("horizonDays must be more than 0.");
  return { ok: true, value: {
    newLimit: Math.min(Math.floor(nl.value ?? 100), 500),
    ...(sp.value !== undefined ? { spacingMinutes: Math.min(sp.value, 1440) } : {}),
    ...(hz.value !== undefined ? { horizonDays: Math.min(hz.value, 90) } : {}),
  } };
}

/** Cost per booked call with the sample size attached (S3-9). Refuses to
 *  present a ratio built on a handful of sends as a decision. */
export function costPerCall(input: { spendUsd: number; bookedCalls: number; prospectsSent: number; wonDeals?: number; revenueUsd?: number }) {
  const enough = input.prospectsSent >= 200;
  return {
    spendUsd: Number(input.spendUsd.toFixed(2)), bookedCalls: input.bookedCalls, prospectsSent: input.prospectsSent,
    costPerBookedCallUsd: input.bookedCalls ? Number((input.spendUsd / input.bookedCalls).toFixed(2)) : null,
    costPerProspectUsd: input.prospectsSent ? Number((input.spendUsd / input.prospectsSent).toFixed(4)) : null,
    wonDeals: input.wonDeals ?? 0, revenueUsd: input.revenueUsd ?? 0,
    sampleSize: { prospectsSent: input.prospectsSent, bookedCalls: input.bookedCalls, enoughToDecide: enough },
    note: !input.bookedCalls ? "No booked calls yet, so there is no cost per call — only spend. The system will not invent a ratio."
      : enough ? "Sample is big enough to compare segments (200+ prospects)."
      : `Only ${input.prospectsSent} prospects sent. This number is a weather report, not a decision — wait for ~200.`,
  };
}

/** Weekly report draft (mock wording, real numbers). Draft only: the owner reads
 *  it on Today; nothing is emailed anywhere by this function. */
export function weeklyReportDraft(m: { sent: number; replies: number; positive: number; booked: number; won: number; bounces: number; unsubscribes: number; reviewQueue: number; spendUsd: number; demo?: boolean; weekOf?: string }) {
  const pct = (n: number) => m.sent ? `${((n / m.sent) * 100).toFixed(1)}%` : "—";
  const cpc = costPerCall({ spendUsd: m.spendUsd, bookedCalls: m.booked, prospectsSent: m.sent, wonDeals: m.won });
  const lines = [
    `Week of ${m.weekOf ?? new Date().toISOString().slice(0, 10)}${m.demo ? " (DEMO numbers — Mailpit only, no real email)" : ""}`,
    `Sent ${m.sent} · replies ${m.replies} (${pct(m.replies)}) · positive ${m.positive} · calls booked ${m.booked} · won ${m.won}`,
    m.demo ? `Bounces ${m.bounces} simulated (demo — Mailpit never bounces, so no rate is measured) · unsubscribes ${m.unsubscribes} · waiting for your review: ${m.reviewQueue}`
      : `Bounces ${m.bounces} (${pct(m.bounces)}) · unsubscribes ${m.unsubscribes} · waiting for your review: ${m.reviewQueue}`,
    `Spend $${cpc.spendUsd} · cost per booked call ${cpc.costPerBookedCallUsd == null ? "not yet" : "$" + cpc.costPerBookedCallUsd}. ${cpc.note}`,
    m.sent && m.bounces / m.sent > 0.03 ? "Watch: bounce rate is over the 3% line. Fix list quality before more volume." :
    m.positive === 0 && m.sent >= 300 ? "Watch: 300+ sent with no positives. That is an offer problem, not a volume problem — review the offer." :
    m.reviewQueue > 20 ? "Watch: the review queue is the bottleneck. Twenty minutes there unblocks the week." :
    "Nothing is on fire. Keep the list quality and let follow-ups compound.",
  ];
  return { title: "Weekly report (draft)", body: lines.join("\n"), lines, metrics: m, costPerCall: cpc, draft: true,
    note: "Draft with real counts and template wording (AI polish needs a key). Not sent anywhere." };
}
