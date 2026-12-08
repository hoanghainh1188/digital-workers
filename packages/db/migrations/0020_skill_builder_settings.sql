CREATE TABLE "platform_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"skill_builder_provider" text,
	"skill_builder_model" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_settings_single_row" CHECK ("platform_settings"."id" = 1),
	CONSTRAINT "platform_settings_skill_builder_model" CHECK (("platform_settings"."skill_builder_provider" IS NULL AND "platform_settings"."skill_builder_model" IS NULL) OR ("platform_settings"."skill_builder_provider" IN ('anthropic', 'openai') AND char_length("platform_settings"."skill_builder_model") BETWEEN 1 AND 100))
);
--> statement-breakpoint
-- ── One seeded row, only updated (change add-skill-builder-vi D8) ─────────────
-- Platform-level like model_prices: no company_id, no RLS. The api changes it only
-- behind the platform guard, with a platform_audit_events row.
INSERT INTO "platform_settings" ("id") VALUES (1);--> statement-breakpoint
REVOKE INSERT, DELETE, TRUNCATE ON "platform_settings" FROM dw_app;
