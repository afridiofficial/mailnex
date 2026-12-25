// Chat-completions client with function calling: DeepSeek first-class, any
// OpenAI-compatible endpoint through the same code.
//
//   DeepSeek   https://api.deepseek.com  POST /chat/completions
//              deepseek-chat (tools, JSON) · deepseek-reasoner (analysis;
//              historically NO function calling and temperature ignored —
//              handled here by never sending tools to it and falling back
//              to a strict-JSON tool protocol when a provider refuses tools)
//   Custom     any base URL that speaks /chat/completions
//
// Rules: the key travels in the Authorization header only and never appears
// in an error, a log or a return value. Budget is checked by the caller
// BEFORE this runs (packages/core/src/agent). Retries are bounded (429/5xx,
// twice, backoff) — a rate limit is a stop sign, not a challenge. No
// streaming this wave: request/response keeps tool rounds, approvals and
// usage accounting simple and testable; the UI shows a typing state.
// UNTESTED LIVE: no key exists in this environment, no signup, no spending.
// Everything here is fake-fetch unit tested.
export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  name?: string;
}
export interface ToolCall { id: string; type: "function"; function: { name: string; arguments: string } }
export interface ToolSpec { name: string; description: string; parameters: Record<string, unknown> }
export interface ChatResult {
  content: string; toolCalls: { id: string; name: string; args: Record<string, any> }[];
  usage: { tokensIn: number; tokensOut: number }; model: string; finishReason: string | null;
  toolProtocol: "native" | "json_fallback" | "none";
}
export class AiCallError extends Error {
  constructor(message: string, public status?: number, public code = "AI_ERROR") { super(message); this.name = "AiCallError"; }
}

export const isReasoner = (model: string) => /reasoner|reasoning|^o1|^o3/i.test(model);

/** USD estimate from the editable price table. Unknown model = null, never
 *  a made-up price; the caller records 0 and says the price is missing. */
export function estimateCostUsd(model: string, tokensIn: number, tokensOut: number,
  prices: Record<string, { inPerM: number; outPerM: number }>): number | null {
  const p = prices[model];
  if (!p) return null;
  return Math.round(((tokensIn / 1e6) * p.inPerM + (tokensOut / 1e6) * p.outPerM) * 1e6) / 1e6;
}
/** Hard monthly stop, checked before a call. Budget 0 = no paid calls. */
export function budgetDecision(input: { spentUsd: number; monthlyBudgetUsd: number }) {
  const { spentUsd, monthlyBudgetUsd } = input;
  if (monthlyBudgetUsd <= 0) return { ok: false, code: "AI_BUDGET_ZERO",
    message: "The monthly AI budget is $0, so no paid call was made. Raise it in Settings → AI if you want DeepSeek to run." };
  if (spentUsd >= monthlyBudgetUsd) return { ok: false, code: "AI_BUDGET_REACHED",
    message: `This month's AI estimate is $${spentUsd.toFixed(2)} of your $${monthlyBudgetUsd.toFixed(2)} budget, so no call was made. The mock operator still works; raise the budget in Settings → AI to continue with the real model.` };
  return { ok: true, code: "OK", message: `$${spentUsd.toFixed(2)} of $${monthlyBudgetUsd.toFixed(2)} estimated this month.` };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export function parseToolArgs(raw: string | undefined): Record<string, any> {
  try { const v = JSON.parse(raw || "{}"); return v && typeof v === "object" && !Array.isArray(v) ? v : {}; }
  catch { return {}; }
}
/** Strict-JSON fallback protocol: one object, either a tool call or a final
 *  answer. Anything else is treated as plain text, never guessed into a tool. */
export function parseJsonToolReply(content: string):
  { toolCalls: ChatResult["toolCalls"]; content: string } {
  const cleaned = String(content ?? "").trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  try {
    const v = JSON.parse(cleaned);
    const calls = Array.isArray(v?.tool_calls) ? v.tool_calls : v?.tool ? [v] : [];
    const toolCalls = calls.filter((c: any) => typeof (c.tool ?? c.name) === "string")
      .map((c: any, i: number) => ({ id: `json-${i}`, name: c.tool ?? c.name,
        args: c.args && typeof c.args === "object" ? c.args : c.arguments && typeof c.arguments === "object" ? c.arguments : {} }));
    if (toolCalls.length) return { toolCalls, content: typeof v.content === "string" ? v.content : "" };
    if (typeof v?.answer === "string") return { toolCalls: [], content: v.answer };
    if (typeof v?.content === "string") return { toolCalls: [], content: v.content };
  } catch { /* plain text */ }
  return { toolCalls: [], content: String(content ?? "") };
}
export const jsonToolInstructions = (tools: ToolSpec[]) => [
  "You can call tools. Reply with ONE JSON object and nothing else:",
  '  to call tools:  {"tool_calls":[{"tool":"<name>","args":{...}}]}',
  '  to finish:      {"answer":"<your reply in markdown>"}',
  "Never invent a tool or an argument. Tools:",
  ...tools.map((t) => `- ${t.name}: ${t.description} args JSON schema: ${JSON.stringify(t.parameters)}`),
].join("\n");

export interface ChatOptions {
  provider: string; baseUrl: string; apiKey: string; model: string;
  messages: ChatMessage[]; tools?: ToolSpec[]; temperature?: number; maxTokens?: number;
  timeoutMs?: number; fetchFn?: typeof fetch; retries?: number;
}

export async function chatCompletions(opts: ChatOptions): Promise<ChatResult> {
  const fetchFn = opts.fetchFn ?? fetch;
  const base = opts.baseUrl.replace(/\/+$/, "");
  const wantsTools = !!opts.tools?.length;
  // Reasoner models: no tools, no temperature (the provider ignores or
  // rejects them). Analysis only — the agent loop uses the chat model.
  const reasoner = isReasoner(opts.model);

  const call = async (messages: ChatMessage[], nativeTools: boolean): Promise<any> => {
    const body: Record<string, unknown> = { model: opts.model, messages, stream: false };
    if (!reasoner && opts.temperature != null) body.temperature = opts.temperature;
    if (opts.maxTokens) body.max_tokens = opts.maxTokens;
    if (nativeTools && wantsTools) {
      body.tools = opts.tools!.map((t) => ({ type: "function",
        function: { name: t.name, description: t.description, parameters: t.parameters } }));
      body.tool_choice = "auto";
    }
    let last: Error | undefined;
    for (let attempt = 0; attempt <= (opts.retries ?? 2); attempt++) {
      if (attempt) await sleep(Math.min(8000, 600 * 2 ** attempt));
      let res: Response;
      try {
        res = await fetchFn(`${base}/chat/completions`, { method: "POST",
          signal: AbortSignal.timeout(opts.timeoutMs ?? 90_000),
          headers: { "content-type": "application/json", authorization: `Bearer ${opts.apiKey}` },
          body: JSON.stringify(body) });
      } catch (e: any) {
        last = new AiCallError(`Could not reach ${opts.provider} (${base}): ${String(e?.message ?? e).slice(0, 200)}. Nothing was charged by us and no tool ran.`, undefined, "AI_UNREACHABLE");
        continue;
      }
      if (res.ok) return res.json();
      const detail = (await res.text().catch(() => "")).slice(0, 400)
        .replaceAll(opts.apiKey, "[redacted]");   // belt and braces
      const message = res.status === 401 || res.status === 403
        ? `${opts.provider} rejected the key (${res.status}). Save a fresh key in Settings → AI — the old one was not shown anywhere.`
        : res.status === 402 ? `${opts.provider} says the account has no balance (402). Top it up there, or keep using the mock operator.`
        : res.status === 429 ? `${opts.provider} rate-limited the request (429). MailNex backed off and stopped rather than hammering it — try again in a minute.`
        : res.status === 400 ? `${opts.provider} refused the request (400): ${detail}`
        : `${opts.provider} returned ${res.status}. ${detail}`;
      const err = new AiCallError(message, res.status,
        res.status === 429 ? "AI_RATE_LIMITED" : res.status === 400 ? "AI_BAD_REQUEST" : "AI_ERROR");
      (err as any).detail = detail;
      if (res.status === 429 || res.status >= 500) { last = err; continue; }
      throw err;
    }
    throw last ?? new AiCallError(`${opts.provider} did not answer.`);
  };

  const shape = (data: any, protocol: ChatResult["toolProtocol"]): ChatResult => {
    const choice = data?.choices?.[0] ?? {};
    const msg = choice.message ?? {};
    const native = (msg.tool_calls ?? []).filter((c: any) => c?.function?.name)
      .map((c: any, i: number) => ({ id: c.id ?? `call-${i}`, name: c.function.name, args: parseToolArgs(c.function.arguments) }));
    const parsed = protocol === "json_fallback" && !native.length
      ? parseJsonToolReply(msg.content ?? "") : { toolCalls: native, content: msg.content ?? "" };
    return { content: parsed.content ?? "", toolCalls: parsed.toolCalls,
      usage: { tokensIn: Number(data?.usage?.prompt_tokens ?? 0), tokensOut: Number(data?.usage?.completion_tokens ?? 0) },
      model: data?.model ?? opts.model, finishReason: choice.finish_reason ?? null, toolProtocol: protocol };
  };

  if (!wantsTools || reasoner) {
    // A reasoner asked to use tools gets the JSON protocol instead of a 400.
    if (wantsTools && reasoner) {
      const messages = [...opts.messages, { role: "system" as const, content: jsonToolInstructions(opts.tools!) }];
      return shape(await call(messages, false), "json_fallback");
    }
    return shape(await call(opts.messages, false), "none");
  }
  try {
    return shape(await call(opts.messages, true), "native");
  } catch (e: any) {
    // One bounded fallback, only when the provider plainly refused tools.
    if (e?.status === 400 && /tool|function/i.test(`${e.message} ${e.detail ?? ""}`)) {
      const messages = [...opts.messages, { role: "system" as const, content: jsonToolInstructions(opts.tools!) }];
      return shape(await call(messages, false), "json_fallback");
    }
    throw e;
  }
}

/** Wave 6 provider streaming (SSE from DeepSeek/OpenAI-compatible).
 *  UNTESTED LIVE — no key exists here; fake-fetch tests cover delta,
 *  tool-call fragments, usage and [DONE]. The chat route deliberately runs
 *  a full gated turn first (tools, approvals, budget accounting), then
 *  streams that turn to the browser: token-streaming a tool loop before
 *  approvals exist would show the owner words the gates had not finished with.
 *  This client is the tested door for plain analysis streaming later. */
export interface StreamChunk { delta: string; toolCallFragments: any[]; finishReason: string | null;
  usage?: { tokensIn: number; tokensOut: number } }
export function parseProviderSseLine(line: string): StreamChunk | "done" | null {
  const s = String(line ?? "").trim();
  if (!s.startsWith("data:")) return null;
  const data = s.slice(5).trim();
  if (data === "[DONE]") return "done";
  try {
    const v = JSON.parse(data); const choice = v.choices?.[0] ?? {};
    return { delta: choice.delta?.content ?? "", toolCallFragments: choice.delta?.tool_calls ?? [],
      finishReason: choice.finish_reason ?? null,
      ...(v.usage ? { usage: { tokensIn: Number(v.usage.prompt_tokens ?? 0), tokensOut: Number(v.usage.completion_tokens ?? 0) } } : {}) };
  } catch { return null; }
}
export async function* chatCompletionsStream(opts: ChatOptions): AsyncGenerator<StreamChunk> {
  const fetchFn = opts.fetchFn ?? fetch;
  const base = opts.baseUrl.replace(/\/+$/, "");
  const res = await fetchFn(`${base}/chat/completions`, { method: "POST",
    signal: AbortSignal.timeout(opts.timeoutMs ?? 120_000),
    headers: { "content-type": "application/json", authorization: `Bearer ${opts.apiKey}` },
    body: JSON.stringify({ model: opts.model, messages: opts.messages, stream: true,
      stream_options: { include_usage: true },
      ...(!isReasoner(opts.model) && opts.temperature != null ? { temperature: opts.temperature } : {}),
      ...(opts.maxTokens ? { max_tokens: opts.maxTokens } : {}) }) });
  if (!res.ok || !res.body) {
    const detail = (await res.text().catch(() => "")).slice(0, 300).replaceAll(opts.apiKey, "[redacted]");
    throw new AiCallError(`${opts.provider} streaming returned ${res.status}. ${detail}`, res.status,
      res.status === 429 ? "AI_RATE_LIMITED" : "AI_ERROR");
  }
  const reader = (res.body as any).getReader(); const decoder = new TextDecoder(); let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split(/\r?\n/); buf = lines.pop() ?? "";
    for (const line of lines) { const c = parseProviderSseLine(line);
      if (c === "done") return; if (c) yield c; }
  }
}
