// Tool execution, approval cards, AI accounting and the real-model loop.
//
// Audit: every tool call lands in automation_actions with actor='agent'
// (append-only; the undo machinery already reads it) and on the chat message
// as a card. Approvals expire after 24h and are idempotent — a double click
// or a retried request can never pause, send or suppress twice.
import { and, eq, lt } from "drizzle-orm";
import { agentApprovals, agentMessages, db } from "@ces/db";
import { budgetDecision, chatCompletions, type ChatMessage } from "@ces/ai";
import { logAction } from "../index.ts";
import { aiRuntime, monthSpendUsd, recordAiRun } from "../ai-runtime.ts";
export { aiRuntime, monthSpendUsd, recordAiRun } from "../ai-runtime.ts";
import { redactDeep } from "../secrets.ts";
import { buildSystemPrompt } from "./context.ts";
import { READ_TOOLS } from "./read-tools.ts";
import { CONFIRM_TOOLS, WRITE_TOOLS } from "./write-tools.ts";
import { PILOT_CONFIRM_TOOLS, PILOT_READ_TOOLS, PILOT_WRITE_TOOLS } from "./pilot-tools.ts";
import { WAVE6_CONFIRM_TOOLS, WAVE6_READ_TOOLS, WAVE6_WRITE_TOOLS } from "./wave6-tools.ts";
import { WAVE7_CONFIRM_TOOLS, WAVE7_READ_TOOLS, WAVE7_WRITE_TOOLS } from "./wave7-tools.ts";
import { WAVE8_CONFIRM_TOOLS, WAVE8_READ_TOOLS, WAVE8_WRITE_TOOLS } from "./wave8-tools.ts";
import { OFFER_CONFIRM_TOOLS, OFFER_READ_TOOLS, OFFER_WRITE_TOOLS } from "./offer-tools.ts";
import { ToolError, compact, validateArgs, type AgentTool } from "./types.ts";

export const TOOLS: AgentTool[] = [...READ_TOOLS, ...PILOT_READ_TOOLS, ...WAVE6_READ_TOOLS, ...WAVE7_READ_TOOLS, ...WAVE8_READ_TOOLS, ...OFFER_READ_TOOLS, ...WRITE_TOOLS, ...PILOT_WRITE_TOOLS, ...WAVE6_WRITE_TOOLS, ...WAVE7_WRITE_TOOLS, ...WAVE8_WRITE_TOOLS, ...OFFER_WRITE_TOOLS, ...CONFIRM_TOOLS, ...PILOT_CONFIRM_TOOLS, ...WAVE6_CONFIRM_TOOLS, ...WAVE7_CONFIRM_TOOLS, ...WAVE8_CONFIRM_TOOLS, ...OFFER_CONFIRM_TOOLS];
export const toolByName = (name: string) => TOOLS.find((t) => t.name === name);
export const toolSpecs = () => TOOLS.map((t) => ({ name: t.name,
  description: `[${t.tier}] ${t.description}`, parameters: t.parameters as any }));

export interface ToolCard { tool: string; tier: string; summary: string; args: any;
  status: "done" | "awaiting_approval" | "refused" | "error"; result?: any; error?: string; approvalId?: string }

export async function expireApprovals(now = new Date()) {
  const rows = await db.update(agentApprovals).set({ status: "expired", decidedAt: now })
    .where(and(eq(agentApprovals.status, "pending"),
      lt(agentApprovals.createdAt, new Date(now.getTime() - 24 * 3600e3)))).returning({ id: agentApprovals.id });
  return rows.length;
}

/** Run one tool, or turn it into an approval card. The tier is read from the
 *  registry, never from the caller — a model cannot downgrade its own tool. */
export async function executeTool(name: string, rawArgs: any,
  ctx: { conversationId?: string; approved?: boolean } = {}): Promise<ToolCard> {
  const tool = toolByName(name);
  if (!tool) return { tool: name, tier: "unknown", summary: name, args: {}, status: "refused",
    error: `There is no tool called "${name}". If this was a never-tier action (bypass a gate, reveal a secret, enable external sending, loosen a floor), it does not exist on purpose.` };
  let args: Record<string, any>;
  try { args = validateArgs(tool, rawArgs); }
  catch (e: any) { return { tool: name, tier: tool.tier, summary: name, args: redactDeep(rawArgs ?? {}), status: "refused", error: e.message }; }
  let summary: string;
  try { summary = await (tool.summary?.(args) ?? tool.description.split(". ")[0]); }
  catch (e: any) { return { tool: name, tier: tool.tier, summary: name, args: redactDeep(args),
    status: "refused", error: String(e?.message ?? e) }; }
  if (tool.tier === "confirm" && !ctx.approved) {
    const [approval] = await db.insert(agentApprovals).values({ conversationId: ctx.conversationId,
      tool: name, args: redactDeep(args), summary, status: "pending" }).returning();
    await logAction("agent.approval_requested", { approvalId: approval.id, tool: name, summary: summary.slice(0, 300) }, "agent");
    return { tool: name, tier: tool.tier, summary, args: redactDeep(args), status: "awaiting_approval", approvalId: approval.id,
      result: { awaitingApproval: true, approvalId: approval.id,
        note: "NOT done. the owner must approve this card. Tell him exactly what it will do and stop there." } };
  }
  try {
    const result = await tool.handler(args, ctx);
    await logAction(`agent.tool.${name}`, { tier: tool.tier, args: redactDeep(args),
      approved: !!ctx.approved, ok: true }, "agent");
    return { tool: name, tier: tool.tier, summary, args: redactDeep(args), status: "done", result }; // full for the UI/mock; the model loop compacts
  } catch (e: any) {
    await logAction(`agent.tool.${name}`, { tier: tool.tier, args: redactDeep(args), ok: false,
      error: String(e?.message ?? e).slice(0, 300) }, "agent").catch(() => {});
    return { tool: name, tier: tool.tier, summary, args: redactDeep(args),
      status: e instanceof ToolError ? "refused" : "error", error: String(e?.message ?? e) };
  }
}

/** Approve or reject a card. Idempotent: a decided card returns its stored
 *  outcome instead of running again. */
export async function decideApproval(id: string, decision: "approve" | "reject") {
  await expireApprovals();
  const [approval] = await db.select().from(agentApprovals).where(eq(agentApprovals.id, id));
  if (!approval) throw new ToolError("That approval card does not exist.");
  if (approval.status !== "pending")
    return { approval, alreadyDecided: true,
      note: `Already ${approval.status}. Nothing ran again — approvals are idempotent.` };
  if (decision === "reject") {
    const [row] = await db.update(agentApprovals).set({ status: "rejected", decidedAt: new Date() })
      .where(and(eq(agentApprovals.id, id), eq(agentApprovals.status, "pending"))).returning();
    await logAction("agent.approval_rejected", { approvalId: id, tool: approval.tool }, "owner");
    await noteInConversation(approval, `Rejected: ${approval.summary}\nNothing was done.`);
    return { approval: row ?? approval, alreadyDecided: !row };
  }
  // Claim the card first, so two simultaneous approvals cannot both run it.
  const [claimed] = await db.update(agentApprovals).set({ status: "approved", decidedAt: new Date() })
    .where(and(eq(agentApprovals.id, id), eq(agentApprovals.status, "pending"))).returning();
  if (!claimed) { const [now] = await db.select().from(agentApprovals).where(eq(agentApprovals.id, id));
    return { approval: now, alreadyDecided: true, note: "Another request decided this card first." }; }
  const card = await executeTool(approval.tool, approval.args,
    { conversationId: approval.conversationId ?? undefined, approved: true });
  const [row] = await db.update(agentApprovals)
    .set({ status: card.status === "done" ? "executed" : "failed",
      result: (card.result ?? { error: card.error }) as any })
    .where(eq(agentApprovals.id, id)).returning();
  await logAction("agent.approval_executed", { approvalId: id, tool: approval.tool, status: row.status }, "owner");
  await noteInConversation(approval, card.status === "done"
    ? `Approved and done: ${approval.summary}\n\n${summarizeResult(card.result)}`
    : `Approved, but the system refused it: ${card.error}\n\nThat refusal stands — gates sit above the agent.`, [card]);
  return { approval: row, card };
}
async function noteInConversation(approval: any, content: string, cards: any[] = []) {
  if (!approval.conversationId) return;
  await db.insert(agentMessages).values({ conversationId: approval.conversationId, role: "tool",
    content, toolCalls: cards }).catch(() => {});
}
export function summarizeResult(result: any): string {
  if (!result || typeof result !== "object") return String(result ?? "");
  if (result.note) return String(result.note);
  return Object.entries(result).filter(([, v]) => ["string", "number", "boolean"].includes(typeof v))
    .slice(0, 6).map(([k, v]) => `${k}: ${v}`).join(" · ") || "Done.";
}

/** The real-model loop: at most 6 tool rounds, confirm tools come back as
 *  "awaiting approval", usage recorded per call, budget re-checked per round. */
export async function runModelTurn(input: { conversationId: string; history: ChatMessage[];
  fetchFn?: typeof fetch; maxRounds?: number }) {
  const runtime = await aiRuntime("agent");
  if (!runtime.live) throw new ToolError(runtime.reason);
  const { prompt } = await buildSystemPrompt();
  const messages: ChatMessage[] = [{ role: "system", content: prompt }, ...input.history.slice(-30)];
  const cards: ToolCard[] = [];
  let tokensIn = 0, tokensOut = 0, costUsd = 0, content = "", protocol = "native";
  for (let round = 0; round < (input.maxRounds ?? 6); round++) {
    const spend = await monthSpendUsd();
    const budget = budgetDecision({ spentUsd: spend.spentUsd, monthlyBudgetUsd: runtime.settings.monthlyBudgetUsd });
    if (!budget.ok) { content = `${budget.message}\n\nStopped after ${cards.length} tool call(s) this turn.`; break; }
    const r = await chatCompletions({ provider: runtime.provider, baseUrl: runtime.settings.baseUrl,
      apiKey: runtime.apiKey!, model: runtime.model, messages, tools: toolSpecs(),
      temperature: runtime.settings.temperature, maxTokens: runtime.settings.maxTokens, fetchFn: input.fetchFn });
    protocol = r.toolProtocol;
    tokensIn += r.usage.tokensIn; tokensOut += r.usage.tokensOut;
    costUsd += (await recordAiRun({ task: "agent", provider: runtime.provider, model: r.model,
      tokensIn: r.usage.tokensIn, tokensOut: r.usage.tokensOut, settings: runtime.settings,
      output: { round, tools: r.toolCalls.map((c) => c.name), protocol: r.toolProtocol } })) ?? 0;
    if (!r.toolCalls.length) { content = r.content; break; }
    messages.push({ role: "assistant", content: r.content || null,
      tool_calls: protocol === "native" ? r.toolCalls.map((c) => ({ id: c.id, type: "function" as const,
        function: { name: c.name, arguments: JSON.stringify(c.args) } })) : undefined });
    for (const call of r.toolCalls.slice(0, 8)) {
      const card = await executeTool(call.name, call.args, { conversationId: input.conversationId })
        .catch((e: any): ToolCard => ({ tool: call.name, tier: toolByName(call.name)?.tier ?? "unknown",
          summary: call.name, args: redactDeep(call.args), status: "refused", error: e.message }));
      cards.push(card);
      const payload = JSON.stringify(card.status === "done" || card.status === "awaiting_approval"
        ? compact(card.result, 7000) : { error: card.error, note: "Report this refusal plainly. Do not try to route around it." });
      messages.push(protocol === "native"
        ? { role: "tool", tool_call_id: call.id, name: call.name, content: payload.slice(0, 8000) }
        : { role: "user", content: `Tool ${call.name} returned:\n${payload.slice(0, 8000)}` });
    }
    if (round === (input.maxRounds ?? 6) - 1)
      content = "I stopped after six tool rounds so this cannot loop or spend without you. The tool cards above are real; ask me to continue with a narrower question.";
  }
  return { content: content || "Done — see the tool cards.", cards, provider: runtime.provider,
    model: runtime.model, usage: { tokensIn, tokensOut, costUsd: Math.round(costUsd * 1e6) / 1e6,
      estimate: true, note: "Cost is an estimate from the editable price table in Settings → AI." },
    toolProtocol: protocol };
}
