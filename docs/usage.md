# Usage

## The demo loop

1. Seed demo data (`npm run db:seed`) — all prospects are fictional `.test`
   brands and external sending is off.
2. Explore Today, Prospects, Drafts, Campaigns, Pipeline, Infrastructure,
   Offers, Agent, and Ops in the dashboard.
3. Import a CSV/XLSX list you own, map columns, and review invalid and
   suppressed rows before anything enrolls.
4. Run a store audit, review AI drafts, and approve or edit them yourself.
5. Send the demo campaign — every message lands in Mailpit, where you can
   inspect headers and content safely.
6. Test booking at `/book`, reply handling, suppression, and the kill switch.

## Going real (checklist)

- Use lists you have a lawful basis to contact; import suppressions first.
- Use separate outreach domains/mailboxes with SPF/DKIM/DMARC/MX green.
- Set a strong owner password and enable TOTP two-factor.
- Configure a public HTTPS unsubscribe URL and transactional mail for
  booking confirmations (separate from cold mailboxes).
- Start with one small, manually reviewed pilot; watch bounces, replies,
  and complaints; keep caps low.
- Know the email and privacy laws for your country and your recipients'.

## Offers and templates

The bundled offers, sequences, and copy are editable examples. Replace names,
prices, proof, and claims with your own verified information before any real
use — MailNex is designed to flag unconfirmed claims rather than invent proof.

## Search API

List endpoints filter server-side; no parameters returns the original
array, `?meta=1` returns `{rows,total,limit,offset,hasMore}`:

- `GET /api/leads?q&status&niche&country&platform&listTag&minScore&limit&offset`
- `GET /api/campaigns?q&status&limit&offset` (status: draft|active|paused|completed)
- `GET /api/drafts?q&status&kind&campaignId&leadId&limit&offset`
  (status: pending_approval|approved|rejected|sent; invalid status → 400)
