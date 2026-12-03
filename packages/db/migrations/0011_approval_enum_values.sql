-- change add-approval-inbox, migration A (design Migration Plan): enum values only. The migrator
-- runs every pending migration in ONE transaction and PostgreSQL cannot use a value added in
-- the same transaction, so migration 0012 must never mention 'waiting_approval' / 'approval'.
ALTER TYPE "public"."task_message_role" ADD VALUE 'approval';--> statement-breakpoint
ALTER TYPE "public"."task_status" ADD VALUE 'waiting_approval' BEFORE 'succeeded';