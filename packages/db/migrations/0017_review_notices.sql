CREATE TYPE "public"."review_notice_kind" AS ENUM('requested', 'decided');--> statement-breakpoint
CREATE TABLE "review_notices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"review_id" uuid NOT NULL,
	"kind" "review_notice_kind" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "review_notices" ADD CONSTRAINT "review_notices_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_notices" ADD CONSTRAINT "review_notices_company_review_fk" FOREIGN KEY ("company_id","review_id") REFERENCES "public"."reviews"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "review_notices_unsent_idx" ON "review_notices" USING btree ("company_id","created_at") WHERE "review_notices"."sent_at" IS NULL;--> statement-breakpoint
-- ── Tenancy (change add-review-and-scanner D13) ─────────────────────────────
ALTER TABLE "review_notices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "review_notices" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "review_notices_tenant" ON "review_notices"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
-- A notice is claimed (sent_at), never removed.
REVOKE DELETE, TRUNCATE ON "review_notices" FROM dw_app;--> statement-breakpoint
-- ── Companies owing a review email: ids only, like app.monitor_companies (D12). ──
-- The sweep runs as dw_owner (SECURITY DEFINER), which FORCE RLS also binds (change 8).
CREATE POLICY "review_notices_owner_sweep" ON "review_notices" FOR SELECT TO dw_owner USING (true);--> statement-breakpoint
CREATE FUNCTION "app"."review_notice_companies"()
  RETURNS TABLE (company_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT DISTINCT n.company_id
      FROM public.review_notices n
     WHERE n.sent_at IS NULL
     ORDER BY n.company_id
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "app"."review_notice_companies"() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "app"."review_notice_companies"() TO dw_app;
