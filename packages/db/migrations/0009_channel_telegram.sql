CREATE TYPE "public"."bot_channel_kind" AS ENUM('telegram', 'zalo');--> statement-breakpoint
CREATE TYPE "public"."chat_group_status" AS ENUM('pending', 'registered', 'rejected', 'left');--> statement-breakpoint
CREATE TYPE "public"."worker_channel_status" AS ENUM('pending', 'active', 'error', 'disconnected');--> statement-breakpoint
CREATE TYPE "public"."chat_conversation_kind" AS ENUM('web', 'telegram', 'zalo');--> statement-breakpoint
CREATE TYPE "public"."task_message_delivery_status" AS ENUM('pending', 'delivered', 'failed');--> statement-breakpoint
CREATE TABLE "channel_group_alerts" (
	"company_id" uuid NOT NULL,
	"hour" timestamp with time zone NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_group_alerts_pk" PRIMARY KEY("company_id","hour"),
	CONSTRAINT "channel_group_alerts_hour_truncated" CHECK ("channel_group_alerts"."hour" = date_trunc('hour', "channel_group_alerts"."hour"))
);
--> statement-breakpoint
CREATE TABLE "channel_identities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"kind" "bot_channel_kind" NOT NULL,
	"external_user_id" text NOT NULL,
	"display_name" text NOT NULL,
	"username" text,
	"linked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_identities_company_id_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "channel_identities_external_unique" UNIQUE("company_id","kind","external_user_id"),
	CONSTRAINT "channel_identities_member_unique" UNIQUE("company_id","kind","member_id")
);
--> statement-breakpoint
CREATE TABLE "channel_link_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"ok" boolean NOT NULL,
	"attempted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "channel_link_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"worker_channel_id" uuid NOT NULL,
	"kind" "bot_channel_kind" NOT NULL,
	"external_user_id" text NOT NULL,
	"display_name" text NOT NULL,
	"username" text,
	"code_hash" "bytea" NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_link_codes_company_id_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "channel_link_codes_code_unique" UNIQUE("company_id","code_hash")
);
--> statement-breakpoint
CREATE TABLE "channel_updates" (
	"company_id" uuid NOT NULL,
	"worker_channel_id" uuid NOT NULL,
	"update_id" bigint NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_updates_pk" PRIMARY KEY("worker_channel_id","update_id")
);
--> statement-breakpoint
CREATE TABLE "chat_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"worker_channel_id" uuid NOT NULL,
	"external_chat_id" text NOT NULL,
	"title" text NOT NULL,
	"status" "chat_group_status" DEFAULT 'pending' NOT NULL,
	"left_reason" text,
	"added_by_external_id" text,
	"admins_notified_at" timestamp with time zone,
	"decided_by_member_id" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_groups_company_id_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "chat_groups_chat_unique" UNIQUE("worker_channel_id","external_chat_id"),
	CONSTRAINT "chat_groups_left_reason_matches" CHECK (("chat_groups"."status" = 'left') = ("chat_groups"."left_reason" IS NOT NULL)),
	CONSTRAINT "chat_groups_left_reason_known" CHECK ("chat_groups"."left_reason" IS NULL OR "chat_groups"."left_reason" IN ('rejected', 'unregistered', 'pending_limit', 'pending_expired', 'kicked', 'offboarded', 'disconnected'))
);
--> statement-breakpoint
CREATE TABLE "worker_channels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"worker_id" uuid NOT NULL,
	"kind" "bot_channel_kind" NOT NULL,
	"status" "worker_channel_status" DEFAULT 'pending' NOT NULL,
	"bot_external_id" text NOT NULL,
	"bot_username" text NOT NULL,
	"bot_name" text NOT NULL,
	"token_ciphertext" text,
	"webhook_secret_hash" "bytea" NOT NULL,
	"can_read_all_group_messages" boolean DEFAULT false NOT NULL,
	"error_notified_at" timestamp with time zone,
	"connected_by_member_id" uuid NOT NULL,
	"connected_at" timestamp with time zone,
	"disconnected_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "worker_channels_company_id_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "worker_channels_token_matches" CHECK (("worker_channels"."status" = 'disconnected') = ("worker_channels"."token_ciphertext" IS NULL)),
	CONSTRAINT "worker_channels_disconnected_at_matches" CHECK (("worker_channels"."status" = 'disconnected') = ("worker_channels"."disconnected_at" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "chat_conversations" ALTER COLUMN "member_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "chat_conversations" ADD COLUMN "kind" "chat_conversation_kind" DEFAULT 'web' NOT NULL;--> statement-breakpoint
ALTER TABLE "chat_conversations" ADD COLUMN "worker_channel_id" uuid;--> statement-breakpoint
ALTER TABLE "chat_conversations" ADD COLUMN "external_chat_id" text;--> statement-breakpoint
ALTER TABLE "chat_conversations" ADD COLUMN "chat_group_id" uuid;--> statement-breakpoint
ALTER TABLE "task_messages" ADD COLUMN "sender_member_id" uuid;--> statement-breakpoint
ALTER TABLE "task_messages" ADD COLUMN "external_message_id" text;--> statement-breakpoint
ALTER TABLE "task_messages" ADD COLUMN "delivery_status" "task_message_delivery_status";--> statement-breakpoint
ALTER TABLE "task_messages" ADD COLUMN "delivery_error" text;--> statement-breakpoint
ALTER TABLE "task_messages" ADD COLUMN "delivery_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "channel_group_alerts" ADD CONSTRAINT "channel_group_alerts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_identities" ADD CONSTRAINT "channel_identities_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_identities" ADD CONSTRAINT "channel_identities_company_member_fk" FOREIGN KEY ("company_id","member_id") REFERENCES "public"."members"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_link_attempts" ADD CONSTRAINT "channel_link_attempts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_link_attempts" ADD CONSTRAINT "channel_link_attempts_company_member_fk" FOREIGN KEY ("company_id","member_id") REFERENCES "public"."members"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_link_codes" ADD CONSTRAINT "channel_link_codes_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_link_codes" ADD CONSTRAINT "channel_link_codes_company_channel_fk" FOREIGN KEY ("company_id","worker_channel_id") REFERENCES "public"."worker_channels"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_updates" ADD CONSTRAINT "channel_updates_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_updates" ADD CONSTRAINT "channel_updates_company_channel_fk" FOREIGN KEY ("company_id","worker_channel_id") REFERENCES "public"."worker_channels"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_groups" ADD CONSTRAINT "chat_groups_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_groups" ADD CONSTRAINT "chat_groups_company_channel_fk" FOREIGN KEY ("company_id","worker_channel_id") REFERENCES "public"."worker_channels"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_groups" ADD CONSTRAINT "chat_groups_company_decided_by_fk" FOREIGN KEY ("company_id","decided_by_member_id") REFERENCES "public"."members"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worker_channels" ADD CONSTRAINT "worker_channels_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worker_channels" ADD CONSTRAINT "worker_channels_company_worker_fk" FOREIGN KEY ("company_id","worker_id") REFERENCES "public"."workers"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worker_channels" ADD CONSTRAINT "worker_channels_company_connected_by_fk" FOREIGN KEY ("company_id","connected_by_member_id") REFERENCES "public"."members"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "channel_link_attempts_member_idx" ON "channel_link_attempts" USING btree ("company_id","member_id","attempted_at");--> statement-breakpoint
CREATE INDEX "channel_link_codes_external_idx" ON "channel_link_codes" USING btree ("company_id","kind","external_user_id","created_at");--> statement-breakpoint
CREATE INDEX "channel_updates_received_idx" ON "channel_updates" USING btree ("received_at");--> statement-breakpoint
CREATE INDEX "chat_groups_channel_status_idx" ON "chat_groups" USING btree ("company_id","worker_channel_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "worker_channels_one_per_worker_uq" ON "worker_channels" USING btree ("company_id","worker_id","kind") WHERE "worker_channels"."status" <> 'disconnected';--> statement-breakpoint
CREATE UNIQUE INDEX "worker_channels_bot_uq" ON "worker_channels" USING btree ("kind","bot_external_id") WHERE "worker_channels"."status" <> 'disconnected';--> statement-breakpoint
ALTER TABLE "chat_conversations" ADD CONSTRAINT "chat_conversations_company_channel_fk" FOREIGN KEY ("company_id","worker_channel_id") REFERENCES "public"."worker_channels"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_conversations" ADD CONSTRAINT "chat_conversations_company_group_fk" FOREIGN KEY ("company_id","chat_group_id") REFERENCES "public"."chat_groups"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_messages" ADD CONSTRAINT "task_messages_company_sender_fk" FOREIGN KEY ("company_id","sender_member_id") REFERENCES "public"."members"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_conversations_one_open_direct_uq" ON "chat_conversations" USING btree ("company_id","worker_id","member_id","kind") WHERE "chat_conversations"."status" = 'open' AND "chat_conversations"."chat_group_id" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_conversations_one_open_group_uq" ON "chat_conversations" USING btree ("company_id","chat_group_id") WHERE "chat_conversations"."status" = 'open' AND "chat_conversations"."chat_group_id" IS NOT NULL;--> statement-breakpoint
-- The new indexes exist before the old one goes (design D4): the running release only opens
-- web conversations, which chat_conversations_one_open_direct_uq still keeps to one.
DROP INDEX "chat_conversations_one_open_uq";--> statement-breakpoint
CREATE INDEX "task_messages_delivery_pending_idx" ON "task_messages" USING btree ("created_at") WHERE "task_messages"."delivery_status" = 'pending';--> statement-breakpoint
ALTER TABLE "chat_conversations" ADD CONSTRAINT "chat_conversations_shape" CHECK (CASE "chat_conversations"."kind"
        WHEN 'web' THEN "chat_conversations"."member_id" IS NOT NULL AND "chat_conversations"."worker_channel_id" IS NULL
          AND "chat_conversations"."external_chat_id" IS NULL AND "chat_conversations"."chat_group_id" IS NULL
        ELSE "chat_conversations"."worker_channel_id" IS NOT NULL AND "chat_conversations"."external_chat_id" IS NOT NULL
          AND (("chat_conversations"."chat_group_id" IS NULL) = ("chat_conversations"."member_id" IS NOT NULL))
      END);--> statement-breakpoint
ALTER TABLE "task_messages" ADD CONSTRAINT "task_messages_delivery_only_outgoing" CHECK ("task_messages"."delivery_status" IS NULL OR "task_messages"."role" <> 'user');--> statement-breakpoint
-- ── Tenant isolation ─────────────────────────────────────────────────────────
ALTER TABLE "worker_channels" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "worker_channels" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "worker_channels_tenant" ON "worker_channels"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
ALTER TABLE "channel_identities" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "channel_identities" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "channel_identities_tenant" ON "channel_identities"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
ALTER TABLE "channel_link_codes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "channel_link_codes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "channel_link_codes_tenant" ON "channel_link_codes"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
ALTER TABLE "channel_link_attempts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "channel_link_attempts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "channel_link_attempts_tenant" ON "channel_link_attempts"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
ALTER TABLE "chat_groups" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "chat_groups" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "chat_groups_tenant" ON "chat_groups"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
ALTER TABLE "channel_group_alerts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "channel_group_alerts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "channel_group_alerts_tenant" ON "channel_group_alerts"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
ALTER TABLE "channel_updates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "channel_updates" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "channel_updates_tenant" ON "channel_updates"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
-- ── Grants (default privileges give dw_app SELECT, INSERT, UPDATE, DELETE) ───
-- Channels and groups are kept for lookup after a bot is disconnected (design D3).
REVOKE DELETE, TRUNCATE ON "worker_channels" FROM dw_app;--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON "chat_groups" FROM dw_app;--> statement-breakpoint
REVOKE UPDATE, TRUNCATE ON "channel_updates" FROM dw_app;--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON "channel_group_alerts" FROM dw_app;--> statement-breakpoint
REVOKE UPDATE, TRUNCATE ON "channel_link_attempts" FROM dw_app;--> statement-breakpoint
-- task_messages stays insert-only except the delivery columns of outgoing messages (D1a).
GRANT UPDATE ("delivery_status", "delivery_error", "delivery_attempts", "external_message_id") ON "task_messages" TO dw_app;--> statement-breakpoint
-- ── Webhook lookup before the company is known (design D2) ───────────────────
-- Same pattern as invitation_by_token_hash: one row for an exact id, nothing can list.
CREATE POLICY "worker_channels_owner_lookup" ON "worker_channels" FOR SELECT TO dw_owner USING (true);--> statement-breakpoint
CREATE FUNCTION "app"."worker_channel_for_webhook"(p_id uuid)
  RETURNS TABLE (
    id uuid, company_id uuid, worker_id uuid, kind "public"."bot_channel_kind",
    status "public"."worker_channel_status", webhook_secret_hash bytea,
    bot_external_id text, bot_username text
  )
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT c.id, c.company_id, c.worker_id, c.kind, c.status, c.webhook_secret_hash,
           c.bot_external_id, c.bot_username
    FROM public.worker_channels c
    WHERE c.id = p_id
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "app"."worker_channel_for_webhook"(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "app"."worker_channel_for_webhook"(uuid) TO dw_app;--> statement-breakpoint
-- ── Daily clean-up across companies (design D2, D5, D1a) ─────────────────────
-- Deletes only bookkeeping rows (no content) and ends sends stuck in `pending`: a send whose
-- runner died is never retried, so a message is lost rather than sent twice (0.2 #159).
CREATE POLICY "channel_updates_owner_cleanup" ON "channel_updates" FOR ALL TO dw_owner USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "channel_link_codes_owner_cleanup" ON "channel_link_codes" FOR ALL TO dw_owner USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "channel_link_attempts_owner_cleanup" ON "channel_link_attempts" FOR ALL TO dw_owner USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "task_messages_owner_delivery" ON "task_messages" FOR UPDATE TO dw_owner USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "task_messages_owner_lookup" ON "task_messages" FOR SELECT TO dw_owner USING (true);--> statement-breakpoint
CREATE FUNCTION "app"."channel_cleanup"(stuck_after_seconds integer)
  RETURNS TABLE (updates_deleted bigint, codes_deleted bigint, attempts_deleted bigint, sends_failed bigint)
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_updates bigint; v_codes bigint; v_attempts bigint; v_sends bigint;
  BEGIN
    DELETE FROM public.channel_updates WHERE received_at < now() - interval '7 days';
    GET DIAGNOSTICS v_updates = ROW_COUNT;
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
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "app"."channel_cleanup"(integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "app"."channel_cleanup"(integer) TO dw_app;
