CREATE TABLE "core"."subscription_events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"subscription_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"term_number" text,
	"amendment_kind" text,
	"effective_on" date,
	"ends_on" date,
	"contract_value_cents" bigint,
	"monthly_value_cents" bigint,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"reason" text,
	"platform_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscription_events_kind_check" CHECK ("core"."subscription_events"."kind" in ('created', 'amendment', 'plan_changed', 'terms_applied', 'status_changed')),
	CONSTRAINT "subscription_events_amendment_check" CHECK (("core"."subscription_events"."kind" = 'amendment') = ("core"."subscription_events"."amendment_kind" is not null)
        and ("core"."subscription_events"."amendment_kind" is null or "core"."subscription_events"."amendment_kind" in
          ('prorrogacao', 'reajuste', 'acrescimo', 'supressao', 'outro')))
);
--> statement-breakpoint
CREATE TABLE "core"."subscription_invoices" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"subscription_id" uuid NOT NULL,
	"invoice_number" text NOT NULL,
	"competence" date NOT NULL,
	"amount_cents" bigint NOT NULL,
	"issued_on" date NOT NULL,
	"due_on" date NOT NULL,
	"commitment_number" text,
	"paid_on" date,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "subscription_invoices_number_key" UNIQUE("subscription_id","invoice_number"),
	CONSTRAINT "subscription_invoices_values_check" CHECK ("core"."subscription_invoices"."amount_cents" > 0 and "core"."subscription_invoices"."due_on" >= "core"."subscription_invoices"."issued_on"
        and ("core"."subscription_invoices"."paid_on" is null or "core"."subscription_invoices"."paid_on" >= "core"."subscription_invoices"."issued_on"))
);
--> statement-breakpoint
ALTER TABLE "core"."subscriptions" DROP CONSTRAINT "subscriptions_status_check";--> statement-breakpoint
-- Fase 14: "em atraso" vira "em regularização" (marcada pela equipe, nunca por cobrança).
UPDATE core.subscriptions SET status = 'irregular' WHERE status = 'past_due';--> statement-breakpoint
ALTER TABLE "core"."plans" ADD COLUMN "price_cents" bigint;--> statement-breakpoint
ALTER TABLE "core"."plans" ADD COLUMN "billing_period" text DEFAULT 'mensal' NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."plans" ADD COLUMN "trial_days" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."plans" ADD COLUMN "ai_monthly_limit_cents" bigint;--> statement-breakpoint
ALTER TABLE "core"."plans" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."subscriptions" ADD COLUMN "status_reason" text;--> statement-breakpoint
ALTER TABLE "core"."subscriptions" ADD COLUMN "procurement_modality" text;--> statement-breakpoint
ALTER TABLE "core"."subscriptions" ADD COLUMN "process_number" text;--> statement-breakpoint
ALTER TABLE "core"."subscriptions" ADD COLUMN "contract_number" text;--> statement-breakpoint
ALTER TABLE "core"."subscriptions" ADD COLUMN "pncp_url" text;--> statement-breakpoint
ALTER TABLE "core"."subscriptions" ADD COLUMN "signed_on" date;--> statement-breakpoint
ALTER TABLE "core"."subscriptions" ADD COLUMN "contract_value_cents" bigint;--> statement-breakpoint
ALTER TABLE "core"."subscriptions" ADD COLUMN "monthly_value_cents" bigint;--> statement-breakpoint
ALTER TABLE "core"."subscriptions" ADD COLUMN "payment_term_days" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."subscriptions" ADD COLUMN "notes" text;--> statement-breakpoint
ALTER TABLE "core"."subscriptions" ADD COLUMN "terms" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."subscription_events" ADD CONSTRAINT "subscription_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."subscription_events" ADD CONSTRAINT "subscription_events_subscription_id_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "core"."subscriptions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."subscription_invoices" ADD CONSTRAINT "subscription_invoices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."subscription_invoices" ADD CONSTRAINT "subscription_invoices_subscription_id_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "core"."subscriptions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."plans" ADD CONSTRAINT "plans_billing_period_check" CHECK ("core"."plans"."billing_period" in ('mensal', 'anual', 'outra'));--> statement-breakpoint
ALTER TABLE "core"."plans" ADD CONSTRAINT "plans_values_check" CHECK (("core"."plans"."price_cents" is null or "core"."plans"."price_cents" >= 0) and "core"."plans"."trial_days" between 0 and 365
        and ("core"."plans"."ai_monthly_limit_cents" is null or "core"."plans"."ai_monthly_limit_cents" >= 0)
        and ("core"."plans"."max_users" is null or "core"."plans"."max_users" > 0)
        and ("core"."plans"."max_storage_bytes" is null or "core"."plans"."max_storage_bytes" > 0));--> statement-breakpoint
ALTER TABLE "core"."subscriptions" ADD CONSTRAINT "subscriptions_modality_check" CHECK ("core"."subscriptions"."procurement_modality" is null or "core"."subscriptions"."procurement_modality" in
        ('pregao_eletronico', 'dispensa', 'inexigibilidade', 'adesao_ata', 'outra'));--> statement-breakpoint
ALTER TABLE "core"."subscriptions" ADD CONSTRAINT "subscriptions_values_check" CHECK (("core"."subscriptions"."contract_value_cents" is null or "core"."subscriptions"."contract_value_cents" >= 0)
        and ("core"."subscriptions"."monthly_value_cents" is null or "core"."subscriptions"."monthly_value_cents" >= 0)
        and "core"."subscriptions"."payment_term_days" between 1 and 180
        and ("core"."subscriptions"."ends_on" is null or "core"."subscriptions"."ends_on" >= "core"."subscriptions"."starts_on"));--> statement-breakpoint
ALTER TABLE "core"."subscriptions" ADD CONSTRAINT "subscriptions_status_check" CHECK ("core"."subscriptions"."status" in ('trial', 'active', 'irregular', 'suspended', 'cancelled', 'ended'));--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Fase 14, entrega 2: assinaturas como espelho da contratação pública.
-- ---------------------------------------------------------------------------
-- No máximo uma assinatura corrente por cliente.
CREATE UNIQUE INDEX subscriptions_current_key ON core.subscriptions (tenant_id)
  WHERE status IN ('trial', 'active', 'irregular', 'suspended');
--> statement-breakpoint
CREATE INDEX subscription_events_subscription_idx ON core.subscription_events (subscription_id, created_at);
--> statement-breakpoint
CREATE INDEX subscription_invoices_subscription_idx ON core.subscription_invoices (subscription_id, competence);
--> statement-breakpoint
SELECT core.apply_tenant_rls('core.subscription_events');
--> statement-breakpoint
SELECT core.apply_tenant_rls('core.subscription_invoices');
--> statement-breakpoint
-- Registro só da NexMind: a aplicação dos órgãos não escreve aqui.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON core.subscription_events, core.subscription_invoices
  FROM nexmind_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON core.subscription_events TO nexmind_platform;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON core.subscription_invoices TO nexmind_platform;
--> statement-breakpoint
CREATE POLICY platform_all ON core.subscription_events TO nexmind_platform USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY platform_all ON core.subscription_invoices TO nexmind_platform USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE TRIGGER subscription_events_immutable BEFORE UPDATE OR DELETE ON core.subscription_events
  FOR EACH ROW EXECUTE FUNCTION core.forbid_change();
--> statement-breakpoint
CREATE TRIGGER subscription_events_no_truncate BEFORE TRUNCATE ON core.subscription_events
  FOR EACH STATEMENT EXECUTE FUNCTION core.forbid_change();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON core.subscription_invoices
  FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
-- Retrato dos termos do plano (limites e módulos) gravado na assinatura.
CREATE FUNCTION core.plan_terms(p_plan_id uuid) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'planCode', p.code,
    'planName', p.name,
    'maxUsers', p.max_users,
    'maxStorageBytes', p.max_storage_bytes,
    'aiMonthlyLimitCents', p.ai_monthly_limit_cents,
    'modules', coalesce((SELECT jsonb_agg(pm.code ORDER BY pm.code)
                           FROM core.plan_modules x
                           JOIN core.product_modules pm ON pm.id = x.product_module_id
                          WHERE x.plan_id = p.id), '[]'::jsonb),
    'capturedAt', now())
  FROM core.plans p WHERE p.id = p_plan_id
$$;
--> statement-breakpoint
UPDATE core.subscriptions SET terms = core.plan_terms(plan_id) WHERE terms = '{}'::jsonb;
--> statement-breakpoint
-- Rotina diária (worker, papel da aplicação): vigência vencida sem aditivo passa a
-- "em regularização". Não suspende o cliente nem mexe em módulos.
CREATE POLICY subscription_daily_read ON core.subscriptions FOR SELECT TO nexmind_owner USING (true);
--> statement-breakpoint
CREATE POLICY subscription_daily_update ON core.subscriptions FOR UPDATE TO nexmind_owner
  USING (status IN ('trial', 'active')) WITH CHECK (status = 'irregular');
--> statement-breakpoint
CREATE POLICY subscription_daily_event ON core.subscription_events FOR INSERT TO nexmind_owner
  WITH CHECK (kind = 'status_changed' AND platform_user_id IS NULL);
--> statement-breakpoint
CREATE FUNCTION core.subscriptions_mark_expired() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core AS $$
DECLARE
  n integer;
BEGIN
  WITH expired AS (
    UPDATE core.subscriptions s
       SET status = 'irregular',
           status_reason = 'Vigência encerrada sem aditivo registrado',
           updated_at = now()
     WHERE s.status IN ('trial', 'active') AND s.ends_on < current_date
    RETURNING s.id, s.tenant_id, s.ends_on
  ), ev AS (
    INSERT INTO core.subscription_events (tenant_id, subscription_id, kind, details, reason)
    SELECT e.tenant_id, e.id, 'status_changed',
           jsonb_build_object('to', 'irregular', 'endsOn', e.ends_on, 'automatic', true),
           'Vigência encerrada sem aditivo registrado'
      FROM expired e
    RETURNING 1
  )
  SELECT count(*) INTO n FROM ev;
  RETURN n;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION core.subscriptions_mark_expired() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION core.subscriptions_mark_expired() TO nexmind_app, nexmind_platform;
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON core.plans
  FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
