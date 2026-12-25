// AI accounting + runtime resolution, shared by the operator agent and every
// copy pipeline (drafts/classification/audit/report). One budget, one key
// path, one ai_runs ledger. Keys never leave getAiKey except into the
// Authorization header of @ces/ai's client.
import { gte } from "drizzle-orm";
import { aiRuns, db } from "@ces/db";
import { budgetDecision, estimateCostUsd } from "@ces/ai";
import { getAiKey, getSettings, type AiSettings, type AiTask } from "./app-settings.ts";

// ---- AI accounting ----------------------------------------------------------
export async function monthSpendUsd(now = new Date()) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const rows = await db.select().from(aiRuns).where(gte(aiRuns.createdAt, start));
  return { spentUsd: Math.round(rows.reduce((s, r) => s + Number(r.costUsd ?? 0), 0) * 1e6) / 1e6,
    runs: rows.length, since: start.toISOString(),
    tokensIn: rows.reduce((s, r) => s + (r.tokensIn ?? 0), 0),
    tokensOut: rows.reduce((s, r) => s + (r.tokensOut ?? 0), 0) };
}
export async function recordAiRun(input: { task: string; provider: string; model: string;
  tokensIn: number; tokensOut: number; settings: AiSettings; output?: any; promptVersion?: string }) {
  const cost = estimateCostUsd(input.model, input.tokensIn, input.tokensOut, input.settings.prices);
  await db.insert(aiRuns).values({ task: input.task, provider: input.provider, model: input.model,
    promptVersion: (input as any).promptVersion ?? "v1", tokensIn: input.tokensIn, tokensOut: input.tokensOut,
    costUsd: String(cost ?? 0),
    output: { ...(input.output ?? {}), costEstimate: cost,
      ...(cost == null ? { priceMissing: `No price for ${input.model} in Settings → AI, so cost was recorded as $0 and the budget cannot see this call. Add the price.` } : {}) } });
  return cost;
}

/** Is a real model actually usable? Provider chosen AND a key present AND
 *  budget left. Anything else is the mock operator, said plainly. */
export async function aiRuntime(task: AiTask = "agent") {
  const settings = (await getSettings()).ai;
  const spend = await monthSpendUsd();
  if (settings.provider === "mock")
    return { live: false as const, settings, spend, provider: "mock", model: "mock-operator",
      reason: "AI provider is set to mock. The operator below runs real tools with real numbers, but understands commands, not free language." };
  const key = await getAiKey(settings.provider).catch((e: any) => { throw e; });
  if (!key)
    return { live: false as const, settings, spend, provider: settings.provider, model: settings.models[task],
      reason: `${settings.provider} is chosen but no key is saved yet, so no call was made. Save one in Settings → AI (encrypted, never shown again).` };
  const budget = budgetDecision({ spentUsd: spend.spentUsd, monthlyBudgetUsd: settings.monthlyBudgetUsd });
  if (!budget.ok)
    return { live: false as const, settings, spend, provider: settings.provider, model: settings.models[task], reason: budget.message };
  return { live: true as const, settings, spend, provider: settings.provider,
    model: settings.models[task], apiKey: key.key, keySource: key.source, reason: budget.message };
}

