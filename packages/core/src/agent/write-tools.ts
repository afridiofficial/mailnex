// WRITE-SAFE tools (reversible, no prospect contact, logged) and
// CONFIRM-FIRST tools (an approval card with exactly what will happen;
// nothing runs until the owner approves that card).
//
// Sending tools only QUEUE a job. The worker's one sender still runs
// canSend + finalCheck with suppression last, so an approved card cannot
// email a suppressed person, beat a cap, or send in demo to a real address.
import { and, count, desc, eq, gte, inArray, isNull } from "drizzle-orm";
import { agentMemory, availabilityOverrides, availabilityRules, bookings, campaigns, db, deals,
  drafts, events, leads, mailboxes, messages, ownerProfile, sequenceSteps, suppressions,
  tasks, threads } from "@ces/db";
import { config, normalizeEmail, QUEUES } from "@ces/shared";
import { logAction, queues } from "../index.ts";
import { fetchAudit, scoreLead } from "../audit.ts";
import { weeklyReportDraft } from "../ops.ts";
import { polishWeeklyReport } from "../ai-pipelines.ts";
import { markDealWon } from "../pipeline.ts";
import { validateRules } from "../rules.ts";
import { getSettings, saveSettings } from "../app-settings.ts";
import { createCampaign, launchCampaign } from "../campaigns.ts";
import { redactSecrets } from "../secrets.ts";
import { demo, findBooking, findById, findCampaign, findDeal, findLead, findMailbox, findTask,
  findThread, profile } from "./shared.ts";
import { ToolError, bool, num, obj, str, type AgentTool } from "./types.ts";

const STAGES = ["replied", "qualified", "call_booked", "call_done", "proposal_sent", "lost", "nurture"];

export const WRITE_TOOLS: AgentTool[] = [
  { name: "create_task", tier: "write_safe",
    parameters: obj({ title: str("What needs doing, in the owner's words"), dueAt: str("ISO date/time, optional"), lead: str("Optional prospect id or email") }, ["title"]),
    description: "Create a task for the owner, optionally tied to a prospect and a due time.",
    summary: (a) => `Create task: ${a.title}`,
    handler: async (a) => {
      const lead = a.lead ? await findLead(a.lead) : null;
      const due = a.dueAt ? new Date(a.dueAt) : undefined;
      if (due && Number.isNaN(due.getTime())) throw new ToolError("That due date could not be read. Use an ISO date like 2026-12-15.");
      const [t] = await db.insert(tasks).values({ title: a.title, leadId: lead?.id, dueAt: due }).returning();
      await logAction("task.created", { taskId: t.id, title: t.title, via: "agent" }, "agent");
      return { task: t };
    } },
  { name: "update_task", tier: "write_safe",
    parameters: obj({ taskId: str("Task id"), title: str("New title"), status: { type: "string", enum: ["open", "done"], description: "open or done" }, dueAt: str("ISO date/time") }, ["taskId"]),
    description: "Rename, reschedule, complete or reopen a task.",
    handler: async (a) => {
      const before = await findTask(a.taskId);
      const [t] = await db.update(tasks).set({ title: a.title ?? before.title, status: a.status ?? before.status,
        dueAt: a.dueAt ? new Date(a.dueAt) : before.dueAt }).where(eq(tasks.id, before.id)).returning();
      await logAction("task.updated", { taskId: t.id, previous: before.status, to: t.status, via: "agent" }, "agent");
      return { task: t, previous: { title: before.title, status: before.status } };
    } },
  { name: "add_memory", tier: "write_safe",
    parameters: obj({ content: str("The fact, preference or decision, in one or two sentences"),
      kind: { type: "string", enum: ["fact", "preference", "decision"], description: "fact | preference | decision" } }, ["content"]),
    description: "Remember something the owner told you (offer, voice, a decision). Never store secrets or invented proof — key-like text is redacted before saving.",
    summary: (a) => `Remember: ${String(a.content).slice(0, 120)}`,
    handler: async (a) => {
      const cleaned = redactSecrets(a.content);
      const [m] = await db.insert(agentMemory).values({ kind: a.kind ?? "fact", content: cleaned.text, source: "owner" }).returning();
      await logAction("agent.memory_added", { memoryId: m.id, kind: m.kind }, "agent");
      return { memory: m, ...(cleaned.redacted.length ? { warning: "Key-like text was redacted before saving. Secrets belong in Settings or the private .env, never in memory." } : {}) };
    } },
  { name: "add_lead_note", tier: "write_safe",
    parameters: obj({ lead: str("Prospect id or email"), note: str("Note to append") }, ["lead", "note"]),
    description: "Append a dated note to a prospect record.",
    handler: async (a) => {
      const lead = await findLead(a.lead);
      const line = `[${new Date().toISOString().slice(0, 10)}] ${a.note}`;
      const [l] = await db.update(leads).set({ notes: lead.notes ? `${lead.notes}\n${line}` : line })
        .where(eq(leads.id, lead.id)).returning();
      await logAction("lead.note_added", { leadId: l.id, via: "agent" }, "agent");
      return { leadId: l.id, email: l.email, notes: l.notes };
    } },
  { name: "update_prospect", tier: "write_safe",
    parameters: obj({ lead: str("Prospect id or email"), firstName: str("First name"), title: str("Job title"),
      country: str("Country code"), listTag: str("List/tag name") }, ["lead"]),
    description: "Fix safe prospect fields (name, title, country, tag). Email, score, status and suppression are not editable here.",
    handler: async (a) => {
      const lead = await findLead(a.lead);
      const patch: any = {}; for (const k of ["firstName", "title", "country", "listTag"]) if (a[k]) patch[k] = a[k];
      if (!Object.keys(patch).length) throw new ToolError("Nothing to change — give a name, title, country or tag.");
      const [l] = await db.update(leads).set(patch).where(eq(leads.id, lead.id)).returning();
      await logAction("lead.updated", { leadId: l.id, fields: Object.keys(patch), via: "agent" }, "agent");
      return { lead: { id: l.id, email: l.email, firstName: l.firstName, title: l.title, country: l.country, listTag: l.listTag } };
    } },
  { name: "move_deal_stage", tier: "write_safe",
    parameters: obj({ dealId: str("Deal id"), stage: { type: "string", enum: STAGES, description: "New stage (won needs move_deal_won, with approval)" }, notes: str("Optional note") }, ["dealId", "stage"]),
    description: "Move a deal between open stages. Won is a separate confirm-first tool because it suppresses a client.",
    handler: async (a) => {
      const before = await findDeal(a.dealId);
      if (before.stage === "won") throw new ToolError("That deal is won and the client is suppressed from cold email. Moving it back is the owner's call in the pipeline screen, not chat.");
      const [d] = await db.update(deals).set({ stage: a.stage, notes: a.notes ?? before.notes })
        .where(eq(deals.id, before.id)).returning();
      await logAction("deal.stage_changed", { dealId: d.id, previous: before.stage, to: d.stage, via: "agent" }, "agent");
      return { deal: d, previous: before.stage };
    } },
  { name: "create_campaign_draft", tier: "write_safe",
    parameters: obj({ name: str("Campaign name"), offer: str("The offer, in the owner's confirmed words"), icp: str("Who it is for"),
      dailyCap: num("Campaign daily cap (caps still apply per mailbox and globally)") }, ["name", "offer"]),
    description: "Create a DRAFT campaign. It enrolls nobody and sends nothing; launching needs approval, and tracking starts from the owner's defaults (off unless he changed them).",
    summary: (a) => `Create draft campaign "${a.name}" (sends nothing)`,
    handler: async (a) => {
      const c = await createCampaign({ name: a.name, offer: a.offer, icp: a.icp, dailyCap: a.dailyCap ?? 30 }, "agent");
      return { campaign: c, note: "Draft with the 4-step sequence: nobody enrolled, nothing sent, tracking from the owner's defaults. Launch needs the checklist plus an approval card." };
    } },
  { name: "update_campaign_settings", tier: "write_safe",
    parameters: obj({ campaign: str("Campaign id or name"), name: str("New name"), icp: str("Who it is for") }, ["campaign"]),
    description: "Rename a campaign or edit its ICP note. Caps, status and tracking are confirm-first tools.",
    handler: async (a) => {
      const camp = await findCampaign(a.campaign);
      const patch: any = {}; if (a.name) patch.name = a.name; if (a.icp) patch.icp = a.icp;
      if (!Object.keys(patch).length) throw new ToolError("Give a new name or an ICP note.");
      const [c] = await db.update(campaigns).set(patch).where(eq(campaigns.id, camp.id)).returning();
      await logAction("campaign.updated", { campaignId: c.id, fields: Object.keys(patch), via: "agent" }, "agent");
      return { campaign: c, previous: { name: camp.name, icp: camp.icp } };
    } },
  { name: "run_audit", tier: "write_safe",
    parameters: obj({ url: str("Store URL") }, ["url"]),
    description: "Run the real fetch audit (platform, tracking, CRO observations with evidence and confidence). Demo is locked to example.com; prospect audits unlock with an uploaded list in pilot.",
    handler: async (a) => {
      if (demo() && !/ownerhassan\.com/.test(a.url))
        throw new ToolError("Demo environment: live audit is limited to example.com (your own site). Prospect audits unlock with your uploaded list in pilot — the agent cannot widen that lock.");
      const audit = await fetchAudit(a.url);
      await logAction("audit.completed", { url: audit.url, platform: audit.platform, via: "agent" }, "agent");
      return { audit: { ...audit, observations: audit.observations?.slice(0, 20) }, score: scoreLead({ audit, hasWebsite: true }),
        note: "Absence in page source is 'could not observe', never 'they do not have it'." };
    } },
  { name: "generate_weekly_report", tier: "write_safe", parameters: obj({ days: num("Window, default 7") }),
    description: "Weekly report draft with real counts. Draft only — not emailed anywhere.",
    handler: async (a) => {
      const days = Math.min(90, Math.max(1, Math.floor(a.days ?? 7)));
      const since = new Date(Date.now() - days * 86400e3);
      const [msgs, ev, review, booked, won, positive] = await Promise.all([
        db.select({ direction: messages.direction, kind: messages.kind, createdAt: messages.createdAt }).from(messages).where(gte(messages.createdAt, since)),
        db.select().from(events).where(gte(events.createdAt, since)),
        db.select({ c: count() }).from(drafts).where(eq(drafts.status, "pending_approval")).then((r) => r[0].c),
        db.select({ c: count() }).from(bookings).where(gte(bookings.createdAt, since)).then((r) => r[0].c),
        db.select({ c: count() }).from(deals).where(eq(deals.stage, "won")).then((r) => r[0].c),
        db.select({ c: count() }).from(threads).where(inArray(threads.classification, ["interested", "meeting_ready", "asks_for_findings"])).then((r) => r[0].c)]);
      const { aiRuns } = await import("@ces/db");
      const runs = await db.select().from(aiRuns).where(gte(aiRuns.createdAt, since));
      return polishWeeklyReport(weeklyReportDraft({ sent: msgs.filter((m) => m.direction === "outbound" && ["cold", "followup"].includes(m.kind)).length,
        replies: msgs.filter((m) => m.direction === "inbound").length, positive, booked, won,
        bounces: ev.filter((e) => /bounce/.test(e.type)).length,
        unsubscribes: ev.filter((e) => /unsubscribe/.test(e.type)).length,
        reviewQueue: review, spendUsd: runs.reduce((s, r) => s + Number(r.costUsd ?? 0), 0), demo: demo() }));
    } },
  { name: "draft_reply", tier: "write_safe",
    parameters: obj({ threadId: str("Thread id"), body: str("The draft text. No invented proof, no price the owner has not confirmed."), subject: str("Optional subject") }, ["threadId", "body"]),
    description: "Save a reply draft into the review queue. It does NOT send; price/proposal/complaint text always needs the owner's exact-text approval.",
    summary: () => "Save a reply draft to review (does not send)",
    handler: async (a) => {
      const thread = await findThread(a.threadId);
      const [d] = await db.insert(drafts).values({ leadId: thread.leadId, kind: "reply",
        subject: a.subject ?? `Re: ${thread.subject ?? "your store"}`, body: a.body,
        status: "pending_approval", reviewReason: "Agent draft — the owner approves the exact text before any send" }).returning();
      await logAction("draft.reply_created", { draftId: d.id, threadId: thread.id, via: "agent" }, "agent");
      return { draft: d, note: "In the review queue. Nothing was sent." };
    } },
  { name: "update_signature", tier: "write_safe",
    parameters: obj({ signature: str("Full signature text"), businessAddress: str("Business address (needed before real sending)") }),
    description: "Update the email signature and/or business address.",
    handler: async (a) => {
      const p = await profile(); const patch: any = {};
      if (a.signature) patch.signature = a.signature;
      if (a.businessAddress) patch.businessAddress = a.businessAddress;
      if (!Object.keys(patch).length) throw new ToolError("Give a signature or a business address.");
      await db.update(ownerProfile).set(patch);
      await logAction("settings.updated", { fields: Object.keys(patch), via: "agent" }, "agent");
      return { updated: Object.keys(patch), previous: { signature: p?.signature, businessAddress: p?.businessAddress } };
    } },
  { name: "update_availability", tier: "write_safe",
    parameters: obj({ dayOff: str("Date to take off, YYYY-MM-DD"), note: str("Optional note"),
      rules: { type: "array", description: "Full weekly windows [{weekday 0=Sun..6, startTime HH:MM, endTime HH:MM}] in Asia/Dhaka. Replaces all windows." } }),
    description: "Take a day off, or replace the weekly booking windows (Asia/Dhaka). /book uses them immediately.",
    handler: async (a) => {
      if (a.dayOff) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(a.dayOff)) throw new ToolError("Give a date like 2026-12-25.");
        const [o] = await db.insert(availabilityOverrides).values({ date: a.dayOff, isOff: true, note: a.note })
          .onConflictDoUpdate({ target: availabilityOverrides.date, set: { isOff: true, note: a.note } }).returning();
        await logAction("availability.override", { date: o.date, via: "agent" }, "agent");
        return { dayOff: o };
      }
      if (!Array.isArray(a.rules) || !a.rules.length) throw new ToolError("Give a dayOff date, or the full list of weekly windows.");
      for (const r of a.rules) {
        if (!(r.weekday >= 0 && r.weekday <= 6) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(r.startTime ?? "")
          || !/^([01]\d|2[0-3]):[0-5]\d$/.test(r.endTime ?? "") || r.startTime >= r.endTime)
          throw new ToolError("Every window needs weekday 0–6 and HH:MM times that end after they start.");
      }
      const before = await db.select().from(availabilityRules);
      const rules = await db.transaction(async (tx) => { await tx.delete(availabilityRules);
        return tx.insert(availabilityRules).values(a.rules.map((r: any) => ({ weekday: r.weekday,
          startTime: r.startTime, endTime: r.endTime, timezone: "Asia/Dhaka" }))).returning(); });
      await logAction("availability.updated", { windows: rules.length, previous: before.length, via: "agent" }, "agent");
      return { rules, previous: before };
    } },
  { name: "mark_inbox_read", tier: "write_safe",
    parameters: obj({ threadId: str("Thread id, or omit with all=true"), all: bool("Mark every unread reply read") }),
    description: "Mark one reply thread read, or every unread reply at once.",
    handler: async (a) => {
      if (a.all) { const rows = await db.update(messages).set({ readAt: new Date() })
          .where(and(eq(messages.direction, "inbound"), isNull(messages.readAt))).returning({ id: messages.id });
        return { read: rows.length }; }
      if (!a.threadId) throw new ToolError("Give a thread id, or all=true.");
      const thread = await findThread(a.threadId);
      const rows = await db.update(messages).set({ readAt: new Date() })
        .where(and(eq(messages.threadId, thread.id), eq(messages.direction, "inbound"))).returning({ id: messages.id });
      return { threadId: thread.id, read: rows.length };
    } },
];

const campaignStatus = (status: string, verb: string, extra: string): AgentTool => ({
  name: `${verb}_campaign`, tier: "confirm",
  parameters: obj({ campaign: str("Campaign id or name") }, ["campaign"]),
  description: `${verb === "pause" ? "Pause" : "Resume/launch"} a campaign. ${extra}`,
  summary: async (a) => { const c = await findCampaign(a.campaign);
    return `${verb === "pause" ? "Pause" : "Resume"} campaign "${c.name}" (now ${c.status}). ${extra}`; },
  handler: async (a) => {
    const camp = await findCampaign(a.campaign);
    if (camp.status === status) return { campaign: camp, unchanged: true, note: `Already ${status}.` };
    const [c] = await db.update(campaigns).set({ status: status as any }).where(eq(campaigns.id, camp.id)).returning();
    await logAction(status === "paused" ? "campaign.paused" : "campaign.resumed",
      { campaignId: c.id, name: c.name, previous: camp.status, via: "agent_approved" }, "agent");
    return { campaign: c, previous: camp.status,
      note: status === "paused"
        ? "The planner plans nothing for it and the send gate refuses jobs already queued. Booking mail is unaffected."
        : demo() ? "Active again. Demo still means Mailpit only — nothing real can send." : "Active. Caps, windows, health and suppression still decide every send." };
  } });

export const CONFIRM_TOOLS: AgentTool[] = [
  campaignStatus("paused", "pause", "Stops planning and the gate refuses queued jobs."),
  { ...campaignStatus("active", "resume", "Sending resumes inside caps, windows and gates."), name: "resume_campaign" },
  { name: "launch_campaign", tier: "confirm",
    parameters: obj({ campaign: str("Campaign id or name") }, ["campaign"]),
    description: "Launch a draft campaign (make it active). Enrolled prospects start inside caps/windows/gates; in demo everything still lands in Mailpit.",
    summary: async (a) => { const c = await findCampaign(a.campaign);
      const enrs = await db.select({ c: count() }).from((await import("@ces/db")).enrollments)
        .where(eq((await import("@ces/db")).enrollments.campaignId, c.id));
      return `Launch "${c.name}" (now ${c.status}, ${enrs[0].c} enrolled, cap ${c.dailyCap}/day, opens ${c.trackOpens ? "on" : "off"}, clicks ${c.trackClicks ? "on" : "off"})${demo() ? " — demo, Mailpit only" : ""}.`; },
    handler: async (a) => {
      const camp = await findCampaign(a.campaign);
      try { return await launchCampaign(camp.id, {}, "agent"); }
      catch (e: any) { throw new ToolError(`${e.message} The checklist is the checklist — approval does not waive it.`); }
    } },
  { name: "approve_draft", tier: "confirm",
    parameters: obj({ draftId: str("Draft id"), queue: bool("Also queue it through the gated sender") }, ["draftId"]),
    description: "Approve one held draft, optionally queueing it. The gate can still refuse it.",
    summary: async (a) => { const d = await findById(drafts, a.draftId, "draft");
      return `Approve draft "${d.subject}"${a.queue ? " and queue it through the gated sender" : " (not queued)"}.\n\n${d.body}`; },
    handler: async (a) => {
      const d = await findById(drafts, a.draftId, "draft");
      const [row] = await db.update(drafts).set({ status: "approved" }).where(eq(drafts.id, d.id)).returning();
      await logAction("draft.approved", { draftId: d.id, via: "agent_approved" }, "agent");
      if (!a.queue || !d.leadId) return { draft: row, queued: false };
      const [lead] = await db.select().from(leads).where(eq(leads.id, d.leadId));
      if (!lead) return { draft: row, queued: false, note: "No prospect attached." };
      const j = await queues()[QUEUES.sender].add("approved-send", { demo: demo(), to: lead.email,
        subject: d.subject, text: d.body, approved: true, leadId: lead.id, draftId: d.id,
        campaignId: d.campaignId, step: d.stepNumber ?? 1, kind: (d.stepNumber ?? 1) > 1 ? "followup" : "cold",
        confidence: (d.confidence ?? 80) / 100, idempotencyKey: `draft-${d.id}` });
      return { draft: row, queued: true, jobId: j.id, note: "Queued, not sent: canSend + finalCheck still decide." };
    } },
  { name: "bulk_approve_drafts", tier: "confirm",
    parameters: obj({ limit: num("How many, max 50"), minConfidence: num("Only drafts at or above this confidence (0-100), default 75"),
      campaign: str("Optional campaign id or name") }),
    description: "Approve a batch of held drafts above a confidence line. Approving is not sending — the scheduler and gates still decide.",
    summary: (a) => `Approve up to ${Math.min(50, a.limit ?? 20)} waiting draft(s) at confidence ≥ ${a.minConfidence ?? 75}${a.campaign ? ` in ${a.campaign}` : ""}. Nothing sends from this alone.`,
    handler: async (a) => {
      const camp = a.campaign ? await findCampaign(a.campaign) : null;
      const rows = (await db.select().from(drafts).where(eq(drafts.status, "pending_approval"))
        .orderBy(desc(drafts.confidence)))
        .filter((d) => (d.confidence ?? 0) >= (a.minConfidence ?? 75) && (!camp || d.campaignId === camp.id) && d.kind !== "reply")
        .slice(0, Math.min(50, Math.max(1, Math.floor(a.limit ?? 20))));
      for (const d of rows) await db.update(drafts).set({ status: "approved" }).where(eq(drafts.id, d.id));
      await logAction("drafts.bulk_approved", { count: rows.length, minConfidence: a.minConfidence ?? 75, via: "agent_approved" }, "agent");
      return { approved: rows.length, subjects: rows.map((d) => d.subject),
        note: "Reply drafts are never bulk-approved — a person wrote back, so a person reads the answer." };
    } },
  { name: "send_reply", tier: "confirm",
    parameters: obj({ threadId: str("Thread id"), body: { type: "string", maxLength: 8000, description: "The EXACT text to send" },
      subject: str("Optional subject") }, ["threadId", "body"]),
    description: "Send a reply with the exact approved text. The approval card shows every word; the gated sender still refuses suppressed people and, in demo, real addresses.",
    summary: async (a) => { const t = await findThread(a.threadId);
      const [lead] = t.leadId ? await db.select().from(leads).where(eq(leads.id, t.leadId)) : [undefined];
      return `Send this exact reply to ${lead?.email ?? "the thread"}${demo() ? " (demo: Mailpit only)" : ""}:\n\n${a.body}`; },
    handler: async (a) => {
      const thread = await findThread(a.threadId);
      const [lead] = thread.leadId ? await db.select().from(leads).where(eq(leads.id, thread.leadId)) : [undefined];
      const [last] = await db.select().from(messages)
        .where(and(eq(messages.threadId, thread.id), eq(messages.direction, "inbound")))
        .orderBy(desc(messages.createdAt)).limit(1);
      const to = lead?.email ?? last?.fromEmail;
      if (!to) throw new ToolError("That thread has nobody to reply to.");
      const j = await queues()[QUEUES.sender].add("agent-reply", { demo: demo(), to, kind: "reply",
        threadId: thread.id, leadId: lead?.id, approved: true, confidence: 0.95, lintClean: true,
        subject: a.subject ?? `Re: ${String(thread.subject ?? "your store").replace(/^Re:\s*/i, "")}`,
        text: a.body, idempotencyKey: `reply-${thread.id}-${Date.now()}` });
      await logAction("reply.queued", { threadId: thread.id, to, via: "agent_approved" }, "agent");
      return { queued: true, jobId: j.id, to, note: demo() ? "Queued through the gates into Mailpit." : "Queued through the gates." };
    } },
  { name: "cancel_booking", tier: "confirm", parameters: obj({ bookingId: str("Booking id"), reason: str("Why") }, ["bookingId"]),
    description: "Cancel a booked call. The prospect is not emailed by this tool — tell the owner to message them.",
    summary: async (a) => { const b = await findBooking(a.bookingId);
      return `Cancel the call with ${b.name} (${b.email}) at ${new Date(b.startsAt).toISOString()}${a.reason ? ` — ${a.reason}` : ""}.`; },
    handler: async (a) => {
      const b = await findBooking(a.bookingId);
      const [row] = await db.update(bookings).set({ status: "cancelled" }).where(eq(bookings.id, b.id)).returning();
      await logAction("booking.cancelled", { bookingId: b.id, reason: a.reason ?? null, via: "agent_approved" }, "agent");
      const { manageToken: _t, ...safe } = row as any;
      return { booking: safe, note: "Cancelled here. No email was sent to them by this tool." };
    } },
  { name: "move_deal_won", tier: "confirm", parameters: obj({ dealId: str("Deal id"), valueUsd: num("Deal value in USD, if the owner said it") }, ["dealId"]),
    description: "Mark a deal won. The client and their company domain are suppressed from all cold email and sequences finish, in the same call.",
    summary: async (a) => { const d = await findDeal(a.dealId);
      const [lead] = d.leadId ? await db.select().from(leads).where(eq(leads.id, d.leadId)) : [undefined];
      return `Mark ${lead?.email ?? "this deal"} WON${a.valueUsd ? ` at $${a.valueUsd}` : ""}. They and their domain will never get cold email again.`; },
    handler: async (a) => {
      if (a.valueUsd != null) await db.update(deals).set({ valueUsd: String(a.valueUsd) }).where(eq(deals.id, a.dealId));
      const r = await markDealWon(a.dealId);
      await logAction("deal.stage_changed", { dealId: a.dealId, previous: r.previous, to: "won", via: "agent_approved" }, "agent");
      return r;
    } },
  { name: "suppress", tier: "confirm",
    parameters: obj({ email: str("Email to never contact"), domain: str("Whole domain to never contact"),
      reason: { type: "string", enum: ["manual", "do_not_contact", "competitor", "client"], description: "Why" }, note: str("Note") }),
    description: "Add an email or domain to the do-not-email list. Removing suppressions is not a tool.",
    summary: (a) => `Never email ${a.email ?? a.domain} again (${a.reason ?? "manual"}).`,
    handler: async (a) => {
      if (!a.email && !a.domain) throw new ToolError("Give an email or a domain.");
      const [row] = await db.insert(suppressions).values({ email: a.email ? normalizeEmail(a.email) : undefined,
        domain: a.domain?.toLowerCase(), reason: (a.reason ?? "manual") as any, note: a.note ?? "via agent, approved by the owner" })
        .onConflictDoNothing().returning();
      await logAction("suppression.added", { email: a.email ?? null, domain: a.domain ?? null, via: "agent_approved" }, "agent");
      return { suppression: row ?? { alreadySuppressed: true } };
    } },
  { name: "rest_mailbox", tier: "confirm",
    parameters: obj({ mailbox: str("Mailbox id or email"), days: num("Days to rest, default 7") }, ["mailbox"]),
    description: "Rest a mailbox. Its sequences wait rather than move, so threads stay intact.",
    summary: async (a) => { const m = await findMailbox(a.mailbox); return `Rest ${m.email} for ${a.days ?? 7} day(s) (now ${m.status}).`; },
    handler: async (a) => {
      const m = await findMailbox(a.mailbox);
      if (m.status === "burned") throw new ToolError("That mailbox is burned. Retire it — resting will not bring it back.");
      const days = Math.min(60, Math.max(1, Math.floor(a.days ?? 7)));
      const [row] = await db.update(mailboxes).set({ status: "resting", restedUntil: new Date(Date.now() + days * 86400e3) })
        .where(eq(mailboxes.id, m.id)).returning();
      await logAction("mailbox.rested", { mailboxId: m.id, email: m.email, previous: m.status, days, via: "agent_approved" }, "agent");
      return { mailbox: { id: row.id, email: row.email, status: row.status, restedUntil: row.restedUntil }, previous: m.status };
    } },
  { name: "disconnect_mailbox", tier: "confirm", parameters: obj({ mailbox: str("Mailbox id or email") }, ["mailbox"]),
    description: "Mark a mailbox disconnected so nothing tries to send from it. Stored credentials are not touched or shown.",
    summary: async (a) => { const m = await findMailbox(a.mailbox); return `Disconnect ${m.email} (now ${m.status}).`; },
    handler: async (a) => {
      const m = await findMailbox(a.mailbox);
      const [row] = await db.update(mailboxes).set({ status: "disconnected" }).where(eq(mailboxes.id, m.id)).returning();
      await logAction("mailbox.disconnected", { mailboxId: m.id, email: m.email, previous: m.status, via: "agent_approved" }, "agent");
      return { mailbox: { id: row.id, email: row.email, status: row.status }, previous: m.status };
    } },
  { name: "change_caps", tier: "confirm",
    parameters: obj({ scope: { type: "string", enum: ["global", "campaign", "mailbox"], description: "Which cap" },
      target: str("Campaign/mailbox id or name (not needed for global)"), dailyCap: num("New daily cap") }, ["scope", "dailyCap"]),
    description: "Change a daily cap INSIDE the floors. A mailbox can never pass the per-mailbox ceiling, whatever chat asks.",
    summary: (a) => `Set the ${a.scope} daily cap${a.target ? ` for ${a.target}` : ""} to ${a.dailyCap}. Floors still apply.`,
    handler: async (a) => {
      const p = await profile();
      const rules = validateRules((p?.rulesOverrides as any) ?? {}).effective;
      const cap = Math.floor(a.dailyCap);
      if (cap < 1) throw new ToolError("A cap of zero is a pause, not a cap. Use the kill switch or pause the campaign.");
      if (a.scope === "mailbox") {
        const ceiling = rules.daily_cap_per_mailbox ?? 20;
        if (cap > ceiling) throw new ToolError(`The per-mailbox ceiling is ${ceiling} cold emails per rolling 24 hours (a safety floor). ${cap} was refused, not clamped — add a mailbox instead of pushing one harder.`);
        const m = await findMailbox(a.target ?? "");
        const [row] = await db.update(mailboxes).set({ dailyCap: cap }).where(eq(mailboxes.id, m.id)).returning();
        await logAction("caps.changed", { scope: "mailbox", mailboxId: m.id, previous: m.dailyCap, to: cap, via: "agent_approved" }, "agent");
        return { scope: "mailbox", email: row.email, previous: m.dailyCap, dailyCap: cap, ceiling };
      }
      if (a.scope === "campaign") {
        const c = await findCampaign(a.target ?? "");
        const [row] = await db.update(campaigns).set({ dailyCap: Math.min(500, cap) }).where(eq(campaigns.id, c.id)).returning();
        await logAction("caps.changed", { scope: "campaign", campaignId: c.id, previous: c.dailyCap, to: row.dailyCap, via: "agent_approved" }, "agent");
        return { scope: "campaign", name: row.name, previous: c.dailyCap, dailyCap: row.dailyCap,
          note: "Per-mailbox and global caps still sit above this." };
      }
      const next = Math.min(500, cap);
      await db.update(ownerProfile).set({ dailySendCap: next });
      await logAction("caps.changed", { scope: "global", previous: p?.dailySendCap, to: next, via: "agent_approved" }, "agent");
      return { scope: "global", previous: p?.dailySendCap, dailyCap: next,
        note: "The effective limit is still capped by healthy mailbox caps." };
    } },
  { name: "kill_switch", tier: "confirm", parameters: obj({ paused: bool("true = pause all cold sending, false = resume") }, ["paused"]),
    description: "The emergency stop. Booking confirmations and reminders still go out; cold mail does not.",
    summary: (a) => a.paused ? "Turn the KILL SWITCH ON — all cold sending pauses immediately."
      : "Turn the kill switch OFF — cold sending resumes inside caps, windows and gates.",
    handler: async (a) => {
      const p = await profile();
      await db.update(ownerProfile).set({ paused: !!a.paused });
      await logAction(a.paused ? "system.paused_kill_switch" : "system.resumed", { via: "agent_approved", previous: !!p?.paused }, "agent");
      return { paused: !!a.paused, previous: !!p?.paused, demo: demo() };
    } },
  { name: "toggle_tracking", tier: "confirm",
    parameters: obj({ campaign: str("Campaign id or name"), trackOpens: bool("Open pixel on/off"), trackClicks: bool("Click rewriting on/off") }, ["campaign"]),
    description: "Switch open/click tracking for one campaign. Adds a simple HTML part; plain text still goes, replies and booking mail are never tracked, and rates only count sends made while it was on.",
    summary: async (a) => { const c = await findCampaign(a.campaign);
      return `Tracking for "${c.name}": opens ${c.trackOpens ? "on" : "off"} → ${a.trackOpens ?? c.trackOpens ? "on" : "off"}, clicks ${c.trackClicks ? "on" : "off"} → ${a.trackClicks ?? c.trackClicks ? "on" : "off"}. Applies to future sends only. Apple/Gmail/scanners will inflate raw opens; MailNex reports human-likely separately.`; },
    handler: async (a) => {
      const camp = await findCampaign(a.campaign);
      const patch: any = {};
      if (a.trackOpens !== undefined) patch.trackOpens = a.trackOpens;
      if (a.trackClicks !== undefined) patch.trackClicks = a.trackClicks;
      if (!Object.keys(patch).length) throw new ToolError("Say whether opens and/or clicks go on or off.");
      const [c] = await db.update(campaigns).set(patch).where(eq(campaigns.id, camp.id)).returning();
      await logAction("campaign.tracking_changed", { campaignId: c.id, previous: { trackOpens: camp.trackOpens, trackClicks: camp.trackClicks },
        trackOpens: c.trackOpens, trackClicks: c.trackClicks, via: "agent_approved" }, "agent");
      return { campaign: { id: c.id, name: c.name, trackOpens: c.trackOpens, trackClicks: c.trackClicks },
        previous: { trackOpens: camp.trackOpens, trackClicks: camp.trackClicks } };
    } },
  { name: "delete_task", tier: "confirm", parameters: obj({ taskId: str("Task id") }, ["taskId"]),
    description: "Delete a task outright (completing it is usually better).",
    summary: async (a) => `Delete task "${(await findTask(a.taskId)).title}".`,
    handler: async (a) => { const t = await findTask(a.taskId);
      await db.delete(tasks).where(eq(tasks.id, t.id));
      await logAction("task.deleted", { taskId: t.id, title: t.title, via: "agent_approved" }, "agent");
      return { deleted: t.title }; } },
  { name: "delete_memory", tier: "confirm", parameters: obj({ memoryId: str("Memory id") }, ["memoryId"]),
    description: "Forget one saved memory, permanently, after approval.",
    summary: async (a) => `Forget: "${(await findById(agentMemory, a.memoryId, "memory")).content}"`,
    handler: async (a) => { const m = await findById(agentMemory, a.memoryId, "memory");
      await db.delete(agentMemory).where(eq(agentMemory.id, m.id));
      await logAction("agent.memory_deleted", { memoryId: m.id, via: "agent_approved" }, "agent");
      return { forgotten: m.content }; } },
  { name: "change_ai_config", tier: "confirm",
    parameters: obj({ provider: { type: "string", enum: ["mock", "deepseek", "openai-compatible"], description: "Provider" },
      agentModel: str("Model for chat"), reportModel: str("Model for analysis/reports"),
      monthlyBudgetUsd: num("Monthly AI budget in USD (hard stop)"), temperature: num("0-1.5"), maxTokens: num("Max output tokens") }),
    description: "Change AI provider, models or budget. API keys can NEVER be set in chat — Settings only, encrypted.",
    summary: (a) => `Change AI config: ${Object.entries(a).map(([k, v]) => `${k}=${v}`).join(", ") || "nothing"}. No key is involved.`,
    handler: async (a) => {
      const current = (await getSettings()).ai;
      const next = await saveSettings({ ai: { provider: a.provider ?? current.provider,
        monthlyBudgetUsd: a.monthlyBudgetUsd ?? current.monthlyBudgetUsd,
        temperature: a.temperature ?? current.temperature, maxTokens: a.maxTokens ?? current.maxTokens,
        models: { ...current.models, ...(a.agentModel ? { agent: a.agentModel } : {}),
          ...(a.reportModel ? { report: a.reportModel } : {}) } } });
      await logAction("settings.ai_updated", { fields: Object.keys(a), via: "agent_approved" }, "agent");
      return { ai: next.ai, previous: current,
        note: next.ai.provider !== "mock" ? "A real model needs a key saved in Settings → AI. Until then chat stays on the mock operator and says so." : "Mock operator: no key, no spending." };
    } },
];
