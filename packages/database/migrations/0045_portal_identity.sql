CREATE TABLE "contracts"."portal_accounts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"email" text NOT NULL,
	"full_name" text NOT NULL,
	"keycloak_subject" text NOT NULL,
	"status" text DEFAULT 'invited' NOT NULL,
	"status_reason" text,
	"invited_at" timestamp with time zone DEFAULT now() NOT NULL,
	"activated_at" timestamp with time zone,
	"suspended_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"last_access_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "portal_accounts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "portal_accounts_status_check" CHECK ("contracts"."portal_accounts"."status" in ('invited', 'active', 'suspended', 'revoked')),
	CONSTRAINT "portal_accounts_email_check" CHECK ("contracts"."portal_accounts"."email" = lower("contracts"."portal_accounts"."email") and "contracts"."portal_accounts"."email" like '%@%'),
	CONSTRAINT "portal_accounts_revoked_check" CHECK (("contracts"."portal_accounts"."status" = 'revoked') = ("contracts"."portal_accounts"."revoked_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "contracts"."portal_contract_grants" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"profile" text NOT NULL,
	"valid_from" date DEFAULT current_date NOT NULL,
	"valid_until" date,
	"reason" text NOT NULL,
	"granted_by" uuid NOT NULL,
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_by" uuid,
	"revoked_at" timestamp with time zone,
	"revoke_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "portal_contract_grants_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "portal_contract_grants_profile_check" CHECK ("contracts"."portal_contract_grants"."profile" in ('consulta', 'atuacao')),
	CONSTRAINT "portal_contract_grants_period_check" CHECK ("contracts"."portal_contract_grants"."valid_until" is null or "contracts"."portal_contract_grants"."valid_until" >= "contracts"."portal_contract_grants"."valid_from"),
	CONSTRAINT "portal_contract_grants_reason_check" CHECK (length(btrim("contracts"."portal_contract_grants"."reason")) >= 5),
	CONSTRAINT "portal_contract_grants_revoked_check" CHECK (("contracts"."portal_contract_grants"."revoked_at" is null) = ("contracts"."portal_contract_grants"."revoked_by" is null)
        and ("contracts"."portal_contract_grants"."revoked_at" is null or length(btrim(coalesce("contracts"."portal_contract_grants"."revoke_reason", ''))) >= 5))
);
--> statement-breakpoint
ALTER TABLE "core"."access_logs" DROP CONSTRAINT "access_logs_event_check";--> statement-breakpoint
ALTER TABLE "core"."audit_logs" DROP CONSTRAINT "audit_logs_actor_type_check";--> statement-breakpoint
ALTER TABLE "core"."access_logs" ADD COLUMN "portal_account_id" uuid;--> statement-breakpoint
ALTER TABLE "core"."access_logs" ADD COLUMN "details" jsonb;--> statement-breakpoint
ALTER TABLE "contracts"."portal_accounts" ADD CONSTRAINT "portal_accounts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."portal_accounts" ADD CONSTRAINT "portal_accounts_supplier_fk" FOREIGN KEY ("tenant_id","supplier_id") REFERENCES "contracts"."suppliers"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."portal_accounts" ADD CONSTRAINT "portal_accounts_contact_fk" FOREIGN KEY ("tenant_id","contact_id") REFERENCES "contracts"."supplier_contacts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."portal_contract_grants" ADD CONSTRAINT "portal_contract_grants_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."portal_contract_grants" ADD CONSTRAINT "portal_contract_grants_account_fk" FOREIGN KEY ("tenant_id","account_id") REFERENCES "contracts"."portal_accounts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."portal_contract_grants" ADD CONSTRAINT "portal_contract_grants_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "portal_accounts_subject_key" ON "contracts"."portal_accounts" USING btree ("tenant_id","keycloak_subject") WHERE "contracts"."portal_accounts"."status" <> 'revoked';--> statement-breakpoint
CREATE UNIQUE INDEX "portal_accounts_contact_key" ON "contracts"."portal_accounts" USING btree ("tenant_id","contact_id") WHERE "contracts"."portal_accounts"."status" <> 'revoked';--> statement-breakpoint
CREATE INDEX "portal_accounts_subject_idx" ON "contracts"."portal_accounts" USING btree ("keycloak_subject");--> statement-breakpoint
CREATE INDEX "portal_accounts_supplier_idx" ON "contracts"."portal_accounts" USING btree ("tenant_id","supplier_id");--> statement-breakpoint
CREATE UNIQUE INDEX "portal_contract_grants_active_key" ON "contracts"."portal_contract_grants" USING btree ("tenant_id","account_id","contract_id") WHERE "contracts"."portal_contract_grants"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "portal_contract_grants_contract_idx" ON "contracts"."portal_contract_grants" USING btree ("tenant_id","contract_id");--> statement-breakpoint
ALTER TABLE "core"."access_logs" ADD CONSTRAINT "access_logs_event_check" CHECK ("core"."access_logs"."event" in ('login', 'logout', 'login_failed', 'token_refresh', 'support_access', 'tenant_selected', 'access_denied'));--> statement-breakpoint
ALTER TABLE "core"."audit_logs" ADD CONSTRAINT "audit_logs_actor_type_check" CHECK ("core"."audit_logs"."actor_type" in ('user', 'support', 'system', 'platform', 'external'));--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.portal_accounts');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.portal_contract_grants');
--> statement-breakpoint
-- Contas e concessões não somem: revogação é situação, com quem e quando.
REVOKE DELETE, TRUNCATE ON contracts.portal_accounts, contracts.portal_contract_grants FROM nexmind_app;
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.portal_accounts FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.portal_contract_grants FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
-- A conta pertence ao fornecedor do contato; o `sub`, o fornecedor e o contato não mudam, e a
-- revogada não volta.
CREATE FUNCTION contracts.portal_account_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (
      SELECT 1 FROM contracts.supplier_contacts sc
      WHERE sc.tenant_id = NEW.tenant_id AND sc.id = NEW.contact_id
        AND sc.supplier_id = NEW.supplier_id AND sc.deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION 'o contato não pertence ao fornecedor informado'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'portal_accounts_contact_supplier';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.keycloak_subject IS DISTINCT FROM OLD.keycloak_subject
     OR NEW.supplier_id IS DISTINCT FROM OLD.supplier_id
     OR NEW.contact_id IS DISTINCT FROM OLD.contact_id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
    RAISE EXCEPTION 'identidade da conta externa não pode ser alterada'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'portal_accounts_immutable';
  END IF;
  IF OLD.status = 'revoked' AND NEW.status <> 'revoked' THEN
    RAISE EXCEPTION 'conta revogada não volta; convide de novo'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'portal_accounts_revoked_final';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER portal_account_guard BEFORE INSERT OR UPDATE ON contracts.portal_accounts
  FOR EACH ROW EXECUTE FUNCTION contracts.portal_account_guard();
--> statement-breakpoint
-- Concessão só para contrato do próprio fornecedor da conta, com conta não revogada. Depois de
-- gravada, só mudam perfil, validade e revogação; revogada não volta.
CREATE FUNCTION contracts.portal_grant_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (
      SELECT 1 FROM contracts.portal_accounts a
      JOIN contracts.contracts c ON c.tenant_id = a.tenant_id AND c.supplier_id = a.supplier_id
      WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.account_id AND c.id = NEW.contract_id
        AND a.status <> 'revoked' AND c.deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION 'o contrato não é do fornecedor da conta, ou a conta foi revogada'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'portal_contract_grants_supplier';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.account_id IS DISTINCT FROM OLD.account_id OR NEW.contract_id IS DISTINCT FROM OLD.contract_id
     OR NEW.granted_by IS DISTINCT FROM OLD.granted_by OR NEW.granted_at IS DISTINCT FROM OLD.granted_at
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
    RAISE EXCEPTION 'conta, contrato e autor da concessão não podem ser alterados'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'portal_contract_grants_immutable';
  END IF;
  IF OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'concessão revogada não pode ser alterada'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'portal_contract_grants_revoked_final';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER portal_grant_guard BEFORE INSERT OR UPDATE ON contracts.portal_contract_grants
  FOR EACH ROW EXECUTE FUNCTION contracts.portal_grant_guard();
--> statement-breakpoint
-- Função única de acesso do portal (roda com o RLS do órgão): conta ativa, concessão em vigor,
-- contrato não cancelado nem rascunho e, depois do fim da vigência, só pelos dias configurados
-- em `contracts.portal_days_after_end` (padrão 90).
CREATE FUNCTION contracts.portal_can_access(p_account_id uuid, p_contract_id uuid) RETURNS boolean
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
        SELECT (s.value #>> '{}')::integer FROM core.tenant_settings s
        WHERE s.key = 'contracts.portal_days_after_end'
          AND jsonb_typeof(s.value) = 'number'), 90)
  )
$$;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION contracts.portal_can_access(uuid, uuid) TO nexmind_app, nexmind_readonly;
--> statement-breakpoint
-- Resolução da pessoa externa antes da escolha do órgão: devolve só as contas do próprio `sub`
-- (não revogadas) em órgãos que entram no sistema. Lê como dono, sem contexto de órgão.
CREATE POLICY identity_resolution ON contracts.portal_accounts FOR SELECT TO nexmind_owner USING (true);
--> statement-breakpoint
CREATE FUNCTION contracts.portal_resolve_accounts(p_subject text)
RETURNS TABLE (account_id uuid, account_status text, supplier_id uuid, full_name text, email text,
  tenant_id uuid, tenant_slug text, tenant_name text, tenant_status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, core, contracts AS $$
  SELECT a.id, a.status, a.supplier_id, a.full_name, a.email, t.id, t.slug, t.name, t.status
  FROM contracts.portal_accounts a
  JOIN core.tenants t ON t.id = a.tenant_id
  WHERE a.keycloak_subject = p_subject
    AND a.status <> 'revoked'
    AND t.status IN ('implementation', 'trial', 'active', 'suspended')
  ORDER BY t.name
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION contracts.portal_resolve_accounts(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION contracts.portal_resolve_accounts(text) TO nexmind_app;
--> statement-breakpoint
-- Portal do Contratado (fase 13).
INSERT INTO core.permissions (code, module_code, description, requires_reason) VALUES
  ('contracts:portal:read', 'contracts.supplier_portal', 'Ver os acessos da contratada ao portal e a atividade deles', false),
  ('contracts:portal:manage', 'contracts.supplier_portal', 'Convidar representantes da contratada e conceder, alterar, suspender e revogar acessos ao portal', true)
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
ALTER TABLE core.roles NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.role_permissions NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Mesma tabela de PORTAL_ROLE_GRANTS (src/seed/catalog.ts).
WITH grants(role_code, permission_code) AS (
  SELECT r, 'contracts:portal:read' FROM unnest(ARRAY['contract_manager', 'technical_inspector', 'sector_inspector', 'administrative_inspector', 'contracts_office', 'internal_control']) r
  UNION ALL
  SELECT r, 'contracts:portal:manage' FROM unnest(ARRAY['contract_manager', 'contracts_office']) r
)
INSERT INTO core.role_permissions (tenant_id, role_id, permission_id)
SELECT ro.tenant_id, ro.id, pe.id
FROM grants g
JOIN core.roles ro ON ro.code = g.role_code AND ro.is_system
JOIN core.permissions pe ON pe.code = g.permission_code
ON CONFLICT DO NOTHING;
--> statement-breakpoint
ALTER TABLE core.role_permissions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.roles FORCE ROW LEVEL SECURITY;
