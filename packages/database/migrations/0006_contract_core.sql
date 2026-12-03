CREATE TABLE "contracts"."contract_categories" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"is_system" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "contract_categories_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "contract_categories_tenant_code_key" UNIQUE("tenant_id","code"),
	CONSTRAINT "contract_categories_code_format" CHECK ("contracts"."contract_categories"."code" ~ '^[a-z0-9_]{2,40}$')
);
--> statement-breakpoint
CREATE TABLE "contracts"."contract_characteristic_links" (
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"characteristic_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "contract_characteristic_links_pkey" PRIMARY KEY("contract_id","characteristic_id")
);
--> statement-breakpoint
CREATE TABLE "contracts"."contract_characteristics" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"is_system" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "contract_characteristics_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "contract_characteristics_tenant_code_key" UNIQUE("tenant_id","code"),
	CONSTRAINT "contract_characteristics_code_format" CHECK ("contracts"."contract_characteristics"."code" ~ '^[a-z0-9_]{2,40}$')
);
--> statement-breakpoint
CREATE TABLE "contracts"."contract_documents" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"document_date" date,
	"file_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"supersedes_id" uuid,
	"status" text DEFAULT 'current' NOT NULL,
	"status_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "contract_documents_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "contract_documents_kind_check" CHECK ("contracts"."contract_documents"."kind" in ('contrato_assinado', 'edital', 'termo_referencia', 'estudo_tecnico_preliminar', 'documento_formalizacao_demanda', 'proposta_comercial', 'planilha_custos', 'parecer_juridico', 'nota_empenho', 'publicacao', 'portaria_designacao', 'ordem_servico', 'outro')),
	CONSTRAINT "contract_documents_status_check" CHECK ("contracts"."contract_documents"."status" in ('current', 'superseded', 'cancelled')),
	CONSTRAINT "contract_documents_version_check" CHECK ("contracts"."contract_documents"."version" > 0),
	CONSTRAINT "contract_documents_cancel_reason_check" CHECK ("contracts"."contract_documents"."status" <> 'cancelled' or "contracts"."contract_documents"."status_reason" is not null)
);
--> statement-breakpoint
CREATE TABLE "contracts"."contract_events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_user_id" uuid,
	"type" text NOT NULL,
	"description" text NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"document_id" uuid,
	CONSTRAINT "contract_events_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "contract_events_type_check" CHECK ("contracts"."contract_events"."type" in ('created', 'updated', 'approved', 'signed', 'published', 'validity_started', 'designation_added', 'designation_replaced', 'designation_revoked', 'document_added', 'document_replaced', 'document_cancelled', 'item_changed', 'value_entry', 'classification_changed', 'status_changed', 'suspended', 'resumed', 'closed', 'terminated', 'cancelled', 'note'))
);
--> statement-breakpoint
CREATE TABLE "contracts"."contract_status_history" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"from_status" text,
	"to_status" text NOT NULL,
	"reason" text,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"changed_by" uuid
);
--> statement-breakpoint
CREATE TABLE "contracts"."contract_value_entries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"effective_on" date NOT NULL,
	"description" text NOT NULL,
	"source_type" text,
	"source_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "contract_value_entries_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "contract_value_entries_kind_check" CHECK ("contracts"."contract_value_entries"."kind" in ('original', 'acrescimo', 'supressao', 'reajuste', 'repactuacao', 'revisao', 'outro')),
	CONSTRAINT "contract_value_entries_sign_check" CHECK (("contracts"."contract_value_entries"."kind" = 'original' and "contracts"."contract_value_entries"."amount" >= 0)
        or ("contracts"."contract_value_entries"."kind" = 'acrescimo' and "contracts"."contract_value_entries"."amount" > 0)
        or ("contracts"."contract_value_entries"."kind" = 'supressao' and "contracts"."contract_value_entries"."amount" < 0)
        or "contracts"."contract_value_entries"."kind" in ('reajuste', 'repactuacao', 'revisao', 'outro')),
	CONSTRAINT "contract_value_entries_source_check" CHECK (("contracts"."contract_value_entries"."source_type" is null) = ("contracts"."contract_value_entries"."source_id" is null))
);
--> statement-breakpoint
ALTER TABLE "contracts"."contract_items" DROP CONSTRAINT "contract_items_contract_fk";
--> statement-breakpoint
ALTER TABLE "contracts"."contract_designations" ADD COLUMN "org_unit_id" uuid;--> statement-breakpoint
ALTER TABLE "contracts"."contract_designations" ADD COLUMN "designated_on" date;--> statement-breakpoint
ALTER TABLE "contracts"."contract_designations" ADD COLUMN "act_document_id" uuid;--> statement-breakpoint
ALTER TABLE "contracts"."contract_designations" ADD COLUMN "replaces_designation_id" uuid;--> statement-breakpoint
ALTER TABLE "contracts"."contract_items" ADD COLUMN "code" text;--> statement-breakpoint
ALTER TABLE "contracts"."contract_items" ADD COLUMN "specification" text;--> statement-breakpoint
ALTER TABLE "contracts"."contract_items" ADD COLUMN "brand_model" text;--> statement-breakpoint
ALTER TABLE "contracts"."contract_items" ADD COLUMN "notes" text;--> statement-breakpoint
ALTER TABLE "contracts"."contract_items" ADD COLUMN "executed_quantity" numeric(18, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "contracts"."contract_items" ADD COLUMN "total" numeric(18, 2) GENERATED ALWAYS AS (round(quantity * unit_price, 2)) STORED NOT NULL;--> statement-breakpoint
ALTER TABLE "contracts"."contract_items" ADD COLUMN "remaining_quantity" numeric(18, 4) GENERATED ALWAYS AS (quantity - executed_quantity) STORED NOT NULL;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "year" integer;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "procurement_number" text;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "instrument_type" text DEFAULT 'contrato' NOT NULL;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "instrument_number" text;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "object_details" text;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "category_id" uuid;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "procurement_origin" text;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "bidding_modality" text;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "bidding_number" text;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "bidding_year" integer;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "legal_regime" text DEFAULT 'lei_14133' NOT NULL;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "legal_basis" text;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "legal_article" text;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "legal_item" text;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "pncp_control_number" text;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "pncp_url" text;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "supplier_representative_id" uuid;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "estimated_value" numeric(18, 2);--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "currency" text DEFAULT 'BRL' NOT NULL;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "base_date" date;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "financial_notes" text;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "published_on" date;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "execution_starts_on" date;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "expected_end_on" date;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "term_quantity" integer;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "term_unit" text;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "validity_regime" text;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "term_notes" text;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "extension_possibility" text DEFAULT 'a_avaliar' NOT NULL;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "contracts"."contract_categories" ADD CONSTRAINT "contract_categories_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_characteristic_links" ADD CONSTRAINT "contract_characteristic_links_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_characteristic_links" ADD CONSTRAINT "contract_characteristic_links_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_characteristic_links" ADD CONSTRAINT "contract_characteristic_links_characteristic_fk" FOREIGN KEY ("tenant_id","characteristic_id") REFERENCES "contracts"."contract_characteristics"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_characteristics" ADD CONSTRAINT "contract_characteristics_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_documents" ADD CONSTRAINT "contract_documents_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_documents" ADD CONSTRAINT "contract_documents_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_documents" ADD CONSTRAINT "contract_documents_file_fk" FOREIGN KEY ("tenant_id","file_id") REFERENCES "core"."files"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_documents" ADD CONSTRAINT "contract_documents_supersedes_fk" FOREIGN KEY ("tenant_id","supersedes_id") REFERENCES "contracts"."contract_documents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_events" ADD CONSTRAINT "contract_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_events" ADD CONSTRAINT "contract_events_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_events" ADD CONSTRAINT "contract_events_document_fk" FOREIGN KEY ("tenant_id","document_id") REFERENCES "contracts"."contract_documents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_status_history" ADD CONSTRAINT "contract_status_history_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_status_history" ADD CONSTRAINT "contract_status_history_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_value_entries" ADD CONSTRAINT "contract_value_entries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_value_entries" ADD CONSTRAINT "contract_value_entries_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "contract_documents_supersedes_key" ON "contracts"."contract_documents" USING btree ("supersedes_id") WHERE "contracts"."contract_documents"."supersedes_id" is not null;--> statement-breakpoint
CREATE INDEX "contract_documents_contract_idx" ON "contracts"."contract_documents" USING btree ("tenant_id","contract_id");--> statement-breakpoint
CREATE INDEX "contract_events_contract_idx" ON "contracts"."contract_events" USING btree ("tenant_id","contract_id","occurred_at");--> statement-breakpoint
CREATE INDEX "contract_status_history_contract_idx" ON "contracts"."contract_status_history" USING btree ("tenant_id","contract_id","changed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "contract_value_entries_original_key" ON "contracts"."contract_value_entries" USING btree ("contract_id") WHERE "contracts"."contract_value_entries"."kind" = 'original';--> statement-breakpoint
CREATE INDEX "contract_value_entries_contract_idx" ON "contracts"."contract_value_entries" USING btree ("tenant_id","contract_id");--> statement-breakpoint
ALTER TABLE "contracts"."contract_designations" ADD CONSTRAINT "contract_designations_org_unit_fk" FOREIGN KEY ("tenant_id","org_unit_id") REFERENCES "core"."organizational_units"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_designations" ADD CONSTRAINT "contract_designations_act_document_fk" FOREIGN KEY ("tenant_id","act_document_id") REFERENCES "contracts"."contract_documents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_designations" ADD CONSTRAINT "contract_designations_replaces_fk" FOREIGN KEY ("tenant_id","replaces_designation_id") REFERENCES "contracts"."contract_designations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_items" ADD CONSTRAINT "contract_items_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD CONSTRAINT "contracts_category_fk" FOREIGN KEY ("tenant_id","category_id") REFERENCES "contracts"."contract_categories"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD CONSTRAINT "contracts_supplier_representative_fk" FOREIGN KEY ("tenant_id","supplier_representative_id") REFERENCES "contracts"."supplier_contacts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contracts_tenant_year_idx" ON "contracts"."contracts" USING btree ("tenant_id","year");--> statement-breakpoint
CREATE INDEX "contracts_tenant_unit_idx" ON "contracts"."contracts" USING btree ("tenant_id","managing_unit_id");--> statement-breakpoint
CREATE INDEX "contracts_tenant_category_idx" ON "contracts"."contracts" USING btree ("tenant_id","category_id");--> statement-breakpoint
ALTER TABLE "contracts"."contract_items" ADD CONSTRAINT "contract_items_executed_check" CHECK ("contracts"."contract_items"."executed_quantity" >= 0);--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD CONSTRAINT "contracts_year_check" CHECK ("contracts"."contracts"."year" between 1990 and 2200);--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD CONSTRAINT "contracts_instrument_type_check" CHECK ("contracts"."contracts"."instrument_type" in ('contrato', 'carta_contrato', 'nota_empenho', 'autorizacao_compra', 'ordem_servico', 'ordem_fornecimento', 'termo_compromisso', 'outro'));--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD CONSTRAINT "contracts_procurement_origin_check" CHECK ("contracts"."contracts"."procurement_origin" in ('licitacao', 'dispensa', 'inexigibilidade', 'adesao_ata', 'contratacao_direta', 'outra'));--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD CONSTRAINT "contracts_bidding_modality_check" CHECK ("contracts"."contracts"."bidding_modality" is null or "contracts"."contracts"."bidding_modality" in ('pregao', 'concorrencia', 'concurso', 'leilao', 'dialogo_competitivo', 'tomada_precos', 'convite', 'outra'));--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD CONSTRAINT "contracts_bidding_year_check" CHECK ("contracts"."contracts"."bidding_year" is null or "contracts"."contracts"."bidding_year" between 1990 and 2200);--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD CONSTRAINT "contracts_legal_regime_check" CHECK ("contracts"."contracts"."legal_regime" in ('lei_14133', 'lei_8666', 'lei_10520', 'lei_13303', 'lei_12462', 'outro'));--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD CONSTRAINT "contracts_pncp_url_format" CHECK ("contracts"."contracts"."pncp_url" is null or "contracts"."contracts"."pncp_url" ~ '^https://');--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD CONSTRAINT "contracts_estimated_value_check" CHECK ("contracts"."contracts"."estimated_value" is null or "contracts"."contracts"."estimated_value" >= 0);--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD CONSTRAINT "contracts_currency_format" CHECK ("contracts"."contracts"."currency" ~ '^[A-Z]{3}$');--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD CONSTRAINT "contracts_term_check" CHECK (("contracts"."contracts"."term_quantity" is null) = ("contracts"."contracts"."term_unit" is null) and ("contracts"."contracts"."term_quantity" is null or "contracts"."contracts"."term_quantity" > 0));--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD CONSTRAINT "contracts_term_unit_check" CHECK ("contracts"."contracts"."term_unit" is null or "contracts"."contracts"."term_unit" in ('dias', 'meses', 'anos'));--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD CONSTRAINT "contracts_validity_regime_check" CHECK ("contracts"."contracts"."validity_regime" is null or "contracts"."contracts"."validity_regime" in ('prazo_determinado', 'servico_continuo', 'escopo', 'indeterminado', 'outro'));--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD CONSTRAINT "contracts_extension_possibility_check" CHECK ("contracts"."contracts"."extension_possibility" in ('permitida', 'nao_permitida', 'a_avaliar'));--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD CONSTRAINT "contracts_expected_end_check" CHECK ("contracts"."contracts"."expected_end_on" is null or "contracts"."contracts"."expected_end_on" >= "contracts"."contracts"."starts_on");--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Fase 04: núcleo de gestão contratual. Cargas de dados primeiro (o RLS forçado
-- também vale para o dono), depois RLS, gatilhos, privilégios e permissões.
-- ---------------------------------------------------------------------------
ALTER TABLE contracts.contracts NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE contracts.contract_designations NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.memberships NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.audit_logs NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Conjunto padrão de categorias e características. É a única fonte desse catálogo: o seed e o
-- cadastro de órgãos novos chamam a mesma função. Idempotente.
CREATE FUNCTION contracts.seed_default_classifications(p_tenant uuid) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO contracts.contract_categories (tenant_id, code, name, is_system)
  SELECT p_tenant, v.code, v.name, true
  FROM (VALUES
    ('servico_continuo', 'Serviços contínuos'),
    ('servico_nao_continuo', 'Serviços não contínuos'),
    ('fornecimento_bens', 'Fornecimento de bens'),
    ('obra', 'Obras'),
    ('servico_engenharia', 'Serviços de engenharia'),
    ('locacao', 'Locação'),
    ('tecnologia_informacao', 'Tecnologia da informação'),
    ('outro', 'Outros objetos')
  ) AS v(code, name)
  ON CONFLICT (tenant_id, code) DO NOTHING;
  INSERT INTO contracts.contract_characteristics (tenant_id, code, name, is_system)
  SELECT p_tenant, v.code, v.name, true
  FROM (VALUES
    ('fornecimento_parcelado', 'Fornecimento parcelado'),
    ('execucao_por_demanda', 'Execução por demanda'),
    ('dedicacao_exclusiva_mao_obra', 'Dedicação exclusiva de mão de obra'),
    ('execucao_continuada', 'Execução continuada'),
    ('contrato_por_escopo', 'Contrato por escopo'),
    ('com_medicao', 'Contrato com medição'),
    ('pagamento_por_etapas', 'Pagamento por etapas')
  ) AS v(code, name)
  ON CONFLICT (tenant_id, code) DO NOTHING;
$$;
--> statement-breakpoint
SELECT contracts.seed_default_classifications(t.id) FROM core.tenants t;
--> statement-breakpoint
-- Transição (até a entrega 2 da fase 04): deriva exercício, origem, modalidade e categoria dos
-- campos antigos `kind` e `modality` quando a API ainda não os informa.
CREATE FUNCTION contracts.fill_contract_classification() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.year IS NULL OR (TG_OP = 'UPDATE' AND NEW.starts_on IS DISTINCT FROM OLD.starts_on
      AND NEW.year IS NOT DISTINCT FROM OLD.year
      AND OLD.year = extract(year FROM OLD.starts_on)::int) THEN
    NEW.year := extract(year FROM NEW.starts_on)::int;
  END IF;
  IF NEW.procurement_origin IS NULL OR (TG_OP = 'UPDATE' AND NEW.modality IS DISTINCT FROM OLD.modality
      AND NEW.procurement_origin IS NOT DISTINCT FROM OLD.procurement_origin) THEN
    NEW.procurement_origin := CASE
      WHEN NEW.modality IN ('pregao', 'concorrencia', 'concurso', 'leilao', 'dialogo_competitivo') THEN 'licitacao'
      WHEN NEW.modality IN ('dispensa', 'inexigibilidade', 'adesao_ata') THEN NEW.modality
      ELSE 'outra' END;
    NEW.bidding_modality := CASE
      WHEN NEW.modality IN ('pregao', 'concorrencia', 'concurso', 'leilao', 'dialogo_competitivo') THEN NEW.modality
      ELSE NULL END;
  END IF;
  IF NEW.category_id IS NULL OR (TG_OP = 'UPDATE' AND NEW.kind IS DISTINCT FROM OLD.kind
      AND NEW.category_id IS NOT DISTINCT FROM OLD.category_id) THEN
    SELECT id INTO NEW.category_id
    FROM contracts.contract_categories
    WHERE tenant_id = NEW.tenant_id AND code = CASE NEW.kind
      WHEN 'compra' THEN 'fornecimento_bens'
      WHEN 'servico' THEN 'servico_nao_continuo'
      ELSE NEW.kind END;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER fill_contract_classification
  BEFORE INSERT OR UPDATE OF kind, modality, starts_on, year, procurement_origin, category_id
  ON contracts.contracts
  FOR EACH ROW EXECUTE FUNCTION contracts.fill_contract_classification();
--> statement-breakpoint
-- Carga dos contratos existentes (o gatilho acima preenche os campos novos), sem mexer em
-- updated_at, que a carga do histórico de situação usa logo abaixo.
ALTER TABLE contracts.contracts DISABLE TRIGGER touch_updated_at;
--> statement-breakpoint
UPDATE contracts.contracts SET year = NULL WHERE year IS NULL;
--> statement-breakpoint
ALTER TABLE contracts.contracts ENABLE TRIGGER touch_updated_at;
--> statement-breakpoint
-- Lotação do servidor no momento da designação, quando conhecida.
UPDATE contracts.contract_designations d
SET org_unit_id = m.organizational_unit_id
FROM core.memberships m
WHERE m.tenant_id = d.tenant_id AND m.id = d.membership_id AND d.org_unit_id IS NULL;
--> statement-breakpoint
-- Livro de valores: lançamento original de todo contrato já aprovado.
INSERT INTO contracts.contract_value_entries (tenant_id, contract_id, kind, amount, effective_on, description, created_by)
SELECT c.tenant_id, c.id, 'original', c.global_value, coalesce(c.signed_on, c.starts_on),
  'Valor originalmente contratado', c.approved_by
FROM contracts.contracts c
WHERE c.status NOT IN ('draft', 'cancelled');
--> statement-breakpoint
-- Histórico de situação: a situação atual de cada contrato existente.
INSERT INTO contracts.contract_status_history (tenant_id, contract_id, from_status, to_status, reason, changed_at, changed_by)
SELECT c.tenant_id, c.id, NULL, c.status,
  CASE WHEN c.status = 'draft' THEN NULL ELSE 'Situação registrada na implantação do histórico' END,
  CASE WHEN c.status = 'draft' THEN c.created_at ELSE c.updated_at END,
  coalesce(c.updated_by, c.created_by)
FROM contracts.contracts c;
--> statement-breakpoint
-- Linha do tempo: reconstruída a partir da auditoria e das designações já gravadas.
INSERT INTO contracts.contract_events (tenant_id, contract_id, occurred_at, actor_user_id, type, description, data)
SELECT a.tenant_id, a.entity_id, a.occurred_at, a.actor_user_id,
  CASE a.action
    WHEN 'contract.created' THEN 'created'
    WHEN 'contract.updated' THEN 'updated'
    WHEN 'contract.approved' THEN 'approved'
    WHEN 'contract.suspended' THEN 'suspended'
    WHEN 'contract.resumed' THEN 'resumed'
    WHEN 'contract.closed' THEN 'closed'
    WHEN 'contract.terminated' THEN 'terminated'
    WHEN 'contract.cancelled' THEN 'cancelled' END,
  CASE a.action
    WHEN 'contract.created' THEN 'Contrato cadastrado'
    WHEN 'contract.updated' THEN 'Dados cadastrais alterados'
    WHEN 'contract.approved' THEN 'Contrato aprovado; vigência iniciada'
    WHEN 'contract.suspended' THEN 'Execução suspensa'
    WHEN 'contract.resumed' THEN 'Execução retomada'
    WHEN 'contract.closed' THEN 'Contrato encerrado'
    WHEN 'contract.terminated' THEN 'Contrato rescindido'
    WHEN 'contract.cancelled' THEN 'Rascunho cancelado' END
    || coalesce(': ' || a.reason, ''),
  jsonb_build_object('origem', 'auditoria', 'auditId', a.id)
FROM core.audit_logs a
JOIN contracts.contracts c ON c.tenant_id = a.tenant_id AND c.id = a.entity_id
WHERE a.entity_type = 'contract'
  AND a.action IN ('contract.created', 'contract.updated', 'contract.approved', 'contract.suspended',
    'contract.resumed', 'contract.closed', 'contract.terminated', 'contract.cancelled');
--> statement-breakpoint
-- Contratos sem auditoria de cadastro (carga direta, como o seed) recebem o evento de cadastro.
INSERT INTO contracts.contract_events (tenant_id, contract_id, occurred_at, actor_user_id, type, description, data)
SELECT c.tenant_id, c.id, c.created_at, c.created_by, 'created', 'Contrato cadastrado',
  jsonb_build_object('origem', 'implantacao')
FROM contracts.contracts c
WHERE NOT EXISTS (
  SELECT 1 FROM contracts.contract_events e WHERE e.contract_id = c.id AND e.type = 'created');
--> statement-breakpoint
INSERT INTO contracts.contract_events (tenant_id, contract_id, occurred_at, actor_user_id, type, description, data)
SELECT d.tenant_id, d.contract_id, d.created_at, d.created_by, 'designation_added',
  'Designação registrada' || coalesce(' (ato ' || d.act_number || ')', ''),
  jsonb_build_object('origem', 'implantacao', 'designationId', d.id, 'role', d.role, 'membershipId', d.membership_id)
FROM contracts.contract_designations d
UNION ALL
SELECT d.tenant_id, d.contract_id, d.revoked_at, d.updated_by, 'designation_revoked',
  'Designação revogada: ' || d.revoke_reason,
  jsonb_build_object('origem', 'implantacao', 'designationId', d.id, 'role', d.role, 'membershipId', d.membership_id)
FROM contracts.contract_designations d
WHERE d.revoked_at IS NOT NULL;
--> statement-breakpoint
ALTER TABLE contracts.contracts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE contracts.contract_designations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.memberships FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.audit_logs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.contract_categories');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.contract_characteristics');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.contract_characteristic_links');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.contract_documents');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.contract_value_entries');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.contract_status_history');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.contract_events');
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.contract_categories FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.contract_characteristics FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.contract_documents FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
-- Catálogos e documentos saem por inativação ou exclusão lógica; livro de valores, histórico de
-- situação e linha do tempo são somente inserção (nenhuma edição silenciosa).
REVOKE DELETE, TRUNCATE ON contracts.contract_categories, contracts.contract_characteristics,
  contracts.contract_documents FROM nexmind_app;
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON contracts.contract_value_entries, contracts.contract_status_history,
  contracts.contract_events FROM nexmind_app;
--> statement-breakpoint
-- Controle de concorrência otimista: toda alteração do contrato incrementa a versão.
CREATE FUNCTION contracts.bump_contract_version() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.version := OLD.version + 1;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER bump_contract_version BEFORE UPDATE ON contracts.contracts
  FOR EACH ROW EXECUTE FUNCTION contracts.bump_contract_version();
--> statement-breakpoint
-- Depois da aprovação o valor global não muda diretamente: acréscimos, supressões e reajustes
-- entram no livro de valores (fases seguintes), preservando o valor original.
CREATE FUNCTION contracts.guard_contract_value() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'draft' AND NEW.global_value IS DISTINCT FROM OLD.global_value THEN
    RAISE EXCEPTION 'depois da aprovação o valor do contrato só muda pelo livro de valores'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contracts_value_locked';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER guard_contract_value BEFORE UPDATE OF global_value ON contracts.contracts
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_contract_value();
--> statement-breakpoint
-- Situação: histórico gravado pelo banco e lançamento original no livro ao sair do rascunho.
CREATE FUNCTION contracts.track_contract_status() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO contracts.contract_status_history (tenant_id, contract_id, from_status, to_status, reason, changed_by)
    VALUES (NEW.tenant_id, NEW.id, CASE WHEN TG_OP = 'UPDATE' THEN OLD.status END, NEW.status,
      CASE WHEN TG_OP = 'UPDATE' THEN NEW.status_reason END,
      CASE WHEN TG_OP = 'UPDATE' THEN NEW.updated_by ELSE NEW.created_by END);
  END IF;
  IF NEW.status NOT IN ('draft', 'cancelled')
     AND (TG_OP = 'INSERT' OR OLD.status = 'draft') THEN
    INSERT INTO contracts.contract_value_entries (tenant_id, contract_id, kind, amount, effective_on, description, created_by)
    VALUES (NEW.tenant_id, NEW.id, 'original', NEW.global_value, coalesce(NEW.signed_on, NEW.starts_on),
      'Valor originalmente contratado', coalesce(NEW.approved_by, NEW.updated_by, NEW.created_by))
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER track_contract_status AFTER INSERT OR UPDATE OF status ON contracts.contracts
  FOR EACH ROW EXECUTE FUNCTION contracts.track_contract_status();
--> statement-breakpoint
-- Itens só são excluídos enquanto o contrato é rascunho.
CREATE FUNCTION contracts.guard_contract_item_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  st text;
BEGIN
  SELECT status INTO st FROM contracts.contracts WHERE tenant_id = OLD.tenant_id AND id = OLD.contract_id;
  IF st IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'itens de contrato aprovado não podem ser excluídos'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_items_locked';
  END IF;
  RETURN OLD;
END
$$;
--> statement-breakpoint
CREATE TRIGGER guard_contract_item_delete BEFORE DELETE ON contracts.contract_items
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_contract_item_delete();
--> statement-breakpoint
-- Valores consolidados por contrato. security_invoker: o RLS das tabelas vale para quem consulta.
CREATE VIEW contracts.contract_values WITH (security_invoker = true) AS
SELECT
  c.tenant_id,
  c.id AS contract_id,
  coalesce(sum(e.amount) FILTER (WHERE e.kind = 'original'), c.global_value)::numeric(18, 2) AS original_value,
  coalesce(sum(e.amount) FILTER (WHERE e.kind = 'acrescimo'), 0)::numeric(18, 2) AS additions,
  coalesce(sum(e.amount) FILTER (WHERE e.kind = 'supressao'), 0)::numeric(18, 2) AS suppressions,
  coalesce(sum(e.amount) FILTER (WHERE e.kind = 'reajuste'), 0)::numeric(18, 2) AS readjustments,
  coalesce(sum(e.amount) FILTER (WHERE e.kind = 'repactuacao'), 0)::numeric(18, 2) AS repactuations,
  coalesce(sum(e.amount) FILTER (WHERE e.kind IN ('revisao', 'outro')), 0)::numeric(18, 2) AS revisions,
  CASE WHEN count(e.id) = 0 THEN c.global_value ELSE sum(e.amount) END::numeric(18, 2) AS current_value
FROM contracts.contracts c
LEFT JOIN contracts.contract_value_entries e ON e.tenant_id = c.tenant_id AND e.contract_id = c.id
GROUP BY c.tenant_id, c.id, c.global_value;
--> statement-breakpoint
GRANT SELECT ON contracts.contract_values TO nexmind_app, nexmind_readonly;
--> statement-breakpoint
INSERT INTO core.permissions (code, module_code, description, requires_reason) VALUES
  ('contracts:contract:value_read', 'contracts.core', 'Consultar valores do contrato e dos itens', false),
  ('contracts:contract:export', 'contracts.core', 'Exportar a listagem de contratos', false),
  ('contracts:item:manage', 'contracts.core', 'Gerenciar itens do contrato', false),
  ('contracts:document:read', 'contracts.core', 'Consultar e baixar documentos do contrato', false),
  ('contracts:document:manage', 'contracts.core', 'Incluir, substituir e cancelar documentos do contrato', false),
  ('contracts:classification:manage', 'contracts.core', 'Configurar categorias e características contratuais', false)
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
ALTER TABLE core.roles NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.role_permissions NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Mesma tabela de CONTRACTS_ROLE_GRANTS (src/seed/catalog.ts). Quem já lia contratos continua
-- vendo valores e documentos; o órgão pode retirar essas permissões de cada perfil.
WITH grants(role_code, permission_code) AS (
  SELECT r, p FROM unnest(ARRAY['tenant_admin', 'competent_authority', 'legal', 'internal_control',
    'viewer', 'contracts_office', 'procurement_agent', 'finance', 'contract_manager',
    'technical_inspector', 'sector_inspector', 'administrative_inspector']) r,
    unnest(ARRAY['contracts:contract:value_read', 'contracts:document:read']) p
  UNION ALL
  SELECT r, 'contracts:contract:export' FROM unnest(ARRAY['tenant_admin', 'competent_authority',
    'internal_control', 'contracts_office', 'finance']) r
  UNION ALL
  SELECT 'contracts_office', p FROM unnest(ARRAY['contracts:item:manage', 'contracts:document:manage',
    'contracts:classification:manage']) p
  UNION ALL
  SELECT 'tenant_admin', 'contracts:classification:manage'
)
INSERT INTO core.role_permissions (tenant_id, role_id, permission_id)
SELECT ro.tenant_id, ro.id, pe.id
FROM grants g
JOIN core.roles ro ON ro.code = g.role_code AND ro.is_system
JOIN core.permissions pe ON pe.code = g.permission_code
ON CONFLICT DO NOTHING;
--> statement-breakpoint
ALTER TABLE core.roles FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.role_permissions FORCE ROW LEVEL SECURITY;
