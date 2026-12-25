// Real AI adapter: any OpenAI-compatible /chat/completions endpoint (OpenAI, OpenRouter,
// Together, Groq, a local server…). 06-AI rules, enforced here rather than hoped for:
//   · AI returns structured JSON, validated with zod. Invalid output is an error, never a guess.
//   · AI never decides to send. Code applies gates and the linter to whatever comes back.
//   · Facts come from the audit. Every prompt says so, and claims must cite fact IDs.
//   · No key = a clear "not configured" error. Never a silent fall back to fake output.
//
// Env (private .env only, never code, never chat):
//   AI_API_KEY    required
//   AI_BASE_URL   default https://api.openai.com/v1
//   AI_MODEL      default gpt-4o-mini   (AI_MODEL_CHEAP / AI_MODEL_BEST override per task)

import { z } from "zod";

export class AiNotConfiguredError extends Error {
  constructor() {
    super("AI is not configured. Set AI_API_KEY (and optionally AI_BASE_URL / AI_MODEL) in the private .env, or keep AI_PROVIDER=mock for demo data. Keys never go in code or chat.");
    this.name = "AiNotConfiguredError";
  }
}

export function aiConfig() {
  return {
    apiKey: process.env.AI_API_KEY?.trim() || undefined,
    baseUrl: (process.env.AI_BASE_URL?.trim() || "https://api.openai.com/v1").replace(/\/+$/, ""),
    model: process.env.AI_MODEL?.trim() || "gpt-4o-mini",
    cheap: process.env.AI_MODEL_CHEAP?.trim() || process.env.AI_MODEL?.trim() || "gpt-4o-mini",
    best: process.env.AI_MODEL_BEST?.trim() || process.env.AI_MODEL?.trim() || "gpt-4o-mini",
  };
}
export const isAiConfigured = () => Boolean(aiConfig().apiKey);

const HONESTY = [
  "You write for MailNex Owner, a freelance e-commerce developer (Shopify/WooCommerce, server-side Meta CAPI + GA4 tracking, CRO) for fashion, beauty and lifestyle brands. Site: example.com.",
  "Use ONLY the facts in INPUT. Each fact has an id. Do not add any other fact, number, percentage, result, client name, testimonial or claim.",
  "Every sentence that states a fact about the prospect's store must appear in \"claims\" with the fact ids it relies on.",
  "Absence in page source is not proof of absence: write \"I could not observe X in the page source\", never \"you don't have X\".",
  "No guarantees, no invented urgency, no fake familiarity (never imply a past conversation), no spintax, no emojis, no exclamation marks, no \"I hope this finds you well\".",
  "Plain text, first person singular, short sentences, British or American spelling to match the prospect's country.",
  "Reply with ONE JSON object and nothing else. No markdown fences, no commentary.",
].join("\n");

/** One structured call, zod-validated, with a single repair attempt on bad JSON. */
export async function aiJson<T>(opts: { task: string; system: string; input: unknown; schema: z.ZodType<T>; tier?: "cheap" | "best"; temperature?: number; timeoutMs?: number }): Promise<T> {
  const cfg = aiConfig();
  if (!cfg.apiKey) throw new AiNotConfiguredError();
  const model = opts.tier === "best" ? cfg.best : cfg.cheap;
  let lastProblem = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: "POST",
      signal: AbortSignal.timeout(opts.timeoutMs ?? 60_000),
      headers: { "content-type": "application/json", authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify({
        model,
        temperature: opts.temperature ?? 0.4,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: `${HONESTY}\n\n${opts.system}` },
          { role: "user", content: `INPUT:\n${JSON.stringify(opts.input, null, 2)}${lastProblem ? `\n\nYour previous reply was rejected: ${lastProblem}\nReturn only valid JSON matching the shape exactly.` : ""}` },
        ],
      }),
    }).catch((e: Error) => { throw new Error(`AI provider unreachable for ${opts.task} (${cfg.baseUrl}): ${e.message}. Drafts wait; nothing is sent on a guess.`); });
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 300);
      // Never echo the key; provider bodies are safe to show at this length.
      throw new Error(`AI provider returned ${res.status} for ${opts.task} (model ${model}). ${res.status === 401 ? "The key was rejected — check AI_API_KEY." : res.status === 429 ? "Rate limited or out of credit." : detail}`);
    }
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const raw = data.choices?.[0]?.message?.content ?? "";
    let parsed: unknown;
    try { parsed = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, "")); }
    catch { lastProblem = "it was not valid JSON"; continue; }
    const checked = opts.schema.safeParse(parsed);
    if (checked.success) return checked.data;
    lastProblem = checked.error.issues.map((i) => `${i.path.join(".") || "root"}: ${i.message}`).join("; ").slice(0, 400);
  }
  throw new Error(`AI returned unusable output for ${opts.task} twice (${lastProblem}). Routed to review instead of guessing.`);
}

export const claimSchema = z.object({ sentence: z.string(), refs: z.array(z.string()).default([]) });
export const aiPersonalizationSchema = z.object({
  subject: z.string().min(3).max(90),
  firstLine: z.string(),
  observation: z.string(),
  cta: z.string(),
  fullBody: z.string().min(80),
  claims: z.array(claimSchema).default([]),
});
export const aiClassificationSchema = z.object({
  category: z.enum(["interested", "meeting_ready", "asks_for_findings", "objection", "not_now", "wrong_person", "out_of_office", "unsubscribe", "complaint", "auto_reply", "other"]),
  confidence: z.number().min(0).max(1),
  reasons: z.array(z.string()).default([]),
  returnDate: z.string().optional(),
  referralEmail: z.string().optional(),
  mentionsPrice: z.boolean().default(false),
  mentionsLegal: z.boolean().default(false),
  suggestedReply: z.string().optional(),
});
export const aiSequenceSchema = z.object({
  steps: z.array(z.object({
    step: z.number().int().min(1).max(4),
    delayDays: z.number().int().min(0).max(30),
    angle: z.string(),
    subject: z.string().min(3).max(90),
    body: z.string().min(60),
    claims: z.array(claimSchema).default([]),
  })).length(4),
});
export const aiAuditInterpretationSchema = z.object({
  summary: z.string(),
  painPoints: z.array(z.object({ id: z.string(), phrasing: z.string(), whyItMatters: z.string(), refs: z.array(z.string()).min(1) })).max(3),
  questionsToAsk: z.array(z.string()).max(5).default([]),
});

export interface Fact { id: string; label?: string; observed?: boolean | null; confidence?: number; evidence?: string; text?: string }

export const realAi = {
  name: "openai-compatible",
  get model() { return aiConfig().model; },

  /** Per-lead step-1 draft. Output still goes through lint + gates before anything sends. */
  async personalize(input: { leadName?: string; company: string; country?: string | null; painPoints: string[]; facts?: Fact[]; offer: string; proof?: { id: string; text: string }[]; voice?: string }) {
    return aiJson({
      task: "personalize", tier: "cheap", temperature: 0.4, schema: aiPersonalizationSchema,
      system: [
        "Write step 1 of a cold email: 50–90 words of body, no links, ends with a yes/no question.",
        "Lead with the single strongest observed finding. Mention at most two.",
        "Include the opt-out line exactly: Not relevant? Reply \"stop\" and I won't email you again.",
        "Sign off as MailNex Owner, example.com. No 'Re:' subject on a first email.",
        'JSON shape: {"subject","firstLine","observation","cta","fullBody","claims":[{"sentence","refs":[]}]}',
      ].join("\n"),
      input: { ...input, facts: input.facts ?? input.painPoints.map((text, i) => ({ id: `pp.observed_${i + 1}`, text })) },
    });
  },

  /** Only for replies the rule classifier could not settle. Bounces and opt-outs never reach here. */
  async classifyReply(text: string, context: { offer?: string; lastOutbound?: string } = {}) {
    return aiJson({
      task: "classify", tier: "cheap", temperature: 0, schema: aiClassificationSchema,
      system: [
        "Classify one reply to a cold email.",
        "complaint = mentions spam, reporting, legal action, GDPR/data request, or asks how we got their email.",
        "asks_for_findings = wants the audit/breakdown. meeting_ready = wants a call or a calendar link.",
        "objection = price, existing agency, proof requests, scepticism. not_now = timing. wrong_person = not their area or they left.",
        "When unsure between a positive class and anything negative, choose the negative one and lower confidence.",
        "mentionsPrice and mentionsLegal must be true whenever those topics appear, whatever the class — they force human handling.",
        'JSON shape: {"category","confidence","reasons":[],"returnDate"?,"referralEmail"?,"mentionsPrice","mentionsLegal","suggestedReply"?}',
      ].join("\n"),
      input: { reply: text.slice(0, 8000), ...context },
    });
  },

  /** 4 steps at 0/3/7/14 days (PRD), one job per step, no repeated finding. */
  async sequence(input: { company: string; firstName?: string; country?: string | null; painPoints: string[]; facts?: Fact[]; offer: string; proof?: { id: string; text: string }[]; bookingUrl?: string }) {
    const out = await aiJson({
      task: "sequence", tier: "best", temperature: 0.6, schema: aiSequenceSchema,
      system: [
        "Write a 4-step cold sequence. Delays are fixed: step 1 day 0, step 2 day 3, step 3 day 7, step 4 day 14.",
        "Step 1: strongest observed finding, no link, yes/no question. Step 2: a different finding or what the fix involves.",
        "Step 3: proof ONLY if INPUT.proof is non-empty, otherwise how the owner works and measures. A booking link may appear here if given.",
        "Step 4: polite close, door left open, no guilt trip, no 'just bumping this'.",
        "Follow-up subjects reuse step 1's subject prefixed with 'Re: '. Every step carries the opt-out line.",
        "Each body under 130 words. Never repeat a finding as if it were new.",
        'JSON shape: {"steps":[{"step","delayDays","angle","subject","body","claims":[{"sentence","refs":[]}]}]}',
      ].join("\n"),
      input: { ...input, facts: input.facts ?? input.painPoints.map((text, i) => ({ id: `pp.observed_${i + 1}`, text })) },
    });
    // Code, not the model, owns the cadence.
    const delays = [0, 3, 7, 14];
    return { steps: out.steps.sort((a, b) => a.step - b.step).map((s, i) => ({ ...s, step: i + 1, delayDays: delays[i], claimTrace: [...new Set((s.claims ?? []).flatMap((c) => c.refs))] })) };
  },

  /** Phrasing for observations code already made. It may not add, upgrade or invent one. */
  async auditInterpret(input: { company: string; url: string; platform: string; observations: Fact[]; painPointIds: string[] }) {
    return aiJson({
      task: "audit_interpret", tier: "cheap", temperature: 0.3, schema: aiAuditInterpretationSchema,
      system: [
        "Interpret audit observations for a findings page. You are phrasing, not researching.",
        "Only use pain point ids in INPUT.painPointIds and observation ids in INPUT.observations.",
        "Low-confidence or negative observations become questionsToAsk, never assertions.",
        "whyItMatters explains the business cost in plain words, with no invented number.",
        'JSON shape: {"summary","painPoints":[{"id","phrasing","whyItMatters","refs":[]}],"questionsToAsk":[]}',
      ].join("\n"),
      input,
    });
  },

  /** Auditing is code (packages/core/src/audit.ts), never a model with no browser. */
  async auditStore(): Promise<never> {
    throw new Error("Real audits come from fetchAudit() in packages/core/src/audit.ts — a language model cannot see a store, so it is never asked to describe one. Use auditInterpret() to phrase real observations.");
  },
};

export function getRealAi() {
  if (!isAiConfigured()) throw new AiNotConfiguredError();
  return realAi;
}
