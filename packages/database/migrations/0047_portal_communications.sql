CREATE TABLE "contracts"."portal_communication_attachments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"communication_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "portal_communication_attachments_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "contracts"."occurrence_communications" DROP CONSTRAINT "occurrence_communications_channel_check";--> statement-breakpoint
ALTER TABLE "contracts"."occurrence_communications" DROP CONSTRAINT "occurrence_communications_approved_check";--> statement-breakpoint
ALTER TABLE "contracts"."occurrence_communications" DROP CONSTRAINT "occurrence_communications_sent_check";--> statement-breakpoint
ALTER TABLE "contracts"."occurrence_communications" ADD COLUMN "origin" text DEFAULT 'orgao' NOT NULL;--> statement-breakpoint
ALTER TABLE "contracts"."occurrence_communications" ADD COLUMN "portal_account_id" uuid;--> statement-breakpoint
ALTER TABLE "contracts"."occurrence_communications" ADD COLUMN "acknowledged_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "contracts"."occurrence_communications" ADD COLUMN "acknowledged_by_account" uuid;--> statement-breakpoint
ALTER TABLE "contracts"."occurrence_communications" ADD COLUMN "response_by_account" uuid;--> statement-breakpoint
ALTER TABLE "contracts"."portal_communication_attachments" ADD CONSTRAINT "portal_communication_attachments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."portal_communication_attachments" ADD CONSTRAINT "portal_communication_attachments_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."portal_communication_attachments" ADD CONSTRAINT "portal_communication_attachments_communication_fk" FOREIGN KEY ("tenant_id","communication_id") REFERENCES "contracts"."occurrence_communications"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."portal_communication_attachments" ADD CONSTRAINT "portal_communication_attachments_file_fk" FOREIGN KEY ("tenant_id","file_id") REFERENCES "core"."files"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."portal_communication_attachments" ADD CONSTRAINT "portal_communication_attachments_account_fk" FOREIGN KEY ("tenant_id","account_id") REFERENCES "contracts"."portal_accounts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "portal_communication_attachments_communication_idx" ON "contracts"."portal_communication_attachments" USING btree ("tenant_id","communication_id");--> statement-breakpoint
ALTER TABLE "contracts"."occurrence_communications" ADD CONSTRAINT "occurrence_communications_origin_check" CHECK ("contracts"."occurrence_communications"."origin" in ('orgao', 'contratada'));--> statement-breakpoint
ALTER TABLE "contracts"."occurrence_communications" ADD CONSTRAINT "occurrence_communications_contractor_check" CHECK ("contracts"."occurrence_communications"."origin" <> 'contratada' or ("contracts"."occurrence_communications"."portal_account_id" is not null and "contracts"."occurrence_communications"."kind" = 'manifestacao_fornecedor' and "contracts"."occurrence_communications"."status" = 'recebida' and "contracts"."occurrence_communications"."received_at" is not null));--> statement-breakpoint
ALTER TABLE "contracts"."occurrence_communications" ADD CONSTRAINT "occurrence_communications_ack_check" CHECK (("contracts"."occurrence_communications"."acknowledged_at" is null) = ("contracts"."occurrence_communications"."acknowledged_by_account" is null));--> statement-breakpoint
ALTER TABLE "contracts"."occurrence_communications" ADD CONSTRAINT "occurrence_communications_channel_check" CHECK ("contracts"."occurrence_communications"."send_channel" is null or "contracts"."occurrence_communications"."send_channel" in ('email_sistema', 'oficio', 'protocolo', 'outro', 'portal'));--> statement-breakpoint
ALTER TABLE "contracts"."occurrence_communications" ADD CONSTRAINT "occurrence_communications_approved_check" CHECK ("contracts"."occurrence_communications"."origin" = 'contratada' or "contracts"."occurrence_communications"."status" in ('rascunho', 'aguardando_aprovacao', 'cancelada') or ("contracts"."occurrence_communications"."approved_at" is not null and "contracts"."occurrence_communications"."approved_by" is not null));--> statement-breakpoint
ALTER TABLE "contracts"."occurrence_communications" ADD CONSTRAINT "occurrence_communications_sent_check" CHECK ("contracts"."occurrence_communications"."origin" = 'contratada' or "contracts"."occurrence_communications"."status" in ('rascunho', 'aguardando_aprovacao', 'aprovada', 'cancelada') or ("contracts"."occurrence_communications"."sent_at" is not null and "contracts"."occurrence_communications"."sent_by" is not null and "contracts"."occurrence_communications"."send_channel" is not null));--> statement-breakpoint
ALTER TABLE contracts.occurrence_communications
  ADD CONSTRAINT occurrence_communications_portal_account_fk FOREIGN KEY (tenant_id, portal_account_id)
    REFERENCES contracts.portal_accounts (tenant_id, id),
  ADD CONSTRAINT occurrence_communications_ack_account_fk FOREIGN KEY (tenant_id, acknowledged_by_account)
    REFERENCES contracts.portal_accounts (tenant_id, id),
  ADD CONSTRAINT occurrence_communications_response_account_fk FOREIGN KEY (tenant_id, response_by_account)
    REFERENCES contracts.portal_accounts (tenant_id, id);
--> statement-breakpoint
-- A ciência e a resposta da contratada também congelam depois de gravadas.
DROP TRIGGER guard_frozen_columns ON contracts.occurrence_communications;
--> statement-breakpoint
CREATE TRIGGER guard_frozen_columns BEFORE UPDATE ON contracts.occurrence_communications
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_frozen_columns('rascunho', 'submitted_at', 'submitted_by', 'approved_at', 'approved_by', 'send_channel', 'sent_at', 'sent_by', 'received_at', 'response_due_on', 'response_text', 'response_received_at', 'response_registered_by', 'draft_file_id', 'acknowledged_at', 'acknowledged_by_account', 'response_by_account');
--> statement-breakpoint
-- Ciência, resposta e conta da resposta são gravadas uma vez só.
CREATE FUNCTION contracts.guard_portal_communication() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.acknowledged_at IS NOT NULL AND NEW.acknowledged_at IS DISTINCT FROM OLD.acknowledged_at)
     OR (OLD.acknowledged_by_account IS NOT NULL AND NEW.acknowledged_by_account IS DISTINCT FROM OLD.acknowledged_by_account)
     OR (OLD.response_by_account IS NOT NULL AND NEW.response_by_account IS DISTINCT FROM OLD.response_by_account)
     OR (OLD.response_text IS NOT NULL AND NEW.response_text IS DISTINCT FROM OLD.response_text)
     OR NEW.origin IS DISTINCT FROM OLD.origin
     OR NEW.portal_account_id IS DISTINCT FROM OLD.portal_account_id THEN
    RAISE EXCEPTION 'ciência, resposta e autoria da contratada não mudam depois de gravadas'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'occurrence_communications_portal_final';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER guard_portal_communication BEFORE UPDATE ON contracts.occurrence_communications
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_portal_communication();
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.portal_communication_attachments');
--> statement-breakpoint
-- Anexo enviado não muda nem some.
REVOKE UPDATE, DELETE, TRUNCATE ON contracts.portal_communication_attachments FROM nexmind_app;
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT ON contracts.portal_communication_attachments
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('communication_id:occurrence_communications');
