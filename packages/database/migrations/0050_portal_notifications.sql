CREATE TABLE "core"."notification_preferences" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid,
	"portal_account_id" uuid,
	"category" text NOT NULL,
	"email" boolean NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_preferences_owner_check" CHECK (("core"."notification_preferences"."user_id" is null) <> ("core"."notification_preferences"."portal_account_id" is null)),
	CONSTRAINT "notification_preferences_category_check" CHECK ("core"."notification_preferences"."category" ~ '^[a-z_]{2,40}$')
);
--> statement-breakpoint
CREATE TABLE "contracts"."portal_notifications" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"contract_id" uuid,
	"category" text NOT NULL,
	"title" text NOT NULL,
	"href" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"emailed" boolean DEFAULT false NOT NULL,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "portal_notifications_category_check" CHECK ("contracts"."portal_notifications"."category" in ('comunicacao', 'solicitacao', 'prazo', 'documento', 'medicao', 'obrigacao', 'acesso')),
	CONSTRAINT "portal_notifications_href_check" CHECK ("contracts"."portal_notifications"."href" like '/%' and "contracts"."portal_notifications"."href" not like '//%' and length("contracts"."portal_notifications"."href") <= 300),
	CONSTRAINT "portal_notifications_title_check" CHECK (length(btrim("contracts"."portal_notifications"."title")) between 3 and 200)
);
--> statement-breakpoint
ALTER TABLE "contracts"."alert_deliveries" DROP CONSTRAINT "alert_deliveries_kind_check";--> statement-breakpoint
ALTER TABLE "core"."notification_preferences" ADD CONSTRAINT "notification_preferences_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "core"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."portal_notifications" ADD CONSTRAINT "portal_notifications_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."portal_notifications" ADD CONSTRAINT "portal_notifications_account_fk" FOREIGN KEY ("tenant_id","account_id") REFERENCES "contracts"."portal_accounts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."portal_notifications" ADD CONSTRAINT "portal_notifications_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "notification_preferences_user_key" ON "core"."notification_preferences" USING btree ("tenant_id","user_id","category") WHERE "core"."notification_preferences"."user_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "notification_preferences_account_key" ON "core"."notification_preferences" USING btree ("tenant_id","portal_account_id","category") WHERE "core"."notification_preferences"."portal_account_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "portal_notifications_once_key" ON "contracts"."portal_notifications" USING btree ("tenant_id","account_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "portal_notifications_unread_idx" ON "contracts"."portal_notifications" USING btree ("tenant_id","account_id","read_at");--> statement-breakpoint
ALTER TABLE "contracts"."alert_deliveries" ADD CONSTRAINT "alert_deliveries_kind_check" CHECK ("contracts"."alert_deliveries"."alert_kind" in ('contract_expiry', 'supplier_certificate', 'inspection_upcoming', 'inspection_overdue', 'corrective_action_due', 'communication_response_due', 'critical_occurrence', 'invoice_pending', 'commitment_low_balance', 'commitment_insufficient', 'payment_due', 'glosa_pending', 'change_step_overdue', 'change_returned', 'instrument_unsigned', 'instrument_publication', 'readjustment_due', 'repactuation_due', 'term_limit', 'rebalancing_before_end', 'unformalized_change', 'pr_expiry', 'pr_accession_deadline', 'pr_step_overdue', 'pr_accession_limit', 'pr_supplier_certificate', 'pr_contract_mismatch', 'document_expiry', 'workflow_task_overdue', 'workflow_escalation', 'plan_limit_users', 'plan_limit_storage_bytes', 'plan_limit_ai_monthly_cents', 'contractor_request_overdue'));--> statement-breakpoint
ALTER TABLE "core"."notification_preferences" ADD CONSTRAINT "notification_preferences_account_fk" FOREIGN KEY ("tenant_id","portal_account_id") REFERENCES "contracts"."portal_accounts"("tenant_id","id");
--> statement-breakpoint
SELECT core.apply_tenant_rls('core.notification_preferences');
--> statement-breakpoint
REVOKE TRUNCATE ON core.notification_preferences FROM nexmind_app;
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.portal_notifications');
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON contracts.portal_notifications FROM nexmind_app;
--> statement-breakpoint
-- O aviso é fato registrado: depois de gravado só muda a leitura (uma vez) e a marca de e-mail.
CREATE FUNCTION contracts.guard_portal_notification() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.tenant_id, NEW.account_id, NEW.contract_id, NEW.category, NEW.title, NEW.href,
      NEW.dedupe_key, NEW.created_at)
     IS DISTINCT FROM (OLD.tenant_id, OLD.account_id, OLD.contract_id, OLD.category, OLD.title,
      OLD.href, OLD.dedupe_key, OLD.created_at) THEN
    RAISE EXCEPTION 'o aviso à contratada não muda depois de gravado' USING ERRCODE = '23514';
  END IF;
  IF OLD.read_at IS NOT NULL AND NEW.read_at IS DISTINCT FROM OLD.read_at THEN
    RAISE EXCEPTION 'a leitura do aviso vale uma vez só' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER guard_portal_notification BEFORE UPDATE ON contracts.portal_notifications FOR EACH ROW EXECUTE FUNCTION contracts.guard_portal_notification();
