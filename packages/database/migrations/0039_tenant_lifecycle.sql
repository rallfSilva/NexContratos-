ALTER TABLE "core"."tenants" DROP CONSTRAINT "tenants_status_check";--> statement-breakpoint
ALTER TABLE "core"."tenants" ADD COLUMN "status_reason" text;--> statement-breakpoint
ALTER TABLE "core"."tenants" ADD COLUMN "status_changed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "core"."tenants" ADD COLUMN "contact_name" text;--> statement-breakpoint
ALTER TABLE "core"."tenants" ADD COLUMN "contact_email" text;--> statement-breakpoint
ALTER TABLE "core"."tenants" ADD COLUMN "contact_phone" text;--> statement-breakpoint
ALTER TABLE "core"."tenants" ADD COLUMN "contracted_on" date;--> statement-breakpoint
ALTER TABLE "core"."tenants" ADD COLUMN "usage_started_on" date;--> statement-breakpoint
ALTER TABLE "core"."tenants" ADD COLUMN "ended_on" date;--> statement-breakpoint
ALTER TABLE "core"."tenants" ADD COLUMN "implementation_owner_id" uuid;--> statement-breakpoint
ALTER TABLE "core"."tenants" ADD COLUMN "notes" text;--> statement-breakpoint
ALTER TABLE "core"."tenants" ADD COLUMN "bootstrapped_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "core"."tenants" ADD CONSTRAINT "tenants_status_check" CHECK ("core"."tenants"."status" in ('implementation', 'trial', 'active', 'suspended', 'terminated'));--> statement-breakpoint
-- O órgão não altera a própria situação, plano ou dados comerciais: só a equipe NexMind (papel
-- de plataforma). A aplicação não fazia UPDATE em core.tenants.
REVOKE UPDATE ON core.tenants FROM nexmind_app;
--> statement-breakpoint
-- Situação do cliente (fase 14): implantação, avaliação, ativo, suspenso (somente leitura) e
-- encerrado. Suspenso continua entrando para consultar; encerrado não entra.
DROP FUNCTION core.resolve_identity(text);
--> statement-breakpoint
CREATE FUNCTION core.resolve_identity(p_subject text)
RETURNS TABLE (user_id uuid, user_status text, tenant_id uuid, tenant_slug text, tenant_name text,
  membership_id uuid, tenant_status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, core AS $$
  SELECT u.id, u.status, t.id, t.slug, t.name, m.id, t.status
  FROM core.users u
  LEFT JOIN core.memberships m
    ON m.user_id = u.id
   AND m.status = 'active'
   AND (m.valid_from IS NULL OR m.valid_from <= current_date)
   AND (m.valid_until IS NULL OR m.valid_until >= current_date)
  LEFT JOIN core.tenants t
    ON t.id = m.tenant_id
   AND t.status IN ('implementation', 'trial', 'active', 'suspended')
  WHERE u.keycloak_subject = p_subject
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION core.resolve_identity(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION core.resolve_identity(text) TO nexmind_app;
--> statement-breakpoint
-- Módulo habilitado continua valendo para consulta no órgão suspenso; a escrita é barrada à parte
-- (core.tenant_writable e o bloqueio da API).
CREATE OR REPLACE FUNCTION core.module_enabled(p_module_code text) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1
    FROM core.tenant_modules tm
    JOIN core.product_modules pm ON pm.id = tm.product_module_id
    JOIN core.tenants t ON t.id = tm.tenant_id
    WHERE tm.tenant_id = core.current_tenant_id()
      AND pm.code = p_module_code
      AND tm.enabled
      AND (tm.valid_until IS NULL OR tm.valid_until >= current_date)
      AND t.status IN ('implementation', 'trial', 'active', 'suspended')
  )
$$;
--> statement-breakpoint
CREATE FUNCTION core.tenant_writable() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM core.tenants t
    WHERE t.id = core.current_tenant_id() AND t.status IN ('implementation', 'trial', 'active')
  )
$$;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION core.tenant_writable() TO nexmind_app;
--> statement-breakpoint
-- Rotinas do worker (alertas, PNCP, IA, relatórios agendados) só rodam em órgão que pode gravar.
CREATE OR REPLACE FUNCTION contracts.alert_tenants() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, core AS $$
  SELECT id FROM core.tenants WHERE status IN ('implementation', 'trial', 'active') ORDER BY id;
$$;
--> statement-breakpoint
-- As funções de contagem abaixo rodam como dono; ele precisa enxergar as linhas para contá-las.
-- Nenhum papel de aplicação ganha acesso com isto.
CREATE POLICY owner_counts_read ON core.user_roles FOR SELECT TO nexmind_owner USING (true);
--> statement-breakpoint
CREATE POLICY owner_counts_read ON core.roles FOR SELECT TO nexmind_owner USING (true);
--> statement-breakpoint
CREATE POLICY owner_counts_read ON core.organizations FOR SELECT TO nexmind_owner USING (true);
--> statement-breakpoint
CREATE POLICY owner_counts_read ON contracts.contracts FOR SELECT TO nexmind_owner USING (true);
--> statement-breakpoint
-- Situação da implantação para o Painel NexMind: só contagens, nenhum dado pessoal ou de negócio.
CREATE FUNCTION core.tenant_onboarding_status(p_tenant_id uuid)
RETURNS TABLE (members_active integer, members_invited integer, admins_active integer,
  admins_invited integer, organizations integer, contracts integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, core, contracts AS $$
  SELECT
    (SELECT count(*)::int FROM core.memberships m WHERE m.tenant_id = p_tenant_id AND m.status = 'active'),
    (SELECT count(*)::int FROM core.memberships m WHERE m.tenant_id = p_tenant_id AND m.status = 'invited'),
    (SELECT count(DISTINCT m.id)::int FROM core.memberships m
       JOIN core.user_roles ur ON ur.membership_id = m.id AND ur.tenant_id = m.tenant_id
       JOIN core.roles r ON r.id = ur.role_id AND r.code = 'tenant_admin'
      WHERE m.tenant_id = p_tenant_id AND m.status = 'active' AND (ur.valid_until IS NULL OR ur.valid_until >= current_date)),
    (SELECT count(DISTINCT m.id)::int FROM core.memberships m
       JOIN core.user_roles ur ON ur.membership_id = m.id AND ur.tenant_id = m.tenant_id
       JOIN core.roles r ON r.id = ur.role_id AND r.code = 'tenant_admin'
      WHERE m.tenant_id = p_tenant_id AND m.status = 'invited' AND (ur.valid_until IS NULL OR ur.valid_until >= current_date)),
    (SELECT count(*)::int FROM core.organizations o WHERE o.tenant_id = p_tenant_id AND o.deleted_at IS NULL),
    (SELECT count(*)::int FROM contracts.contracts c WHERE c.tenant_id = p_tenant_id)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION core.tenant_onboarding_status(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION core.tenant_onboarding_status(uuid) TO nexmind_platform;
