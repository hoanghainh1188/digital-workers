CREATE TYPE "public"."review_decision_mode" AS ENUM('quick', 'full');--> statement-breakpoint
CREATE TYPE "public"."review_kind" AS ENUM('promotion', 'skill_assignment', 'skill_version', 'grant_raise');--> statement-breakpoint
CREATE TYPE "public"."review_status" AS ENUM('pending', 'approved', 'rejected', 'superseded');--> statement-breakpoint
CREATE TYPE "public"."worker_alert_kind" AS ENUM('cost_spike', 'repeated_failures', 'connector_denials', 'connector_volume', 'stranger_messages');--> statement-breakpoint
CREATE TABLE "review_views" (
	"company_id" uuid NOT NULL,
	"review_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"first_viewed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "review_views_pk" PRIMARY KEY("review_id","member_id")
);
--> statement-breakpoint
CREATE TABLE "reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" "review_kind" NOT NULL,
	"status" "review_status" DEFAULT 'pending' NOT NULL,
	"worker_id" uuid,
	"skill_id" uuid,
	"skill_version_id" uuid,
	"resource_id" uuid,
	"subject" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"scanner_version" integer,
	"scan_revision" integer DEFAULT 0 NOT NULL,
	"findings" jsonb,
	"risk" "skill_risk" DEFAULT 'low' NOT NULL,
	"final_risk" "skill_risk",
	"decision_mode" "review_decision_mode",
	"note" text,
	"reject_reason" text,
	"acknowledged" jsonb,
	"requested_by_member_id" uuid NOT NULL,
	"decided_by_member_id" uuid,
	"decided_at" timestamp with time zone,
	"legacy_promotion_request_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reviews_company_id_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "reviews_subject_columns" CHECK (CASE "reviews"."kind"
        WHEN 'promotion' THEN "reviews"."worker_id" IS NOT NULL
        WHEN 'skill_assignment' THEN "reviews"."worker_id" IS NOT NULL AND "reviews"."skill_id" IS NOT NULL
        WHEN 'skill_version' THEN "reviews"."skill_id" IS NOT NULL AND "reviews"."skill_version_id" IS NOT NULL
        WHEN 'grant_raise' THEN "reviews"."worker_id" IS NOT NULL
      END),
	CONSTRAINT "reviews_decided" CHECK (("reviews"."status" IN ('approved', 'rejected')) = ("reviews"."decided_by_member_id" IS NOT NULL)),
	CONSTRAINT "reviews_rejected_has_reason" CHECK ("reviews"."status" <> 'rejected' OR "reviews"."reject_reason" IS NOT NULL),
	CONSTRAINT "reviews_approved_has_mode" CHECK ("reviews"."status" <> 'approved' OR ("reviews"."decision_mode" IS NOT NULL AND "reviews"."final_risk" IS NOT NULL)),
	CONSTRAINT "reviews_note_length" CHECK ("reviews"."note" IS NULL OR char_length("reviews"."note") <= 1000)
);
--> statement-breakpoint
CREATE TABLE "worker_activity_daily" (
	"company_id" uuid NOT NULL,
	"worker_id" uuid NOT NULL,
	"day" date NOT NULL,
	"connector_calls" integer DEFAULT 0 NOT NULL,
	"stranger_messages" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "worker_activity_daily_pk" PRIMARY KEY("company_id","worker_id","day"),
	CONSTRAINT "worker_activity_daily_counts" CHECK ("worker_activity_daily"."connector_calls" >= 0 AND "worker_activity_daily"."stranger_messages" >= 0)
);
--> statement-breakpoint
CREATE TABLE "worker_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"worker_id" uuid NOT NULL,
	"kind" "worker_alert_kind" NOT NULL,
	"day" date NOT NULL,
	"metrics" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_by_member_id" uuid,
	"resolved_at" timestamp with time zone,
	"resolve_note" text,
	CONSTRAINT "worker_alerts_company_id_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "worker_alerts_once_per_day" UNIQUE("company_id","worker_id","kind","day"),
	CONSTRAINT "worker_alerts_resolved_by_matches" CHECK (("worker_alerts"."resolved_at" IS NULL) = ("worker_alerts"."resolved_by_member_id" IS NULL)),
	CONSTRAINT "worker_alerts_note_length" CHECK ("worker_alerts"."resolve_note" IS NULL OR char_length("worker_alerts"."resolve_note") <= 500)
);
--> statement-breakpoint
ALTER TABLE "review_views" ADD CONSTRAINT "review_views_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_views" ADD CONSTRAINT "review_views_company_review_fk" FOREIGN KEY ("company_id","review_id") REFERENCES "public"."reviews"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_views" ADD CONSTRAINT "review_views_company_member_fk" FOREIGN KEY ("company_id","member_id") REFERENCES "public"."members"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_company_worker_fk" FOREIGN KEY ("company_id","worker_id") REFERENCES "public"."workers"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_company_skill_fk" FOREIGN KEY ("company_id","skill_id") REFERENCES "public"."skills"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_company_version_fk" FOREIGN KEY ("company_id","skill_version_id") REFERENCES "public"."skill_versions"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_company_requested_by_fk" FOREIGN KEY ("company_id","requested_by_member_id") REFERENCES "public"."members"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_company_decided_by_fk" FOREIGN KEY ("company_id","decided_by_member_id") REFERENCES "public"."members"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_company_legacy_request_fk" FOREIGN KEY ("company_id","legacy_promotion_request_id") REFERENCES "public"."worker_promotion_requests"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worker_activity_daily" ADD CONSTRAINT "worker_activity_daily_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worker_activity_daily" ADD CONSTRAINT "worker_activity_daily_company_worker_fk" FOREIGN KEY ("company_id","worker_id") REFERENCES "public"."workers"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worker_alerts" ADD CONSTRAINT "worker_alerts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worker_alerts" ADD CONSTRAINT "worker_alerts_company_worker_fk" FOREIGN KEY ("company_id","worker_id") REFERENCES "public"."workers"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worker_alerts" ADD CONSTRAINT "worker_alerts_company_resolved_by_fk" FOREIGN KEY ("company_id","resolved_by_member_id") REFERENCES "public"."members"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "reviews_pending_promotion_uq" ON "reviews" USING btree ("company_id","worker_id") WHERE "reviews"."status" = 'pending' AND "reviews"."kind" = 'promotion';--> statement-breakpoint
CREATE UNIQUE INDEX "reviews_pending_assignment_uq" ON "reviews" USING btree ("company_id","worker_id","skill_id") WHERE "reviews"."status" = 'pending' AND "reviews"."kind" = 'skill_assignment';--> statement-breakpoint
CREATE UNIQUE INDEX "reviews_pending_version_uq" ON "reviews" USING btree ("company_id","skill_version_id") WHERE "reviews"."status" = 'pending' AND "reviews"."kind" = 'skill_version';--> statement-breakpoint
CREATE UNIQUE INDEX "reviews_pending_grant_uq" ON "reviews" USING btree ("company_id","worker_id","resource_id") WHERE "reviews"."status" = 'pending' AND "reviews"."kind" = 'grant_raise';--> statement-breakpoint
CREATE INDEX "reviews_status_idx" ON "reviews" USING btree ("company_id","status","created_at");--> statement-breakpoint
CREATE INDEX "reviews_worker_idx" ON "reviews" USING btree ("company_id","worker_id");-- ── Hand-written part (change add-review-and-scanner). Additive only: the running release
-- ignores the new tables and keeps reading worker_promotion_requests (closed in step, D9). ──
-- A removed file keeps its decided reviews: only resource_id is cleared (PostgreSQL 15+).
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_company_resource_fk" FOREIGN KEY ("company_id","resource_id") REFERENCES "public"."connector_resources"("company_id","id") ON DELETE SET NULL ("resource_id") ON UPDATE no action;--> statement-breakpoint
-- ── Pending promotion requests become pending reviews, not scanned yet (D9, D10). The owner
-- reads the old table without FORCE for the copy only; FORCE is back in the same transaction.
ALTER TABLE "worker_promotion_requests" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO "reviews" ("company_id", "kind", "status", "worker_id", "subject", "findings", "risk", "requested_by_member_id", "legacy_promotion_request_id", "created_at", "updated_at")
SELECT r."company_id", 'promotion', 'pending', r."worker_id",
       CASE WHEN r."note" IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('note', r."note") END,
       NULL, 'low', r."requested_by_member_id", r."id", r."created_at", r."created_at"
  FROM "worker_promotion_requests" r
 WHERE r."status" = 'pending';--> statement-breakpoint
ALTER TABLE "worker_promotion_requests" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- ── Tenant isolation ─────────────────────────────────────────────────────────
ALTER TABLE "reviews" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "reviews" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "reviews_tenant" ON "reviews"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
ALTER TABLE "review_views" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "review_views" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "review_views_tenant" ON "review_views"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
ALTER TABLE "worker_alerts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "worker_alerts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "worker_alerts_tenant" ON "worker_alerts"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
ALTER TABLE "worker_activity_daily" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "worker_activity_daily" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "worker_activity_daily_tenant" ON "worker_activity_daily"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
-- ── Grants (default privileges give dw_app SELECT, INSERT, UPDATE, DELETE) ───
-- A view is a fact; reviews and alerts are kept (decided reviews are history).
REVOKE UPDATE, DELETE, TRUNCATE ON "review_views" FROM dw_app;--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON "reviews" FROM dw_app;--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON "worker_alerts" FROM dw_app;--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON "worker_activity_daily" FROM dw_app;--> statement-breakpoint
-- ── Companies the monitor job walks (D12): ids only, like app.schedules_due (change 8). ──
CREATE FUNCTION "app"."monitor_companies"()
  RETURNS TABLE (company_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT DISTINCT w.company_id
      FROM public.workers w
     WHERE w.status = 'active'
     ORDER BY w.company_id
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "app"."monitor_companies"() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "app"."monitor_companies"() TO dw_app;
--> statement-breakpoint
-- worker_status_events.request_id names the promotion review from now on (D9): no foreign key.
ALTER TABLE "worker_status_events" DROP CONSTRAINT "worker_status_events_company_request_fk";
