CREATE TABLE "contracts"."report_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"schedule_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"status" text DEFAULT 'pendente' NOT NULL,
	"reason" text,
	"file_id" uuid,
	"rows" integer,
	"emailed" boolean DEFAULT false NOT NULL,
	"verification_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delivered_at" timestamp with time zone,
	CONSTRAINT "report_deliveries_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "report_deliveries_verification_code_key" UNIQUE("verification_code"),
	CONSTRAINT "report_deliveries_status_check" CHECK ("contracts"."report_deliveries"."status" in ('pendente', 'entregue', 'falhou', 'sem_permissao')),
	CONSTRAINT "report_deliveries_file_check" CHECK (("contracts"."report_deliveries"."status" = 'entregue') = ("contracts"."report_deliveries"."file_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "contracts"."report_schedule_runs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"schedule_id" uuid NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"status" text DEFAULT 'executando' NOT NULL,
	"error" text,
	"delivered" integer DEFAULT 0 NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL,
	"removed" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "report_schedule_runs_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "report_schedule_runs_status_check" CHECK ("contracts"."report_schedule_runs"."status" in ('executando', 'concluida', 'concluida_falhas', 'falhou'))
);
--> statement-breakpoint
CREATE TABLE "contracts"."report_schedules" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"template_id" uuid NOT NULL,
	"name" text NOT NULL,
	"frequency" text NOT NULL,
	"weekday" integer,
	"month_day" integer,
	"interval_days" integer,
	"hour" integer DEFAULT 7 NOT NULL,
	"format" text DEFAULT 'pdf' NOT NULL,
	"recipient_membership_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"email_link" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"responsible_user_id" uuid NOT NULL,
	"last_run_at" timestamp with time zone,
	"next_run_at" timestamp with time zone,
	"last_status" text,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "report_schedules_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "report_schedules_frequency_check" CHECK ("contracts"."report_schedules"."frequency" in ('diario', 'semanal', 'mensal', 'personalizado')
        and ("contracts"."report_schedules"."frequency" <> 'semanal' or "contracts"."report_schedules"."weekday" between 0 and 6)
        and ("contracts"."report_schedules"."frequency" <> 'mensal' or "contracts"."report_schedules"."month_day" between 1 and 28)
        and ("contracts"."report_schedules"."frequency" <> 'personalizado' or "contracts"."report_schedules"."interval_days" between 1 and 366)),
	CONSTRAINT "report_schedules_hour_check" CHECK ("contracts"."report_schedules"."hour" between 0 and 23),
	CONSTRAINT "report_schedules_format_check" CHECK ("contracts"."report_schedules"."format" in ('pdf', 'xlsx', 'csv')),
	CONSTRAINT "report_schedules_name_check" CHECK (length(trim("contracts"."report_schedules"."name")) between 3 and 200),
	CONSTRAINT "report_schedules_recipients_check" CHECK (cardinality("contracts"."report_schedules"."recipient_membership_ids") between 1 and 100)
);
--> statement-breakpoint
CREATE TABLE "contracts"."report_templates" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"kind" text NOT NULL,
	"definition" jsonb NOT NULL,
	"shared" boolean DEFAULT false NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "report_templates_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "report_templates_kind_check" CHECK ("contracts"."report_templates"."kind" in ('construtor', 'central')),
	CONSTRAINT "report_templates_name_check" CHECK (length(trim("contracts"."report_templates"."name")) between 3 and 200)
);
--> statement-breakpoint
ALTER TABLE "contracts"."report_deliveries" ADD CONSTRAINT "report_deliveries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."report_deliveries" ADD CONSTRAINT "report_deliveries_run_fk" FOREIGN KEY ("tenant_id","run_id") REFERENCES "contracts"."report_schedule_runs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."report_deliveries" ADD CONSTRAINT "report_deliveries_membership_fk" FOREIGN KEY ("tenant_id","membership_id") REFERENCES "core"."memberships"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."report_deliveries" ADD CONSTRAINT "report_deliveries_file_fk" FOREIGN KEY ("tenant_id","file_id") REFERENCES "core"."files"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."report_schedule_runs" ADD CONSTRAINT "report_schedule_runs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."report_schedule_runs" ADD CONSTRAINT "report_schedule_runs_schedule_fk" FOREIGN KEY ("tenant_id","schedule_id") REFERENCES "contracts"."report_schedules"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."report_schedules" ADD CONSTRAINT "report_schedules_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."report_schedules" ADD CONSTRAINT "report_schedules_template_fk" FOREIGN KEY ("tenant_id","template_id") REFERENCES "contracts"."report_templates"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."report_schedules" ADD CONSTRAINT "report_schedules_responsible_fk" FOREIGN KEY ("responsible_user_id") REFERENCES "core"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."report_templates" ADD CONSTRAINT "report_templates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."report_templates" ADD CONSTRAINT "report_templates_owner_fk" FOREIGN KEY ("owner_user_id") REFERENCES "core"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "report_deliveries_user_idx" ON "contracts"."report_deliveries" USING btree ("tenant_id","user_id","created_at");--> statement-breakpoint
CREATE INDEX "report_schedule_runs_schedule_idx" ON "contracts"."report_schedule_runs" USING btree ("tenant_id","schedule_id","started_at");--> statement-breakpoint
CREATE INDEX "report_schedules_due_idx" ON "contracts"."report_schedules" USING btree ("active","next_run_at");--> statement-breakpoint
CREATE INDEX "report_templates_owner_idx" ON "contracts"."report_templates" USING btree ("tenant_id","owner_user_id");--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.report_templates FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.report_schedules FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.report_templates');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.report_schedules');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.report_schedule_runs');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.report_deliveries');
--> statement-breakpoint
-- Modelos são arquivados e agendamentos desativados; execuções e entregas são o histórico.
REVOKE DELETE, TRUNCATE ON contracts.report_templates, contracts.report_schedules,
  contracts.report_schedule_runs, contracts.report_deliveries FROM nexmind_app;
