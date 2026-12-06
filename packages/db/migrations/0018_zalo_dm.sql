-- change add-channel-zalo-dm (design D7, D9, D10, Migration Plan). Additive for the running
-- version: it has no 'zalo' rows in channel_identities and never names its constraints, so
-- `scripts/deploy.sh --rollback` works on this schema. The migrator runs every pending migration
-- in ONE transaction: nothing below (or in a later migration of the same run) may use the new
-- approval_via / approval_notice_via value 'zalo'.
ALTER TYPE "public"."approval_via" ADD VALUE 'zalo';--> statement-breakpoint
ALTER TYPE "public"."approval_notice_via" ADD VALUE 'zalo';--> statement-breakpoint
CREATE TABLE "zalo_confirm_failures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"worker_channel_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"attempted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "zalo_quota_notices" (
	"company_id" uuid NOT NULL,
	"worker_channel_id" uuid NOT NULL,
	"month_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "zalo_quota_notices_pk" PRIMARY KEY("company_id","worker_channel_id","month_key")
);
--> statement-breakpoint
ALTER TABLE "channel_identities" DROP CONSTRAINT "channel_identities_external_unique";--> statement-breakpoint
ALTER TABLE "channel_identities" DROP CONSTRAINT "channel_identities_member_unique";--> statement-breakpoint
ALTER TABLE "channel_identities" ADD COLUMN "bot_external_id" text;--> statement-breakpoint
ALTER TABLE "zalo_confirm_failures" ADD CONSTRAINT "zalo_confirm_failures_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zalo_confirm_failures" ADD CONSTRAINT "zalo_confirm_failures_company_channel_fk" FOREIGN KEY ("company_id","worker_channel_id") REFERENCES "public"."worker_channels"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zalo_confirm_failures" ADD CONSTRAINT "zalo_confirm_failures_company_member_fk" FOREIGN KEY ("company_id","member_id") REFERENCES "public"."members"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zalo_quota_notices" ADD CONSTRAINT "zalo_quota_notices_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "zalo_quota_notices" ADD CONSTRAINT "zalo_quota_notices_company_channel_fk" FOREIGN KEY ("company_id","worker_channel_id") REFERENCES "public"."worker_channels"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "zalo_confirm_failures_member_idx" ON "zalo_confirm_failures" USING btree ("company_id","worker_channel_id","member_id","attempted_at");--> statement-breakpoint
CREATE UNIQUE INDEX "channel_identities_external_uq" ON "channel_identities" USING btree ("company_id","kind","external_user_id") WHERE "channel_identities"."kind" <> 'zalo';--> statement-breakpoint
CREATE UNIQUE INDEX "channel_identities_member_uq" ON "channel_identities" USING btree ("company_id","kind","member_id") WHERE "channel_identities"."kind" <> 'zalo';--> statement-breakpoint
CREATE UNIQUE INDEX "channel_identities_zalo_external_uq" ON "channel_identities" USING btree ("company_id","bot_external_id","external_user_id") WHERE "channel_identities"."kind" = 'zalo';--> statement-breakpoint
CREATE UNIQUE INDEX "channel_identities_zalo_member_uq" ON "channel_identities" USING btree ("company_id","bot_external_id","member_id") WHERE "channel_identities"."kind" = 'zalo';--> statement-breakpoint
ALTER TABLE "channel_identities" ADD CONSTRAINT "channel_identities_zalo_bot_check" CHECK (("channel_identities"."kind" = 'zalo') = ("channel_identities"."bot_external_id" IS NOT NULL));--> statement-breakpoint
-- ── Tenancy ─────────────────────────────────────────────────────────────────
ALTER TABLE "zalo_quota_notices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "zalo_quota_notices" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "zalo_quota_notices_tenant" ON "zalo_quota_notices"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
-- A notice row is claimed once a month, never changed (D10).
REVOKE UPDATE, DELETE, TRUNCATE ON "zalo_quota_notices" FROM dw_app;--> statement-breakpoint
ALTER TABLE "zalo_confirm_failures" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "zalo_confirm_failures" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "zalo_confirm_failures_tenant" ON "zalo_confirm_failures"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
-- Counted in the database so a deploy or a second process cannot reset the limit (D7).
REVOKE UPDATE, DELETE, TRUNCATE ON "zalo_confirm_failures" FROM dw_app;--> statement-breakpoint
CREATE POLICY "zalo_confirm_failures_owner_cleanup" ON "zalo_confirm_failures" FOR ALL TO dw_owner USING (true) WITH CHECK (true);--> statement-breakpoint
-- ── Daily cleanup also drops wrong confirm codes older than a day (D7). ──────
CREATE OR REPLACE FUNCTION "app"."channel_cleanup"(stuck_after_seconds integer)
  RETURNS TABLE (updates_deleted bigint, codes_deleted bigint, attempts_deleted bigint, sends_failed bigint)
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_updates bigint; v_codes bigint; v_attempts bigint; v_sends bigint; v_confirms bigint;
  BEGIN
    DELETE FROM public.channel_updates WHERE received_at < now() - interval '7 days';
    GET DIAGNOSTICS v_updates = ROW_COUNT;
    DELETE FROM public.channel_update_failures WHERE last_failed_at < now() - interval '7 days';
    DELETE FROM public.channel_link_codes WHERE created_at < now() - interval '1 day';
    GET DIAGNOSTICS v_codes = ROW_COUNT;
    DELETE FROM public.channel_link_attempts WHERE attempted_at < now() - interval '1 day';
    GET DIAGNOSTICS v_attempts = ROW_COUNT;
    DELETE FROM public.zalo_confirm_failures WHERE attempted_at < now() - interval '1 day';
    GET DIAGNOSTICS v_confirms = ROW_COUNT;
    v_attempts := v_attempts + v_confirms;
    UPDATE public.task_messages
       SET delivery_status = 'failed', delivery_error = 'stuck'
     WHERE delivery_status = 'pending'
       AND created_at < now() - make_interval(secs => stuck_after_seconds);
    GET DIAGNOSTICS v_sends = ROW_COUNT;
    RETURN QUERY SELECT v_updates, v_codes, v_attempts, v_sends;
  END
  $$;