-- =============================================================================
-- 0001 — Row-Level Security, privilégios e funções de contexto do NexMind Core
-- Executada como nexmind_owner. Referências: ADR-002 e docs/database/DATABASE_MODEL.md.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Contexto da transação (definido pela API com SET LOCAL / set_config(..., true))
-- ---------------------------------------------------------------------------
CREATE FUNCTION core.current_tenant_id() RETURNS uuid
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT nullif(current_setting('app.tenant_id', true), '')::uuid
$$;

CREATE FUNCTION core.current_user_id() RETURNS uuid
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT nullif(current_setting('app.user_id', true), '')::uuid
$$;

COMMENT ON FUNCTION core.current_tenant_id() IS
  'Cliente da transação atual. Sem contexto retorna NULL e nenhuma linha protegida é visível.';

-- ---------------------------------------------------------------------------
-- 2. Privilégios base
-- ---------------------------------------------------------------------------
REVOKE ALL ON SCHEMA core, contracts FROM PUBLIC;
GRANT USAGE ON SCHEMA core, contracts TO nexmind_app, nexmind_platform, nexmind_readonly;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA core TO nexmind_app;
GRANT SELECT ON ALL TABLES IN SCHEMA core TO nexmind_readonly;
GRANT EXECUTE ON FUNCTION core.current_tenant_id(), core.current_user_id()
  TO nexmind_app, nexmind_platform, nexmind_readonly;

-- Tabelas futuras criadas pelas migrações recebem os mesmos privilégios.
ALTER DEFAULT PRIVILEGES FOR ROLE nexmind_owner IN SCHEMA core, contracts
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO nexmind_app;
ALTER DEFAULT PRIVILEGES FOR ROLE nexmind_owner IN SCHEMA core, contracts
  GRANT SELECT ON TABLES TO nexmind_readonly;

-- Catálogos globais: a aplicação só lê; quem escreve é o papel de plataforma.
REVOKE INSERT, UPDATE, DELETE ON
  core.products, core.product_modules, core.plans, core.plan_modules,
  core.permissions, core.feature_flags
FROM nexmind_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  core.products, core.product_modules, core.plans, core.plan_modules,
  core.permissions, core.feature_flags,
  core.tenants, core.subscriptions, core.tenant_products, core.tenant_modules,
  core.tenant_limits, core.tenant_feature_flags, core.platform_users, core.support_access_grants
TO nexmind_platform;
GRANT SELECT ON core.usage_counters TO nexmind_platform;

-- A aplicação não cria nem apaga clientes, planos contratados ou equipe NexMind.
REVOKE INSERT, DELETE ON core.tenants FROM nexmind_app;
REVOKE INSERT, UPDATE, DELETE ON
  core.subscriptions, core.tenant_products, core.tenant_modules, core.tenant_limits
FROM nexmind_app;
REVOKE ALL ON core.platform_users FROM nexmind_app, nexmind_readonly;
REVOKE INSERT, UPDATE, DELETE ON core.support_access_grants FROM nexmind_app;

-- Trilhas: somente inserção e leitura.
REVOKE UPDATE, DELETE, TRUNCATE ON core.audit_logs, core.access_logs FROM nexmind_app;

-- ---------------------------------------------------------------------------
-- 3. RLS por cliente em toda tabela com tenant_id
-- ---------------------------------------------------------------------------
CREATE FUNCTION core.apply_tenant_rls(target regclass) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', target);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', target);
  EXECUTE format(
    'CREATE POLICY tenant_isolation ON %s TO nexmind_app, nexmind_readonly
       USING (tenant_id = core.current_tenant_id())
       WITH CHECK (tenant_id = core.current_tenant_id())',
    target
  );
END
$$;

COMMENT ON FUNCTION core.apply_tenant_rls(regclass) IS
  'Habilita e força RLS com a política de isolamento por cliente. Use em toda tabela nova com tenant_id.';

DO $$
DECLARE
  t regclass;
BEGIN
  FOR t IN
    SELECT c.oid::regclass
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
    WHERE n.nspname IN ('core', 'contracts')
      AND c.relkind = 'r'
      AND c.relname NOT IN ('access_logs')  -- tenant_id opcional: política própria abaixo
  LOOP
    PERFORM core.apply_tenant_rls(t);
  END LOOP;
END
$$;

-- access_logs: eventos antes da escolha do cliente têm tenant_id nulo e só são
-- gravados (nunca lidos) pela aplicação sem contexto.
ALTER TABLE core.access_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.access_logs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_read ON core.access_logs FOR SELECT TO nexmind_app, nexmind_readonly
  USING (tenant_id = core.current_tenant_id());
CREATE POLICY tenant_isolation_insert ON core.access_logs FOR INSERT TO nexmind_app
  WITH CHECK (tenant_id IS NULL OR tenant_id = core.current_tenant_id());

-- tenants: a aplicação só enxerga e edita o próprio cliente.
ALTER TABLE core.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.tenants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_self ON core.tenants TO nexmind_app, nexmind_readonly
  USING (id = core.current_tenant_id())
  WITH CHECK (id = core.current_tenant_id());

-- users (identidade global): visível para o próprio usuário e para quem está no
-- mesmo cliente. Inserção liberada para o provisionamento no primeiro login.
ALTER TABLE core.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.users FORCE ROW LEVEL SECURITY;
CREATE POLICY users_visible ON core.users FOR SELECT TO nexmind_app, nexmind_readonly
  USING (
    id = core.current_user_id()
    OR EXISTS (SELECT 1 FROM core.memberships m WHERE m.user_id = users.id)
  );
CREATE POLICY users_update ON core.users FOR UPDATE TO nexmind_app
  USING (
    id = core.current_user_id()
    OR EXISTS (SELECT 1 FROM core.memberships m WHERE m.user_id = users.id)
  );
CREATE POLICY users_insert ON core.users FOR INSERT TO nexmind_app WITH CHECK (true);
REVOKE DELETE ON core.users FROM nexmind_app;

-- support_access_grants: o cliente pode consultar os acessos de suporte que recebeu.
CREATE POLICY support_grants_read ON core.support_access_grants FOR SELECT TO nexmind_app
  USING (tenant_id = core.current_tenant_id());

-- ---------------------------------------------------------------------------
-- 4. Papel de plataforma (Painel NexMind): só tabelas SaaS, nunca dados de negócio
-- ---------------------------------------------------------------------------
CREATE POLICY platform_all ON core.tenants TO nexmind_platform USING (true) WITH CHECK (true);
CREATE POLICY platform_all ON core.subscriptions TO nexmind_platform USING (true) WITH CHECK (true);
CREATE POLICY platform_all ON core.tenant_products TO nexmind_platform USING (true) WITH CHECK (true);
CREATE POLICY platform_all ON core.tenant_modules TO nexmind_platform USING (true) WITH CHECK (true);
CREATE POLICY platform_all ON core.tenant_limits TO nexmind_platform USING (true) WITH CHECK (true);
CREATE POLICY platform_all ON core.tenant_feature_flags TO nexmind_platform USING (true) WITH CHECK (true);
CREATE POLICY platform_read ON core.usage_counters FOR SELECT TO nexmind_platform USING (true);
CREATE POLICY platform_all ON core.support_access_grants TO nexmind_platform USING (true) WITH CHECK (true);

-- ---------------------------------------------------------------------------
-- 5. Resolução de identidade no login (antes de existir contexto de cliente)
-- ---------------------------------------------------------------------------
-- Executa como dono para ler users/memberships/tenants sem contexto, mas devolve
-- apenas os vínculos ativos do próprio subject autenticado.
CREATE POLICY identity_resolution ON core.users FOR SELECT TO nexmind_owner USING (true);
CREATE POLICY identity_resolution ON core.memberships FOR SELECT TO nexmind_owner USING (true);
CREATE POLICY identity_resolution ON core.tenants FOR SELECT TO nexmind_owner USING (true);

CREATE FUNCTION core.resolve_identity(p_subject text)
RETURNS TABLE (user_id uuid, user_status text, tenant_id uuid, tenant_slug text, tenant_name text, membership_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, core AS $$
  SELECT u.id, u.status, t.id, t.slug, t.name, m.id
  FROM core.users u
  LEFT JOIN core.memberships m
    ON m.user_id = u.id
   AND m.status = 'active'
   AND (m.valid_from IS NULL OR m.valid_from <= current_date)
   AND (m.valid_until IS NULL OR m.valid_until >= current_date)
  LEFT JOIN core.tenants t
    ON t.id = m.tenant_id
   AND t.status IN ('trial', 'active')
  WHERE u.keycloak_subject = p_subject
$$;

REVOKE ALL ON FUNCTION core.resolve_identity(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.resolve_identity(text) TO nexmind_app;

-- ---------------------------------------------------------------------------
-- 6. Módulos por plano
-- ---------------------------------------------------------------------------
CREATE FUNCTION core.module_enabled(p_module_code text) RETURNS boolean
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
      AND t.status IN ('trial', 'active')
  )
$$;

GRANT EXECUTE ON FUNCTION core.module_enabled(text) TO nexmind_app;

-- ---------------------------------------------------------------------------
-- 7. Trilhas imutáveis (defesa em profundidade, além do REVOKE)
-- ---------------------------------------------------------------------------
CREATE FUNCTION core.forbid_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'A tabela %.% é somente de inserção', TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END
$$;

CREATE TRIGGER audit_logs_immutable BEFORE UPDATE OR DELETE ON core.audit_logs
  FOR EACH ROW EXECUTE FUNCTION core.forbid_change();
CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON core.audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION core.forbid_change();
CREATE TRIGGER access_logs_immutable BEFORE UPDATE OR DELETE ON core.access_logs
  FOR EACH ROW EXECUTE FUNCTION core.forbid_change();
CREATE TRIGGER access_logs_no_truncate BEFORE TRUNCATE ON core.access_logs
  FOR EACH STATEMENT EXECUTE FUNCTION core.forbid_change();

-- ---------------------------------------------------------------------------
-- 8. updated_at automático
-- ---------------------------------------------------------------------------
CREATE FUNCTION core.touch_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END
$$;

DO $$
DECLARE
  t regclass;
BEGIN
  FOR t IN
    SELECT c.oid::regclass
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'updated_at' AND NOT a.attisdropped
    WHERE n.nspname IN ('core', 'contracts') AND c.relkind = 'r'
  LOOP
    EXECUTE format('CREATE TRIGGER touch_updated_at BEFORE UPDATE ON %s FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at()', t);
  END LOOP;
END
$$;
