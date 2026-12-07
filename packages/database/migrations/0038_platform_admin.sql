CREATE TABLE "core"."platform_audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"sequence" bigint NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"platform_user_id" uuid,
	"tenant_id" uuid,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text,
	"before_data" jsonb,
	"after_data" jsonb,
	"reason" text,
	"ip" "inet",
	"user_agent" text,
	"correlation_id" text,
	"prev_hash" "bytea",
	"hash" "bytea",
	CONSTRAINT "platform_audit_logs_sequence_key" UNIQUE("sequence")
);
--> statement-breakpoint
ALTER TABLE "core"."audit_logs" DROP CONSTRAINT "audit_logs_actor_type_check";--> statement-breakpoint
ALTER TABLE "core"."platform_users" DROP CONSTRAINT "platform_users_role_check";--> statement-breakpoint
-- Fase 14: quatro papéis fixos. O antigo "financeiro" vira o comercial (assinaturas e valores).
UPDATE core.platform_users SET role = 'platform_commercial' WHERE role = 'platform_billing';--> statement-breakpoint
ALTER TABLE "core"."platform_users" ADD COLUMN "deactivated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "core"."platform_users" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "core"."platform_users" ADD COLUMN "updated_by" uuid;--> statement-breakpoint
ALTER TABLE "core"."platform_audit_logs" ADD CONSTRAINT "platform_audit_logs_platform_user_id_platform_users_id_fk" FOREIGN KEY ("platform_user_id") REFERENCES "core"."platform_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."platform_audit_logs" ADD CONSTRAINT "platform_audit_logs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "platform_audit_logs_tenant_idx" ON "core"."platform_audit_logs" USING btree ("tenant_id","occurred_at");--> statement-breakpoint
CREATE INDEX "platform_audit_logs_entity_idx" ON "core"."platform_audit_logs" USING btree ("entity_type","entity_id");--> statement-breakpoint
ALTER TABLE "core"."platform_users" ADD CONSTRAINT "platform_users_email_key" UNIQUE("email");--> statement-breakpoint
ALTER TABLE "core"."audit_logs" ADD CONSTRAINT "audit_logs_actor_type_check" CHECK ("core"."audit_logs"."actor_type" in ('user', 'support', 'system', 'platform'));--> statement-breakpoint
ALTER TABLE "core"."platform_users" ADD CONSTRAINT "platform_users_role_check" CHECK ("core"."platform_users"."role" in ('platform_superadmin', 'platform_operations', 'platform_commercial', 'platform_support'));
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Trilha da plataforma: cadeia única, calculada no banco, só de inserção.
-- hash(n) = SHA-256( prev_hash(n) || JSON canônico do evento n ); prev_hash(1) = SHA-256('nexmind:platform')
-- ---------------------------------------------------------------------------
CREATE FUNCTION core.platform_audit_event_hash(e core.platform_audit_logs, p_prev bytea) RETURNS bytea
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT sha256(
    p_prev || convert_to(
      jsonb_build_object(
        'sequence', e.sequence,
        'occurred_at', to_char(e.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
        'platform_user_id', e.platform_user_id,
        'tenant_id', e.tenant_id,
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
--> statement-breakpoint
CREATE FUNCTION core.platform_audit_chain_before_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, core AS $$
DECLARE
  last_seq bigint;
  last_hash bytea;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('nexmind:platform-audit', 0));
  SELECT a.sequence, a.hash INTO last_seq, last_hash
  FROM core.platform_audit_logs a ORDER BY a.sequence DESC LIMIT 1;
  NEW.sequence := coalesce(last_seq, 0) + 1;
  NEW.prev_hash := coalesce(last_hash, sha256(convert_to('nexmind:platform', 'UTF8')));
  NEW.occurred_at := clock_timestamp();
  NEW.hash := core.platform_audit_event_hash(NEW, NEW.prev_hash);
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER platform_audit_logs_chain BEFORE INSERT ON core.platform_audit_logs
  FOR EACH ROW EXECUTE FUNCTION core.platform_audit_chain_before_insert();
--> statement-breakpoint
CREATE TRIGGER platform_audit_logs_immutable BEFORE UPDATE OR DELETE ON core.platform_audit_logs
  FOR EACH ROW EXECUTE FUNCTION core.forbid_change();
--> statement-breakpoint
CREATE TRIGGER platform_audit_logs_no_truncate BEFORE TRUNCATE ON core.platform_audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION core.forbid_change();
--> statement-breakpoint
ALTER TABLE core.platform_audit_logs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.platform_audit_logs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- A equipe lê a trilha; só a função abaixo (dona da tabela) grava.
CREATE POLICY platform_read ON core.platform_audit_logs FOR SELECT TO nexmind_platform USING (true);
--> statement-breakpoint
CREATE POLICY platform_audit_writer ON core.platform_audit_logs TO nexmind_owner USING (true) WITH CHECK (true);
--> statement-breakpoint
-- A aplicação não grava nem vê nada (sem política para ela, o RLS devolve zero linhas).
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON core.platform_audit_logs FROM nexmind_app;
--> statement-breakpoint
GRANT SELECT ON core.platform_audit_logs TO nexmind_platform;
--> statement-breakpoint
-- A função abaixo (do dono) grava o reflexo na trilha do órgão: o gatilho da cadeia lê o último
-- elo daquele órgão. Só o dono tem esta política; a aplicação continua isolada por órgão.
CREATE POLICY platform_audit_mirror_read ON core.audit_logs FOR SELECT TO nexmind_owner USING (true);
--> statement-breakpoint
CREATE POLICY platform_audit_mirror_insert ON core.audit_logs FOR INSERT TO nexmind_owner
  WITH CHECK (actor_type = 'platform');
--> statement-breakpoint
-- Grava a ação na trilha da plataforma e, quando há órgão, também na trilha do órgão
-- (actor_type = 'platform'), para o administrador do órgão ver o que a NexMind fez.
CREATE FUNCTION core.platform_audit_record(
  p_platform_user_id uuid, p_tenant_id uuid, p_action text, p_entity_type text, p_entity_id text,
  p_before jsonb, p_after jsonb, p_reason text, p_ip inet, p_user_agent text, p_correlation_id text
) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core AS $$
DECLARE
  seq bigint;
BEGIN
  IF p_platform_user_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM core.platform_users WHERE id = p_platform_user_id
  ) THEN
    RAISE EXCEPTION 'membro da equipe desconhecido' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO core.platform_audit_logs (sequence, platform_user_id, tenant_id, action, entity_type,
    entity_id, before_data, after_data, reason, ip, user_agent, correlation_id)
  VALUES (0, p_platform_user_id, p_tenant_id, p_action, p_entity_type, p_entity_id, p_before,
    p_after, nullif(trim(p_reason), ''), p_ip, left(p_user_agent, 500), p_correlation_id)
  RETURNING sequence INTO seq;

  IF p_tenant_id IS NOT NULL THEN
    INSERT INTO core.audit_logs (tenant_id, sequence, actor_user_id, actor_type, action, entity_type,
      entity_id, before_data, after_data, reason, ip, user_agent, correlation_id)
    VALUES (p_tenant_id, 0, p_platform_user_id, 'platform', p_action, p_entity_type,
      CASE WHEN p_entity_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN p_entity_id::uuid END,
      p_before, p_after, nullif(trim(p_reason), ''), p_ip, left(p_user_agent, 500), p_correlation_id);
  END IF;
  RETURN seq;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION core.platform_audit_record(uuid, uuid, text, text, text, jsonb, jsonb, text, inet, text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION core.platform_audit_record(uuid, uuid, text, text, text, jsonb, jsonb, text, inet, text, text) TO nexmind_platform;
--> statement-breakpoint
-- Recalcula a cadeia da plataforma; devolve quantos elos conferiu e o primeiro quebrado.
CREATE FUNCTION core.verify_platform_audit_chain()
RETURNS TABLE (checked bigint, broken_sequence bigint, reason text)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, core AS $$
DECLARE
  r core.platform_audit_logs;
  expected_prev bytea := sha256(convert_to('nexmind:platform', 'UTF8'));
  expected_seq bigint := 0;
  n bigint := 0;
BEGIN
  FOR r IN SELECT * FROM core.platform_audit_logs ORDER BY sequence LOOP
    expected_seq := expected_seq + 1;
    IF r.sequence <> expected_seq THEN
      RETURN QUERY SELECT n, r.sequence, 'sequência interrompida'::text;
      RETURN;
    END IF;
    IF r.prev_hash IS DISTINCT FROM expected_prev THEN
      RETURN QUERY SELECT n, r.sequence, 'elo anterior não confere'::text;
      RETURN;
    END IF;
    IF r.hash IS DISTINCT FROM core.platform_audit_event_hash(r, r.prev_hash) THEN
      RETURN QUERY SELECT n, r.sequence, 'conteúdo do evento foi alterado'::text;
      RETURN;
    END IF;
    expected_prev := r.hash;
    n := n + 1;
  END LOOP;
  RETURN QUERY SELECT n, NULL::bigint, NULL::text;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION core.verify_platform_audit_chain() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION core.verify_platform_audit_chain() TO nexmind_platform;

