CREATE TYPE "public"."schedule_destination" AS ENUM('web', 'telegram_dm', 'group');--> statement-breakpoint
CREATE TYPE "public"."schedule_repeat" AS ENUM('daily', 'weekly', 'monthly');--> statement-breakpoint
CREATE TYPE "public"."schedule_run_outcome" AS ENUM('task', 'skipped', 'failed');--> statement-breakpoint
CREATE TABLE "schedule_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"schedule_id" uuid NOT NULL,
	"worker_id" uuid NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"outcome" "schedule_run_outcome" NOT NULL,
	"reason" text,
	"task_id" uuid,
	"notified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "schedule_runs_company_id_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "schedule_runs_schedule_due_unique" UNIQUE("schedule_id","due_at"),
	CONSTRAINT "schedule_runs_task_matches" CHECK (("schedule_runs"."outcome" = 'task') = ("schedule_runs"."task_id" IS NOT NULL)
        AND ("schedule_runs"."outcome" = 'task') = ("schedule_runs"."reason" IS NULL)),
	CONSTRAINT "schedule_runs_reason_known" CHECK ("schedule_runs"."reason" IS NULL OR "schedule_runs"."reason" IN ('late', 'worker_paused', 'previous_running', 'credit_exhausted', 'budget_exhausted', 'owner_no_access', 'destination_unavailable'))
);
--> statement-breakpoint
CREATE TABLE "worker_probation_reminders" (
	"company_id" uuid NOT NULL,
	"worker_id" uuid NOT NULL,
	"ends_on" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "worker_probation_reminders_pk" PRIMARY KEY("company_id","worker_id","ends_on")
);
--> statement-breakpoint
CREATE TABLE "worker_schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"worker_id" uuid NOT NULL,
	"repeat" "schedule_repeat" NOT NULL,
	"weekdays" smallint,
	"month_day" smallint,
	"minute_of_day" smallint NOT NULL,
	"instruction" text,
	"destination" "schedule_destination" NOT NULL,
	"chat_group_id" uuid,
	"owner_member_id" uuid NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"failure_streak" smallint DEFAULT 0 NOT NULL,
	"disabled_reason" text,
	"next_run_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "worker_schedules_company_id_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "worker_schedules_weekdays_matches" CHECK (("worker_schedules"."repeat" = 'weekly') = ("worker_schedules"."weekdays" IS NOT NULL)
        AND ("worker_schedules"."weekdays" IS NULL OR "worker_schedules"."weekdays" BETWEEN 1 AND 127)),
	CONSTRAINT "worker_schedules_month_day_matches" CHECK (("worker_schedules"."repeat" = 'monthly') = ("worker_schedules"."month_day" IS NOT NULL)
        AND ("worker_schedules"."month_day" IS NULL OR "worker_schedules"."month_day" BETWEEN 0 AND 28)),
	CONSTRAINT "worker_schedules_minute_step" CHECK ("worker_schedules"."minute_of_day" BETWEEN 0 AND 1425 AND "worker_schedules"."minute_of_day" % 15 = 0),
	CONSTRAINT "worker_schedules_instruction_kept" CHECK (("worker_schedules"."deleted_at" IS NULL) = ("worker_schedules"."instruction" IS NOT NULL)
        AND ("worker_schedules"."instruction" IS NULL OR char_length("worker_schedules"."instruction") BETWEEN 1 AND 2000)),
	CONSTRAINT "worker_schedules_group_matches" CHECK (("worker_schedules"."destination" = 'group') = ("worker_schedules"."chat_group_id" IS NOT NULL)),
	CONSTRAINT "worker_schedules_deleted_off" CHECK ("worker_schedules"."deleted_at" IS NULL OR NOT "worker_schedules"."enabled"),
	CONSTRAINT "worker_schedules_streak_non_negative" CHECK ("worker_schedules"."failure_streak" >= 0),
	CONSTRAINT "worker_schedules_disabled_reason_known" CHECK ("worker_schedules"."disabled_reason" IS NULL OR "worker_schedules"."disabled_reason" IN ('failures', 'owner_no_access'))
);
--> statement-breakpoint
ALTER TABLE "task_messages" ADD COLUMN "schedule_label" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "schedule_id" uuid;--> statement-breakpoint
ALTER TABLE "schedule_runs" ADD CONSTRAINT "schedule_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_runs" ADD CONSTRAINT "schedule_runs_company_schedule_fk" FOREIGN KEY ("company_id","schedule_id") REFERENCES "public"."worker_schedules"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_runs" ADD CONSTRAINT "schedule_runs_company_worker_fk" FOREIGN KEY ("company_id","worker_id") REFERENCES "public"."workers"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_runs" ADD CONSTRAINT "schedule_runs_company_task_fk" FOREIGN KEY ("company_id","task_id") REFERENCES "public"."tasks"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worker_probation_reminders" ADD CONSTRAINT "worker_probation_reminders_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worker_probation_reminders" ADD CONSTRAINT "worker_probation_reminders_company_worker_fk" FOREIGN KEY ("company_id","worker_id") REFERENCES "public"."workers"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worker_schedules" ADD CONSTRAINT "worker_schedules_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worker_schedules" ADD CONSTRAINT "worker_schedules_company_worker_fk" FOREIGN KEY ("company_id","worker_id") REFERENCES "public"."workers"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worker_schedules" ADD CONSTRAINT "worker_schedules_company_owner_fk" FOREIGN KEY ("company_id","owner_member_id") REFERENCES "public"."members"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worker_schedules" ADD CONSTRAINT "worker_schedules_company_group_fk" FOREIGN KEY ("company_id","chat_group_id") REFERENCES "public"."chat_groups"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "schedule_runs_worker_due_idx" ON "schedule_runs" USING btree ("company_id","worker_id","due_at");--> statement-breakpoint
CREATE INDEX "schedule_runs_task_idx" ON "schedule_runs" USING btree ("company_id","task_id");--> statement-breakpoint
CREATE INDEX "schedule_runs_created_idx" ON "schedule_runs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "worker_schedules_worker_idx" ON "worker_schedules" USING btree ("company_id","worker_id");--> statement-breakpoint
CREATE INDEX "worker_schedules_due_idx" ON "worker_schedules" USING btree ("next_run_at") WHERE "worker_schedules"."enabled" AND "worker_schedules"."deleted_at" IS NULL;--> statement-breakpoint
-- ── Hand-written part (change add-schedules). Additive only: the running release
-- ignores the new tables and NULL columns. ──
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_company_schedule_fk" FOREIGN KEY ("company_id","schedule_id") REFERENCES "public"."worker_schedules"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Retention scans by age across companies (design D11).
CREATE INDEX "task_messages_created_idx" ON "task_messages" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "audit_events_created_idx" ON "audit_events" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "tasks_company_schedule_idx" ON "tasks" USING btree ("company_id","schedule_id","created_at") WHERE "schedule_id" IS NOT NULL;--> statement-breakpoint
-- ── Tenant isolation ─────────────────────────────────────────────────────────
ALTER TABLE "worker_schedules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "worker_schedules" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "worker_schedules_tenant" ON "worker_schedules"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
ALTER TABLE "schedule_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "schedule_runs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "schedule_runs_tenant" ON "schedule_runs"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
ALTER TABLE "worker_probation_reminders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "worker_probation_reminders" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "worker_probation_reminders_tenant" ON "worker_probation_reminders"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
-- ── Grants (default privileges give dw_app SELECT, INSERT, UPDATE, DELETE) ───
-- Schedules are soft-deleted (design D9); runs are a log removed only by retention.
REVOKE DELETE, TRUNCATE ON "worker_schedules" FROM dw_app;--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON "schedule_runs" FROM dw_app;--> statement-breakpoint
-- DELETE stays: a reminder whose email failed releases its claim (claim → commit → send).
REVOKE UPDATE, TRUNCATE ON "worker_probation_reminders" FROM dw_app;--> statement-breakpoint
-- ── Cross-company sweeps (SECURITY DEFINER, run as dw_owner) ─────────────────
-- They return ids only: the runner then works inside withCompany(company_id).
CREATE POLICY "worker_schedules_owner_sweep" ON "worker_schedules" FOR SELECT TO dw_owner USING (true);--> statement-breakpoint
CREATE POLICY "workers_owner_sweep" ON "workers" FOR SELECT TO dw_owner USING (true);--> statement-breakpoint
CREATE POLICY "worker_probation_reminders_owner_sweep" ON "worker_probation_reminders" FOR SELECT TO dw_owner USING (true);--> statement-breakpoint
CREATE POLICY "task_messages_owner_retention" ON "task_messages" FOR DELETE TO dw_owner USING (true);--> statement-breakpoint
CREATE POLICY "audit_events_owner_retention_read" ON "audit_events" FOR SELECT TO dw_owner USING (true);--> statement-breakpoint
CREATE POLICY "audit_events_owner_retention" ON "audit_events" FOR DELETE TO dw_owner USING (true);--> statement-breakpoint
CREATE POLICY "schedule_runs_owner_retention_read" ON "schedule_runs" FOR SELECT TO dw_owner USING (true);--> statement-breakpoint
CREATE POLICY "schedule_runs_owner_retention" ON "schedule_runs" FOR DELETE TO dw_owner USING (true);--> statement-breakpoint
-- Live, enabled schedules due at or before `at` (design D2). Read-only: claiming is done
-- per schedule with a row lock and the unique (schedule_id, due_at).
CREATE FUNCTION "app"."schedules_due"("at" timestamptz, max_rows integer)
  RETURNS TABLE (company_id uuid, schedule_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT s.company_id, s.id
      FROM public.worker_schedules s
     WHERE s.enabled AND s.deleted_at IS NULL AND s.next_run_at <= "at"
     ORDER BY s.next_run_at
     LIMIT max_rows
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "app"."schedules_due"(timestamptz, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "app"."schedules_due"(timestamptz, integer) TO dw_app;--> statement-breakpoint
-- Workers on probation whose end date (Vietnam date) is before `today` and not yet
-- reminded for that end date (design D12, 0.2 #202).
CREATE FUNCTION "app"."probation_reminders_due"(today date)
  RETURNS TABLE (company_id uuid, worker_id uuid, ends_on date)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT w.company_id, w.id, w.probation_ends_on
      FROM public.workers w
     WHERE w.status = 'probation' AND w.probation_ends_on < today
       AND NOT EXISTS (
         SELECT 1 FROM public.worker_probation_reminders r
          WHERE r.company_id = w.company_id AND r.worker_id = w.id
            AND r.ends_on = w.probation_ends_on)
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "app"."probation_reminders_due"(date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "app"."probation_reminders_due"(date) TO dw_app;--> statement-breakpoint
-- Retention (design D11, 0.2 #203, #019, #046): deletes at most `batch_limit` rows of each
-- kind and returns the counts. One call = one transaction; the job calls it until 0.
-- dw_app still has no DELETE on audit_events.
CREATE FUNCTION "app"."retention_cleanup"(batch_limit integer)
  RETURNS TABLE (messages_deleted bigint, audit_deleted bigint, runs_deleted bigint)
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    DELETE FROM public.task_messages m
     WHERE m.id IN (SELECT x.id FROM public.task_messages x
                     WHERE x.created_at < now() - interval '90 days'
                     ORDER BY x.created_at LIMIT batch_limit);
    GET DIAGNOSTICS messages_deleted = ROW_COUNT;
    DELETE FROM public.audit_events e
     WHERE e.id IN (SELECT x.id FROM public.audit_events x
                     WHERE x.created_at < now() - interval '1 year'
                     ORDER BY x.created_at LIMIT batch_limit);
    GET DIAGNOSTICS audit_deleted = ROW_COUNT;
    DELETE FROM public.schedule_runs r
     WHERE r.id IN (SELECT x.id FROM public.schedule_runs x
                     WHERE x.created_at < now() - interval '1 year'
                     ORDER BY x.created_at LIMIT batch_limit);
    GET DIAGNOSTICS runs_deleted = ROW_COUNT;
    RETURN NEXT;
  END
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "app"."retention_cleanup"(integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "app"."retention_cleanup"(integer) TO dw_app;
