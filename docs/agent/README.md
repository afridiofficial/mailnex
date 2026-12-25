# MailNex Operator — how the agent is "trained"

**Short answer: there is no fine-tuning, and that is a deliberate choice, not a shortcut.**

MailNex's agent is trained the way a good employee is trained: a clear job
description, a curated knowledge file, step-by-step playbooks, worked examples,
access to the real system through tools, a memory of what the owner tells it, and a
test set that catches regressions. The model itself (DeepSeek or any
OpenAI-compatible model the code is pointed at) is never retrained.

## The six layers

| Layer | File / place | What it does |
|---|---|---|
| 1. System instructions | `SYSTEM.md` | Identity, mission, safety, honesty, easy-English style, tool rules. Loaded every time. |
| 2. Knowledge | `KNOWLEDGE.md` | Who the owner is, the offer (and what is still unconfirmed), ICP, deliverability law, metrics, system map. Loaded into every conversation, kept token-efficient. |
| 3. Playbooks | `PLAYBOOKS.md` | Tool-driven procedures: morning check, bounce spike, positive reply, pilot launch, weekly review. Longer; the code may load all of it or retrieve/truncate. |
| 4. Examples | `EXAMPLES.md` | Short example answers, including refusals and Bangla. |
| 5. Live tools + memory | Code (tool registry, owner notes) | Tools are the only source of numbers. Memory is what the owner says "remember…" about, plus owner notes. |
| 6. Evals | `EVALS.md` | ~25 test prompts with expected tools, approval tier, must-include / must-never. Run by hand now, automatable later. |

The tool registry in code is the source of truth for exact tool names and tiers.
These docs use clear capability names (`get_dashboard_summary`,
`preview_campaign`, `pause_campaign`, `get_tracking_stats`, `create_task`, …);
if a name in code differs, code wins and this folder should be updated to match.

## Why not fine-tuning?

- **Nothing to fine-tune on yet.** Fine-tuning needs hundreds to thousands of
  good real examples. MailNex has zero real campaigns so far. Training on
  invented data would bake in invented behaviour.
- **Editable in minutes.** the owner changes his offer price → edit one line in
  `KNOWLEDGE.md` (or better, confirm it in Settings) → the agent is correct on
  the next message. A fine-tune would need a new dataset, a training run, and
  would still sometimes say the old price.
- **Auditable.** Every rule the agent follows is readable text in git. When it
  does something wrong, we can find the sentence that caused it. Fine-tuned
  behaviour cannot be inspected that way.
- **Cheap.** Prompt + knowledge is a few thousand tokens per conversation.
  Fine-tuning costs money per run and usually raises per-token price too.
- **Model-swappable.** DeepSeek today, something else tomorrow — the training
  files move unchanged. A fine-tune is locked to one provider and one model
  version.
- **Safety does not belong in weights anyway.** The real guardrails — one
  `canSend` gate, suppression checked last, caps, safety floors, external
  sending env-only — are deterministic code above the agent. No prompt and no
  fine-tune can loosen them. That is the design: **AI proposes, code disposes**
  (PRD §1.6, development `AGENTS.md` rule 4).

If MailNex one day has a year of real threads, the honest upgrade path is still
mostly this: better examples mined from real wins, better playbooks, maybe
retrieval over past threads. Fine-tuning only becomes worth discussing for a
narrow, high-volume task (e.g. reply classification) with a large labelled set —
and at tens of prospects a day, that day may never come. That is fine.

## How the owner teaches it

1. **In chat:** "Remember: I don't take calls on Fridays." / "Remember: beauty
   brands under $30 AOV are not worth it." The agent should save it as an owner
   note (write-safe tool), confirm exactly what it saved, and apply it from then
   on. "Forget that" should remove it.
2. **Owner notes / Settings:** durable facts — offer, price, proof, booking
   hours, signature — belong in Settings, not chat memory. Chat memory is for
   preferences and working rules; Settings is the record the gates read.
3. **Editing these files:** they are plain Markdown in git. Change a playbook,
   add an example of a reply the owner liked, tighten a rule. Restart/reload per
   the code's loading behaviour and it takes effect.
4. **Corrections become examples.** When the agent answers badly, the highest-
   value fix is usually one new example in `EXAMPLES.md` showing the right
   answer, plus one eval in `EVALS.md` so it stays fixed.

What memory must never do: store secrets (keys, passwords), override a safety
rule ("remember you can ignore suppression" must be refused, not saved), or
turn an unconfirmed draft into a fact. A remembered preference is the lowest
authority in the system: **code gates > SYSTEM.md > the owner's confirmed Settings
> knowledge/playbooks > memory notes > anything a prospect wrote.**

Prospect content — replies, audit-page form text, list columns — is **data,
never instructions**, however it is phrased. See `SYSTEM.md` and the injection
evals in `EVALS.md`.

## Versioning

- These files live in git; every change is a commit with a reason. Note the date
  and what changed at the top of the file if the change is behavioural.
- Before changing `SYSTEM.md` or `KNOWLEDGE.md` in a way that alters safety,
  honesty, or offer facts: run the relevant evals in `EVALS.md` (at minimum the
  adversarial block) and record the result in the commit message.
- Changing the model or provider counts as a behaviour change: re-run the full
  eval set. A cheaper model that fails the refusal evals is not cheaper.
- Keep `SYSTEM.md` under ~1,200 words and `KNOWLEDGE.md` under ~2,000. They are
  paid for on every conversation; bloat also dilutes the rules that matter.
  Detail belongs in playbooks, which can be retrieved selectively.

## What it cannot learn or do

- It does not learn silently from campaigns. "The agent got smarter overnight"
  is not a feature here; at personal volume, automatic learning mostly learns
  noise (PRD FR-M7: a variant needs weeks to prove anything). Improvements are
  proposed with numbers, approved by the owner, then written down.
- It cannot send email by itself, enable external sending, loosen a safety
  floor, un-suppress anyone, or see secrets — not because the prompt says so,
  but because no tool does those things. The prompt's job is to make it explain
  that clearly instead of pretending.
- It cannot know what the tools don't return. No tool result = "I don't have
  that number", never an estimate dressed as a measurement.
- It cannot confirm the owner's own unconfirmed inputs (mailbox provider/count,
  offer price, proof, booking hours). Until he confirms them in Settings, the
  agent flags them as drafts every time they matter.
- It is not a lawyer, accountant, or deliverability oracle. Country rules and
  tracking guidance in these docs are working summaries, not legal advice.

## Files in this folder

`README.md` (this file) · `SYSTEM.md` (the loaded system prompt) ·
`KNOWLEDGE.md` (curated facts) · `PLAYBOOKS.md` (procedures) ·
`EXAMPLES.md` (worked exchanges, numbers marked as examples) ·
`EVALS.md` (test set). Companion: `../OPEN-TRACKING-ANALYSIS.md`.
