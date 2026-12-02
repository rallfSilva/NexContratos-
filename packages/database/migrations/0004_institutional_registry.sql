CREATE TABLE "contracts"."supplier_bank_accounts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"bank_code" text NOT NULL,
	"bank_name" text,
	"account_type" text NOT NULL,
	"branch_encrypted" text NOT NULL,
	"account_encrypted" text NOT NULL,
	"account_last4" text NOT NULL,
	"pix_key_encrypted" text,
	"is_primary" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "supplier_bank_accounts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "supplier_bank_accounts_bank_code_format" CHECK ("contracts"."supplier_bank_accounts"."bank_code" ~ '^[0-9]{3}$'),
	CONSTRAINT "supplier_bank_accounts_type_check" CHECK ("contracts"."supplier_bank_accounts"."account_type" in ('corrente', 'poupanca', 'pagamento')),
	CONSTRAINT "supplier_bank_accounts_last4_format" CHECK ("contracts"."supplier_bank_accounts"."account_last4" ~ '^[0-9A-Za-z]{1,4}$')
);
--> statement-breakpoint
CREATE TABLE "contracts"."supplier_contacts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"job_title" text,
	"email" text,
	"phone" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "supplier_contacts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "supplier_contacts_kind_check" CHECK ("contracts"."supplier_contacts"."kind" in ('representante_legal', 'procurador', 'preposto', 'comercial', 'tecnico', 'financeiro', 'outro'))
);
--> statement-breakpoint
CREATE TABLE "contracts"."supplier_documents" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"description" text,
	"number" text,
	"issuer" text,
	"issued_on" date,
	"valid_until" date,
	"file_id" uuid,
	"status" text DEFAULT 'current' NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "supplier_documents_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "supplier_documents_kind_check" CHECK ("contracts"."supplier_documents"."kind" in ('cnd_federal', 'cnd_estadual', 'cnd_municipal', 'cndt', 'crf_fgts', 'contrato_social', 'procuracao', 'representacao', 'outro')),
	CONSTRAINT "supplier_documents_status_check" CHECK ("contracts"."supplier_documents"."status" in ('current', 'superseded')),
	CONSTRAINT "supplier_documents_period_check" CHECK ("contracts"."supplier_documents"."valid_until" is null or "contracts"."supplier_documents"."issued_on" is null or "contracts"."supplier_documents"."valid_until" >= "contracts"."supplier_documents"."issued_on")
);
--> statement-breakpoint
ALTER TABLE "core"."departments" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "core"."departments" CASCADE;--> statement-breakpoint
ALTER TABLE "core"."organizational_units" ADD COLUMN "kind" text DEFAULT 'unidade_administrativa' NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."organizational_units" ADD COLUMN "phone" text;--> statement-breakpoint
ALTER TABLE "core"."organizational_units" ADD COLUMN "email" text;--> statement-breakpoint
ALTER TABLE "core"."organizational_units" ADD COLUMN "status" text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."organizations" ADD COLUMN "power" text;--> statement-breakpoint
ALTER TABLE "core"."organizations" ADD COLUMN "street" text;--> statement-breakpoint
ALTER TABLE "core"."organizations" ADD COLUMN "street_number" text;--> statement-breakpoint
ALTER TABLE "core"."organizations" ADD COLUMN "complement" text;--> statement-breakpoint
ALTER TABLE "core"."organizations" ADD COLUMN "district" text;--> statement-breakpoint
ALTER TABLE "core"."organizations" ADD COLUMN "postal_code" text;--> statement-breakpoint
ALTER TABLE "core"."organizations" ADD COLUMN "city" text;--> statement-breakpoint
ALTER TABLE "core"."organizations" ADD COLUMN "phone" text;--> statement-breakpoint
ALTER TABLE "core"."organizations" ADD COLUMN "email" text;--> statement-breakpoint
ALTER TABLE "core"."organizations" ADD COLUMN "legal_representative" text;--> statement-breakpoint
ALTER TABLE "core"."organizations" ADD COLUMN "legal_representative_title" text;--> statement-breakpoint
ALTER TABLE "core"."organizations" ADD COLUMN "status" text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."memberships" ADD COLUMN "organizational_unit_id" uuid;--> statement-breakpoint
ALTER TABLE "core"."memberships" ADD COLUMN "invited_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "core"."memberships" ADD COLUMN "activated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "core"."roles" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "core"."users" ADD COLUMN "phone" text;--> statement-breakpoint
ALTER TABLE "contracts"."suppliers" ADD COLUMN "state_registration" text;--> statement-breakpoint
ALTER TABLE "contracts"."suppliers" ADD COLUMN "municipal_registration" text;--> statement-breakpoint
ALTER TABLE "contracts"."suppliers" ADD COLUMN "street" text;--> statement-breakpoint
ALTER TABLE "contracts"."suppliers" ADD COLUMN "street_number" text;--> statement-breakpoint
ALTER TABLE "contracts"."suppliers" ADD COLUMN "complement" text;--> statement-breakpoint
ALTER TABLE "contracts"."suppliers" ADD COLUMN "district" text;--> statement-breakpoint
ALTER TABLE "contracts"."suppliers" ADD COLUMN "postal_code" text;--> statement-breakpoint
ALTER TABLE "contracts"."suppliers" ADD COLUMN "ibge_code" text;--> statement-breakpoint
ALTER TABLE "contracts"."supplier_bank_accounts" ADD CONSTRAINT "supplier_bank_accounts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."supplier_bank_accounts" ADD CONSTRAINT "supplier_bank_accounts_supplier_fk" FOREIGN KEY ("tenant_id","supplier_id") REFERENCES "contracts"."suppliers"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."supplier_contacts" ADD CONSTRAINT "supplier_contacts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."supplier_contacts" ADD CONSTRAINT "supplier_contacts_supplier_fk" FOREIGN KEY ("tenant_id","supplier_id") REFERENCES "contracts"."suppliers"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."supplier_documents" ADD CONSTRAINT "supplier_documents_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."supplier_documents" ADD CONSTRAINT "supplier_documents_supplier_fk" FOREIGN KEY ("tenant_id","supplier_id") REFERENCES "contracts"."suppliers"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."supplier_documents" ADD CONSTRAINT "supplier_documents_file_fk" FOREIGN KEY ("tenant_id","file_id") REFERENCES "core"."files"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_bank_accounts_primary_key" ON "contracts"."supplier_bank_accounts" USING btree ("tenant_id","supplier_id") WHERE "contracts"."supplier_bank_accounts"."is_primary" and "contracts"."supplier_bank_accounts"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "supplier_contacts_supplier_idx" ON "contracts"."supplier_contacts" USING btree ("tenant_id","supplier_id");--> statement-breakpoint
CREATE INDEX "supplier_documents_supplier_idx" ON "contracts"."supplier_documents" USING btree ("tenant_id","supplier_id");--> statement-breakpoint
CREATE INDEX "supplier_documents_valid_until_idx" ON "contracts"."supplier_documents" USING btree ("tenant_id","valid_until");--> statement-breakpoint
ALTER TABLE "core"."memberships" ADD CONSTRAINT "memberships_unit_fk" FOREIGN KEY ("tenant_id","organizational_unit_id") REFERENCES "core"."organizational_units"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "memberships_tenant_registration_key" ON "core"."memberships" USING btree ("tenant_id","registration_number") WHERE "core"."memberships"."registration_number" is not null;--> statement-breakpoint
ALTER TABLE "core"."organizational_units" ADD CONSTRAINT "organizational_units_kind_check" CHECK ("core"."organizational_units"."kind" in ('secretaria', 'departamento', 'coordenadoria', 'divisao', 'setor', 'unidade_administrativa'));--> statement-breakpoint
ALTER TABLE "core"."organizational_units" ADD CONSTRAINT "organizational_units_status_check" CHECK ("core"."organizational_units"."status" in ('active', 'archived'));--> statement-breakpoint
ALTER TABLE "core"."organizations" ADD CONSTRAINT "organizations_power_check" CHECK ("core"."organizations"."power" is null or "core"."organizations"."power" in ('executivo', 'legislativo', 'judiciario', 'ministerio_publico', 'defensoria', 'tribunal_contas'));--> statement-breakpoint
ALTER TABLE "core"."organizations" ADD CONSTRAINT "organizations_status_check" CHECK ("core"."organizations"."status" in ('active', 'inactive'));--> statement-breakpoint
ALTER TABLE "core"."organizations" ADD CONSTRAINT "organizations_postal_code_format" CHECK ("core"."organizations"."postal_code" is null or "core"."organizations"."postal_code" ~ '^[0-9]{8}$');--> statement-breakpoint
ALTER TABLE "core"."organizations" ADD CONSTRAINT "organizations_ibge_format" CHECK ("core"."organizations"."ibge_code" is null or "core"."organizations"."ibge_code" ~ '^[0-9]{7}$');--> statement-breakpoint
ALTER TABLE "contracts"."suppliers" ADD CONSTRAINT "suppliers_postal_code_format" CHECK ("contracts"."suppliers"."postal_code" is null or "contracts"."suppliers"."postal_code" ~ '^[0-9]{8}$');--> statement-breakpoint
ALTER TABLE "contracts"."suppliers" ADD CONSTRAINT "suppliers_ibge_format" CHECK ("contracts"."suppliers"."ibge_code" is null or "contracts"."suppliers"."ibge_code" ~ '^[0-9]{7}$');--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Fase 03: RLS, updated_at, hierarquia de unidades, permissões e perfis
-- ---------------------------------------------------------------------------
SELECT core.apply_tenant_rls('contracts.supplier_contacts');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.supplier_bank_accounts');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.supplier_documents');
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.supplier_contacts FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.supplier_bank_accounts FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.supplier_documents FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
-- Cadastros de fornecedor só saem por exclusão lógica.
REVOKE DELETE, TRUNCATE ON contracts.supplier_contacts, contracts.supplier_bank_accounts, contracts.supplier_documents FROM nexmind_app;
--> statement-breakpoint
-- Hierarquia de unidades: a unidade superior é da mesma entidade e não pode haver ciclo.
CREATE FUNCTION core.check_unit_hierarchy() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  parent_org uuid;
  found_cycle boolean;
BEGIN
  IF NEW.parent_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT organization_id INTO parent_org
  FROM core.organizational_units
  WHERE tenant_id = NEW.tenant_id AND id = NEW.parent_id;
  IF parent_org IS DISTINCT FROM NEW.organization_id THEN
    RAISE EXCEPTION 'a unidade superior pertence a outra entidade'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'organizational_units_parent_same_org';
  END IF;
  WITH RECURSIVE up(id, parent_id, depth) AS (
    SELECT id, parent_id, 1 FROM core.organizational_units
    WHERE tenant_id = NEW.tenant_id AND id = NEW.parent_id
    UNION ALL
    SELECT u.id, u.parent_id, up.depth + 1
    FROM core.organizational_units u
    JOIN up ON u.tenant_id = NEW.tenant_id AND u.id = up.parent_id
    WHERE up.depth < 64
  )
  SELECT exists(SELECT 1 FROM up WHERE id = NEW.id) INTO found_cycle;
  IF found_cycle THEN
    RAISE EXCEPTION 'a hierarquia de unidades não pode formar ciclo'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'organizational_units_no_cycle';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER check_unit_hierarchy
  BEFORE INSERT OR UPDATE OF parent_id, organization_id ON core.organizational_units
  FOR EACH ROW EXECUTE FUNCTION core.check_unit_hierarchy();
--> statement-breakpoint
INSERT INTO core.permissions (code, module_code, description, requires_reason) VALUES
  ('core:organization:manage', 'core', 'Cadastrar, editar e inativar entidades (CNPJ) do órgão', true),
  ('core:user:read_sensitive', 'core', 'Ver CPF completo dos usuários', false),
  ('contracts:supplier_document:manage', 'contracts.registry', 'Incluir, substituir e excluir documentos e certidões de fornecedor', false),
  ('contracts:supplier_bank:read', 'contracts.registry', 'Ver dados bancários completos de fornecedor', false),
  ('contracts:supplier_bank:manage', 'contracts.registry', 'Cadastrar e alterar dados bancários de fornecedor', true)
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
-- Carga nos órgãos existentes (mesmo cuidado da 0003: RLS forçado vale para o dono).
ALTER TABLE core.roles NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.role_permissions NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.organizational_units NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Nomes dos perfis padrão alinhados ao PROMPT 03.
UPDATE core.roles SET name = v.name
FROM (VALUES
  ('tenant_admin', 'Administrador institucional'),
  ('contract_manager', 'Gestor de contratos'),
  ('contracts_office', 'Setor de contratos'),
  ('finance', 'Setor financeiro'),
  ('legal', 'Assessoria jurídica')
) AS v(code, name)
WHERE core.roles.code = v.code AND core.roles.is_system;
--> statement-breakpoint
-- Novo perfil padrão: Agente de contratação, em todo órgão que já tem os perfis padrão.
INSERT INTO core.roles (tenant_id, code, name, is_system)
SELECT DISTINCT r.tenant_id, 'procurement_agent', 'Agente de contratação', true
FROM core.roles r
WHERE r.code = 'tenant_admin' AND r.is_system
ON CONFLICT (tenant_id, code) DO NOTHING;
--> statement-breakpoint
WITH grants(role_code, permission_code) AS (
  SELECT 'tenant_admin', p FROM unnest(ARRAY['core:organization:manage', 'core:user:read_sensitive']) p
  UNION ALL
  SELECT 'procurement_agent', p FROM unnest(ARRAY['core:org_unit:read', 'core:notification:read',
    'contracts:supplier:read', 'contracts:contract:read', 'contracts:designation:read',
    'contracts:supplier:create', 'contracts:supplier:update', 'contracts:supplier_document:manage']) p
  UNION ALL
  SELECT 'contracts_office', 'contracts:supplier_document:manage'
  UNION ALL
  SELECT 'finance', p FROM unnest(ARRAY['contracts:supplier_bank:read', 'contracts:supplier_bank:manage']) p
)
INSERT INTO core.role_permissions (tenant_id, role_id, permission_id)
SELECT ro.tenant_id, ro.id, pe.id
FROM grants g
JOIN core.roles ro ON ro.code = g.role_code AND ro.is_system
JOIN core.permissions pe ON pe.code = g.permission_code
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Tipo das unidades existentes inferido pelo nome (o resto fica como unidade administrativa).
UPDATE core.organizational_units SET kind = CASE
  WHEN name ILIKE 'secretaria%' THEN 'secretaria'
  WHEN name ILIKE 'departamento%' THEN 'departamento'
  WHEN name ILIKE 'coordena%' THEN 'coordenadoria'
  WHEN name ILIKE 'divis%' THEN 'divisao'
  WHEN name ILIKE 'setor%' THEN 'setor'
  ELSE kind END;
--> statement-breakpoint
ALTER TABLE core.roles FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.role_permissions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.organizational_units FORCE ROW LEVEL SECURITY;
