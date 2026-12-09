CREATE TABLE "sandbox_prices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" text NOT NULL,
	"usd_micros_per_hour" bigint NOT NULL,
	"min_seconds" integer NOT NULL,
	"effective_from" timestamp with time zone NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sandbox_prices_provider_effective_unique" UNIQUE("provider","effective_from"),
	CONSTRAINT "sandbox_prices_provider" CHECK ("sandbox_prices"."provider" IN ('anthropic', 'openai')),
	CONSTRAINT "sandbox_prices_non_negative" CHECK ("sandbox_prices"."usd_micros_per_hour" >= 0 AND "sandbox_prices"."min_seconds" >= 0)
);
--> statement-breakpoint
CREATE TABLE "review_script_views" (
	"company_id" uuid NOT NULL,
	"review_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"path" text NOT NULL,
	"scan_revision" integer NOT NULL,
	"viewed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "review_script_views_pk" PRIMARY KEY("company_id","review_id","member_id","path","scan_revision")
);
--> statement-breakpoint
CREATE TABLE "review_trial_files" (
	"company_id" uuid NOT NULL,
	"review_id" uuid NOT NULL,
	"filename" text NOT NULL,
	"media_type" text NOT NULL,
	"size" integer NOT NULL,
	"content" "bytea" NOT NULL,
	"uploaded_by_member_id" uuid NOT NULL,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "review_trial_files_pk" PRIMARY KEY("company_id","review_id","filename"),
	CONSTRAINT "review_trial_files_size" CHECK ("review_trial_files"."size" >= 0)
);
--> statement-breakpoint
CREATE TABLE "skill_run_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"direction" text NOT NULL,
	"filename" text NOT NULL,
	"media_type" text NOT NULL,
	"size" integer NOT NULL,
	"sha256" text NOT NULL,
	"content" "bytea",
	"purged_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "skill_run_files_company_id_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "skill_run_files_run_name_unique" UNIQUE("company_id","run_id","direction","filename"),
	CONSTRAINT "skill_run_files_direction" CHECK ("skill_run_files"."direction" IN ('in', 'out')),
	CONSTRAINT "skill_run_files_size" CHECK ("skill_run_files"."size" >= 0),
	CONSTRAINT "skill_run_files_purged" CHECK (("skill_run_files"."purged_at" IS NULL) = ("skill_run_files"."content" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "skill_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	"skill_version_id" uuid NOT NULL,
	"worker_id" uuid,
	"task_id" uuid,
	"review_id" uuid,
	"started_by_member_id" uuid,
	"script" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"error_code" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"scan_revision" integer,
	"charge_microvnd" bigint DEFAULT 0 NOT NULL,
	"log_tail" text,
	"provider" text DEFAULT 'anthropic' NOT NULL,
	"provider_refs" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"cleanup_pending" boolean DEFAULT false NOT NULL,
	"stop_requested" boolean DEFAULT false NOT NULL,
	CONSTRAINT "skill_runs_company_id_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "skill_runs_status" CHECK ("skill_runs"."status" IN ('running', 'succeeded', 'timed_out', 'stopped', 'output_too_large', 'failed')),
	CONSTRAINT "skill_runs_owner_shape" CHECK (("skill_runs"."task_id" IS NOT NULL AND "skill_runs"."worker_id" IS NOT NULL AND "skill_runs"."review_id" IS NULL AND "skill_runs"."started_by_member_id" IS NULL AND "skill_runs"."scan_revision" IS NULL)
        OR ("skill_runs"."task_id" IS NULL AND "skill_runs"."review_id" IS NOT NULL AND "skill_runs"."started_by_member_id" IS NOT NULL AND "skill_runs"."scan_revision" IS NOT NULL)),
	CONSTRAINT "skill_runs_ended" CHECK (("skill_runs"."status" = 'running') = ("skill_runs"."ended_at" IS NULL)),
	CONSTRAINT "skill_runs_charge" CHECK ("skill_runs"."charge_microvnd" >= 0),
	CONSTRAINT "skill_runs_log_tail_length" CHECK ("skill_runs"."log_tail" IS NULL OR octet_length("skill_runs"."log_tail") <= 4096)
);
--> statement-breakpoint
ALTER TABLE "cost_entries" ALTER COLUMN "price_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "cost_entries" ADD COLUMN "kind" text DEFAULT 'model' NOT NULL;--> statement-breakpoint
ALTER TABLE "cost_entries" ADD COLUMN "sandbox_price_id" uuid;--> statement-breakpoint
ALTER TABLE "cost_entries" ADD COLUMN "sandbox_seconds" integer;--> statement-breakpoint
ALTER TABLE "skill_versions" ADD COLUMN "script_reviewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "skill_versions" ADD COLUMN "script_review_id" uuid;--> statement-breakpoint
ALTER TABLE "review_script_views" ADD CONSTRAINT "review_script_views_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_script_views" ADD CONSTRAINT "review_script_views_company_review_fk" FOREIGN KEY ("company_id","review_id") REFERENCES "public"."reviews"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_script_views" ADD CONSTRAINT "review_script_views_company_member_fk" FOREIGN KEY ("company_id","member_id") REFERENCES "public"."members"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_trial_files" ADD CONSTRAINT "review_trial_files_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_trial_files" ADD CONSTRAINT "review_trial_files_company_review_fk" FOREIGN KEY ("company_id","review_id") REFERENCES "public"."reviews"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_trial_files" ADD CONSTRAINT "review_trial_files_company_member_fk" FOREIGN KEY ("company_id","uploaded_by_member_id") REFERENCES "public"."members"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_run_files" ADD CONSTRAINT "skill_run_files_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_run_files" ADD CONSTRAINT "skill_run_files_company_run_fk" FOREIGN KEY ("company_id","run_id") REFERENCES "public"."skill_runs"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_runs" ADD CONSTRAINT "skill_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_runs" ADD CONSTRAINT "skill_runs_company_version_fk" FOREIGN KEY ("company_id","skill_id","skill_version_id") REFERENCES "public"."skill_versions"("company_id","skill_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_runs" ADD CONSTRAINT "skill_runs_company_skill_fk" FOREIGN KEY ("company_id","skill_id") REFERENCES "public"."skills"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_runs" ADD CONSTRAINT "skill_runs_company_worker_fk" FOREIGN KEY ("company_id","worker_id") REFERENCES "public"."workers"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_runs" ADD CONSTRAINT "skill_runs_company_task_fk" FOREIGN KEY ("company_id","task_id") REFERENCES "public"."tasks"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_runs" ADD CONSTRAINT "skill_runs_company_review_fk" FOREIGN KEY ("company_id","review_id") REFERENCES "public"."reviews"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_runs" ADD CONSTRAINT "skill_runs_company_started_by_fk" FOREIGN KEY ("company_id","started_by_member_id") REFERENCES "public"."members"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "review_trial_files_uploaded_idx" ON "review_trial_files" USING btree ("uploaded_at");--> statement-breakpoint
CREATE INDEX "skill_run_files_created_idx" ON "skill_run_files" USING btree ("created_at") WHERE "skill_run_files"."content" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "skill_runs_one_running_trial_uq" ON "skill_runs" USING btree ("company_id","review_id") WHERE "skill_runs"."status" = 'running' AND "skill_runs"."review_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "skill_runs_task_idx" ON "skill_runs" USING btree ("company_id","task_id");--> statement-breakpoint
CREATE INDEX "skill_runs_review_idx" ON "skill_runs" USING btree ("company_id","review_id","started_at");--> statement-breakpoint
CREATE INDEX "skill_runs_cleanup_idx" ON "skill_runs" USING btree ("started_at") WHERE "skill_runs"."cleanup_pending" OR "skill_runs"."status" = 'running';--> statement-breakpoint
ALTER TABLE "cost_entries" ADD CONSTRAINT "cost_entries_sandbox_price_id_sandbox_prices_id_fk" FOREIGN KEY ("sandbox_price_id") REFERENCES "public"."sandbox_prices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_entries" ADD CONSTRAINT "cost_entries_kind_shape" CHECK (("cost_entries"."kind" = 'model' AND "cost_entries"."price_id" IS NOT NULL AND "cost_entries"."sandbox_price_id" IS NULL AND "cost_entries"."sandbox_seconds" IS NULL)
        OR ("cost_entries"."kind" = 'sandbox' AND "cost_entries"."price_id" IS NULL AND "cost_entries"."sandbox_price_id" IS NOT NULL AND "cost_entries"."sandbox_seconds" IS NOT NULL AND "cost_entries"."sandbox_seconds" > 0
            AND "cost_entries"."input_tokens" = 0 AND "cost_entries"."output_tokens" = 0 AND "cost_entries"."cache_read_tokens" = 0 AND "cost_entries"."cache_write_tokens" = 0));--> statement-breakpoint
-- A version's script review points at the Review that approved it (D6).
ALTER TABLE "skill_versions" ADD CONSTRAINT "skill_versions_company_script_review_fk" FOREIGN KEY ("company_id","script_review_id") REFERENCES "public"."reviews"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_versions" ADD CONSTRAINT "skill_versions_script_reviewed_shape" CHECK (("skill_versions"."script_reviewed_at" IS NULL) = ("skill_versions"."script_review_id" IS NULL));--> statement-breakpoint
-- ── Seed: Anthropic code execution, $0.05 / hour, 5-minute minimum (0.2 #291) ─
INSERT INTO "sandbox_prices" ("provider", "usd_micros_per_hour", "min_seconds", "effective_from")
  VALUES ('anthropic', 50000, 300, '2025-01-01T00:00:00Z');--> statement-breakpoint
-- ── Tenancy (change add-skill-scripts D6) ────────────────────────────────────
ALTER TABLE "skill_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "skill_runs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "skill_runs_tenant" ON "skill_runs"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
ALTER TABLE "skill_run_files" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "skill_run_files" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "skill_run_files_tenant" ON "skill_run_files"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
ALTER TABLE "review_script_views" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "review_script_views" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "review_script_views_tenant" ON "review_script_views"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
ALTER TABLE "review_trial_files" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "review_trial_files" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "review_trial_files_tenant" ON "review_trial_files"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
-- ── Grants (default privileges give dw_app SELECT, INSERT, UPDATE, DELETE) ───
-- Price history is append-only like model_prices.
REVOKE UPDATE, DELETE, TRUNCATE ON "sandbox_prices" FROM dw_app;--> statement-breakpoint
-- A run is a record: updated while running and when purged, never deleted.
REVOKE DELETE, TRUNCATE ON "skill_runs" FROM dw_app;--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON "skill_run_files" FROM dw_app;--> statement-breakpoint
REVOKE UPDATE, TRUNCATE ON "review_script_views" FROM dw_app;--> statement-breakpoint
REVOKE TRUNCATE ON "review_trial_files" FROM dw_app;--> statement-breakpoint
CREATE POLICY "skill_runs_owner_sweep" ON "skill_runs" FOR SELECT TO dw_owner USING (true);--> statement-breakpoint
-- ── Runs still 'running' since `cutoff`, all companies: ids only (D9). ───────
CREATE FUNCTION "app"."skill_runs_stale"(cutoff timestamptz, batch_limit integer)
  RETURNS TABLE (company_id uuid, run_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT r.company_id, r.id
      FROM public.skill_runs r
     WHERE r.status = 'running' AND r.started_at < cutoff
     ORDER BY r.started_at
     LIMIT batch_limit
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "app"."skill_runs_stale"(timestamptz, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "app"."skill_runs_stale"(timestamptz, integer) TO dw_app;
