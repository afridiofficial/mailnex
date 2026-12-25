# 02 — Database

PostgreSQL 16. Drizzle schema in `packages/db/schema/*.ts` must produce exactly this DDL. The SQL below is the source of truth for constraints that Drizzle cannot express (exclusion constraints, partial indexes, triggers) — put those in hand-written migrations.

## 1. Extensions

```sql
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
```

## 2. Enums

```sql
CREATE TYPE lead_status AS ENUM (
  'new','auditing','scored','below_line','verifying','verified','rejected',
  'drafted','in_review','enrolled','in_sequence','replied','bounced',
  'unsubscribed','finished','call_booked','client','lost','nurture','suppressed');
CREATE TYPE verify_result AS ENUM ('valid','risky','catch_all','invalid','unknown');
CREATE TYPE legal_form AS ENUM ('limited','llp','sole_trader','partnership','other','unknown');
CREATE TYPE mailbox_state AS ENUM ('warming','healthy','resting','burned','disconnected');
CREATE TYPE mail_provider AS ENUM ('google_smtp','google_api','microsoft','smtp_generic','mailpit');
CREATE TYPE automation_mode AS ENUM ('manual','assisted','autopilot');
CREATE TYPE campaign_status AS ENUM ('draft','ready','running','paused','finished','archived');
CREATE TYPE enrollment_status AS ENUM ('active','paused_ooo','paused_campaign','replied','bounced',
  'unsubscribed','booked','finished','stopped');
CREATE TYPE draft_status AS ENUM ('generated','approved','in_review','rejected','sent','superseded');
CREATE TYPE message_direction AS ENUM ('outbound','inbound');
CREATE TYPE message_status AS ENUM ('queued','sending','sent','failed','bounced','received');
CREATE TYPE reply_class AS ENUM ('interested','asks_for_findings','meeting_ready','question',
  'objection_price','objection_timing','objection_trust','not_now','wrong_person',
  'out_of_office','unsubscribe','negative','auto_reply','bounce','complaint','other');
CREATE TYPE suppression_reason AS ENUM ('unsubscribed','hard_bounce','complaint','manual','client',
  'competitor','do_not_contact','legal_request');
CREATE TYPE booking_status AS ENUM ('booked','rescheduled','cancelled','no_show','attended');
CREATE TYPE pipeline_stage AS ENUM ('replied','qualified','call_booked','call_done','proposal_sent',
  'won','lost','nurture');
CREATE TYPE actor AS ENUM ('owner','system','ai');
CREATE TYPE proof_permission AS ENUM ('named','anonymised','private');
```

## 3. Tables

### 3.1 Owner and settings

```sql
CREATE TABLE owner_profile (
  id              smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),     -- single row
  full_name       text NOT NULL,
  photo_url       text,
  website         text NOT NULL DEFAULT 'https://example.com',
  headline        text,
  signature_text  text NOT NULL,
  business_address text NOT NULL,          -- required for any real send
  phone           text,
  show_phone      boolean NOT NULL DEFAULT false,
  timezone        text NOT NULL DEFAULT 'Asia/Dhaka',
  password_hash   text NOT NULL,
  totp_secret_enc text,
  calendar_ical_url_enc text,              -- Google secret iCal feed, encrypted
  telegram_chat_id text,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- required keys (seeded): external_sending_enabled=false, kill_switch=false,
-- default_mode='autopilot', score_line=60, draft_confidence_threshold=0.8,
-- sleep_window={"start":"01:00","end":"09:00"}, digest_time="09:30",
-- allowed_countries=["GB"], global_daily_cap=0 (0 = derived from capacity)

CREATE TABLE offers (
  id             uuid PRIMARY KEY,
  name           text NOT NULL,
  rung           smallint NOT NULL CHECK (rung BETWEEN 0 AND 3),
  audience       text NOT NULL,
  deliverable    text NOT NULL,
  timeline_days  int NOT NULL,
  price_cents_a  int,
  price_cents_b  int,
  currency       char(3) NOT NULL DEFAULT 'USD',
  guarantee      text,
  cta_type       text NOT NULL CHECK (cta_type IN ('findings','call','demo')),
  active         boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE voice_profile (
  id          smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  samples     text[] NOT NULL DEFAULT '{}',
  do_phrases  text[] NOT NULL DEFAULT '{}',
  dont_phrases text[] NOT NULL DEFAULT '{}',
  banned_claims text[] NOT NULL DEFAULT '{}',
  formality   smallint NOT NULL DEFAULT 2 CHECK (formality BETWEEN 1 AND 5)
);

CREATE TABLE credentials (
  id          uuid PRIMARY KEY,
  kind        text NOT NULL,            -- 'smtp_imap','oauth_google','ai','verify','psi','companies_house','telegram'
  label       text NOT NULL,
  ciphertext  bytea NOT NULL,           -- AES-256-GCM(iv|tag|data)
  key_version smallint NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  rotated_at  timestamptz
);
```

### 3.2 Domains and mailboxes

```sql
CREATE TABLE domains (
  id            uuid PRIMARY KEY,
  name          citext UNIQUE NOT NULL,
  is_main_domain boolean NOT NULL DEFAULT false,   -- example.com → true → never cold
  registered_at date,
  redirect_ok   boolean,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE dns_checks (
  id         uuid PRIMARY KEY,
  domain_id  uuid NOT NULL REFERENCES domains(id) ON DELETE CASCADE,
  checked_at timestamptz NOT NULL DEFAULT now(),
  mx_ok      boolean NOT NULL,
  spf_ok     boolean NOT NULL,
  spf_lookups smallint,
  dkim_ok    boolean NOT NULL,
  dkim_bits  smallint,
  dmarc_ok   boolean NOT NULL,
  dmarc_policy text,
  raw        jsonb NOT NULL
);
CREATE INDEX ON dns_checks (domain_id, checked_at DESC);

CREATE TABLE mailboxes (
  id              uuid PRIMARY KEY,
  domain_id       uuid NOT NULL REFERENCES domains(id),
  email           citext UNIQUE NOT NULL,
  display_name    text NOT NULL,
  provider        mail_provider NOT NULL,
  credential_id   uuid REFERENCES credentials(id),
  smtp_host text, smtp_port int, imap_host text, imap_port int,
  state           mailbox_state NOT NULL DEFAULT 'warming',
  health          smallint NOT NULL DEFAULT 50 CHECK (health BETWEEN 0 AND 100),
  ramp_started_on date NOT NULL DEFAULT current_date,
  daily_cap_override smallint,
  min_spacing_sec int NOT NULL DEFAULT 420,          -- ≥ 7 min between sends
  resting_until   timestamptz,
  last_error      text,
  imap_state      jsonb NOT NULL DEFAULT '{}',   -- per folder {uidValidity, lastUid}; see 08 §1
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE mailbox_health_events (
  id          uuid PRIMARY KEY,
  mailbox_id  uuid NOT NULL REFERENCES mailboxes(id) ON DELETE CASCADE,
  at          timestamptz NOT NULL DEFAULT now(),
  kind        text NOT NULL,       -- 'bounce','complaint','auth_error','rate_limited','dns_fail','reply','state_change'
  delta       smallint NOT NULL DEFAULT 0,
  data        jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX ON mailbox_health_events (mailbox_id, at DESC);
```

### 3.3 Companies, leads, lists

```sql
CREATE TABLE companies (
  id            uuid PRIMARY KEY,
  name          text,
  domain        citext UNIQUE,                -- normalised: no www, lowercase
  country       char(2),
  platform      text,                         -- 'shopify','woocommerce','other','unknown'
  legal_form    legal_form NOT NULL DEFAULT 'unknown',
  company_number text,
  company_status text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE leads (
  id            uuid PRIMARY KEY,
  company_id    uuid REFERENCES companies(id),
  email         citext,                        -- nullable for domain-only rows
  first_name    text,
  last_name     text,
  title         text,
  country       char(2),
  city          text,
  timezone      text,                          -- IANA
  is_role_address boolean NOT NULL DEFAULT false,
  source        text NOT NULL,
  legal_basis_note text NOT NULL DEFAULT 'legitimate_interest_b2b',
  status        lead_status NOT NULL DEFAULT 'new',
  status_reason text,
  score         smallint,
  score_reasons jsonb,                         -- [{"rule":"platform_shopify","points":15}, ...]
  custom_fields jsonb NOT NULL DEFAULT '{}',
  recycle_count smallint NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX leads_email_uq ON leads (email) WHERE email IS NOT NULL;
CREATE INDEX ON leads (status);
CREATE INDEX ON leads (company_id);
CREATE INDEX ON leads (score DESC) WHERE status = 'scored';

CREATE TABLE imports (
  id           uuid PRIMARY KEY,
  filename     text NOT NULL,
  source       text NOT NULL,
  mapping      jsonb NOT NULL,
  row_count    int NOT NULL,
  report       jsonb,                 -- {new, duplicate, invalid_format, role, suppressed, missing_website}
  status       text NOT NULL DEFAULT 'pending',   -- pending|previewed|committed|failed
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE lists (
  id          uuid PRIMARY KEY,
  name        text NOT NULL,
  import_id   uuid REFERENCES imports(id),
  source      text NOT NULL,
  legal_basis_note text,
  quality     jsonb,                  -- computed after verification
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE list_leads (list_id uuid REFERENCES lists(id) ON DELETE CASCADE,
  lead_id uuid REFERENCES leads(id) ON DELETE CASCADE, PRIMARY KEY (list_id, lead_id));
CREATE TABLE tags (id uuid PRIMARY KEY, name citext UNIQUE NOT NULL);
CREATE TABLE lead_tags (lead_id uuid REFERENCES leads(id) ON DELETE CASCADE,
  tag_id uuid REFERENCES tags(id) ON DELETE CASCADE, PRIMARY KEY (lead_id, tag_id));

CREATE TABLE mapping_templates (id uuid PRIMARY KEY, source text UNIQUE NOT NULL, mapping jsonb NOT NULL);

CREATE TABLE verifications (
  id          uuid PRIMARY KEY,
  email       citext NOT NULL,
  result      verify_result NOT NULL,
  provider    text NOT NULL,
  raw         jsonb,
  verified_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON verifications (email, verified_at DESC);
```

### 3.4 Suppression

```sql
CREATE TABLE suppressions (
  id          uuid PRIMARY KEY,
  email       citext,
  domain      citext,
  reason      suppression_reason NOT NULL,
  immutable   boolean GENERATED ALWAYS AS (reason IN ('unsubscribed','complaint','legal_request')) STORED,
  note        text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (email IS NOT NULL OR domain IS NOT NULL)
);
CREATE UNIQUE INDEX suppressions_email_uq ON suppressions (email) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX suppressions_domain_uq ON suppressions (domain) WHERE domain IS NOT NULL AND email IS NULL;

-- block deletes of immutable suppressions
CREATE FUNCTION forbid_immutable_suppression_delete() RETURNS trigger AS $$
BEGIN IF OLD.immutable THEN RAISE EXCEPTION 'immutable suppression'; END IF; RETURN OLD; END $$ LANGUAGE plpgsql;
CREATE TRIGGER suppressions_no_delete BEFORE DELETE ON suppressions
  FOR EACH ROW EXECUTE FUNCTION forbid_immutable_suppression_delete();

-- hashes kept after GDPR deletion so the person is never re-imported
CREATE TABLE suppression_hashes (
  hash        bytea PRIMARY KEY,         -- sha256(lower(email) || SUPPRESSION_PEPPER)
  created_at  timestamptz NOT NULL DEFAULT now()
);
```

### 3.5 Audits

```sql
CREATE TABLE audits (
  id            uuid PRIMARY KEY,
  company_id    uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  status        text NOT NULL,          -- 'queued','running','done','failed'
  confidence    real,
  observations  jsonb NOT NULL DEFAULT '[]',   -- see 05-AUDIT-ENGINE §3
  pain_points   jsonb NOT NULL DEFAULT '[]',
  evidence      jsonb NOT NULL DEFAULT '{}',   -- {screenshotKeys:[], requestLog:key}
  error         text,
  started_at    timestamptz,
  finished_at   timestamptz,
  expires_at    timestamptz                    -- finished_at + 30 days
);
CREATE INDEX ON audits (company_id, finished_at DESC);
```

### 3.6 Campaigns, sequences, drafts, enrollments

```sql
CREATE TABLE campaigns (
  id            uuid PRIMARY KEY,
  name          text NOT NULL,
  offer_id      uuid NOT NULL REFERENCES offers(id),
  list_ids      uuid[] NOT NULL DEFAULT '{}',
  segment_filter jsonb NOT NULL DEFAULT '{}',
  angle         text NOT NULL,
  mode          automation_mode NOT NULL DEFAULT 'autopilot',
  status        campaign_status NOT NULL DEFAULT 'draft',
  pause_reason  text,
  allowed_countries char(2)[] NOT NULL DEFAULT '{GB}',
  score_line    smallint NOT NULL DEFAULT 60,
  daily_new_cap smallint,                    -- null = from capacity planner
  send_window_start time NOT NULL DEFAULT '09:00',
  send_window_end   time NOT NULL DEFAULT '16:30',
  send_weekdays smallint[] NOT NULL DEFAULT '{1,2,3,4}',   -- ISO Mon..Thu
  is_pilot      boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sequence_steps (
  id           uuid PRIMARY KEY,
  campaign_id  uuid NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  step_no      smallint NOT NULL CHECK (step_no BETWEEN 1 AND 4),
  delay_days   smallint NOT NULL,
  job          text NOT NULL,     -- 'observation_permission','consequence','fix_and_page','close'
  min_score    smallint,           -- step 4: 70
  allow_links  boolean NOT NULL DEFAULT false,
  UNIQUE (campaign_id, step_no)
);

CREATE TABLE step_variants (
  id         uuid PRIMARY KEY,
  step_id    uuid NOT NULL REFERENCES sequence_steps(id) ON DELETE CASCADE,
  label      text NOT NULL,       -- 'A','B'
  subject_tpl text,
  body_tpl   text NOT NULL,
  weight     smallint NOT NULL DEFAULT 50,
  approved   boolean NOT NULL DEFAULT false
);

CREATE TABLE drafts (
  id            uuid PRIMARY KEY,
  lead_id       uuid NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  campaign_id   uuid NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  step_no       smallint NOT NULL,
  variant_id    uuid REFERENCES step_variants(id),
  subject       text,
  body          text NOT NULL,
  claims        jsonb NOT NULL DEFAULT '[]',   -- [{"sentence":"...","refs":["tracking.meta.add_to_cart"]}]
  lint          jsonb NOT NULL DEFAULT '{}',   -- {errors:[], warnings:[]}
  confidence    real NOT NULL,
  status        draft_status NOT NULL DEFAULT 'generated',
  ai_run_id     uuid,
  reviewed_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
-- one live draft per lead/campaign/step; regenerating marks the old one 'superseded'
CREATE UNIQUE INDEX drafts_one_live ON drafts (lead_id, campaign_id, step_no)
  WHERE status IN ('generated','approved','in_review');
CREATE INDEX ON drafts (status) WHERE status = 'in_review';

CREATE TABLE enrollments (
  id            uuid PRIMARY KEY,
  campaign_id   uuid NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  lead_id       uuid NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  mailbox_id    uuid NOT NULL REFERENCES mailboxes(id),     -- sticky
  current_step  smallint NOT NULL DEFAULT 1,
  next_send_at  timestamptz,
  status        enrollment_status NOT NULL DEFAULT 'active',
  thread_id     uuid,
  ab_bucket     smallint NOT NULL,              -- hash(lead_id) % 100
  paused_until  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (campaign_id, lead_id)
);
CREATE INDEX enrollments_due_idx ON enrollments (next_send_at) WHERE status = 'active';
-- one active enrollment per lead across all campaigns
CREATE UNIQUE INDEX enrollments_one_active_per_lead ON enrollments (lead_id)
  WHERE status IN ('active','paused_ooo','paused_campaign');
```

### 3.7 Threads and messages

```sql
CREATE TABLE threads (
  id           uuid PRIMARY KEY,
  lead_id      uuid REFERENCES leads(id) ON DELETE SET NULL,
  mailbox_id   uuid NOT NULL REFERENCES mailboxes(id),
  subject      text,
  root_message_id text,               -- RFC 5322 Message-ID of first outbound
  last_class   reply_class,
  needs_owner boolean NOT NULL DEFAULT false,
  last_activity_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE messages (
  id               uuid PRIMARY KEY,
  thread_id        uuid REFERENCES threads(id) ON DELETE CASCADE,
  mailbox_id       uuid NOT NULL REFERENCES mailboxes(id),
  direction        message_direction NOT NULL,
  status           message_status NOT NULL,
  idempotency_key  text UNIQUE,                  -- outbound: enrollment:step:send
  rfc_message_id   text,                         -- <...@domain>
  in_reply_to      text,
  references_hdr   text,
  from_addr        citext NOT NULL,
  to_addr          citext NOT NULL,
  subject          text,
  body_text        text,                         -- retained 12 months, then nulled
  raw_key          text,                         -- inbound raw .eml stored on disk/obj storage
  draft_id         uuid REFERENCES drafts(id),
  variant_id       uuid REFERENCES step_variants(id),
  step_no          smallint,
  audit_field_refs text[],
  provider_response text,
  sent_at          timestamptz,
  received_at      timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX messages_rfc_uq ON messages (mailbox_id, rfc_message_id) WHERE rfc_message_id IS NOT NULL;
CREATE INDEX ON messages (thread_id, created_at);
CREATE INDEX ON messages (status) WHERE status IN ('queued','sending');

CREATE TABLE reply_classifications (
  id          uuid PRIMARY KEY,
  message_id  uuid NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  class       reply_class NOT NULL,
  confidence  real NOT NULL,
  reasons     text[] NOT NULL,
  return_date date,                 -- OOO
  referral_email citext,            -- wrong_person
  method      text NOT NULL,        -- 'rule' | 'ai'
  ai_run_id   uuid,
  overridden_by_owner boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);
```

### 3.8 Booking and audit pages

```sql
CREATE TABLE meeting_types (
  id           uuid PRIMARY KEY,
  slug         text UNIQUE NOT NULL,
  name         text NOT NULL,
  duration_min smallint NOT NULL,
  buffer_after_min smallint NOT NULL DEFAULT 10,
  location_kind text NOT NULL,      -- 'google_meet','zoom','phone','whatsapp'
  location_value text,
  description  text,
  questions    jsonb NOT NULL DEFAULT '[]',   -- [{id,label,type,required}]
  active       boolean NOT NULL DEFAULT true
);

CREATE TABLE availability_rules (
  id          uuid PRIMARY KEY,
  weekday     smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7),  -- ISO
  start_local time NOT NULL,          -- Asia/Dhaka wall time
  end_local   time NOT NULL,
  CHECK (end_local > start_local)
);

CREATE TABLE availability_overrides (
  id          uuid PRIMARY KEY,
  date_local  date NOT NULL,
  start_local time,                   -- null + null = whole day off
  end_local   time,
  kind        text NOT NULL CHECK (kind IN ('off','extra'))
);

CREATE TABLE booking_limits (
  id               smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  min_notice_min   int NOT NULL DEFAULT 720,
  max_days_ahead   smallint NOT NULL DEFAULT 14,
  max_calls_per_day smallint NOT NULL DEFAULT 3,
  earliest_local   time NOT NULL DEFAULT '14:00',
  latest_start_local time NOT NULL DEFAULT '23:30',
  slot_interval_min smallint NOT NULL DEFAULT 15
);

CREATE TABLE bookings (
  id             uuid PRIMARY KEY,
  meeting_type_id uuid NOT NULL REFERENCES meeting_types(id),
  lead_id        uuid REFERENCES leads(id) ON DELETE SET NULL,
  campaign_id    uuid REFERENCES campaigns(id) ON DELETE SET NULL,
  thread_id      uuid REFERENCES threads(id) ON DELETE SET NULL,
  name           text NOT NULL,
  email          citext NOT NULL,
  company        text,
  website        text,
  answers        jsonb NOT NULL DEFAULT '{}',
  prospect_tz    text NOT NULL,
  starts_at      timestamptz NOT NULL,
  ends_at        timestamptz NOT NULL,
  blocked        tstzrange GENERATED ALWAYS AS (tstzrange(starts_at, ends_at, '[)')) STORED,
  buffer_until   timestamptz NOT NULL,            -- ends_at + buffer_after
  status         booking_status NOT NULL DEFAULT 'booked',
  token_jti      text UNIQUE NOT NULL,            -- manage link
  cancel_reason  text,
  notes          text,
  outcome        text,
  created_at     timestamptz NOT NULL DEFAULT now()
);
-- no overlap (incl. buffer) among live bookings
ALTER TABLE bookings ADD COLUMN blocked_with_buffer tstzrange
  GENERATED ALWAYS AS (tstzrange(starts_at, buffer_until, '[)')) STORED;
ALTER TABLE bookings ADD CONSTRAINT bookings_no_overlap
  EXCLUDE USING gist (blocked_with_buffer WITH &&) WHERE (status IN ('booked','rescheduled'));

CREATE TABLE manual_blocks (
  id        uuid PRIMARY KEY,
  starts_at timestamptz NOT NULL,
  ends_at   timestamptz NOT NULL,
  reason    text
);

CREATE TABLE external_busy (          -- from Google secret iCal feed, refreshed every 10 min
  id        uuid PRIMARY KEY,
  starts_at timestamptz NOT NULL,
  ends_at   timestamptz NOT NULL,
  fetched_at timestamptz NOT NULL
);

CREATE TABLE reminders (
  id          uuid PRIMARY KEY,
  booking_id  uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  kind        text NOT NULL,          -- 'h24','h1'
  due_at      timestamptz NOT NULL,
  sent_at     timestamptz,
  UNIQUE (booking_id, kind)
);

CREATE TABLE audit_pages (
  id          uuid PRIMARY KEY,
  lead_id     uuid NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  audit_id    uuid NOT NULL REFERENCES audits(id),
  token_jti   text UNIQUE NOT NULL,
  content     jsonb NOT NULL,         -- rendered findings snapshot
  loom_url    text,
  first_viewed_at timestamptz,
  view_count  int NOT NULL DEFAULT 0,
  expires_at  timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
```

### 3.9 Pipeline, tasks, proof

```sql
CREATE TABLE deals (
  id           uuid PRIMARY KEY,
  lead_id      uuid NOT NULL REFERENCES leads(id),
  offer_id     uuid REFERENCES offers(id),
  stage        pipeline_stage NOT NULL DEFAULT 'replied',
  value_cents  int,
  monthly_cents int,
  currency     char(3) NOT NULL DEFAULT 'USD',
  probability  smallint,
  expected_close date,
  source_campaign_id uuid REFERENCES campaigns(id),
  source_list_id uuid REFERENCES lists(id),
  source_variant_id uuid REFERENCES step_variants(id),
  lost_reason  text CHECK (lost_reason IN ('price','timing','no_reply','competitor','not_fit')),
  won_at       timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (stage <> 'lost' OR lost_reason IS NOT NULL)
);

CREATE TABLE tasks (
  id        uuid PRIMARY KEY,
  lead_id   uuid REFERENCES leads(id) ON DELETE CASCADE,
  deal_id   uuid REFERENCES deals(id) ON DELETE CASCADE,
  kind      text NOT NULL,     -- 'answer_positive','send_proposal','no_show_followup','nurture','record_loom','capture_proof','referral_ask','growth_care_offer','legal_form_review'
  title     text NOT NULL,
  due_at    timestamptz,
  done_at   timestamptz,
  created_by actor NOT NULL
);
CREATE INDEX ON tasks (due_at) WHERE done_at IS NULL;

CREATE TABLE proof_items (
  id          uuid PRIMARY KEY,
  deal_id     uuid REFERENCES deals(id),
  title       text NOT NULL,
  metric      text,              -- 'attributed_purchases','lcp_ms','conversion_rate'
  before_value numeric,
  after_value numeric,
  unit        text,
  period_days int,
  permission  proof_permission NOT NULL DEFAULT 'private',
  public_label text,             -- 'a UK skincare brand'
  evidence_key text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
```

### 3.10 AI, automation, events, infra

```sql
CREATE TABLE ai_runs (
  id           uuid PRIMARY KEY,
  task         text NOT NULL,          -- 'audit_interpret','sequence','personalize','classify','reply_draft','weekly_report'
  prompt_version text NOT NULL,
  model        text NOT NULL,
  input_tokens int, output_tokens int,
  cost_micros  bigint,
  latency_ms   int,
  ok           boolean NOT NULL,
  error        text,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE automation_actions (        -- audit log, append-only
  id         uuid PRIMARY KEY,
  at         timestamptz NOT NULL DEFAULT now(),
  actor      actor NOT NULL,
  action     text NOT NULL,             -- 'lead.rejected','enrollment.stopped','mailbox.rested',...
  entity     text NOT NULL,
  entity_id  uuid,
  reason     text NOT NULL,
  before     jsonb,
  after      jsonb,
  undo_token text
);
CREATE INDEX ON automation_actions (entity, entity_id, at DESC);
CREATE INDEX ON automation_actions (at DESC);

CREATE TABLE events (                     -- analytics facts, append-only
  id         bigserial PRIMARY KEY,
  at         timestamptz NOT NULL DEFAULT now(),
  type       text NOT NULL,              -- 'lead.uploaded','message.sent','reply.positive','booking.created',...
  lead_id    uuid, campaign_id uuid, mailbox_id uuid, variant_id uuid, list_id uuid,
  data       jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX ON events (type, at);
CREATE INDEX ON events (campaign_id, type);

-- forbid UPDATE/DELETE on append-only tables
CREATE FUNCTION forbid_mutation() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$ LANGUAGE plpgsql;
CREATE TRIGGER aa_append_only BEFORE UPDATE OR DELETE ON automation_actions
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER ev_append_only BEFORE UPDATE OR DELETE ON events
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
-- NOTE: GDPR deletion uses a SECURITY DEFINER function that disables these triggers
-- inside one transaction and nulls PII columns; see 11-SECURITY-COMPLIANCE §6.

CREATE TABLE outbox (
  id          uuid PRIMARY KEY,
  queue       text NOT NULL,
  job_name    text NOT NULL,
  payload     jsonb NOT NULL,
  dedupe_key  text UNIQUE NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  dispatched_at timestamptz
);
CREATE INDEX ON outbox (created_at) WHERE dispatched_at IS NULL;

CREATE TABLE dead_letters (
  id         uuid PRIMARY KEY,
  queue      text NOT NULL,
  job_id     text NOT NULL,
  payload    jsonb NOT NULL,
  error      text NOT NULL,
  attempts   int NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  replayed_at timestamptz
);

CREATE TABLE notifications (
  id        uuid PRIMARY KEY,
  kind      text NOT NULL,
  severity  text NOT NULL CHECK (severity IN ('money','danger','info')),
  title     text NOT NULL,
  body      text,
  link      text,
  sent_telegram_at timestamptz,
  read_at   timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
```

## 4. State machines

Transitions not listed are rejected by `core/state.ts` (throws `InvalidTransition`).

### Lead

```text
new → auditing → scored → below_line                (end; nurture list)
                 scored → verifying → verified | rejected
verified → drafted → in_review → drafted (approved) | rejected
drafted → enrolled → in_sequence → replied | bounced | unsubscribed | finished
replied → call_booked → client | lost | nurture
finished → (after 90d, recycle_count < 2) → scored
ANY → suppressed
```

### Mailbox

```text
warming → healthy                (ramp complete AND health ≥ 70)
healthy ⇄ resting                (health < 60 or rest rule; back when resting_until passed AND health ≥ 65)
warming/healthy/resting → burned (health < 30 or repeated content rejection) — exit only by the owner
ANY → disconnected               (auth error) → previous state on reconnect
```

### Enrollment

```text
active → paused_ooo → active (paused_until reached)
active → paused_campaign → active
active → replied | bounced | unsubscribed | booked | finished | stopped
```

### Booking

```text
booked → rescheduled → (attended | no_show | cancelled)
booked → attended | no_show | cancelled
```

## 5. Analytics views

```sql
CREATE MATERIALIZED VIEW campaign_funnel AS
SELECT c.id AS campaign_id,
  count(*) FILTER (WHERE e.type = 'lead.enrolled')   AS enrolled,
  count(*) FILTER (WHERE e.type = 'message.sent' AND (e.data->>'step')::int = 1) AS first_sends,
  count(*) FILTER (WHERE e.type = 'message.bounced') AS bounced,
  count(*) FILTER (WHERE e.type = 'reply.received')  AS replied,
  count(*) FILTER (WHERE e.type = 'reply.positive')  AS positive,
  count(*) FILTER (WHERE e.type = 'booking.created') AS booked,
  count(*) FILTER (WHERE e.type = 'booking.attended') AS showed,
  count(*) FILTER (WHERE e.type = 'deal.won')        AS won,
  coalesce(sum((e.data->>'value_cents')::bigint) FILTER (WHERE e.type = 'deal.won'),0) AS revenue_cents
FROM campaigns c LEFT JOIN events e ON e.campaign_id = c.id
GROUP BY c.id;
-- refreshed by analytics-rollup job every 15 min (REFRESH ... CONCURRENTLY with unique index on campaign_id)
```

Similar views: `mailbox_daily` (sends, bounces, replies per mailbox per day), `variant_stats`, `list_quality`, `cost_per_call` (joins `ai_runs` + verification counts).

## 6. Retention

| Data | Retention |
|---|---|
| Outbound/inbound `body_text` | 12 months, then nulled by `retention` job |
| Raw inbound `.eml` | 12 months |
| Audit screenshots | 90 days |
| `events`, `automation_actions` | Forever (no PII beyond IDs) |
| Suppressions, suppression hashes | Forever |
