CREATE TABLE "core"."ai_exchange_rates" (
	"currency" text NOT NULL,
	"valid_from" date NOT NULL,
	"rate_brl" numeric(12, 6) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	CONSTRAINT "ai_exchange_rates_currency_valid_from_pk" PRIMARY KEY("currency","valid_from"),
	CONSTRAINT "ai_exchange_rates_rate_check" CHECK ("core"."ai_exchange_rates"."rate_brl" > 0)
);
--> statement-breakpoint
CREATE TABLE "core"."ai_model_prices" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"input_per_mtok" numeric(12, 6) NOT NULL,
	"output_per_mtok" numeric(12, 6) NOT NULL,
	"cache_read_per_mtok" numeric(12, 6) DEFAULT '0' NOT NULL,
	"cache_write_per_mtok" numeric(12, 6) DEFAULT '0' NOT NULL,
	"valid_from" date NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	CONSTRAINT "ai_model_prices_currency_check" CHECK ("core"."ai_model_prices"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "ai_model_prices_values_check" CHECK ("core"."ai_model_prices"."input_per_mtok" >= 0 and "core"."ai_model_prices"."output_per_mtok" >= 0 and "core"."ai_model_prices"."cache_read_per_mtok" >= 0
        and "core"."ai_model_prices"."cache_write_per_mtok" >= 0)
);
--> statement-breakpoint
CREATE TABLE "core"."ai_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid,
	"feature" text NOT NULL,
	"operation" text NOT NULL,
	"provider" text,
	"model" text,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cache_read_tokens" integer DEFAULT 0 NOT NULL,
	"cache_write_tokens" integer DEFAULT 0 NOT NULL,
	"cost_brl" numeric(14, 6) DEFAULT '0' NOT NULL,
	"price_missing" boolean DEFAULT false NOT NULL,
	"duration_ms" integer,
	"status" text NOT NULL,
	"error_kind" text,
	"error" text,
	"sources" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_requests_status_check" CHECK ("core"."ai_requests"."status" in ('ok', 'erro', 'bloqueado')),
	CONSTRAINT "ai_requests_feature_check" CHECK ("core"."ai_requests"."feature" in ('assistente', 'documentos', 'analise', 'minutas', 'sugestoes'))
);
--> statement-breakpoint
CREATE TABLE "core"."ai_tenant_settings" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"features" text[] DEFAULT '{}'::text[] NOT NULL,
	"monthly_budget_brl" numeric(12, 2) DEFAULT '0' NOT NULL,
	"per_user_monthly_brl" numeric(12, 2),
	"per_user_per_minute" integer DEFAULT 10 NOT NULL,
	"allow_restricted" boolean DEFAULT false NOT NULL,
	"conversation_retention_days" integer DEFAULT 90 NOT NULL,
	"terms_version" text,
	"terms_accepted_by" uuid,
	"terms_accepted_at" timestamp with time zone,
	"platform_blocked_at" timestamp with time zone,
	"platform_blocked_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "ai_tenant_settings_features_check" CHECK ("core"."ai_tenant_settings"."features" <@ array['assistente', 'documentos', 'analise', 'minutas', 'sugestoes']::text[]),
	CONSTRAINT "ai_tenant_settings_limits_check" CHECK ("core"."ai_tenant_settings"."monthly_budget_brl" >= 0 and ("core"."ai_tenant_settings"."per_user_monthly_brl" is null or "core"."ai_tenant_settings"."per_user_monthly_brl" >= 0)
        and "core"."ai_tenant_settings"."per_user_per_minute" between 1 and 120),
	CONSTRAINT "ai_tenant_settings_retention_check" CHECK ("core"."ai_tenant_settings"."conversation_retention_days" between 0 and 365),
	CONSTRAINT "ai_tenant_settings_terms_check" CHECK (("core"."ai_tenant_settings"."terms_accepted_at" is null) = ("core"."ai_tenant_settings"."terms_version" is null))
);
--> statement-breakpoint
ALTER TABLE "core"."ai_requests" ADD CONSTRAINT "ai_requests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."ai_tenant_settings" ADD CONSTRAINT "ai_tenant_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_model_prices_lookup_idx" ON "core"."ai_model_prices" USING btree ("provider","model","valid_from");--> statement-breakpoint
CREATE INDEX "ai_requests_tenant_created_idx" ON "core"."ai_requests" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "ai_requests_user_created_idx" ON "core"."ai_requests" USING btree ("tenant_id","user_id","created_at");--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON core.ai_tenant_settings FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
SELECT core.apply_tenant_rls('core.ai_tenant_settings');
--> statement-breakpoint
SELECT core.apply_tenant_rls('core.ai_requests');
--> statement-breakpoint
-- Chamadas ao provedor são o histórico de uso e custo: nunca mudam.
CREATE TRIGGER ai_requests_immutable BEFORE UPDATE OR DELETE ON core.ai_requests
  FOR EACH ROW EXECUTE FUNCTION core.forbid_change();
--> statement-breakpoint
CREATE TRIGGER ai_requests_no_truncate BEFORE TRUNCATE ON core.ai_requests
  FOR EACH STATEMENT EXECUTE FUNCTION core.forbid_change();
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON core.ai_requests FROM nexmind_app;
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON core.ai_tenant_settings FROM nexmind_app;
--> statement-breakpoint
-- Preço e câmbio: tabelas da plataforma, sem órgão. A aplicação só lê; o Painel NexMind grava.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON core.ai_model_prices, core.ai_exchange_rates FROM nexmind_app;
--> statement-breakpoint
GRANT SELECT ON core.ai_model_prices, core.ai_exchange_rates TO nexmind_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON core.ai_model_prices, core.ai_exchange_rates TO nexmind_platform;
--> statement-breakpoint
-- O Painel NexMind vê a configuração e o consumo (sem conteúdo) e pode bloquear um órgão.
GRANT SELECT, INSERT, UPDATE ON core.ai_tenant_settings TO nexmind_platform;
--> statement-breakpoint
GRANT SELECT ON core.ai_requests TO nexmind_platform;
--> statement-breakpoint
CREATE POLICY platform_all ON core.ai_tenant_settings TO nexmind_platform USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY platform_read ON core.ai_requests FOR SELECT TO nexmind_platform USING (true);
--> statement-breakpoint
-- O bloqueio de emergência é da plataforma; o órgão não grava nem limpa essas colunas. A
-- plataforma, por sua vez, só mexe no bloqueio, nunca na configuração do órgão.
CREATE FUNCTION core.ai_settings_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF current_user = 'nexmind_platform' THEN
    IF TG_OP = 'UPDATE' AND (
      NEW.features IS DISTINCT FROM OLD.features
      OR NEW.monthly_budget_brl IS DISTINCT FROM OLD.monthly_budget_brl
      OR NEW.per_user_monthly_brl IS DISTINCT FROM OLD.per_user_monthly_brl
      OR NEW.per_user_per_minute IS DISTINCT FROM OLD.per_user_per_minute
      OR NEW.allow_restricted IS DISTINCT FROM OLD.allow_restricted
      OR NEW.conversation_retention_days IS DISTINCT FROM OLD.conversation_retention_days
      OR NEW.terms_version IS DISTINCT FROM OLD.terms_version
      OR NEW.terms_accepted_by IS DISTINCT FROM OLD.terms_accepted_by
      OR NEW.terms_accepted_at IS DISTINCT FROM OLD.terms_accepted_at)
    THEN
      RAISE EXCEPTION 'a configuração do NexMind AI é do órgão' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSIF (TG_OP = 'INSERT' AND (NEW.platform_blocked_at IS NOT NULL OR NEW.platform_blocked_reason IS NOT NULL))
    OR (TG_OP = 'UPDATE' AND (
      NEW.platform_blocked_at IS DISTINCT FROM OLD.platform_blocked_at
      OR NEW.platform_blocked_reason IS DISTINCT FROM OLD.platform_blocked_reason))
  THEN
    RAISE EXCEPTION 'o bloqueio do NexMind AI é feito pela equipe NexMind'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER ai_settings_guard BEFORE INSERT OR UPDATE ON core.ai_tenant_settings
  FOR EACH ROW EXECUTE FUNCTION core.ai_settings_guard();
--> statement-breakpoint
-- Preços publicados pelos provedores (consultados em 03/11/2026 e 06/12/2026). A escrita em cache
-- do Claude está estimada em 1,25 vez a entrada e a leitura em cache do Haiku em 10%: conferir.
INSERT INTO core.ai_model_prices (provider, model, input_per_mtok, output_per_mtok,
  cache_read_per_mtok, cache_write_per_mtok, valid_from, notes, created_by) VALUES
  ('anthropic', 'claude-opus-5-5', 4, 20, 0.20, 5.00, '2026-11-03', 'tabela publicada; escrita em cache estimada', 'migracao'),
  ('anthropic', 'claude-sonnet-5-5', 2, 10, 0.10, 2.50, '2026-11-03', 'tabela publicada; escrita em cache estimada', 'migracao'),
  ('anthropic', 'claude-haiku-5-5', 0.10, 0.50, 0.01, 0.125, '2026-11-03', 'entrada até 100 mil tokens; cache estimado', 'migracao'),
  ('google', 'gemini-embedding-001', 0.15, 0, 0, 0, '2026-12-06', 'tabela publicada (nível pago)', 'migracao');
--> statement-breakpoint
-- NexMind AI (fase 12).
INSERT INTO core.permissions (code, module_code, description, requires_reason) VALUES
  ('contracts:ai:use', 'contracts.ai', 'Usar o assistente e as consultas do NexMind AI, no alcance de cada pessoa', false),
  ('contracts:ai:analyze', 'contracts.ai', 'Pedir análise de contrato, comparação e extração com IA', false),
  ('contracts:ai:draft', 'contracts.ai', 'Gerar minutas com apoio de IA', false),
  ('contracts:ai:configure', 'contracts.ai', 'Configurar o NexMind AI no órgão: funcionalidades, limites, retenção e termo', false)
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
ALTER TABLE core.roles NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.role_permissions NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Mesma tabela de AI_ROLE_GRANTS (src/seed/catalog.ts).
WITH grants(role_code, permission_code) AS (
  SELECT 'tenant_admin', 'contracts:ai:configure'
  UNION ALL
  SELECT r, 'contracts:ai:use' FROM unnest(ARRAY['competent_authority', 'contract_manager', 'technical_inspector', 'sector_inspector', 'administrative_inspector', 'contracts_office', 'finance', 'legal', 'internal_control']) r
  UNION ALL
  SELECT r, 'contracts:ai:analyze' FROM unnest(ARRAY['contract_manager', 'contracts_office', 'legal', 'internal_control']) r
  UNION ALL
  SELECT r, 'contracts:ai:draft' FROM unnest(ARRAY['contract_manager', 'technical_inspector', 'sector_inspector', 'administrative_inspector', 'contracts_office']) r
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
