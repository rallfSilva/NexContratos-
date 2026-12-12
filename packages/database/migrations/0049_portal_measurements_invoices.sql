CREATE TABLE "contracts"."portal_invoice_submissions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"measurement_id" uuid,
	"account_id" uuid NOT NULL,
	"number" text NOT NULL,
	"series" text DEFAULT '' NOT NULL,
	"issued_on" date NOT NULL,
	"declared_amount" numeric(18, 2) NOT NULL,
	"invoice_id" uuid,
	"linked_at" timestamp with time zone,
	"linked_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "portal_invoice_submissions_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "portal_invoice_submissions_document_key" UNIQUE("tenant_id","document_id"),
	CONSTRAINT "portal_invoice_submissions_number_check" CHECK (length(btrim(coalesce("contracts"."portal_invoice_submissions"."number", ''))) >= 1),
	CONSTRAINT "portal_invoice_submissions_amount_check" CHECK ("contracts"."portal_invoice_submissions"."declared_amount" > 0),
	CONSTRAINT "portal_invoice_submissions_linked_check" CHECK (("contracts"."portal_invoice_submissions"."invoice_id" is null) = ("contracts"."portal_invoice_submissions"."linked_at" is null) and ("contracts"."portal_invoice_submissions"."invoice_id" is null) = ("contracts"."portal_invoice_submissions"."linked_by" is null))
);
--> statement-breakpoint
ALTER TABLE "contracts"."contract_documents" DROP CONSTRAINT "contract_documents_kind_check";--> statement-breakpoint
ALTER TABLE "contracts"."contract_documents" ADD COLUMN "measurement_id" uuid;--> statement-breakpoint
ALTER TABLE "contracts"."portal_invoice_submissions" ADD CONSTRAINT "portal_invoice_submissions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."portal_invoice_submissions" ADD CONSTRAINT "portal_invoice_submissions_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."portal_invoice_submissions" ADD CONSTRAINT "portal_invoice_submissions_document_fk" FOREIGN KEY ("tenant_id","document_id") REFERENCES "contracts"."contract_documents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."portal_invoice_submissions" ADD CONSTRAINT "portal_invoice_submissions_measurement_fk" FOREIGN KEY ("tenant_id","measurement_id") REFERENCES "contracts"."contract_measurements"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."portal_invoice_submissions" ADD CONSTRAINT "portal_invoice_submissions_account_fk" FOREIGN KEY ("tenant_id","account_id") REFERENCES "contracts"."portal_accounts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."portal_invoice_submissions" ADD CONSTRAINT "portal_invoice_submissions_invoice_fk" FOREIGN KEY ("tenant_id","invoice_id") REFERENCES "contracts"."invoices"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "portal_invoice_submissions_contract_idx" ON "contracts"."portal_invoice_submissions" USING btree ("tenant_id","contract_id");--> statement-breakpoint
ALTER TABLE "contracts"."contract_documents" ADD CONSTRAINT "contract_documents_kind_check" CHECK ("contracts"."contract_documents"."kind" in ('contrato_assinado', 'edital', 'termo_referencia', 'estudo_tecnico_preliminar', 'documento_formalizacao_demanda', 'proposta_comercial', 'planilha_custos', 'parecer_juridico', 'nota_empenho', 'publicacao', 'portaria_designacao', 'ordem_servico', 'solicitacao_alteracao', 'justificativa', 'parecer_tecnico', 'manifestacao_financeira', 'memoria_calculo', 'autorizacao', 'decisao', 'termo_aditivo', 'apostila', 'convencao_coletiva', 'documento_contratada', 'resposta_solicitacao', 'comprovacao_obrigacao', 'documento_medicao', 'nota_fiscal', 'outro'));--> statement-breakpoint
ALTER TABLE contracts.contract_documents
  ADD CONSTRAINT contract_documents_measurement_fk FOREIGN KEY (tenant_id, measurement_id)
    REFERENCES contracts.contract_measurements (tenant_id, id),
  DROP CONSTRAINT contract_documents_portal_link_check,
  ADD CONSTRAINT contract_documents_portal_link_check
    CHECK ((request_id IS NULL AND obligation_id IS NULL AND measurement_id IS NULL) OR portal_account_id IS NOT NULL);
--> statement-breakpoint
ALTER TABLE contracts.portal_invoice_submissions
  ADD CONSTRAINT portal_invoice_submissions_linked_by_fk FOREIGN KEY (linked_by) REFERENCES core.users (id);
--> statement-breakpoint
-- Uma nota registrada liga a no máximo um envio.
CREATE UNIQUE INDEX portal_invoice_submissions_invoice_key ON contracts.portal_invoice_submissions (invoice_id)
  WHERE invoice_id IS NOT NULL;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION contracts.guard_portal_document() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.portal_account_id IS DISTINCT FROM OLD.portal_account_id
     OR NEW.request_id IS DISTINCT FROM OLD.request_id
     OR NEW.obligation_id IS DISTINCT FROM OLD.obligation_id
     OR NEW.measurement_id IS DISTINCT FROM OLD.measurement_id THEN
    RAISE EXCEPTION 'autoria e vínculos do documento da contratada não mudam'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_documents_portal_final';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
DROP TRIGGER guard_same_contract_portal ON contracts.contract_documents;
--> statement-breakpoint
CREATE TRIGGER guard_same_contract_portal BEFORE INSERT ON contracts.contract_documents
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('request_id:contractor_requests', 'obligation_id:contract_obligations', 'measurement_id:contract_measurements');
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT OR UPDATE ON contracts.portal_invoice_submissions
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('document_id:contract_documents', 'measurement_id:contract_measurements', 'invoice_id:invoices');
--> statement-breakpoint
-- O que a contratada declarou não muda; a ligação com a nota registrada é gravada uma vez só.
CREATE FUNCTION contracts.guard_portal_invoice_submission() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.contract_id IS DISTINCT FROM OLD.contract_id
     OR NEW.document_id IS DISTINCT FROM OLD.document_id
     OR NEW.measurement_id IS DISTINCT FROM OLD.measurement_id
     OR NEW.account_id IS DISTINCT FROM OLD.account_id
     OR NEW.number IS DISTINCT FROM OLD.number
     OR NEW.series IS DISTINCT FROM OLD.series
     OR NEW.issued_on IS DISTINCT FROM OLD.issued_on
     OR NEW.declared_amount IS DISTINCT FROM OLD.declared_amount
     OR (OLD.invoice_id IS NOT NULL AND (NEW.invoice_id IS DISTINCT FROM OLD.invoice_id
       OR NEW.linked_at IS DISTINCT FROM OLD.linked_at OR NEW.linked_by IS DISTINCT FROM OLD.linked_by)) THEN
    RAISE EXCEPTION 'os dados da nota enviada não mudam e a ligação é gravada uma vez só'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'portal_invoice_submissions_final';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER guard_portal_invoice_submission BEFORE UPDATE ON contracts.portal_invoice_submissions
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_portal_invoice_submission();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.portal_invoice_submissions FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.portal_invoice_submissions');
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON contracts.portal_invoice_submissions FROM nexmind_app;
--> statement-breakpoint
ALTER TABLE core.roles NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.role_permissions NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- O financeiro passa a ver o portal para acompanhar e registrar as notas enviadas
-- (PORTAL_ROLE_GRANTS em src/seed/catalog.ts).
INSERT INTO core.role_permissions (tenant_id, role_id, permission_id)
SELECT ro.tenant_id, ro.id, pe.id
FROM core.roles ro
JOIN core.permissions pe ON pe.code = 'contracts:portal:read'
WHERE ro.code = 'finance' AND ro.is_system
ON CONFLICT DO NOTHING;
--> statement-breakpoint
ALTER TABLE core.role_permissions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.roles FORCE ROW LEVEL SECURITY;
