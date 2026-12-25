CREATE TABLE "offer_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"offer_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"snapshot" jsonb NOT NULL,
	"change_note" text,
	"actor" text DEFAULT 'owner' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "offer_version" integer;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "offer_snapshot" jsonb;--> statement-breakpoint
ALTER TABLE "care_plans" ADD COLUMN "offer_id" uuid;--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "offer_id" uuid;--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "offer_version" integer;--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "offer_snapshot" jsonb;--> statement-breakpoint
ALTER TABLE "meeting_types" ADD COLUMN "offer_id" uuid;--> statement-breakpoint
ALTER TABLE "meeting_types" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "slug" text;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "status" text DEFAULT 'draft' NOT NULL;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "kind" text DEFAULT 'primary' NOT NULL;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "is_default" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "confirmed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "tagline" text;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "niche" text;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "platform" text;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "tags" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "price_amount_cents" integer;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "currency" text DEFAULT 'USD' NOT NULL;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "billing_type" text DEFAULT 'fixed' NOT NULL;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "timeline_days" integer;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "timeline_text" text;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "deliverables" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "exclusions" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "guarantee" text;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "terms" text;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "payment_terms" text;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "cta" text;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "proof_links" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "upsell_offer_id" uuid;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "downsell_offer_id" uuid;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "care_plan_offer_id" uuid;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "capacity_slots_per_month" integer;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "valid_from" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "valid_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "sequence_angles" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "booking_headline" text;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "booking_sub" text;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "booking_copy" text;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "proposal_intro" text;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "price_visibility" text DEFAULT 'after_reply_or_call' NOT NULL;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "proposals" ADD COLUMN "offer_version" integer;--> statement-breakpoint
ALTER TABLE "proposals" ADD COLUMN "offer_snapshot" jsonb;--> statement-breakpoint
ALTER TABLE "offer_versions" ADD CONSTRAINT "offer_versions_offer_id_offers_id_fk" FOREIGN KEY ("offer_id") REFERENCES "public"."offers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "offer_version_unique" ON "offer_versions" USING btree ("offer_id","version");--> statement-breakpoint
CREATE INDEX "offer_versions_offer_idx" ON "offer_versions" USING btree ("offer_id","version");--> statement-breakpoint
ALTER TABLE "care_plans" ADD CONSTRAINT "care_plans_offer_id_offers_id_fk" FOREIGN KEY ("offer_id") REFERENCES "public"."offers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_offer_id_offers_id_fk" FOREIGN KEY ("offer_id") REFERENCES "public"."offers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_types" ADD CONSTRAINT "meeting_types_offer_id_offers_id_fk" FOREIGN KEY ("offer_id") REFERENCES "public"."offers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "offers_status_idx" ON "offers" USING btree ("status","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "offers_one_default" ON "offers" USING btree ("is_default") WHERE "offers"."is_default" = true;--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_slug_unique" UNIQUE("slug");--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_upsell_fk" FOREIGN KEY ("upsell_offer_id") REFERENCES "public"."offers"("id") ON DELETE set null;--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_downsell_fk" FOREIGN KEY ("downsell_offer_id") REFERENCES "public"."offers"("id") ON DELETE set null;--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_care_plan_fk" FOREIGN KEY ("care_plan_offer_id") REFERENCES "public"."offers"("id") ON DELETE set null;--> statement-breakpoint
-- Backfill mirrors for pre-Stage-1 rows (approved-sheet adoption itself runs
-- idempotently in ensureApprovedOffers(), called by migrate + API boot, so
-- legacy rows keep their ids and campaign links).
UPDATE "offers" SET "is_default" = COALESCE("is_primary", false),
  "confirmed" = NOT COALESCE("editable_draft", true),
  "status" = CASE WHEN COALESCE("editable_draft", true) THEN 'draft' ELSE 'active' END;--> statement-breakpoint
UPDATE "campaigns" c SET "offer_version" = o."version",
  "offer_snapshot" = to_jsonb(o) - 'created_at' - 'updated_at' || jsonb_build_object('offerId', o."id", 'backfilledAt', now())
  FROM "offers" o WHERE c."offer_id" = o."id" AND c."offer_snapshot" IS NULL;--> statement-breakpoint
UPDATE "proposals" p SET "offer_version" = o."version",
  "offer_snapshot" = to_jsonb(o) - 'created_at' - 'updated_at' || jsonb_build_object('offerId', o."id", 'backfilledAt', now())
  FROM "offers" o WHERE p."offer_id" = o."id" AND p."offer_snapshot" IS NULL;
