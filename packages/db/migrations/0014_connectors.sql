CREATE TYPE "public"."connector_status" AS ENUM('active', 'needs_check');--> statement-breakpoint
CREATE TYPE "public"."grant_level" AS ENUM('read', 'draft', 'write');--> statement-breakpoint
CREATE TABLE "connector_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"connector_key" text NOT NULL,
	"status" "connector_status" DEFAULT 'active' NOT NULL,
	"credentials_sealed" text NOT NULL,
	"public_info" jsonb NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_by" uuid NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connector_connections_company_id_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "connector_connections_company_key_unique" UNIQUE("company_id","connector_key")
);
--> statement-breakpoint
CREATE TABLE "connector_identities" (
	"connector_key" text NOT NULL,
	"identity" text NOT NULL,
	"company_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connector_identities_pk" PRIMARY KEY("connector_key","identity")
);
--> statement-breakpoint
CREATE TABLE "connector_resources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"external_id" text NOT NULL,
	"title" text NOT NULL,
	"added_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connector_resources_company_id_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "connector_resources_connection_external_unique" UNIQUE("connection_id","external_id")
);
--> statement-breakpoint
CREATE TABLE "grant_denials" (
	"company_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"tool" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"notified_at" timestamp with time zone,
	CONSTRAINT "grant_denials_pk" PRIMARY KEY("company_id","task_id")
);
--> statement-breakpoint
CREATE TABLE "worker_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"worker_id" uuid NOT NULL,
	"resource_id" uuid NOT NULL,
	"level" "grant_level" NOT NULL,
	"granted_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "worker_grants_company_id_id_unique" UNIQUE("company_id","id"),
	CONSTRAINT "worker_grants_worker_resource_unique" UNIQUE("worker_id","resource_id")
);
--> statement-breakpoint
ALTER TABLE "tasks" DROP CONSTRAINT "tasks_stop_reason_known";--> statement-breakpoint
ALTER TABLE "connector_connections" ADD CONSTRAINT "connector_connections_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_connections" ADD CONSTRAINT "connector_connections_company_created_by_fk" FOREIGN KEY ("company_id","created_by") REFERENCES "public"."members"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_connections" ADD CONSTRAINT "connector_connections_company_updated_by_fk" FOREIGN KEY ("company_id","updated_by") REFERENCES "public"."members"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_identities" ADD CONSTRAINT "connector_identities_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_resources" ADD CONSTRAINT "connector_resources_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_resources" ADD CONSTRAINT "connector_resources_company_connection_fk" FOREIGN KEY ("company_id","connection_id") REFERENCES "public"."connector_connections"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_resources" ADD CONSTRAINT "connector_resources_company_added_by_fk" FOREIGN KEY ("company_id","added_by") REFERENCES "public"."members"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grant_denials" ADD CONSTRAINT "grant_denials_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grant_denials" ADD CONSTRAINT "grant_denials_company_task_fk" FOREIGN KEY ("company_id","task_id") REFERENCES "public"."tasks"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worker_grants" ADD CONSTRAINT "worker_grants_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worker_grants" ADD CONSTRAINT "worker_grants_company_worker_fk" FOREIGN KEY ("company_id","worker_id") REFERENCES "public"."workers"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worker_grants" ADD CONSTRAINT "worker_grants_company_resource_fk" FOREIGN KEY ("company_id","resource_id") REFERENCES "public"."connector_resources"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worker_grants" ADD CONSTRAINT "worker_grants_company_granted_by_fk" FOREIGN KEY ("company_id","granted_by") REFERENCES "public"."members"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "connector_identities_company_idx" ON "connector_identities" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "worker_grants_resource_idx" ON "worker_grants" USING btree ("company_id","resource_id");--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_stop_reason_known" CHECK ("tasks"."stop_reason" IS NULL OR "tasks"."stop_reason" IN ('max_steps', 'max_seconds', 'max_charge', 'credit_exhausted', 'budget_exhausted', 'runner_lost', 'error', 'worker_suspended', 'worker_offboarded', 'worker_unavailable', 'no_access', 'approval_rejected', 'approval_expired', 'permission_denied'));--> statement-breakpoint
-- ── Hand-written part (change add-connector-google-sheets). Additive only: the running
-- release ignores the new tables; the widened CHECK accepts every value it writes. ──
-- ── Tenant isolation ─────────────────────────────────────────────────────────
ALTER TABLE "connector_connections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "connector_connections" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "connector_connections_tenant" ON "connector_connections"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
-- A company sees only its own identities; the platform-wide primary key still applies to
-- rows it cannot see (design D2), so INSERT … ON CONFLICT DO NOTHING never takes another
-- company's service account.
ALTER TABLE "connector_identities" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "connector_identities" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "connector_identities_tenant" ON "connector_identities"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
ALTER TABLE "connector_resources" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "connector_resources" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "connector_resources_tenant" ON "connector_resources"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
ALTER TABLE "worker_grants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "worker_grants" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "worker_grants_tenant" ON "worker_grants"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
ALTER TABLE "grant_denials" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "grant_denials" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "grant_denials_tenant" ON "grant_denials"
  USING ("company_id" = "app"."current_company_id"())
  WITH CHECK ("company_id" = "app"."current_company_id"());--> statement-breakpoint
-- ── Grants (default privileges give dw_app SELECT, INSERT, UPDATE, DELETE) ───
-- An identity stays with its first company for good (design D2, 0.2 #207).
REVOKE UPDATE, DELETE, TRUNCATE ON "connector_identities" FROM dw_app;--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON "grant_denials" FROM dw_app;
