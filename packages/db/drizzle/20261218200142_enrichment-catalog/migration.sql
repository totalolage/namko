CREATE TABLE "ai_usage_ledger" (
	"id" text PRIMARY KEY,
	"month" text NOT NULL,
	"job_id" text,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"operation" text NOT NULL,
	"cost_microusd" bigint NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "usage_month" CHECK ("month" ~ '^[0-9]{4}-[0-9]{2}$'),
	CONSTRAINT "usage_provider" CHECK ("provider" in ('openai', 'gemini')),
	CONSTRAINT "usage_nonnegative" CHECK ("cost_microusd" >= 0)
);
--> statement-breakpoint
CREATE TABLE "asset_variant" (
	"concept_id" text,
	"variant" text,
	"sha256" text,
	"content_type" text,
	"width" integer,
	"height" integer,
	"size" integer,
	"status" text DEFAULT 'pending' NOT NULL,
	"provider" text,
	"prompt_version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "asset_variant_pkey" PRIMARY KEY("concept_id","variant"),
	CONSTRAINT "asset_variant_name" CHECK ("variant" in ('profile', 'hero', 'icon', 'texture')),
	CONSTRAINT "asset_variant_status" CHECK ("status" in ('pending', 'ready', 'failed')),
	CONSTRAINT "asset_variant_sha256" CHECK ("sha256" is null OR "sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "asset_variant_ready_fields" CHECK ("status" <> 'ready' OR ("sha256" is not null AND "content_type" is not null AND "width" > 0 AND "height" > 0 AND "size" > 0))
);
--> statement-breakpoint
CREATE TABLE "concept_alias" (
	"normalized_key" text PRIMARY KEY,
	"concept_id" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "enrichment_cursor" (
	"singleton" boolean PRIMARY KEY DEFAULT true,
	"last_seq" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "one_enrichment_cursor" CHECK ("singleton"),
	CONSTRAINT "nonnegative_cursor" CHECK ("last_seq" >= 0)
);
--> statement-breakpoint
CREATE TABLE "enrichment_job" (
	"id" text PRIMARY KEY,
	"kind" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"entity_kind" text,
	"entity_id" text,
	"concept_id" text,
	"payload" jsonb DEFAULT '{}' NOT NULL,
	"priority" integer DEFAULT 50 NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"not_before" timestamp DEFAULT now() NOT NULL,
	"last_error" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "job_kind" CHECK ("kind" in ('analyze', 'concept_assets', 'backfill_locale')),
	CONSTRAINT "job_status" CHECK ("status" in ('pending', 'running', 'done', 'failed', 'paused_budget')),
	CONSTRAINT "job_entity_kind" CHECK ("entity_kind" is null OR "entity_kind" in ('ingredient', 'recipe'))
);
--> statement-breakpoint
CREATE TABLE "entity_translation" (
	"entity_kind" text,
	"entity_id" text,
	"locale" text,
	"source_hash" text NOT NULL,
	"source_text" text DEFAULT '' NOT NULL,
	"text" text NOT NULL,
	"source" text DEFAULT 'auto' NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "entity_translation_pkey" PRIMARY KEY("entity_kind","entity_id","locale"),
	CONSTRAINT "translation_kind" CHECK ("entity_kind" in ('ingredient', 'recipe')),
	CONSTRAINT "translation_source" CHECK ("source" in ('input', 'auto')),
	CONSTRAINT "translation_nonempty" CHECK (length(trim("locale")) > 0 AND length(trim("text")) > 0)
);
--> statement-breakpoint
CREATE TABLE "entity_visual" (
	"entity_kind" text,
	"entity_id" text,
	"concept_id" text NOT NULL,
	"source" text DEFAULT 'auto' NOT NULL,
	"input_fingerprint" text NOT NULL,
	"instructions" text,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "entity_visual_pkey" PRIMARY KEY("entity_kind","entity_id"),
	CONSTRAINT "entity_visual_kind" CHECK ("entity_kind" in ('ingredient', 'recipe')),
	CONSTRAINT "entity_visual_source" CHECK ("source" in ('auto', 'manual'))
);
--> statement-breakpoint
CREATE TABLE "household_ai_settings" (
	"singleton" boolean PRIMARY KEY DEFAULT true,
	"enabled" boolean DEFAULT true NOT NULL,
	"gemini_fallback" boolean DEFAULT true NOT NULL,
	"monthly_cap_microusd" bigint DEFAULT 10000000 NOT NULL,
	"locales" jsonb DEFAULT '["cs","uk"]' NOT NULL,
	"revision" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "one_ai_settings" CHECK ("singleton"),
	CONSTRAINT "nonnegative_cap" CHECK ("monthly_cap_microusd" >= 0),
	CONSTRAINT "nonempty_locales" CHECK (jsonb_typeof("locales") = 'array' AND jsonb_array_length("locales") > 0)
);
--> statement-breakpoint
CREATE TABLE "visual_concept" (
	"id" text PRIMARY KEY,
	"kind" text NOT NULL,
	"slug" text NOT NULL,
	"canonical_subject" text NOT NULL,
	"visual_brief" text NOT NULL,
	"style_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "concept_kind" CHECK ("kind" in ('ingredient', 'recipe')),
	CONSTRAINT "concept_slug_nonempty" CHECK (length(trim("slug")) > 0)
);
--> statement-breakpoint
CREATE INDEX "ai_usage_ledger_month" ON "ai_usage_ledger" ("month");--> statement-breakpoint
CREATE INDEX "concept_alias_concept" ON "concept_alias" ("concept_id");--> statement-breakpoint
CREATE UNIQUE INDEX "enrichment_job_active_dedupe" ON "enrichment_job" ("dedupe_key") WHERE "status" in ('pending', 'running', 'paused_budget');--> statement-breakpoint
CREATE INDEX "enrichment_job_claim" ON "enrichment_job" ("status","priority","not_before");--> statement-breakpoint
CREATE INDEX "entity_visual_concept" ON "entity_visual" ("concept_id");--> statement-breakpoint
CREATE UNIQUE INDEX "visual_concept_kind_slug" ON "visual_concept" ("kind","slug");--> statement-breakpoint
ALTER TABLE "asset_variant" ADD CONSTRAINT "asset_variant_concept_id_visual_concept_id_fkey" FOREIGN KEY ("concept_id") REFERENCES "visual_concept"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "concept_alias" ADD CONSTRAINT "concept_alias_concept_id_visual_concept_id_fkey" FOREIGN KEY ("concept_id") REFERENCES "visual_concept"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "enrichment_job" ADD CONSTRAINT "enrichment_job_concept_id_visual_concept_id_fkey" FOREIGN KEY ("concept_id") REFERENCES "visual_concept"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "entity_visual" ADD CONSTRAINT "entity_visual_concept_id_visual_concept_id_fkey" FOREIGN KEY ("concept_id") REFERENCES "visual_concept"("id") ON DELETE CASCADE;