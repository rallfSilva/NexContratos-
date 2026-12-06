CREATE TABLE "contracts"."workflow_definition_versions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"definition_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"status" text DEFAULT 'rascunho' NOT NULL,
	"notes" text,
	"published_at" timestamp with time zone,
	"published_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "workflow_definition_versions_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "workflow_definition_versions_number_key" UNIQUE("definition_id","version"),
	CONSTRAINT "workflow_definition_versions_status_check" CHECK ("contracts"."workflow_definition_versions"."status" in ('rascunho', 'publicada', 'retirada'))
);
--> statement-breakpoint
CREATE TABLE "contracts"."workflow_definitions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"subject" text NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "workflow_definitions_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "workflow_definitions_code_key" UNIQUE("tenant_id","code"),
	CONSTRAINT "workflow_definitions_subject_check" CHECK ("contracts"."workflow_definitions"."subject" in ('documento', 'processo')),
	CONSTRAINT "workflow_definitions_code_check" CHECK ("contracts"."workflow_definitions"."code" ~ '^[a-z][a-z0-9_]{1,59}$'),
	CONSTRAINT "workflow_definitions_name_check" CHECK (length(btrim("contracts"."workflow_definitions"."name")) between 3 and 120)
);
--> statement-breakpoint
CREATE TABLE "contracts"."workflow_events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"instance_id" uuid NOT NULL,
	"task_id" uuid,
	"stage_id" uuid,
	"event_type" text NOT NULL,
	"actor_user_id" uuid,
	"from_assignee" text,
	"to_assignee" text,
	"justification" text,
	"document_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workflow_events_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "workflow_events_type_check" CHECK ("contracts"."workflow_events"."event_type" in ('criacao', 'inicio', 'encaminhamento', 'recebimento', 'liberacao', 'analise', 'aprovacao', 'rejeicao', 'devolucao', 'complementacao_pedida', 'complementacao', 'suspensao', 'retomada', 'prorrogacao', 'cancelamento', 'encerramento', 'etapa_dispensada', 'escalonamento'))
);
--> statement-breakpoint
CREATE TABLE "contracts"."workflow_instances" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"definition_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"number" text NOT NULL,
	"title" text NOT NULL,
	"subject" text NOT NULL,
	"document_id" uuid,
	"process_number" text,
	"organizational_unit_id" uuid,
	"amount" numeric(18, 2),
	"category_id" uuid,
	"document_kind" text,
	"notes" text,
	"status" text DEFAULT 'em_andamento' NOT NULL,
	"current_stage_id" uuid,
	"started_by" uuid NOT NULL,
	"started_by_membership_id" uuid NOT NULL,
	"finished_at" timestamp with time zone,
	"status_reason" text,
	"lock_version" integer DEFAULT 1 NOT NULL,
	"context" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "workflow_instances_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "workflow_instances_number_key" UNIQUE("tenant_id","number"),
	CONSTRAINT "workflow_instances_status_check" CHECK ("contracts"."workflow_instances"."status" in ('em_andamento', 'aguardando_complementacao', 'suspensa', 'aprovada', 'rejeitada', 'cancelada')),
	CONSTRAINT "workflow_instances_subject_check" CHECK ("contracts"."workflow_instances"."subject" in ('documento', 'processo')),
	CONSTRAINT "workflow_instances_document_check" CHECK (("contracts"."workflow_instances"."subject" = 'documento') = ("contracts"."workflow_instances"."document_id" is not null)),
	CONSTRAINT "workflow_instances_title_check" CHECK (length(btrim("contracts"."workflow_instances"."title")) between 3 and 300)
);
--> statement-breakpoint
CREATE TABLE "contracts"."workflow_stages" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"stage_type" text NOT NULL,
	"assignee_type" text NOT NULL,
	"assignee_membership_id" uuid,
	"assignee_role_id" uuid,
	"assignee_unit_id" uuid,
	"due_days" integer DEFAULT 5 NOT NULL,
	"due_business_days" boolean DEFAULT true NOT NULL,
	"escalate_after_days" integer DEFAULT 3 NOT NULL,
	"next_on_approve" text,
	"next_on_return" text,
	"allow_reject" boolean DEFAULT true NOT NULL,
	"allow_complement" boolean DEFAULT true NOT NULL,
	"condition_type" text,
	"condition_value" text,
	"instructions" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workflow_stages_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "workflow_stages_code_key" UNIQUE("version_id","code"),
	CONSTRAINT "workflow_stages_position_key" UNIQUE("version_id","position"),
	CONSTRAINT "workflow_stages_type_check" CHECK ("contracts"."workflow_stages"."stage_type" in ('inicio', 'analise_tecnica', 'analise_administrativa', 'analise_financeira', 'analise_juridica', 'conferencia_documental', 'aprovacao', 'autorizacao', 'complementacao', 'encerramento', 'personalizada')),
	CONSTRAINT "workflow_stages_assignee_check" CHECK ("contracts"."workflow_stages"."assignee_type" in ('pessoa', 'perfil', 'unidade', 'iniciador') and (
        ("contracts"."workflow_stages"."assignee_type" = 'pessoa') = ("contracts"."workflow_stages"."assignee_membership_id" is not null)
        and ("contracts"."workflow_stages"."assignee_type" = 'perfil') = ("contracts"."workflow_stages"."assignee_role_id" is not null)
        and ("contracts"."workflow_stages"."assignee_type" = 'unidade') = ("contracts"."workflow_stages"."assignee_unit_id" is not null))),
	CONSTRAINT "workflow_stages_condition_check" CHECK (("contracts"."workflow_stages"."condition_type" is null and "contracts"."workflow_stages"."condition_value" is null)
        or ("contracts"."workflow_stages"."condition_type" in ('valor_acima', 'categoria', 'tipo_documento', 'unidade') and "contracts"."workflow_stages"."condition_value" is not null)),
	CONSTRAINT "workflow_stages_days_check" CHECK ("contracts"."workflow_stages"."due_days" between 0 and 365 and "contracts"."workflow_stages"."escalate_after_days" between 0 and 365),
	CONSTRAINT "workflow_stages_code_check" CHECK ("contracts"."workflow_stages"."code" ~ '^[a-z][a-z0-9_]{1,59}$'),
	CONSTRAINT "workflow_stages_name_check" CHECK (length(btrim("contracts"."workflow_stages"."name")) between 2 and 120)
);
--> statement-breakpoint
CREATE TABLE "contracts"."workflow_tasks" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"instance_id" uuid NOT NULL,
	"stage_id" uuid NOT NULL,
	"status" text DEFAULT 'pendente' NOT NULL,
	"assignee_type" text NOT NULL,
	"assignee_membership_id" uuid,
	"assignee_role_id" uuid,
	"assignee_unit_id" uuid,
	"claimed_by_membership_id" uuid,
	"claimed_at" timestamp with time zone,
	"due_on" date,
	"outcome" text,
	"decided_by" uuid,
	"decided_by_membership_id" uuid,
	"decided_at" timestamp with time zone,
	"justification" text,
	"escalated_at" timestamp with time zone,
	"lock_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workflow_tasks_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "workflow_tasks_status_check" CHECK ("contracts"."workflow_tasks"."status" in ('pendente', 'em_andamento', 'aguardando_complementacao', 'concluida', 'devolvida', 'cancelada')),
	CONSTRAINT "workflow_tasks_assignee_check" CHECK ("contracts"."workflow_tasks"."assignee_type" in ('pessoa', 'perfil', 'unidade') and (
        ("contracts"."workflow_tasks"."assignee_type" = 'pessoa') = ("contracts"."workflow_tasks"."assignee_membership_id" is not null)
        and ("contracts"."workflow_tasks"."assignee_type" = 'perfil') = ("contracts"."workflow_tasks"."assignee_role_id" is not null)
        and ("contracts"."workflow_tasks"."assignee_type" = 'unidade') = ("contracts"."workflow_tasks"."assignee_unit_id" is not null))),
	CONSTRAINT "workflow_tasks_outcome_check" CHECK ("contracts"."workflow_tasks"."outcome" is null or "contracts"."workflow_tasks"."outcome" in ('aprovar', 'rejeitar', 'devolver', 'complementar'))
);
--> statement-breakpoint
ALTER TABLE "contracts"."alert_deliveries" DROP CONSTRAINT "alert_deliveries_kind_check";--> statement-breakpoint
ALTER TABLE "contracts"."workflow_definition_versions" ADD CONSTRAINT "workflow_definition_versions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."workflow_definition_versions" ADD CONSTRAINT "workflow_definition_versions_definition_fk" FOREIGN KEY ("tenant_id","definition_id") REFERENCES "contracts"."workflow_definitions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."workflow_definitions" ADD CONSTRAINT "workflow_definitions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."workflow_events" ADD CONSTRAINT "workflow_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."workflow_events" ADD CONSTRAINT "workflow_events_instance_fk" FOREIGN KEY ("tenant_id","instance_id") REFERENCES "contracts"."workflow_instances"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."workflow_events" ADD CONSTRAINT "workflow_events_task_fk" FOREIGN KEY ("tenant_id","task_id") REFERENCES "contracts"."workflow_tasks"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."workflow_instances" ADD CONSTRAINT "workflow_instances_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."workflow_instances" ADD CONSTRAINT "workflow_instances_definition_fk" FOREIGN KEY ("tenant_id","definition_id") REFERENCES "contracts"."workflow_definitions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."workflow_instances" ADD CONSTRAINT "workflow_instances_version_fk" FOREIGN KEY ("tenant_id","version_id") REFERENCES "contracts"."workflow_definition_versions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."workflow_instances" ADD CONSTRAINT "workflow_instances_document_fk" FOREIGN KEY ("tenant_id","document_id") REFERENCES "contracts"."document_index"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."workflow_instances" ADD CONSTRAINT "workflow_instances_unit_fk" FOREIGN KEY ("tenant_id","organizational_unit_id") REFERENCES "core"."organizational_units"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."workflow_instances" ADD CONSTRAINT "workflow_instances_category_fk" FOREIGN KEY ("tenant_id","category_id") REFERENCES "contracts"."document_categories"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."workflow_instances" ADD CONSTRAINT "workflow_instances_stage_fk" FOREIGN KEY ("tenant_id","current_stage_id") REFERENCES "contracts"."workflow_stages"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."workflow_instances" ADD CONSTRAINT "workflow_instances_starter_fk" FOREIGN KEY ("tenant_id","started_by_membership_id") REFERENCES "core"."memberships"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."workflow_stages" ADD CONSTRAINT "workflow_stages_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."workflow_stages" ADD CONSTRAINT "workflow_stages_version_fk" FOREIGN KEY ("tenant_id","version_id") REFERENCES "contracts"."workflow_definition_versions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."workflow_stages" ADD CONSTRAINT "workflow_stages_membership_fk" FOREIGN KEY ("tenant_id","assignee_membership_id") REFERENCES "core"."memberships"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."workflow_stages" ADD CONSTRAINT "workflow_stages_role_fk" FOREIGN KEY ("tenant_id","assignee_role_id") REFERENCES "core"."roles"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."workflow_stages" ADD CONSTRAINT "workflow_stages_unit_fk" FOREIGN KEY ("tenant_id","assignee_unit_id") REFERENCES "core"."organizational_units"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."workflow_tasks" ADD CONSTRAINT "workflow_tasks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."workflow_tasks" ADD CONSTRAINT "workflow_tasks_instance_fk" FOREIGN KEY ("tenant_id","instance_id") REFERENCES "contracts"."workflow_instances"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."workflow_tasks" ADD CONSTRAINT "workflow_tasks_stage_fk" FOREIGN KEY ("tenant_id","stage_id") REFERENCES "contracts"."workflow_stages"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."workflow_tasks" ADD CONSTRAINT "workflow_tasks_membership_fk" FOREIGN KEY ("tenant_id","assignee_membership_id") REFERENCES "core"."memberships"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."workflow_tasks" ADD CONSTRAINT "workflow_tasks_role_fk" FOREIGN KEY ("tenant_id","assignee_role_id") REFERENCES "core"."roles"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."workflow_tasks" ADD CONSTRAINT "workflow_tasks_unit_fk" FOREIGN KEY ("tenant_id","assignee_unit_id") REFERENCES "core"."organizational_units"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."workflow_tasks" ADD CONSTRAINT "workflow_tasks_claimed_fk" FOREIGN KEY ("tenant_id","claimed_by_membership_id") REFERENCES "core"."memberships"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_definition_versions_published_key" ON "contracts"."workflow_definition_versions" USING btree ("definition_id") WHERE "contracts"."workflow_definition_versions"."status" = 'publicada';--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_definition_versions_draft_key" ON "contracts"."workflow_definition_versions" USING btree ("definition_id") WHERE "contracts"."workflow_definition_versions"."status" = 'rascunho';--> statement-breakpoint
CREATE INDEX "workflow_events_instance_idx" ON "contracts"."workflow_events" USING btree ("tenant_id","instance_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_instances_open_document_key" ON "contracts"."workflow_instances" USING btree ("document_id") WHERE "contracts"."workflow_instances"."document_id" is not null and "contracts"."workflow_instances"."status" in ('em_andamento', 'aguardando_complementacao', 'suspensa');--> statement-breakpoint
CREATE INDEX "workflow_instances_status_idx" ON "contracts"."workflow_instances" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_tasks_open_key" ON "contracts"."workflow_tasks" USING btree ("instance_id") WHERE "contracts"."workflow_tasks"."status" in ('pendente', 'em_andamento', 'aguardando_complementacao');--> statement-breakpoint
CREATE INDEX "workflow_tasks_assignee_idx" ON "contracts"."workflow_tasks" USING btree ("tenant_id","status");--> statement-breakpoint
ALTER TABLE "contracts"."alert_deliveries" ADD CONSTRAINT "alert_deliveries_kind_check" CHECK ("contracts"."alert_deliveries"."alert_kind" in ('contract_expiry', 'supplier_certificate', 'inspection_upcoming', 'inspection_overdue', 'corrective_action_due', 'communication_response_due', 'critical_occurrence', 'invoice_pending', 'commitment_low_balance', 'commitment_insufficient', 'payment_due', 'glosa_pending', 'change_step_overdue', 'change_returned', 'instrument_unsigned', 'instrument_publication', 'readjustment_due', 'repactuation_due', 'term_limit', 'rebalancing_before_end', 'unformalized_change', 'pr_expiry', 'pr_accession_deadline', 'pr_step_overdue', 'pr_accession_limit', 'pr_supplier_certificate', 'pr_contract_mismatch', 'document_expiry', 'workflow_task_overdue', 'workflow_escalation'));--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Fluxo genérico (fase 10, entrega 5)
-- ---------------------------------------------------------------------------
-- Etapas só mudam no rascunho; versão publicada não muda (só é retirada quando outra a substitui).
CREATE FUNCTION contracts.workflow_stage_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  st text;
BEGIN
  SELECT status INTO st FROM contracts.workflow_definition_versions
  WHERE id = coalesce(NEW.version_id, OLD.version_id);
  IF st IS DISTINCT FROM 'rascunho' THEN
    RAISE EXCEPTION 'as etapas de uma versão publicada não mudam: crie uma versão nova'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'workflow_stages_published';
  END IF;
  RETURN coalesce(NEW, OLD);
END
$$;
--> statement-breakpoint
CREATE TRIGGER workflow_stage_guard BEFORE INSERT OR UPDATE OR DELETE ON contracts.workflow_stages
  FOR EACH ROW EXECUTE FUNCTION contracts.workflow_stage_guard();
--> statement-breakpoint
CREATE FUNCTION contracts.workflow_version_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'rascunho' THEN
    IF NEW.status NOT IN ('rascunho', 'publicada') OR NEW.version <> OLD.version
       OR NEW.definition_id <> OLD.definition_id THEN
      RAISE EXCEPTION 'passagem inválida da versão do modelo'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'workflow_definition_versions_transition';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'publicada' AND NEW.status = 'retirada'
     AND NEW.version = OLD.version AND NEW.definition_id = OLD.definition_id
     AND NEW.notes IS NOT DISTINCT FROM OLD.notes
     AND NEW.published_at IS NOT DISTINCT FROM OLD.published_at THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'versão publicada do modelo não muda'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'workflow_definition_versions_published';
END
$$;
--> statement-breakpoint
CREATE TRIGGER workflow_version_guard BEFORE UPDATE ON contracts.workflow_definition_versions
  FOR EACH ROW EXECUTE FUNCTION contracts.workflow_version_guard();
--> statement-breakpoint
CREATE TRIGGER workflow_events_immutable BEFORE UPDATE OR DELETE ON contracts.workflow_events
  FOR EACH ROW EXECUTE FUNCTION core.forbid_change();
--> statement-breakpoint
CREATE TRIGGER workflow_events_no_truncate BEFORE TRUNCATE ON contracts.workflow_events
  FOR EACH STATEMENT EXECUTE FUNCTION core.forbid_change();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.workflow_definitions FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.workflow_definition_versions FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.workflow_instances FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.workflow_tasks FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE FUNCTION contracts.next_workflow_number(p_tenant uuid, p_on date) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  y integer := extract(year FROM p_on)::int;
  v integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('workflow:' || p_tenant::text || ':' || y));
  SELECT count(*) + 1 INTO v FROM contracts.workflow_instances
  WHERE tenant_id = p_tenant AND number LIKE format('WF-%s-%%', y);
  RETURN format('WF-%s-%s', y, lpad(v::text, 6, '0'));
END
$$;
--> statement-breakpoint
-- Modelos padrão: "Análise de documento" (conferência pelo setor de contratos) e "Processo
-- administrativo avulso" (análise administrativa e autorização). Nenhuma análise jurídica
-- obrigatória: o órgão inclui a etapa numa versão nova se quiser.
CREATE FUNCTION contracts.seed_workflow_definitions(p_tenant uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  office uuid;
  authority uuid;
  def uuid;
  ver uuid;
BEGIN
  SELECT id INTO office FROM core.roles WHERE tenant_id = p_tenant AND code = 'contracts_office';
  SELECT id INTO authority FROM core.roles WHERE tenant_id = p_tenant AND code = 'competent_authority';
  IF office IS NULL OR authority IS NULL THEN
    RETURN;
  END IF;

  INSERT INTO contracts.workflow_definitions (tenant_id, code, name, description, subject, is_system)
  VALUES (p_tenant, 'analise_documento', 'Análise de documento',
    'Conferência de um documento do índice pelo setor responsável, com aprovação, devolução, pedido de complementação ou rejeição.',
    'documento', true)
  ON CONFLICT (tenant_id, code) DO NOTHING
  RETURNING id INTO def;
  IF def IS NOT NULL THEN
    INSERT INTO contracts.workflow_definition_versions (tenant_id, definition_id, version, status, notes)
    VALUES (p_tenant, def, 1, 'rascunho', 'Versão padrão') RETURNING id INTO ver;
    INSERT INTO contracts.workflow_stages (tenant_id, version_id, position, code, name, stage_type,
      assignee_type, assignee_role_id, due_days, instructions)
    VALUES (p_tenant, ver, 1, 'conferencia', 'Conferência documental', 'conferencia_documental',
      'perfil', office, 5,
      'Confira se o documento está completo, legível, vigente e corresponde ao que foi pedido.');
    UPDATE contracts.workflow_definition_versions SET status = 'publicada', published_at = now()
    WHERE id = ver;
  END IF;

  def := NULL;
  INSERT INTO contracts.workflow_definitions (tenant_id, code, name, description, subject, is_system)
  VALUES (p_tenant, 'processo_avulso', 'Processo administrativo avulso',
    'Tramitação de processo que não pertence a um módulo: análise administrativa e autorização.',
    'processo', true)
  ON CONFLICT (tenant_id, code) DO NOTHING
  RETURNING id INTO def;
  IF def IS NOT NULL THEN
    INSERT INTO contracts.workflow_definition_versions (tenant_id, definition_id, version, status, notes)
    VALUES (p_tenant, def, 1, 'rascunho', 'Versão padrão') RETURNING id INTO ver;
    INSERT INTO contracts.workflow_stages (tenant_id, version_id, position, code, name, stage_type,
      assignee_type, assignee_role_id, due_days, instructions)
    VALUES
      (p_tenant, ver, 1, 'analise', 'Análise administrativa', 'analise_administrativa', 'perfil',
        office, 5, 'Verifique a instrução do processo e os documentos juntados.'),
      (p_tenant, ver, 2, 'autorizacao', 'Autorização', 'autorizacao', 'perfil', authority, 5,
        'Autorize ou não o pedido, com a justificativa.');
    UPDATE contracts.workflow_definition_versions SET status = 'publicada', published_at = now()
    WHERE id = ver;
  END IF;
END
$$;
--> statement-breakpoint
ALTER TABLE core.roles NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
SELECT contracts.seed_workflow_definitions(t.id) FROM core.tenants t;
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.workflow_definitions');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.workflow_definition_versions');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.workflow_stages');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.workflow_instances');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.workflow_tasks');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.workflow_events');
--> statement-breakpoint
-- Nada do fluxo é apagado; etapas de rascunho podem ser refeitas.
REVOKE DELETE, TRUNCATE ON contracts.workflow_definitions, contracts.workflow_definition_versions,
  contracts.workflow_instances, contracts.workflow_tasks, contracts.workflow_events FROM nexmind_app;
--> statement-breakpoint
REVOKE UPDATE ON contracts.workflow_events FROM nexmind_app;
--> statement-breakpoint
REVOKE TRUNCATE ON contracts.workflow_stages FROM nexmind_app;
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Módulo de plano contracts.workflows (decisão D9), ligado onde a gestão documental já está
-- ---------------------------------------------------------------------------
INSERT INTO core.product_modules (product_id, code, name, is_premium)
SELECT p.id, 'contracts.workflows', 'Fluxos de trabalho', false
FROM core.products p WHERE p.code = 'contracts'
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
INSERT INTO core.plan_modules (plan_id, product_module_id)
SELECT pm.plan_id, w.id
FROM core.plan_modules pm
JOIN core.product_modules d ON d.id = pm.product_module_id AND d.code = 'contracts.documents'
CROSS JOIN core.product_modules w
WHERE w.code = 'contracts.workflows'
ON CONFLICT DO NOTHING;
--> statement-breakpoint
ALTER TABLE core.tenant_modules NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
INSERT INTO core.tenant_modules (tenant_id, product_module_id, source)
SELECT tm.tenant_id, w.id, tm.source
FROM core.tenant_modules tm
JOIN core.product_modules d ON d.id = tm.product_module_id AND d.code = 'contracts.documents'
CROSS JOIN core.product_modules w
WHERE w.code = 'contracts.workflows'
ON CONFLICT DO NOTHING;
--> statement-breakpoint
ALTER TABLE core.tenant_modules FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
INSERT INTO core.permissions (code, module_code, description, requires_reason) VALUES
  ('contracts:workflow:read', 'contracts.workflows', 'Consultar modelos, processos e tarefas do fluxo genérico', false),
  ('contracts:workflow:design', 'contracts.workflows', 'Criar e publicar versões dos modelos de fluxo', false),
  ('contracts:workflow:start', 'contracts.workflows', 'Iniciar análise de documento ou processo avulso', false),
  ('contracts:workflow:assign', 'contracts.workflows', 'Distribuir, encaminhar, suspender, retomar e prorrogar tarefas', true),
  ('contracts:workflow:cancel', 'contracts.workflows', 'Cancelar processo do fluxo genérico', true)
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
ALTER TABLE core.role_permissions NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Mesma tabela de WORKFLOW_ROLE_GRANTS (src/seed/catalog.ts).
WITH grants(role_code, permission_code) AS (
  SELECT r, p FROM unnest(ARRAY['tenant_admin', 'contracts_office']) r,
    unnest(ARRAY['contracts:workflow:read', 'contracts:workflow:design', 'contracts:workflow:start', 'contracts:workflow:assign', 'contracts:workflow:cancel']) p
  UNION ALL
  SELECT r, p FROM unnest(ARRAY['contract_manager', 'procurement_agent', 'finance', 'legal', 'competent_authority', 'internal_control', 'technical_inspector', 'sector_inspector', 'administrative_inspector']) r,
    unnest(ARRAY['contracts:workflow:read', 'contracts:workflow:start']) p
  UNION ALL
  SELECT 'viewer', 'contracts:workflow:read'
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
--> statement-breakpoint
ALTER TABLE core.sod_rules NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Quem iniciou o processo não aprova nem autoriza as etapas dele.
INSERT INTO core.sod_rules (tenant_id, code, first_permission, second_permission, mode, enabled)
SELECT t.id, 'workflow_start_vs_decide', 'contracts:workflow:start', 'approve', 'block', true
FROM core.tenants t
ON CONFLICT (tenant_id, code) DO NOTHING;
--> statement-breakpoint
ALTER TABLE core.sod_rules FORCE ROW LEVEL SECURITY;
