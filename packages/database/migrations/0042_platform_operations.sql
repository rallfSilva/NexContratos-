CREATE TABLE "core"."platform_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "platform_settings_key_check" CHECK ("core"."platform_settings"."key" in ('maintenance_notice'))
);
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Fase 14, entrega 4: consumo, saúde e aviso de manutenção.
-- ---------------------------------------------------------------------------
-- Aviso de manutenção: o app do órgão lê; só a plataforma escreve.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON core.platform_settings FROM nexmind_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON core.platform_settings TO nexmind_platform;
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON core.platform_settings
  FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
-- Consumo do mês, gravado pela rotina diária no contexto do órgão (RLS). Só números agregados.
CREATE FUNCTION core.record_usage(p_tenant_id uuid, p_day date) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
  v_period date := date_trunc('month', p_day)::date;
  v_from timestamptz := date_trunc('month', p_day)::timestamptz;
  n integer;
BEGIN
  INSERT INTO core.usage_counters (tenant_id, counter_code, period, value, updated_at)
  SELECT p_tenant_id, c.code, v_period, c.value, now()
  FROM (VALUES
    ('users_active', (SELECT count(*) FROM core.memberships m
                       WHERE m.tenant_id = p_tenant_id AND m.status = 'active')),
    ('users_invited', (SELECT count(*) FROM core.memberships m
                        WHERE m.tenant_id = p_tenant_id AND m.status = 'invited')),
    ('users_logged_in', (SELECT count(DISTINCT a.user_id) FROM core.access_logs a
                          WHERE a.tenant_id = p_tenant_id AND a.event = 'login'
                            AND a.occurred_at >= v_from)),
    ('contracts', (SELECT count(*) FROM contracts.contracts c
                    WHERE c.tenant_id = p_tenant_id AND c.deleted_at IS NULL)),
    ('files', (SELECT count(*) FROM core.files f
                WHERE f.tenant_id = p_tenant_id AND f.status = 'stored' AND f.deleted_at IS NULL)),
    ('storage_bytes', core.limit_usage(p_tenant_id, 'storage_bytes')),
    ('ai_requests', (SELECT count(*) FROM core.ai_requests r
                      WHERE r.tenant_id = p_tenant_id AND r.status = 'ok' AND r.created_at >= v_from)),
    ('ai_cost_cents', core.limit_usage(p_tenant_id, 'ai_monthly_cents'))
  ) AS c(code, value)
  ON CONFLICT (tenant_id, counter_code, period)
  DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END
$$;
--> statement-breakpoint
-- Saúde: erros do NexMind AI nas últimas 24 h, sem conteúdo (só contagens).
CREATE FUNCTION core.platform_ai_health()
RETURNS TABLE (requests_24h bigint, errors_24h bigint, last_error_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, core AS $$
  SELECT count(*) FILTER (WHERE r.status <> 'bloqueado'),
         count(*) FILTER (WHERE r.status = 'erro'),
         max(r.created_at) FILTER (WHERE r.status = 'erro')
  FROM core.ai_requests r WHERE r.created_at >= now() - interval '24 hours'
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION core.platform_ai_health() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION core.platform_ai_health() TO nexmind_platform;
