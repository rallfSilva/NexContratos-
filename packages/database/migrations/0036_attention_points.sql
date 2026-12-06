CREATE TABLE "contracts"."attention_point_events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"point_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"note" text,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attention_point_events_kind_check" CHECK ("contracts"."attention_point_events"."kind" in ('aberto', 'atualizado', 'assumido', 'responsavel', 'prazo', 'comentario', 'resolvido', 'descartado', 'reaberto', 'encerrado_automaticamente'))
);
--> statement-breakpoint
CREATE TABLE "contracts"."attention_points" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"origin" text NOT NULL,
	"rule_code" text NOT NULL,
	"subject_key" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" uuid,
	"contract_id" uuid,
	"supplier_id" uuid,
	"category" text NOT NULL,
	"level" text NOT NULL,
	"status" text DEFAULT 'aberto' NOT NULL,
	"title" text NOT NULL,
	"criterion" text NOT NULL,
	"evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"suggestion" text,
	"confidence" text,
	"sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"analysis_id" uuid,
	"responsible_membership_id" uuid,
	"due_on" date,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_on" date,
	"closed_at" timestamp with time zone,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attention_points_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "attention_points_origin_check" CHECK ("contracts"."attention_points"."origin" in ('regra', 'projecao', 'ia')),
	CONSTRAINT "attention_points_category_check" CHECK ("contracts"."attention_points"."category" in ('prazo', 'financeiro', 'execucao', 'documental', 'governanca')),
	CONSTRAINT "attention_points_level_check" CHECK ("contracts"."attention_points"."level" in ('informativo', 'baixo', 'moderado', 'alto', 'critico')),
	CONSTRAINT "attention_points_status_check" CHECK ("contracts"."attention_points"."status" in ('aberto', 'em_tratamento', 'resolvido', 'descartado', 'encerrado_automaticamente')),
	CONSTRAINT "attention_points_closed_check" CHECK (("contracts"."attention_points"."status" in ('aberto', 'em_tratamento')) = ("contracts"."attention_points"."closed_at" is null)),
	CONSTRAINT "attention_points_confidence_check" CHECK ("contracts"."attention_points"."confidence" is null or "contracts"."attention_points"."confidence" in ('alta', 'media', 'baixa')),
	CONSTRAINT "attention_points_ai_check" CHECK (("contracts"."attention_points"."origin" = 'ia') = ("contracts"."attention_points"."analysis_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "contracts"."ai_analyses" DROP CONSTRAINT "ai_analyses_kind_check";--> statement-breakpoint
ALTER TABLE "contracts"."attention_point_events" ADD CONSTRAINT "attention_point_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."attention_point_events" ADD CONSTRAINT "attention_point_events_point_fk" FOREIGN KEY ("tenant_id","point_id") REFERENCES "contracts"."attention_points"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."attention_points" ADD CONSTRAINT "attention_points_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."attention_points" ADD CONSTRAINT "attention_points_responsible_membership_id_memberships_id_fk" FOREIGN KEY ("responsible_membership_id") REFERENCES "core"."memberships"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."attention_points" ADD CONSTRAINT "attention_points_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."attention_points" ADD CONSTRAINT "attention_points_supplier_fk" FOREIGN KEY ("tenant_id","supplier_id") REFERENCES "contracts"."suppliers"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attention_point_events_point_idx" ON "contracts"."attention_point_events" USING btree ("point_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "attention_points_open_key" ON "contracts"."attention_points" USING btree ("tenant_id","rule_code","subject_key") WHERE "contracts"."attention_points"."status" in ('aberto', 'em_tratamento');--> statement-breakpoint
CREATE INDEX "attention_points_status_idx" ON "contracts"."attention_points" USING btree ("tenant_id","status","category","level");--> statement-breakpoint
CREATE INDEX "attention_points_contract_idx" ON "contracts"."attention_points" USING btree ("tenant_id","contract_id");--> statement-breakpoint
CREATE INDEX "attention_points_subject_idx" ON "contracts"."attention_points" USING btree ("tenant_id","rule_code","subject_key","opened_at");--> statement-breakpoint
ALTER TABLE "contracts"."ai_analyses" ADD CONSTRAINT "ai_analyses_kind_check" CHECK ("contracts"."ai_analyses"."kind" in ('resumo', 'clausulas', 'comparacao', 'extracao', 'pontos_atencao'));--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.attention_points');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.attention_point_events');
--> statement-breakpoint
-- Ponto não some (encerra com registro); histórico é só inserção.
REVOKE DELETE, TRUNCATE ON contracts.attention_points FROM nexmind_app;
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON contracts.attention_point_events FROM nexmind_app;
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.attention_points FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
-- Origem, regra e assunto não mudam depois de abertos.
CREATE FUNCTION contracts.attention_point_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.origin IS DISTINCT FROM OLD.origin OR NEW.rule_code IS DISTINCT FROM OLD.rule_code
     OR NEW.subject_key IS DISTINCT FROM OLD.subject_key OR NEW.opened_at IS DISTINCT FROM OLD.opened_at
     OR NEW.analysis_id IS DISTINCT FROM OLD.analysis_id THEN
    RAISE EXCEPTION 'origem e assunto do ponto de atenção não podem ser alterados'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'attention_points_immutable';
  END IF;
  IF OLD.status NOT IN ('aberto', 'em_tratamento') AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'ponto de atenção encerrado não muda de situação'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'attention_points_closed';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER attention_point_guard BEFORE UPDATE ON contracts.attention_points
  FOR EACH ROW EXECUTE FUNCTION contracts.attention_point_guard();
--> statement-breakpoint
INSERT INTO core.permissions (code, module_code, description, requires_reason) VALUES
  ('contracts:attention:read', 'contracts.risks', 'Ver pontos de atenção, no alcance de cada pessoa', false),
  ('contracts:attention:manage', 'contracts.risks', 'Assumir, tratar, resolver e descartar ponto de atenção, com justificativa', true)
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
ALTER TABLE core.roles NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.role_permissions NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Mesma tabela de ATTENTION_ROLE_GRANTS (src/seed/catalog.ts).
WITH grants(role_code, permission_code) AS (
  SELECT r, 'contracts:attention:read' FROM unnest(ARRAY['competent_authority', 'contract_manager', 'technical_inspector', 'sector_inspector', 'administrative_inspector', 'contracts_office', 'finance', 'legal', 'internal_control']) r
  UNION ALL
  SELECT r, 'contracts:attention:manage' FROM unnest(ARRAY['contract_manager', 'contracts_office', 'finance']) r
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
