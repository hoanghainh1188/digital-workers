CREATE TYPE "public"."invitation_send_kind" AS ENUM('initial', 'resend');--> statement-breakpoint
CREATE TABLE "invitation_sends" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"invitation_id" uuid NOT NULL,
	"kind" "invitation_send_kind" NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_company_id_id_unique" UNIQUE("company_id","id");--> statement-breakpoint
ALTER TABLE "invitation_sends" ADD CONSTRAINT "invitation_sends_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitation_sends" ADD CONSTRAINT "invitation_sends_company_invitation_fk" FOREIGN KEY ("company_id","invitation_id") REFERENCES "public"."invitations"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invitation_sends_company_sent_idx" ON "invitation_sends" USING btree ("company_id","sent_at");--> statement-breakpoint
CREATE INDEX "invitation_sends_invitation_idx" ON "invitation_sends" USING btree ("invitation_id","sent_at");--> statement-breakpoint--> statement-breakpoint
-- ── Tenant isolation ─────────────────────────────────────────────────────────
ALTER TABLE "invitation_sends" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "invitation_sends" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "invitation_sends_tenant" ON "invitation_sends"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
-- ── Grants: append-only for the application role (spec invitations) ─────────
REVOKE UPDATE, DELETE, TRUNCATE ON "invitation_sends" FROM dw_app;
