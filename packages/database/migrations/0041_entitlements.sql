ALTER TABLE "contracts"."alert_deliveries" DROP CONSTRAINT "alert_deliveries_kind_check";--> statement-breakpoint
ALTER TABLE "contracts"."alert_deliveries" ADD CONSTRAINT "alert_deliveries_kind_check" CHECK ("contracts"."alert_deliveries"."alert_kind" in ('contract_expiry', 'supplier_certificate', 'inspection_upcoming', 'inspection_overdue', 'corrective_action_due', 'communication_response_due', 'critical_occurrence', 'invoice_pending', 'commitment_low_balance', 'commitment_insufficient', 'payment_due', 'glosa_pending', 'change_step_overdue', 'change_returned', 'instrument_unsigned', 'instrument_publication', 'readjustment_due', 'repactuation_due', 'term_limit', 'rebalancing_before_end', 'unformalized_change', 'pr_expiry', 'pr_accession_deadline', 'pr_step_overdue', 'pr_accession_limit', 'pr_supplier_certificate', 'pr_contract_mismatch', 'document_expiry', 'workflow_task_overdue', 'workflow_escalation', 'plan_limit_users', 'plan_limit_storage_bytes', 'plan_limit_ai_monthly_cents'));--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Fase 14, entrega 3: limites contratados aplicados.
-- Limite efetivo = exceção do cliente (core.tenant_limits) ou, sem ela, o retrato dos termos da
-- assinatura corrente. Nulo = sem limite. Atingir o limite só recusa o que é novo: nada é
-- apagado, escondido ou bloqueado para consulta.
-- ---------------------------------------------------------------------------
CREATE FUNCTION core.limit_terms_key(p_code text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_code
    WHEN 'users' THEN 'maxUsers'
    WHEN 'storage_bytes' THEN 'maxStorageBytes'
    WHEN 'ai_monthly_cents' THEN 'aiMonthlyLimitCents'
  END
$$;
--> statement-breakpoint
-- Com o papel da aplicação, o RLS já restringe ao próprio órgão: outro p_tenant_id dá nulo/zero.
CREATE FUNCTION core.effective_limit(p_tenant_id uuid, p_code text) RETURNS bigint
LANGUAGE sql STABLE AS $$
  SELECT coalesce(
    (SELECT l.limit_value FROM core.tenant_limits l
      WHERE l.tenant_id = p_tenant_id AND l.limit_code = p_code),
    (SELECT (s.terms ->> core.limit_terms_key(p_code))::bigint FROM core.subscriptions s
      WHERE s.tenant_id = p_tenant_id AND s.status IN ('trial', 'active', 'irregular', 'suspended')
      ORDER BY s.starts_on DESC LIMIT 1))
$$;
--> statement-breakpoint
CREATE FUNCTION core.limit_usage(p_tenant_id uuid, p_code text) RETURNS bigint
LANGUAGE sql STABLE AS $$
  SELECT CASE p_code
    WHEN 'users' THEN
      (SELECT count(*) FROM core.memberships m
        WHERE m.tenant_id = p_tenant_id AND m.status IN ('active', 'invited'))
    WHEN 'storage_bytes' THEN
      (SELECT coalesce(sum(f.size_bytes), 0)::bigint FROM core.files f
        WHERE f.tenant_id = p_tenant_id AND f.status IN ('pending', 'stored') AND f.deleted_at IS NULL)
    WHEN 'ai_monthly_cents' THEN
      (SELECT coalesce(round(sum(r.cost_brl) * 100), 0)::bigint FROM core.ai_requests r
        WHERE r.tenant_id = p_tenant_id AND r.created_at >= date_trunc('month', now()))
  END
$$;
--> statement-breakpoint
-- Painel NexMind: limites e uso de um cliente (só números; o papel de plataforma não lê as
-- tabelas de negócio).
CREATE POLICY owner_counts_read ON core.tenant_limits FOR SELECT TO nexmind_owner USING (true);
--> statement-breakpoint
CREATE POLICY owner_counts_read ON core.files FOR SELECT TO nexmind_owner USING (true);
--> statement-breakpoint
CREATE POLICY owner_counts_read ON core.ai_requests FOR SELECT TO nexmind_owner USING (true);
--> statement-breakpoint
CREATE FUNCTION core.tenant_limits_status(p_tenant_id uuid)
RETURNS TABLE (limit_code text, limit_value bigint, used bigint, overridden boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, core AS $$
  SELECT c.code, core.effective_limit(p_tenant_id, c.code), core.limit_usage(p_tenant_id, c.code),
         EXISTS (SELECT 1 FROM core.tenant_limits l WHERE l.tenant_id = p_tenant_id AND l.limit_code = c.code)
  FROM unnest(array['users', 'storage_bytes', 'ai_monthly_cents']) AS c(code)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION core.tenant_limits_status(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION core.tenant_limits_status(uuid) TO nexmind_platform;
