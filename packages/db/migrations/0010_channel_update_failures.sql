CREATE TABLE "channel_update_failures" (
	"company_id" uuid NOT NULL,
	"worker_channel_id" uuid NOT NULL,
	"update_id" bigint NOT NULL,
	"failures" integer DEFAULT 1 NOT NULL,
	"last_failed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_update_failures_pk" PRIMARY KEY("worker_channel_id","update_id"),
	CONSTRAINT "channel_update_failures_positive" CHECK ("channel_update_failures"."failures" > 0)
);
--> statement-breakpoint
ALTER TABLE "channel_update_failures" ADD CONSTRAINT "channel_update_failures_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_update_failures" ADD CONSTRAINT "channel_update_failures_company_channel_fk" FOREIGN KEY ("company_id","worker_channel_id") REFERENCES "public"."worker_channels"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- ── Tenant isolation (change add-channel-telegram, 0.2 #165) ─────────────────
ALTER TABLE "channel_update_failures" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "channel_update_failures" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "channel_update_failures_tenant" ON "channel_update_failures"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
REVOKE TRUNCATE ON "channel_update_failures" FROM dw_app;--> statement-breakpoint
CREATE POLICY "channel_update_failures_owner_cleanup" ON "channel_update_failures" FOR ALL TO dw_owner USING (true) WITH CHECK (true);--> statement-breakpoint
-- Same signature as 0009; also drops failure counters older than 7 days.
CREATE OR REPLACE FUNCTION "app"."channel_cleanup"(stuck_after_seconds integer)
  RETURNS TABLE (updates_deleted bigint, codes_deleted bigint, attempts_deleted bigint, sends_failed bigint)
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_updates bigint; v_codes bigint; v_attempts bigint; v_sends bigint;
  BEGIN
    DELETE FROM public.channel_updates WHERE received_at < now() - interval '7 days';
    GET DIAGNOSTICS v_updates = ROW_COUNT;
    DELETE FROM public.channel_update_failures WHERE last_failed_at < now() - interval '7 days';
    DELETE FROM public.channel_link_codes WHERE created_at < now() - interval '1 day';
    GET DIAGNOSTICS v_codes = ROW_COUNT;
    DELETE FROM public.channel_link_attempts WHERE attempted_at < now() - interval '1 day';
    GET DIAGNOSTICS v_attempts = ROW_COUNT;
    UPDATE public.task_messages
       SET delivery_status = 'failed', delivery_error = 'stuck'
     WHERE delivery_status = 'pending'
       AND created_at < now() - make_interval(secs => stuck_after_seconds);
    GET DIAGNOSTICS v_sends = ROW_COUNT;
    RETURN QUERY SELECT v_updates, v_codes, v_attempts, v_sends;
  END
  $$;
