CREATE TABLE "skill_builder_files" (
	"company_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"path" text NOT NULL,
	"content" "bytea" NOT NULL,
	"size" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "skill_builder_files_pk" PRIMARY KEY("company_id","session_id","path"),
	CONSTRAINT "skill_builder_files_size" CHECK ("skill_builder_files"."size" >= 0)
);
--> statement-breakpoint
CREATE TABLE "skill_builder_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"mode" text NOT NULL,
	"skill_id" uuid,
	"base_version_id" uuid,
	"base_revision" integer,
	"skill_md" text NOT NULL,
	"draft_revision" integer DEFAULT 0 NOT NULL,
	"question_round" smallint DEFAULT 0 NOT NULL,
	"write_now" boolean DEFAULT false NOT NULL,
	"started" boolean DEFAULT false NOT NULL,
	"transcript" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"assistant" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"test_data" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"trials" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"spent_vnd" bigint DEFAULT 0 NOT NULL,
	"trial_count" integer DEFAULT 0 NOT NULL,
	"busy_token" uuid,
	"busy_since" timestamp with time zone,
	"busy_until" timestamp with time zone,
	"last_active_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "skill_builder_sessions_company_id_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "skill_builder_sessions_mode_shape" CHECK (("skill_builder_sessions"."mode" = 'create' AND "skill_builder_sessions"."skill_id" IS NULL AND "skill_builder_sessions"."base_version_id" IS NULL AND "skill_builder_sessions"."base_revision" IS NULL)
        OR ("skill_builder_sessions"."mode" = 'edit' AND "skill_builder_sessions"."skill_id" IS NOT NULL AND "skill_builder_sessions"."base_version_id" IS NOT NULL AND "skill_builder_sessions"."base_revision" IS NOT NULL)),
	CONSTRAINT "skill_builder_sessions_question_round" CHECK ("skill_builder_sessions"."question_round" BETWEEN 0 AND 3),
	CONSTRAINT "skill_builder_sessions_trial_count" CHECK ("skill_builder_sessions"."trial_count" >= 0),
	CONSTRAINT "skill_builder_sessions_spent" CHECK ("skill_builder_sessions"."spent_vnd" >= 0),
	CONSTRAINT "skill_builder_sessions_revision" CHECK ("skill_builder_sessions"."draft_revision" >= 0)
);
--> statement-breakpoint
CREATE TABLE "skill_builder_usage" (
	"company_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"day" date NOT NULL,
	"spent_vnd" bigint DEFAULT 0 NOT NULL,
	"sessions" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "skill_builder_usage_pk" PRIMARY KEY("company_id","member_id","day"),
	CONSTRAINT "skill_builder_usage_spent" CHECK ("skill_builder_usage"."spent_vnd" >= 0),
	CONSTRAINT "skill_builder_usage_sessions" CHECK ("skill_builder_usage"."sessions" >= 0)
);
--> statement-breakpoint
ALTER TABLE "audit_events" ADD COLUMN "details" jsonb;--> statement-breakpoint
ALTER TABLE "skill_builder_files" ADD CONSTRAINT "skill_builder_files_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_builder_files" ADD CONSTRAINT "skill_builder_files_company_session_fk" FOREIGN KEY ("company_id","session_id") REFERENCES "public"."skill_builder_sessions"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_builder_sessions" ADD CONSTRAINT "skill_builder_sessions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_builder_sessions" ADD CONSTRAINT "skill_builder_sessions_company_member_fk" FOREIGN KEY ("company_id","member_id") REFERENCES "public"."members"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_builder_sessions" ADD CONSTRAINT "skill_builder_sessions_company_skill_fk" FOREIGN KEY ("company_id","skill_id") REFERENCES "public"."skills"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_builder_sessions" ADD CONSTRAINT "skill_builder_sessions_company_base_version_fk" FOREIGN KEY ("company_id","skill_id","base_version_id") REFERENCES "public"."skill_versions"("company_id","skill_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_builder_usage" ADD CONSTRAINT "skill_builder_usage_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_builder_usage" ADD CONSTRAINT "skill_builder_usage_company_member_fk" FOREIGN KEY ("company_id","member_id") REFERENCES "public"."members"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "skill_builder_sessions_member_uq" ON "skill_builder_sessions" USING btree ("company_id","member_id");--> statement-breakpoint
CREATE INDEX "skill_builder_sessions_last_active_idx" ON "skill_builder_sessions" USING btree ("last_active_at");--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_details_object" CHECK ("audit_events"."details" IS NULL OR jsonb_typeof("audit_events"."details") = 'object');--> statement-breakpoint
-- ── Tenancy (change add-skill-builder-vi D3) ─────────────────────────────────
ALTER TABLE "skill_builder_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "skill_builder_sessions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "skill_builder_sessions_tenant" ON "skill_builder_sessions"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
ALTER TABLE "skill_builder_files" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "skill_builder_files" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "skill_builder_files_tenant" ON "skill_builder_files"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
ALTER TABLE "skill_builder_usage" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "skill_builder_usage" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "skill_builder_usage_tenant" ON "skill_builder_usage"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
-- ── Grants (default privileges give dw_app SELECT, INSERT, UPDATE, DELETE) ───
-- Sessions and their files are deleted on save, discard and expiry (D3, D9b).
REVOKE TRUNCATE ON "skill_builder_sessions" FROM dw_app;--> statement-breakpoint
REVOKE TRUNCATE ON "skill_builder_files" FROM dw_app;--> statement-breakpoint
-- Usage outlives sessions (D7): only the 400-day cleanup below deletes it.
REVOKE DELETE, TRUNCATE ON "skill_builder_usage" FROM dw_app;--> statement-breakpoint
-- The two functions below run as dw_owner, which FORCE RLS also filters.
CREATE POLICY "skill_builder_sessions_owner_sweep" ON "skill_builder_sessions" FOR SELECT TO dw_owner USING (true);--> statement-breakpoint
CREATE POLICY "skill_builder_usage_owner_cleanup" ON "skill_builder_usage" FOR ALL TO dw_owner USING (true) WITH CHECK (true);--> statement-breakpoint
-- ── Sessions idle since `cutoff`, all companies: ids only (D3, D9b). ─────────
CREATE FUNCTION "app"."skill_builder_expired"(cutoff timestamptz, batch_limit integer)
  RETURNS TABLE (company_id uuid, session_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT s.company_id, s.id
      FROM public.skill_builder_sessions s
     WHERE s.last_active_at < cutoff
     ORDER BY s.last_active_at
     LIMIT batch_limit
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "app"."skill_builder_expired"(timestamptz, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "app"."skill_builder_expired"(timestamptz, integer) TO dw_app;--> statement-breakpoint
-- ── Usage rows older than 400 days, all companies (D3). ──────────────────────
CREATE FUNCTION "app"."skill_builder_usage_cleanup"(before date)
  RETURNS bigint
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_deleted bigint;
  BEGIN
    DELETE FROM public.skill_builder_usage WHERE day < before - 400;
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    RETURN v_deleted;
  END
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "app"."skill_builder_usage_cleanup"(date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "app"."skill_builder_usage_cleanup"(date) TO dw_app;
