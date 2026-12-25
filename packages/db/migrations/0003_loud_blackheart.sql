CREATE TABLE "agent_approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" uuid,
	"tool" text NOT NULL,
	"args" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"summary" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "agent_conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text DEFAULT 'New chat' NOT NULL,
	"provider" text,
	"model" text,
	"tokens_in" integer DEFAULT 0 NOT NULL,
	"tokens_out" integer DEFAULT 0 NOT NULL,
	"cost_usd" numeric(10, 6) DEFAULT '0' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_memory" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text DEFAULT 'fact' NOT NULL,
	"content" text NOT NULL,
	"source" text DEFAULT 'owner' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"role" text NOT NULL,
	"content" text DEFAULT '' NOT NULL,
	"tool_calls" jsonb DEFAULT '[]'::jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tracking_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"type" text NOT NULL,
	"message_id" uuid,
	"lead_id" uuid,
	"campaign_id" uuid,
	"enrollment_id" uuid,
	"step" integer,
	"link_kind" text,
	"ua_class" text,
	"user_agent" text,
	"ip_hash" text,
	"classification" text DEFAULT 'unknown' NOT NULL,
	"demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "track_opens" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "track_clicks" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "kind" text DEFAULT 'test' NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "lead_id" uuid;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "campaign_id" uuid;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "step" integer;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "track_opens" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "track_clicks" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "read_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "owner_profile" ADD COLUMN "settings" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_approvals" ADD CONSTRAINT "agent_approvals_conversation_id_agent_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."agent_conversations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_messages" ADD CONSTRAINT "agent_messages_conversation_id_agent_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."agent_conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tracking_events" ADD CONSTRAINT "tracking_events_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tracking_events" ADD CONSTRAINT "tracking_events_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tracking_events" ADD CONSTRAINT "tracking_events_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tracking_events" ADD CONSTRAINT "tracking_events_enrollment_id_enrollments_id_fk" FOREIGN KEY ("enrollment_id") REFERENCES "public"."enrollments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_approvals_status_idx" ON "agent_approvals" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "agent_messages_conv_idx" ON "agent_messages" USING btree ("conversation_id","created_at");--> statement-breakpoint
CREATE INDEX "tracking_type_idx" ON "tracking_events" USING btree ("type","created_at");--> statement-breakpoint
CREATE INDEX "tracking_message_idx" ON "tracking_events" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "tracking_campaign_idx" ON "tracking_events" USING btree ("campaign_id");--> statement-breakpoint
CREATE INDEX "tracking_lead_idx" ON "tracking_events" USING btree ("lead_id");--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "messages_kind_idx" ON "messages" USING btree ("kind","created_at");--> statement-breakpoint
-- Backfill messages.kind from what the sender actually recorded. Order
-- matters: inbound and booking mail first, then sequence steps from the
-- idempotency key, then enrollment/draft sends. Anything unprovable stays
-- 'test' (the column default) rather than being guessed into cold stats.
UPDATE "messages" SET "kind" = 'reply' WHERE "direction" = 'inbound';--> statement-breakpoint
UPDATE "messages" SET "kind" = 'booking' WHERE "direction" = 'outbound' AND ("idempotency_key" LIKE 'reminder-%' OR "subject" LIKE 'Booked:%' OR "subject" LIKE 'Reminder:%');--> statement-breakpoint
UPDATE "messages" SET "kind" = 'followup', "step" = substring("idempotency_key" FROM 'step([2-9])')::int WHERE "direction" = 'outbound' AND "kind" = 'test' AND "idempotency_key" ~ '(^|[-_:])step[2-9]($|[-_:])';--> statement-breakpoint
UPDATE "messages" SET "kind" = 'cold', "step" = 1 WHERE "direction" = 'outbound' AND "kind" = 'test' AND "idempotency_key" ~ '(^|[-_:])step1($|[-_:])';--> statement-breakpoint
UPDATE "messages" SET "kind" = 'cold' WHERE "direction" = 'outbound' AND "kind" = 'test' AND ("enrollment_id" IS NOT NULL OR "idempotency_key" LIKE 'draft-%' OR "idempotency_key" LIKE 'autopilot-%');--> statement-breakpoint
UPDATE "messages" m SET "campaign_id" = e."campaign_id", "lead_id" = e."lead_id" FROM "enrollments" e WHERE m."enrollment_id" = e."id" AND m."campaign_id" IS NULL;--> statement-breakpoint
UPDATE "messages" m SET "lead_id" = t."lead_id" FROM "threads" t WHERE m."thread_id" = t."id" AND m."lead_id" IS NULL AND t."lead_id" IS NOT NULL;
