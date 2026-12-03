CREATE TABLE "contracts"."checklist_template_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"template_version_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"section" text,
	"question" text NOT NULL,
	"criterion" text,
	"response_type" text NOT NULL,
	"required" boolean DEFAULT true NOT NULL,
	"allow_not_applicable" boolean DEFAULT true NOT NULL,
	"evidence_on_non_conformity" boolean DEFAULT false NOT NULL,
	"number_unit" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "checklist_template_items_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "checklist_template_items_position_key" UNIQUE("template_version_id","position"),
	CONSTRAINT "checklist_template_items_response_type_check" CHECK ("contracts"."checklist_template_items"."response_type" in ('conformity', 'yes_no', 'text', 'number', 'date')),
	CONSTRAINT "checklist_template_items_position_check" CHECK ("contracts"."checklist_template_items"."position" > 0),
	CONSTRAINT "checklist_template_items_unit_check" CHECK ("contracts"."checklist_template_items"."number_unit" is null or "contracts"."checklist_template_items"."response_type" = 'number')
);
--> statement-breakpoint
CREATE TABLE "contracts"."checklist_template_versions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"template_id" uuid NOT NULL,
	"version_number" integer NOT NULL,
	"status" text DEFAULT 'rascunho' NOT NULL,
	"change_notes" text,
	"published_at" timestamp with time zone,
	"published_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "checklist_template_versions_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "checklist_template_versions_number_key" UNIQUE("template_id","version_number"),
	CONSTRAINT "checklist_template_versions_status_check" CHECK ("contracts"."checklist_template_versions"."status" in ('rascunho', 'publicada')),
	CONSTRAINT "checklist_template_versions_published_check" CHECK (("contracts"."checklist_template_versions"."status" = 'publicada') = ("contracts"."checklist_template_versions"."published_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "contracts"."checklist_templates" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text,
	"name" text NOT NULL,
	"description" text,
	"object_types" text[] DEFAULT '{}'::text[] NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"duplicated_from_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "checklist_templates_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "checklist_templates_object_types_check" CHECK ("contracts"."checklist_templates"."object_types" <@ array['servico_continuo', 'fornecimento_bens', 'obra', 'servico_engenharia', 'mao_obra_dedicada', 'tecnologia_informacao', 'outro']::text[]),
	CONSTRAINT "checklist_templates_code_format" CHECK ("contracts"."checklist_templates"."code" is null or "contracts"."checklist_templates"."code" ~ '^[a-z0-9_]{2,60}$')
);
--> statement-breakpoint
CREATE TABLE "contracts"."contract_measurements" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"number" integer DEFAULT 0 NOT NULL,
	"year" integer DEFAULT 0 NOT NULL,
	"inspection_id" uuid,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"notes" text,
	"pending_issues" text,
	"technical_opinion" text,
	"registered_at" timestamp with time zone,
	"registered_by" uuid,
	"decision_opinion" text,
	"decided_at" timestamp with time zone,
	"decided_by" uuid,
	"status" text DEFAULT 'rascunho' NOT NULL,
	"status_reason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "contract_measurements_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "contract_measurements_number_key" UNIQUE("contract_id","year","number"),
	CONSTRAINT "contract_measurements_status_check" CHECK ("contracts"."contract_measurements"."status" in ('rascunho', 'registrada', 'atestada', 'devolvida', 'cancelada')),
	CONSTRAINT "contract_measurements_period_check" CHECK ("contracts"."contract_measurements"."period_end" >= "contracts"."contract_measurements"."period_start"),
	CONSTRAINT "contract_measurements_registered_check" CHECK ("contracts"."contract_measurements"."status" in ('rascunho', 'cancelada') or ("contracts"."contract_measurements"."registered_at" is not null and "contracts"."contract_measurements"."registered_by" is not null and "contracts"."contract_measurements"."technical_opinion" is not null)),
	CONSTRAINT "contract_measurements_decided_check" CHECK ("contracts"."contract_measurements"."status" not in ('atestada', 'devolvida') or ("contracts"."contract_measurements"."decided_at" is not null and "contracts"."contract_measurements"."decided_by" is not null and "contracts"."contract_measurements"."decision_opinion" is not null)),
	CONSTRAINT "contract_measurements_cancel_check" CHECK ("contracts"."contract_measurements"."status" <> 'cancelada' or "contracts"."contract_measurements"."status_reason" is not null)
);
--> statement-breakpoint
CREATE TABLE "contracts"."contract_occurrences" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"number" integer DEFAULT 0 NOT NULL,
	"year" integer DEFAULT 0 NOT NULL,
	"contract_item_id" uuid,
	"inspection_id" uuid,
	"checklist_response_id" uuid,
	"corrects_id" uuid,
	"type" text NOT NULL,
	"category" text NOT NULL,
	"description" text NOT NULL,
	"identified_on" date NOT NULL,
	"location" text,
	"severity" text NOT NULL,
	"recommended_actions" text,
	"handler_membership_id" uuid,
	"due_on" date,
	"status" text DEFAULT 'aberta' NOT NULL,
	"status_reason" text,
	"closed_at" timestamp with time zone,
	"closed_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "contract_occurrences_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "contract_occurrences_number_key" UNIQUE("contract_id","year","number"),
	CONSTRAINT "contract_occurrences_type_check" CHECK ("contracts"."contract_occurrences"."type" in ('nao_conformidade', 'ocorrencia', 'registro')),
	CONSTRAINT "contract_occurrences_category_check" CHECK ("contracts"."contract_occurrences"."category" in ('atraso_execucao', 'entrega_incompleta', 'qualidade_inadequada', 'descumprimento_obrigacao', 'falha_operacional', 'problema_documental', 'irregularidade', 'problema_trabalhista', 'problema_seguranca', 'outro')),
	CONSTRAINT "contract_occurrences_severity_check" CHECK ("contracts"."contract_occurrences"."severity" in ('baixa', 'media', 'alta', 'critica')),
	CONSTRAINT "contract_occurrences_status_check" CHECK ("contracts"."contract_occurrences"."status" in ('aberta', 'em_analise', 'aguardando_manifestacao', 'em_tratamento', 'resolvida', 'encerrada', 'cancelada', 'reaberta')),
	CONSTRAINT "contract_occurrences_closed_check" CHECK ("contracts"."contract_occurrences"."status" not in ('encerrada', 'cancelada') or ("contracts"."contract_occurrences"."status_reason" is not null and "contracts"."contract_occurrences"."closed_at" is not null and "contracts"."contract_occurrences"."closed_by" is not null)),
	CONSTRAINT "contract_occurrences_reopen_check" CHECK ("contracts"."contract_occurrences"."status" <> 'reaberta' or "contracts"."contract_occurrences"."status_reason" is not null)
);
--> statement-breakpoint
CREATE TABLE "contracts"."corrective_actions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"occurrence_id" uuid,
	"inspection_id" uuid,
	"description" text NOT NULL,
	"required_action" text NOT NULL,
	"responsible_membership_id" uuid,
	"responsible_name" text,
	"due_on" date NOT NULL,
	"priority" text DEFAULT 'media' NOT NULL,
	"status" text DEFAULT 'pendente' NOT NULL,
	"status_reason" text,
	"completed_on" date,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "corrective_actions_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "corrective_actions_origin_check" CHECK ("contracts"."corrective_actions"."occurrence_id" is not null or "contracts"."corrective_actions"."inspection_id" is not null),
	CONSTRAINT "corrective_actions_responsible_check" CHECK ("contracts"."corrective_actions"."responsible_membership_id" is not null or "contracts"."corrective_actions"."responsible_name" is not null),
	CONSTRAINT "corrective_actions_priority_check" CHECK ("contracts"."corrective_actions"."priority" in ('baixa', 'media', 'alta', 'urgente')),
	CONSTRAINT "corrective_actions_status_check" CHECK ("contracts"."corrective_actions"."status" in ('pendente', 'em_andamento', 'concluida', 'cancelada')),
	CONSTRAINT "corrective_actions_completed_check" CHECK (("contracts"."corrective_actions"."status" = 'concluida') = ("contracts"."corrective_actions"."completed_on" is not null)),
	CONSTRAINT "corrective_actions_reason_check" CHECK ("contracts"."corrective_actions"."status" not in ('concluida', 'cancelada') or "contracts"."corrective_actions"."status_reason" is not null)
);
--> statement-breakpoint
CREATE TABLE "contracts"."idempotency_keys" (
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"key" text NOT NULL,
	"request_hash" text NOT NULL,
	"response_status" integer,
	"response_body" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY("tenant_id","user_id","key"),
	CONSTRAINT "idempotency_keys_key_format" CHECK ("contracts"."idempotency_keys"."key" ~ '^[A-Za-z0-9_-]{8,100}$')
);
--> statement-breakpoint
CREATE TABLE "contracts"."inspection_checklist_responses" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"inspection_id" uuid NOT NULL,
	"template_item_id" uuid NOT NULL,
	"conformity" text,
	"boolean_value" boolean,
	"text_value" text,
	"number_value" numeric(18, 4),
	"date_value" date,
	"observation" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "inspection_checklist_responses_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "inspection_checklist_responses_item_key" UNIQUE("inspection_id","template_item_id"),
	CONSTRAINT "inspection_checklist_responses_conformity_check" CHECK ("contracts"."inspection_checklist_responses"."conformity" is null or "contracts"."inspection_checklist_responses"."conformity" in ('conforme', 'nao_conforme', 'parcialmente_conforme', 'nao_aplicavel')),
	CONSTRAINT "inspection_checklist_responses_single_value_check" CHECK (num_nonnulls("contracts"."inspection_checklist_responses"."conformity", "contracts"."inspection_checklist_responses"."boolean_value", "contracts"."inspection_checklist_responses"."text_value", "contracts"."inspection_checklist_responses"."number_value", "contracts"."inspection_checklist_responses"."date_value") <= 1)
);
--> statement-breakpoint
CREATE TABLE "contracts"."inspection_evidences" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"received_sha256" text NOT NULL,
	"description" text,
	"inspection_id" uuid,
	"checklist_response_id" uuid,
	"occurrence_id" uuid,
	"communication_id" uuid,
	"corrective_action_id" uuid,
	"measurement_id" uuid,
	"captured_at" timestamp with time zone,
	"location_consent" boolean DEFAULT false NOT NULL,
	"latitude" numeric(9, 6),
	"longitude" numeric(9, 6),
	"location_accuracy_m" numeric(10, 2),
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'ativa' NOT NULL,
	"status_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "inspection_evidences_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "inspection_evidences_target_check" CHECK (num_nonnulls("contracts"."inspection_evidences"."inspection_id", "contracts"."inspection_evidences"."checklist_response_id", "contracts"."inspection_evidences"."occurrence_id", "contracts"."inspection_evidences"."communication_id", "contracts"."inspection_evidences"."corrective_action_id", "contracts"."inspection_evidences"."measurement_id") = 1),
	CONSTRAINT "inspection_evidences_sha256_format" CHECK ("contracts"."inspection_evidences"."received_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "inspection_evidences_location_check" CHECK (("contracts"."inspection_evidences"."latitude" is null) = ("contracts"."inspection_evidences"."longitude" is null)
        and ("contracts"."inspection_evidences"."latitude" is null or "contracts"."inspection_evidences"."location_consent")
        and ("contracts"."inspection_evidences"."latitude" is null or "contracts"."inspection_evidences"."latitude" between -90 and 90)
        and ("contracts"."inspection_evidences"."longitude" is null or "contracts"."inspection_evidences"."longitude" between -180 and 180)),
	CONSTRAINT "inspection_evidences_status_check" CHECK ("contracts"."inspection_evidences"."status" in ('ativa', 'cancelada')),
	CONSTRAINT "inspection_evidences_cancel_check" CHECK ("contracts"."inspection_evidences"."status" <> 'cancelada' or "contracts"."inspection_evidences"."status_reason" is not null)
);
--> statement-breakpoint
CREATE TABLE "contracts"."inspection_participants" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"inspection_id" uuid NOT NULL,
	"membership_id" uuid,
	"name" text,
	"role" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "inspection_participants_identity_check" CHECK ("contracts"."inspection_participants"."membership_id" is not null or "contracts"."inspection_participants"."name" is not null)
);
--> statement-breakpoint
CREATE TABLE "contracts"."inspection_plan_documents" (
	"tenant_id" uuid NOT NULL,
	"plan_version_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	CONSTRAINT "inspection_plan_documents_pkey" PRIMARY KEY("plan_version_id","document_id")
);
--> statement-breakpoint
CREATE TABLE "contracts"."inspection_plan_responsibles" (
	"tenant_id" uuid NOT NULL,
	"plan_version_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"responsibility" text NOT NULL,
	CONSTRAINT "inspection_plan_responsibles_pkey" PRIMARY KEY("plan_version_id","membership_id")
);
--> statement-breakpoint
CREATE TABLE "contracts"."inspection_plan_versions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"version_number" integer NOT NULL,
	"objectives" text NOT NULL,
	"scope" text NOT NULL,
	"periodicity" text NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date,
	"verification_criteria" text,
	"risks" text,
	"notes" text,
	"change_reason" text,
	"status" text DEFAULT 'rascunho' NOT NULL,
	"status_reason" text,
	"submitted_at" timestamp with time zone,
	"submitted_by" uuid,
	"decided_at" timestamp with time zone,
	"decided_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "inspection_plan_versions_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "inspection_plan_versions_number_key" UNIQUE("plan_id","version_number"),
	CONSTRAINT "inspection_plan_versions_status_check" CHECK ("contracts"."inspection_plan_versions"."status" in ('rascunho', 'aguardando_aprovacao', 'aprovada', 'reprovada', 'substituida')),
	CONSTRAINT "inspection_plan_versions_periodicity_check" CHECK ("contracts"."inspection_plan_versions"."periodicity" in ('unica', 'semanal', 'quinzenal', 'mensal', 'bimestral', 'trimestral', 'semestral', 'anual', 'sob_demanda')),
	CONSTRAINT "inspection_plan_versions_period_check" CHECK ("contracts"."inspection_plan_versions"."ends_on" is null or "contracts"."inspection_plan_versions"."ends_on" >= "contracts"."inspection_plan_versions"."starts_on"),
	CONSTRAINT "inspection_plan_versions_reason_check" CHECK ("contracts"."inspection_plan_versions"."version_number" = 1 or "contracts"."inspection_plan_versions"."change_reason" is not null),
	CONSTRAINT "inspection_plan_versions_decision_check" CHECK ("contracts"."inspection_plan_versions"."status" not in ('aprovada', 'reprovada') or ("contracts"."inspection_plan_versions"."decided_at" is not null and "contracts"."inspection_plan_versions"."decided_by" is not null)),
	CONSTRAINT "inspection_plan_versions_reject_reason_check" CHECK ("contracts"."inspection_plan_versions"."status" <> 'reprovada' or "contracts"."inspection_plan_versions"."status_reason" is not null)
);
--> statement-breakpoint
CREATE TABLE "contracts"."inspection_plans" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"title" text NOT NULL,
	"object_type" text NOT NULL,
	"status" text DEFAULT 'rascunho' NOT NULL,
	"status_reason" text,
	"current_version_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "inspection_plans_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "inspection_plans_object_type_check" CHECK ("contracts"."inspection_plans"."object_type" in ('servico_continuo', 'fornecimento_bens', 'obra', 'servico_engenharia', 'mao_obra_dedicada', 'tecnologia_informacao', 'outro')),
	CONSTRAINT "inspection_plans_status_check" CHECK ("contracts"."inspection_plans"."status" in ('rascunho', 'vigente', 'encerrado')),
	CONSTRAINT "inspection_plans_status_reason_check" CHECK ("contracts"."inspection_plans"."status" <> 'encerrado' or "contracts"."inspection_plans"."status_reason" is not null)
);
--> statement-breakpoint
CREATE TABLE "contracts"."inspection_record_history" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"contract_id" uuid,
	"action" text NOT NULL,
	"from_status" text,
	"to_status" text,
	"changes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"reason" text,
	"actor_user_id" uuid,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inspection_record_history_action_check" CHECK ("contracts"."inspection_record_history"."action" in ('created', 'updated'))
);
--> statement-breakpoint
CREATE TABLE "contracts"."inspection_reports" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"contract_id" uuid,
	"inspection_id" uuid,
	"occurrence_id" uuid,
	"period_start" date,
	"period_end" date,
	"filters" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'pendente' NOT NULL,
	"status_reason" text,
	"file_id" uuid,
	"verification_code" text NOT NULL,
	"supersedes_id" uuid,
	"issued_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "inspection_reports_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "inspection_reports_verification_code_key" UNIQUE("verification_code"),
	CONSTRAINT "inspection_reports_kind_check" CHECK ("contracts"."inspection_reports"."kind" in ('inspecao', 'ocorrencia', 'providencias', 'fotografico', 'consolidado')),
	CONSTRAINT "inspection_reports_status_check" CHECK ("contracts"."inspection_reports"."status" in ('pendente', 'emitido', 'falhou')),
	CONSTRAINT "inspection_reports_issued_check" CHECK (("contracts"."inspection_reports"."status" = 'emitido') = ("contracts"."inspection_reports"."file_id" is not null and "contracts"."inspection_reports"."issued_at" is not null)),
	CONSTRAINT "inspection_reports_code_format" CHECK ("contracts"."inspection_reports"."verification_code" ~ '^[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$'),
	CONSTRAINT "inspection_reports_period_check" CHECK ("contracts"."inspection_reports"."period_end" is null or "contracts"."inspection_reports"."period_start" is null or "contracts"."inspection_reports"."period_end" >= "contracts"."inspection_reports"."period_start"),
	CONSTRAINT "inspection_reports_target_check" CHECK (("contracts"."inspection_reports"."kind" <> 'inspecao' or "contracts"."inspection_reports"."inspection_id" is not null)
        and ("contracts"."inspection_reports"."kind" <> 'ocorrencia' or "contracts"."inspection_reports"."occurrence_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "contracts"."inspections" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"number" integer DEFAULT 0 NOT NULL,
	"year" integer DEFAULT 0 NOT NULL,
	"plan_id" uuid,
	"plan_version_id" uuid,
	"kind" text NOT NULL,
	"scheduled_start" timestamp with time zone NOT NULL,
	"scheduled_end" timestamp with time zone,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"location" text,
	"responsible_membership_id" uuid NOT NULL,
	"objective" text NOT NULL,
	"description" text,
	"checklist_version_id" uuid,
	"result" text,
	"observations" text,
	"pending_issues" text,
	"status" text DEFAULT 'agendada' NOT NULL,
	"status_reason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "inspections_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "inspections_number_key" UNIQUE("contract_id","year","number"),
	CONSTRAINT "inspections_kind_check" CHECK ("contracts"."inspections"."kind" in ('presencial', 'documental', 'remota', 'tecnica', 'administrativa', 'periodica', 'extraordinaria')),
	CONSTRAINT "inspections_status_check" CHECK ("contracts"."inspections"."status" in ('agendada', 'em_andamento', 'concluida', 'cancelada')),
	CONSTRAINT "inspections_result_check" CHECK ("contracts"."inspections"."result" is null or "contracts"."inspections"."result" in ('conforme', 'conforme_com_ressalvas', 'nao_conforme')),
	CONSTRAINT "inspections_completed_check" CHECK ("contracts"."inspections"."status" <> 'concluida' or ("contracts"."inspections"."completed_at" is not null and "contracts"."inspections"."result" is not null)),
	CONSTRAINT "inspections_cancel_reason_check" CHECK ("contracts"."inspections"."status" <> 'cancelada' or "contracts"."inspections"."status_reason" is not null),
	CONSTRAINT "inspections_schedule_check" CHECK ("contracts"."inspections"."scheduled_end" is null or "contracts"."inspections"."scheduled_end" >= "contracts"."inspections"."scheduled_start"),
	CONSTRAINT "inspections_plan_version_check" CHECK ("contracts"."inspections"."plan_version_id" is null or "contracts"."inspections"."plan_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "contracts"."measurement_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"measurement_id" uuid NOT NULL,
	"contract_item_id" uuid,
	"description" text NOT NULL,
	"unit" text,
	"reported_quantity" numeric(18, 4) NOT NULL,
	"accepted_quantity" numeric(18, 4) DEFAULT '0' NOT NULL,
	"rejected_quantity" numeric(18, 4) DEFAULT '0' NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "measurement_items_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "measurement_items_quantities_check" CHECK ("contracts"."measurement_items"."reported_quantity" >= 0 and "contracts"."measurement_items"."accepted_quantity" >= 0 and "contracts"."measurement_items"."rejected_quantity" >= 0
        and "contracts"."measurement_items"."accepted_quantity" + "contracts"."measurement_items"."rejected_quantity" <= "contracts"."measurement_items"."reported_quantity")
);
--> statement-breakpoint
CREATE TABLE "contracts"."occurrence_communications" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"number" integer DEFAULT 0 NOT NULL,
	"year" integer DEFAULT 0 NOT NULL,
	"occurrence_id" uuid,
	"kind" text NOT NULL,
	"supplier_id" uuid,
	"recipient_name" text NOT NULL,
	"recipient_email" text,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"response_days" integer,
	"response_day_count" text DEFAULT 'corridos' NOT NULL,
	"response_due_on" date,
	"status" text DEFAULT 'rascunho' NOT NULL,
	"status_reason" text,
	"submitted_at" timestamp with time zone,
	"submitted_by" uuid,
	"approved_at" timestamp with time zone,
	"approved_by" uuid,
	"send_channel" text,
	"sent_at" timestamp with time zone,
	"sent_by" uuid,
	"received_at" timestamp with time zone,
	"response_text" text,
	"response_received_at" timestamp with time zone,
	"response_registered_by" uuid,
	"draft_file_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "occurrence_communications_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "occurrence_communications_number_key" UNIQUE("contract_id","year","number"),
	CONSTRAINT "occurrence_communications_kind_check" CHECK ("contracts"."occurrence_communications"."kind" in ('solicitacao_esclarecimento', 'comunicacao_falha', 'notificacao_providencias', 'solicitacao_documentos', 'manifestacao_fornecedor', 'encaminhamento_autoridade')),
	CONSTRAINT "occurrence_communications_status_check" CHECK ("contracts"."occurrence_communications"."status" in ('rascunho', 'aguardando_aprovacao', 'aprovada', 'enviada', 'recebida', 'respondida', 'prazo_esgotado', 'cancelada')),
	CONSTRAINT "occurrence_communications_channel_check" CHECK ("contracts"."occurrence_communications"."send_channel" is null or "contracts"."occurrence_communications"."send_channel" in ('email_sistema', 'oficio', 'protocolo', 'outro')),
	CONSTRAINT "occurrence_communications_day_count_check" CHECK ("contracts"."occurrence_communications"."response_day_count" in ('corridos')),
	CONSTRAINT "occurrence_communications_response_days_check" CHECK ("contracts"."occurrence_communications"."response_days" is null or "contracts"."occurrence_communications"."response_days" > 0),
	CONSTRAINT "occurrence_communications_approved_check" CHECK ("contracts"."occurrence_communications"."status" in ('rascunho', 'aguardando_aprovacao', 'cancelada') or ("contracts"."occurrence_communications"."approved_at" is not null and "contracts"."occurrence_communications"."approved_by" is not null)),
	CONSTRAINT "occurrence_communications_sent_check" CHECK ("contracts"."occurrence_communications"."status" in ('rascunho', 'aguardando_aprovacao', 'aprovada', 'cancelada') or ("contracts"."occurrence_communications"."sent_at" is not null and "contracts"."occurrence_communications"."sent_by" is not null and "contracts"."occurrence_communications"."send_channel" is not null)),
	CONSTRAINT "occurrence_communications_received_check" CHECK ("contracts"."occurrence_communications"."status" not in ('recebida', 'respondida') or "contracts"."occurrence_communications"."received_at" is not null),
	CONSTRAINT "occurrence_communications_answered_check" CHECK ("contracts"."occurrence_communications"."status" <> 'respondida' or ("contracts"."occurrence_communications"."response_received_at" is not null and "contracts"."occurrence_communications"."response_registered_by" is not null)),
	CONSTRAINT "occurrence_communications_cancel_check" CHECK ("contracts"."occurrence_communications"."status" <> 'cancelada' or "contracts"."occurrence_communications"."status_reason" is not null)
);
--> statement-breakpoint
CREATE TABLE "contracts"."record_sequences" (
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"year" integer NOT NULL,
	"last_value" integer NOT NULL,
	CONSTRAINT "record_sequences_pkey" PRIMARY KEY("contract_id","kind","year"),
	CONSTRAINT "record_sequences_kind_check" CHECK ("contracts"."record_sequences"."kind" in ('inspection', 'occurrence', 'communication', 'measurement'))
);
--> statement-breakpoint
ALTER TABLE "contracts"."alert_deliveries" DROP CONSTRAINT "alert_deliveries_kind_check";--> statement-breakpoint
ALTER TABLE "contracts"."contract_events" DROP CONSTRAINT "contract_events_type_check";--> statement-breakpoint
ALTER TABLE "contracts"."checklist_template_items" ADD CONSTRAINT "checklist_template_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."checklist_template_items" ADD CONSTRAINT "checklist_template_items_version_fk" FOREIGN KEY ("tenant_id","template_version_id") REFERENCES "contracts"."checklist_template_versions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."checklist_template_versions" ADD CONSTRAINT "checklist_template_versions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."checklist_template_versions" ADD CONSTRAINT "checklist_template_versions_template_fk" FOREIGN KEY ("tenant_id","template_id") REFERENCES "contracts"."checklist_templates"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."checklist_templates" ADD CONSTRAINT "checklist_templates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."checklist_templates" ADD CONSTRAINT "checklist_templates_duplicated_from_fk" FOREIGN KEY ("tenant_id","duplicated_from_id") REFERENCES "contracts"."checklist_templates"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_measurements" ADD CONSTRAINT "contract_measurements_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_measurements" ADD CONSTRAINT "contract_measurements_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_measurements" ADD CONSTRAINT "contract_measurements_inspection_fk" FOREIGN KEY ("tenant_id","inspection_id") REFERENCES "contracts"."inspections"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_occurrences" ADD CONSTRAINT "contract_occurrences_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_occurrences" ADD CONSTRAINT "contract_occurrences_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_occurrences" ADD CONSTRAINT "contract_occurrences_item_fk" FOREIGN KEY ("tenant_id","contract_item_id") REFERENCES "contracts"."contract_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_occurrences" ADD CONSTRAINT "contract_occurrences_inspection_fk" FOREIGN KEY ("tenant_id","inspection_id") REFERENCES "contracts"."inspections"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_occurrences" ADD CONSTRAINT "contract_occurrences_response_fk" FOREIGN KEY ("tenant_id","checklist_response_id") REFERENCES "contracts"."inspection_checklist_responses"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_occurrences" ADD CONSTRAINT "contract_occurrences_corrects_fk" FOREIGN KEY ("tenant_id","corrects_id") REFERENCES "contracts"."contract_occurrences"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_occurrences" ADD CONSTRAINT "contract_occurrences_handler_fk" FOREIGN KEY ("tenant_id","handler_membership_id") REFERENCES "core"."memberships"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."corrective_actions" ADD CONSTRAINT "corrective_actions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."corrective_actions" ADD CONSTRAINT "corrective_actions_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."corrective_actions" ADD CONSTRAINT "corrective_actions_occurrence_fk" FOREIGN KEY ("tenant_id","occurrence_id") REFERENCES "contracts"."contract_occurrences"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."corrective_actions" ADD CONSTRAINT "corrective_actions_inspection_fk" FOREIGN KEY ("tenant_id","inspection_id") REFERENCES "contracts"."inspections"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."corrective_actions" ADD CONSTRAINT "corrective_actions_responsible_fk" FOREIGN KEY ("tenant_id","responsible_membership_id") REFERENCES "core"."memberships"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."idempotency_keys" ADD CONSTRAINT "idempotency_keys_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_checklist_responses" ADD CONSTRAINT "inspection_checklist_responses_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_checklist_responses" ADD CONSTRAINT "inspection_checklist_responses_inspection_fk" FOREIGN KEY ("tenant_id","inspection_id") REFERENCES "contracts"."inspections"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_checklist_responses" ADD CONSTRAINT "inspection_checklist_responses_item_fk" FOREIGN KEY ("tenant_id","template_item_id") REFERENCES "contracts"."checklist_template_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_evidences" ADD CONSTRAINT "inspection_evidences_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_evidences" ADD CONSTRAINT "inspection_evidences_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_evidences" ADD CONSTRAINT "inspection_evidences_file_fk" FOREIGN KEY ("tenant_id","file_id") REFERENCES "core"."files"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_evidences" ADD CONSTRAINT "inspection_evidences_inspection_fk" FOREIGN KEY ("tenant_id","inspection_id") REFERENCES "contracts"."inspections"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_evidences" ADD CONSTRAINT "inspection_evidences_response_fk" FOREIGN KEY ("tenant_id","checklist_response_id") REFERENCES "contracts"."inspection_checklist_responses"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_evidences" ADD CONSTRAINT "inspection_evidences_occurrence_fk" FOREIGN KEY ("tenant_id","occurrence_id") REFERENCES "contracts"."contract_occurrences"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_evidences" ADD CONSTRAINT "inspection_evidences_communication_fk" FOREIGN KEY ("tenant_id","communication_id") REFERENCES "contracts"."occurrence_communications"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_evidences" ADD CONSTRAINT "inspection_evidences_action_fk" FOREIGN KEY ("tenant_id","corrective_action_id") REFERENCES "contracts"."corrective_actions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_evidences" ADD CONSTRAINT "inspection_evidences_measurement_fk" FOREIGN KEY ("tenant_id","measurement_id") REFERENCES "contracts"."contract_measurements"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_participants" ADD CONSTRAINT "inspection_participants_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_participants" ADD CONSTRAINT "inspection_participants_inspection_fk" FOREIGN KEY ("tenant_id","inspection_id") REFERENCES "contracts"."inspections"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_participants" ADD CONSTRAINT "inspection_participants_membership_fk" FOREIGN KEY ("tenant_id","membership_id") REFERENCES "core"."memberships"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_plan_documents" ADD CONSTRAINT "inspection_plan_documents_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_plan_documents" ADD CONSTRAINT "inspection_plan_documents_version_fk" FOREIGN KEY ("tenant_id","plan_version_id") REFERENCES "contracts"."inspection_plan_versions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_plan_documents" ADD CONSTRAINT "inspection_plan_documents_document_fk" FOREIGN KEY ("tenant_id","document_id") REFERENCES "contracts"."contract_documents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_plan_responsibles" ADD CONSTRAINT "inspection_plan_responsibles_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_plan_responsibles" ADD CONSTRAINT "inspection_plan_responsibles_version_fk" FOREIGN KEY ("tenant_id","plan_version_id") REFERENCES "contracts"."inspection_plan_versions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_plan_responsibles" ADD CONSTRAINT "inspection_plan_responsibles_membership_fk" FOREIGN KEY ("tenant_id","membership_id") REFERENCES "core"."memberships"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_plan_versions" ADD CONSTRAINT "inspection_plan_versions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_plan_versions" ADD CONSTRAINT "inspection_plan_versions_plan_fk" FOREIGN KEY ("tenant_id","plan_id") REFERENCES "contracts"."inspection_plans"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_plans" ADD CONSTRAINT "inspection_plans_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_plans" ADD CONSTRAINT "inspection_plans_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_record_history" ADD CONSTRAINT "inspection_record_history_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_reports" ADD CONSTRAINT "inspection_reports_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_reports" ADD CONSTRAINT "inspection_reports_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_reports" ADD CONSTRAINT "inspection_reports_inspection_fk" FOREIGN KEY ("tenant_id","inspection_id") REFERENCES "contracts"."inspections"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_reports" ADD CONSTRAINT "inspection_reports_occurrence_fk" FOREIGN KEY ("tenant_id","occurrence_id") REFERENCES "contracts"."contract_occurrences"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_reports" ADD CONSTRAINT "inspection_reports_file_fk" FOREIGN KEY ("tenant_id","file_id") REFERENCES "core"."files"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspection_reports" ADD CONSTRAINT "inspection_reports_supersedes_fk" FOREIGN KEY ("tenant_id","supersedes_id") REFERENCES "contracts"."inspection_reports"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspections" ADD CONSTRAINT "inspections_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspections" ADD CONSTRAINT "inspections_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspections" ADD CONSTRAINT "inspections_plan_fk" FOREIGN KEY ("tenant_id","plan_id") REFERENCES "contracts"."inspection_plans"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspections" ADD CONSTRAINT "inspections_plan_version_fk" FOREIGN KEY ("tenant_id","plan_version_id") REFERENCES "contracts"."inspection_plan_versions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspections" ADD CONSTRAINT "inspections_checklist_version_fk" FOREIGN KEY ("tenant_id","checklist_version_id") REFERENCES "contracts"."checklist_template_versions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."inspections" ADD CONSTRAINT "inspections_responsible_fk" FOREIGN KEY ("tenant_id","responsible_membership_id") REFERENCES "core"."memberships"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."measurement_items" ADD CONSTRAINT "measurement_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."measurement_items" ADD CONSTRAINT "measurement_items_measurement_fk" FOREIGN KEY ("tenant_id","measurement_id") REFERENCES "contracts"."contract_measurements"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."measurement_items" ADD CONSTRAINT "measurement_items_contract_item_fk" FOREIGN KEY ("tenant_id","contract_item_id") REFERENCES "contracts"."contract_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."occurrence_communications" ADD CONSTRAINT "occurrence_communications_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."occurrence_communications" ADD CONSTRAINT "occurrence_communications_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."occurrence_communications" ADD CONSTRAINT "occurrence_communications_occurrence_fk" FOREIGN KEY ("tenant_id","occurrence_id") REFERENCES "contracts"."contract_occurrences"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."occurrence_communications" ADD CONSTRAINT "occurrence_communications_supplier_fk" FOREIGN KEY ("tenant_id","supplier_id") REFERENCES "contracts"."suppliers"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."occurrence_communications" ADD CONSTRAINT "occurrence_communications_draft_file_fk" FOREIGN KEY ("tenant_id","draft_file_id") REFERENCES "core"."files"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."record_sequences" ADD CONSTRAINT "record_sequences_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."record_sequences" ADD CONSTRAINT "record_sequences_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "checklist_template_versions_draft_key" ON "contracts"."checklist_template_versions" USING btree ("template_id") WHERE "contracts"."checklist_template_versions"."status" = 'rascunho';--> statement-breakpoint
CREATE UNIQUE INDEX "checklist_templates_tenant_code_key" ON "contracts"."checklist_templates" USING btree ("tenant_id","code") WHERE "contracts"."checklist_templates"."code" is not null;--> statement-breakpoint
CREATE INDEX "contract_measurements_contract_idx" ON "contracts"."contract_measurements" USING btree ("tenant_id","contract_id","period_start");--> statement-breakpoint
CREATE INDEX "contract_occurrences_contract_idx" ON "contracts"."contract_occurrences" USING btree ("tenant_id","contract_id","identified_on");--> statement-breakpoint
CREATE INDEX "contract_occurrences_open_idx" ON "contracts"."contract_occurrences" USING btree ("tenant_id","status","severity");--> statement-breakpoint
CREATE INDEX "corrective_actions_contract_idx" ON "contracts"."corrective_actions" USING btree ("tenant_id","contract_id");--> statement-breakpoint
CREATE INDEX "corrective_actions_due_idx" ON "contracts"."corrective_actions" USING btree ("tenant_id","status","due_on");--> statement-breakpoint
CREATE INDEX "idempotency_keys_expires_idx" ON "contracts"."idempotency_keys" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "inspection_evidences_contract_idx" ON "contracts"."inspection_evidences" USING btree ("tenant_id","contract_id");--> statement-breakpoint
CREATE INDEX "inspection_evidences_inspection_idx" ON "contracts"."inspection_evidences" USING btree ("tenant_id","inspection_id") WHERE "contracts"."inspection_evidences"."inspection_id" is not null;--> statement-breakpoint
CREATE INDEX "inspection_evidences_occurrence_idx" ON "contracts"."inspection_evidences" USING btree ("tenant_id","occurrence_id") WHERE "contracts"."inspection_evidences"."occurrence_id" is not null;--> statement-breakpoint
CREATE INDEX "inspection_participants_inspection_idx" ON "contracts"."inspection_participants" USING btree ("tenant_id","inspection_id");--> statement-breakpoint
CREATE UNIQUE INDEX "inspection_plan_versions_open_key" ON "contracts"."inspection_plan_versions" USING btree ("plan_id") WHERE "contracts"."inspection_plan_versions"."status" in ('rascunho', 'aguardando_aprovacao');--> statement-breakpoint
CREATE INDEX "inspection_plans_contract_idx" ON "contracts"."inspection_plans" USING btree ("tenant_id","contract_id");--> statement-breakpoint
CREATE INDEX "inspection_record_history_record_idx" ON "contracts"."inspection_record_history" USING btree ("tenant_id","record_id","occurred_at");--> statement-breakpoint
CREATE INDEX "inspection_record_history_contract_idx" ON "contracts"."inspection_record_history" USING btree ("tenant_id","contract_id","occurred_at");--> statement-breakpoint
CREATE INDEX "inspection_reports_contract_idx" ON "contracts"."inspection_reports" USING btree ("tenant_id","contract_id");--> statement-breakpoint
CREATE INDEX "inspections_contract_idx" ON "contracts"."inspections" USING btree ("tenant_id","contract_id","scheduled_start");--> statement-breakpoint
CREATE INDEX "inspections_schedule_idx" ON "contracts"."inspections" USING btree ("tenant_id","status","scheduled_start");--> statement-breakpoint
CREATE INDEX "inspections_responsible_idx" ON "contracts"."inspections" USING btree ("tenant_id","responsible_membership_id");--> statement-breakpoint
CREATE INDEX "measurement_items_measurement_idx" ON "contracts"."measurement_items" USING btree ("tenant_id","measurement_id");--> statement-breakpoint
CREATE INDEX "occurrence_communications_contract_idx" ON "contracts"."occurrence_communications" USING btree ("tenant_id","contract_id");--> statement-breakpoint
CREATE INDEX "occurrence_communications_due_idx" ON "contracts"."occurrence_communications" USING btree ("tenant_id","status","response_due_on");--> statement-breakpoint
ALTER TABLE "contracts"."alert_deliveries" ADD CONSTRAINT "alert_deliveries_kind_check" CHECK ("contracts"."alert_deliveries"."alert_kind" in ('contract_expiry', 'supplier_certificate', 'inspection_upcoming', 'inspection_overdue', 'corrective_action_due', 'communication_response_due', 'critical_occurrence'));--> statement-breakpoint
ALTER TABLE "contracts"."contract_events" ADD CONSTRAINT "contract_events_type_check" CHECK ("contracts"."contract_events"."type" in ('created', 'updated', 'approved', 'signed', 'published', 'validity_started', 'designation_added', 'designation_replaced', 'designation_revoked', 'document_added', 'document_replaced', 'document_cancelled', 'item_changed', 'value_entry', 'classification_changed', 'status_changed', 'suspended', 'resumed', 'closed', 'terminated', 'cancelled', 'note', 'inspection_plan_approved', 'inspection_scheduled', 'inspection_completed', 'inspection_cancelled', 'occurrence_registered', 'occurrence_closed', 'communication_sent', 'corrective_action_registered', 'measurement_registered', 'measurement_attested', 'inspection_report_issued'));
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Fase 05: fiscalização da execução contratual. Funções e gatilhos primeiro, depois a carga
-- dos checklists padrão (antes do RLS forçado, que também vale para o dono), RLS, privilégios
-- e permissões.
-- ---------------------------------------------------------------------------
ALTER TABLE "contracts"."inspection_plans" ADD CONSTRAINT "inspection_plans_current_version_fk"
  FOREIGN KEY ("tenant_id","current_version_id")
  REFERENCES "contracts"."inspection_plan_versions"("tenant_id","id");
--> statement-breakpoint
-- Numeração por contrato, tipo e ano: a linha de record_sequences trava a contagem durante a
-- transação, então duas inserções simultâneas nunca recebem o mesmo número.
CREATE FUNCTION contracts.assign_record_number() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  next_value integer;
BEGIN
  IF NEW.year IS NULL OR NEW.year = 0 THEN
    NEW.year := extract(year FROM (now() AT TIME ZONE 'America/Sao_Paulo'))::integer;
  END IF;
  INSERT INTO contracts.record_sequences AS rs (tenant_id, contract_id, kind, year, last_value)
  VALUES (NEW.tenant_id, NEW.contract_id, TG_ARGV[0], NEW.year, 1)
  ON CONFLICT (contract_id, kind, year) DO UPDATE SET last_value = rs.last_value + 1
  RETURNING last_value INTO next_value;
  NEW.number := next_value;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER assign_record_number BEFORE INSERT ON contracts.inspections
  FOR EACH ROW EXECUTE FUNCTION contracts.assign_record_number('inspection');
--> statement-breakpoint
ALTER TABLE contracts.inspections ADD CONSTRAINT inspections_number_check CHECK (number > 0 AND year BETWEEN 2000 AND 2200);
--> statement-breakpoint
CREATE TRIGGER assign_record_number BEFORE INSERT ON contracts.contract_occurrences
  FOR EACH ROW EXECUTE FUNCTION contracts.assign_record_number('occurrence');
--> statement-breakpoint
ALTER TABLE contracts.contract_occurrences ADD CONSTRAINT contract_occurrences_number_check CHECK (number > 0 AND year BETWEEN 2000 AND 2200);
--> statement-breakpoint
CREATE TRIGGER assign_record_number BEFORE INSERT ON contracts.occurrence_communications
  FOR EACH ROW EXECUTE FUNCTION contracts.assign_record_number('communication');
--> statement-breakpoint
ALTER TABLE contracts.occurrence_communications ADD CONSTRAINT occurrence_communications_number_check CHECK (number > 0 AND year BETWEEN 2000 AND 2200);
--> statement-breakpoint
CREATE TRIGGER assign_record_number BEFORE INSERT ON contracts.contract_measurements
  FOR EACH ROW EXECUTE FUNCTION contracts.assign_record_number('measurement');
--> statement-breakpoint
ALTER TABLE contracts.contract_measurements ADD CONSTRAINT contract_measurements_number_check CHECK (number > 0 AND year BETWEEN 2000 AND 2200);
--> statement-breakpoint
-- O número não muda depois de atribuído.
CREATE FUNCTION contracts.guard_record_number() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.number IS DISTINCT FROM OLD.number OR NEW.year IS DISTINCT FROM OLD.year
     OR NEW.contract_id IS DISTINCT FROM OLD.contract_id THEN
    RAISE EXCEPTION 'número, ano e contrato do registro não mudam'
      USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_identity_locked';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER guard_record_number BEFORE UPDATE ON contracts.inspections
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_record_number();
--> statement-breakpoint
CREATE TRIGGER guard_record_number BEFORE UPDATE ON contracts.contract_occurrences
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_record_number();
--> statement-breakpoint
CREATE TRIGGER guard_record_number BEFORE UPDATE ON contracts.occurrence_communications
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_record_number();
--> statement-breakpoint
CREATE TRIGGER guard_record_number BEFORE UPDATE ON contracts.contract_measurements
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_record_number();
--> statement-breakpoint
-- Transições de situação permitidas, passadas como argumentos 'de>para' ao gatilho.
CREATE FUNCTION contracts.guard_status_transition() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status
     AND NOT ((OLD.status || '>' || NEW.status) = ANY (TG_ARGV)) THEN
    RAISE EXCEPTION 'mudança de situação não permitida: % para %', OLD.status, NEW.status
      USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_transition';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
-- Registro fechado não muda. TG_ARGV[0]: situações (separadas por vírgula) em que o registro
-- ainda pode ser editado livremente; demais argumentos: colunas que podem mudar mesmo com o
-- registro fechado. Situação, motivo e as colunas de controle sempre podem mudar (a transição
-- tem gatilho próprio).
CREATE FUNCTION contracts.guard_frozen_columns() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  open_statuses text[] := string_to_array(nullif(TG_ARGV[0], ''), ',');
  allowed text[] := ARRAY['status', 'status_reason', 'updated_at', 'updated_by', 'version']
    || coalesce(TG_ARGV[1:], ARRAY[]::text[]);
  changed text;
BEGIN
  IF open_statuses IS NOT NULL AND OLD.status = ANY (open_statuses) THEN
    RETURN NEW;
  END IF;
  SELECT string_agg(n.key, ', ' ORDER BY n.key) INTO changed
  FROM jsonb_each(to_jsonb(NEW)) n
  JOIN jsonb_each(to_jsonb(OLD)) o ON o.key = n.key
  WHERE n.value IS DISTINCT FROM o.value AND NOT (n.key = ANY (allowed));
  IF changed IS NOT NULL THEN
    RAISE EXCEPTION 'registro na situação "%" não pode mudar (%)', OLD.status, changed
      USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_locked';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
-- Linhas filhas (itens, respostas, participantes) só mudam enquanto o registro pai está aberto.
-- TG_ARGV: tabela pai, coluna que aponta o pai, situações abertas (separadas por vírgula).
CREATE FUNCTION contracts.guard_parent_open() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  rec jsonb := to_jsonb(CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END);
  parent_status text;
BEGIN
  EXECUTE format('SELECT status FROM contracts.%I WHERE tenant_id = $1 AND id = $2', TG_ARGV[0])
    INTO parent_status
    USING (rec ->> 'tenant_id')::uuid, (rec ->> TG_ARGV[1])::uuid;
  IF parent_status IS NULL OR NOT (parent_status = ANY (string_to_array(TG_ARGV[2], ','))) THEN
    RAISE EXCEPTION 'o registro de origem está na situação "%" e não aceita mudanças', parent_status
      USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_parent_locked';
  END IF;
  IF TG_OP = 'UPDATE' AND (to_jsonb(OLD) ->> TG_ARGV[1]) IS DISTINCT FROM (rec ->> TG_ARGV[1]) THEN
    RAISE EXCEPTION 'o registro de origem não muda'
      USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_parent_locked';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;
--> statement-breakpoint
-- Registros ligados precisam ser do mesmo contrato. TG_ARGV: pares 'coluna:tabela'.
CREATE FUNCTION contracts.guard_same_contract() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  rec jsonb := to_jsonb(NEW);
  arg text;
  col text;
  tbl text;
  linked uuid;
BEGIN
  FOREACH arg IN ARRAY TG_ARGV LOOP
    col := split_part(arg, ':', 1);
    tbl := split_part(arg, ':', 2);
    CONTINUE WHEN rec ->> col IS NULL;
    EXECUTE format('SELECT contract_id FROM contracts.%I WHERE tenant_id = $1 AND id = $2', tbl)
      INTO linked USING NEW.tenant_id, (rec ->> col)::uuid;
    IF linked IS DISTINCT FROM NEW.contract_id THEN
      RAISE EXCEPTION 'o registro ligado em % é de outro contrato', col
        USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_same_contract';
    END IF;
  END LOOP;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT OR UPDATE ON contracts.inspections
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('plan_id:inspection_plans');
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT OR UPDATE ON contracts.contract_occurrences
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('contract_item_id:contract_items', 'inspection_id:inspections', 'corrects_id:contract_occurrences');
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT OR UPDATE ON contracts.occurrence_communications
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('occurrence_id:contract_occurrences');
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT OR UPDATE ON contracts.corrective_actions
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('occurrence_id:contract_occurrences', 'inspection_id:inspections');
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT OR UPDATE ON contracts.contract_measurements
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('inspection_id:inspections');
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT OR UPDATE ON contracts.inspection_evidences
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('inspection_id:inspections', 'occurrence_id:contract_occurrences', 'communication_id:occurrence_communications', 'corrective_action_id:corrective_actions', 'measurement_id:contract_measurements');
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT OR UPDATE ON contracts.inspection_reports
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('inspection_id:inspections', 'occurrence_id:contract_occurrences');
--> statement-breakpoint
CREATE TRIGGER guard_status_transition BEFORE UPDATE OF status ON contracts.inspection_plans
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_status_transition(
    'rascunho>vigente',
    'vigente>encerrado',
    'rascunho>encerrado');
--> statement-breakpoint
CREATE TRIGGER guard_frozen_columns BEFORE UPDATE ON contracts.inspection_plans
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_frozen_columns('', 'title', 'object_type', 'current_version_id');
--> statement-breakpoint
CREATE TRIGGER guard_status_transition BEFORE UPDATE OF status ON contracts.inspection_plan_versions
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_status_transition(
    'rascunho>aguardando_aprovacao',
    'aguardando_aprovacao>rascunho',
    'aguardando_aprovacao>aprovada',
    'aguardando_aprovacao>reprovada',
    'aprovada>substituida');
--> statement-breakpoint
CREATE TRIGGER guard_frozen_columns BEFORE UPDATE ON contracts.inspection_plan_versions
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_frozen_columns('rascunho,aguardando_aprovacao');
--> statement-breakpoint
CREATE TRIGGER guard_parent_open BEFORE INSERT OR UPDATE OR DELETE ON contracts.inspection_plan_responsibles
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_parent_open('inspection_plan_versions', 'plan_version_id', 'rascunho,aguardando_aprovacao');
--> statement-breakpoint
CREATE TRIGGER guard_parent_open BEFORE INSERT OR UPDATE OR DELETE ON contracts.inspection_plan_documents
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_parent_open('inspection_plan_versions', 'plan_version_id', 'rascunho,aguardando_aprovacao');
--> statement-breakpoint
CREATE TRIGGER guard_status_transition BEFORE UPDATE OF status ON contracts.checklist_template_versions
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_status_transition(
    'rascunho>publicada');
--> statement-breakpoint
CREATE TRIGGER guard_frozen_columns BEFORE UPDATE ON contracts.checklist_template_versions
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_frozen_columns('rascunho', 'published_at', 'published_by');
--> statement-breakpoint
CREATE TRIGGER guard_parent_open BEFORE INSERT OR UPDATE OR DELETE ON contracts.checklist_template_items
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_parent_open('checklist_template_versions', 'template_version_id', 'rascunho');
--> statement-breakpoint
CREATE TRIGGER guard_status_transition BEFORE UPDATE OF status ON contracts.inspections
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_status_transition(
    'agendada>em_andamento',
    'em_andamento>concluida',
    'agendada>cancelada',
    'em_andamento>cancelada');
--> statement-breakpoint
CREATE TRIGGER guard_frozen_columns BEFORE UPDATE ON contracts.inspections
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_frozen_columns('agendada,em_andamento', 'completed_at', 'result');
--> statement-breakpoint
CREATE TRIGGER guard_parent_open BEFORE INSERT OR UPDATE OR DELETE ON contracts.inspection_participants
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_parent_open('inspections', 'inspection_id', 'agendada,em_andamento');
--> statement-breakpoint
CREATE TRIGGER guard_parent_open BEFORE INSERT OR UPDATE OR DELETE ON contracts.inspection_checklist_responses
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_parent_open('inspections', 'inspection_id', 'em_andamento');
--> statement-breakpoint
CREATE TRIGGER guard_status_transition BEFORE UPDATE OF status ON contracts.contract_occurrences
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_status_transition(
    'aberta>em_analise',
    'aberta>aguardando_manifestacao',
    'aberta>em_tratamento',
    'aberta>resolvida',
    'aberta>encerrada',
    'aberta>cancelada',
    'em_analise>aguardando_manifestacao',
    'em_analise>em_tratamento',
    'em_analise>resolvida',
    'em_analise>encerrada',
    'em_analise>cancelada',
    'aguardando_manifestacao>em_analise',
    'aguardando_manifestacao>em_tratamento',
    'aguardando_manifestacao>resolvida',
    'aguardando_manifestacao>encerrada',
    'aguardando_manifestacao>cancelada',
    'em_tratamento>em_analise',
    'em_tratamento>aguardando_manifestacao',
    'em_tratamento>resolvida',
    'em_tratamento>encerrada',
    'em_tratamento>cancelada',
    'reaberta>em_analise',
    'reaberta>aguardando_manifestacao',
    'reaberta>em_tratamento',
    'reaberta>resolvida',
    'reaberta>encerrada',
    'reaberta>cancelada',
    'resolvida>encerrada',
    'resolvida>reaberta',
    'encerrada>reaberta');
--> statement-breakpoint
CREATE TRIGGER guard_frozen_columns BEFORE UPDATE ON contracts.contract_occurrences
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_frozen_columns('', 'category', 'severity', 'type', 'location', 'contract_item_id', 'recommended_actions', 'handler_membership_id', 'due_on', 'closed_at', 'closed_by');
--> statement-breakpoint
CREATE TRIGGER guard_status_transition BEFORE UPDATE OF status ON contracts.occurrence_communications
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_status_transition(
    'rascunho>aguardando_aprovacao',
    'rascunho>cancelada',
    'aguardando_aprovacao>rascunho',
    'aguardando_aprovacao>aprovada',
    'aguardando_aprovacao>cancelada',
    'aprovada>enviada',
    'aprovada>cancelada',
    'enviada>recebida',
    'enviada>respondida',
    'enviada>prazo_esgotado',
    'recebida>respondida',
    'recebida>prazo_esgotado',
    'prazo_esgotado>respondida');
--> statement-breakpoint
CREATE TRIGGER guard_frozen_columns BEFORE UPDATE ON contracts.occurrence_communications
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_frozen_columns('rascunho', 'submitted_at', 'submitted_by', 'approved_at', 'approved_by', 'send_channel', 'sent_at', 'sent_by', 'received_at', 'response_due_on', 'response_text', 'response_received_at', 'response_registered_by', 'draft_file_id');
--> statement-breakpoint
CREATE TRIGGER guard_status_transition BEFORE UPDATE OF status ON contracts.corrective_actions
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_status_transition(
    'pendente>em_andamento',
    'pendente>concluida',
    'pendente>cancelada',
    'em_andamento>concluida',
    'em_andamento>cancelada',
    'concluida>em_andamento');
--> statement-breakpoint
CREATE TRIGGER guard_frozen_columns BEFORE UPDATE ON contracts.corrective_actions
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_frozen_columns('', 'required_action', 'responsible_membership_id', 'responsible_name', 'due_on', 'priority', 'completed_on');
--> statement-breakpoint
CREATE TRIGGER guard_status_transition BEFORE UPDATE OF status ON contracts.contract_measurements
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_status_transition(
    'rascunho>registrada',
    'rascunho>cancelada',
    'registrada>atestada',
    'registrada>devolvida',
    'devolvida>rascunho',
    'devolvida>cancelada');
--> statement-breakpoint
CREATE TRIGGER guard_frozen_columns BEFORE UPDATE ON contracts.contract_measurements
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_frozen_columns('rascunho,devolvida', 'decision_opinion', 'decided_at', 'decided_by');
--> statement-breakpoint
CREATE TRIGGER guard_parent_open BEFORE INSERT OR UPDATE OR DELETE ON contracts.measurement_items
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_parent_open('contract_measurements', 'measurement_id', 'rascunho,devolvida');
--> statement-breakpoint
CREATE TRIGGER guard_status_transition BEFORE UPDATE OF status ON contracts.inspection_evidences
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_status_transition(
    'ativa>cancelada');
--> statement-breakpoint
CREATE TRIGGER guard_frozen_columns BEFORE UPDATE ON contracts.inspection_evidences
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_frozen_columns('', 'description');
--> statement-breakpoint
CREATE TRIGGER guard_status_transition BEFORE UPDATE OF status ON contracts.inspection_reports
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_status_transition(
    'pendente>emitido',
    'pendente>falhou');
--> statement-breakpoint
CREATE TRIGGER guard_frozen_columns BEFORE UPDATE ON contracts.inspection_reports
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_frozen_columns('pendente');
--> statement-breakpoint
-- Justificativas que a lei e o prompt exigem: reagendar inspeção, mudar prazo de providência,
-- reabrir providência e reabrir ou reclassificar ocorrência sempre trazem motivo novo.
CREATE FUNCTION contracts.require_change_reason() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  needs boolean := false;
BEGIN
  IF TG_TABLE_NAME = 'inspections' THEN
    needs := NEW.scheduled_start IS DISTINCT FROM OLD.scheduled_start
      OR NEW.status = 'cancelada' AND OLD.status <> 'cancelada';
  ELSIF TG_TABLE_NAME = 'corrective_actions' THEN
    needs := NEW.due_on IS DISTINCT FROM OLD.due_on
      OR (OLD.status = 'concluida' AND NEW.status <> 'concluida')
      OR (NEW.status IN ('concluida', 'cancelada') AND NEW.status IS DISTINCT FROM OLD.status);
  ELSIF TG_TABLE_NAME = 'contract_occurrences' THEN
    needs := NEW.severity IS DISTINCT FROM OLD.severity
      OR (NEW.status IN ('encerrada', 'cancelada', 'reaberta') AND NEW.status IS DISTINCT FROM OLD.status);
  END IF;
  IF needs AND (NEW.status_reason IS NULL OR btrim(NEW.status_reason) = ''
                OR NEW.status_reason IS NOT DISTINCT FROM OLD.status_reason) THEN
    RAISE EXCEPTION 'esta alteração exige uma justificativa nova'
      USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_reason_required';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER require_change_reason BEFORE UPDATE ON contracts.inspections
  FOR EACH ROW EXECUTE FUNCTION contracts.require_change_reason();
--> statement-breakpoint
CREATE TRIGGER require_change_reason BEFORE UPDATE ON contracts.corrective_actions
  FOR EACH ROW EXECUTE FUNCTION contracts.require_change_reason();
--> statement-breakpoint
CREATE TRIGGER require_change_reason BEFORE UPDATE ON contracts.contract_occurrences
  FOR EACH ROW EXECUTE FUNCTION contracts.require_change_reason();
--> statement-breakpoint
-- Consistência entre versões: a inspeção usa só checklist publicado, a resposta só perguntas
-- do checklist aplicado, o plano aponta só uma versão aprovada dele mesmo e um checklist só é
-- publicado com pelo menos uma pergunta.
CREATE FUNCTION contracts.guard_inspection_links() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  ok boolean;
BEGIN
  IF TG_TABLE_NAME = 'inspections' THEN
    IF NEW.checklist_version_id IS NOT NULL
       AND (TG_OP = 'INSERT' OR NEW.checklist_version_id IS DISTINCT FROM OLD.checklist_version_id) THEN
      SELECT status = 'publicada' INTO ok FROM contracts.checklist_template_versions
      WHERE tenant_id = NEW.tenant_id AND id = NEW.checklist_version_id;
      IF ok IS NOT TRUE THEN
        RAISE EXCEPTION 'a inspeção só usa checklist publicado'
          USING ERRCODE = 'check_violation', CONSTRAINT = 'inspections_checklist_published';
      END IF;
      IF TG_OP = 'UPDATE' AND EXISTS (SELECT 1 FROM contracts.inspection_checklist_responses r
           WHERE r.tenant_id = NEW.tenant_id AND r.inspection_id = NEW.id) THEN
        RAISE EXCEPTION 'o checklist não muda depois das primeiras respostas'
          USING ERRCODE = 'check_violation', CONSTRAINT = 'inspections_checklist_locked';
      END IF;
    END IF;
    IF NEW.plan_version_id IS NOT NULL THEN
      SELECT plan_id = NEW.plan_id INTO ok FROM contracts.inspection_plan_versions
      WHERE tenant_id = NEW.tenant_id AND id = NEW.plan_version_id;
      IF ok IS NOT TRUE THEN
        RAISE EXCEPTION 'a versão do plano é de outro plano'
          USING ERRCODE = 'check_violation', CONSTRAINT = 'inspections_plan_version_match';
      END IF;
    END IF;
  ELSIF TG_TABLE_NAME = 'inspection_checklist_responses' THEN
    SELECT i.checklist_version_id = it.template_version_id INTO ok
    FROM contracts.inspections i
    JOIN contracts.checklist_template_items it ON it.tenant_id = i.tenant_id AND it.id = NEW.template_item_id
    WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.inspection_id;
    IF ok IS NOT TRUE THEN
      RAISE EXCEPTION 'a pergunta não é do checklist aplicado na inspeção'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'inspection_checklist_responses_item_match';
    END IF;
  ELSIF TG_TABLE_NAME = 'inspection_plans' THEN
    IF NEW.current_version_id IS NOT NULL THEN
      SELECT plan_id = NEW.id AND status = 'aprovada' INTO ok FROM contracts.inspection_plan_versions
      WHERE tenant_id = NEW.tenant_id AND id = NEW.current_version_id;
      IF ok IS NOT TRUE THEN
        RAISE EXCEPTION 'o plano só aponta uma versão aprovada dele mesmo'
          USING ERRCODE = 'check_violation', CONSTRAINT = 'inspection_plans_current_version_match';
      END IF;
    END IF;
  ELSIF TG_TABLE_NAME = 'checklist_template_versions' THEN
    IF NEW.status = 'publicada' AND OLD.status <> 'publicada' AND NOT EXISTS (
         SELECT 1 FROM contracts.checklist_template_items it
         WHERE it.tenant_id = NEW.tenant_id AND it.template_version_id = NEW.id) THEN
      RAISE EXCEPTION 'o checklist precisa de pelo menos uma pergunta para ser publicado'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'checklist_template_versions_items_required';
    END IF;
  ELSIF TG_TABLE_NAME = 'measurement_items' THEN
    IF NEW.contract_item_id IS NOT NULL THEN
      SELECT m.contract_id = ci.contract_id INTO ok
      FROM contracts.contract_measurements m
      JOIN contracts.contract_items ci ON ci.tenant_id = m.tenant_id AND ci.id = NEW.contract_item_id
      WHERE m.tenant_id = NEW.tenant_id AND m.id = NEW.measurement_id;
      IF ok IS NOT TRUE THEN
        RAISE EXCEPTION 'o item é de outro contrato'
          USING ERRCODE = 'check_violation', CONSTRAINT = 'measurement_items_same_contract';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER guard_inspection_links BEFORE INSERT OR UPDATE ON contracts.inspections
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_inspection_links();
--> statement-breakpoint
CREATE TRIGGER guard_inspection_links BEFORE INSERT OR UPDATE ON contracts.inspection_checklist_responses
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_inspection_links();
--> statement-breakpoint
CREATE TRIGGER guard_inspection_links BEFORE INSERT OR UPDATE ON contracts.inspection_plans
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_inspection_links();
--> statement-breakpoint
CREATE TRIGGER guard_inspection_links BEFORE UPDATE ON contracts.checklist_template_versions
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_inspection_links();
--> statement-breakpoint
CREATE TRIGGER guard_inspection_links BEFORE INSERT OR UPDATE ON contracts.measurement_items
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_inspection_links();
--> statement-breakpoint
-- Histórico de cada registro (somente inserção): criação, situação, campos alterados e motivo.
CREATE FUNCTION contracts.track_inspection_record() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  rec jsonb := to_jsonb(NEW);
  diff jsonb := '{}'::jsonb;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    SELECT coalesce(jsonb_object_agg(n.key, jsonb_build_object('de', o.value, 'para', n.value)), '{}'::jsonb)
    INTO diff
    FROM jsonb_each(rec) n
    JOIN jsonb_each(to_jsonb(OLD)) o ON o.key = n.key
    WHERE n.value IS DISTINCT FROM o.value
      AND n.key NOT IN ('updated_at', 'updated_by', 'version');
    IF diff = '{}'::jsonb THEN
      RETURN NULL;
    END IF;
  END IF;
  INSERT INTO contracts.inspection_record_history
    (tenant_id, record_type, record_id, contract_id, action, from_status, to_status, changes, reason, actor_user_id)
  VALUES (NEW.tenant_id, TG_TABLE_NAME, NEW.id, (rec ->> 'contract_id')::uuid,
    CASE WHEN TG_OP = 'INSERT' THEN 'created' ELSE 'updated' END,
    CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ->> 'status' END,
    rec ->> 'status',
    diff,
    CASE WHEN TG_OP = 'UPDATE' THEN rec ->> 'status_reason' END,
    coalesce((rec ->> 'updated_by')::uuid, (rec ->> 'created_by')::uuid));
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER track_inspection_record AFTER INSERT OR UPDATE ON contracts.inspection_plans
  FOR EACH ROW EXECUTE FUNCTION contracts.track_inspection_record();
--> statement-breakpoint
CREATE TRIGGER track_inspection_record AFTER INSERT OR UPDATE ON contracts.inspection_plan_versions
  FOR EACH ROW EXECUTE FUNCTION contracts.track_inspection_record();
--> statement-breakpoint
CREATE TRIGGER track_inspection_record AFTER INSERT OR UPDATE ON contracts.checklist_templates
  FOR EACH ROW EXECUTE FUNCTION contracts.track_inspection_record();
--> statement-breakpoint
CREATE TRIGGER track_inspection_record AFTER INSERT OR UPDATE ON contracts.checklist_template_versions
  FOR EACH ROW EXECUTE FUNCTION contracts.track_inspection_record();
--> statement-breakpoint
CREATE TRIGGER track_inspection_record AFTER INSERT OR UPDATE ON contracts.inspections
  FOR EACH ROW EXECUTE FUNCTION contracts.track_inspection_record();
--> statement-breakpoint
CREATE TRIGGER track_inspection_record AFTER INSERT OR UPDATE ON contracts.contract_occurrences
  FOR EACH ROW EXECUTE FUNCTION contracts.track_inspection_record();
--> statement-breakpoint
CREATE TRIGGER track_inspection_record AFTER INSERT OR UPDATE ON contracts.occurrence_communications
  FOR EACH ROW EXECUTE FUNCTION contracts.track_inspection_record();
--> statement-breakpoint
CREATE TRIGGER track_inspection_record AFTER INSERT OR UPDATE ON contracts.corrective_actions
  FOR EACH ROW EXECUTE FUNCTION contracts.track_inspection_record();
--> statement-breakpoint
CREATE TRIGGER track_inspection_record AFTER INSERT OR UPDATE ON contracts.contract_measurements
  FOR EACH ROW EXECUTE FUNCTION contracts.track_inspection_record();
--> statement-breakpoint
CREATE TRIGGER track_inspection_record AFTER INSERT OR UPDATE ON contracts.inspection_evidences
  FOR EACH ROW EXECUTE FUNCTION contracts.track_inspection_record();
--> statement-breakpoint
CREATE TRIGGER track_inspection_record AFTER INSERT OR UPDATE ON contracts.inspection_reports
  FOR EACH ROW EXECUTE FUNCTION contracts.track_inspection_record();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.inspection_plans FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.inspection_plan_versions FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.checklist_templates FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.checklist_template_versions FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.checklist_template_items FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.inspections FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.inspection_checklist_responses FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.contract_occurrences FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.occurrence_communications FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.corrective_actions FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.contract_measurements FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.measurement_items FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.inspection_evidences FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.inspection_reports FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER bump_record_version BEFORE UPDATE ON contracts.inspection_plans
  FOR EACH ROW EXECUTE FUNCTION contracts.bump_contract_version();
--> statement-breakpoint
CREATE TRIGGER bump_record_version BEFORE UPDATE ON contracts.inspections
  FOR EACH ROW EXECUTE FUNCTION contracts.bump_contract_version();
--> statement-breakpoint
CREATE TRIGGER bump_record_version BEFORE UPDATE ON contracts.contract_occurrences
  FOR EACH ROW EXECUTE FUNCTION contracts.bump_contract_version();
--> statement-breakpoint
CREATE TRIGGER bump_record_version BEFORE UPDATE ON contracts.occurrence_communications
  FOR EACH ROW EXECUTE FUNCTION contracts.bump_contract_version();
--> statement-breakpoint
CREATE TRIGGER bump_record_version BEFORE UPDATE ON contracts.corrective_actions
  FOR EACH ROW EXECUTE FUNCTION contracts.bump_contract_version();
--> statement-breakpoint
CREATE TRIGGER bump_record_version BEFORE UPDATE ON contracts.contract_measurements
  FOR EACH ROW EXECUTE FUNCTION contracts.bump_contract_version();
--> statement-breakpoint
-- Modelos de checklist padrão por tipo de objeto. É a única fonte desse conjunto: a migração e o
-- seed chamam a mesma função. Cada modelo nasce com a versão 1 publicada; o órgão edita criando
-- uma nova versão. Idempotente.
CREATE FUNCTION contracts.seed_default_checklists(p_tenant uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO contracts.checklist_templates (tenant_id, code, name, description, object_types, is_system)
  SELECT p_tenant, v.code, v.name, v.description, v.object_types, true
  FROM (VALUES
    ('servico_continuo_rotina', 'Serviços contínuos: verificação de rotina', 'Verificação periódica da execução de serviços contínuos.', ARRAY['servico_continuo', 'mao_obra_dedicada']::text[]),
    ('fornecimento_bens_recebimento', 'Fornecimento de bens: conferência de entrega', 'Conferência da entrega de bens antes do recebimento.', ARRAY['fornecimento_bens']::text[]),
    ('obra_vistoria', 'Obras e serviços de engenharia: vistoria', 'Vistoria periódica de obra ou serviço de engenharia.', ARRAY['obra', 'servico_engenharia']::text[]),
    ('mao_obra_dedicada_administrativa', 'Mão de obra dedicada: fiscalização administrativa', 'Verificação de obrigações trabalhistas e previdenciárias em serviços com dedicação exclusiva de mão de obra.', ARRAY['mao_obra_dedicada']::text[]),
    ('tecnologia_informacao_servicos', 'Tecnologia da informação: verificação de serviços', 'Verificação de serviços e soluções de tecnologia da informação.', ARRAY['tecnologia_informacao']::text[])
  ) AS v(code, name, description, object_types)
  WHERE NOT EXISTS (
    SELECT 1 FROM contracts.checklist_templates t WHERE t.tenant_id = p_tenant AND t.code = v.code);

  INSERT INTO contracts.checklist_template_versions (tenant_id, template_id, version_number, change_notes)
  SELECT t.tenant_id, t.id, 1, 'Modelo padrão do NexContratos'
  FROM contracts.checklist_templates t
  WHERE t.tenant_id = p_tenant AND t.is_system
    AND NOT EXISTS (SELECT 1 FROM contracts.checklist_template_versions v WHERE v.template_id = t.id);

  INSERT INTO contracts.checklist_template_items
    (tenant_id, template_version_id, position, section, question, criterion, response_type,
     evidence_on_non_conformity)
  SELECT v.tenant_id, v.id, d.position, d.section, d.question, d.criterion, d.response_type, d.evidence
  FROM contracts.checklist_template_versions v
  JOIN contracts.checklist_templates t ON t.id = v.template_id
  JOIN (VALUES
    ('servico_continuo_rotina', 1, 'Execução', 'O serviço foi prestado conforme a rotina e a frequência previstas no termo de referência?', 'Comparar a execução observada com a rotina definida no contrato.'::text, 'conformity', true),
    ('servico_continuo_rotina', 2, 'Execução', 'Os materiais, equipamentos e insumos previstos estavam disponíveis e em condições de uso?', NULL::text, 'conformity', true),
    ('servico_continuo_rotina', 3, 'Execução', 'O padrão de qualidade observado atende aos níveis de serviço contratados?', 'Usar o instrumento de medição de resultado, quando houver.'::text, 'conformity', true),
    ('servico_continuo_rotina', 4, 'Pessoal', 'O preposto do fornecedor estava disponível e acompanhou a fiscalização?', NULL::text, 'yes_no', false),
    ('servico_continuo_rotina', 5, 'Pessoal', 'Os profissionais estavam identificados e usando os equipamentos de proteção exigidos?', NULL::text, 'conformity', true),
    ('servico_continuo_rotina', 6, 'Documentação', 'Os registros de execução do período (relatórios, ordens, controles) foram apresentados?', NULL::text, 'conformity', false),
    ('servico_continuo_rotina', 7, 'Resultado', 'Houve reclamação de usuários do serviço no período?', NULL::text, 'yes_no', false),
    ('servico_continuo_rotina', 8, 'Resultado', 'Observações gerais do fiscal', NULL::text, 'text', false),
    ('fornecimento_bens_recebimento', 1, 'Entrega', 'A entrega ocorreu dentro do prazo previsto na ordem de fornecimento?', NULL::text, 'conformity', false),
    ('fornecimento_bens_recebimento', 2, 'Entrega', 'Data efetiva da entrega', NULL::text, 'date', false),
    ('fornecimento_bens_recebimento', 3, 'Entrega', 'Quantidade entregue', 'Conferir com a nota fiscal e a ordem de fornecimento.'::text, 'number', false),
    ('fornecimento_bens_recebimento', 4, 'Conformidade', 'Os bens correspondem à especificação, marca e modelo contratados?', NULL::text, 'conformity', true),
    ('fornecimento_bens_recebimento', 5, 'Conformidade', 'As embalagens estavam íntegras e os bens sem avarias?', NULL::text, 'conformity', true),
    ('fornecimento_bens_recebimento', 6, 'Conformidade', 'Validade, garantia e manuais foram entregues quando exigidos?', NULL::text, 'conformity', false),
    ('fornecimento_bens_recebimento', 7, 'Documentação', 'A nota fiscal corresponde aos itens e quantidades entregues?', NULL::text, 'conformity', true),
    ('fornecimento_bens_recebimento', 8, 'Resultado', 'Observações gerais do fiscal', NULL::text, 'text', false),
    ('obra_vistoria', 1, 'Andamento', 'A execução está de acordo com o cronograma físico aprovado?', 'Comparar o avanço observado com o cronograma vigente.'::text, 'conformity', true),
    ('obra_vistoria', 2, 'Andamento', 'Percentual físico estimado executado no período', NULL::text, 'number', false),
    ('obra_vistoria', 3, 'Qualidade', 'Os serviços executados seguem o projeto e as especificações técnicas?', NULL::text, 'conformity', true),
    ('obra_vistoria', 4, 'Qualidade', 'Os materiais em uso correspondem aos especificados?', NULL::text, 'conformity', true),
    ('obra_vistoria', 5, 'Segurança', 'O canteiro atende às normas de segurança do trabalho e sinalização?', NULL::text, 'conformity', true),
    ('obra_vistoria', 6, 'Documentação', 'O diário de obra está atualizado e assinado pelo responsável técnico?', NULL::text, 'conformity', false),
    ('obra_vistoria', 7, 'Documentação', 'A anotação ou registro de responsabilidade técnica está disponível?', NULL::text, 'yes_no', false),
    ('obra_vistoria', 8, 'Resultado', 'Observações gerais do fiscal', NULL::text, 'text', false),
    ('mao_obra_dedicada_administrativa', 1, 'Postos', 'Os postos previstos estavam todos ocupados no período?', NULL::text, 'conformity', true),
    ('mao_obra_dedicada_administrativa', 2, 'Postos', 'Número de postos vagos ou com ausência não coberta', NULL::text, 'number', false),
    ('mao_obra_dedicada_administrativa', 3, 'Obrigações', 'Os comprovantes de pagamento de salários do mês foram apresentados?', NULL::text, 'conformity', true),
    ('mao_obra_dedicada_administrativa', 4, 'Obrigações', 'Vale-transporte e auxílio-alimentação foram concedidos?', NULL::text, 'conformity', true),
    ('mao_obra_dedicada_administrativa', 5, 'Obrigações', 'Os comprovantes de recolhimento de FGTS e contribuição previdenciária foram apresentados?', NULL::text, 'conformity', true),
    ('mao_obra_dedicada_administrativa', 6, 'Obrigações', 'As certidões de regularidade do fornecedor estão válidas?', NULL::text, 'conformity', false),
    ('mao_obra_dedicada_administrativa', 7, 'Resultado', 'Observações gerais do fiscal', NULL::text, 'text', false),
    ('tecnologia_informacao_servicos', 1, 'Níveis de serviço', 'Os níveis mínimos de serviço do período foram cumpridos?', 'Usar os indicadores definidos no termo de referência.'::text, 'conformity', true),
    ('tecnologia_informacao_servicos', 2, 'Níveis de serviço', 'Quantidade de chamados ou incidentes fora do prazo', NULL::text, 'number', false),
    ('tecnologia_informacao_servicos', 3, 'Entregas', 'Os produtos ou entregas do período foram recebidos e homologados?', NULL::text, 'conformity', true),
    ('tecnologia_informacao_servicos', 4, 'Segurança', 'Os requisitos de segurança da informação e de proteção de dados foram observados?', NULL::text, 'conformity', true),
    ('tecnologia_informacao_servicos', 5, 'Documentação', 'Os relatórios gerenciais do período foram apresentados?', NULL::text, 'conformity', false),
    ('tecnologia_informacao_servicos', 6, 'Resultado', 'Observações gerais do fiscal', NULL::text, 'text', false)
  ) AS d(code, position, section, question, criterion, response_type, evidence) ON d.code = t.code
  WHERE v.tenant_id = p_tenant AND v.status = 'rascunho' AND v.version_number = 1 AND t.is_system;

  UPDATE contracts.checklist_template_versions v SET status = 'publicada', published_at = now()
  FROM contracts.checklist_templates t
  WHERE t.id = v.template_id AND v.tenant_id = p_tenant AND v.status = 'rascunho'
    AND v.version_number = 1 AND t.is_system;
END
$$;
--> statement-breakpoint
-- A carga roda antes do RLS forçado das tabelas novas (que também vale para o dono).
SELECT contracts.seed_default_checklists(t.id) FROM core.tenants t;
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.record_sequences');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.inspection_plans');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.inspection_plan_versions');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.inspection_plan_responsibles');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.inspection_plan_documents');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.checklist_templates');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.checklist_template_versions');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.checklist_template_items');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.inspections');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.inspection_participants');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.inspection_checklist_responses');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.contract_occurrences');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.occurrence_communications');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.corrective_actions');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.contract_measurements');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.measurement_items');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.inspection_evidences');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.inspection_reports');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.inspection_record_history');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.idempotency_keys');
--> statement-breakpoint
-- Nada da fiscalização é apagado: saídas por situação (cancelada, encerrada, substituída). Só as
-- ligações de registros ainda abertos (itens de checklist em rascunho, participantes, itens de
-- medição em rascunho, responsáveis e documentos de plano em elaboração) podem ser removidas,
-- e os gatilhos guard_parent_open conferem a situação do registro pai.
REVOKE DELETE, TRUNCATE ON contracts.inspection_plans, contracts.inspection_plan_versions,
  contracts.checklist_templates, contracts.checklist_template_versions, contracts.inspections,
  contracts.inspection_checklist_responses, contracts.contract_occurrences,
  contracts.occurrence_communications, contracts.corrective_actions, contracts.contract_measurements,
  contracts.inspection_evidences, contracts.inspection_reports, contracts.record_sequences
  FROM nexmind_app;
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON contracts.inspection_record_history FROM nexmind_app;
--> statement-breakpoint
CREATE TRIGGER inspection_record_history_immutable BEFORE UPDATE OR DELETE ON contracts.inspection_record_history
  FOR EACH ROW EXECUTE FUNCTION core.forbid_change();
--> statement-breakpoint
REVOKE UPDATE, TRUNCATE ON contracts.idempotency_keys FROM nexmind_app;
--> statement-breakpoint
INSERT INTO core.permissions (code, module_code, description, requires_reason) VALUES
  ('contracts:inspection:read', 'contracts.inspection', 'Consultar a fiscalização (planos, inspeções, ocorrências, providências e medições)', false),
  ('contracts:inspection:plan_manage', 'contracts.inspection', 'Elaborar e alterar planos de fiscalização', false),
  ('contracts:inspection:plan_approve', 'contracts.inspection', 'Aprovar ou reprovar planos de fiscalização', false),
  ('contracts:inspection:checklist_manage', 'contracts.inspection', 'Criar, editar, duplicar e publicar modelos de checklist', false),
  ('contracts:inspection:perform', 'contracts.inspection', 'Agendar e realizar inspeções e responder checklists', false),
  ('contracts:inspection:evidence_manage', 'contracts.inspection', 'Anexar e cancelar evidências', false),
  ('contracts:occurrence:create', 'contracts.inspection', 'Registrar e tratar ocorrências', false),
  ('contracts:occurrence:close', 'contracts.inspection', 'Encerrar, cancelar e reabrir ocorrências', false),
  ('contracts:communication:draft', 'contracts.inspection', 'Elaborar comunicações e registrar envio e manifestação', false),
  ('contracts:communication:approve', 'contracts.inspection', 'Aprovar comunicações para envio', false),
  ('contracts:corrective_action:manage', 'contracts.inspection', 'Criar, atribuir, prorrogar e concluir providências', false),
  ('contracts:measurement:create', 'contracts.inspection', 'Registrar medição (preparatória)', false),
  ('contracts:measurement:attest', 'contracts.inspection', 'Atestar ou devolver medição', false),
  ('contracts:inspection_report:issue', 'contracts.inspection', 'Emitir relatórios de fiscalização', false),
  ('contracts:inspection_report:read', 'contracts.inspection', 'Consultar e baixar relatórios de fiscalização', false)
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
ALTER TABLE core.roles NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.role_permissions NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Mesma tabela de INSPECTION_ROLE_GRANTS (src/seed/catalog.ts), conforme a matriz de
-- permissões: fiscais registram (escopo D), o gestor aprova, encerra e atesta, a área de
-- contratos mantém os modelos de checklist e os perfis de controle consultam.
WITH grants(role_code, permission_code) AS (
  SELECT 'tenant_admin', p FROM unnest(ARRAY['contracts:inspection:read', 'contracts:inspection_report:read', 'contracts:inspection:checklist_manage']) p
  UNION ALL
  SELECT 'competent_authority', p FROM unnest(ARRAY['contracts:inspection:read', 'contracts:inspection_report:read']) p
  UNION ALL
  SELECT 'contract_manager', p FROM unnest(ARRAY['contracts:inspection:read', 'contracts:inspection_report:read', 'contracts:inspection:plan_manage', 'contracts:inspection:plan_approve', 'contracts:inspection:perform', 'contracts:inspection:evidence_manage', 'contracts:occurrence:create', 'contracts:occurrence:close', 'contracts:communication:draft', 'contracts:communication:approve', 'contracts:corrective_action:manage', 'contracts:measurement:attest', 'contracts:inspection_report:issue']) p
  UNION ALL
  SELECT 'technical_inspector', p FROM unnest(ARRAY['contracts:inspection:read', 'contracts:inspection_report:read', 'contracts:inspection:plan_manage', 'contracts:inspection:perform', 'contracts:inspection:evidence_manage', 'contracts:occurrence:create', 'contracts:communication:draft', 'contracts:corrective_action:manage', 'contracts:measurement:create', 'contracts:inspection_report:issue']) p
  UNION ALL
  SELECT 'sector_inspector', p FROM unnest(ARRAY['contracts:inspection:read', 'contracts:inspection_report:read', 'contracts:inspection:plan_manage', 'contracts:inspection:perform', 'contracts:inspection:evidence_manage', 'contracts:occurrence:create', 'contracts:communication:draft', 'contracts:corrective_action:manage', 'contracts:measurement:create', 'contracts:inspection_report:issue']) p
  UNION ALL
  SELECT 'administrative_inspector', p FROM unnest(ARRAY['contracts:inspection:read', 'contracts:inspection_report:read', 'contracts:inspection:plan_manage', 'contracts:inspection:perform', 'contracts:inspection:evidence_manage', 'contracts:occurrence:create', 'contracts:communication:draft', 'contracts:corrective_action:manage', 'contracts:measurement:create', 'contracts:inspection_report:issue']) p
  UNION ALL
  SELECT 'contracts_office', p FROM unnest(ARRAY['contracts:inspection:read', 'contracts:inspection_report:read', 'contracts:inspection:checklist_manage', 'contracts:inspection_report:issue']) p
  UNION ALL
  SELECT 'legal', p FROM unnest(ARRAY['contracts:inspection:read', 'contracts:inspection_report:read']) p
  UNION ALL
  SELECT 'internal_control', p FROM unnest(ARRAY['contracts:inspection:read', 'contracts:inspection_report:read']) p
  UNION ALL
  SELECT 'viewer', p FROM unnest(ARRAY['contracts:inspection:read', 'contracts:inspection_report:read']) p
)
INSERT INTO core.role_permissions (tenant_id, role_id, permission_id)
SELECT ro.tenant_id, ro.id, pe.id
FROM grants g
JOIN core.roles ro ON ro.code = g.role_code AND ro.is_system
JOIN core.permissions pe ON pe.code = g.permission_code
ON CONFLICT DO NOTHING;
--> statement-breakpoint
ALTER TABLE core.roles FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.role_permissions FORCE ROW LEVEL SECURITY;
