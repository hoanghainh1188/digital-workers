CREATE TYPE "public"."morning_report_send_kind" AS ENUM('daily', 'test');--> statement-breakpoint
CREATE TYPE "public"."morning_report_send_status" AS ENUM('claimed', 'sent_telegram', 'sent_email', 'empty', 'failed');--> statement-breakpoint
CREATE TABLE "morning_report_sends" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"kind" "morning_report_send_kind" NOT NULL,
	"status" "morning_report_send_status" DEFAULT 'claimed' NOT NULL,
	"report_date" date NOT NULL,
	"worker_channel_id" uuid,
	"chat_id" text,
	"message_id" text,
	"approval_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "morning_report_sends_telegram_shape" CHECK (("morning_report_sends"."message_id" IS NULL) OR ("morning_report_sends"."worker_channel_id" IS NOT NULL AND "morning_report_sends"."chat_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "morning_report_settings" (
	"company_id" uuid NOT NULL,
	"member_id" uuid PRIMARY KEY NOT NULL,
	"enabled" boolean NOT NULL,
	"send_minute" smallint NOT NULL,
	"days" text NOT NULL,
	"telegram_worker_channel_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "morning_report_settings_send_minute" CHECK ("morning_report_settings"."send_minute" BETWEEN 360 AND 600 AND "morning_report_settings"."send_minute" % 30 = 0),
	CONSTRAINT "morning_report_settings_days" CHECK ("morning_report_settings"."days" IN ('weekdays', 'mon_sat', 'daily'))
);
--> statement-breakpoint
CREATE TABLE "work_time_estimates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"worker_id" uuid NOT NULL,
	"skill_id" uuid,
	"minutes" smallint NOT NULL,
	"updated_by_member_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_time_estimates_minutes_range" CHECK ("work_time_estimates"."minutes" BETWEEN 1 AND 480)
);
--> statement-breakpoint
CREATE TABLE "worker_budget_warnings" (
	"company_id" uuid NOT NULL,
	"worker_id" uuid NOT NULL,
	"month" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "worker_budget_warnings_pk" PRIMARY KEY("company_id","worker_id","month"),
	CONSTRAINT "worker_budget_warnings_month_format" CHECK ("worker_budget_warnings"."month" ~ '^[0-9]{4}-[0-9]{2}$')
);
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "skill_id" uuid;--> statement-breakpoint
ALTER TABLE "morning_report_sends" ADD CONSTRAINT "morning_report_sends_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "morning_report_sends" ADD CONSTRAINT "morning_report_sends_company_member_fk" FOREIGN KEY ("company_id","member_id") REFERENCES "public"."members"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "morning_report_sends" ADD CONSTRAINT "morning_report_sends_company_channel_fk" FOREIGN KEY ("company_id","worker_channel_id") REFERENCES "public"."worker_channels"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "morning_report_settings" ADD CONSTRAINT "morning_report_settings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "morning_report_settings" ADD CONSTRAINT "morning_report_settings_company_member_fk" FOREIGN KEY ("company_id","member_id") REFERENCES "public"."members"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "morning_report_settings" ADD CONSTRAINT "morning_report_settings_company_channel_fk" FOREIGN KEY ("company_id","telegram_worker_channel_id") REFERENCES "public"."worker_channels"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_time_estimates" ADD CONSTRAINT "work_time_estimates_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_time_estimates" ADD CONSTRAINT "work_time_estimates_company_worker_fk" FOREIGN KEY ("company_id","worker_id") REFERENCES "public"."workers"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_time_estimates" ADD CONSTRAINT "work_time_estimates_company_skill_fk" FOREIGN KEY ("company_id","skill_id") REFERENCES "public"."skills"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_time_estimates" ADD CONSTRAINT "work_time_estimates_company_updated_by_fk" FOREIGN KEY ("company_id","updated_by_member_id") REFERENCES "public"."members"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worker_budget_warnings" ADD CONSTRAINT "worker_budget_warnings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worker_budget_warnings" ADD CONSTRAINT "worker_budget_warnings_company_worker_fk" FOREIGN KEY ("company_id","worker_id") REFERENCES "public"."workers"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "morning_report_sends_daily_uq" ON "morning_report_sends" USING btree ("company_id","member_id","report_date") WHERE "morning_report_sends"."kind" = 'daily';--> statement-breakpoint
CREATE INDEX "morning_report_sends_member_created_idx" ON "morning_report_sends" USING btree ("company_id","member_id","created_at");--> statement-breakpoint
CREATE INDEX "morning_report_sends_message_idx" ON "morning_report_sends" USING btree ("company_id","worker_channel_id","chat_id","message_id");--> statement-breakpoint
CREATE UNIQUE INDEX "work_time_estimates_skill_uq" ON "work_time_estimates" USING btree ("company_id","worker_id","skill_id") WHERE "work_time_estimates"."skill_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "work_time_estimates_default_uq" ON "work_time_estimates" USING btree ("company_id","worker_id") WHERE "work_time_estimates"."skill_id" IS NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_company_skill_fk" FOREIGN KEY ("company_id","skill_id") REFERENCES "public"."skills"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tasks_company_finished_idx" ON "tasks" USING btree ("company_id","finished_at") WHERE "tasks"."finished_at" IS NOT NULL;--> statement-breakpoint
-- ── Tenancy (change add-payroll-and-morning-report D10) ─────────────────────
ALTER TABLE "work_time_estimates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "work_time_estimates" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "work_time_estimates_tenant" ON "work_time_estimates"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
ALTER TABLE "worker_budget_warnings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "worker_budget_warnings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "worker_budget_warnings_tenant" ON "worker_budget_warnings"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
ALTER TABLE "morning_report_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "morning_report_settings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "morning_report_settings_tenant" ON "morning_report_settings"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
ALTER TABLE "morning_report_sends" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "morning_report_sends" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "morning_report_sends_tenant" ON "morning_report_sends"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
-- ── Grants (default privileges give dw_app SELECT, INSERT, UPDATE, DELETE) ───
-- A warning row is claimed once a month, never changed (D4).
REVOKE UPDATE, DELETE, TRUNCATE ON "worker_budget_warnings" FROM dw_app;--> statement-breakpoint
-- Sends are claimed, then their status updated; old rows go through the cleanup (D11).
REVOKE DELETE, TRUNCATE ON "morning_report_sends" FROM dw_app;--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON "morning_report_settings" FROM dw_app;--> statement-breakpoint
REVOKE TRUNCATE ON "work_time_estimates" FROM dw_app;--> statement-breakpoint
-- ── Companies with someone who may get a morning report (D5): ids only. ──────
CREATE FUNCTION "app"."morning_report_companies"()
  RETURNS TABLE (company_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT DISTINCT m.company_id
      FROM public.members m
     WHERE m.status = 'active' AND m.role IN ('owner', 'admin', 'manager')
     ORDER BY m.company_id
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "app"."morning_report_companies"() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "app"."morning_report_companies"() TO dw_app;--> statement-breakpoint
-- ── Sends older than 400 days, of the transaction's company only (D11). ──────
CREATE POLICY "morning_report_sends_owner_cleanup" ON "morning_report_sends" FOR ALL TO dw_owner USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE FUNCTION "app"."morning_report_cleanup"()
  RETURNS bigint
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_deleted bigint;
  BEGIN
    DELETE FROM public.morning_report_sends
     WHERE company_id = app.current_company_id()
       AND created_at < now() - interval '400 days';
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    RETURN v_deleted;
  END
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "app"."morning_report_cleanup"() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "app"."morning_report_cleanup"() TO dw_app;
