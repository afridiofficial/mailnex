// Chat with the MailNex operator + AI settings (DeepSeek first-class).
//
// Auth: the phase.ts hook covers every route here (401 unauthenticated,
// smoke-asserted). Keys are write-only: saved encrypted, status is
// set/not_set, not one character is ever returned, logged or audited.
// Chat text is secret-redacted BEFORE it is stored or sent to a model.
// No streaming this wave — request/response keeps tool rounds, approval
// cards and usage accounting simple; the UI shows a typing state.
import { z } from "zod";
import { and, asc, desc, eq } from "drizzle-orm";
import { agentApprovals, agentConversations, agentMemory, agentMessages, db } from "@ces/db";
import { config } from "@ces/shared";
import { chatCompletions, isReasoner } from "@ces/ai";
import { AI_TASKS, DEEPSEEK_BASE_URL, MOCK_INTENTS, NEVER, TOOLS, aiKeyStatus, aiRuntime,
  decideApproval, deleteAiKey, expireApprovals, getAiKey, getSettings, hasAppSecret,
  knowledgeStatus, logAction, monthSpendUsd, recordAiRun, redactSecrets, runMockTurn,
  runModelTurn, saveAiKey, saveSettings } from "@ces/core";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const chatHits: number[] = [];
function chatRateOk(limit = 30) {   // single owner: a loop guard, not a paywall
  const now = Date.now();
  while (chatHits.length && chatHits[0] < now - 60_000) chatHits.shift();
  if (chatHits.length >= limit) return false;
  chatHits.push(now); return true;
}
const PROVIDERS = [
  { id: "mock", name: "Mock", needsKey: false,
    note: "Real tools and numbers. No key, no cost. Understands set commands only." },
  { id: "deepseek", name: "DeepSeek", needsKey: true, baseUrl: DEEPSEEK_BASE_URL,
    models: ["deepseek-chat", "deepseek-reasoner"],
    note: "deepseek-chat: chat and tools. deepseek-reasoner: analysis, no tools. Not tested live here." },
  { id: "openai-compatible", name: "Custom (OpenAI-compatible)", needsKey: true,
    note: "Set the base URL and model names." },
];

export async function registerAgent(app: any) {
  // ---- AI settings ----------------------------------------------------------
  app.get("/api/settings/ai", async () => {
    const s = await getSettings(); const spend = await monthSpendUsd();
    const runtime = await aiRuntime("agent").catch((e: any) => ({ live: false, reason: e.message }));
    return { ai: s.ai, keys: await aiKeyStatus(), providers: PROVIDERS, tasks: AI_TASKS,
      spend: { ...spend, monthlyBudgetUsd: s.ai.monthlyBudgetUsd,
        remainingUsd: Math.max(0, Math.round((s.ai.monthlyBudgetUsd - spend.spentUsd) * 1e6) / 1e6),
        note: "Estimate only. Check prices in your DeepSeek console." },
      live: (runtime as any).live, liveReason: (runtime as any).reason,
      appSecretSet: hasAppSecret(), agentNotes: s.agentNotes, demo: config.sendingMode === "demo",
      notes: [
        "Keys are encrypted and never shown or logged.",
        "A key saved here is used before the private .env key.",
        "Budget is a hard stop. $0 means no paid calls.",
        "Prices are estimates. Edit them here.",
        "Live AI is not tested yet.",
      ] };
  });

  app.put("/api/settings/ai", async (req: any, reply: any) => {
    const b = z.object({
      provider: z.enum(["mock", "deepseek", "openai-compatible"]).optional(),
      baseUrl: z.string().max(500).refine((v) => {
        try { const u = new URL(v);
          return !u.username && !u.password && (u.protocol === "https:"
            || (u.protocol === "http:" && ["127.0.0.1", "localhost", "::1"].includes(u.hostname)));
        } catch { return false; } }, "Use an https URL. Http is allowed only on this machine.").optional(),
      models: z.object(Object.fromEntries(AI_TASKS.map((t) => [t, z.string().min(1).max(120).optional()])) as any).optional(),
      temperature: z.number().min(0).max(1.5).optional(),
      maxTokens: z.number().int().min(100).max(32000).optional(),
      monthlyBudgetUsd: z.number().min(0).max(10000).optional(),
      prices: z.record(z.object({ inPerM: z.number().min(0).max(1000), outPerM: z.number().min(0).max(1000) })).optional(),
      agentNotes: z.string().max(4000).optional(),
    }).strict().safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "AI settings are not valid. Check the values and try again. Save keys with the key form, not here." });
    const { agentNotes, ...ai } = b.data as any;
    if (ai.provider === "deepseek" && !ai.baseUrl) ai.baseUrl = DEEPSEEK_BASE_URL;
    const next = await saveSettings({ ai, ...(agentNotes !== undefined ? { agentNotes } : {}) });
    await logAction("settings.ai_updated", { fields: Object.keys(b.data), provider: next.ai.provider }, "owner");
    return { ai: next.ai, agentNotes: next.agentNotes, keys: await aiKeyStatus() };
  });

  app.post("/api/settings/ai/key", async (req: any, reply: any) => {
    const b = z.object({ provider: z.enum(["deepseek", "openai-compatible"]),
      key: z.string().min(8).max(500) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Choose a provider and paste the key. It will be encrypted and never shown again." });
    try { await saveAiKey(b.data.provider, b.data.key); }
    catch (e: any) { return reply.code(400).send({ error: e.message }); }
    await logAction("settings.ai_key_saved", { provider: b.data.provider }, "owner"); // no value, ever
    return { provider: b.data.provider, keys: await aiKeyStatus(),
      note: "Saved encrypted. It will not be shown again. If you lose it, make a new key at the provider." };
  });
  app.delete("/api/settings/ai/key/:provider", async (req: any, reply: any) => {
    const provider = String(req.params.provider);
    if (!["deepseek", "openai-compatible"].includes(provider)) return reply.code(400).send({ error: "Unknown provider. Choose DeepSeek or Custom." });
    const removed = await deleteAiKey(provider);
    await logAction("settings.ai_key_deleted", { provider, removed }, "owner");
    return { provider, removed, keys: await aiKeyStatus(),
      note: removed ? "Key deleted. If it may have leaked, revoke it at the provider too." : "No saved key found. Any .env key is unchanged." };
  });

  /** Tiny live call — only ever with the owner's own saved key, on his click. */
  app.post("/api/settings/ai/test", async (req: any, reply: any) => {
    const s = (await getSettings()).ai;
    const provider = String(req.body?.provider ?? s.provider);
    if (provider === "mock") return { ok: true, provider, model: "mock-operator",
      note: "Mock needs no key and makes no network call." };
    let key: any = null;
    try { key = await getAiKey(provider); } catch (e: any) { return reply.code(400).send({ ok: false, error: e.message }); }
    if (!key) return reply.code(400).send({ ok: false, provider,
      error: `No ${provider} key is saved. Nothing was called or spent. Save a key above, then test again.` });
    const spend = await monthSpendUsd();
    if (spend.spentUsd >= s.monthlyBudgetUsd)
      return reply.code(400).send({ ok: false, error: `Budget reached: $${spend.spentUsd.toFixed(2)} of $${s.monthlyBudgetUsd}. Raise the budget or wait until next month.` });
    const model = String(req.body?.model ?? s.models.agent).slice(0, 120);
    if (req.body?.baseUrl) { let okUrl = false;
      try { const u = new URL(String(req.body.baseUrl));
        okUrl = !u.username && !u.password && (u.protocol === "https:"
          || (u.protocol === "http:" && ["127.0.0.1", "localhost", "::1"].includes(u.hostname))); } catch {}
      if (!okUrl) return reply.code(400).send({ ok: false, error: "Base URL must use https. Http is allowed only on this machine. Your key was not sent." }); }
    try {
      const started = Date.now();
      const r = await chatCompletions({ provider, baseUrl: provider === "deepseek" && !req.body?.baseUrl ? s.baseUrl : String(req.body?.baseUrl ?? s.baseUrl),
        apiKey: key.key, model, maxTokens: 16, temperature: 0, retries: 0, timeoutMs: 30_000,
        messages: [{ role: "user", content: "Reply with the single word: ready" }] });
      const cost = await recordAiRun({ task: "connection_test", provider, model: r.model,
        tokensIn: r.usage.tokensIn, tokensOut: r.usage.tokensOut, settings: s, output: { test: true } });
      return { ok: true, provider, model: r.model, reply: r.content.slice(0, 80),
        latencyMs: Date.now() - started, usage: r.usage, costUsdEstimate: cost,
        reasoner: isReasoner(model),
        note: "Test call done and recorded." };
    } catch (e: any) { return reply.code(400).send({ ok: false, provider, model, error: e.message, code: e.code }); }
  });

  // ---- capabilities / memory / approvals ------------------------------------
  app.get("/api/agent/capabilities", async () => {
    const runtime: any = await aiRuntime("agent").catch((e: any) => ({ live: false, provider: "mock", model: "mock-operator", reason: e.message }));
    const s = await getSettings();
    return {
      provider: { configured: s.ai.provider, live: !!runtime.live, model: runtime.model ?? s.ai.models.agent,
        reason: runtime.reason, keys: await aiKeyStatus(), monthlyBudgetUsd: s.ai.monthlyBudgetUsd,
        spend: await monthSpendUsd() },
      tools: TOOLS.map((t) => ({ name: t.name, tier: t.tier, description: t.description, parameters: t.parameters })),
      byTier: Object.fromEntries(["read", "write_safe", "confirm"].map((tier) =>
        [tier, TOOLS.filter((t) => t.tier === tier).map((t) => t.name)])),
      never: NEVER, mockIntents: MOCK_INTENTS, knowledge: knowledgeStatus(),
      demo: config.sendingMode === "demo", sendingMode: config.sendingMode,
      principle: "Safety rules are above the agent. Risky actions need your approval. Unsafe actions have no tools.",
      suggestions: ["How are we doing today?", "What needs me?", "Open rate?",
        "Why is nothing sending?", "Preview the next sends", "Which mailboxes are unhealthy?",
        "Create a task to review the pilot list", "What can you never do?"],
    };
  });

  app.get("/api/agent/memory", async () => ({ memory: await db.select().from(agentMemory)
    .orderBy(desc(agentMemory.updatedAt)).limit(200),
    note: "Saved memories. Secrets are removed before saving. Delete anything wrong." }));
  app.post("/api/agent/memory", async (req: any, reply: any) => {
    const b = z.object({ content: z.string().min(2).max(2000),
      kind: z.enum(["fact", "preference", "decision"]).default("fact") }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Write the memory and choose a type, then save again." });
    const cleaned = redactSecrets(b.data.content);
    const [m] = await db.insert(agentMemory).values({ kind: b.data.kind, content: cleaned.text, source: "owner" }).returning();
    return { memory: m, ...(cleaned.redacted.length ? { warning: "Key-like text was removed before saving. Do not save keys in memory." } : {}) };
  });
  app.delete("/api/agent/memory/:id", async (req: any, reply: any) => {
    if (!UUID.test(String(req.params.id))) return reply.code(400).send({ error: "Bad memory ID. Refresh and try again." });
    const rows = await db.delete(agentMemory).where(eq(agentMemory.id, req.params.id)).returning();
    return rows.length ? { forgotten: rows[0].content } : reply.code(404).send({ error: "Memory not found. It may already be deleted." });
  });

  app.get("/api/agent/approvals", async (req: any) => {
    await expireApprovals();
    const status = String(req.query?.status ?? "pending");
    const rows = await db.select().from(agentApprovals)
      .where(status === "all" ? undefined as any : eq(agentApprovals.status, status))
      .orderBy(desc(agentApprovals.createdAt)).limit(60);
    return { approvals: rows, note: "Cards expire after 24 hours. Approving twice does nothing twice." };
  });
  for (const decision of ["approve", "reject"] as const)
    app.post(`/api/agent/approvals/:id/${decision}`, async (req: any, reply: any) => {
      if (!UUID.test(String(req.params.id))) return reply.code(400).send({ error: "Bad approval ID. Refresh and try again." });
      try { return await decideApproval(req.params.id, decision); }
      catch (e: any) { return reply.code(404).send({ error: e.message }); }
    });

  // ---- conversations ----------------------------------------------------------
  app.get("/api/agent/conversations", async () => {
    await expireApprovals();
    const [rows, pending] = await Promise.all([
      db.select().from(agentConversations).orderBy(desc(agentConversations.updatedAt)).limit(60),
      db.select().from(agentApprovals).where(eq(agentApprovals.status, "pending"))]);
    return { conversations: rows.map((c) => ({ ...c,
        pendingApprovals: pending.filter((a) => a.conversationId === c.id).length })),
      pendingApprovals: pending.length };
  });
  app.post("/api/agent/conversations", async (req: any) => {
    const s = await getSettings();
    const [c] = await db.insert(agentConversations).values({
      title: String(req.body?.title ?? "New chat").slice(0, 160),
      provider: s.ai.provider, model: s.ai.provider === "mock" ? "mock-operator" : s.ai.models.agent }).returning();
    return { conversation: c };
  });
  app.get("/api/agent/conversations/:id", async (req: any, reply: any) => {
    if (!UUID.test(String(req.params.id))) return reply.code(400).send({ error: "Bad chat ID. Refresh and try again." });
    await expireApprovals();
    const [c] = await db.select().from(agentConversations).where(eq(agentConversations.id, req.params.id));
    if (!c) return reply.code(404).send({ error: "Chat not found. Start a new chat." });
    const [msgs, approvals] = await Promise.all([
      db.select().from(agentMessages).where(eq(agentMessages.conversationId, c.id)).orderBy(asc(agentMessages.createdAt)).limit(400),
      db.select().from(agentApprovals).where(eq(agentApprovals.conversationId, c.id)).orderBy(desc(agentApprovals.createdAt))]);
    return { conversation: c, messages: msgs, approvals, demo: config.sendingMode === "demo" };
  });
  app.delete("/api/agent/conversations/:id", async (req: any, reply: any) => {
    if (!UUID.test(String(req.params.id))) return reply.code(400).send({ error: "Bad chat ID. Refresh and try again." });
    const rows = await db.delete(agentConversations).where(eq(agentConversations.id, req.params.id)).returning();
    return { deleted: rows.length > 0, note: "Chat deleted. Past actions stay in the audit log." };
  });

  app.post("/api/agent/conversations/:id/messages", async (req: any, reply: any) => {
    if (!UUID.test(String(req.params.id))) return reply.code(400).send({ error: "Bad chat ID. Refresh and try again." });
    const b = z.object({ content: z.string().min(1).max(8000) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "Message is empty or too long. Shorten it and try again." });
    if (!chatRateOk()) return reply.code(429).send({ error: "Too many messages. Wait a few seconds, then try again." });
    const [c] = await db.select().from(agentConversations).where(eq(agentConversations.id, req.params.id));
    if (!c) return reply.code(404).send({ error: "Chat not found. Start a new chat." });
    await expireApprovals();
    const cleaned = redactSecrets(b.data.content.trim());
    const [userMessage] = await db.insert(agentMessages).values({ conversationId: c.id, role: "user",
      content: cleaned.text }).returning();
    const history = await db.select().from(agentMessages)
      .where(and(eq(agentMessages.conversationId, c.id))).orderBy(asc(agentMessages.createdAt)).limit(200);
    const runtime: any = await aiRuntime("agent").catch((e: any) => ({ live: false, reason: e.message }));
    let turn: any; let modelError: string | null = null;
    if (runtime.live) {
      try {
        turn = await runModelTurn({ conversationId: c.id,
          history: history.filter((m) => m.role !== "tool")
            .map((m) => ({ role: m.role as any, content: m.content })) });
      } catch (e: any) {
        // A provider failure must not leave the owner with a spinner: answer
        // with the mock operator and say exactly what failed.
        modelError = e.message;
        turn = await runMockTurn({ conversationId: c.id, text: cleaned.text, demoMode: config.sendingMode === "demo" });
        turn.content = `**Live AI failed:** ${modelError}\n\nMock ran the same tools instead. Check Settings → AI if this repeats.\n\n${turn.content}`;
      }
    } else {
      turn = await runMockTurn({ conversationId: c.id, text: cleaned.text,
        demoMode: config.sendingMode === "demo", reason: runtime.reason });
    }
    if (cleaned.redacted.length)
      turn.content += "\n\n⚠️ I removed key-like text before saving. Put keys in Settings → AI, never in chat. If it was a real key, make a new one.";
    const [assistant] = await db.insert(agentMessages).values({ conversationId: c.id, role: "assistant",
      content: turn.content, toolCalls: turn.cards }).returning();
    const title = c.title === "New chat" ? cleaned.text.slice(0, 70) : c.title;
    const [updated] = await db.update(agentConversations).set({ title, updatedAt: new Date(),
      provider: turn.provider, model: turn.model,
      tokensIn: (c.tokensIn ?? 0) + (turn.usage?.tokensIn ?? 0),
      tokensOut: (c.tokensOut ?? 0) + (turn.usage?.tokensOut ?? 0),
      costUsd: String(Number(c.costUsd ?? 0) + Number(turn.usage?.costUsd ?? 0)) })
      .where(eq(agentConversations.id, c.id)).returning();
    const approvals = await db.select().from(agentApprovals)
      .where(and(eq(agentApprovals.conversationId, c.id), eq(agentApprovals.status, "pending")))
      .orderBy(desc(agentApprovals.createdAt));
    return { conversation: updated, userMessage, message: assistant,
      toolCards: turn.cards, approvals, provider: turn.provider, model: turn.model,
      live: turn.provider !== "mock", usage: turn.usage, intent: turn.intent ?? null,
      redacted: cleaned.redacted, modelError,
      ...(runtime.live ? {} : { mockReason: runtime.reason }),
      demo: config.sendingMode === "demo" };
  });
}
