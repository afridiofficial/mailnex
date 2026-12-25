# Design — MailNex (the owner's client-acquisition system)

> **11 Dec 2026, later: MailNex light theme supersedes the dark night-shift
> theme and the old name below.** the owner: "use this branding, and name, and
> keep building, and i want light themed design, and dashboard has all stats
> and infos." The structure, honesty rules and the gate line from the first
> pass are KEPT; colour, name and density changed. Full section at the end:
> "MailNex rebrand + all-stats dashboard". Read the dark-theme passages below
> as history and reasoning, not current tokens.

Design pass, 11 Dec 2026. Method: **unslop** by Damir Sokolovsky
([@heydamir](https://x.com/heydamir)), https://github.com/heydamir/unslop,
commit `896748a3220f50b16070b065941d9abba9e9b4f3`, **CC BY 4.0** — a credited
text copy lives in `docs/development/unslop/` (see its `SOURCE.md`). Layout
patterns were also studied from https://efferd.com/blocks/dashboard (see
"Efferd" below; original code only, no Pro code, assets or branding).

## Direction (five lines)

- **Product.** A private, single-operator Autopilot that turns the owner's
  uploaded lists of Shopify fashion and beauty brands into audited,
  claim-traced cold email and booked calls — from Dhaka, into US and UK
  working hours, with him approving only what the gates hold back.
- **Character.** Exact, unhurried, a little nocturnal. An instrument you trust
  at 1 a.m., not a growth dashboard performing excitement.
- **World.** The night-shift control desk and the evidence ledger: a store
  audit open under a lamp, a send gate with a log book, Dhaka evening on one
  side of the clock and a brand's morning on the other.
- **Moments.** Two, and only two. (1) The dashboard's one main chart —
  recorded activity per Dhaka day, amber for what the machine did, teal for
  drafts it wrote. (2) The claim trace in Review and the findings on the
  private audit page: a real email, with the evidence threaded under every
  claim it makes. Colour and detail live there; the chrome stays grey.
- **Signature.** **The gate line** — a hairline thread with one amber node,
  appearing only where a claim meets its evidence or a send meets its gates:
  the Autopilot gate panel (amber node = the send gate), the vertical
  evidence thread in Review, the sidebar foot ("Suppression checked last,
  before every send"), upload's "what happens next", and quietly on the
  booking confirmation. It is the logo mark too. Only this product would
  have it, because only this product's promise is *nothing sends untraced*.

Template check: swap the name for a generic CRM and the gate line, the claim
trace, the Dhaka clock, "sent to Mailpit, not to a human" and the refusal to
draw unmeasured rates all stop making sense. Good.

## Audit of what was there (unslop signs, with locations)

From `docs/screenshots/` and the code, before this pass. Light-to-medium slop:
no gradients, glows, blobs or fake claims (the copy was already honest and
specific, and was kept), but the craft signs were everywhere.

| Sign | Where |
|---|---|
| Greeting headline "Good evening, the owner." (wrong for half the day, too) | `app/page.tsx` |
| Uppercase tracked labels | `.card span`, `th`, Review's "CLAIM TRACE", Controls' step strip (`globals.css`, `review/`, `Controls.tsx`) |
| Shouting badges: `DEMO MODE`, `External sending OFF`, `■ KILL SWITCH — pause all`, `▶ AUTOPILOT ON` | `ui.tsx` Shell, `page.tsx`, `Controls.tsx`, `settings/` |
| Emoji and glyphs as icons/status: ✅ ⬜ ⚠ ✓ ● ⏸ ▶ ■ | Today, Settings, Review, Inbox, Login, Unsubscribe, Controls |
| Weights 700–800 on buttons and figures | `.btn.primary/.good/.danger`, book/upload inline styles |
| Equal cards in a row, same content shape, no main chart at all | Dashboard KPI grid, Today, Analytics rates |
| Every count and status a coloured pill (blue, amber, green, red, orange) | `.pill` everywhere; raw DB enums shown as `in_sequence` |
| Off-grid spacing: 9/10/11/13/14/15/18/22px, one-off inline margins | all of `globals.css`, inline styles in book/upload/Controls |
| Blue-tinted near-black surfaces (`#0b0d10`, `#12151a`) with saturated amber `#f59e0b` on everything, including links, borders, bars and the active nav | `globals.css` |
| No icons at all; nav rows 220px sidebar, no counts, no toolbar, kill switch only on one page | `ui.tsx`, `page.tsx` (shell duplicated by hand there) |
| Content capped at 1180px and left-aligned in a wide viewport; dashboard a stack of tables | `globals.css`, `page.tsx` |
| Book and Upload outside the system: unstyled native inputs, inline styles, no shell, raw `JSON.stringify` as the import report, booking crash on API error | `book/`, `upload/` |
| Tables with no scroll container (overflow on mobile), no focus ring except inputs, no reduced-motion handling | `globals.css` |
| Numbers not tabular; `Inter` named but never loaded, so it silently fell back | `globals.css` |
| Public pages in the operator's dark theme, amber buttons, badge chrome | `book/`, `a/[token]/`, `u/[token]/` |

Not slop, and preserved: the honest copy (sample sizes, "not observed never
means missing", no open rate, no benchmarks), the keyboard review queue, the
unsubscribe button-instead-of-auto-act, demo labelling, and every endpoint.

## The nine passes, in unslop's order

1. **Spacing.** 4px grid throughout `globals.css`; nav rows 36px with 2px
   gaps and section labels 24 above / 8 below; cards 20px (24 public), page
   edges 32, lists 12 inside / 32 between sections. Inline one-offs removed
   where pages were touched.
2. **Color.** Graphite ramp for the operator (unslop tokens, essentially
   grey: `#0f0f10 / #141415 / #19191b / #232325`), three text roles, hairlines
   at 9% of text. One accent, lamplight amber `#e0a458` — the lamp in the
   world, and a calmer descendant of the amber already in the product. It
   marks the send gate, calls booked, the review count and today's column;
   primary buttons are off-white, not amber. Semantic green/red toned into
   the ramp and used only for meaning. Teal and slate exist **only** as chart
   series. No gradients, glows or coloured shadows; depth is surface steps.
3. **Icons.** One inline SVG set drawn for this product (`Chrome.tsx`), 16px,
   1.5 stroke, `currentColor`, muted, amber only on the active row. Emoji
   gone; checklists get a real tick mark (`Mark` in `ui.tsx`); status is a dot
   plus words.
4. **Copy.** Titles name context: the dashboard title is the Dhaka date
   ("Friday 11 December"), not a greeting. Sentence case, no exclamation
   marks, no trailing periods on labels, DB enums humanised (`In sequence`),
   every rate keeps its denominator, demo numbers stay labelled demo, and
   gaps are named rather than zero-filled.
5. **Type.** Weights 400/500/600 only, hierarchy by size and colour, 28px page
   titles at 500, 28px tabular figures, 12px mono meta, no negative tracking
   on small text, no italics. Font stack below.
6. **Layout.** Real app proportions: 256px sidebar, 56px sticky toolbar,
   fluid content capped at 1520px, pages as long as their content. Dashboard
   rhythm: KPI ledger → gate panel → 2:1 chart/needs-you → funnel/agenda →
   health/activity → prospects table → campaigns/offers. Mobile: sidebar
   becomes a header with a scrolling nav, columns stack in reading order,
   tables scroll inside their own container.
7. **Details.** Nested radii (16 panel / 12 card / 8 control / 6 tag / 5
   keycap), counts as quiet mono text, keycaps for `j k a r`, segmented inbox
   filter, active nav as a surface step with a hairline, visible focus rings,
   letter surface for the email being reviewed, evidence thread for claims.
   **Stat cards are numbers** — no sparklines, mini bars or icons in them,
   which is where unslop deliberately overrules the Efferd observability look.
8. **Visuals.** No generated images; a dashboard's moments come from the
   product. The chart and the claim trace are the visuals. (unslop
   `visuals.md`/`effects.md` read and set aside: no hero scene, glyph or
   duotone treatment belongs in a private operator tool. If example.com
   ever gets a landing page for this, that is where they apply.)
9. **Motion.** Nothing loops or pulses — the status dots are static because
   they are polled facts, not a heartbeat. One easing curve
   `cubic-bezier(.22,1,.36,1)`, 120–140ms colour/surface transitions, press
   scale .98, no `transition-all`, no animated layout, `prefers-reduced-motion`
   respected.

## Decisions

**Dark operator, light client.** One theme done excellently was the brief;
the honest answer is two ramps of one token system, because the audiences
differ. the owner works this screen for hours, much of it in the Dhaka evening
and night while the US and UK are awake — graphite dark, quiet, low glare. A
brand founder opening `/book`, a private audit page or an unsubscribe link
should meet a calm light page that reads like a well-set document, not
someone else's control room. `.public` re-points the same variables; no
component knows which theme it is in. A light operator theme is now a
variable block away if he wants one.

**Plain CSS, no Tailwind/shadcn/Radix/chart library.** The VM is RAM-tight,
the app is eleven pages, and the design is a token file plus about forty
classes. A utility framework would add a build step and a house style to
fight; a chart library would be larger than the chart. The main chart is
~60 lines of SVG with real axis labels and an `aria-label` carrying the
numbers. If charts multiply (see gaps), revisit — with the same tokens.

**Fonts.** No webfont download: a private local tool should not break or phone
home for type, and the VM has no font pipeline. The stack asks for Geist then
Inter if the machine has them, then the platform UI sans, with a mono stack
for figures, times and meta. Deliberate, not a fallback accident: tabular
numerals and the mono meta carry the character either way. Self-hosting Geist
+ Geist Mono (two woff2 files in `apps/web/public`) is the one upgrade worth
doing before this is ever shown to a client on a machine without them.

**Toolbar status is read, never assumed.** `Chrome.tsx` fetches
`/api/system` and `/api/stats`: demo/external-sending, mode or paused, the
review count in the nav, and the kill switch on every page (with a confirm
before pausing, quiet red outline rather than a garish block). If the API is
unreachable it says "API unreachable — status unknown" instead of showing a
green dot it cannot back up. The old shell hardcoded "DEMO MODE / External
sending OFF / Autopilot default", which would have lied the day any of that
changed.

**Contrast** (computed, all ≥ 4.5:1): dark text 15.7, secondary 9.0, muted
6.3 on card, amber ink 9.1, green 7.9, red 6.5, text on amber 8.5; light text
16.5, secondary 8.4, muted 5.6, amber ink 6.0, green 6.0, red 6.6.

## Efferd patterns — used, not used, licence

Reference: https://efferd.com/blocks/dashboard, supplied by the owner. Efferd
offers Free and Pro blocks; **no Pro/paid code, assets, branding or gated
markup was copied or scraped.** Everything here is original code in this
project's own CSS, inspired only by layout patterns visible in the public
descriptions.

Used, translated to this product: CRM toolbar + KPI row + one revenue-scale
main chart + agenda + funnel + at-risk list (→ activity chart, agenda,
thin-bar funnel, "Needs you"); marketing's main chart with breakdowns and a
transactions-style table (→ prospects table, campaigns); finance's attention
list (→ drafts held by gates, replies needing a human, mailboxes in trouble);
dense activity feed (→ append-only automation log); ecommerce funnel as
ranked thin bars; bordered grid feel (→ the KPI ledger with hairline dividers,
varied card sizes rather than equal tiles).

Not used, on purpose: observability sparkline KPIs and "AI insight" cards
(unslop: stat cards are numbers; and an insight card with demo data would be
theatre), time-range toggles that would toggle nothing (no series endpoint
yet), retention/revenue widgets with no data behind them, avatars and logos
for `.test` brands, and any second chart competing with the main one.

## Data gaps — desired endpoints (parent/backend)

The dashboard uses only what exists: `/api/stats`, `/api/analytics` (funnel),
`/api/today`, `/api/capacity`, `/api/bookings`, `/api/automation/actions`,
`/api/inbox`, `/api/leads`, `/api/campaigns`, `/api/drafts`, `/api/pipeline`,
`/api/infrastructure`, `/api/me`, `/api/system`. In priority order:

1. **`GET /api/analytics/series?days=28`** — per Dhaka day: `sent, replies,
   positive, booked, blocked, draftsCreated`, from `messages`/`events`, with
   `demo` flag. This is the single biggest design unlock: the main chart
   becomes sends vs replies instead of recorded activity, and a 14/28-day
   toggle becomes real. Today the chart counts the **latest 50** automation
   actions plus all drafts, and says so on the page.
2. **Bounce and complaint counts/rates** (with denominators and window) in
   `/api/analytics` or `/api/capacity`. Currently not shown at all rather
   than shown as 0% — but bounce is a PRD kill rule (>3% after 100 sends), so
   it deserves a KPI slot the moment it is measured.
3. **Mailbox `sentToday` / `usedToday`** in `/api/capacity` (Today already
   renders the column and shows "—"), plus DNS booleans per mailbox so health
   reasons stop being the only explanation.
4. **Per-campaign funnel counts** in `/api/analytics.byCampaign` — it returns
   raw campaign rows today, so Analytics' breakdown table reads zeroes for
   sent/replied/positive. Either aggregate or drop the table; zeroes that
   look measured are the one dishonest thing left on that page.
5. **`GET /api/events?limit=&since=`** or a `limit` on
   `/api/automation/actions`, and lead `createdAt` counts, for an honest
   activity feed beyond 50 rows.
6. **Review queue age / SLA** (oldest pending draft, positives waiting since)
   for the attention list; **next scheduled send window per prospect
   timezone** if the Dhaka→US/UK strip is ever built as content rather than
   decoration.
7. Minor: `/api/bookings` returns `manageToken` to the dashboard. The UI never
   renders it, but the API should not send it.

## Functionality preserved

Every form, POST, token and flow is the same code path as before: review
approve/reject/edit + keyboard, inbox filters/thread open/demo simulator,
settings PATCH and secret filtering, login/logout/lockout states, booking
types/slots/book (plus an error state where it used to crash on a non-200),
CSV preview/import (same payloads, `filename` now actually sent), private
audit token page server-side with `safeHref` and noindex, unsubscribe
GET-then-button POST, middleware and the `/api` proxy untouched. Changes in
behaviour, all deliberate: the kill switch moved from the dashboard card to
the toolbar (every page, confirm before pausing); Upload and the dashboard
now use the shared shell; the dashboard fetches six more read-only endpoints
in parallel; prospects table scrolls in place instead of running the page.

## Files

`apps/web/app/globals.css` (tokens + system), `Chrome.tsx` (new: shell, icons,
live status, kill switch), `ui.tsx` (Shell delegates, `Mark`, `PublicHead`,
`Stat`), `page.tsx` (dashboard + chart), `Controls.tsx` (gate panel),
`book/`, `upload/` (rebuilt in-system), and targeted edits to `today/`,
`analytics/`, `review/`, `inbox/`, `settings/`, `login/`, `a/[token]/`,
`u/[token]/`.

## Integration update (same evening): data gaps + screenshot check

Gaps 1–4 and 7 above are **closed**: `/api/analytics/series` (Dhaka days, real
counts; the main chart is now sends vs replies), deliverability counts/rates
with denominators in `/api/analytics` (+ Analytics section and dashboard mailbox
note), mailbox `sentToday` + DNS booleans, aggregated `byCampaign` with an
attribution note, and `manageToken` removed from `/api/bookings`. Upload also
accepts XLSX now. Still open: events pagination (5), review age/SLA (6), and a
14/28-day chart toggle (endpoint ready, UI deliberately fixed at 14 until there
is enough data for a toggle to mean anything).

Visual verification: `docs/screenshots/v2/`, 1440×1100 + full-page dashboard/
analytics + 390px mobile, every image inspected, no console errors. The risks
named in the design pass mostly held (KPI ledger, toolbar, inbox, light public
booking all clean); what actually broke was the gate line's alignment, raw
event types/ISO times on Today, browser-timezone times, title-case enums,
>100% funnel rates, and a mobile nav that hid half its links in an invisible
scroll. All fixed and re-screenshotted — detail in `BUILD-STATUS.md`. Honest
note: with one day of demo data the main chart is one amber column and thirteen
empty days. That is the truth of n=13, not a chart bug; it fills as days pass.
Smoke-test residue (probe mailboxes, Wave2 campaigns) is visible in shots.


## MailNex rebrand + all-stats dashboard (11 Dec 2026, evening)

Brand source: `docs/brand/mailnex/` (README + board). **MailNex** — capital M,
capital N. Tagline "Automated outreach. Meaningful connections."; line "Turn
cold outreach into warm conversations." The Nexus M: Deep Ink left path,
Electric Violet forward arrow, detached teal square node = the next step, teal
dot of the i. Still a **private single-user freelancer system, not a SaaS**:
the board's pricing/"Start free" mock was deliberately NOT built — no signup,
no pricing, no marketing page. On prospect pages (/book, /a, /u) **the owner
Hassan leads** (he is the person they book) and MailNex is a quiet 18px icon +
"Sent with MailNex"; audit/unsubscribe titles carry his name, noindex.

### Brand rules as applied

- Exact fills: Deep Ink `#111827`, Electric Violet `#7257F5` (primary, solid,
  restrained — active nav, primary buttons, main chart series, cap bars),
  Modern Blue `#536DFF` (secondary series/bars), Accent Teal `#21C8C3` (node
  only), White, Soft Background `#F8FAFC`. No purple gradients, glows, glass,
  emoji icons or fake stats.
- Contrast, computed (white / soft): ink 17.7/17.0; violet fill 4.78/4.56 and
  white-on-violet 4.78, but violet as *text* is darkened to `#6347E0` (6.0/5.7)
  and blue text to `#4058E0` (5.7/5.4; the fill is 4.2, charts only); muted
  slate `#5B6B82` 5.4/5.2. **Teal is 2.1:1 — node/fill only, never text.**
  Brand fills themselves are never altered.
- Logo: exact SVGs copied to `apps/web/public/brand/` (primary, stacked, icon,
  app icon, favicon svg/ico/16/32/48). Sidebar primary at 148px (minimum
  96px, clear space from sidebar padding), stacked on login with the tagline,
  icon on prospect pages, Next metadata icons + "MailNex — %s" titles.
  Never recoloured, no gradients/outlines/shadows/rotation. **Middleware now
  allows `/brand/` publicly** — otherwise the login and prospect logos would
  307 to /login.
- Type: Inter first in the stack, semibold tight headlines, tabular numbers.
  No webfont download on purpose (runs offline on the owner's PC); a machine
  without Inter falls to its humanist system sans. Bundling Inter locally is
  a possible later polish, not a silent Google Fonts dependency.

### The gate line, re-noded

The signature survives the rebrand because the brand handed it a better node:
the amber circle became the **detached teal square** — the Nexus node itself,
unrecoloured — at the send gate in the Autopilot track, in the Review claim
trace, the sidebar foot, booking confirmation, the "Calls booked" KPI, and on
the latest sending day of the main chart. Only there. Teal anywhere else would
be decoration and would spend the signature.

### Light theme

One light system for the whole product (`#F8FAFC` app, white sidebar/cards,
Deep Ink text, slate hairlines, solid violet active nav); the old
operator-dark / client-light split is gone and `.public` is now the same ramp,
calmer. Dark is not kept as a toggle in this wave — tokens would allow it
later, but a half-checked dark theme is worse than none. Plain CSS tokens, no
Tailwind, no chart library (RAM); hand-rolled SVG chart, original inline SVG
icons (three new: prospects, campaigns, pipeline), focus states, reduced
motion, responsive to 390px.

### All-stats dashboard

One contract: `GET /api/dashboard/summary` + `/api/analytics/series?days=14|28`.
Sticky section nav, then: quick actions + counted-at stamp + kill-switch state
(the switch itself stays in the toolbar on every page); a 12-cell KPI ledger
(prospects, brands, sent today/cap, sent total, replies, reply rate with
denominator, positive, calls booked with the teal node, pipeline value, won,
review waiting, suppressed) plus the API's own caveat notes; the gate panel;
main chart with a real 14/28 toggle and period totals (positive, booked,
blocked, drafts) beside **Needs you** (severity square, age, link); full
funnel with the API's no-rate notes; deliverability (hard/soft/complaints/
unsubscribes as count-of-denominator, cap used, capacity, blocked-by-reason);
campaigns table + step performance with attribution/step notes; mailboxes and
domains (state, health, sent/cap bar, SPF/DKIM/DMARC passing/failing/never
checked); leads and lists (lists, last import, verification five ways, score
bands in band order, niches, countries); audits and AI (confidence, runs,
spend, low-confidence waiting, claim-trace coverage, drafts by status, common
pain points); inbox (unread honestly "Not tracked" while threads have no read
flag, positives waiting + oldest age, speed to reply, OOO/wrong person/
objections, classifications); booking and pipeline (upcoming with both
timezones named, no-shows, deals by stage with value, tasks, agenda); system
(services checked not assumed, worker heartbeat, sweeper, health check, outbox,
dead letters, automation today, queue depths with nulls as nulls) and recent
activity. Dense but not an equal-card wall: ledger, 2:1 chart row, tables
where tables are right, thin bars where shape helps, mini-stat grids inside
panels. Efferd CRM/marketing/dense patterns as before — original code only,
no Pro code, assets or branding (see the Efferd section above).

Honesty rules carried over unchanged: null rate = "Not measured" / "Not enough
data" **with its denominator**, never a fake 0%; demo labelled demo, smoke
residue visible as real test history, Mailpit-never-bounces said on the
deliverability panel, no open rate, no benchmarks, no winner crowned on tiny
n. If the summary endpoint is missing the dashboard falls back to
`/api/stats` + `/api/analytics` behind a visible "Partial dashboard" banner
rather than silently thinning.

### UI next wave (same run)

- **Campaigns** (`/campaigns`): S3-8 preview UI on
  `GET /api/campaigns/:id/preview` / `/api/scheduler/preview` — include-new
  and demo window-override toggles, planned table (who, step + subject, Dhaka
  + UTC + prospect-local, mailbox, lane), skipped with plain reasons and
  codes. A plan is not permission; the gate line says so.
- **Prospects** (`/prospects`): search/status/niche/country/min-fit on
  `GET /api/leads?…&meta=1` (also filtered client-side, so an older API that
  ignores params still cannot show wrong rows), click-through lead detail on
  `GET /api/leads/:id` — record, audits, drafts, messages, threads,
  enrollments, bookings, deals/tasks, timeline; row-only fallback said plainly.
- **Pipeline** (`/pipeline`): stage board (replied → call booked → proposal →
  won/lost, extra stages kept), stage moves via `PATCH /api/deals/:id` with a
  won confirmation and the API's client-suppression note repeated verbatim,
  upcoming calls, tasks with add/done.
- **Review**: oldest first, waiting-age pill per draft (amber ≥8h, red ≥24h),
  queue summary with oldest age and over-a-day count. Keyboard unchanged.
- **Analytics**: weekly report draft (`/api/reports/weekly`, cost-per-call
  refusal on tiny data kept) and paginated activity
  (`/api/events?limit&offset`, automation-log fallback labelled).
- Nav regrouped Work / Outreach / System so three new pages do not clutter.

Method credit unchanged: **unslop** by Damir Sokolovsky
([@heydamir](https://x.com/heydamir)), https://github.com/heydamir/unslop,
**CC BY 4.0**, credited copy in `docs/development/unslop/`.

Known limits of this wave: Inter not bundled; no dark toggle; prospects table
caps at 100 rendered rows (filters, not infinite scroll); country filter sends
the value as stored (backend uppercases it — a lowercase country in the DB
would need the backend to match case-insensitively); final screenshots are
the integration pass, after the parallel backend lands.

## Agent chat + tracking UI (11 Dec 2026, wave 3 UI)

Same MailNex light system, no new colours, no gradients, teal stays a node.

- **Chat is a work surface, not a messenger costume.** Conversations left
  (pending-card count in amber, because a waiting approval is work), thread
  right, capabilities/memory/limits below rather than squeezed into a third
  column. the owner's turns are solid violet; the operator answers as plain
  document text beside a Deep Ink square with the teal Nexus node — long
  answers with headings and bullets read like a report, not bubbles.
- **Tool cards are evidence, quietly.** Inset surface, node, humanised tool
  name, tier chip (blue read / violet safe-write / amber needs-approval),
  status chip, one readable result line (scalars and counts, never a JSON
  dump), and an expandable "what the tool was asked, and what came back" with
  ids and secret-shaped fields left out. The gate-line idea, applied to chat:
  a claim and the tool that backs it stay in the same turn.
- **Approval cards are the loudest thing on the page, on purpose.** Amber
  surface and border, the exact action in 15px semibold, what approving does
  and does not do, expiry in Dhaka time, violet "Approve exactly this" beside
  a red-outline Reject. Decided cards go green (executed) or quiet
  (rejected/expired) and stay in the thread as record.
- **Safe markdown, hand-written.** Headings/bold/italic/code/fences/lists and
  links to our own pages become React nodes; raw HTML is never injected, so
  model output or a quoted prospect reply cannot inject markup.
- **Typing state** is three teal squares, not bouncing dots, and the copy
  admits there is no streaming yet.
- **Tracking states are words, not numbers.** "Tracking off" / "Not measured"
  set in text size where a rate would sit, human-likely as the only headline,
  machines named in the hint, raw labelled raw, demo test proof in a dashed
  inset with a teal node so it can never be mistaken for a prospect rate.
  Switches are pills that go amber when on — on is the state that costs
  something, so on is the state that looks like a warning. One shared
  `Tracking.tsx` renders dashboard and analytics so definitions cannot drift.
- Sticky toolbar/section nav went solid `#F8FAFC` (translucency let scrolled
  text ghost through); campaigns that have actually sent sort first; unread
  threads sort first with a violet dot and count.
- Mobile: chat stacks under conversations, thread un-caps its height, composer
  stays reachable, panels collapse to one column. Verified in
  `docs/screenshots/v4/10-mobile-agent.png`.

## Wave 6 — uncertainty, closing, dark (11 Dec 2026)

- **Not enough data is a designed state, not an empty state.** The Insights
  hero states the verdict in 30px, then how many more sends to exploratory
  and to a decision. Estimates are a teal square (shrunk) inside a violet
  span (90% interval) on a labelled scale, with n, raw, prior and state pill
  attached — a rate never travels alone. Dimensions sort by sends, never by
  rate. "Unknown — not a result", "Not a rate yet", "Not measured" and
  "partial" are set as words where a number would sit.
- **Exact text looks exact.** The proposal editor puts "Write it" beside
  "Exactly what they will read"; approval is a violet-bordered box with a
  checkbox quoting the price. The private link renders as `/p/••••` with a
  copy button — masked is the design, not a redaction afterthought. Public
  proposal is a letter, not a landing page: the owner leads, one gate line above
  the price, accept/question/decline equal, no countdown.
- **Dark mode is a desk at night, not a rebrand.** Opt-in only, light default,
  OS preference never consulted. Deep Ink `#111827` cards on `#0B1120`, violet
  lightened to `#8B76FF` (filled actions keep `#6A4FF0` so white text still
  carries), teal node-only, status colours re-picked for ink. The logo is
  never recoloured — it sits on its own light plate. Prospect-facing pages
  stay light in both themes: they are the owner's letterhead. Token-based
  throughout; the hardcoded whites of earlier waves are overridden in one
  auditable block in `globals.css`.
- **Cmd-K** is navigation and questions only, pages before free-text asks so
  Enter goes somewhere. Approvals keep their cards; a palette that could
  approve would be a gate with a keyboard shortcut.
- **Mobile:** each nav group is one swipeable row (21 destinations must not be
  a nine-row wall), heroes shrink, ranges stack, tables scroll in their cards.
- **Print** is a first-class surface for call briefs and reports: chrome,
  buttons and sidebar gone, cards unbroken, ink on white.

## Stage 3 — Unslop polish + mobile shell (12 Dec 2026)

Full audit: `docs/UI-AUDIT-V10.md`; measured contrast:
`docs/CONTRAST-AUDIT.md` (38 pairs, both themes, all AA). Changes: quiet
active nav (surface step + teal node; violet fill = primary action only),
sentence-case eyebrows, one type scale, radius family 8/12/16, skeleton
loading, real tab buttons, labelled table scroll regions, Inter bundled
locally (OFL). Mobile (≤780px) is a shell — top bar, grouped drawer with
focus trap, bottom bar — replacing the five chip rows; content starts at
194px instead of ~430px. Screenshots `docs/screenshots/v10/`, inspected.
