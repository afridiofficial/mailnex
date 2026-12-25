// Wave-2 worker jobs: due follow-ups (planned + Redis slot reservation),
// daily mailbox health, self-healing sweeper, verification, IMAP sweep.
// Every email still exits through the ONE sender in index.ts (canSend +
// finalCheck, suppression last). Demo: Mailpit only, IMAP refuses, mock verify.
import { and, desc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { db, bookings, campaigns, deadLetters, drafts, enrollments, leads, mailboxHealthEvents, mailboxes,
  messages, audits, companies, outbox, ownerProfile, reminders, sequenceSteps, tasks, verifications } from "@ces/db";
import { config, QUEUES } from "@ces/shared";
import { getVerifier, healthDecisions, invalidRate, lintDraft, logAction, logEvent, planFromDb, planSweep, queues,
  renderTemplate, reserveSendSlot, getSettings, SEQUENCE_DELAY_DAYS } from "@ces/core";
import { syncImapMailbox } from "@ces/email";

const BUMPS: Record<number, string> = {
  2: "One practical note: I check browser and server events side by side, confirm deduplication, then verify the numbers against real orders before changing anything. If they already agree, I will tell you that and stop there.\n\nWorth a look?\n\n- MailNex Owner, example.com\n\nNot relevant? Reply \"stop\" and I won't email you again.",
  3: "One practical thought: fix the measurement first, then the page. Without trustworthy events every CRO test is a guess.\n\nHappy to put the findings on one page if that helps.\n\n- MailNex Owner, example.com\n\nNot relevant? Reply \"stop\" and I won't email you again.",
  4: "Last note from me. If the timing is wrong, no problem at all — reply \"later\" and I will close the loop. If ads or conversion are on this quarter's list, I can re-check things fresh.\n\n- MailNex Owner, example.com\n\nNot relevant? Reply \"stop\" and I won't email you again.",
};

/** Due follow-ups + due step-1 enrollments. Same planFromDb() as the preview
 *  API; slots are then reserved atomically in Redis so two workers (or a
 *  restart) cannot take the last slot twice. Not-yet-due plans are written
 *  back as nextSendAt instead of queued early. */
export async function runDueFollowups(redis: any, opts: { demoWindowOverride?: boolean; limit?: number } = {}) {
  const [me] = await db.select().from(ownerProfile);
  if (me?.paused) { await logEvent("scheduler.skipped_paused", {}); return { paused: true }; }
  const now = new Date();
  const plan = await planFromDb({ dueOnly: true, now }, { demoWindowOverride: opts.demoWindowOverride, now });
  let queued = 0, rescheduled = 0, slotRefused = 0;
  for (const p of plan.planned.slice(0, opts.limit ?? 50)) {
    if (+p.sendAt > +now + 60e3) { // caps/spacing/window pushed it out: remember, don't queue early
      await db.update(enrollments).set({ nextSendAt: p.sendAt }).where(eq(enrollments.id, p.candidateId));
      rescheduled++; continue;
    }
    const [enr] = await db.select().from(enrollments).where(eq(enrollments.id, p.candidateId));
    if (!enr || enr.status !== "active") continue;
    const [lead] = await db.select().from(leads).where(eq(leads.id, enr.leadId));
    const [box] = await db.select().from(mailboxes).where(eq(mailboxes.id, p.mailboxId));
    if (!lead || !box) continue;
    const slot = await reserveSendSlot(redis, { mailboxId: p.mailboxId, slotAt: p.sendAt, dailyCap: box.dailyCap,
      spacingMinutes: p.lane === "slow" ? 36 : 12, idempotencyKey: p.idempotencyKey, globalCap: me?.dailySendCap ?? 50 });
    if (!slot.ok) {
      await db.update(enrollments).set({ nextSendAt: slot.retryAt }).where(eq(enrollments.id, enr.id));
      await logAction("scheduler.slot_refused", { enrollmentId: enr.id, code: slot.code, retryAt: slot.retryAt?.toISOString() });
      slotRefused++; continue;
    }
    // Copy: draft for this step > the campaign's own sequence template
    // (rendered with this prospect's audit) > claim-free bump. A disabled
    // step is skipped by advancing, never sent.
    const [seqRow] = await db.select().from(sequenceSteps)
      .where(and(eq(sequenceSteps.campaignId, enr.campaignId), eq(sequenceSteps.stepNumber, p.step)));
    if (seqRow && seqRow.enabled === false) { await advanceEnrollment(enr.id, p.step); continue; }
    const [draft] = await db.select().from(drafts)
      .where(and(eq(drafts.leadId, lead.id), eq(drafts.stepNumber, p.step))).orderBy(desc(drafts.createdAt)).limit(1);
    const seq = draft ? undefined : seqRow;
    const [prev] = await db.select().from(messages)
      .where(and(eq(messages.enrollmentId, enr.id), eq(messages.direction, "outbound"))).orderBy(desc(messages.createdAt)).limit(1);
    const [camp] = await db.select().from(campaigns).where(eq(campaigns.id, enr.campaignId));
    const [company] = lead.companyId ? await db.select().from(companies).where(eq(companies.id, lead.companyId)) : [undefined];
    const [audit] = lead.companyId ? await db.select().from(audits).where(eq(audits.companyId, lead.companyId))
      .orderBy(desc(audits.createdAt)).limit(1) : [undefined];
    const findings: any = audit?.findings ?? {};
    const pains: string[] = (audit?.painPoints as string[]) ?? findings.painPoints ?? [];
    const painIds: string[] = findings.painPointIds ?? [];
    const vars = { firstName: lead.firstName ?? "there", company: company?.name ?? "your store",
      observation: pains[Math.min(p.step - 1, Math.max(0, pains.length - 1))]
        ?? "I had a look and there are a couple of tracking and conversion questions I could not answer from the outside.",
      offer: camp?.offer ?? "I fix server-side tracking and conversion leaks for Shopify and WooCommerce fashion and beauty brands.",
      signature: me?.signature ?? "MailNex Owner\nexample.com" };
    const subject = draft?.subject ?? (seq ? renderTemplate(seq.subject, vars)
      : (prev ? `Re: ${prev.subject.replace(/^Re:\s*/i, "")}` : "Quick follow-up"));
    const text = draft?.body ?? (seq ? renderTemplate(seq.body, vars) : BUMPS[p.step] ?? BUMPS[4]);
    const claimTrace: string[] = draft ? ((draft.claimTrace as string[]) ?? [])
      : seq && /\{\{\s*observation\s*\}\}/.test(seq.body) && painIds.length
        ? [painIds[Math.min(p.step - 1, painIds.length - 1)]] : [];
    const lint = lintDraft({ subject, body: text, claimTrace, observations: findings.observations ?? [], step: p.step });
    await db.update(enrollments).set({ mailboxId: p.mailboxId }).where(eq(enrollments.id, enr.id)); // sticky from now on
    await queues()[QUEUES.sender].add(p.isFollowUp ? "followup-send" : "scheduled-send", {
      demo: config.sendingMode === "demo", demoWindowOverride: plan.demoWindowOverride,
      to: lead.email, subject, text, approved: draft ? draft.status === "approved" : true,
      leadId: lead.id, draftId: draft?.id, enrollmentId: enr.id, campaignId: enr.campaignId, mailboxId: p.mailboxId, step: p.step,
      kind: p.step > 1 ? "followup" : "cold",
      advance: true, confidence: draft ? (draft.confidence ?? 85) / 100 : 0.85, lintClean: lint.clean,
      inReplyTo: (prev?.headers as any)?.["Message-ID"], idempotencyKey: p.idempotencyKey,
    }, { attempts: 3, jobId: p.idempotencyKey.replace(/:/g, "-") });
    queued++;
  }
  const summary = { planned: plan.planned.length, queued, rescheduled, slotRefused, skipped: plan.skipped.length, demoWindowOverride: plan.demoWindowOverride };
  await logEvent("scheduler.followups_ran", summary);
  return { ...summary, skippedReasons: plan.skipped.slice(0, 10) };
}

/** Advance after a SUCCESSFUL send only (sender calls this). Reads the
 *  campaign's own sequence rows: offsets are days from step 1, disabled
 *  steps are skipped. Campaigns with no rows keep the PRD 0/3/7/14. */
export async function advanceEnrollment(enrollmentId: string, sentStep: number) {
  const [enr] = await db.select().from(enrollments).where(eq(enrollments.id, enrollmentId));
  if (!enr) return { finished: true };
  const rows = await db.select().from(sequenceSteps).where(eq(sequenceSteps.campaignId, enr.campaignId));
  const steps = rows.length
    ? rows.map((r) => ({ step: r.stepNumber, delayDays: r.delayDays, enabled: r.enabled !== false })).sort((a, b) => a.step - b.step)
    : SEQUENCE_DELAY_DAYS.map((d, i) => ({ step: i + 1, delayDays: d, enabled: true }));
  const current = steps.find((x) => x.step === sentStep);
  const next = steps.find((x) => x.step > sentStep && x.enabled);
  if (!next) {
    await db.update(enrollments).set({ status: "finished", nextSendAt: null, lastSentAt: new Date() } as any).where(eq(enrollments.id, enrollmentId));
    return { finished: true };
  }
  const gapDays = Math.max(1, next.delayDays - (current?.delayDays ?? 0));
  const nextSendAt = new Date(Date.now() + gapDays * 86400e3);
  await db.update(enrollments).set({ currentStep: next.step, nextSendAt, lastSentAt: new Date() } as any).where(eq(enrollments.id, enrollmentId));
  return { finished: false, next: next.step, nextSendAt, gapDays };
}
export async function runHealthDaily() {
  const rows = await healthDecisions(); const applied: any[] = [];
  for (const { mailbox, decision } of rows) {
    await db.update(mailboxes).set({ healthScore: decision.score, status: decision.to as any, restedUntil: decision.restedUntil } as any)
      .where(eq(mailboxes.id, mailbox.id));
    await db.insert(mailboxHealthEvents).values({ mailboxId: mailbox.id, score: decision.score,
      data: { reasons: decision.reasons, from: decision.from, to: decision.to, message: decision.message, daily: true } as any });
    if (decision.changed) {
      await logAction(decision.to === "resting" ? "mailbox.rested" : "mailbox.health_changed",
        { mailboxId: mailbox.id, email: mailbox.email, previous: decision.from, to: decision.to, score: decision.score, message: decision.message });
      applied.push({ email: mailbox.email, from: decision.from, to: decision.to });
    }
  }
  await logEvent("mailbox.health_daily", { checked: rows.length, applied: applied.length, demo: config.sendingMode === "demo" });
  return { checked: rows.length, applied };
}

export async function runSweep(redis: any) {
  const now = new Date();
  const [undispatched, upcoming, dueReminders, queuedMsgs, sendingMsgs, stuckEnr, dl] = await Promise.all([
    db.select().from(outbox).where(isNull(outbox.dispatchedAt)).limit(100),
    db.select().from(bookings).where(and(eq(bookings.status, "confirmed"), gte(bookings.startsAt, now))),
    db.select({ r: reminders, b: bookings }).from(reminders).leftJoin(bookings, eq(reminders.bookingId, bookings.id))
      .where(and(isNull(reminders.sentAt), lte(reminders.dueAt, now))).limit(50),
    db.select().from(messages).where(eq(messages.status, "queued")).limit(50),
    db.select().from(messages).where(eq(messages.status, "sending")).limit(50),
    db.select().from(enrollments).where(and(eq(enrollments.status, "active"), isNull(enrollments.nextSendAt))).limit(50),
    db.select().from(deadLetters).where(gte(deadLetters.createdAt, new Date(+now - 86400e3))),
  ]);
  const reminderRows = upcoming.length ? await db.select().from(reminders)
    .where(inArray(reminders.bookingId, upcoming.map((b) => b.id))) : [];
  const heartbeat = await redis.get("worker:heartbeat").catch(() => null);
  const actions = planSweep({ now, reminderSequence: (await getSettings()).wave6.reminderSequence,
    outboxUndispatched: undispatched, deadLetters24h: dl.length,
    bookingsUpcoming: upcoming.map((b) => ({ ...b, reminderKinds: reminderRows.filter((r) => r.bookingId === b.id).map((r) => r.kind) })),
    remindersDue: dueReminders.map(({ r, b }) => ({ ...r, bookingStatus: b?.status, startsAt: b?.startsAt })),
    queuedMessages: queuedMsgs, sendingMessages: sendingMsgs, enrollmentsStuck: stuckEnr,
    workerHeartbeatAt: heartbeat ? new Date(heartbeat) : new Date() }); // we ARE the worker; stale check is for external monitors
  const done: string[] = [];
  for (const a of actions) {
    try {
      if (a.kind === "outbox_redispatch") {
        const [row] = await db.select().from(outbox).where(eq(outbox.id, a.id!));
        if (row) { await queues()[row.queue]?.add(row.jobName, row.payload as any, { jobId: row.dedupeKey, attempts: 3 });
          await db.update(outbox).set({ dispatchedAt: new Date() }).where(eq(outbox.id, row.id)); }
      } else if (a.kind === "reminder_create") {
        await db.insert(reminders).values({ bookingId: a.id!, kind: String(a.data!.reminderKind), dueAt: new Date(String(a.data!.dueAt)) }).onConflictDoNothing();
      } else if (a.kind === "reminder_cancel") {
        await db.update(reminders).set({ sentAt: new Date() }).where(eq(reminders.id, a.id!));
      } else if (a.kind === "reminder_send") {
        const hit = dueReminders.find(({ r }) => r.id === a.id);
        if (hit?.b) await queues()[QUEUES.sender].add("reminder", { transactional: true, to: hit.b.email,
          subject: "Reminder: your call with MailNex Owner",
          text: `Hi ${hit.b.name}, reminder for your call at ${hit.b.startsAt.toISOString()} (${hit.b.timezone}).`,
          idempotencyKey: `reminder-${hit.r.id}` }, { jobId: `reminder-${hit.r.id}` });
        await db.update(reminders).set({ sentAt: new Date() }).where(eq(reminders.id, a.id!));
      } else if (a.kind === "enrollment_reschedule") {
        await db.update(enrollments).set({ nextSendAt: new Date() }).where(eq(enrollments.id, a.id!));
      } else if (a.kind === "message_stuck_task") {
        const title = `Stuck queued message ${a.id} — confirm before any resend`;
        const [existing] = await db.select().from(tasks).where(and(eq(tasks.title, title), eq(tasks.status, "open")));
        if (!existing) await db.insert(tasks).values({ title });
      } else if (a.kind === "message_sending_stale_task") {
        // Ambiguous send: task only, never resend/requeue. Same open-title
        // dedupe as stuck-queued, so repeated sweeps don't pile up tasks;
        // closing the task while still stale re-tasks on the next sweep.
        const title = `Stale "sending" message ${a.id} — check Sent folder before any resend`;
        const [existing] = await db.select().from(tasks).where(and(eq(tasks.title, title), eq(tasks.status, "open")));
        if (!existing) await db.insert(tasks).values({ title,
          ...(a.data?.leadId ? { leadId: String(a.data.leadId) } : {}) });
      } else if (a.kind === "dead_letters_alert") {
        const title = "Dead-letter jobs piling up — read the newest error";
        const [existing] = await db.select().from(tasks).where(and(eq(tasks.title, title), eq(tasks.status, "open")));
        if (!existing) await db.insert(tasks).values({ title });
      }
      done.push(a.kind);
    } catch (e: any) { console.error("sweep", a.kind, e.message); }
  }
  if (done.length) await logAction("system.swept", { actions: done, messages: actions.map((a) => a.message).slice(0, 10) });
  return { actions: done.length, kinds: done };
}

export async function runVerification(opts: { leadIds?: string[]; listTag?: string; limit?: number } = {}) {
  const verifier = getVerifier();
  const rows = opts.leadIds?.length ? await db.select().from(leads).where(inArray(leads.id, opts.leadIds))
    : opts.listTag ? await db.select().from(leads).where(eq(leads.listTag, opts.listTag)).limit(opts.limit ?? 500)
    : await db.select().from(leads).where(inArray(leads.status, ["new", "verified"])).limit(opts.limit ?? 200);
  const results = [];
  for (const l of rows) {
    const r = await verifier.verify(l.email);
    await db.insert(verifications).values({ leadId: l.id, provider: r.provider, status: r.status, detail: r.detail as any, checkedAt: r.checkedAt });
    if (r.status === "invalid")
      await db.update(enrollments).set({ status: "paused" }).where(and(eq(enrollments.leadId, l.id), eq(enrollments.status, "active")));
    results.push(r);
  }
  const q = invalidRate(results);
  await logEvent("verification.ran", { provider: verifier.name, live: verifier.live, ...q });
  return { provider: verifier.name, live: verifier.live, ...q };
}

/** Live IMAP sweep. Demo / no credentials: returns the plain refusal, contacts
 *  nothing. Untested live until the owner's first mailbox in pilot. */
export async function runImapSweep() {
  if (config.sendingMode === "demo")
    return { skipped: "Demo mode: IMAP is off and no mailbox is contacted. Fixture replies drive the inbox here." };
  const boxes = (await db.select().from(mailboxes)).filter((b) => b.connectionType !== "local" && b.encryptedCredentials && b.status !== "burned");
  let fetched = 0; const notes: string[] = [];
  for (const b of boxes) {
    try {
      const seen = (await db.select({ k: messages.idempotencyKey }).from(messages).where(eq(messages.direction, "inbound")).limit(2000))
        .map((r) => r.k).filter(Boolean) as string[];
      const preset = /google|gmail/.test(b.provider) ? "google" : /microsoft|outlook/.test(b.provider) ? "microsoft" : /zoho/.test(b.provider) ? "zoho" : "generic";
      const r = await syncImapMailbox({ preset, host: b.imapHost ?? undefined, port: b.imapPort ?? undefined,
        username: b.username ?? b.email, encryptedCredentials: b.encryptedCredentials!,
        state: (b as any).imapState ?? {}, ownEmails: [b.email], seenMessageIds: seen });
      await db.update(mailboxes).set({ imapState: r.state, lastSyncAt: new Date(), lastError: null } as any).where(eq(mailboxes.id, b.id));
      for (const m of r.messages) {
        fetched++;
        await queues()[QUEUES.replySync].add("inbound", { inbound: { from: m.from, to: m.to[0], subject: m.subject,
          body: m.bodyText, headers: m.headers }, idempotencyKey: m.rfcMessageId ?? `imap-${b.id}-${m.folder}-${m.uid}` });
      }
      notes.push(...r.notes);
    } catch (e: any) {
      await db.update(mailboxes).set({ lastError: String(e.message).slice(0, 300), status: /login|auth|credentials/i.test(e.message) ? "disconnected" : b.status } as any).where(eq(mailboxes.id, b.id));
      notes.push(`${b.email}: ${String(e.message).slice(0, 200)}`);
    }
  }
  await logEvent("imap.swept", { mailboxes: boxes.length, fetched });
  return { mailboxes: boxes.length, fetched, notes };
}
export { campaigns };
