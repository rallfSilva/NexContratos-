-- Etapa D: cadeia de hashes da auditoria e leitura do outbox pelo worker.

-- ---------------------------------------------------------------------------
-- 1. Cadeia de hashes (calculada no banco: nenhum cliente da aplicação consegue
--    pular, repetir ou forjar elos)
-- ---------------------------------------------------------------------------
-- hash(n) = SHA-256( prev_hash(n) || JSON canônico do evento n )
-- prev_hash(1) = SHA-256('nexmind:' || tenant_id)
CREATE FUNCTION core.audit_event_hash(e core.audit_logs, p_prev bytea) RETURNS bytea
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT sha256(
    p_prev || convert_to(
      jsonb_build_object(
        'tenant_id', e.tenant_id,
        'sequence', e.sequence,
        'occurred_at', to_char(e.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
        'actor_user_id', e.actor_user_id,
        'actor_type', e.actor_type,
        'action', e.action,
        'entity_type', e.entity_type,
        'entity_id', e.entity_id,
        'before_data', e.before_data,
        'after_data', e.after_data,
        'reason', e.reason,
        'ip', host(e.ip),
        'user_agent', e.user_agent,
        'correlation_id', e.correlation_id
      )::text,
      'UTF8'
    )
  )
$$;

CREATE FUNCTION core.audit_chain_before_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, core AS $$
DECLARE
  last_seq bigint;
  last_hash bytea;
BEGIN
  -- Serializa a cadeia de cada cliente sem bloquear os demais.
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.tenant_id::text, 0));

  SELECT a.sequence, a.hash INTO last_seq, last_hash
  FROM core.audit_logs a
  WHERE a.tenant_id = NEW.tenant_id
  ORDER BY a.sequence DESC
  LIMIT 1;

  NEW.sequence := coalesce(last_seq, 0) + 1;
  NEW.prev_hash := coalesce(last_hash, sha256(convert_to('nexmind:' || NEW.tenant_id::text, 'UTF8')));
  NEW.occurred_at := clock_timestamp();
  NEW.hash := core.audit_event_hash(NEW, NEW.prev_hash);
  RETURN NEW;
END
$$;

CREATE TRIGGER audit_logs_chain BEFORE INSERT ON core.audit_logs
  FOR EACH ROW EXECUTE FUNCTION core.audit_chain_before_insert();

-- Recalcula a cadeia do cliente do contexto atual (RLS restringe às linhas dele).
-- Devolve quantos elos conferiu e o primeiro elo quebrado, se houver.
CREATE FUNCTION core.verify_audit_chain()
RETURNS TABLE (checked bigint, broken_sequence bigint, reason text)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, core AS $$
DECLARE
  r core.audit_logs;
  expected_prev bytea;
  expected_seq bigint := 0;
  n bigint := 0;
BEGIN
  IF core.current_tenant_id() IS NULL THEN
    RAISE EXCEPTION 'Sem contexto de cliente' USING ERRCODE = 'insufficient_privilege';
  END IF;
  expected_prev := sha256(convert_to('nexmind:' || core.current_tenant_id()::text, 'UTF8'));

  FOR r IN SELECT * FROM core.audit_logs ORDER BY sequence LOOP
    expected_seq := expected_seq + 1;
    IF r.sequence <> expected_seq THEN
      RETURN QUERY SELECT n, r.sequence, 'sequência interrompida (evento removido ou inserido fora da cadeia)'::text;
      RETURN;
    END IF;
    IF r.prev_hash IS DISTINCT FROM expected_prev THEN
      RETURN QUERY SELECT n, r.sequence, 'elo anterior não confere'::text;
      RETURN;
    END IF;
    IF r.hash IS DISTINCT FROM core.audit_event_hash(r, r.prev_hash) THEN
      RETURN QUERY SELECT n, r.sequence, 'conteúdo do evento foi alterado'::text;
      RETURN;
    END IF;
    expected_prev := r.hash;
    n := n + 1;
  END LOOP;
  RETURN QUERY SELECT n, NULL::bigint, NULL::text;
END
$$;

GRANT EXECUTE ON FUNCTION core.verify_audit_chain() TO nexmind_app;

-- ---------------------------------------------------------------------------
-- 2. Outbox: o worker lê eventos de todos os clientes só por estas funções
-- ---------------------------------------------------------------------------
CREATE POLICY outbox_relay ON core.outbox_events FOR ALL TO nexmind_owner USING (true) WITH CHECK (true);

-- Trava os eventos pendentes (SKIP LOCKED) até o fim da transação do worker.
CREATE FUNCTION core.claim_outbox_events(p_limit integer)
RETURNS TABLE (id uuid, tenant_id uuid, event_type text, event_version integer, payload jsonb,
               correlation_id text, actor_user_id uuid, occurred_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core AS $$
  SELECT o.id, o.tenant_id, o.event_type, o.event_version, o.payload,
         o.correlation_id, o.actor_user_id, o.occurred_at
  FROM core.outbox_events o
  WHERE o.status = 'pending'
  ORDER BY o.occurred_at
  LIMIT greatest(1, least(p_limit, 500))
  FOR UPDATE SKIP LOCKED
$$;

CREATE FUNCTION core.mark_outbox_published(p_ids uuid[]) RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core AS $$
  WITH done AS (
    UPDATE core.outbox_events SET status = 'published', published_at = now()
    WHERE id = ANY (p_ids) AND status = 'pending'
    RETURNING 1
  ) SELECT count(*)::integer FROM done
$$;

CREATE FUNCTION core.mark_outbox_failed(p_id uuid, p_error text, p_max_attempts integer) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core AS $$
  UPDATE core.outbox_events
  SET attempts = attempts + 1,
      last_error = left(p_error, 1000),
      status = CASE WHEN attempts + 1 >= p_max_attempts THEN 'failed' ELSE 'pending' END
  WHERE id = p_id AND status = 'pending'
$$;

REVOKE ALL ON FUNCTION core.claim_outbox_events(integer), core.mark_outbox_published(uuid[]),
  core.mark_outbox_failed(uuid, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.claim_outbox_events(integer), core.mark_outbox_published(uuid[]),
  core.mark_outbox_failed(uuid, text, integer) TO nexmind_app;
