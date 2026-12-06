CREATE TABLE "core"."holidays" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"organization_id" uuid,
	"day" date NOT NULL,
	"name" text NOT NULL,
	"scope" text NOT NULL,
	"legal_basis" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "holidays_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "holidays_scope_check" CHECK ("core"."holidays"."scope" in ('estadual', 'municipal', 'ponto_facultativo', 'sem_expediente')),
	CONSTRAINT "holidays_name_check" CHECK (length(btrim("core"."holidays"."name")) between 2 and 120)
);
--> statement-breakpoint
CREATE TABLE "contracts"."document_access_grants" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"chain_id" uuid NOT NULL,
	"membership_id" uuid,
	"role_id" uuid,
	"organizational_unit_id" uuid,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "document_access_grants_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "document_access_grants_target_check" CHECK (num_nonnulls("contracts"."document_access_grants"."membership_id", "contracts"."document_access_grants"."role_id", "contracts"."document_access_grants"."organizational_unit_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "contracts"."document_categories" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"classification_code" text,
	"current_retention_years" integer,
	"intermediate_retention_years" integer,
	"final_destination" text,
	"retention_basis" text,
	"expiry_alert_days" integer,
	"is_system" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "document_categories_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "document_categories_tenant_code_key" UNIQUE("tenant_id","code"),
	CONSTRAINT "document_categories_code_check" CHECK ("contracts"."document_categories"."code" ~ '^[a-z][a-z0-9_]{1,59}$'),
	CONSTRAINT "document_categories_name_check" CHECK (length(btrim("contracts"."document_categories"."name")) between 2 and 120),
	CONSTRAINT "document_categories_retention_check" CHECK (("contracts"."document_categories"."current_retention_years" is null or "contracts"."document_categories"."current_retention_years" between 0 and 200)
        and ("contracts"."document_categories"."intermediate_retention_years" is null or "contracts"."document_categories"."intermediate_retention_years" between 0 and 200)),
	CONSTRAINT "document_categories_destination_check" CHECK ("contracts"."document_categories"."final_destination" is null or "contracts"."document_categories"."final_destination" in ('eliminacao', 'guarda_permanente')),
	CONSTRAINT "document_categories_alert_check" CHECK ("contracts"."document_categories"."expiry_alert_days" is null or "contracts"."document_categories"."expiry_alert_days" between 1 and 365)
);
--> statement-breakpoint
CREATE TABLE "contracts"."document_index" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"source" text NOT NULL,
	"contract_document_id" uuid,
	"supplier_document_id" uuid,
	"price_registration_document_id" uuid,
	"inspection_evidence_id" uuid,
	"general_document_id" uuid,
	"chain_id" uuid NOT NULL,
	"protocol" text NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"document_number" text,
	"document_date" date,
	"valid_until" date,
	"version" integer DEFAULT 1 NOT NULL,
	"origin_status" text NOT NULL,
	"is_current" boolean NOT NULL,
	"file_id" uuid,
	"contract_id" uuid,
	"supplier_id" uuid,
	"price_registration_id" uuid,
	"inspection_id" uuid,
	"organizational_unit_id" uuid,
	"category_id" uuid,
	"competence" date,
	"received_on" date,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"access_level" text DEFAULT 'interno' NOT NULL,
	"access_basis" text,
	"access_until" date,
	"review_status" text DEFAULT 'nao_submetido' NOT NULL,
	"reviewer_membership_id" uuid,
	"lifecycle_status" text DEFAULT 'ativo' NOT NULL,
	"lifecycle_reason" text,
	"extracted_text" text,
	"search_vector" "tsvector",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "document_index_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "document_index_source_check" CHECK ("contracts"."document_index"."source" in ('contrato', 'fornecedor', 'ata', 'evidencia', 'avulso')),
	CONSTRAINT "document_index_origin_check" CHECK (num_nonnulls("contracts"."document_index"."contract_document_id", "contracts"."document_index"."supplier_document_id", "contracts"."document_index"."price_registration_document_id", "contracts"."document_index"."inspection_evidence_id", "contracts"."document_index"."general_document_id") = 1
        and ("contracts"."document_index"."source" <> 'contrato' or "contracts"."document_index"."contract_document_id" is not null)
        and ("contracts"."document_index"."source" <> 'fornecedor' or "contracts"."document_index"."supplier_document_id" is not null)
        and ("contracts"."document_index"."source" <> 'ata' or "contracts"."document_index"."price_registration_document_id" is not null)
        and ("contracts"."document_index"."source" <> 'evidencia' or "contracts"."document_index"."inspection_evidence_id" is not null)
        and ("contracts"."document_index"."source" <> 'avulso' or "contracts"."document_index"."general_document_id" is not null)),
	CONSTRAINT "document_index_origin_status_check" CHECK ("contracts"."document_index"."origin_status" in ('current', 'superseded', 'cancelled', 'removed')),
	CONSTRAINT "document_index_access_check" CHECK ("contracts"."document_index"."access_level" in ('interno', 'restrito', 'sigiloso')
        and ("contracts"."document_index"."access_level" <> 'sigiloso' or length(btrim(coalesce("contracts"."document_index"."access_basis", ''))) >= 3)),
	CONSTRAINT "document_index_review_check" CHECK ("contracts"."document_index"."review_status" in ('nao_submetido', 'pendente', 'em_analise', 'aprovado', 'aprovado_ressalvas', 'rejeitado', 'complementacao')),
	CONSTRAINT "document_index_lifecycle_check" CHECK ("contracts"."document_index"."lifecycle_status" in ('ativo', 'arquivado', 'em_retencao', 'destinacao_proposta')),
	CONSTRAINT "document_index_competence_check" CHECK ("contracts"."document_index"."competence" is null or extract(day from "contracts"."document_index"."competence") = 1),
	CONSTRAINT "document_index_protocol_format" CHECK ("contracts"."document_index"."protocol" ~ '^DOC-[0-9]{4}-[0-9]{6}$')
);
--> statement-breakpoint
CREATE TABLE "contracts"."document_kind_categories" (
	"tenant_id" uuid NOT NULL,
	"source" text NOT NULL,
	"kind" text NOT NULL,
	"category_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "document_kind_categories_pkey" PRIMARY KEY("tenant_id","source","kind"),
	CONSTRAINT "document_kind_categories_source_check" CHECK ("contracts"."document_kind_categories"."source" in ('contrato', 'fornecedor', 'ata', 'evidencia', 'avulso'))
);
--> statement-breakpoint
CREATE TABLE "contracts"."document_links" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"chain_id" uuid NOT NULL,
	"contract_id" uuid,
	"supplier_id" uuid,
	"price_registration_id" uuid,
	"contract_change_id" uuid,
	"inspection_id" uuid,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "document_links_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "document_links_target_check" CHECK (num_nonnulls("contracts"."document_links"."contract_id", "contracts"."document_links"."supplier_id", "contracts"."document_links"."price_registration_id", "contracts"."document_links"."contract_change_id", "contracts"."document_links"."inspection_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "contracts"."document_sequences" (
	"tenant_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"last_value" integer NOT NULL,
	CONSTRAINT "document_sequences_pkey" PRIMARY KEY("tenant_id","year"),
	CONSTRAINT "document_sequences_year_check" CHECK ("contracts"."document_sequences"."year" between 1990 and 2200)
);
--> statement-breakpoint
CREATE TABLE "contracts"."general_documents" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"document_number" text,
	"process_number" text,
	"document_date" date,
	"valid_until" date,
	"organizational_unit_id" uuid,
	"file_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"supersedes_id" uuid,
	"version_reason" text,
	"status" text DEFAULT 'current' NOT NULL,
	"status_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "general_documents_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "general_documents_kind_check" CHECK ("contracts"."general_documents"."kind" in ('processo_administrativo', 'oficio', 'memorando', 'despacho', 'parecer_tecnico', 'parecer_juridico', 'autorizacao', 'publicacao', 'certidao', 'garantia', 'relatorio', 'ata_reuniao', 'notificacao', 'normativo', 'outro')),
	CONSTRAINT "general_documents_title_check" CHECK (length(btrim("contracts"."general_documents"."title")) between 2 and 300),
	CONSTRAINT "general_documents_status_check" CHECK ("contracts"."general_documents"."status" in ('current', 'superseded', 'cancelled')),
	CONSTRAINT "general_documents_cancel_reason_check" CHECK ("contracts"."general_documents"."status" <> 'cancelled' or "contracts"."general_documents"."status_reason" is not null),
	CONSTRAINT "general_documents_version_check" CHECK ("contracts"."general_documents"."version" > 0),
	CONSTRAINT "general_documents_version_reason_check" CHECK ("contracts"."general_documents"."supersedes_id" is null or length(btrim(coalesce("contracts"."general_documents"."version_reason", ''))) >= 3),
	CONSTRAINT "general_documents_period_check" CHECK ("contracts"."general_documents"."valid_until" is null or "contracts"."general_documents"."document_date" is null or "contracts"."general_documents"."valid_until" >= "contracts"."general_documents"."document_date")
);
--> statement-breakpoint
ALTER TABLE "contracts"."supplier_documents" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "contracts"."supplier_documents" ADD COLUMN "supersedes_id" uuid;--> statement-breakpoint
ALTER TABLE "core"."holidays" ADD CONSTRAINT "holidays_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."holidays" ADD CONSTRAINT "holidays_organization_fk" FOREIGN KEY ("tenant_id","organization_id") REFERENCES "core"."organizations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_access_grants" ADD CONSTRAINT "document_access_grants_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_access_grants" ADD CONSTRAINT "document_access_grants_chain_fk" FOREIGN KEY ("tenant_id","chain_id") REFERENCES "contracts"."document_index"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_access_grants" ADD CONSTRAINT "document_access_grants_membership_fk" FOREIGN KEY ("tenant_id","membership_id") REFERENCES "core"."memberships"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_access_grants" ADD CONSTRAINT "document_access_grants_role_fk" FOREIGN KEY ("tenant_id","role_id") REFERENCES "core"."roles"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_access_grants" ADD CONSTRAINT "document_access_grants_unit_fk" FOREIGN KEY ("tenant_id","organizational_unit_id") REFERENCES "core"."organizational_units"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_categories" ADD CONSTRAINT "document_categories_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_index" ADD CONSTRAINT "document_index_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_index" ADD CONSTRAINT "document_index_chain_fk" FOREIGN KEY ("tenant_id","chain_id") REFERENCES "contracts"."document_index"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_index" ADD CONSTRAINT "document_index_contract_document_fk" FOREIGN KEY ("tenant_id","contract_document_id") REFERENCES "contracts"."contract_documents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_index" ADD CONSTRAINT "document_index_supplier_document_fk" FOREIGN KEY ("tenant_id","supplier_document_id") REFERENCES "contracts"."supplier_documents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_index" ADD CONSTRAINT "document_index_pr_document_fk" FOREIGN KEY ("tenant_id","price_registration_document_id") REFERENCES "contracts"."price_registration_documents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_index" ADD CONSTRAINT "document_index_evidence_fk" FOREIGN KEY ("tenant_id","inspection_evidence_id") REFERENCES "contracts"."inspection_evidences"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_index" ADD CONSTRAINT "document_index_general_document_fk" FOREIGN KEY ("tenant_id","general_document_id") REFERENCES "contracts"."general_documents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_index" ADD CONSTRAINT "document_index_file_fk" FOREIGN KEY ("tenant_id","file_id") REFERENCES "core"."files"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_index" ADD CONSTRAINT "document_index_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_index" ADD CONSTRAINT "document_index_supplier_fk" FOREIGN KEY ("tenant_id","supplier_id") REFERENCES "contracts"."suppliers"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_index" ADD CONSTRAINT "document_index_price_registration_fk" FOREIGN KEY ("tenant_id","price_registration_id") REFERENCES "contracts"."price_registrations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_index" ADD CONSTRAINT "document_index_inspection_fk" FOREIGN KEY ("tenant_id","inspection_id") REFERENCES "contracts"."inspections"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_index" ADD CONSTRAINT "document_index_unit_fk" FOREIGN KEY ("tenant_id","organizational_unit_id") REFERENCES "core"."organizational_units"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_index" ADD CONSTRAINT "document_index_category_fk" FOREIGN KEY ("tenant_id","category_id") REFERENCES "contracts"."document_categories"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_index" ADD CONSTRAINT "document_index_reviewer_fk" FOREIGN KEY ("tenant_id","reviewer_membership_id") REFERENCES "core"."memberships"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_kind_categories" ADD CONSTRAINT "document_kind_categories_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_kind_categories" ADD CONSTRAINT "document_kind_categories_category_fk" FOREIGN KEY ("tenant_id","category_id") REFERENCES "contracts"."document_categories"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_links" ADD CONSTRAINT "document_links_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_links" ADD CONSTRAINT "document_links_chain_fk" FOREIGN KEY ("tenant_id","chain_id") REFERENCES "contracts"."document_index"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_links" ADD CONSTRAINT "document_links_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_links" ADD CONSTRAINT "document_links_supplier_fk" FOREIGN KEY ("tenant_id","supplier_id") REFERENCES "contracts"."suppliers"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_links" ADD CONSTRAINT "document_links_price_registration_fk" FOREIGN KEY ("tenant_id","price_registration_id") REFERENCES "contracts"."price_registrations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_links" ADD CONSTRAINT "document_links_change_fk" FOREIGN KEY ("tenant_id","contract_change_id") REFERENCES "contracts"."contract_changes"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_links" ADD CONSTRAINT "document_links_inspection_fk" FOREIGN KEY ("tenant_id","inspection_id") REFERENCES "contracts"."inspections"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_sequences" ADD CONSTRAINT "document_sequences_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."general_documents" ADD CONSTRAINT "general_documents_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."general_documents" ADD CONSTRAINT "general_documents_file_fk" FOREIGN KEY ("tenant_id","file_id") REFERENCES "core"."files"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."general_documents" ADD CONSTRAINT "general_documents_unit_fk" FOREIGN KEY ("tenant_id","organizational_unit_id") REFERENCES "core"."organizational_units"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."general_documents" ADD CONSTRAINT "general_documents_supersedes_fk" FOREIGN KEY ("tenant_id","supersedes_id") REFERENCES "contracts"."general_documents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "holidays_tenant_day_idx" ON "core"."holidays" USING btree ("tenant_id","day");--> statement-breakpoint
CREATE UNIQUE INDEX "document_access_grants_membership_key" ON "contracts"."document_access_grants" USING btree ("chain_id","membership_id") WHERE "contracts"."document_access_grants"."membership_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "document_access_grants_role_key" ON "contracts"."document_access_grants" USING btree ("chain_id","role_id") WHERE "contracts"."document_access_grants"."role_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "document_access_grants_unit_key" ON "contracts"."document_access_grants" USING btree ("chain_id","organizational_unit_id") WHERE "contracts"."document_access_grants"."organizational_unit_id" is not null;--> statement-breakpoint
CREATE INDEX "document_access_grants_chain_idx" ON "contracts"."document_access_grants" USING btree ("tenant_id","chain_id");--> statement-breakpoint
CREATE UNIQUE INDEX "document_index_contract_document_key" ON "contracts"."document_index" USING btree ("contract_document_id") WHERE "contracts"."document_index"."contract_document_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "document_index_supplier_document_key" ON "contracts"."document_index" USING btree ("supplier_document_id") WHERE "contracts"."document_index"."supplier_document_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "document_index_pr_document_key" ON "contracts"."document_index" USING btree ("price_registration_document_id") WHERE "contracts"."document_index"."price_registration_document_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "document_index_evidence_key" ON "contracts"."document_index" USING btree ("inspection_evidence_id") WHERE "contracts"."document_index"."inspection_evidence_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "document_index_general_document_key" ON "contracts"."document_index" USING btree ("general_document_id") WHERE "contracts"."document_index"."general_document_id" is not null;--> statement-breakpoint
CREATE INDEX "document_index_chain_idx" ON "contracts"."document_index" USING btree ("tenant_id","chain_id");--> statement-breakpoint
CREATE INDEX "document_index_current_idx" ON "contracts"."document_index" USING btree ("tenant_id","is_current","category_id");--> statement-breakpoint
CREATE INDEX "document_index_contract_idx" ON "contracts"."document_index" USING btree ("tenant_id","contract_id");--> statement-breakpoint
CREATE INDEX "document_index_supplier_idx" ON "contracts"."document_index" USING btree ("tenant_id","supplier_id");--> statement-breakpoint
CREATE INDEX "document_index_valid_until_idx" ON "contracts"."document_index" USING btree ("tenant_id","valid_until");--> statement-breakpoint
CREATE INDEX "document_index_protocol_idx" ON "contracts"."document_index" USING btree ("tenant_id","protocol");--> statement-breakpoint
CREATE INDEX "document_index_search_idx" ON "contracts"."document_index" USING gin ("search_vector");--> statement-breakpoint
CREATE INDEX "document_index_tags_idx" ON "contracts"."document_index" USING gin ("tags");--> statement-breakpoint
CREATE UNIQUE INDEX "document_links_contract_key" ON "contracts"."document_links" USING btree ("chain_id","contract_id") WHERE "contracts"."document_links"."contract_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "document_links_supplier_key" ON "contracts"."document_links" USING btree ("chain_id","supplier_id") WHERE "contracts"."document_links"."supplier_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "document_links_price_registration_key" ON "contracts"."document_links" USING btree ("chain_id","price_registration_id") WHERE "contracts"."document_links"."price_registration_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "document_links_change_key" ON "contracts"."document_links" USING btree ("chain_id","contract_change_id") WHERE "contracts"."document_links"."contract_change_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "document_links_inspection_key" ON "contracts"."document_links" USING btree ("chain_id","inspection_id") WHERE "contracts"."document_links"."inspection_id" is not null;--> statement-breakpoint
CREATE INDEX "document_links_chain_idx" ON "contracts"."document_links" USING btree ("tenant_id","chain_id");--> statement-breakpoint
CREATE UNIQUE INDEX "general_documents_supersedes_key" ON "contracts"."general_documents" USING btree ("supersedes_id") WHERE "contracts"."general_documents"."supersedes_id" is not null;--> statement-breakpoint
CREATE INDEX "general_documents_unit_idx" ON "contracts"."general_documents" USING btree ("tenant_id","organizational_unit_id");--> statement-breakpoint
ALTER TABLE "contracts"."supplier_documents" ADD CONSTRAINT "supplier_documents_supersedes_fk" FOREIGN KEY ("tenant_id","supersedes_id") REFERENCES "contracts"."supplier_documents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_documents_supersedes_key" ON "contracts"."supplier_documents" USING btree ("supersedes_id") WHERE "contracts"."supplier_documents"."supersedes_id" is not null;--> statement-breakpoint
ALTER TABLE "contracts"."supplier_documents" ADD CONSTRAINT "supplier_documents_version_check" CHECK ("contracts"."supplier_documents"."version" > 0);--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Fase 10, entrega 1: gestão documental e calendário institucional. Os cadastros de documento
-- de cada módulo continuam donos do arquivo; o índice documental recebe uma linha por versão,
-- mantida pelos gatilhos abaixo, com os dados transversais. A busca usa tsvector em português
-- sem acentos (unaccent) e trigramas para número e protocolo.
-- ---------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA public;
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;
--> statement-breakpoint
-- unaccent() é STABLE (depende do dicionário); com o dicionário explícito pode ser usada em
-- índice e coluna calculada.
CREATE FUNCTION core.immutable_unaccent(text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT AS $$
  SELECT public.unaccent('public.unaccent'::regdictionary, $1)
$$;
--> statement-breakpoint
-- Configuração de busca em português que ignora acentos na indexação e na consulta; o trecho
-- destacado (ts_headline) sai do texto original, com acentos.
CREATE TEXT SEARCH CONFIGURATION core.portuguese_unaccent (COPY = pg_catalog.portuguese);
--> statement-breakpoint
ALTER TEXT SEARCH CONFIGURATION core.portuguese_unaccent
  ALTER MAPPING FOR hword, hword_part, word WITH public.unaccent, portuguese_stem;
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Calendário: feriados nacionais fixos calculados; os demais em core.holidays (RLS por órgão).
-- Contagem de prazo (Lei 14.133, art. 183; Lei 9.784, art. 66): exclui o dia do começo, inclui o
-- do vencimento e, se o vencimento cair em dia sem expediente, prorroga para o primeiro dia útil.
-- ---------------------------------------------------------------------------
CREATE FUNCTION core.is_national_holiday(d date) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT AS $$
  SELECT to_char(d, 'MM-DD') IN ('01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '12-25')
    OR (to_char(d, 'MM-DD') = '11-20' AND extract(year FROM d) >= 2024)
$$;
--> statement-breakpoint
COMMENT ON FUNCTION core.is_national_holiday(date) IS
  'Feriados nacionais fixos: Leis 662/1949 e 6.802/1980; 20 de novembro pela Lei 14.759/2023 (a partir de 2024). Carnaval, Sexta da Paixão e Corpus Christi são cadastrados pelo órgão.';
--> statement-breakpoint
CREATE FUNCTION core.is_business_day(d date, p_organization uuid DEFAULT NULL) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT extract(isodow FROM d) < 6
    AND NOT core.is_national_holiday(d)
    AND NOT EXISTS (
      SELECT 1 FROM core.holidays h
      WHERE h.day = d AND h.active
        AND (h.organization_id IS NULL OR h.organization_id = p_organization)
    )
$$;
--> statement-breakpoint
CREATE FUNCTION core.next_business_day(d date, p_organization uuid DEFAULT NULL) RETURNS date
LANGUAGE plpgsql STABLE AS $$
DECLARE
  r date := d;
BEGIN
  WHILE NOT core.is_business_day(r, p_organization) LOOP
    r := r + 1;
  END LOOP;
  RETURN r;
END
$$;
--> statement-breakpoint
-- Vencimento de um prazo de p_days dias contado a partir de p_start (exclusive).
CREATE FUNCTION core.deadline_on(p_start date, p_days integer, p_business boolean,
  p_organization uuid DEFAULT NULL) RETURNS date
LANGUAGE plpgsql STABLE AS $$
DECLARE
  r date := p_start;
  n integer := 0;
BEGIN
  IF p_days IS NULL OR p_days < 0 THEN
    RAISE EXCEPTION 'prazo inválido: %', p_days USING ERRCODE = '22023';
  END IF;
  IF NOT p_business THEN
    RETURN core.next_business_day(p_start + p_days, p_organization);
  END IF;
  WHILE n < p_days LOOP
    r := r + 1;
    IF core.is_business_day(r, p_organization) THEN
      n := n + 1;
    END IF;
  END LOOP;
  RETURN r;
END
$$;
--> statement-breakpoint
-- Dias úteis entre duas datas (exclui a inicial, inclui a final); negativo se invertidas.
CREATE FUNCTION core.business_days_between(p_from date, p_to date, p_organization uuid DEFAULT NULL)
RETURNS integer
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN p_to >= p_from THEN
      (SELECT count(*)::int FROM generate_series(p_from + 1, p_to, interval '1 day') g(d)
       WHERE core.is_business_day(g.d::date, p_organization))
    ELSE
      -(SELECT count(*)::int FROM generate_series(p_to + 1, p_from, interval '1 day') g(d)
        WHERE core.is_business_day(g.d::date, p_organization))
    END
$$;
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Cadeia de versões das certidões do fornecedor (antes só havia current/superseded): cada
-- certidão de um tipo aponta a anterior do mesmo fornecedor e tipo, pela ordem de inclusão.
-- ---------------------------------------------------------------------------
ALTER TABLE contracts.supplier_documents NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
WITH ordered AS (
  SELECT id,
    lag(id) OVER w AS previous_id,
    row_number() OVER w AS position
  FROM contracts.supplier_documents
  WHERE kind IN ('cnd_federal', 'cnd_estadual', 'cnd_municipal', 'cndt', 'crf_fgts')
  WINDOW w AS (PARTITION BY tenant_id, supplier_id, kind ORDER BY created_at, id)
)
UPDATE contracts.supplier_documents d
SET supersedes_id = o.previous_id, version = o.position
FROM ordered o
WHERE o.id = d.id AND o.position > 1;
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Protocolo documental por órgão e ano
-- ---------------------------------------------------------------------------
CREATE FUNCTION contracts.next_document_protocol(p_tenant uuid, p_on date) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  y integer := extract(year FROM p_on)::int;
  v integer;
BEGIN
  INSERT INTO contracts.document_sequences (tenant_id, year, last_value)
  VALUES (p_tenant, y, 1)
  ON CONFLICT (tenant_id, year) DO UPDATE SET last_value = contracts.document_sequences.last_value + 1
  RETURNING last_value INTO v;
  RETURN format('DOC-%s-%s', y, lpad(v::text, 6, '0'));
END
$$;
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Índice documental: inclusão e atualização a partir dos cadastros de origem
-- ---------------------------------------------------------------------------
-- As colunas de origem só mudam com a marca contracts.document_sync ligada (gatilhos abaixo).
CREATE FUNCTION contracts.document_index_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coalesce(current_setting('contracts.document_sync', true), '') <> 'on' AND (
    NEW.source IS DISTINCT FROM OLD.source
    OR NEW.contract_document_id IS DISTINCT FROM OLD.contract_document_id
    OR NEW.supplier_document_id IS DISTINCT FROM OLD.supplier_document_id
    OR NEW.price_registration_document_id IS DISTINCT FROM OLD.price_registration_document_id
    OR NEW.inspection_evidence_id IS DISTINCT FROM OLD.inspection_evidence_id
    OR NEW.general_document_id IS DISTINCT FROM OLD.general_document_id
    OR NEW.chain_id IS DISTINCT FROM OLD.chain_id
    OR NEW.protocol IS DISTINCT FROM OLD.protocol
    OR NEW.kind IS DISTINCT FROM OLD.kind
    OR NEW.title IS DISTINCT FROM OLD.title
    OR NEW.description IS DISTINCT FROM OLD.description
    OR NEW.document_number IS DISTINCT FROM OLD.document_number
    OR NEW.document_date IS DISTINCT FROM OLD.document_date
    OR NEW.valid_until IS DISTINCT FROM OLD.valid_until
    OR NEW.version IS DISTINCT FROM OLD.version
    OR NEW.origin_status IS DISTINCT FROM OLD.origin_status
    OR NEW.is_current IS DISTINCT FROM OLD.is_current
    OR NEW.file_id IS DISTINCT FROM OLD.file_id
    OR NEW.contract_id IS DISTINCT FROM OLD.contract_id
    OR NEW.supplier_id IS DISTINCT FROM OLD.supplier_id
    OR NEW.price_registration_id IS DISTINCT FROM OLD.price_registration_id
    OR NEW.inspection_id IS DISTINCT FROM OLD.inspection_id
    OR NEW.organizational_unit_id IS DISTINCT FROM OLD.organizational_unit_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.created_by IS DISTINCT FROM OLD.created_by
  ) THEN
    RAISE EXCEPTION 'os dados de origem do índice documental só mudam pelo cadastro de origem'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER document_index_guard BEFORE UPDATE ON contracts.document_index
  FOR EACH ROW EXECUTE FUNCTION contracts.document_index_guard();
--> statement-breakpoint
-- Texto pesquisável: protocolo, título e número (peso A); descrição e etiquetas (B); texto
-- extraído do arquivo (C, até 200 mil caracteres).
CREATE FUNCTION contracts.document_index_search_vector() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.search_vector :=
    setweight(to_tsvector('core.portuguese_unaccent', concat_ws(' ', NEW.protocol, NEW.title, NEW.document_number)), 'A')
    || setweight(to_tsvector('core.portuguese_unaccent', concat_ws(' ', NEW.description, array_to_string(NEW.tags, ' '))), 'B')
    || setweight(to_tsvector('core.portuguese_unaccent', left(coalesce(NEW.extracted_text, ''), 200000)), 'C');
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER document_index_search_vector BEFORE INSERT OR UPDATE ON contracts.document_index
  FOR EACH ROW EXECUTE FUNCTION contracts.document_index_search_vector();
--> statement-breakpoint
-- Inclui ou atualiza a linha do índice de uma versão. Na primeira gravação de uma versão que
-- substitui outra, herda a cadeia, o protocolo e os dados transversais da anterior (a análise
-- volta a "não submetido": versão nova pede análise nova).
CREATE FUNCTION contracts.document_index_upsert(
  p_tenant uuid, p_source text, p_origin uuid, p_supersedes uuid, p_kind text, p_title text,
  p_description text, p_number text, p_date date, p_valid date, p_version integer,
  p_origin_status text, p_file uuid, p_contract uuid, p_supplier uuid, p_registration uuid,
  p_inspection uuid, p_unit uuid, p_created_at timestamptz, p_created_by uuid
) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  existing uuid;
  prev contracts.document_index%ROWTYPE;
  new_id uuid;
  previous_flag text := coalesce(current_setting('contracts.document_sync', true), '');
  col text := CASE p_source
    WHEN 'contrato' THEN 'contract_document_id'
    WHEN 'fornecedor' THEN 'supplier_document_id'
    WHEN 'ata' THEN 'price_registration_document_id'
    WHEN 'evidencia' THEN 'inspection_evidence_id'
    WHEN 'avulso' THEN 'general_document_id'
  END;
  category uuid;
BEGIN
  IF col IS NULL THEN
    RAISE EXCEPTION 'origem documental desconhecida: %', p_source;
  END IF;
  EXECUTE format('SELECT id FROM contracts.document_index WHERE %I = $1', col)
    INTO existing USING p_origin;
  PERFORM set_config('contracts.document_sync', 'on', true);
  IF existing IS NOT NULL THEN
    UPDATE contracts.document_index SET
      kind = p_kind, title = p_title, description = p_description, document_number = p_number,
      document_date = p_date, valid_until = p_valid, version = p_version,
      origin_status = p_origin_status, is_current = (p_origin_status = 'current'),
      file_id = p_file, contract_id = p_contract, supplier_id = p_supplier,
      price_registration_id = p_registration, inspection_id = p_inspection,
      organizational_unit_id = p_unit, updated_at = now()
    WHERE id = existing;
  ELSE
    IF p_supersedes IS NOT NULL THEN
      EXECUTE format('SELECT * FROM contracts.document_index WHERE %I = $1', col)
        INTO prev USING p_supersedes;
    END IF;
    new_id := uuidv7();
    IF prev.id IS NULL THEN
      SELECT m.category_id INTO category FROM contracts.document_kind_categories m
      WHERE m.tenant_id = p_tenant AND m.source = p_source AND m.kind = p_kind;
    END IF;
    INSERT INTO contracts.document_index (
      id, tenant_id, source, contract_document_id, supplier_document_id,
      price_registration_document_id, inspection_evidence_id, general_document_id, chain_id,
      protocol, kind, title, description, document_number, document_date, valid_until, version,
      origin_status, is_current, file_id, contract_id, supplier_id, price_registration_id,
      inspection_id, organizational_unit_id, category_id, competence, received_on, tags,
      access_level, access_basis, access_until, review_status, reviewer_membership_id,
      lifecycle_status, lifecycle_reason, created_at, created_by, updated_at, updated_by)
    VALUES (
      new_id, p_tenant, p_source,
      CASE WHEN p_source = 'contrato' THEN p_origin END,
      CASE WHEN p_source = 'fornecedor' THEN p_origin END,
      CASE WHEN p_source = 'ata' THEN p_origin END,
      CASE WHEN p_source = 'evidencia' THEN p_origin END,
      CASE WHEN p_source = 'avulso' THEN p_origin END,
      coalesce(prev.chain_id, new_id),
      coalesce(prev.protocol, contracts.next_document_protocol(p_tenant, coalesce(p_created_at, now())::date)),
      p_kind, p_title, p_description, p_number, p_date, p_valid, p_version,
      p_origin_status, p_origin_status = 'current', p_file, p_contract, p_supplier, p_registration,
      p_inspection, p_unit,
      CASE WHEN prev.id IS NULL THEN category ELSE prev.category_id END,
      prev.competence, coalesce(p_created_at, now())::date, coalesce(prev.tags, '{}'::text[]),
      coalesce(prev.access_level, 'interno'), prev.access_basis, prev.access_until,
      'nao_submetido', prev.reviewer_membership_id,
      coalesce(prev.lifecycle_status, 'ativo'), prev.lifecycle_reason,
      coalesce(p_created_at, now()), p_created_by, now(), p_created_by);
  END IF;
  PERFORM set_config('contracts.document_sync', previous_flag, true);
END
$$;
--> statement-breakpoint
CREATE FUNCTION contracts.document_status(p_status text, p_deleted timestamptz) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN p_deleted IS NOT NULL THEN 'removed'
    WHEN p_status IN ('ativa', 'current') THEN 'current'
    WHEN p_status IN ('cancelada', 'cancelled') THEN 'cancelled'
    ELSE p_status
  END
$$;
--> statement-breakpoint
CREATE FUNCTION contracts.supplier_document_title(p_kind text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_kind
    WHEN 'cnd_federal' THEN 'Certidão de regularidade federal'
    WHEN 'cnd_estadual' THEN 'Certidão de regularidade estadual'
    WHEN 'cnd_municipal' THEN 'Certidão de regularidade municipal'
    WHEN 'cndt' THEN 'Certidão negativa de débitos trabalhistas'
    WHEN 'crf_fgts' THEN 'Certificado de regularidade do FGTS'
    WHEN 'contrato_social' THEN 'Contrato social'
    WHEN 'procuracao' THEN 'Procuração'
    WHEN 'representacao' THEN 'Documento de representação'
    ELSE 'Documento do fornecedor'
  END
$$;
--> statement-breakpoint
CREATE FUNCTION contracts.index_contract_document() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM contracts.document_index_upsert(NEW.tenant_id, 'contrato', NEW.id, NEW.supersedes_id,
    NEW.kind, NEW.title, NEW.description, NULL, NEW.document_date, NULL, NEW.version,
    contracts.document_status(NEW.status, NEW.deleted_at), NEW.file_id, NEW.contract_id, NULL,
    NULL, NULL,
    (SELECT c.managing_unit_id FROM contracts.contracts c WHERE c.id = NEW.contract_id),
    NEW.created_at, NEW.created_by);
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE FUNCTION contracts.index_supplier_document() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM contracts.document_index_upsert(NEW.tenant_id, 'fornecedor', NEW.id, NEW.supersedes_id,
    NEW.kind, coalesce(nullif(btrim(NEW.description), ''), contracts.supplier_document_title(NEW.kind)),
    NEW.notes, NEW.number, NEW.issued_on, NEW.valid_until, NEW.version,
    contracts.document_status(NEW.status, NEW.deleted_at), NEW.file_id, NULL, NEW.supplier_id,
    NULL, NULL, NULL, NEW.created_at, NEW.created_by);
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE FUNCTION contracts.index_price_registration_document() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM contracts.document_index_upsert(NEW.tenant_id, 'ata', NEW.id, NEW.supersedes_id,
    NEW.kind, NEW.title, NEW.description, NULL, NEW.document_date, NULL, NEW.version,
    contracts.document_status(NEW.status, NEW.deleted_at), NEW.file_id, NULL, NULL,
    NEW.price_registration_id, NULL, NULL, NEW.created_at, NEW.created_by);
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE FUNCTION contracts.index_inspection_evidence() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM contracts.document_index_upsert(NEW.tenant_id, 'evidencia', NEW.id, NULL,
    'evidencia',
    coalesce(nullif(btrim(NEW.description), ''),
      (SELECT f.original_name FROM core.files f WHERE f.id = NEW.file_id), 'Evidência'),
    NEW.description, NULL, NEW.captured_at::date, NULL, 1,
    contracts.document_status(NEW.status, NULL), NEW.file_id, NEW.contract_id, NULL, NULL,
    NEW.inspection_id,
    (SELECT c.managing_unit_id FROM contracts.contracts c WHERE c.id = NEW.contract_id),
    NEW.created_at, NEW.created_by);
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE FUNCTION contracts.index_general_document() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM contracts.document_index_upsert(NEW.tenant_id, 'avulso', NEW.id, NEW.supersedes_id,
    NEW.kind, NEW.title, NEW.description, NEW.document_number, NEW.document_date,
    NEW.valid_until, NEW.version, contracts.document_status(NEW.status, NEW.deleted_at),
    NEW.file_id, NULL, NULL, NULL, NULL, NEW.organizational_unit_id, NEW.created_at,
    NEW.created_by);
  RETURN NULL;
END
$$;
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Categorias padrão do órgão e correspondência com os tipos (a migração e o seed chamam a mesma
-- função). Idempotente: não sobrescreve o que o órgão já ajustou. Sem prazos de guarda: a
-- temporalidade depende da tabela aprovada pelo órgão.
-- ---------------------------------------------------------------------------
CREATE FUNCTION contracts.seed_document_categories(p_tenant uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO contracts.document_categories (tenant_id, code, name, expiry_alert_days, is_system)
  VALUES
    (p_tenant, 'contratos', 'Contratos', NULL, true),
    (p_tenant, 'editais', 'Editais', NULL, true),
    (p_tenant, 'termos_referencia', 'Termos de referência', NULL, true),
    (p_tenant, 'estudos_tecnicos', 'Estudos técnicos e planejamento', NULL, true),
    (p_tenant, 'documentos_fornecedor', 'Documentos de fornecedores', NULL, true),
    (p_tenant, 'certidoes', 'Certidões', 30, true),
    (p_tenant, 'garantias', 'Garantias', 30, true),
    (p_tenant, 'notas_fiscais', 'Notas fiscais', NULL, true),
    (p_tenant, 'empenhos', 'Empenhos', NULL, true),
    (p_tenant, 'liquidacoes', 'Liquidações', NULL, true),
    (p_tenant, 'pagamentos', 'Pagamentos', NULL, true),
    (p_tenant, 'relatorios_fiscalizacao', 'Relatórios de fiscalização', NULL, true),
    (p_tenant, 'evidencias', 'Evidências da fiscalização', NULL, true),
    (p_tenant, 'notificacoes', 'Notificações', NULL, true),
    (p_tenant, 'pareceres_tecnicos', 'Pareceres técnicos', NULL, true),
    (p_tenant, 'pareceres_juridicos', 'Pareceres jurídicos', NULL, true),
    (p_tenant, 'termos_aditivos', 'Termos aditivos', NULL, true),
    (p_tenant, 'apostilamentos', 'Apostilamentos', NULL, true),
    (p_tenant, 'atas_registro_precos', 'Atas de registro de preços', NULL, true),
    (p_tenant, 'autorizacoes', 'Autorizações e atos', NULL, true),
    (p_tenant, 'publicacoes', 'Publicações', NULL, true),
    (p_tenant, 'processos_administrativos', 'Processos administrativos', NULL, true),
    (p_tenant, 'relatorios', 'Relatórios', NULL, true),
    (p_tenant, 'outros', 'Outros', NULL, true)
  ON CONFLICT (tenant_id, code) DO NOTHING;

  INSERT INTO contracts.document_kind_categories (tenant_id, source, kind, category_id)
  SELECT p_tenant, m.source, m.kind, c.id
  FROM (VALUES
    ('contrato', 'contrato_assinado', 'contratos'),
    ('contrato', 'edital', 'editais'),
    ('contrato', 'termo_referencia', 'termos_referencia'),
    ('contrato', 'estudo_tecnico_preliminar', 'estudos_tecnicos'),
    ('contrato', 'documento_formalizacao_demanda', 'estudos_tecnicos'),
    ('contrato', 'proposta_comercial', 'documentos_fornecedor'),
    ('contrato', 'planilha_custos', 'documentos_fornecedor'),
    ('contrato', 'parecer_juridico', 'pareceres_juridicos'),
    ('contrato', 'nota_empenho', 'empenhos'),
    ('contrato', 'publicacao', 'publicacoes'),
    ('contrato', 'portaria_designacao', 'autorizacoes'),
    ('contrato', 'ordem_servico', 'autorizacoes'),
    ('contrato', 'solicitacao_alteracao', 'processos_administrativos'),
    ('contrato', 'justificativa', 'processos_administrativos'),
    ('contrato', 'parecer_tecnico', 'pareceres_tecnicos'),
    ('contrato', 'manifestacao_financeira', 'pareceres_tecnicos'),
    ('contrato', 'memoria_calculo', 'processos_administrativos'),
    ('contrato', 'autorizacao', 'autorizacoes'),
    ('contrato', 'decisao', 'autorizacoes'),
    ('contrato', 'termo_aditivo', 'termos_aditivos'),
    ('contrato', 'apostila', 'apostilamentos'),
    ('contrato', 'convencao_coletiva', 'outros'),
    ('contrato', 'outro', 'outros'),
    ('fornecedor', 'cnd_federal', 'certidoes'),
    ('fornecedor', 'cnd_estadual', 'certidoes'),
    ('fornecedor', 'cnd_municipal', 'certidoes'),
    ('fornecedor', 'cndt', 'certidoes'),
    ('fornecedor', 'crf_fgts', 'certidoes'),
    ('fornecedor', 'contrato_social', 'documentos_fornecedor'),
    ('fornecedor', 'procuracao', 'documentos_fornecedor'),
    ('fornecedor', 'representacao', 'documentos_fornecedor'),
    ('fornecedor', 'outro', 'documentos_fornecedor'),
    ('ata', 'ata_assinada', 'atas_registro_precos'),
    ('ata', 'edital', 'editais'),
    ('ata', 'termo_referencia', 'termos_referencia'),
    ('ata', 'proposta', 'documentos_fornecedor'),
    ('ata', 'publicacao', 'publicacoes'),
    ('ata', 'intencao_registro_precos', 'atas_registro_precos'),
    ('ata', 'pedido_adesao', 'atas_registro_precos'),
    ('ata', 'aceite_gerenciador', 'atas_registro_precos'),
    ('ata', 'aceite_fornecedor', 'atas_registro_precos'),
    ('ata', 'concordancia_orgao', 'atas_registro_precos'),
    ('ata', 'pesquisa_precos', 'estudos_tecnicos'),
    ('ata', 'planilha_custos', 'atas_registro_precos'),
    ('ata', 'parecer_juridico', 'pareceres_juridicos'),
    ('ata', 'parecer_tecnico', 'pareceres_tecnicos'),
    ('ata', 'notificacao', 'notificacoes'),
    ('ata', 'defesa', 'notificacoes'),
    ('ata', 'decisao', 'autorizacoes'),
    ('ata', 'termo_prorrogacao', 'atas_registro_precos'),
    ('ata', 'outro', 'outros'),
    ('evidencia', 'evidencia', 'evidencias'),
    ('avulso', 'processo_administrativo', 'processos_administrativos'),
    ('avulso', 'oficio', 'processos_administrativos'),
    ('avulso', 'memorando', 'processos_administrativos'),
    ('avulso', 'despacho', 'processos_administrativos'),
    ('avulso', 'parecer_tecnico', 'pareceres_tecnicos'),
    ('avulso', 'parecer_juridico', 'pareceres_juridicos'),
    ('avulso', 'autorizacao', 'autorizacoes'),
    ('avulso', 'publicacao', 'publicacoes'),
    ('avulso', 'certidao', 'certidoes'),
    ('avulso', 'garantia', 'garantias'),
    ('avulso', 'relatorio', 'relatorios'),
    ('avulso', 'ata_reuniao', 'processos_administrativos'),
    ('avulso', 'notificacao', 'notificacoes'),
    ('avulso', 'normativo', 'outros'),
    ('avulso', 'outro', 'outros')
  ) AS m(source, kind, category_code)
  JOIN contracts.document_categories c ON c.tenant_id = p_tenant AND c.code = m.category_code
  ON CONFLICT (tenant_id, source, kind) DO NOTHING;
END
$$;
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Preenchimento: categorias de todos os órgãos e índice dos documentos que já existem (antes do
-- RLS das tabelas novas; as de origem ficam sem FORCE só durante esta migração).
-- ---------------------------------------------------------------------------
ALTER TABLE core.tenants NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.files NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE contracts.contracts NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE contracts.contract_documents NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE contracts.price_registration_documents NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE contracts.inspection_evidences NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT contracts.seed_document_categories(t.id) FROM core.tenants t;
--> statement-breakpoint
-- Versões em ordem de inclusão (a anterior entra antes de quem a substitui).
SELECT contracts.document_index_upsert(d.tenant_id, 'contrato', d.id, d.supersedes_id, d.kind,
  d.title, d.description, NULL, d.document_date, NULL, d.version,
  contracts.document_status(d.status, d.deleted_at), d.file_id, d.contract_id, NULL, NULL, NULL,
  c.managing_unit_id, d.created_at, d.created_by)
FROM contracts.contract_documents d JOIN contracts.contracts c ON c.id = d.contract_id
ORDER BY d.version, d.created_at, d.id;
--> statement-breakpoint
SELECT contracts.document_index_upsert(d.tenant_id, 'fornecedor', d.id, d.supersedes_id, d.kind,
  coalesce(nullif(btrim(d.description), ''), contracts.supplier_document_title(d.kind)), d.notes,
  d.number, d.issued_on, d.valid_until, d.version, contracts.document_status(d.status, d.deleted_at),
  d.file_id, NULL, d.supplier_id, NULL, NULL, NULL, d.created_at, d.created_by)
FROM contracts.supplier_documents d
ORDER BY d.version, d.created_at, d.id;
--> statement-breakpoint
SELECT contracts.document_index_upsert(d.tenant_id, 'ata', d.id, d.supersedes_id, d.kind, d.title,
  d.description, NULL, d.document_date, NULL, d.version,
  contracts.document_status(d.status, d.deleted_at), d.file_id, NULL, NULL,
  d.price_registration_id, NULL, NULL, d.created_at, d.created_by)
FROM contracts.price_registration_documents d
ORDER BY d.version, d.created_at, d.id;
--> statement-breakpoint
SELECT contracts.document_index_upsert(e.tenant_id, 'evidencia', e.id, NULL, 'evidencia',
  coalesce(nullif(btrim(e.description), ''), f.original_name, 'Evidência'), e.description, NULL,
  e.captured_at::date, NULL, 1, contracts.document_status(e.status, NULL), e.file_id,
  e.contract_id, NULL, NULL, e.inspection_id, c.managing_unit_id, e.created_at, e.created_by)
FROM contracts.inspection_evidences e
JOIN contracts.contracts c ON c.id = e.contract_id
LEFT JOIN core.files f ON f.id = e.file_id
ORDER BY e.created_at, e.id;
--> statement-breakpoint
ALTER TABLE core.tenants FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.files FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE contracts.contracts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE contracts.contract_documents FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE contracts.supplier_documents FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE contracts.price_registration_documents FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE contracts.inspection_evidences FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TRIGGER index_contract_document AFTER INSERT OR UPDATE ON contracts.contract_documents
  FOR EACH ROW EXECUTE FUNCTION contracts.index_contract_document();
--> statement-breakpoint
CREATE TRIGGER index_supplier_document AFTER INSERT OR UPDATE ON contracts.supplier_documents
  FOR EACH ROW EXECUTE FUNCTION contracts.index_supplier_document();
--> statement-breakpoint
CREATE TRIGGER index_price_registration_document AFTER INSERT OR UPDATE ON contracts.price_registration_documents
  FOR EACH ROW EXECUTE FUNCTION contracts.index_price_registration_document();
--> statement-breakpoint
CREATE TRIGGER index_inspection_evidence AFTER INSERT OR UPDATE ON contracts.inspection_evidences
  FOR EACH ROW EXECUTE FUNCTION contracts.index_inspection_evidence();
--> statement-breakpoint
CREATE TRIGGER index_general_document AFTER INSERT OR UPDATE ON contracts.general_documents
  FOR EACH ROW EXECUTE FUNCTION contracts.index_general_document();
--> statement-breakpoint
-- A substituição de documento avulso só aponta versão vigente do mesmo órgão, e a numeração
-- segue a anterior.
CREATE FUNCTION contracts.general_document_version() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  prev contracts.general_documents%ROWTYPE;
BEGIN
  IF NEW.supersedes_id IS NULL THEN
    NEW.version := 1;
    RETURN NEW;
  END IF;
  SELECT * INTO prev FROM contracts.general_documents WHERE id = NEW.supersedes_id FOR UPDATE;
  IF prev.status <> 'current' OR prev.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'só a versão vigente pode ser substituída' USING ERRCODE = '23514',
      CONSTRAINT = 'general_documents_supersedes_current';
  END IF;
  NEW.version := prev.version + 1;
  UPDATE contracts.general_documents SET status = 'superseded', updated_by = NEW.created_by
  WHERE id = prev.id;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER general_document_version BEFORE INSERT ON contracts.general_documents
  FOR EACH ROW EXECUTE FUNCTION contracts.general_document_version();
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- RLS e privilégios
-- ---------------------------------------------------------------------------
SELECT core.apply_tenant_rls('core.holidays');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.document_categories');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.document_kind_categories');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.document_sequences');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.general_documents');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.document_index');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.document_links');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.document_access_grants');
--> statement-breakpoint
-- Documentos, índice e categorias não são apagados (cancelamento, situação ou desativação).
-- Vínculos e concessões de acesso podem ser retirados (com auditoria na aplicação).
REVOKE DELETE, TRUNCATE ON contracts.document_categories, contracts.general_documents,
  contracts.document_index, contracts.document_sequences FROM nexmind_app;
--> statement-breakpoint
REVOKE TRUNCATE ON core.holidays, contracts.document_kind_categories, contracts.document_links,
  contracts.document_access_grants FROM nexmind_app;
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON core.holidays FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.document_categories FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.document_kind_categories FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.general_documents FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.document_index FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION core.immutable_unaccent(text), core.is_national_holiday(date),
  core.is_business_day(date, uuid), core.next_business_day(date, uuid),
  core.deadline_on(date, integer, boolean, uuid), core.business_days_between(date, date, uuid)
  TO nexmind_app, nexmind_readonly;
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Permissões (módulo contracts.documents; calendário no core) e perfis padrão
-- ---------------------------------------------------------------------------
INSERT INTO core.permissions (code, module_code, description, requires_reason) VALUES
  ('core:holiday:manage', 'core', 'Cadastrar feriados, pontos facultativos e dias sem expediente do órgão', false),
  ('contracts:document:review', 'contracts.documents', 'Submeter documentos à análise e registrar parecer quando designado', false),
  ('contracts:document:restricted', 'contracts.documents', 'Ver documentos de acesso restrito do órgão', false),
  ('contracts:document:archive', 'contracts.documents', 'Arquivar e desarquivar documentos', true),
  ('contracts:document:retention', 'contracts.documents', 'Configurar categorias, temporalidade e listagens de eliminação', false),
  ('contracts:document:process', 'contracts.documents', 'Reprocessar a extração de texto e confirmar dados extraídos', false)
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
ALTER TABLE core.roles NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.role_permissions NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Mesma tabela de DOCUMENTS_ROLE_GRANTS (src/seed/catalog.ts).
WITH grants(role_code, permission_code) AS (
  SELECT 'tenant_admin', p FROM unnest(ARRAY['core:holiday:manage', 'contracts:document:restricted', 'contracts:document:archive', 'contracts:document:retention', 'contracts:document:process']) p
  UNION ALL
  SELECT 'contracts_office', p FROM unnest(ARRAY['contracts:document:review', 'contracts:document:restricted', 'contracts:document:archive', 'contracts:document:process']) p
  UNION ALL
  SELECT r, 'contracts:document:review' FROM unnest(ARRAY['contract_manager', 'procurement_agent', 'finance', 'legal']) r
  UNION ALL
  SELECT r, 'contracts:document:restricted' FROM unnest(ARRAY['competent_authority', 'internal_control']) r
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
