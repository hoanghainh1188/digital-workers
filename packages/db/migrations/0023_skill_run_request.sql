ALTER TABLE "skill_runs" ADD COLUMN "claimed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "skill_runs" ADD COLUMN "request" text;--> statement-breakpoint
ALTER TABLE "skill_runs" ADD CONSTRAINT "skill_runs_request_length" CHECK ("skill_runs"."request" IS NULL OR char_length("skill_runs"."request") <= 2000);--> statement-breakpoint
CREATE OR REPLACE FUNCTION "app"."skill_runs_stale"(cutoff timestamptz, batch_limit integer)
  RETURNS TABLE (company_id uuid, run_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT r.company_id, r.id
      FROM public.skill_runs r
     WHERE r.status = 'running' AND coalesce(r.claimed_at, r.started_at) < cutoff
     ORDER BY r.started_at
     LIMIT batch_limit
  $$;--> statement-breakpoint
CREATE FUNCTION "app"."skill_runs_cleanup_pending"(batch_limit integer)
  RETURNS TABLE (company_id uuid, run_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT r.company_id, r.id
      FROM public.skill_runs r
     WHERE r.cleanup_pending AND r.status <> 'running'
     ORDER BY r.ended_at
     LIMIT batch_limit
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "app"."skill_runs_cleanup_pending"(integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "app"."skill_runs_cleanup_pending"(integer) TO dw_app;
