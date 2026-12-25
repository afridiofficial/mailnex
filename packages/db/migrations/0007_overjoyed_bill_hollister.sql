CREATE TABLE "alert_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rule_id" text NOT NULL,
	"fingerprint" text NOT NULL,
	"severity" text DEFAULT 'warning' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"title" text NOT NULL,
	"message" text NOT NULL,
	"runbook" text,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"channels" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"occurrences" integer DEFAULT 1 NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_notified_at" timestamp with time zone,
	"acknowledged_at" timestamp with time zone,
	"acknowledged_by" text,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "metrics_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"taken_at" timestamp with time zone DEFAULT now() NOT NULL,
	"source" text DEFAULT 'worker' NOT NULL,
	"demo" boolean DEFAULT true NOT NULL,
	"db_ok" boolean DEFAULT false NOT NULL,
	"redis_ok" boolean DEFAULT false NOT NULL,
	"worker_heartbeat_age_seconds" integer,
	"disk_used_percent" real,
	"disk_free_bytes" bigint,
	"memory_used_percent" real,
	"memory_total_bytes" bigint,
	"process_rss_bytes" bigint,
	"db_bytes" bigint,
	"queues" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"queue_waiting_total" integer,
	"dead_letters_24h" integer,
	"outbox_pending" integer,
	"errors_1h" integer,
	"errors_24h" integer,
	"cold_sent_24h" integer,
	"active_alerts" integer,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ops_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"requested_by" text DEFAULT 'owner' NOT NULL,
	"note" text,
	"result" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"completed_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "alert_active_fingerprint_unique" ON "alert_events" USING btree ("fingerprint") WHERE "alert_events"."status" = 'active';--> statement-breakpoint
CREATE INDEX "alert_events_status_idx" ON "alert_events" USING btree ("status","last_seen_at");--> statement-breakpoint
CREATE INDEX "alert_events_rule_idx" ON "alert_events" USING btree ("rule_id","created_at");--> statement-breakpoint
CREATE INDEX "metrics_snapshots_taken_idx" ON "metrics_snapshots" USING btree ("taken_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ops_jobs_open_kind_unique" ON "ops_jobs" USING btree ("kind") WHERE "ops_jobs"."status" in ('queued','running');--> statement-breakpoint
CREATE INDEX "ops_jobs_created_idx" ON "ops_jobs" USING btree ("created_at");--> statement-breakpoint
-- Wave 8 ops read paths (manual, like the 0001 append-only triggers): the
-- overview/snapshot queries count recent rows only, so give them indexes
-- instead of sequential scans as the demo history grows into pilot history.
CREATE INDEX IF NOT EXISTS "dead_letters_created_idx" ON "dead_letters" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "outbox_pending_idx" ON "outbox" USING btree ("created_at") WHERE "dispatched_at" IS NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "messages_created_idx" ON "messages" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "events_created_idx" ON "events" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "auto_actions_created_idx" ON "automation_actions" USING btree ("created_at");
