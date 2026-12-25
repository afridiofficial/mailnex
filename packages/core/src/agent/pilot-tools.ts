// Pilot-wave tools: same core services as the UI, tiers by consequence.
// Reads answer, safe writes are reversible and contact nobody, anything that
// enrolls, launches, imports, moves a call or queues mail is a card first.
import { desc, eq } from "drizzle-orm";
import { db, mailboxes, notifications } from "@ces/db";
import { config, QUEUES } from "@ces/shared";
import { logAction, queues } from "../index.ts";
import { bulkReview, commitImportById, recomputeScore, regenerateDraft, rescheduleBooking, setLeadTags } from "../actions.ts";
import { archiveCampaign, duplicateCampaign, eligibleProspects, getCampaign, launchChecklist,
  pilotPlan, preparePilot, replaceSteps, sampleDraft, updateCampaign } from "../campaigns.ts";
import { saveSettings } from "../app-settings.ts";
import { demo, findCampaign, findLead, findMailbox } from "./shared.ts";
import { ToolError, bool, num, obj, str, type AgentTool } from "./types.ts";

const arr = (description: string) => ({ type: "array", description });

export const PILOT_READ_TOOLS: AgentTool[] = [
  { name: "get_campaign_builder", tier: "read", parameters: obj({ campaign: str("Campaign id or name") }, ["campaign"]),
    description: "Full campaign builder state: segment, mailbox pool, caps, window, tracking, sequence steps with offsets/templates, enrolled and drafts waiting.",
    handler: async (a) => getCampaign((await findCampaign(a.campaign)).id) },
  { name: "get_launch_checklist", tier: "read", parameters: obj({ campaign: str("Campaign id or name") }, ["campaign"]),
    description: "Launch checklist with blocking vs warning items (DNS, verification, suppression, pilot size, mailbox health, offer/address, tracking, seed test). Read this before ever proposing a launch.",
    handler: async (a) => launchChecklist((await findCampaign(a.campaign)).id) },
  { name: "preview_eligible_prospects", tier: "read",
    parameters: obj({ campaign: str("Campaign id or name, optional"), niche: str("Niche contains"), countries: arr("Country codes"),
      minScore: num("Minimum score"), listTag: str("Uploaded list name"), tags: arr("Required tags"), platform: str("Platform") }),
    description: "Who could really enter a segment, with suppressed/invalid/already-enrolled exclusions named. Counts are real.",
    handler: async (a) => { const c: any = a.campaign ? await getCampaign((await findCampaign(a.campaign)).id) : null;
      const r = await eligibleProspects(c?.segment ?? a, c?.id);
      return { ...r, leadIds: r.leadIds.slice(0, 50) }; } },
  { name: "sample_campaign_draft", tier: "read",
    parameters: obj({ campaign: str("Campaign id or name"), lead: str("Optional prospect id or email") }, ["campaign"]),
    description: "A claim-traced sample sequence for one real prospect. Writes nothing, sends nothing.",
    handler: async (a) => sampleDraft((await findCampaign(a.campaign)).id, a.lead ? (await findLead(a.lead)).id : undefined) },
  { name: "get_notifications", tier: "read", parameters: obj({ limit: num("How many, default 20") }),
    description: "The notification centre: replies, pilot, campaign and system notes, unread first in the count.",
    handler: async (a) => { const rows = await db.select().from(notifications).orderBy(desc(notifications.createdAt))
      .limit(Math.min(100, Math.max(1, Math.floor(a.limit ?? 20))));
      return { notifications: rows, unread: rows.filter((n) => !n.readAt).length }; } },
  { name: "get_pilot_plan", tier: "read", parameters: obj({ campaign: str("Optional campaign id or name") }),
    description: "The 30–50 reviewed pilot plan, the campaign checklist if named, and the inputs still needed from the owner.",
    handler: async (a) => pilotPlan(a.campaign ? (await findCampaign(a.campaign)).id : undefined) },
];

export const PILOT_WRITE_TOOLS: AgentTool[] = [
  { name: "update_campaign_builder", tier: "write_safe",
    parameters: obj({ campaign: str("Campaign id or name"), niche: str("Segment niche"), countries: arr("Segment country codes"),
      minScore: num("Segment minimum score"), listTag: str("Segment list"), tags: arr("Segment tags"),
      platform: str("Segment platform"), icp: str("ICP note"), timezone: str("Campaign timezone"),
      mode: { type: "string", enum: ["autopilot", "assisted", "manual"], description: "Automation mode" },
      pilotSize: num("Pilot size 1-50") }, ["campaign"]),
    description: "Edit a campaign's segment, ICP, timezone, mode or pilot size. Caps, tracking, status and launch stay confirm-first.",
    handler: async (a) => { const c: any = await getCampaign((await findCampaign(a.campaign)).id);
      const segment = { ...c.segment, ...(a.niche ? { niche: a.niche } : {}), ...(a.countries ? { countries: a.countries } : {}),
        ...(a.minScore != null ? { minScore: a.minScore } : {}), ...(a.listTag ? { listTag: a.listTag } : {}),
        ...(a.tags ? { tags: a.tags } : {}), ...(a.platform ? { platform: a.platform } : {}) };
      return updateCampaign(c.id, { segment, icp: a.icp, timezone: a.timezone, mode: a.mode, pilotSize: a.pilotSize }, "agent"); } },
  { name: "edit_sequence_step", tier: "write_safe",
    parameters: obj({ campaign: str("Campaign id or name"), stepNumber: num("Step number"), delayDays: num("Days from step 1"),
      subject: str("Subject template"), body: { type: "string", maxLength: 6000, description: "Body template; tags {{firstName}} {{company}} {{observation}} {{offer}} {{signature}}" },
      angle: str("Angle"), guidance: str("Guidance for the draft writer"), enabled: bool("Enabled") }, ["campaign", "stepNumber"]),
    description: "Edit one sequence step. These rows really drive the scheduler; unknown template tags are blocked by the linter at send time.",
    handler: async (a) => { const c: any = await getCampaign((await findCampaign(a.campaign)).id);
      if (!c.steps.some((s: any) => s.stepNumber === a.stepNumber)) throw new ToolError(`No step ${a.stepNumber}.`);
      const patch = Object.fromEntries(Object.entries(a).filter(([k, v]) => v !== undefined && !["campaign"].includes(k)));
      return { steps: await replaceSteps(c.id, c.steps.map((s: any) => s.stepNumber === a.stepNumber ? { ...s, ...patch } : s), "agent") }; } },
  { name: "duplicate_campaign", tier: "write_safe",
    parameters: obj({ campaign: str("Campaign id or name"), name: str("Copy name") }, ["campaign"]),
    description: "Duplicate a campaign as a draft: same segment/pool/window/sequence, nobody enrolled, tracking off.",
    handler: async (a) => duplicateCampaign((await findCampaign(a.campaign)).id, a.name, "agent") },
  { name: "regenerate_draft", tier: "write_safe",
    parameters: obj({ draftId: str("Draft id"), guidance: str("What to change, in the owner's words") }, ["draftId"]),
    description: "Write a new version of a draft, claim-traced, old version kept. Sends nothing.",
    handler: async (a) => regenerateDraft(a.draftId, a.guidance, "agent") },
  { name: "recompute_score", tier: "write_safe", parameters: obj({ lead: str("Prospect id or email") }, ["lead"]),
    description: "Recompute one prospect's score from the latest audit plus country/title/niche, with reasons.",
    handler: async (a) => recomputeScore((await findLead(a.lead)).id, "agent") },
  { name: "tag_prospect", tier: "write_safe",
    parameters: obj({ lead: str("Prospect id or email"), add: arr("Tags to add"), remove: arr("Tags to remove") }, ["lead"]),
    description: "Add or remove prospect tags (segments can require them).",
    handler: async (a) => setLeadTags((await findLead(a.lead)).id, { add: a.add, remove: a.remove }, "agent") },
  { name: "update_digest_prefs", tier: "write_safe",
    parameters: obj({ digestEnabled: bool("Digest on/off"), digestTime: str("HH:MM Asia/Dhaka"),
      notifyPositive: bool("Notify positives"), notifyReviewQueue: bool("Notify review queue") }),
    description: "Morning digest and notification preferences. The digest is in-app, never emailed from a cold mailbox.",
    handler: async (a) => { if (a.digestTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(a.digestTime)) throw new ToolError("digestTime is HH:MM.");
      return { prefs: (await saveSettings({ prefs: a })).prefs }; } },
];

export const PILOT_CONFIRM_TOOLS: AgentTool[] = [
  { name: "archive_campaign", tier: "confirm", parameters: obj({ campaign: str("Campaign id or name") }, ["campaign"]),
    description: "Archive and stop a campaign. History is kept; nothing is deleted.",
    summary: async (a) => { const c = await findCampaign(a.campaign); return `Archive "${c.name}" (now ${c.status}). It stops; history and stats stay.`; },
    handler: async (a) => archiveCampaign((await findCampaign(a.campaign)).id, "agent") },
  { name: "commit_import", tier: "confirm",
    parameters: obj({ importId: str("Previewed import id"), listName: str("List name"), runAutopilot: bool("Run autopilot after import") }, ["importId"]),
    description: "Commit a previewed upload by id. Suppression is re-checked per row at write time; invalid and duplicate rows stay out.",
    summary: (a) => `Commit previewed import ${a.importId}${a.listName ? ` as "${a.listName}"` : ""}. Suppressed/invalid rows stay out${demo() ? "; demo, Mailpit only" : ""}.`,
    handler: async (a) => commitImportById(a.importId, { listName: a.listName, runAutopilot: a.runAutopilot }, "agent") },
  { name: "bulk_reject_drafts", tier: "confirm",
    parameters: obj({ draftIds: arr("Draft ids"), campaign: str("Optional campaign"), reason: str("Why") }),
    description: "Reject a batch of waiting drafts, with per-item results.",
    summary: (a) => `Reject ${a.draftIds?.length ?? "waiting"} draft(s)${a.reason ? ` — ${a.reason}` : ""}. Nothing is deleted.`,
    handler: async (a) => bulkReview({ action: "reject", draftIds: a.draftIds,
      campaignId: a.campaign ? (await findCampaign(a.campaign)).id : undefined, reason: a.reason }, "agent") },
  { name: "reschedule_booking", tier: "confirm",
    parameters: obj({ bookingId: str("Booking id"), startsAt: str("New ISO start time") }, ["bookingId", "startsAt"]),
    description: "Move a confirmed call, race-safely, reminders rebuilt. No email is sent by this tool.",
    summary: (a) => `Move booking ${a.bookingId} to ${a.startsAt}. The prospect is not emailed by this tool.`,
    handler: async (a) => rescheduleBooking(a.bookingId, a.startsAt, "agent") },
  { name: "prepare_pilot", tier: "confirm",
    parameters: obj({ campaign: str("Campaign id or name"), size: num("30-50 reviewed prospects"),
      tracking: { type: "string", enum: ["option_a", "off"], description: "option_a = opens+clicks diagnostics for the pilot only" } }, ["campaign"]),
    description: "Enroll up to the pilot size and draft step 1 for review. It never launches and never sends; launch is its own card after the checklist.",
    summary: async (a) => { const c = await findCampaign(a.campaign);
      return `Prepare a ${a.size ?? 40}-prospect reviewed pilot for "${c.name}"${a.tracking === "option_a" ? " with tracking Option A (pilot diagnostics only)" : ""}. Enrolls and drafts; launches nothing, sends nothing.`; },
    handler: async (a) => preparePilot({ campaignId: (await findCampaign(a.campaign)).id, size: a.size, tracking: a.tracking }, "agent") },
  { name: "send_seed_test", tier: "confirm",
    parameters: obj({ campaign: str("Campaign id or name"), to: str("Seed address (demo: .test only)") }, ["campaign"]),
    description: "Queue one seed test of the campaign copy through the gates. Test mail never enters a prospect rate.",
    summary: async (a) => { const c = await findCampaign(a.campaign);
      return `Seed-test "${c.name}" to ${a.to ?? "seed@velvet-fashion.test"}${demo() ? " (demo: Mailpit only)" : ""}.`; },
    handler: async (a) => { const c = await findCampaign(a.campaign);
      const to = String(a.to ?? "seed@velvet-fashion.test").toLowerCase();
      if (demo() && !/(\.test|example\.com|localhost)$/.test(to.split("@")[1] ?? ""))
        throw new ToolError("Demo seed tests go to .test / example.com / localhost only.");
      const sample = await sampleDraft(c.id).catch(() => null);
      const j = await queues()[QUEUES.sender].add("seed-test", { demo: demo(), to, kind: "test", campaignId: c.id,
        approved: true, confidence: 0.9, lintClean: true,
        subject: `[SEED] ${sample?.steps?.[0]?.subject ?? c.name}`,
        text: `${sample?.steps?.[0]?.body ?? c.offer}\n\n— Seed test. Test mail never enters a prospect rate.`,
        idempotencyKey: `seed-${c.id}-${Date.now()}` });
      await logAction("pilot.seed_test_queued", { campaignId: c.id, to, via: "agent_approved" }, "agent");
      return { queued: true, jobId: j.id, to, note: demo() ? "Mailpit only." : "Through the gates." }; } },
  { name: "reconnect_mailbox", tier: "confirm", parameters: obj({ mailbox: str("Mailbox id or email") }, ["mailbox"]),
    description: "Return a resting/disconnected mailbox to warming. Burned is final; demo attempts no live connection.",
    summary: async (a) => { const m = await findMailbox(a.mailbox); return `Reconnect ${m.email} (now ${m.status}) to warming${demo() ? " — demo, no live connection attempted" : ""}.`; },
    handler: async (a) => { const m = await findMailbox(a.mailbox);
      if (m.status === "burned") throw new ToolError("Burned is final. Retire it rather than warming it back.");
      const [row] = await db.update(mailboxes).set({ status: "warming", restedUntil: null }).where(eq(mailboxes.id, m.id)).returning();
      await logAction("mailbox.reconnected", { mailboxId: m.id, previous: m.status, via: "agent_approved" }, "agent");
      const { encryptedCredentials: _c, ...safe } = row as any;
      return { mailbox: safe, note: `Warming, not healthy by declaration. Mode: ${config.sendingMode}.` }; } },
];
