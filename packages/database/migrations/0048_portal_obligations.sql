CREATE TABLE "contracts"."contract_obligation_events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"obligation_id" uuid NOT NULL,
	"from_status" text,
	"to_status" text NOT NULL,
	"reason" text,
	"actor_type" text NOT NULL,
	"user_id" uuid,
	"account_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contract_obligation_events_actor_check" CHECK ("contracts"."contract_obligation_events"."actor_type" in ('user', 'external')),
	CONSTRAINT "contract_obligation_events_external_check" CHECK ("contracts"."contract_obligation_events"."actor_type" <> 'external' or ("contracts"."contract_obligation_events"."account_id" is not null and "contracts"."contract_obligation_events"."to_status" = 'em_analise')),
	CONSTRAINT "contract_obligation_events_user_check" CHECK ("contracts"."contract_obligation_events"."actor_type" <> 'user' or "contracts"."contract_obligation_events"."user_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "contracts"."contract_obligations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"criterion" text NOT NULL,
	"periodicity" text DEFAULT 'unica' NOT NULL,
	"due_on" date NOT NULL,
	"contract_item_id" uuid,
	"stage" text,
	"evidence_required" text,
	"status" text DEFAULT 'pendente' NOT NULL,
	"status_reason" text,
	"validated_at" timestamp with time zone,
	"validated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "contract_obligations_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "contract_obligations_number_key" UNIQUE("tenant_id","contract_id","number"),
	CONSTRAINT "contract_obligations_number_check" CHECK ("contracts"."contract_obligations"."number" > 0),
	CONSTRAINT "contract_obligations_title_check" CHECK (length(btrim(coalesce("contracts"."contract_obligations"."title", ''))) >= 3),
	CONSTRAINT "contract_obligations_criterion_check" CHECK (length(btrim(coalesce("contracts"."contract_obligations"."criterion", ''))) >= 3),
	CONSTRAINT "contract_obligations_periodicity_check" CHECK ("contracts"."contract_obligations"."periodicity" in ('unica', 'mensal', 'trimestral', 'anual')),
	CONSTRAINT "contract_obligations_status_check" CHECK ("contracts"."contract_obligations"."status" in ('pendente', 'em_andamento', 'aguardando_comprovacao', 'em_analise', 'cumprida', 'cumprida_parcialmente', 'nao_cumprida', 'em_esclarecimento')),
	CONSTRAINT "contract_obligations_reason_check" CHECK ("contracts"."contract_obligations"."status" not in ('cumprida_parcialmente', 'nao_cumprida', 'em_esclarecimento') or length(btrim(coalesce("contracts"."contract_obligations"."status_reason", ''))) >= 5),
	CONSTRAINT "contract_obligations_validated_check" CHECK (("contracts"."contract_obligations"."status" in ('cumprida', 'cumprida_parcialmente', 'nao_cumprida'))
        = ("contracts"."contract_obligations"."validated_at" is not null and "contracts"."contract_obligations"."validated_by" is not null))
);
--> statement-breakpoint
CREATE TABLE "contracts"."contractor_request_events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"from_status" text,
	"to_status" text NOT NULL,
	"reason" text,
	"actor_type" text NOT NULL,
	"user_id" uuid,
	"account_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contractor_request_events_actor_check" CHECK ("contracts"."contractor_request_events"."actor_type" in ('user', 'external')),
	CONSTRAINT "contractor_request_events_external_check" CHECK ("contracts"."contractor_request_events"."actor_type" <> 'external' or ("contracts"."contractor_request_events"."account_id" is not null and "contracts"."contractor_request_events"."to_status" = 'respondida')),
	CONSTRAINT "contractor_request_events_user_check" CHECK ("contracts"."contractor_request_events"."actor_type" <> 'user' or "contracts"."contractor_request_events"."user_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "contracts"."contractor_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"obligation_id" uuid,
	"due_on" date NOT NULL,
	"status" text DEFAULT 'aguardando_envio' NOT NULL,
	"status_reason" text,
	"response_text" text,
	"responded_at" timestamp with time zone,
	"responded_by_account" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "contractor_requests_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "contractor_requests_number_key" UNIQUE("tenant_id","contract_id","number"),
	CONSTRAINT "contractor_requests_number_check" CHECK ("contracts"."contractor_requests"."number" > 0),
	CONSTRAINT "contractor_requests_kind_check" CHECK ("contracts"."contractor_requests"."kind" in ('documento', 'esclarecimento', 'comprovacao_obrigacao')),
	CONSTRAINT "contractor_requests_status_check" CHECK ("contracts"."contractor_requests"."status" in ('aguardando_envio', 'respondida', 'em_analise', 'atendida', 'complementacao', 'nao_atendida', 'cancelada')),
	CONSTRAINT "contractor_requests_title_check" CHECK (length(btrim(coalesce("contracts"."contractor_requests"."title", ''))) >= 5),
	CONSTRAINT "contractor_requests_description_check" CHECK (length(btrim(coalesce("contracts"."contractor_requests"."description", ''))) >= 10),
	CONSTRAINT "contractor_requests_obligation_check" CHECK ("contracts"."contractor_requests"."kind" <> 'comprovacao_obrigacao' or "contracts"."contractor_requests"."obligation_id" is not null),
	CONSTRAINT "contractor_requests_reason_check" CHECK ("contracts"."contractor_requests"."status" not in ('complementacao', 'nao_atendida', 'cancelada') or length(btrim(coalesce("contracts"."contractor_requests"."status_reason", ''))) >= 5),
	CONSTRAINT "contractor_requests_responded_check" CHECK (("contracts"."contractor_requests"."responded_at" is null) = ("contracts"."contractor_requests"."responded_by_account" is null)
        and ("contracts"."contractor_requests"."status" not in ('respondida', 'em_analise', 'atendida') or "contracts"."contractor_requests"."responded_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "contracts"."portal_document_reviews" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"decision" text NOT NULL,
	"reason" text,
	"reviewed_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "portal_document_reviews_document_key" UNIQUE("tenant_id","document_id"),
	CONSTRAINT "portal_document_reviews_decision_check" CHECK ("contracts"."portal_document_reviews"."decision" in ('aprovado', 'rejeitado', 'complementacao')),
	CONSTRAINT "portal_document_reviews_reason_check" CHECK ("contracts"."portal_document_reviews"."decision" = 'aprovado' or length(btrim(coalesce("contracts"."portal_document_reviews"."reason", ''))) >= 5)
);
--> statement-breakpoint
ALTER TABLE "contracts"."contract_documents" DROP CONSTRAINT "contract_documents_kind_check";--> statement-breakpoint
ALTER TABLE "contracts"."contract_documents" ADD COLUMN "portal_account_id" uuid;--> statement-breakpoint
ALTER TABLE "contracts"."contract_documents" ADD COLUMN "request_id" uuid;--> statement-breakpoint
ALTER TABLE "contracts"."contract_documents" ADD COLUMN "obligation_id" uuid;--> statement-breakpoint
ALTER TABLE "contracts"."contract_obligation_events" ADD CONSTRAINT "contract_obligation_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_obligation_events" ADD CONSTRAINT "contract_obligation_events_obligation_fk" FOREIGN KEY ("tenant_id","obligation_id") REFERENCES "contracts"."contract_obligations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_obligation_events" ADD CONSTRAINT "contract_obligation_events_account_fk" FOREIGN KEY ("tenant_id","account_id") REFERENCES "contracts"."portal_accounts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_obligations" ADD CONSTRAINT "contract_obligations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_obligations" ADD CONSTRAINT "contract_obligations_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_obligations" ADD CONSTRAINT "contract_obligations_item_fk" FOREIGN KEY ("tenant_id","contract_item_id") REFERENCES "contracts"."contract_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contractor_request_events" ADD CONSTRAINT "contractor_request_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contractor_request_events" ADD CONSTRAINT "contractor_request_events_request_fk" FOREIGN KEY ("tenant_id","request_id") REFERENCES "contracts"."contractor_requests"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contractor_request_events" ADD CONSTRAINT "contractor_request_events_account_fk" FOREIGN KEY ("tenant_id","account_id") REFERENCES "contracts"."portal_accounts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contractor_requests" ADD CONSTRAINT "contractor_requests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contractor_requests" ADD CONSTRAINT "contractor_requests_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contractor_requests" ADD CONSTRAINT "contractor_requests_obligation_fk" FOREIGN KEY ("tenant_id","obligation_id") REFERENCES "contracts"."contract_obligations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contractor_requests" ADD CONSTRAINT "contractor_requests_account_fk" FOREIGN KEY ("tenant_id","responded_by_account") REFERENCES "contracts"."portal_accounts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."portal_document_reviews" ADD CONSTRAINT "portal_document_reviews_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."portal_document_reviews" ADD CONSTRAINT "portal_document_reviews_document_fk" FOREIGN KEY ("tenant_id","document_id") REFERENCES "contracts"."contract_documents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contract_obligation_events_obligation_idx" ON "contracts"."contract_obligation_events" USING btree ("tenant_id","obligation_id");--> statement-breakpoint
CREATE INDEX "contract_obligations_contract_idx" ON "contracts"."contract_obligations" USING btree ("tenant_id","contract_id","status");--> statement-breakpoint
CREATE INDEX "contractor_request_events_request_idx" ON "contracts"."contractor_request_events" USING btree ("tenant_id","request_id");--> statement-breakpoint
CREATE INDEX "contractor_requests_contract_idx" ON "contracts"."contractor_requests" USING btree ("tenant_id","contract_id","status");--> statement-breakpoint
CREATE INDEX "contract_documents_portal_idx" ON "contracts"."contract_documents" USING btree ("tenant_id","contract_id") WHERE "contracts"."contract_documents"."portal_account_id" is not null;--> statement-breakpoint
ALTER TABLE "contracts"."contract_documents" ADD CONSTRAINT "contract_documents_kind_check" CHECK ("contracts"."contract_documents"."kind" in ('contrato_assinado', 'edital', 'termo_referencia', 'estudo_tecnico_preliminar', 'documento_formalizacao_demanda', 'proposta_comercial', 'planilha_custos', 'parecer_juridico', 'nota_empenho', 'publicacao', 'portaria_designacao', 'ordem_servico', 'solicitacao_alteracao', 'justificativa', 'parecer_tecnico', 'manifestacao_financeira', 'memoria_calculo', 'autorizacao', 'decisao', 'termo_aditivo', 'apostila', 'convencao_coletiva', 'documento_contratada', 'resposta_solicitacao', 'comprovacao_obrigacao', 'outro'));
--> statement-breakpoint
ALTER TABLE contracts.contract_documents
  ADD CONSTRAINT contract_documents_portal_account_fk FOREIGN KEY (tenant_id, portal_account_id)
    REFERENCES contracts.portal_accounts (tenant_id, id),
  ADD CONSTRAINT contract_documents_request_fk FOREIGN KEY (tenant_id, request_id)
    REFERENCES contracts.contractor_requests (tenant_id, id),
  ADD CONSTRAINT contract_documents_obligation_fk FOREIGN KEY (tenant_id, obligation_id)
    REFERENCES contracts.contract_obligations (tenant_id, id),
  ADD CONSTRAINT contract_documents_portal_link_check
    CHECK ((request_id IS NULL AND obligation_id IS NULL) OR portal_account_id IS NOT NULL);
--> statement-breakpoint
ALTER TABLE contracts.contract_obligations
  ADD CONSTRAINT contract_obligations_validated_by_fk FOREIGN KEY (validated_by) REFERENCES core.users (id);
--> statement-breakpoint
ALTER TABLE contracts.contract_obligation_events
  ADD CONSTRAINT contract_obligation_events_user_fk FOREIGN KEY (user_id) REFERENCES core.users (id);
--> statement-breakpoint
ALTER TABLE contracts.contractor_request_events
  ADD CONSTRAINT contractor_request_events_user_fk FOREIGN KEY (user_id) REFERENCES core.users (id);
--> statement-breakpoint
ALTER TABLE contracts.portal_document_reviews
  ADD CONSTRAINT portal_document_reviews_user_fk FOREIGN KEY (reviewed_by) REFERENCES core.users (id);
--> statement-breakpoint
-- Autoria e vínculos do documento enviado pela contratada não mudam.
CREATE FUNCTION contracts.guard_portal_document() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.portal_account_id IS DISTINCT FROM OLD.portal_account_id
     OR NEW.request_id IS DISTINCT FROM OLD.request_id
     OR NEW.obligation_id IS DISTINCT FROM OLD.obligation_id THEN
    RAISE EXCEPTION 'autoria e vínculos do documento da contratada não mudam'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_documents_portal_final';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER guard_portal_document BEFORE UPDATE ON contracts.contract_documents
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_portal_document();
--> statement-breakpoint
CREATE TRIGGER guard_same_contract_portal BEFORE INSERT ON contracts.contract_documents
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('request_id:contractor_requests', 'obligation_id:contract_obligations');
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT OR UPDATE ON contracts.contract_obligations
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('contract_item_id:contract_items');
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT OR UPDATE ON contracts.contractor_requests
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('obligation_id:contract_obligations');
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT ON contracts.contract_obligation_events
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('obligation_id:contract_obligations');
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT ON contracts.contractor_request_events
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('request_id:contractor_requests');
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT ON contracts.portal_document_reviews
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('document_id:contract_documents');
--> statement-breakpoint
-- Obrigação: situação final só volta a "pendente" (próximo período); o banco recusa o resto.
CREATE TRIGGER guard_status_transition BEFORE UPDATE OF status ON contracts.contract_obligations
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_status_transition(
    'pendente>em_andamento',
    'pendente>aguardando_comprovacao',
    'pendente>em_analise',
    'pendente>em_esclarecimento',
    'pendente>cumprida',
    'pendente>cumprida_parcialmente',
    'pendente>nao_cumprida',
    'em_andamento>pendente',
    'em_andamento>aguardando_comprovacao',
    'em_andamento>em_analise',
    'em_andamento>em_esclarecimento',
    'em_andamento>cumprida',
    'em_andamento>cumprida_parcialmente',
    'em_andamento>nao_cumprida',
    'aguardando_comprovacao>pendente',
    'aguardando_comprovacao>em_andamento',
    'aguardando_comprovacao>em_analise',
    'aguardando_comprovacao>em_esclarecimento',
    'aguardando_comprovacao>cumprida',
    'aguardando_comprovacao>cumprida_parcialmente',
    'aguardando_comprovacao>nao_cumprida',
    'em_analise>pendente',
    'em_analise>em_andamento',
    'em_analise>aguardando_comprovacao',
    'em_analise>em_esclarecimento',
    'em_analise>cumprida',
    'em_analise>cumprida_parcialmente',
    'em_analise>nao_cumprida',
    'em_esclarecimento>pendente',
    'em_esclarecimento>em_andamento',
    'em_esclarecimento>aguardando_comprovacao',
    'em_esclarecimento>em_analise',
    'em_esclarecimento>cumprida',
    'em_esclarecimento>cumprida_parcialmente',
    'em_esclarecimento>nao_cumprida',
    'cumprida>pendente',
    'cumprida_parcialmente>pendente',
    'nao_cumprida>pendente');
--> statement-breakpoint
CREATE TRIGGER guard_status_transition BEFORE UPDATE OF status ON contracts.contractor_requests
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_status_transition(
    'aguardando_envio>respondida',
    'aguardando_envio>cancelada',
    'aguardando_envio>nao_atendida',
    'respondida>em_analise',
    'respondida>atendida',
    'respondida>complementacao',
    'respondida>nao_atendida',
    'respondida>cancelada',
    'em_analise>atendida',
    'em_analise>complementacao',
    'em_analise>nao_atendida',
    'em_analise>cancelada',
    'complementacao>respondida',
    'complementacao>cancelada',
    'complementacao>nao_atendida');
--> statement-breakpoint
-- Solicitação: o que foi pedido não muda depois de criada (só prazo, situação e resposta).
CREATE TRIGGER guard_frozen_columns BEFORE UPDATE ON contracts.contractor_requests
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_frozen_columns('', 'due_on', 'response_text', 'responded_at', 'responded_by_account');
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.contract_obligations FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.contractor_requests FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.contract_obligations');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.contract_obligation_events');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.contractor_requests');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.contractor_request_events');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.portal_document_reviews');
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON contracts.contract_obligations FROM nexmind_app;
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON contracts.contractor_requests FROM nexmind_app;
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON contracts.contract_obligation_events FROM nexmind_app;
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON contracts.contractor_request_events FROM nexmind_app;
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON contracts.portal_document_reviews FROM nexmind_app;
--> statement-breakpoint
INSERT INTO core.permissions (code, module_code, description, requires_reason) VALUES
  ('contracts:obligation:read', 'contracts.inspection', 'Ver as obrigações do contrato e o histórico de cumprimento', false),
  ('contracts:obligation:manage', 'contracts.inspection', 'Cadastrar e acompanhar obrigações do contrato', false),
  ('contracts:obligation:validate', 'contracts.inspection', 'Declarar obrigação cumprida, cumprida em parte ou não cumprida, com motivo', true),
  ('contracts:request:manage', 'contracts.supplier_portal', 'Fazer solicitações à contratada e analisar o que ela enviar', false)
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
ALTER TABLE core.roles NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.role_permissions NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Mesma tabela de OBLIGATION_ROLE_GRANTS (src/seed/catalog.ts).
INSERT INTO core.role_permissions (tenant_id, role_id, permission_id)
SELECT ro.tenant_id, ro.id, pe.id
FROM (VALUES
  ('contract_manager', 'contracts:obligation:read'),
  ('contract_manager', 'contracts:obligation:manage'),
  ('contract_manager', 'contracts:obligation:validate'),
  ('contract_manager', 'contracts:request:manage'),
  ('technical_inspector', 'contracts:obligation:read'),
  ('technical_inspector', 'contracts:obligation:manage'),
  ('technical_inspector', 'contracts:request:manage'),
  ('sector_inspector', 'contracts:obligation:read'),
  ('sector_inspector', 'contracts:obligation:manage'),
  ('sector_inspector', 'contracts:request:manage'),
  ('administrative_inspector', 'contracts:obligation:read'),
  ('administrative_inspector', 'contracts:obligation:manage'),
  ('administrative_inspector', 'contracts:request:manage'),
  ('contracts_office', 'contracts:obligation:read'),
  ('contracts_office', 'contracts:obligation:manage'),
  ('contracts_office', 'contracts:obligation:validate'),
  ('contracts_office', 'contracts:request:manage'),
  ('internal_control', 'contracts:obligation:read')
) g(role_code, permission_code)
JOIN core.roles ro ON ro.code = g.role_code AND ro.is_system
JOIN core.permissions pe ON pe.code = g.permission_code
ON CONFLICT DO NOTHING;
--> statement-breakpoint
ALTER TABLE core.role_permissions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.roles FORCE ROW LEVEL SECURITY;
