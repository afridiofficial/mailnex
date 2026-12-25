# Architecture

MailNex is an npm-workspaces TypeScript monorepo.

| Part | Role |
|---|---|
| `apps/web` | Next.js dashboard and public booking/proposal/unsubscribe pages |
| `apps/api` | Fastify API; auth, domain endpoints, tracking, ops |
| `apps/worker` | BullMQ background jobs on Redis |
| `packages/core` | Campaign engine, gates, suppression, agent tools, ops logic |
| `packages/db` | Drizzle schema, migrations, seed, owner init |
| `packages/email` | Sender providers and IMAP model |
| `packages/ai` | Audit/personalization/classification schemas + providers |
| `packages/shared` | Config, queue names, validation schemas |

Key design choices:

- **Single owner by design.** One `owner_profile`, no tenants or roles.
- **Fail-closed gates.** Demo mode, suppression last-gate, sending caps,
  quality review queue, kill switch, public-unsubscribe requirement.
- **Append-only events.** Campaign, tracking, booking, and automation history
  is an audit trail, not mutable counters.
- **Honest metrics.** Tracking is opt-in per campaign; unmeasured stays null.
- **Local-first.** Loopback ports by default; public exposure is an explicit
  deployment decision behind HTTPS and auth.

Deeper notes live in `docs/development/` and `docs/help/`.
