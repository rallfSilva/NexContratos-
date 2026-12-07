ALTER TABLE "core"."support_access_grants" DROP CONSTRAINT "support_access_grants_approved_by_platform_users_id_fk";
--> statement-breakpoint
ALTER TABLE "core"."support_access_grants" DROP COLUMN "approved_by";--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Fase 14, entrega 5: acesso excepcional de suporte.
-- O administrador do órgão decide (o órgão é o controlador dos dados). O acesso aprovado é só
-- leitura, entra pelo contexto do órgão (RLS) e nunca pelo papel de plataforma.
-- ---------------------------------------------------------------------------
-- O órgão decide e revoga pelos campos de decisão; o resto do pedido não muda.
GRANT UPDATE (status, starts_at, expires_at, decided_by, decided_at, decision_note, revoked_at,
  revoked_by_kind, revoked_by) ON core.support_access_grants TO nexmind_app;
--> statement-breakpoint
CREATE FUNCTION core.support_access_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.tenant_id <> OLD.tenant_id OR NEW.platform_user_id <> OLD.platform_user_id
     OR NEW.reason <> OLD.reason OR NEW.duration_minutes <> OLD.duration_minutes
     OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'o pedido de acesso de suporte não pode ser alterado' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'pending' AND NEW.status IN ('approved', 'denied', 'revoked'))
       OR (OLD.status = 'approved' AND NEW.status = 'revoked')) THEN
    RAISE EXCEPTION 'transição inválida do acesso de suporte: % para %', OLD.status, NEW.status
      USING ERRCODE = 'P0001';
  END IF;
  IF NEW.status = OLD.status AND (NEW.starts_at <> OLD.starts_at OR NEW.expires_at <> OLD.expires_at) THEN
    RAISE EXCEPTION 'a janela do acesso de suporte só é definida na aprovação' USING ERRCODE = 'P0001';
  END IF;
  -- Aprovação: a janela começa agora e dura o que foi pedido (até 4 h), nunca mais.
  IF NEW.status = 'approved' AND OLD.status = 'pending' THEN
    NEW.starts_at := now();
    NEW.expires_at := now() + make_interval(mins => OLD.duration_minutes);
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER support_access_guard BEFORE UPDATE ON core.support_access_grants
  FOR EACH ROW EXECUTE FUNCTION core.support_access_guard();
--> statement-breakpoint
CREATE TRIGGER support_access_no_delete BEFORE DELETE OR TRUNCATE ON core.support_access_grants
  FOR EACH STATEMENT EXECUTE FUNCTION core.forbid_change();
--> statement-breakpoint
-- Resolução do acesso de suporte no pedido (antes do contexto do órgão): só acessos aprovados,
-- dentro da janela, de membro ativo da equipe com papel de suporte ou superadmin.
CREATE POLICY support_resolution ON core.support_access_grants FOR SELECT TO nexmind_owner USING (true);
--> statement-breakpoint
CREATE FUNCTION core.resolve_support_access(p_subject text, p_tenant_slug text)
RETURNS TABLE (grant_id uuid, tenant_id uuid, tenant_slug text, tenant_name text,
  tenant_status text, platform_user_id uuid, full_name text, email text, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, core AS $$
  SELECT g.id, t.id, t.slug, t.name, t.status, u.id, u.full_name, u.email, g.expires_at
  FROM core.support_access_grants g
  JOIN core.platform_users u ON u.id = g.platform_user_id
  JOIN core.tenants t ON t.id = g.tenant_id
  WHERE u.keycloak_subject = p_subject AND u.is_active
    AND u.role IN ('platform_support', 'platform_superadmin')
    AND g.status = 'approved' AND g.revoked_at IS NULL
    AND now() >= g.starts_at AND now() < g.expires_at
    AND t.status IN ('implementation', 'trial', 'active', 'suspended')
    AND (p_tenant_slug IS NULL OR t.slug = p_tenant_slug)
  ORDER BY g.expires_at DESC
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION core.resolve_support_access(text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION core.resolve_support_access(text, text) TO nexmind_app;
--> statement-breakpoint
-- Aviso do pedido a quem pode aprovar no órgão (o papel de plataforma não lê vínculos).
CREATE POLICY owner_counts_read ON core.role_permissions FOR SELECT TO nexmind_owner USING (true);
--> statement-breakpoint
CREATE POLICY support_request_notice ON core.notifications FOR INSERT TO nexmind_owner
  WITH CHECK (type = 'suporte.acesso_solicitado');
--> statement-breakpoint
CREATE FUNCTION core.notify_support_request(p_grant_id uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core AS $$
DECLARE
  g record;
  n integer;
BEGIN
  SELECT s.tenant_id, s.reason, s.duration_minutes, u.full_name
    INTO g
    FROM core.support_access_grants s JOIN core.platform_users u ON u.id = s.platform_user_id
   WHERE s.id = p_grant_id AND s.status = 'pending';
  IF NOT FOUND THEN RETURN 0; END IF;
  INSERT INTO core.notifications (tenant_id, user_id, type, title, body, payload, channel)
  SELECT DISTINCT g.tenant_id, m.user_id, 'suporte.acesso_solicitado',
         'Pedido de acesso de suporte da NexMind',
         format('%s pede acesso de leitura por %s minutos. Motivo: %s',
                g.full_name, g.duration_minutes, g.reason),
         jsonb_build_object('href', '/acessos-de-suporte', 'grantId', p_grant_id), 'in_app'
    FROM core.memberships m
    JOIN core.user_roles ur ON ur.membership_id = m.id AND ur.tenant_id = m.tenant_id
    JOIN core.role_permissions rp ON rp.role_id = ur.role_id AND rp.tenant_id = ur.tenant_id
    JOIN core.permissions p ON p.id = rp.permission_id AND p.code = 'core:support_access:approve'
   WHERE m.tenant_id = g.tenant_id AND m.status = 'active'
     AND (ur.valid_from IS NULL OR ur.valid_from <= current_date)
     AND (ur.valid_until IS NULL OR ur.valid_until >= current_date);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION core.notify_support_request(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION core.notify_support_request(uuid) TO nexmind_platform;
--> statement-breakpoint
-- Nova permissão para os administradores dos órgãos existentes (os novos recebem pelo catálogo).
INSERT INTO core.permissions (code, module_code, description, requires_reason)
VALUES ('core:support_access:approve', 'core',
        'Aprovar, recusar e revogar o acesso de suporte da NexMind', false)
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
ALTER TABLE core.roles NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.role_permissions NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
INSERT INTO core.role_permissions (tenant_id, role_id, permission_id)
SELECT ro.tenant_id, ro.id, pe.id
FROM core.roles ro
JOIN core.permissions pe ON pe.code = 'core:support_access:approve'
WHERE ro.code = 'tenant_admin' AND ro.is_system
ON CONFLICT DO NOTHING;
--> statement-breakpoint
ALTER TABLE core.roles FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.role_permissions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Nome de quem pediu, só para pedidos do próprio órgão (a aplicação não lê a equipe NexMind).
CREATE FUNCTION core.support_requester_name(p_grant_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, core AS $$
  SELECT u.full_name FROM core.support_access_grants g
  JOIN core.platform_users u ON u.id = g.platform_user_id
  WHERE g.id = p_grant_id AND g.tenant_id = core.current_tenant_id()
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION core.support_requester_name(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION core.support_requester_name(uuid) TO nexmind_app, nexmind_readonly;
