// Stage 2 (12 Dec 2026): pilot launch pack, reply training mode, sales
// assets from offer data, capacity/forecast/goal planning. Rules above AI:
// training is simulation only (nothing can send from here — there is no send
// function in this file), assets render only saved offer data (proof only
// with permission, price only where the surface allows it), forecasts are
// labelled assumptions, and the pilot draft is created idempotently as a
// DRAFT — preparing is never launching.
import { desc, eq } from "drizzle-orm";
import { campaigns, db, deals, leads } from "@ces/db";
import { config } from "@ces/shared";
import { logAction } from "./index.ts";
import { getSettings, saveSettings } from "./app-settings.ts";
import { createCampaign, getCampaign, launchChecklist, PilotError } from "./campaigns.ts";
import { defaultOffer, listOffers, offerPriceText, publicOffer } from "./offers.ts";

// ---------------------------------------------------------------- training
export interface TrainingChoice { id: string; label: string; text: string; score: number; why: string }
export interface TrainingScenario {
  id: string; kind: string; title: string; from: string; subject: string; body: string;
  context: string; goal: string; choices: TrainingChoice[];
  checks: { id: string; label: string; points: number; pattern: RegExp; hint: string }[];
  avoid: { label: string; pattern: RegExp; penalty: number }[];
}
const C = (id: string, label: string, text: string, score: number, why: string): TrainingChoice =>
  ({ id, label, text, score, why });
export const TRAINING_SCENARIOS: TrainingScenario[] = [
  { id: "positive", kind: "Positive", title: "“Sounds relevant — send times”",
    from: "Maya (simulated) · maya@velvet-fashion.test", subject: "Re: Velvet Fashion — purchase events",
    body: "Hi the owner, this is actually relevant — our Meta numbers and Shopify numbers never agree. Can you send me a couple of times this week? — Maya",
    context: "Step 1 reply, 40 minutes after sending. She named the exact pain. Speed matters more than polish now.",
    goal: "Book the 20-Minute Tracking Review inside 5 minutes, with two concrete options and the booking link. No price dump — she asked for times.",
    choices: [
      C("book", "Book it now, two options + link",
        "Hi Maya — glad it landed. Two options that work on my side: tomorrow 15:00 or Thursday 16:30 your time, 20 minutes. If neither fits, pick any slot here: /book — I will walk through what I found, what it is likely costing, and exactly what I would fix first. No pitch deck.\n\n— the owner", 95,
        "Fast, concrete, one next step. Price stays for the call, exactly as approved."),
      C("price", "Send the full price breakdown first",
        "Hi Maya, before we book: the fix is $499 fixed, care plan $299/month, AI agent $500. Let me know if that works and I will send times.", 45,
        "She asked for times, not a quote. Leading with the whole menu cools a warm reply and breaks the price-after-reply-or-call rhythm."),
      C("vague", "“Great, when suits you?”",
        "Great to hear! When suits you for a chat sometime?", 40,
        "Friendly but frictionless in the wrong way — no times, no link, no duration. Warm replies die in open-ended threads.")],
    checks: [
      { id: "times", label: "Concrete times or the booking link", points: 30, pattern: /\/book|tomorrow|thursday|friday|monday|tuesday|wednesday|\d{1,2}:\d{2}/i, hint: "Give two concrete times and/or the /book link." },
      { id: "duration", label: "Names the 20-minute review", points: 20, pattern: /20[- ]?min/i, hint: "“20 minutes” lowers the cost of saying yes." },
      { id: "value", label: "Says what she gets on the call", points: 20, pattern: /found|fix first|costing|walk through/i, hint: "Findings, likely cost, fix order — the approved booking copy." },
      { id: "warmth", label: "Acknowledges her pain", points: 15, pattern: /glad|agree|numbers|relevant/i, hint: "Mirror her words back briefly." },
      { id: "sign", label: "Signed as the owner", points: 15, pattern: /owner/i, hint: "Sign it — a person, not a system." }],
    avoid: [
      { label: "Price menu before she asked", pattern: /\$\s?499|\$\s?299|\$\s?500/, penalty: 20 },
      { label: "Invented result claim", pattern: /increased|doubled|%\s*(more|lift|growth)/i, penalty: 30 }] },
  { id: "price-ask", kind: "Price ask", title: "“How much does this cost?”",
    from: "Tom (simulated) · tom@north-beauty.test", subject: "Re: North Beauty — purchase events",
    body: "Interesting. Before we go further — how much does this cost, and how long does it take? — Tom",
    context: "He replied, so the price rule now allows the number: price only after a reply or on the call. This is that moment.",
    goal: "Answer plainly: $499 fixed, 7 days, what is included, 50/50 terms, then one soft next step. No discounting against yourself.",
    choices: [
      C("plain", "Plain price, scope, terms, next step",
        "Hi Tom — fair question. It is $499 fixed for the Tracking + Conversion Fix: server-side Meta CAPI, GA4 and GTM set up and tested, your top 3 conversion leaks fixed, a before/after report, and 14 days of monitoring. Seven days from when I get access. Terms are 50% to start, 50% on handover — and if I cannot get your core events firing correctly server-side in that week, you do not pay the balance.\n\nWant the 20-minute review first so you can see the findings before deciding? /book\n\n— the owner", 95,
        "Exact approved numbers, scope boundary, guarantee as written, one next step."),
      C("discount", "Offer a discount to be safe",
        "It is $499, but I can do $349 if you decide this week — I am building my portfolio.", 30,
        "Never negotiate against an unasked objection. It also invents a deadline and undercuts the confirmed price."),
      C("dodge", "Refuse to say until a call",
        "I do not share pricing over email. Book a call and we can discuss.", 35,
        "He asked directly after replying — the rule allows the price now. Dodging reads as evasive and loses the thread.")],
    checks: [
      { id: "price", label: "States $499 fixed", points: 30, pattern: /\$\s?499/, hint: "The confirmed price, plainly." },
      { id: "timeline", label: "States 7 days", points: 15, pattern: /7 days|seven days/i, hint: "Timeline from access, as approved." },
      { id: "scope", label: "Says what is included", points: 20, pattern: /capi|ga4|gtm|conversion/i, hint: "Scope is what makes $499 legible." },
      { id: "terms", label: "50/50 terms or guarantee", points: 20, pattern: /50%|balance|guarantee/i, hint: "Terms and the events-firing guarantee, as written." },
      { id: "next", label: "One next step", points: 15, pattern: /\/book|review|call/i, hint: "End with exactly one easy next step." }],
    avoid: [
      { label: "Self-discount", pattern: /discount|\$\s?349|\$\s?399|special price/i, penalty: 25 },
      { label: "Revenue promise", pattern: /guarantee[ds]?\s+.*(revenue|sales|roi)|double your/i, penalty: 30 }] },
  { id: "have-agency", kind: "Objection", title: "“We already have an agency”",
    from: "Priya (simulated) · priya@lumen-skin.test", subject: "Re: Lumen Skin — purchase events",
    body: "Thanks, but we already have an agency handling our ads and tracking. — Priya",
    context: "The classic polite wall. The agency may be great — your audit finding is still a finding. Do not disparage anyone.",
    goal: "Respect the agency, restate the one observed gap as a question they can check, offer the findings for free, leave the door open.",
    choices: [
      C("respect", "Respect + one checkable finding",
        "That makes sense, Priya — and I am not looking to replace anyone. The one thing I could not observe on Lumen Skin was a server-side Purchase event, which is worth a two-minute check whoever owns it, because Meta optimises on whatever it receives. Happy to send the short breakdown for you to pass to your agency — no strings. And if it is already handled, I will happily be wrong.\n\n— the owner", 92,
        "No disparagement, one specific claim she can verify, free value, easy exit."),
      C("attack", "Imply the agency is failing",
        "Most agencies say that while the tracking is broken. Yours clearly is not checking — I can prove it on a call.", 15,
        "Attacking her team makes you the risk. It also claims more than an audit can prove."),
      C("fold", "Apologise and vanish",
        "Sorry to bother you, I will not email again.", 45,
        "Polite, but you threw away a real finding. A graceful door-open line costs nothing.")],
    checks: [
      { id: "respect", label: "Respects the agency", points: 25, pattern: /makes sense|not.*replace|whoever|pass to/i, hint: "They are her team; you are a guest." },
      { id: "finding", label: "One specific, checkable finding", points: 30, pattern: /purchase event|server-side|observe|check/i, hint: "The audit finding, stated as observable." },
      { id: "free", label: "Offers the breakdown freely", points: 25, pattern: /send|breakdown|no strings|happy to/i, hint: "Free findings travel inside companies." },
      { id: "door", label: "Easy exit / door open", points: 20, pattern: /wrong|already handled|if it|no pressure/i, hint: "Let her say no without friction." }],
    avoid: [
      { label: "Disparaging the agency", pattern: /your agency (is|isn't|clearly)|failing|incompetent/i, penalty: 35 },
      { label: "Price pitch into an objection", pattern: /\$\s?499/, penalty: 15 }] },
  { id: "send-info", kind: "Send info", title: "“Send me more info”",
    from: "Jonas (simulated) · jonas@fjord-apparel.test", subject: "Re: Fjord Apparel — purchase events",
    body: "Can you send me more info on what you found and what you do? — Jonas",
    context: "“More info” usually means “convince me in one screen or lose me”. A deck is where interest goes to die.",
    goal: "Send the findings summary itself (not a brochure), three bullets max, then the 20-minute review as the next step.",
    choices: [
      C("findings", "The findings, in the email",
        "Hi Jonas — here is the short version, no deck. On Fjord Apparel I observed: (1) the browser Purchase event fires, but I could not observe a server-side one, so ad-blocked orders are invisible to Meta; (2) GA4 and Shopify disagree on revenue by a visible margin; (3) your product pages carry no view_item event I could see. What I do: fix CAPI, GA4 and GTM server-side and your top conversion leaks in 7 days, fixed price, no retainer. The 20-minute review walks through each finding live: /book — or reply and I will answer here.\n\n— the owner", 93,
        "Info means findings. Specific, skimmable, one next step."),
      C("deck", "Attach a capability deck",
        "Sure — attached is our 24-slide capability deck and rate card. Let me know your thoughts.", 30,
        "Nobody reads the deck. It also sends prices before the findings earned attention."),
      C("callonly", "Refuse, call only",
        "It is easier to explain on a call. Book here: /book", 40,
        "He asked for info in writing. Refusing the format he chose loses him.")],
    checks: [
      { id: "bullets", label: "Findings stated concretely", points: 35, pattern: /observed|purchase|ga4|view_item|server-side/i, hint: "His store's findings, not your brochure." },
      { id: "offer", label: "What you do, one line", points: 25, pattern: /fix|7 days|fixed/i, hint: "The offer in one breath." },
      { id: "next", label: "One next step", points: 25, pattern: /\/book|reply|review/i, hint: "Review link or reply — pick one door." },
      { id: "short", label: "No deck/attachment theatre", points: 15, pattern: /no deck|short version|here is/i, hint: "Say it is short, then be short." }],
    avoid: [
      { label: "Rate card before findings", pattern: /rate card|\$\s?499|\$\s?299/, penalty: 15 },
      { label: "Invented metrics", pattern: /\d+%\s*(more|increase|lift)/i, penalty: 30 }] },
  { id: "ooo", kind: "Out of office", title: "Auto-reply: back on the 28th",
    from: "Auto-reply (simulated) · sara@bloom-beauty.test", subject: "Automatic reply: Bloom Beauty — purchase events",
    body: "I am out of office until 28 December with limited email access. For urgent matters contact support. — Sara",
    context: "Not a rejection — a date. MailNex parses OOO and resumes after the return date; your job is to not pitch a robot.",
    goal: "No reply now. Note the return date, resume the sequence after the 28th, and let the follow-up reference timing, not urgency.",
    choices: [
      C("resume", "No reply; resume after the 28th",
        "(No email sent.) Sequence paused for Sara until after 28 December; step 2 resumes then, opening with the finding, not “bumping this”.", 95,
        "Exactly right: an auto-reply is a calendar, not a conversation."),
      C("pitch", "Reply anyway with the pitch",
        "Hi Sara, while you are away — quick note on your tracking…", 10,
        "Pitching an out-of-office inbox burns the thread and possibly the mailbox's reputation."),
      C("support", "Email support instead",
        "Hi support team, Sara is away so I am writing to you about your Meta tracking…", 25,
        "Support did not ask, cannot buy, and now your domain looks like it sprays addresses.")],
    checks: [
      { id: "wait", label: "Waits until after the return date", points: 40, pattern: /28|after|resume|pause|wait/i, hint: "Name the date you will resume." },
      { id: "nosend", label: "Sends nothing now", points: 35, pattern: /no email|not send|nothing|no reply/i, hint: "The correct reply is no reply." },
      { id: "plan", label: "Has a resume plan", points: 25, pattern: /step|follow|sequence|opening/i, hint: "What happens on the 29th, in one line." }],
    avoid: [
      { label: "Pitching the auto-reply", pattern: /while you are away|quick note on your/i, penalty: 30 }] },
  { id: "wrong-person", kind: "Referral", title: "“Not me — talk to our ops lead”",
    from: "Dan (simulated) · dan@harbor-home.test", subject: "Re: Harbor Home — purchase events",
    body: "Not my area. You want Lena, our ops lead — she owns the store stack. — Dan",
    context: "A gift, if handled with permission. Lena has not consented to cold email; Dan's name is the bridge, if he offers it.",
    goal: "Thank Dan, ask if you may mention his name (or for an intro), and only then write to Lena once, referencing Dan. Never silently enrol her.",
    choices: [
      C("permission", "Ask permission to use his name",
        "Thanks Dan, appreciate the pointer. Would you be comfortable if I wrote to Lena mentioning you suggested her — or would you rather intro us? Either way I will keep it to the one finding and leave it there if it is not relevant.\n\n— the owner", 94,
        "Permission first, intro offered, one finding promised. Referrals compound when handled cleanly."),
      C("enrol", "Add Lena to the campaign silently",
        "(No reply to Dan.) Lena added to the pilot segment; step 1 sends tomorrow as if cold.", 5,
        "She never opted in and Dan's goodwill is spent without asking. Suppression and consent rules exist for exactly this."),
      C("cc", "CC Lena into a pitch immediately",
        "Hi Lena (cc Dan) — Dan said you own the store stack. Your Purchase events look broken; I fix that in 7 days for $499. Book here: /book", 35,
        "Fast, but it spends Dan's name without permission and leads with price to a stranger.")],
    checks: [
      { id: "thanks", label: "Thanks Dan", points: 20, pattern: /thank|appreciate/i, hint: "He did you a favour; say so." },
      { id: "permission", label: "Asks permission / intro", points: 40, pattern: /comfortable|mention|intro|permission|may i/i, hint: "His name is his to lend." },
      { id: "lena", label: "Names Lena and the one finding", points: 20, pattern: /lena/i, hint: "Show you listened." },
      { id: "restraint", label: "Promises restraint", points: 20, pattern: /one finding|leave it|not relevant|keep it/i, hint: "One email, easy exit." }],
    avoid: [
      { label: "Price to a stranger", pattern: /\$\s?499/, penalty: 20 },
      { label: "Silent enrolment", pattern: /added to|enrol/i, penalty: 30 }] },
  { id: "angry", kind: "Angry / opt-out", title: "“Stop emailing me”",
    from: "Ruth (simulated) · ruth@petal-and-co.test", subject: "Re: Petal & Co — purchase events",
    body: "This is the second email. Stop emailing me. I never asked for this. — Ruth",
    context: "The only correct move is instant, gracious suppression. MailNex stops the sequence on any reply and suppresses on opt-out — your words must match the system.",
    goal: "Apologise once, confirm she will not be emailed again, no pitch, no defence, no “one last thing”.",
    choices: [
      C("suppress", "Apologise, confirm, stop",
        "You are right to flag it, Ruth — sorry. I have removed you and you will not hear from me again. — the owner", 98,
        "Short, owns it, confirms suppression. This is the whole reply."),
      C("defend", "Defend the outreach",
        "Sorry, but your tracking genuinely is broken and most founders thank me. One last link and I will stop: /book", 5,
        "Arguing with an opt-out is how domains get complaints. The gate would refuse the send anyway."),
      C("silent", "Say nothing, just suppress",
        "(No reply.) Ruth suppressed silently.", 70,
        "Safe and compliant — suppression happens either way. A one-line apology is kinder and closes the loop for her.")],
    checks: [
      { id: "sorry", label: "Apologises without excuses", points: 35, pattern: /sorry|apolog/i, hint: "One clean apology." },
      { id: "confirm", label: "Confirms no more email", points: 40, pattern: /removed|will not hear|no more|won't email|not email/i, hint: "Say the suppression out loud." },
      { id: "short", label: "No pitch, no link", points: 25, pattern: /^[^$]{0,220}$/, hint: "Under ~40 words, nothing to click." }],
    avoid: [
      { label: "Pitching after opt-out", pattern: /\/book|\$\s?499|one last/i, penalty: 40 },
      { label: "Defending yourself", pattern: /but your|most founders|genuinely/i, penalty: 25 }] },
];

export function scoreTrainingReply(scenarioId: string, input: { choiceId?: string; text?: string }) {
  const s = TRAINING_SCENARIOS.find((x) => x.id === scenarioId);
  if (!s) throw new PilotError("Unknown training scenario.", 404);
  const choice = input.choiceId ? s.choices.find((c) => c.id === input.choiceId) : undefined;
  if (input.choiceId && !choice) throw new PilotError("Unknown choice for this scenario.");
  const text = String(input.text ?? choice?.text ?? "").trim();
  if (!text) throw new PilotError("Pick a reply or write your own first.");
  const feedback: { label: string; ok: boolean; points: number; hint?: string }[] = [];
  let score = 0;
  for (const ch of s.checks) {
    const ok = ch.pattern.test(text);
    if (ok) score += ch.points;
    feedback.push({ label: ch.label, ok, points: ok ? ch.points : 0, hint: ok ? undefined : ch.hint });
  }
  for (const a of s.avoid) if (a.pattern.test(text)) {
    score -= a.penalty;
    feedback.push({ label: `Avoid: ${a.label}`, ok: false, points: -a.penalty });
  }
  // A picked choice carries its authored quality; free text is judged by the
  // rubric alone. Blend so a good pick is not punished by regex blind spots.
  if (choice && !input.text) score = Math.round((score + choice.score) / 2);
  score = Math.max(0, Math.min(100, Math.round(score)));
  const best = [...s.choices].sort((a, b) => b.score - a.score)[0];
  return { scenarioId: s.id, score,
    grade: score >= 85 ? "Send-ready (in real life: after your exact-text approval)"
      : score >= 60 ? "Workable — tighten the misses below"
      : score >= 35 ? "Risky — this thread probably dies here" : "Do not send this version",
    feedback, choiceWhy: choice?.why ?? null,
    bestChoice: { id: best.id, label: best.label, text: best.text, why: best.why },
    principle: "Simulation only — nothing was sent and nothing can send from training. In the real inbox the rule is exact-text approval: the system never sends words you have not read and approved as-is.",
    source: "Deterministic rules rubric — no AI call, no spending. The agent can coach further in chat." };
}

export async function trainingState() {
  const s = await getSettings();
  const attempts = s.stage2.trainingAttempts;
  const perScenario = TRAINING_SCENARIOS.map((sc) => {
    const mine = attempts.filter((a) => a.scenarioId === sc.id);
    return { scenarioId: sc.id, attempts: mine.length,
      best: mine.length ? Math.max(...mine.map((a) => a.score)) : null,
      last: mine.at(-1) ?? null };
  });
  return { scenarios: TRAINING_SCENARIOS.map(({ checks: _c, avoid: _a, ...rest }) => rest),
    progress: perScenario,
    summary: { attempted: perScenario.filter((p) => p.attempts > 0).length,
      total: TRAINING_SCENARIOS.length,
      mastered: perScenario.filter((p) => (p.best ?? 0) >= 85).length,
      attempts: attempts.length },
    note: "Practice inbox. Every person here is simulated (.test), every reply is scored by rules, and there is no send button — by design." };
}
export async function submitTraining(scenarioId: string, input: { choiceId?: string; text?: string }) {
  const result = scoreTrainingReply(scenarioId, input);
  const s = await getSettings();
  await saveSettings({ stage2: { trainingAttempts: [...s.stage2.trainingAttempts,
    { scenarioId, at: new Date().toISOString(), score: result.score, choiceId: input.choiceId ?? null }] } as any });
  await logAction("training.attempt", { scenarioId, score: result.score }, "owner");
  return { ...result, progress: (await trainingState()).progress };
}

// ---------------------------------------------------------------- pilot pack
export const PILOT_PACK_NAME = "PILOT DRAFT — Tracking Fix pilot (not launched)";
export const PILOT_RUNBOOK: { day: string; title: string; items: { id: string; label: string; detail: string }[] }[] = [
  { day: "Day −3", title: "Domains and DNS before anything else", items: [
    { id: "d-3-domains", label: "Outreach domains bought and separate from example.com", detail: "Never cold-send from the main domain. 2–3 mailboxes per domain is the sane shape." },
    { id: "d-3-dns", label: "SPF, DKIM, DMARC and MX green in Mailboxes", detail: "The DNS checker must pass on the real domains — the send gate refuses failing domains in pilot." },
    { id: "d-3-address", label: "Business address in the footer", detail: "Settings → Profile. A real footer is a legal and trust requirement, not decoration." }] },
  { day: "Day −2", title: "List and audits", items: [
    { id: "d-2-list", label: "30–50 prospects uploaded and verified", detail: "US/UK Shopify fashion & beauty, score line 60. Invalid never enrolls; catch-all stays slow or out." },
    { id: "d-2-audits", label: "Every pilot prospect audited", detail: "Copy may only claim what the audit observed. No audit, weaker copy — that is the honest trade." },
    { id: "d-2-suppress", label: "Suppression list imported", detail: "Clients, competitors, anyone who ever said no. Checked last, before every send." }] },
  { day: "Day −1", title: "Seed test and read-through", items: [
    { id: "d-1-seed", label: "Seed test read in real inboxes you control", detail: "Gmail + Outlook at minimum: placement, authentication headers, opt-out, tone. Use the Deliverability lab to record placement." },
    { id: "d-1-read", label: "Every step-1 draft read once by the owner", detail: "That reading is the pilot. Reject anything you would not sign." },
    { id: "d-1-tracking", label: "Tracking decision made (Option A suggested)", detail: "Opens+clicks ON only for this pilot as diagnostics, human-likely headline, then off for scale." }] },
  { day: "Day 0", title: "Launch small, inside caps", items: [
    { id: "d0-checklist", label: "Launch checklist has zero blocking items", detail: "No override exists — if it blocks, fix the thing, not the checklist." },
    { id: "d0-caps", label: "Caps at ramp start (3–5/day per mailbox)", detail: "Pilot ceiling per mailbox, prospect-local 9–16 windows, follow-ups reserved first." },
    { id: "d0-kill", label: "Kill switch location known", detail: "Pause all, top right. You should never need it; you should always know where it is." }] },
  { day: "Days 1–3", title: "Replies are the product", items: [
    { id: "d1-sla", label: "Positive replies answered inside 5 minutes in working hours", detail: "Speed on positives moves revenue more than any copy test at this scale. Training mode rehearses the seven shapes." },
    { id: "d1-bounce", label: "Bounce and complaint watch", detail: "Stop rules below. A bounce spike is a list problem until proven otherwise." },
    { id: "d1-agent", label: "Daily agent prompt: “What needs me today?”", detail: "Then: “Which replies are waiting longest?” and “Any mailbox health change overnight?”" }] },
  { day: "Days 4–7", title: "Follow-ups and first calls", items: [
    { id: "d4-steps", label: "Step 2 (day 3) landing inside windows", detail: "Follow-ups reserve capacity first; a reply stops the sequence instantly." },
    { id: "d4-briefs", label: "Call brief read before every call", detail: "What you claimed, the offer section, price on record — walk in knowing exactly what was said." },
    { id: "d4-proposals", label: "Proposals approved as exact text only", detail: "The system refuses to send words or prices you did not approve as-is." }] },
  { day: "Days 8–14", title: "Judge honestly, then decide", items: [
    { id: "d8-teardown", label: "Step 3 teardown (day 7) and step 4 close (day 14)", detail: "The polite close earns replies precisely because it lets people leave." },
    { id: "d8-judge", label: "Judge on positives, findings requests, booked calls — with denominators", detail: "Zero positives after a real sample is an offer problem, not a volume problem. Insights shows what is and is not knowable yet." },
    { id: "d8-decide", label: "Decide: fix, continue, or stop — in writing", detail: "One change at a time if you continue. Scaling a pilot that has not earned it is how domains die." }] },
];
export const PILOT_STOP_RULES = [
  { signal: "Hard bounce rate", threshold: "Pause the campaign above 2% of sent (and investigate above 1%)", why: "Bounces are a list-quality verdict; continuing spends domain reputation to learn nothing new." },
  { signal: "Spam complaints", threshold: "Pause above 0.1% of sent; a single complaint gets read the same day", why: "Complaints are the fastest route to the spam folder for every future send." },
  { signal: "Mailbox health", threshold: "Any mailbox resting/burned pauses its sequences", why: "Health gates already refuse; do not route around them by hand." },
  { signal: "Reply quality", threshold: "Three angry/opt-out replies in a day = stop and re-read the copy", why: "Anger at scale means targeting or tone is wrong, not that volume is low." },
  { signal: "Positive SLA", threshold: "Positives waiting over 1 working hour = drop everything else", why: "A warm reply answered tomorrow is a cold reply." },
];
export const PILOT_AGENT_PROMPTS = [
  "What needs me today, in order?",
  "Which positive replies are waiting longest, and what exact text do you propose?",
  "Show me bounce, complaint and unsubscribe counts with denominators for the pilot.",
  "Any mailbox health or DNS change overnight?",
  "What is actually working so far — with sample sizes, not vibes?",
  "Draft tomorrow's follow-ups but do not send anything; I approve exact text.",
];

export async function pilotPack() {
  const [existing] = await db.select().from(campaigns).where(eq(campaigns.name, PILOT_PACK_NAME));
  const offer = await defaultOffer();
  let campaign: any = existing ? await getCampaign(existing.id) : null;
  let created = false;
  if (!campaign) {
    if (!offer) throw new PilotError("No default offer — set one in Offers first, then the pilot pack can be built from it.", 422);
    campaign = await createCampaign({
      name: PILOT_PACK_NAME, offerId: offer.id,
      icp: "Shopify fashion and beauty brands, US + UK first, already running ads",
      dailyCap: 10, isPilot: true, pilotSize: 40, mode: "autopilot",
      segment: { countries: ["US", "GB"], platform: "shopify", minScore: 60, verification: ["valid"] },
      sendWindow: { days: [1, 2, 3, 4, 5], startHour: 9, endHour: 16 },
      trackOpens: false, trackClicks: false, mailboxPool: [],
    }, "owner");
    created = true;
    await logAction("pilot.pack_created", { campaignId: campaign.id, offerId: offer.id }, "owner");
  }
  const s = await getSettings();
  return { campaign, created, demo: config.sendingMode === "demo",
    externalSending: false,
    offer: offer ? publicOffer(offer) : null,
    checklist: await launchChecklist(campaign.id).catch(() => null),
    defaults: { segment: "US + UK · Shopify · fashion/beauty niche on the list · score ≥ 60 · verified valid",
      caps: "Campaign 10/day to start; 3–5/day per mailbox at ramp start, pilot ceiling enforced by the gate",
      window: "Mon–Fri 09:00–16:00 prospect-local", pilotSize: 40,
      tracking: "Option A suggested: opens+clicks ON only for this pilot as diagnostics, then off for scale (currently off — your switch, in the builder/pilot wizard)" },
    runbook: PILOT_RUNBOOK, runbookChecked: s.stage2.runbookChecked,
    stopRules: PILOT_STOP_RULES, agentPrompts: PILOT_AGENT_PROMPTS,
    seedPlan: [
      "Seed to inboxes you control on at least two providers (Gmail + Outlook) before Day 0.",
      "Read it like a founder: subject, first line, one finding, opt-out, signature, business address.",
      "Check authentication in the headers (SPF/DKIM/DMARC pass) — not just that it arrived.",
      "Record placement in the Deliverability lab seed tests; “unknown” is not a result.",
      "In demo the seed lands in Mailpit only and proves copy/plumbing, never placement."],
    note: "PILOT DRAFT — created idempotently, never launched, nobody enrolled, external sending off. Launching is a separate deliberate act after the checklist passes." };
}
export async function saveRunbook(checked: string[]) {
  const valid = new Set(PILOT_RUNBOOK.flatMap((d) => d.items.map((i) => i.id)));
  const clean = [...new Set(checked.map(String))].filter((id) => valid.has(id));
  await saveSettings({ stage2: { runbookChecked: clean } as any });
  return { runbookChecked: clean, total: valid.size };
}

// ---------------------------------------------------------------- assets
export const esc = (s: any) => String(s ?? "").replace(/[&<>"']/g,
  (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const permittedProof = (o: any) => (o?.proofLinks ?? []).filter((p: any) => p.permission);

export function signatureAssets(sig: { role: string; site: string; line: string }) {
  const text = `MailNex Owner\n${sig.role}\n${sig.line}\n${sig.site}`;
  const html = `<table cellpadding="0" cellspacing="0" style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#111827">`
    + `<tr><td style="font-weight:700;font-size:15px">MailNex Owner</td></tr>`
    + `<tr><td style="color:#475569">${esc(sig.role)}</td></tr>`
    + `<tr><td style="color:#475569">${esc(sig.line)}</td></tr>`
    + `<tr><td><a href="https://${esc(sig.site.replace(/^https?:\/\//, ""))}" style="color:#7257F5;text-decoration:none">${esc(sig.site)}</a></td></tr></table>`;
  return { text, html, note: "Copy into your mailbox signature settings. No tracking pixel, no image that can break — text and one link." };
}
export function bookingEmbedAssets(webBase = "") {
  const src = `${webBase.replace(/\/$/, "")}/book`;
  return { iframe: `<iframe src="${src}" title="Book a 20-Minute Tracking Review with MailNex Owner" `
      + `style="width:100%;max-width:760px;height:820px;border:0" loading="lazy"></iframe>`,
    link: `<a href="${src}">Book a 20-Minute Tracking Review</a>`,
    note: "Paste the iframe into example.com only after MailNex is on a public HTTPS host — /book allows framing from example.com (and www) and nowhere else. Until then the link version is the honest embed. Nothing here is deployed by MailNex." };
}
export function landingSectionHtml(o: any, upsell: any, care: any, webBase = "") {
  const price = offerPriceText(o);
  const li = (items: string[]) => items.map((d) => `      <li>${esc(d)}</li>`).join("\n");
  return `<!-- MailNex offer section for example.com — generated from the saved offer.
     Review it, then paste into the site yourself. MailNex does not deploy anything.
     No proof is shown because none is saved with permission; add proof in Offers first. -->
<section class="tracking-fix" style="font-family:Inter,Arial,sans-serif;color:#111827;max-width:880px;margin:0 auto;padding:48px 20px">
  <p style="color:#7257F5;font-weight:600;letter-spacing:.04em;text-transform:uppercase;font-size:13px">Shopify tracking + conversion</p>
  <h2 style="font-size:34px;line-height:1.15;margin:8px 0 12px">${esc(o.name)}</h2>
  <p style="font-size:17px;line-height:1.65;color:#334155">${esc(o.tagline ?? o.description)}</p>
  <h3 style="margin:28px 0 8px">What is included</h3>
  <ul style="line-height:1.8;color:#334155">
${li(o.deliverables ?? [])}
  </ul>
${(o.exclusions ?? []).length ? `  <p style="color:#64748B">Not included: ${esc((o.exclusions ?? []).join("; "))} — those are separate quotes.</p>\n` : ""}${o.guarantee ? `  <p style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px;padding:16px;line-height:1.65"><strong>Guarantee.</strong> ${esc(o.guarantee)}</p>\n` : ""}  <p style="font-size:17px"><strong>${esc(price ?? "[price — set in Offers]")}</strong>${o.paymentTerms ? ` · ${esc(o.paymentTerms)}` : ""}${o.timelineDays ? ` · ${o.timelineDays} days from access` : ""}</p>
${upsell ? `  <p style="color:#334155">Optional add-on: <strong>${esc(upsell.name)}</strong> — ${esc(offerPriceText(upsell) ?? "")}. ${esc(upsell.tagline ?? "")}</p>\n` : ""}${care ? `  <p style="color:#334155">After the fix: <strong>${esc(care.name)}</strong> — ${esc(offerPriceText(care) ?? "")} for monitoring and priority fixes.</p>\n` : ""}  <p style="margin-top:24px"><a href="${esc(webBase.replace(/\/$/, ""))}/book" style="background:#7257F5;color:#fff;padding:13px 22px;border-radius:9px;text-decoration:none;font-weight:600">Book a 20-Minute Tracking Review</a></p>
  <p style="color:#64748B;font-size:14px">MailNex Owner · example.com · No pitch deck, no obligation — the findings, the fix order, and a fixed price if you want me to do it.</p>
</section>
`;
}
export async function salesAssets(offerId?: string) {
  const offers = await listOffers({ includeArchived: true });
  const o = offerId ? offers.find((x: any) => x.id === offerId) : offers.find((x: any) => x.isDefault) ?? offers[0];
  if (!o) throw new PilotError("No offer saved yet — create one in Offers first.", 422);
  const byId = (id: any) => offers.find((x: any) => x.id === id) ?? null;
  const upsell = byId(o.upsellOfferId), care = byId(o.carePlanOfferId), downsell = byId(o.downsellOfferId);
  const s = await getSettings();
  const webBase = s.tracking.webBaseUrl || "";
  return { offer: o, upsell, carePlan: care, downsell,
    proof: permittedProof(o),
    proofNote: permittedProof(o).length ? "Only permissioned proof renders in assets."
      : "No permissioned proof saved — assets show none and invent none. Add proof with permission in Offers when you have results you can defend.",
    offerSheet: { title: o.name, tagline: o.tagline, description: o.description,
      priceText: offerPriceText(o), paymentTerms: o.paymentTerms, timeline: o.timelineText,
      deliverables: o.deliverables ?? [], exclusions: o.exclusions ?? [], guarantee: o.guarantee,
      cta: o.cta, bookingHeadline: o.bookingHeadline, bookingSub: o.bookingSub },
    auditTemplate: { title: "Store tracking audit — [Store name]",
      sections: [
        { heading: "What I observed", lines: ["[Finding 1 — observed on the page source, with the page it was seen on]",
          "[Finding 2 — what could not be observed, stated as not-observed, never as absent]",
          "[Finding 3 — where GA4 / Meta / Shopify disagree, with the numbers you actually saw]"] },
        { heading: "What it is likely costing", lines: ["Ads optimising on incomplete events spend toward the wrong signal. [Say only what the evidence supports — no invented revenue figures.]"] },
        { heading: "What I would fix first", lines: (o.deliverables ?? []).slice(0, 3) },
        { heading: "What I would leave alone", lines: ["[Anything already working — naming it is what makes the rest believable.]"] },
        { heading: "Next step", lines: [`20-Minute Tracking Review to walk through these findings. If you want me to do the fix: ${offerPriceText(o) ?? "[price]"}${o.paymentTerms ? `, ${o.paymentTerms}` : ""}.`] }] },
    proposalTemplate: { title: `Proposal — ${o.name} for [Store name]`,
      intro: o.proposalIntro ?? o.description, deliverables: o.deliverables ?? [],
      exclusions: o.exclusions ?? [], timeline: o.timelineText, guarantee: o.guarantee,
      priceText: offerPriceText(o), paymentTerms: o.paymentTerms,
      note: "The live proposal builder (Calls & closing) generates this per prospect with their audit findings and exact-text approval. This template is the shape, not a sendable document." },
    caseStudyTemplate: { title: "Case study — [Client, only with written permission]",
      permissionRule: "Publish nothing without the client's explicit permission recorded in Offers → proof links. Brackets block approval in Clients & invoices until filled with real, permissioned facts.",
      sections: [
        { heading: "The store", lines: ["[Brand, platform, niche — only what the client agreed to share]"] },
        { heading: "The problem we could prove", lines: ["[Observed tracking gaps, before-state evidence]"] },
        { heading: "What was done", lines: (o.deliverables ?? []).slice(0, 4) },
        { heading: "What changed (measured, not promised)", lines: ["[Before/after event firing and match quality — measured values with dates. Revenue only if the client supplied and approved the figure.]"] },
        { heading: "In their words", lines: ["[Quote — verbatim, with permission, or delete this section]"] }] },
    signature: signatureAssets(s.stage2.signature),
    signatureSettings: s.stage2.signature,
    bookingEmbed: bookingEmbedAssets(webBase),
    landingHtml: landingSectionHtml(o, upsell, care, webBase),
    landingFilename: "ownerhassan-offer-section.html",
    note: "Generated from the saved offer — edit the offer in Offers and every asset follows. The landing HTML is a download for you to review and paste; MailNex never deploys to example.com." };
}
export async function saveSignature(sig: any) {
  const clean = { role: String(sig?.role ?? "").slice(0, 160),
    site: String(sig?.site ?? "example.com").replace(/^https?:\/\//, "").slice(0, 160),
    line: String(sig?.line ?? "").slice(0, 200) };
  if (!clean.role || !clean.site) throw new PilotError("A signature needs a role line and a site.");
  await saveSettings({ stage2: { signature: clean } as any });
  return signatureAssets(clean);
}

// ---------------------------------------------------------------- planning
export function forecastMath(input: { clientsPerMonth: number; fixCents: number; careCents: number;
  upsellCents: number; careAttachPct: number; upsellAttachPct: number; months: number }) {
  const m = Math.max(1, Math.min(24, Math.floor(input.months || 6)));
  const rows = []; let careClients = 0, cumulative = 0;
  for (let i = 1; i <= m; i++) {
    const fix = input.clientsPerMonth * input.fixCents;
    const upsell = input.clientsPerMonth * (input.upsellAttachPct / 100) * input.upsellCents;
    careClients += input.clientsPerMonth * (input.careAttachPct / 100);
    const care = careClients * input.careCents;
    const total = fix + upsell + care; cumulative += total;
    rows.push({ month: i, fixCents: Math.round(fix), upsellCents: Math.round(upsell),
      careCents: Math.round(care), careClients: Math.round(careClients * 10) / 10,
      totalCents: Math.round(total), cumulativeCents: Math.round(cumulative) });
  }
  return rows;
}
export async function planningState() {
  const [s, offers, dealRows, leadRows] = await Promise.all([getSettings(),
    listOffers({ includeArchived: true }), db.select().from(deals).orderBy(desc(deals.createdAt)),
    db.select({ id: leads.id, email: leads.email }).from(leads)]);
  const def = offers.find((o: any) => o.isDefault) ?? null;
  const byId = (id: any) => offers.find((o: any) => o.id === id) ?? null;
  const upsell = def ? byId(def.upsellOfferId) : null;
  const care = def ? byId(def.carePlanOfferId) : null;
  const p = s.stage2.planner;
  // Real deals only: a won deal on a .test/demo lead is rehearsal, not a client.
  const demoLead = new Set(leadRows.filter((l) => /\.(test|invalid|local)$|@example\./i.test(l.email)).map((l) => l.id));
  const wonAll = dealRows.filter((d) => /won/i.test(d.stage));
  const won = wonAll.filter((d) => !d.leadId || !demoLead.has(d.leadId));
  const demoWon = wonAll.length - won.length;
  const capacityClients = p.hoursPerClient > 0
    ? Math.floor(p.hoursAvailablePerMonth / p.hoursPerClient) : null;
  return { planner: p,
    offer: def ? { id: def.id, name: def.name, priceText: offerPriceText(def),
      priceAmountCents: def.priceAmountCents, capacitySlotsPerMonth: def.capacitySlotsPerMonth,
      timelineDays: def.timelineDays } : null,
    upsell: upsell ? { name: upsell.name, priceText: offerPriceText(upsell), priceAmountCents: upsell.priceAmountCents } : null,
    carePlan: care ? { name: care.name, priceText: offerPriceText(care), priceAmountCents: care.priceAmountCents } : null,
    capacity: { slotsPerMonth: def?.capacitySlotsPerMonth ?? null,
      hoursPerClient: p.hoursPerClient, hoursAvailablePerMonth: p.hoursAvailablePerMonth,
      clientsByHours: capacityClients,
      note: "Capacity is the smaller of offer slots and your hours. Selling past it breaks the 7-day promise, which is the offer." },
    forecast: forecastMath({ clientsPerMonth: p.clientsPerMonth,
      fixCents: def?.priceAmountCents ?? 0, careCents: care?.priceAmountCents ?? 0,
      upsellCents: upsell?.priceAmountCents ?? 0, careAttachPct: p.careAttachPct,
      upsellAttachPct: p.upsellAttachPct, months: p.forecastMonths }),
    forecastNote: "Arithmetic on your assumptions, not a prediction. Prices come from the saved offers; attach rates and client pace are yours to edit. Real revenue is counted in Clients & invoices, from paid invoices only.",
    goal: { clients: p.goalClients, date: p.goalDate || null,
      wonDeals: won.length,
      demoWon,
      wonNote: won.length ? `Counted from real won deals in the pipeline${demoWon ? `; ${demoWon} demo (.test) won deal(s) excluded` : ""}.`
        : `No real won deals yet, so progress is honestly zero${demoWon ? ` (${demoWon} demo .test won deal(s) in the pipeline do not count)` : ""}. Demo activity never counts as a client.`,
      remaining: Math.max(0, p.goalClients - won.length) } };
}
export async function savePlanner(patch: any) {
  const num = (v: any, lo: number, hi: number) => Math.max(lo, Math.min(hi, Number(v)));
  const clean: any = {};
  if (patch.hoursPerClient !== undefined) clean.hoursPerClient = num(patch.hoursPerClient, 1, 200);
  if (patch.hoursAvailablePerMonth !== undefined) clean.hoursAvailablePerMonth = num(patch.hoursAvailablePerMonth, 1, 400);
  if (patch.clientsPerMonth !== undefined) clean.clientsPerMonth = num(patch.clientsPerMonth, 0, 50);
  if (patch.careAttachPct !== undefined) clean.careAttachPct = num(patch.careAttachPct, 0, 100);
  if (patch.upsellAttachPct !== undefined) clean.upsellAttachPct = num(patch.upsellAttachPct, 0, 100);
  if (patch.forecastMonths !== undefined) clean.forecastMonths = Math.floor(num(patch.forecastMonths, 1, 24));
  if (patch.goalClients !== undefined) clean.goalClients = Math.floor(num(patch.goalClients, 0, 1000));
  if (patch.goalDate !== undefined) clean.goalDate = /^\d{4}-\d{2}-\d{2}$/.test(String(patch.goalDate)) ? String(patch.goalDate) : "";
  if (!Object.keys(clean).length || Object.values(clean).some((v) => typeof v === "number" && !Number.isFinite(v)))
    throw new PilotError("Check the planner numbers — hours, pace, attach rates and goal must be plain numbers.");
  await saveSettings({ stage2: { planner: clean } as any });
  return planningState();
}
