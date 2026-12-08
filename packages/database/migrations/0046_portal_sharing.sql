CREATE TABLE "contracts"."portal_shares" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"resource_type" text NOT NULL,
	"resource_id" uuid NOT NULL,
	"shared_by" uuid NOT NULL,
	"shared_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_by" uuid,
	"revoked_at" timestamp with time zone,
	"revoke_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "portal_shares_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "portal_shares_resource_check" CHECK ("contracts"."portal_shares"."resource_type" in ('document', 'occurrence', 'measurement', 'instrument')),
	CONSTRAINT "portal_shares_revoked_check" CHECK (("contracts"."portal_shares"."revoked_at" is null) = ("contracts"."portal_shares"."revoked_by" is null)
        and ("contracts"."portal_shares"."revoked_at" is null or length(btrim(coalesce("contracts"."portal_shares"."revoke_reason", ''))) >= 5))
);
--> statement-breakpoint
ALTER TABLE "contracts"."portal_shares" ADD CONSTRAINT "portal_shares_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."portal_shares" ADD CONSTRAINT "portal_shares_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "portal_shares_active_key" ON "contracts"."portal_shares" USING btree ("tenant_id","resource_type","resource_id") WHERE "contracts"."portal_shares"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "portal_shares_contract_idx" ON "contracts"."portal_shares" USING btree ("tenant_id","contract_id","resource_type");--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.portal_shares');
--> statement-breakpoint
-- Disponibilização não some: desfazer é situação, com quem, quando e motivo.
REVOKE DELETE, TRUNCATE ON contracts.portal_shares FROM nexmind_app;
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.portal_shares FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
-- Só se disponibiliza o que é do próprio contrato e está em situação de ser mostrado: documento
-- vigente e não sigiloso, ocorrência, medição registrada (não rascunho) e termo formalizado.
-- Depois de gravada, só muda o desfazer; desfeita não volta.
CREATE FUNCTION contracts.portal_share_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  ok boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    ok := CASE NEW.resource_type
      WHEN 'document' THEN EXISTS (
        SELECT 1 FROM contracts.contract_documents d
        WHERE d.tenant_id = NEW.tenant_id AND d.id = NEW.resource_id
          AND d.contract_id = NEW.contract_id AND d.deleted_at IS NULL AND d.status <> 'cancelled'
          AND NOT EXISTS (
            SELECT 1 FROM contracts.document_index di
            WHERE di.tenant_id = d.tenant_id AND di.contract_document_id = d.id
              AND di.access_level = 'sigiloso'))
      WHEN 'occurrence' THEN EXISTS (
        SELECT 1 FROM contracts.contract_occurrences o
        WHERE o.tenant_id = NEW.tenant_id AND o.id = NEW.resource_id
          AND o.contract_id = NEW.contract_id AND o.status <> 'cancelada')
      WHEN 'measurement' THEN EXISTS (
        SELECT 1 FROM contracts.contract_measurements m
        WHERE m.tenant_id = NEW.tenant_id AND m.id = NEW.resource_id
          AND m.contract_id = NEW.contract_id AND m.status NOT IN ('rascunho', 'cancelada'))
      WHEN 'instrument' THEN EXISTS (
        SELECT 1 FROM contracts.contract_instruments i
        WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.resource_id
          AND i.contract_id = NEW.contract_id AND i.status = 'formalizado')
      ELSE false
    END;
    IF NOT ok THEN
      RAISE EXCEPTION 'o registro não é deste contrato ou não pode ser disponibilizado na situação atual'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'portal_shares_resource';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.contract_id IS DISTINCT FROM OLD.contract_id OR NEW.resource_type IS DISTINCT FROM OLD.resource_type
     OR NEW.resource_id IS DISTINCT FROM OLD.resource_id OR NEW.shared_by IS DISTINCT FROM OLD.shared_by
     OR NEW.shared_at IS DISTINCT FROM OLD.shared_at OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
    RAISE EXCEPTION 'o registro disponibilizado e o autor não podem ser alterados'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'portal_shares_immutable';
  END IF;
  IF OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'disponibilização desfeita não volta; disponibilize de novo'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'portal_shares_revoked_final';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER portal_share_guard BEFORE INSERT OR UPDATE ON contracts.portal_shares
  FOR EACH ROW EXECUTE FUNCTION contracts.portal_share_guard();
--> statement-breakpoint
-- As opções do portal passam a ficar juntas na chave `contracts.portal` (tela própria em
-- Configurações). Dias de acesso depois do fim da vigência: `daysAfterEnd` (padrão 90).
CREATE OR REPLACE FUNCTION contracts.portal_can_access(p_account_id uuid, p_contract_id uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1
    FROM contracts.portal_contract_grants g
    JOIN contracts.portal_accounts a ON a.tenant_id = g.tenant_id AND a.id = g.account_id
    JOIN contracts.contracts c ON c.tenant_id = g.tenant_id AND c.id = g.contract_id
    WHERE g.account_id = p_account_id AND g.contract_id = p_contract_id
      AND g.revoked_at IS NULL
      AND g.valid_from <= current_date
      AND (g.valid_until IS NULL OR g.valid_until >= current_date)
      AND a.status = 'active'
      AND c.deleted_at IS NULL
      AND c.supplier_id = a.supplier_id
      AND c.status NOT IN ('draft', 'cancelled')
      AND current_date <= c.ends_on + coalesce((
        SELECT (s.value ->> 'daysAfterEnd')::integer FROM core.tenant_settings s
        WHERE s.tenant_id = c.tenant_id AND s.key = 'contracts.portal'
          AND jsonb_typeof(s.value -> 'daysAfterEnd') = 'number'), 90)
  )
$$;
--> statement-breakpoint
INSERT INTO core.permissions (code, module_code, description, requires_reason) VALUES
  ('contracts:portal:share', 'contracts.supplier_portal', 'Disponibilizar à contratada, no portal, documentos, ocorrências, medições e alterações do contrato (e desfazer)', false)
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
ALTER TABLE core.roles NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.role_permissions NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Mesma tabela de PORTAL_ROLE_GRANTS (src/seed/catalog.ts).
INSERT INTO core.role_permissions (tenant_id, role_id, permission_id)
SELECT ro.tenant_id, ro.id, pe.id
FROM unnest(ARRAY['contract_manager', 'technical_inspector', 'sector_inspector', 'administrative_inspector', 'contracts_office']) r(role_code)
JOIN core.roles ro ON ro.code = r.role_code AND ro.is_system
JOIN core.permissions pe ON pe.code = 'contracts:portal:share'
ON CONFLICT DO NOTHING;
--> statement-breakpoint
ALTER TABLE core.role_permissions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.roles FORCE ROW LEVEL SECURITY;
