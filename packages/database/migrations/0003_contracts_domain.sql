CREATE TABLE "contracts"."contract_designations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"role" text NOT NULL,
	"is_substitute" boolean DEFAULT false NOT NULL,
	"act_number" text,
	"starts_on" date NOT NULL,
	"ends_on" date,
	"revoked_at" timestamp with time zone,
	"revoke_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "contract_designations_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "contract_designations_role_check" CHECK ("contracts"."contract_designations"."role" in ('manager', 'technical_inspector', 'administrative_inspector', 'sector_inspector')),
	CONSTRAINT "contract_designations_period_check" CHECK ("contracts"."contract_designations"."ends_on" is null or "contracts"."contract_designations"."ends_on" >= "contracts"."contract_designations"."starts_on"),
	CONSTRAINT "contract_designations_revoke_check" CHECK (("contracts"."contract_designations"."revoked_at" is null) = ("contracts"."contract_designations"."revoke_reason" is null))
);
--> statement-breakpoint
CREATE TABLE "contracts"."contract_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"description" text NOT NULL,
	"unit" text NOT NULL,
	"quantity" numeric(18, 4) NOT NULL,
	"unit_price" numeric(18, 4) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "contract_items_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "contract_items_contract_position_key" UNIQUE("contract_id","position"),
	CONSTRAINT "contract_items_quantity_check" CHECK ("contracts"."contract_items"."quantity" > 0),
	CONSTRAINT "contract_items_unit_price_check" CHECK ("contracts"."contract_items"."unit_price" >= 0),
	CONSTRAINT "contract_items_position_check" CHECK ("contracts"."contract_items"."position" > 0)
);
--> statement-breakpoint
CREATE TABLE "contracts"."contracts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"managing_unit_id" uuid,
	"supplier_id" uuid NOT NULL,
	"number" text NOT NULL,
	"process_number" text,
	"object" text NOT NULL,
	"kind" text NOT NULL,
	"modality" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"signed_on" date,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"global_value" numeric(18, 2) NOT NULL,
	"notes" text,
	"status_reason" text,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "contracts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "contracts_kind_check" CHECK ("contracts"."contracts"."kind" in ('compra', 'servico', 'servico_continuo', 'servico_engenharia', 'obra', 'locacao', 'outro')),
	CONSTRAINT "contracts_modality_check" CHECK ("contracts"."contracts"."modality" in ('pregao', 'concorrencia', 'concurso', 'leilao', 'dialogo_competitivo', 'dispensa', 'inexigibilidade', 'adesao_ata', 'outro')),
	CONSTRAINT "contracts_status_check" CHECK ("contracts"."contracts"."status" in ('draft', 'active', 'suspended', 'closed', 'terminated', 'cancelled')),
	CONSTRAINT "contracts_period_check" CHECK ("contracts"."contracts"."ends_on" >= "contracts"."contracts"."starts_on"),
	CONSTRAINT "contracts_global_value_check" CHECK ("contracts"."contracts"."global_value" >= 0)
);
--> statement-breakpoint
CREATE TABLE "contracts"."suppliers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"person_type" text NOT NULL,
	"document" text NOT NULL,
	"name" text NOT NULL,
	"trade_name" text,
	"email" text,
	"phone" text,
	"city" text,
	"uf" text,
	"status" text DEFAULT 'active' NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "suppliers_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "suppliers_person_type_check" CHECK ("contracts"."suppliers"."person_type" in ('pj', 'pf')),
	CONSTRAINT "suppliers_document_format" CHECK (("contracts"."suppliers"."person_type" = 'pj' and "contracts"."suppliers"."document" ~ '^[0-9A-Z]{12}[0-9]{2}$')
        or ("contracts"."suppliers"."person_type" = 'pf' and "contracts"."suppliers"."document" ~ '^[0-9]{11}$')),
	CONSTRAINT "suppliers_status_check" CHECK ("contracts"."suppliers"."status" in ('active', 'inactive')),
	CONSTRAINT "suppliers_uf_format" CHECK ("contracts"."suppliers"."uf" is null or "contracts"."suppliers"."uf" ~ '^[A-Z]{2}$')
);
--> statement-breakpoint
ALTER TABLE "contracts"."contract_designations" ADD CONSTRAINT "contract_designations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_designations" ADD CONSTRAINT "contract_designations_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_designations" ADD CONSTRAINT "contract_designations_membership_fk" FOREIGN KEY ("tenant_id","membership_id") REFERENCES "core"."memberships"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_items" ADD CONSTRAINT "contract_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_items" ADD CONSTRAINT "contract_items_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD CONSTRAINT "contracts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD CONSTRAINT "contracts_organization_fk" FOREIGN KEY ("tenant_id","organization_id") REFERENCES "core"."organizations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD CONSTRAINT "contracts_managing_unit_fk" FOREIGN KEY ("tenant_id","managing_unit_id") REFERENCES "core"."organizational_units"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD CONSTRAINT "contracts_supplier_fk" FOREIGN KEY ("tenant_id","supplier_id") REFERENCES "contracts"."suppliers"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."suppliers" ADD CONSTRAINT "suppliers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "contract_designations_active_key" ON "contracts"."contract_designations" USING btree ("contract_id","membership_id","role") WHERE "contracts"."contract_designations"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "contract_designations_membership_idx" ON "contracts"."contract_designations" USING btree ("tenant_id","membership_id");--> statement-breakpoint
CREATE UNIQUE INDEX "contracts_tenant_org_number_key" ON "contracts"."contracts" USING btree ("tenant_id","organization_id","number") WHERE "contracts"."contracts"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "contracts_tenant_status_idx" ON "contracts"."contracts" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "contracts_tenant_ends_on_idx" ON "contracts"."contracts" USING btree ("tenant_id","ends_on");--> statement-breakpoint
CREATE INDEX "contracts_supplier_idx" ON "contracts"."contracts" USING btree ("tenant_id","supplier_id");--> statement-breakpoint
CREATE UNIQUE INDEX "suppliers_tenant_document_key" ON "contracts"."suppliers" USING btree ("tenant_id","document") WHERE "contracts"."suppliers"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "suppliers_tenant_idx" ON "contracts"."suppliers" USING btree ("tenant_id");--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Fase 02B: RLS, updated_at e permissões do módulo de contratos
-- ---------------------------------------------------------------------------
SELECT core.apply_tenant_rls('contracts.suppliers');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.contracts');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.contract_items');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.contract_designations');
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.suppliers FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.contracts FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.contract_items FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.contract_designations FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
-- Contratos não são apagados fisicamente: exclusão lógica e mudança de situação.
REVOKE DELETE, TRUNCATE ON contracts.contracts, contracts.suppliers, contracts.contract_designations FROM nexmind_app;
--> statement-breakpoint
-- Catálogo de permissões (mesmo conteúdo de CONTRACTS_PERMISSIONS em src/seed/catalog.ts).
INSERT INTO core.permissions (code, module_code, description, requires_reason) VALUES
  ('contracts:supplier:read', 'contracts.registry', 'Consultar fornecedores', false),
  ('contracts:supplier:create', 'contracts.registry', 'Cadastrar fornecedor', false),
  ('contracts:supplier:update', 'contracts.registry', 'Editar ou inativar fornecedor', false),
  ('contracts:contract:read', 'contracts.core', 'Consultar contratos do escopo do perfil', false),
  ('contracts:contract:read_assigned', 'contracts.core', 'Consultar só os contratos em que está designado', false),
  ('contracts:contract:create', 'contracts.core', 'Registrar contrato (rascunho)', false),
  ('contracts:contract:update', 'contracts.core', 'Editar contrato e mudar a situação (suspender, retomar, encerrar)', true),
  ('contracts:contract:approve', 'contracts.core', 'Aprovar o contrato e iniciar a vigência', false),
  ('contracts:contract:cancel', 'contracts.core', 'Cancelar rascunho ou rescindir contrato', true),
  ('contracts:designation:read', 'contracts.core', 'Consultar gestores e fiscais designados', false),
  ('contracts:designation:manage', 'contracts.core', 'Designar e revogar gestores e fiscais', true)
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
-- Perfis padrão dos órgãos já existentes recebem as permissões (mesma tabela de
-- CONTRACTS_ROLE_GRANTS). O RLS forçado também vale para o dono, então ele é
-- suspenso só durante esta carga, dentro da transação da migração.
ALTER TABLE core.roles NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.role_permissions NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
WITH grants(role_code, permission_code) AS (
  SELECT r, p FROM unnest(ARRAY['tenant_admin', 'competent_authority', 'legal', 'internal_control', 'viewer', 'contracts_office']) r,
    unnest(ARRAY['contracts:supplier:read', 'contracts:contract:read', 'contracts:designation:read']) p
  UNION ALL
  SELECT r, p FROM unnest(ARRAY['contract_manager', 'technical_inspector', 'sector_inspector', 'administrative_inspector']) r,
    unnest(ARRAY['contracts:supplier:read', 'contracts:contract:read_assigned', 'contracts:designation:read']) p
  UNION ALL
  SELECT 'finance', p FROM unnest(ARRAY['contracts:supplier:read', 'contracts:contract:read']) p
  UNION ALL
  SELECT 'competent_authority', 'contracts:contract:approve'
  UNION ALL
  SELECT 'contracts_office', p FROM unnest(ARRAY['contracts:supplier:create', 'contracts:supplier:update',
    'contracts:contract:create', 'contracts:contract:update', 'contracts:contract:cancel',
    'contracts:designation:manage']) p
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
