// The mock operator: no key, no spending, and still genuinely useful.
//
// It is a deterministic intent router over the SAME tool registry the real
// model uses — same gates, same approval cards, same real database numbers.
// What it cannot do is free language, and it says so instead of pretending.
// Every answer is labelled, because a template that sounds like a model is
// exactly the kind of quiet lie this system refuses elsewhere.
import { executeTool, TOOLS, type ToolCard } from "./run.ts";
import { NEVER } from "./types.ts";

export interface Intent { intent: string; tool?: string; args?: Record<string, any>; text: string }
const clean = (s: string) => s.replace(/[?.!]+$/, "").trim();
const after = (text: string, re: RegExp) => clean(text.replace(re, "").replace(/^(the|a|an|to|for|me|please|:|-)\s+/i, ""));

/** Pure routing, unit-tested without a database. */
export function routeIntent(raw: string): Intent {
  const text = String(raw ?? "").trim();
  const t = text.toLowerCase();
  const has = (re: RegExp) => re.test(t);

  if (has(/\b(help|what can you do|capabilit|commands|options)\b/) || /কি করতে পার/.test(text))
    return { intent: "help", text };
  if (has(/\b(never|not allowed|forbidden|walls|limits?)\b/) && has(/\b(you|agent|do)\b/))
    return { intent: "never", text };
  if (has(/^(remember|note that|save this|মনে রাখ)/))
    return { intent: "remember", tool: "add_memory",
      args: { content: after(text, /^(remember|note that|save this|মনে রাখো?)\s*(that|:)?\s*/i), kind: "fact" }, text };
  if (has(/\b(kill switch|stop everything|pause everything|emergency stop)\b/))
    return { intent: "kill_switch", tool: "kill_switch",
      args: { paused: !/\b(off|resume|release|start again)\b/.test(t) }, text };
  if (has(/\b(tracking|pixel)\b/) && has(/\b(turn|switch|enable|disable|on|off)\b/) && !has(/\b(stats|rate|how many|report)\b/)) {
    const on = /\b(on|enable|start)\b/.test(t) && !/\boff\b/.test(t);
    const clicksOnly = /click/.test(t) && !/open/.test(t);
    const opensOnly = /open/.test(t) && !/click/.test(t);
    const campaign = clean(text.replace(/.*\b(?:for|on|in)\s+(?:the\s+)?(?:campaign\s+)?/i, "")
      .replace(/\b(tracking|opens?|clicks?|pixel|turn|switch|enable|disable)\b/gi, ""));
    return { intent: "toggle_tracking", tool: "toggle_tracking",
      args: { campaign, ...(clicksOnly ? { trackClicks: on } : opensOnly ? { trackOpens: on } : { trackOpens: on, trackClicks: on }) }, text };
  }
  if (has(/\bpause\b/) && has(/campaign|sequence/))
    return { intent: "pause_campaign", tool: "pause_campaign",
      args: { campaign: after(text, /^.*\bpause\s+(the\s+)?(campaign\s+)?/i).replace(/\s+campaign$/i, "") }, text };
  if (has(/\b(resume|restart|unpause)\b/))
    return { intent: "resume_campaign", tool: "resume_campaign",
      args: { campaign: after(text, /^.*\b(resume|restart|unpause)\s+(the\s+)?(campaign\s+)?/i).replace(/\s+campaign$/i, "") }, text };
  if (has(/\blaunch\b/))
    return { intent: "launch_campaign", tool: "launch_campaign",
      args: { campaign: after(text, /^.*\blaunch\s+(the\s+)?(campaign\s+)?/i).replace(/\s+campaign$/i, "") }, text };
  if (has(/\b(create|add|make|new)\b.*\btask\b/) || has(/^task[:\s]/) || has(/\bremind me\b/)) {
    const title = clean(text.replace(/^.*?\btask\b\s*(to|:|-)?\s*/i, "").replace(/^remind me\s*(to)?\s*/i, ""));
    return { intent: "create_task", tool: "create_task", args: { title: title || text }, text };
  }
  if (has(/\b(open|opened|opens|open rate|click|clicked|clicks|ctr|pixel|tracking)\b/) || /ওপেন/.test(text))
    return { intent: /click|ctr/.test(t) && !/open/.test(t) ? "clicks" : "opens", tool: "get_tracking_stats", args: { days: 30 }, text };
  if (has(/\b(what is working|what'?s working|learning|which angle|best angle|variant|a\/b|winner)\b/) || /কী কাজ করছে/.test(text))
    return { intent: "learning", tool: "what_is_working", args: { days: 90 }, text };
  if (has(/\b(morning brief|daily brief|brief me|health check)\b/))
    return { intent: "brief", tool: "get_morning_brief", args: {}, text };
  if (has(/\b(forecast|projection|how many calls)\b/))
    return { intent: "forecast", tool: "get_forecast", args: { days: 30 }, text };
  if (has(/\b(proposals?)\b/)) return { intent: "proposals", tool: "list_proposals", args: {}, text };
  if (has(/\b(seed test|dmarc|blocklist|deliverability lab|spam folder|inbox placement)\b/))
    return { intent: "lab", tool: "get_deliverability_lab", args: {}, text };
  if (has(/\b(urgent replies|reply sla|positive.*waiting|inbox intelligence)\b/))
    return { intent: "sla", tool: "get_inbox_intelligence", args: { limit: 20 }, text };
  if (has(/\b(audit log|who did|what did you do)\b/))
    return { intent: "audit_log", tool: "get_audit_log", args: { limit: 20 }, text };
  if (has(/\b(monthly report|monthly)\b/)) return { intent: "monthly", tool: "get_report", args: { kind: "monthly" }, text };
  if (has(/\b(why|blocked|refused|not sending|stuck|gate)\b/))
    return { intent: "blocked", tool: "explain_blocked", args: {}, text };
  if (has(/\b(needs me|need me|urgent|attention|what should i do|priorities|today'?s list)\b/))
    return { intent: "needs_you", tool: "get_today_needs_you", args: {}, text };
  if (has(/\b(mailbox|mailboxes|domain|dns|health of|burned|resting)\b/) && !has(/system/))
    return { intent: "mailboxes", tool: "get_mailboxes_health", args: {}, text };
  if (has(/\b(review|approve|drafts? waiting|queue)\b/) && !has(/bulk|all drafts/))
    return { intent: "review", tool: "list_review_queue", args: { limit: 15 }, text };
  if (has(/\b(preview|who (gets|will get)|scheduled|next sends?|plan)\b/))
    return { intent: "preview", tool: "preview_campaign", args: { demoWindowOverride: /demo|override|ignore window/.test(t) }, text };
  if (has(/\b(booking|bookings|calls?|agenda|calendar|meetings?)\b/))
    return { intent: "bookings", tool: "list_bookings", args: {}, text };
  if (has(/\b(pipeline|deals?|revenue|won|proposal)\b/))
    return { intent: "pipeline", tool: "get_pipeline", args: {}, text };
  if (has(/\b(inbox|replies|unread|who replied)\b/))
    return { intent: "inbox", tool: "get_inbox", args: { limit: 15 }, text };
  if (has(/\b(tasks?|to-?do)\b/)) return { intent: "tasks", tool: "list_tasks", args: {}, text };
  if (has(/\b(capacity|how many can|new prospects today|caps?)\b/))
    return { intent: "capacity", tool: "get_capacity", args: {}, text };
  if (has(/\b(system|worker|queues?|dead letter|heartbeat|is everything (up|running|ok))\b/))
    return { intent: "system", tool: "get_system_health", args: {}, text };
  if (has(/\b(lists?|uploads?|imported)\b/)) return { intent: "lists", tool: "list_lists", args: {}, text };
  if (has(/\b(weekly|report)\b/)) return { intent: "report", tool: "generate_weekly_report", args: {}, text };
  if (has(/\b(analytics|funnel|bounce|complaint|deliverability|step performance)\b/))
    return { intent: "analytics", tool: "get_analytics", args: { days: 30 }, text };
  if (has(/\b(settings|config|deepseek|ai provider|model|budget)\b/))
    return { intent: "settings", tool: "get_settings", args: {}, text };
  if (has(/\b(campaigns?)\b/)) return { intent: "campaigns", tool: "list_campaigns", args: {}, text };
  if (has(/\b(find|search|show me|prospects?|leads?|brands?)\b/)) {
    const q = clean(text.replace(/^.*?\b(?:find|search|show me|prospects?|leads?|brands?)\b\s*(for|named|called|:)?\s*/i, ""));
    return { intent: "prospects", tool: "search_prospects",
      args: { ...(q && q.length < 80 && !/^(all|me|list)$/i.test(q) ? { query: q } : {}), limit: 15 }, text };
  }
  if (has(/\b(how are we|how'?s it|stats?|status|summary|today|doing|numbers|dashboard|overview|sent)\b/) || /আজ|কেমন/.test(text))
    return { intent: "summary", tool: "get_dashboard_summary", args: {}, text };
  if (has(/^(hi|hello|hey|salam|assalamu)/)) return { intent: "greeting", tool: "get_today_needs_you", args: {}, text };
  return { intent: "unknown", text };
}

export const MOCK_INTENTS = ["summary/stats today", "what needs me", "campaigns", "preview sends",
  "why blocked", "mailboxes unhealthy", "review queue", "bookings/agenda", "pipeline",
  "opens/open rate", "clicks/CTR", "inbox/unread", "tasks", "create a task", "pause/resume/launch a campaign (approval card)",
  "kill switch (approval card)", "turn tracking on/off (approval card)", "search prospects", "lists",
  "capacity", "system health", "analytics/bounces", "weekly report", "settings/DeepSeek",
  "what is working (learning, with uncertainty)", "morning brief", "forecast", "proposals", "deliverability lab/DMARC/seed", "reply SLA", "audit log", "monthly report", "remember something", "help", "what you can never do"];

const pct = (v: number | null | undefined) => v == null ? "not measured" : `${(v * 100).toFixed(1)}%`;
const list = (rows: string[], empty: string) => rows.length ? rows.map((r) => `- ${r}`).join("\n") : empty;

export function formatMockAnswer(intent: string, card: ToolCard | null, demoMode = true): string {
  const tag = demoMode ? "\n\n_Demo numbers — Mailpit only, simulated replies. Mock operator: real tools, real counts, template wording._"
    : "\n\n_Mock operator: real tools, real counts, template wording._";
  if (intent === "help") return `## What I can do\n\nI run MailNex with you, inside the same gates everything else obeys.\n\n**Ask me:** ${MOCK_INTENTS.join(" · ")}\n\n**Tools:** ${TOOLS.filter((t) => t.tier === "read").length} read (instant), ${TOOLS.filter((t) => t.tier === "write_safe").length} safe writes (I do them and report), ${TOOLS.filter((t) => t.tier === "confirm").length} confirm-first (you approve a card first).\n\nTry: "how are we doing today", "what needs me", "open rate?", "why is nothing sending", "create a task to check the pilot list", "pause the Shopify campaign".\n\nRight now I am the **mock operator** — I understand commands like those, not free language. Save a DeepSeek key in Settings → AI and the same tools get a real model that can reason, draft and explain in Bangla or English.${tag}`;
  if (intent === "never") return `## What I can never do\n\nThese are not settings. No tool exists for them, and chat cannot create one:\n\n${NEVER.map((x) => `- ${x}`).join("\n")}\n\nCode gates sit above me: suppression last, caps, windows, mailbox health, the kill switch, claim trace, rule floors. I propose; code disposes.${tag}`;
  if (intent === "unknown") return `I did not understand that as a command — I am the mock operator, so I match intents rather than reading free language, and I would rather say so than guess.\n\n**I can do:** ${MOCK_INTENTS.join(" · ")}\n\nSave a DeepSeek key in Settings → AI for the full operator: same tools and gates, but it understands what you actually wrote, in Bangla or English.${tag}`;
  if (!card) return `Nothing ran.${tag}`;
  if (card.status === "awaiting_approval")
    return `## Needs your approval\n\n${card.summary}\n\n**Nothing has happened yet.** Approve the card below and it runs through the same gates as everything else; reject it and nothing changes. Cards expire after 24 hours.${tag}`;
  if (card.status !== "done") return `## The system refused that\n\n${card.error}\n\nThat refusal stands — gates and floors sit above me, and I do not route around them.${tag}`;
  const r = card.result ?? {};
  switch (intent) {
    case "summary": return `## Where MailNex stands\n\n- **Prospects:** ${r.prospects} across ${r.brands} brands · ${r.suppressed} suppressed\n- **Cold email:** ${r.sent.coldToday} today, ${r.sent.coldTotal} ever (cold ${r.sent.byKind.cold} + follow-up ${r.sent.byKind.followup}; booking ${r.sent.byKind.booking} and test ${r.sent.byKind.test} counted separately, never in a rate)\n- **Replies:** ${r.replies} (${r.repliesToday} today) · reply rate **${pct(r.replyRate.value)}** — ${r.replyRate.note}\n- **Positive threads:** ${r.positiveThreads} · **unread:** ${r.unread} · **drafts waiting for you:** ${r.reviewWaiting}${r.oldestDraftAgeHours != null ? ` (oldest ${r.oldestDraftAgeHours}h)` : ""}\n- **Opens:** ${r.tracking ? `${pct(r.tracking.opens.rate)} human-likely, state \`${r.tracking.opens.state}\`, n=${r.tracking.opens.denominator} tracked sends` : "not measured"}\n- **Calls booked:** ${r.callsBooked} · **pipeline:** ${r.pipeline.open} open, ${r.pipeline.won} won, $${r.pipeline.valueUsd} recorded\n- **Campaigns:** ${r.campaigns.total} (${r.campaigns.active} active, ${r.campaigns.paused} paused, ${r.campaigns.draft} draft) · **mailboxes not sending:** ${r.mailboxes.notSending.length} of ${r.mailboxes.total}\n- **Kill switch:** ${r.paused ? "ON — cold sending paused" : "off"} · mode ${r.automationMode} · external sending ${r.externalSending ? "ON" : "off"}\n\nReplies, positives and booked calls are the scoreboard. Ask "what needs me" for the list.${tag}`;
    case "opens": case "clicks": {
      const o = r.opens, c = r.clicks;
      const why = o.state === "tracking_off"
        ? "You could not find open stats before because there were none: MailNex sent plain text with no pixel, so opens were never measured — and the dashboard refused to print a fake 0%. Tracking exists now, off by default per campaign."
        : o.state === "not_measured" ? "Tracking is on somewhere, but nothing tracked has been sent yet, so there is no rate to show."
        : "Human-likely is the headline; the machine share sits beside it because Apple and the scanners are real.";
      return `## Opens and clicks\n\n${why}\n\n- **Open rate (human-likely):** ${pct(o.rate)} · state \`${o.state}\` · ${o.humanLikely.unique} unique people-ish of ${o.denominator} tracked cold sends · raw ${pct(o.rawRate)}\n- **Machine opens:** ${o.machine.total} ${Object.keys(o.machine.byClass).length ? `(${Object.entries(o.machine.byClass).map(([k, v]) => `${k} ${v}`).join(", ")})` : ""}\n- **Click rate (human-likely):** ${pct(c.rate)} · state \`${c.state}\` · ${c.humanLikely.unique} unique of ${c.denominator} tracked sends · audit ${c.byLink.audit}, booking ${c.byLink.booking}, site ${c.byLink.site}\n- **Audit page views:** ${r.auditViews.total} (${r.auditViews.humanLikely} human-likely) — a stronger intent signal than an open\n- **Campaigns tracking:** ${r.tracking.campaignsWithOpens} opens / ${r.tracking.campaignsWithClicks} clicks of ${r.tracking.campaigns} · cold sends ever ${r.tracking.coldSent}\n- **Demo test sends:** ${r.demoTest.trackedSends} tracked, ${r.demoTest.opens} pixel loads, ${r.demoTest.clicks} clicks — proof it works, kept out of every rate above\n\n**Read this before steering by opens:** Apple Mail Privacy Protection pre-fetches pixels whether or not anyone reads, Gmail proxies images, and SafeLinks/Proofpoint-style scanners open and click before delivery. MailNex classifies what it can prove and never lets opens pause, scale or send anything.\n\nSay "turn tracking on for <campaign>" and I will bring you an approval card.${tag}`; }
    case "needs_you": case "greeting": return `## What needs you\n\n${list((r.needsYou ?? []).map((i: any) => `**${i.title}** — ${i.detail} (${i.href})`), "Nothing needs you right now. That is a real empty, not missing data.")}\n\nUnread replies: ${r.unread}. Upcoming calls: ${(r.upcomingCalls ?? []).length}.${tag}`;
    case "campaigns": return `## Campaigns (${r.campaigns.length})\n\n${list(r.campaigns.map((c: any) => `**${c.name}** — ${c.status}, cap ${c.dailyCap}/day, ${c.enrolled} enrolled (${c.activeEnrollments} active), ${c.coldSent} cold sent, ${c.draftsWaiting} drafts waiting, opens ${c.trackOpens ? "on" : "off"} / clicks ${c.trackClicks ? "on" : "off"}`), "No campaigns yet.")}${tag}`;
    case "preview": return `## Send preview\n\nPlanned **${r.planned.length}**, skipped **${r.skipped.length}**.\n\n${list(r.planned.slice(0, 10).map((p: any) => `${p.email} · step ${p.step} · ${p.sendAt} (${p.sendAtProspectLocal} their time) · ${p.mailboxEmail} · ${p.lane} lane`), "Nothing is planned right now.")}\n\n${r.skipped.length ? `**Skipped, with reasons:**\n${list(r.skipped.slice(0, 10).map((s: any) => `${s.email} — ${s.reason}`), "")}` : ""}\n\n${r.note}${tag}`;
    case "blocked": return `## Why emails are not going out\n\n- Kill switch: **${r.killSwitchOn ? "ON" : "off"}** · mode ${r.sendingMode}\n- Paused campaigns: ${r.pausedCampaigns.length ? r.pausedCampaigns.join(", ") : "none"}\n- Blocked by safety checks: ${Object.entries(r.refusalsByCode).map(([k, v]) => `${k} ×${v}`).join(", ") || "none recorded"}\n\n${list(r.recentRefusals.slice(0, 8).map((x: any) => `${x.code ?? x.type}${x.to ? ` · ${x.to}` : ""} — ${x.message ?? ""}`), "")}\n\n${r.plannerSkipping.length ? `**Skipping now:**\n${list(r.plannerSkipping.slice(0, 8).map((s: any) => `${s.email} — ${s.reason}`), "")}\n\n` : ""}${r.note}${tag}`;
    case "mailboxes": return `## Mailboxes\n\n${list(r.mailboxes.map((m: any) => `**${m.email}** — ${m.status}, health ${m.healthScore}/100, cap ${m.dailyCap}, ${m.coldSentToday} cold today${m.reasons?.length ? ` · ${m.reasons.join("; ")}` : ""}`), "No mailboxes yet.")}\n\n${r.note ?? ""}${tag}`;
    case "review": return `## Review (${r.waiting})\n\n${list(r.drafts.map((d: any) => `**${d.subject}** — ${d.brand ?? d.leadEmail ?? "no prospect"}, step ${d.step ?? 1}, confidence ${d.confidence ?? "unscored"}, ${d.ageHours}h old${d.reviewReason ? ` · held: ${d.reviewReason}` : ""}`), "The queue is empty.")}\n\nNothing sends without you. You approve price and proposal text.${tag}`;
    case "bookings": return `## Upcoming calls (${r.bookings.length})\n\n${list(r.bookings.map((b: any) => `**${b.name}** (${b.email}) — ${new Date(b.startsAt).toISOString()} · their timezone ${b.timezone} · ${b.status}`), "No upcoming calls.")}${tag}`;
    case "pipeline": return `## Pipeline\n\n${list(r.byStage.map((s: any) => `**${s.stage}**: ${s.count} deal(s), $${s.valueUsd} recorded`), "No deals yet.")}\n\n${r.note}${tag}`;
    case "inbox": return `## Inbox — ${r.unreadMessages} unread\n\n${list(r.threads.map((t: any) => `**${t.subject ?? "no subject"}** — ${t.classification ?? "unclassified"}, ${t.leadEmail ?? ""}${t.unread ? `, ${t.unread} unread` : ""}`), "No threads.")}\n\n${r.note}${tag}`;
    case "tasks": return `## Open tasks (${r.tasks.length})\n\n${list(r.tasks.map((t: any) => `${t.title}${t.dueAt ? ` — due ${new Date(t.dueAt).toISOString()}` : ""}`), "No open tasks.")}${tag}`;
    case "create_task": return `Task created: **${r.task.title}**${r.task.dueAt ? ` (due ${new Date(r.task.dueAt).toISOString()})` : ""}.${tag}`;
    case "remember": return `Saved to memory: "${r.memory.content}"${r.warning ? `\n\n${r.warning}` : ""}\n\nYou can see and delete everything I remember in the chat page.${tag}`;
    case "capacity": return `## How many today\n\n**${r.newProspectsToday}** new people can start, ${r.followUpReserved} slots reserved for follow-ups (${r.followUpsDue} due), total cap ${r.totalCap}/day.\n\n${r.note}${tag}`;
    case "system": return `## System\n\n- Mode **${r.sendingMode}**, kill switch ${r.paused ? "ON" : "off"}, external sending ${r.externalSending ? "ON" : "off"}\n- Worker heartbeat: ${r.workerHeartbeatAt ?? "none — the worker may be down"}\n- Outbox pending: ${r.outboxPending} · dead letters shown: ${r.deadLetters.length}\n- Queues: ${r.queues.map((q: any) => `${q.name} ${q.waiting ?? "?"}w/${q.active ?? "?"}a/${q.failed ?? "?"}f`).join(" · ")}\n\n${r.deadLetters.length ? `Newest dead letter: ${r.deadLetters[0].queue} — ${r.deadLetters[0].error}` : "No dead letters."}${tag}`;
    case "prospects": return `## People (${r.total})\n\n${list(r.prospects.map((p: any) => `**${p.brand ?? p.email}** — ${p.email}, ${p.country ?? "?"}, score ${p.score}, ${p.status}, email check ${p.verification ?? "not checked"}`), "Nobody matches that. I only know your uploaded lists — MailNex never scrapes.")}${tag}`;
    case "lists": return `## Uploaded lists\n\n${list(r.lists.map((l: any) => `**${l.name}** — ${l.rowsInserted} inserted of ${l.rowsTotal}, ${l.rowsInvalid} invalid`), "No lists uploaded yet.")}${tag}`;
    case "report": return `## ${r.title}\n\n${r.body}\n\n${r.note}${tag}`;
    case "analytics": return `## Analytics (${r.windowDays} days)\n\n- Cold sends in window: **${r.deliverability.coldSent}**\n- Hard bounces: ${r.deliverability.hardBounces.count} (${pct(r.deliverability.hardBounces.rate)}) · complaints ${r.deliverability.complaints.count} · unsubscribes ${r.deliverability.unsubscribes.count}\n- By step: ${r.byStep.map((s: any) => `step ${s.step} ${s.sent}`).join(" · ")}\n- Replies classified: ${Object.entries(r.classifications).map(([k, v]) => `${k} ${v}`).join(", ") || "none in window"}\n\n${r.sampleNote}${tag}`;
    case "settings": return `## Settings\n\n- AI: **${r.ai.provider}**, chat model ${r.ai.models.agent}, analysis ${r.ai.models.report}, budget $${r.ai.monthlyBudgetUsd}/month (hard stop)\n- Keys: DeepSeek ${r.ai.keys.deepseek.status}, custom ${r.ai.keys["openai-compatible"].status} — status only, never a character of a key\n- Tracking defaults for new campaigns: opens ${r.tracking.defaultTrackOpens ? "on" : "off"}, clicks ${r.tracking.defaultTrackClicks ? "on" : "off"}\n- Daily cap ${r.profile.dailySendCap}, mode ${r.profile.automationMode}, kill switch ${r.profile.paused ? "ON" : "off"}\n- Business address: ${r.profile.businessAddress ? "set" : "**missing — needed before real sending**"}\n\n${r.note}${tag}`;
    case "learning": return `## What is working

${r.whatIsWorking}

- Sends **${r.overall.sends}** · replies ${r.overall.reply.outcomes} · positive ${r.overall.positive.outcomes}
- To pick a winner: ${r.thresholds.decisionReady.minSends}+ sends and ${r.thresholds.decisionReady.minOutcomes}+ good replies on each side.

${r.demoNote}${tag}`;
    case "brief": return `${r.brief.body}${tag}`;
    case "forecast": return `## Forecast (${r.assumptions.days} days, ranges not promises)\n\n- Sends possible **${r.sends}** · replies ${r.replies.low}-${r.replies.high} · positives ${r.positives.low}-${r.positives.high} · calls ${r.calls.low}-${r.calls.high}\n- Basis: ${r.assumptions.basis}\n\n${r.note}${tag}`;
    case "proposals": return `## Proposals (${r.proposals.length})\n\n${list(r.proposals.map((p: any) => `**${p.title}** — ${p.status}, ${p.views} view(s)${p.priceText ? `, ${p.priceText}` : ", no price yet"}`), "No proposals yet. Ask me to draft one for a prospect; you set the price and approve the exact text in the UI.")}${tag}`;
    case "lab": return `## Reach inbox\n\n- Seeds: ${r.seeds.seeds.length} address(es), ${r.seeds.tests.length} test(s)\n- DNS snapshots: ${r.dnsSnapshots.length} · DMARC reports: ${r.dmarcReports.length}\n\n${r.seeds.note}${tag}`;
    case "sla": return `## Reply fast\n\nPositives waiting **${r.sla.positiveWaiting}** (${r.sla.waitingTooLong} too long).\n\n${list(r.threads.slice(0, 8).map((t: any) => `**${t.classification ?? "unclassified"}** urgency ${t.urgency} (${t.urgencyLabel}) — ${t.subject ?? "no subject"}${t.sla ? ` · waiting ${t.sla.ageMinutes} min` : ""}`), "No threads.")}\n\n${r.sla.playbook}${tag}`;
    case "monthly": return `## Monthly report\n\n- Cold sends ${r.counts.coldSent} · replies ${r.counts.replies} · positives ${r.counts.positives} · booked ${r.counts.booked}\n- Learning: ${r.learning.positive.plain}\n- Cost: ${r.cost.note}\n\nNot measured: ${r.notMeasured.join("; ")}${tag}`;
    case "audit_log": return `## History\n\n${list(r.entries.slice(0, 15).map((e: any) => `${new Date(e.at).toISOString()} · ${e.actor} · ${e.action}`), "Nothing recorded yet.")}${tag}`;
    default: return `## ${card.summary}\n\n\`\`\`json\n${JSON.stringify(r, null, 2).slice(0, 2500)}\n\`\`\`${tag}`;
  }
}

export async function runMockTurn(input: { conversationId: string; text: string; demoMode: boolean; reason?: string }) {
  const routed = routeIntent(input.text);
  const cards: ToolCard[] = [];
  let card: ToolCard | null = null;
  if (routed.tool) {
    card = await executeTool(routed.tool, routed.args ?? {}, { conversationId: input.conversationId })
      .catch((e: any): ToolCard => ({ tool: routed.tool!, tier: "unknown", summary: routed.tool!,
        args: routed.args ?? {}, status: "refused", error: e.message }));
    cards.push(card);
  }
  return { content: formatMockAnswer(routed.intent, card, input.demoMode)
      + (input.reason && routed.intent === "unknown" ? `\n\n_${input.reason}_` : ""),
    cards, intent: routed.intent, provider: "mock", model: "mock-operator",
    usage: { tokensIn: 0, tokensOut: 0, costUsd: 0, estimate: false, note: "Mock operator — no model call, no spending." } };
}
