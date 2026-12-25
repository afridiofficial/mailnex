ALTER TABLE "automation_actions" ADD COLUMN "undone_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "enrollments" ADD COLUMN "lane" text DEFAULT 'normal' NOT NULL;--> statement-breakpoint
ALTER TABLE "enrollments" ADD COLUMN "last_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "timezone" text;--> statement-breakpoint
ALTER TABLE "mailboxes" ADD COLUMN "health_score" integer;--> statement-breakpoint
ALTER TABLE "mailboxes" ADD COLUMN "rested_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mailboxes" ADD COLUMN "imap_state" jsonb DEFAULT '{}'::jsonb;--> statement-breakpoint
ALTER TABLE "mailboxes" ADD COLUMN "last_sync_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "bookings_confirmed_start_unique" ON "bookings" USING btree ("starts_at") WHERE "bookings"."status" = 'confirmed';