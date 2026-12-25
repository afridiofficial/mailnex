# AGENTS.md — Rules for AI coding agents on this repo

You are building a private, single-user cold email + booking system for MailNex Owner. Read `00-README.md`, then the doc for the module you are touching. These rules override your defaults.

## Hard rules (never break)

1. **Never send real email from code paths that are not gated.** All sends go through `packages/core/src/gates/canSend.ts`. Never call a mail provider directly from a route, script or test.
2. **Suppression is checked last**, immediately before the provider call, inside the same function. No override flag. No `force` parameter.
3. **External sending is off unless** `SENDING_MODE=pilot|live` AND the DB setting `external_sending_enabled = true` AND the mailbox passes DNS checks. Default env is `demo` → Mailpit only.
4. **AI never decides to send.** AI returns structured JSON; code applies gates.
5. **No invented facts in copy.** Every claim must trace to an observation ID or proof ID. If you write a template, it may only use merge fields listed in `06-AI.md`.
6. **Secrets** only from env or the encrypted `credentials` table. Never log them, never put them in JSONB, events, error messages or test snapshots.
7. **Times are UTC in the DB.** Convert at the edges with Luxon. Never use `new Date().getHours()` for business logic.
8. **Idempotency keys on every job and every outbound message.** A crash and restart must never double-send.
9. **No multi-tenant abstractions.** No `organization_id`, `workspace_id`, roles or permissions tables.
10. **No spintax, no warmup networks, no fake identities. Open/click tracking
    only as built on 2026-12-11, at the owner's explicit request** (he asked for
    email open stats that day; this rule previously banned pixels outright,
    and the change is recorded here rather than silently violated — see
    `docs/OPEN-TRACKING-ANALYSIS.md` and `docs/PRD-ADDENDUM.md`). The precise
    shape, which code must keep: tracking is **built in but OFF by default
    for cold email**; opens and clicks are separate **per-campaign opt-ins**;
    plain text always still goes, replies and booking mail are never tracked;
    tokens are HMAC-signed and opaque, click destinations are a server-side
    allowlist (never an open redirector), IPs are hashed not stored raw;
    events are machine-classified (Apple MPP, Gmail proxy, scanners, too-fast)
    and the headline is human-likely ÷ tracked sends, with "tracking off /
    not measured" in words instead of a fake 0%; **opens never decide a send**
    — no suppression, pausing, scaling, scoring or follow-up logic may read
    them, and no copy may ever say "I saw you opened my email". Live use wants
    a custom tracking subdomain the owner owns, never example.com. Anything
    wider than this paragraph needs the owner's word first.

## How to work

- Small PRs, one ticket from `14-BUILD-PLAN.md` at a time. Reference the ticket ID in the commit message.
- Write the test first for: gates, caps, scheduler, slot generation, timezone math, bounce parsing, reply classification mapping.
- Add a migration for every schema change (`pnpm db:generate`); never edit an applied migration.
- When a spec is ambiguous, choose the safer behaviour (less sending, more review) and leave a `// SPEC:` comment explaining the choice.
- Prefer boring libraries listed in `01-ARCHITECTURE.md`. Ask before adding a new dependency over 1 MB or with native bindings.

## Commands

```bash
pnpm i                 # install
pnpm dev               # web + api + worker + mailpit (demo mode)
pnpm db:generate       # drizzle migration from schema changes
pnpm db:migrate        # apply migrations
pnpm db:seed           # demo owner, offer, mailbox (mailpit), 50 .test leads
pnpm test              # unit + integration (needs postgres + redis)
pnpm test:race         # booking + scheduler race tests
pnpm lint && pnpm typecheck
```

## Definition of done for any ticket

- Typecheck, lint and tests pass.
- New automated behaviour writes to `automation_actions`.
- New user-facing error has a plain-language message (no stack traces in UI).
- Docs updated if behaviour differs from spec.
