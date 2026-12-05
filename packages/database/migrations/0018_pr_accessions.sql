-- ---------------------------------------------------------------------------
-- Fase 08, entrega 3: adesões. Regra de adesão vigente numa data, limites de adesão por item
-- (50% por órgão e o dobro no total, conforme a regra), liberação da reserva de uma adesão e
-- expiração das adesões autorizadas sem contrato no prazo (Decreto 11.462, art. 31, § 2º).
-- ---------------------------------------------------------------------------
-- Regra aplicável: a do regulamento da ata, se houver; senão a regra geral (regulamento nulo).
CREATE FUNCTION contracts.pr_rule_for(p_tenant uuid, p_regulation text, p_on date)
RETURNS SETOF contracts.price_registration_rules
LANGUAGE sql STABLE AS $$
  SELECT r.* FROM contracts.price_registration_rules r
  WHERE r.tenant_id = p_tenant AND r.active
    AND (r.regulation IS NULL OR r.regulation = p_regulation)
    AND r.valid_from <= p_on AND (r.valid_to IS NULL OR r.valid_to >= p_on)
  ORDER BY (r.regulation IS NOT NULL) DESC, r.valid_from DESC, r.created_at DESC
  LIMIT 1
$$;
--> statement-breakpoint
-- Limites de adesão por item, pela regra vigente hoje. Uso das adesões = distribuído (por
-- remanejamento) + reservado dos não participantes; o consumo baixa o disponível, não o uso.
CREATE VIEW contracts.price_registration_accession_limits WITH (security_invoker = true) AS
SELECT b.tenant_id, b.price_registration_id, b.item_id, b.number, b.registered_quantity,
  b.accession_used, r.id AS rule_id, r.code AS rule_code, r.per_agency_limit_pct,
  r.total_limit_multiple,
  round(b.registered_quantity * r.per_agency_limit_pct / 100, 4) AS per_agency_limit,
  round(b.registered_quantity * r.total_limit_multiple, 4) AS total_limit,
  round(b.registered_quantity * r.total_limit_multiple, 4) - b.accession_used AS total_available
FROM contracts.price_registration_item_balances b
JOIN contracts.price_registrations pr ON pr.tenant_id = b.tenant_id AND pr.id = b.price_registration_id
LEFT JOIN LATERAL contracts.pr_rule_for(b.tenant_id, pr.regulation,
  (now() AT TIME ZONE 'America/Sao_Paulo')::date) r ON true;
--> statement-breakpoint
-- Reserva ainda não usada de uma adesão, por item: reservado − liberado − consumido pelos
-- contratos da própria adesão.
CREATE FUNCTION contracts.pr_request_open_reserve(p_tenant uuid, p_request uuid)
RETURNS TABLE (item_id uuid, party_id uuid, open_quantity numeric)
LANGUAGE sql STABLE AS $$
  SELECT b.item_id, b.party_id,
    coalesce(sum(b.signed_quantity) FILTER (WHERE b.bucket = 'reservado'), 0)
      - coalesce(sum(b.signed_quantity) FILTER (WHERE b.bucket = 'consumido'), 0) AS open_quantity
  FROM contracts.price_registration_quantity_entries e
  JOIN contracts.price_registration_quantity_buckets b ON b.tenant_id = e.tenant_id AND b.entry_id = e.id
  WHERE e.tenant_id = p_tenant AND e.request_id = p_request AND b.bucket IN ('reservado', 'consumido')
  GROUP BY b.item_id, b.party_id
$$;
--> statement-breakpoint
-- Libera a reserva não usada de uma adesão (expiração, cancelamento ou encerramento).
CREATE FUNCTION contracts.release_accession_reserve(p_tenant uuid, p_request uuid, p_reason text,
  p_on date, p_actor uuid)
RETURNS numeric
LANGUAGE plpgsql AS $$
DECLARE
  req record;
  r record;
  total numeric := 0;
BEGIN
  SELECT * INTO req FROM contracts.price_registration_requests
  WHERE tenant_id = p_tenant AND id = p_request FOR UPDATE;
  FOR r IN SELECT * FROM contracts.pr_request_open_reserve(p_tenant, p_request) WHERE open_quantity > 0 LOOP
    INSERT INTO contracts.price_registration_quantity_entries
      (tenant_id, price_registration_id, item_id, party_id, kind, quantity, effective_on,
       request_id, reason, created_by)
    VALUES (p_tenant, req.price_registration_id, r.item_id, r.party_id, 'liberacao', r.open_quantity,
      p_on, p_request, p_reason, p_actor);
    total := total + r.open_quantity;
  END LOOP;
  RETURN total;
END
$$;
--> statement-breakpoint
-- Rotina diária: adesão autorizada com prazo vencido vira "expirada" e libera a reserva; adesão
-- já contratada com sobra de reserva é encerrada e libera a sobra.
CREATE FUNCTION contracts.expire_price_registration_accessions(p_tenant uuid, p_today date)
RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
  req record;
  n integer := 0;
  next_status text;
BEGIN
  FOR req IN
    SELECT id, price_registration_id, status FROM contracts.price_registration_requests
    WHERE tenant_id = p_tenant AND track IN ('adesao_recebida', 'adesao_solicitada')
      AND status IN ('autorizada', 'contratada') AND expires_on < p_today
    ORDER BY expires_on, id
    FOR UPDATE SKIP LOCKED
  LOOP
    next_status := CASE req.status WHEN 'autorizada' THEN 'expirada' ELSE 'encerrada' END;
    PERFORM contracts.release_accession_reserve(p_tenant, req.id,
      'Prazo para contratar vencido: reserva liberada', p_today, NULL);
    UPDATE contracts.price_registration_requests
    SET status = next_status,
      status_reason = 'Prazo para contratar vencido (Decreto 11.462/2023, art. 31, § 2º)',
      current_step = NULL, step_due_on = NULL, version = version + 1
    WHERE tenant_id = p_tenant AND id = req.id;
    INSERT INTO contracts.price_registration_request_steps
      (tenant_id, price_registration_id, request_id, action, from_status, to_status, text)
    VALUES (p_tenant, req.price_registration_id, req.id, 'situacao', req.status, next_status,
      'Prazo para contratar vencido: reserva não usada liberada automaticamente');
    n := n + 1;
  END LOOP;
  RETURN n;
END
$$;
--> statement-breakpoint
GRANT SELECT ON contracts.price_registration_accession_limits TO nexmind_app, nexmind_readonly;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION contracts.pr_rule_for(uuid, text, date),
  contracts.pr_request_open_reserve(uuid, uuid),
  contracts.release_accession_reserve(uuid, uuid, text, date, uuid),
  contracts.expire_price_registration_accessions(uuid, date) TO nexmind_app;
