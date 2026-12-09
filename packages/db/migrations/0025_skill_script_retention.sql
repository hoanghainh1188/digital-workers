-- Change add-skill-scripts D11: nightly clean-up of script run files, across companies, in
-- batches (one call = one transaction; the job calls it until both counts are 0).
-- 1. Files of a SkillRun that ran more than 90 days ago lose their content; the row (name,
--    size, type) and the SkillRun / CostEntry stay.
-- 2. Fake files of a Review still pending, uploaded more than 30 days ago, are deleted, and so
--    are the files of that Review's trial runs of the same age.
-- The function runs as dw_owner; these tables FORCE RLS, so dw_owner gets narrow policies
-- (like task_messages_owner_retention in 0013). dw_app never connects as dw_owner.
CREATE POLICY "skill_run_files_owner_retention_read" ON "skill_run_files" FOR SELECT TO dw_owner USING (true);--> statement-breakpoint
CREATE POLICY "skill_run_files_owner_retention" ON "skill_run_files" FOR UPDATE TO dw_owner USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "review_trial_files_owner_retention_read" ON "review_trial_files" FOR SELECT TO dw_owner USING (true);--> statement-breakpoint
CREATE POLICY "review_trial_files_owner_retention" ON "review_trial_files" FOR DELETE TO dw_owner USING (true);--> statement-breakpoint
CREATE POLICY "reviews_owner_retention_read" ON "reviews" FOR SELECT TO dw_owner USING (true);--> statement-breakpoint
CREATE FUNCTION "app"."skill_script_retention"(batch_limit integer)
  RETURNS TABLE (files_purged bigint, trial_files_deleted bigint)
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    trial_purged bigint;
  BEGIN
    UPDATE public.skill_run_files f
       SET content = NULL, purged_at = now()
     WHERE f.id IN (SELECT x.id FROM public.skill_run_files x
                      JOIN public.skill_runs r ON r.company_id = x.company_id AND r.id = x.run_id
                     WHERE x.purged_at IS NULL AND r.started_at < now() - interval '90 days'
                     ORDER BY r.started_at LIMIT batch_limit);
    GET DIAGNOSTICS files_purged = ROW_COUNT;
    DELETE FROM public.review_trial_files t
     WHERE (t.company_id, t.review_id, t.filename) IN (
             SELECT x.company_id, x.review_id, x.filename FROM public.review_trial_files x
               JOIN public.reviews v ON v.company_id = x.company_id AND v.id = x.review_id
              WHERE v.status = 'pending' AND x.uploaded_at < now() - interval '30 days'
              ORDER BY x.uploaded_at LIMIT batch_limit);
    GET DIAGNOSTICS trial_files_deleted = ROW_COUNT;
    UPDATE public.skill_run_files f
       SET content = NULL, purged_at = now()
     WHERE f.id IN (SELECT x.id FROM public.skill_run_files x
                      JOIN public.skill_runs r ON r.company_id = x.company_id AND r.id = x.run_id
                      JOIN public.reviews v ON v.company_id = r.company_id AND v.id = r.review_id
                     WHERE x.purged_at IS NULL AND v.status = 'pending'
                       AND r.started_at < now() - interval '30 days'
                     ORDER BY r.started_at LIMIT batch_limit);
    GET DIAGNOSTICS trial_purged = ROW_COUNT;
    trial_files_deleted := trial_files_deleted + trial_purged;
    RETURN NEXT;
  END
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "app"."skill_script_retention"(integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "app"."skill_script_retention"(integer) TO dw_app;
