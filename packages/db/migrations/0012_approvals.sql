CREATE TYPE "public"."approval_decision" AS ENUM('approved', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."approval_notice_kind" AS ENUM('notify', 'remind');--> statement-breakpoint
CREATE TYPE "public"."approval_notice_via" AS ENUM('telegram', 'email', 'web_card', 'group');--> statement-breakpoint
CREATE TYPE "public"."approval_status" AS ENUM('pending', 'approved', 'executing', 'done', 'failed', 'rejected', 'expired', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."approval_via" AS ENUM('web', 'telegram', 'web_chat');--> statement-breakpoint
CREATE TYPE "public"."approval_approver_kind" AS ENUM('manager', 'department_head', 'owner_admin', 'member');--> statement-breakpoint
CREATE TABLE "approval_notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"approval_id" uuid NOT NULL,
	"member_id" uuid,
	"via" "approval_notice_via" NOT NULL,
	"kind" "approval_notice_kind" NOT NULL,
	"worker_channel_id" uuid,
	"external_chat_id" text,
	"external_message_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "approval_notifications_company_id_id_unique" UNIQUE("company_id","id")
);
--> statement-breakpoint
CREATE TABLE "approval_requirements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"approval_id" uuid NOT NULL,
	"approver_kind" "approval_approver_kind" NOT NULL,
	"approver_member_id" uuid,
	"reasons" jsonb NOT NULL,
	"decision" "approval_decision",
	"decided_by_member_id" uuid,
	"decided_at" timestamp with time zone,
	"via" "approval_via",
	CONSTRAINT "approval_requirements_company_id_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "approval_requirements_member_matches" CHECK (("approval_requirements"."approver_kind" = 'member') = ("approval_requirements"."approver_member_id" IS NOT NULL)),
	CONSTRAINT "approval_requirements_decision_complete" CHECK (("approval_requirements"."decision" IS NULL) = ("approval_requirements"."decided_by_member_id" IS NULL)
        AND ("approval_requirements"."decision" IS NULL) = ("approval_requirements"."decided_at" IS NULL)
        AND ("approval_requirements"."decision" IS NULL) = ("approval_requirements"."via" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "approval_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"worker_id" uuid NOT NULL,
	"action_key" text NOT NULL,
	"condition" jsonb NOT NULL,
	"approver_kind" "approval_approver_kind" NOT NULL,
	"approver_member_id" uuid,
	"mandatory" boolean DEFAULT false NOT NULL,
	"created_by_member_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "approval_rules_company_id_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "approval_rules_member_matches" CHECK (("approval_rules"."approver_kind" = 'member') = ("approval_rules"."approver_member_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"worker_id" uuid NOT NULL,
	"assigner_member_id" uuid,
	"action_key" text NOT NULL,
	"code" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"status" "approval_status" DEFAULT 'pending' NOT NULL,
	"proposed_payload" jsonb,
	"approved_payload" jsonb,
	"edited_by_member_id" uuid,
	"reject_reason" text,
	"result_text" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"remind_at" timestamp with time zone NOT NULL,
	"reminded_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	"executing_at" timestamp with time zone,
	"executed_at" timestamp with time zone,
	"outcome_notified_at" timestamp with time zone,
	"content_purged_at" timestamp with time zone,
	CONSTRAINT "approvals_company_id_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "approvals_company_task_unique" UNIQUE("company_id","task_id"),
	CONSTRAINT "approvals_code_format" CHECK ("approvals"."code" ~ '^[A-HJ-NP-Z2-9]{4}$'),
	CONSTRAINT "approvals_reject_reason_length" CHECK ("approvals"."reject_reason" IS NULL OR char_length("approvals"."reject_reason") <= 500),
	CONSTRAINT "approvals_payload_kept" CHECK ("approvals"."content_purged_at" IS NOT NULL OR "approvals"."proposed_payload" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "tasks" DROP CONSTRAINT "tasks_stop_reason_known";--> statement-breakpoint
ALTER TABLE "task_messages" ADD COLUMN "approval_id" uuid;--> statement-breakpoint
ALTER TABLE "approval_notifications" ADD CONSTRAINT "approval_notifications_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_notifications" ADD CONSTRAINT "approval_notifications_company_approval_fk" FOREIGN KEY ("company_id","approval_id") REFERENCES "public"."approvals"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_notifications" ADD CONSTRAINT "approval_notifications_company_member_fk" FOREIGN KEY ("company_id","member_id") REFERENCES "public"."members"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_notifications" ADD CONSTRAINT "approval_notifications_company_channel_fk" FOREIGN KEY ("company_id","worker_channel_id") REFERENCES "public"."worker_channels"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_requirements" ADD CONSTRAINT "approval_requirements_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_requirements" ADD CONSTRAINT "approval_requirements_company_approval_fk" FOREIGN KEY ("company_id","approval_id") REFERENCES "public"."approvals"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_requirements" ADD CONSTRAINT "approval_requirements_company_approver_fk" FOREIGN KEY ("company_id","approver_member_id") REFERENCES "public"."members"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_requirements" ADD CONSTRAINT "approval_requirements_company_decided_by_fk" FOREIGN KEY ("company_id","decided_by_member_id") REFERENCES "public"."members"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_rules" ADD CONSTRAINT "approval_rules_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_rules" ADD CONSTRAINT "approval_rules_company_worker_fk" FOREIGN KEY ("company_id","worker_id") REFERENCES "public"."workers"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_rules" ADD CONSTRAINT "approval_rules_company_approver_fk" FOREIGN KEY ("company_id","approver_member_id") REFERENCES "public"."members"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_rules" ADD CONSTRAINT "approval_rules_company_created_by_fk" FOREIGN KEY ("company_id","created_by_member_id") REFERENCES "public"."members"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_company_task_fk" FOREIGN KEY ("company_id","task_id") REFERENCES "public"."tasks"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_company_worker_fk" FOREIGN KEY ("company_id","worker_id") REFERENCES "public"."workers"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_company_assigner_fk" FOREIGN KEY ("company_id","assigner_member_id") REFERENCES "public"."members"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_company_edited_by_fk" FOREIGN KEY ("company_id","edited_by_member_id") REFERENCES "public"."members"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "approval_notifications_once_uq" ON "approval_notifications" USING btree ("approval_id","member_id","kind") WHERE "approval_notifications"."member_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "approval_notifications_approval_idx" ON "approval_notifications" USING btree ("company_id","approval_id");--> statement-breakpoint
CREATE INDEX "approval_requirements_approval_idx" ON "approval_requirements" USING btree ("company_id","approval_id");--> statement-breakpoint
CREATE UNIQUE INDEX "approval_rules_one_mandatory_uq" ON "approval_rules" USING btree ("company_id","worker_id","action_key") WHERE "approval_rules"."mandatory";--> statement-breakpoint
CREATE INDEX "approval_rules_worker_idx" ON "approval_rules" USING btree ("company_id","worker_id");--> statement-breakpoint
CREATE UNIQUE INDEX "approvals_pending_code_uq" ON "approvals" USING btree ("company_id","code") WHERE "approvals"."status" = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX "approvals_open_dedupe_uq" ON "approvals" USING btree ("company_id","worker_id","assigner_member_id","dedupe_key") WHERE "approvals"."status" IN ('pending', 'approved', 'executing');--> statement-breakpoint
CREATE INDEX "approvals_company_status_idx" ON "approvals" USING btree ("company_id","status","expires_at");--> statement-breakpoint
CREATE INDEX "approvals_company_worker_idx" ON "approvals" USING btree ("company_id","worker_id","status");--> statement-breakpoint
CREATE INDEX "approvals_open_due_idx" ON "approvals" USING btree ("status","expires_at") WHERE "approvals"."status" IN ('pending', 'executing');--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_stop_reason_known" CHECK ("tasks"."stop_reason" IS NULL OR "tasks"."stop_reason" IN ('max_steps', 'max_seconds', 'max_charge', 'credit_exhausted', 'budget_exhausted', 'runner_lost', 'error', 'worker_suspended', 'worker_offboarded', 'worker_unavailable', 'no_access', 'approval_rejected', 'approval_expired'));--> statement-breakpoint
-- ── Hand-written part (change add-approval-inbox D13). Never mention the task_status /
-- task_message_role values added by 0011: both migrations may run in one transaction. ──
ALTER TABLE "task_messages" ADD CONSTRAINT "task_messages_company_approval_fk" FOREIGN KEY ("company_id","approval_id") REFERENCES "public"."approvals"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- ── Tenant isolation ─────────────────────────────────────────────────────────
ALTER TABLE "approval_rules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "approval_rules" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "approval_rules_tenant" ON "approval_rules"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
ALTER TABLE "approvals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "approvals" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "approvals_tenant" ON "approvals"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
ALTER TABLE "approval_requirements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "approval_requirements" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "approval_requirements_tenant" ON "approval_requirements"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
ALTER TABLE "approval_notifications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "approval_notifications" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "approval_notifications_tenant" ON "approval_notifications"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
-- ── Grants (default privileges give dw_app SELECT, INSERT, UPDATE, DELETE) ───
-- Approvals are a log (status, who, when kept 1 year); content is emptied, never deleted.
REVOKE DELETE, TRUNCATE ON "approvals" FROM dw_app;--> statement-breakpoint
REVOKE TRUNCATE ON "approval_rules" FROM dw_app;--> statement-breakpoint
REVOKE TRUNCATE ON "approval_requirements" FROM dw_app;--> statement-breakpoint
-- DELETE stays: a send that failed releases its claim so the retried job tells the person.
REVOKE TRUNCATE ON "approval_notifications" FROM dw_app;--> statement-breakpoint
-- ── Sweep and clean-up across companies (design D9, D13) ─────────────────────
-- Ids and a kind only: the runner then works inside withCompany(company_id).
CREATE POLICY "approvals_owner_sweep" ON "approvals" FOR SELECT TO dw_owner USING (true);--> statement-breakpoint
CREATE POLICY "approvals_owner_cleanup" ON "approvals" FOR UPDATE TO dw_owner USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE FUNCTION "app"."approvals_due"(stuck_after_seconds integer)
  RETURNS TABLE (company_id uuid, approval_id uuid, kind text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT a.company_id, a.id, 'expire'
      FROM public.approvals a
     WHERE a.status = 'pending' AND a.expires_at <= now()
    UNION ALL
    SELECT a.company_id, a.id, 'remind'
      FROM public.approvals a
     WHERE a.status = 'pending' AND a.remind_at <= now() AND a.reminded_at IS NULL
       AND a.expires_at > now()
    UNION ALL
    SELECT a.company_id, a.id, 'stuck'
      FROM public.approvals a
     WHERE a.status = 'executing'
       AND a.executing_at < now() - make_interval(secs => stuck_after_seconds)
    LIMIT 200
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "app"."approvals_due"(integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "app"."approvals_due"(integer) TO dw_app;--> statement-breakpoint
-- Content of finished approvals older than 90 days (0.2 #019): payloads, reason, result.
CREATE FUNCTION "app"."approval_content_cleanup"()
  RETURNS bigint
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_count bigint;
  BEGIN
    UPDATE public.approvals
       SET proposed_payload = NULL, approved_payload = NULL, reject_reason = NULL,
           result_text = NULL, content_purged_at = now()
     WHERE content_purged_at IS NULL
       AND status IN ('done', 'failed', 'rejected', 'expired', 'cancelled')
       AND created_at < now() - interval '90 days';
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
  END
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "app"."approval_content_cleanup"() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "app"."approval_content_cleanup"() TO dw_app;
