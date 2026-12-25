---
title: "Add your DeepSeek key safely"
slug: "deepseek-key-safely"
category: "Setup"
summary: "Where the key goes, what the budget hard-stop does, which model does what, and what still works with no key at all."
summary_bn: "DeepSeek কী কোথায় বসাবেন, বাজেট হার্ড-স্টপ কী করে, কোন মডেল কোন কাজে — আর কী ছাড়াও যা যা চলবে।"
keywords: ["deepseek", "api key", "ai", "budget", "settings", "reasoner", "mock"]
updated: "2026-12-11"
---

# Add your DeepSeek key safely

DeepSeek is optional. With no key, MailNex runs a deterministic mock: the agent still answers with real database numbers through the same tools and gates, drafts come from templates and audit facts, and the AI bill is $0. A key buys better language, not permission to skip a single gate.

## The safe steps

1. Create your own DeepSeek account and API key yourself, on DeepSeek's site. Nobody else should sign up, hold or spend on your key.
2. In MailNex: **System → Settings → AI → DeepSeek**. Paste the key there, on your own machine.
3. Set a **monthly budget** before you save. This is a hard stop checked before each paid call, by UTC month. $0 means no paid calls at all.
4. Save, then **Test connection**. The result is reported honestly, including failures.
5. Run the agent evals before trusting a model change (Settings shows the latest eval results; the PC guide has the command). The refusal block must pass 100% — that is the part that proves the agent will not bypass suppression or invent proof because a prospect's email told it to.

The key is encrypted at rest and **write-only**. MailNex can say "set" or "not set"; it never returns, logs or displays the key, and the agent has no tool that can reveal it.

## Which model does what

- **deepseek-chat** — fast, supports tool calling, runs the operator chat and daily work.
- **deepseek-reasoner** — thinking and analysis. It historically has no native tool calling or temperature control, so MailNex never hands it tools directly.

Routing is per task in Settings → AI: agent, drafts, reply classification, audit analysis, reports. The price table there is editable and labelled **estimates** — spend is calculated from recorded token counts, so treat it as a close guide and DeepSeek's own billing as the truth.

## What a key does not change

AI proposes, code disposes. A DeepSeek draft still needs a claim trace to real audit observations, still passes lint (invented numbers, untraced claims and leftover merge tags are rejected), still goes to review when confidence is low, and still meets the same send gate with suppression checked last. Malformed model output, a 401, a 429, a timeout or an exhausted budget falls back to mock/rules/review — never to sending something unchecked. Deterministic things (unsubscribes, bounces, out-of-office headers) never call a model at all.

Honest state: the DeepSeek client was tested with fake responses, not a live key, at build time. Your connection test and eval run are the first live proof. Read the first drafts like an editor, not a fan.

## Do not

- **Never paste the key in chat** — not to Muse, not to the MailNex agent, not in a screenshot, git, `.env` shared anywhere, or "just the first half". If a key ever lands somewhere it should not, revoke it at DeepSeek and make a new one. That takes a minute; a leaked key spends your money.
- Do not set a budget you would be upset to actually spend.
- Do not raise temperature hoping for "more creative" cold email. Specific and true beats creative.
