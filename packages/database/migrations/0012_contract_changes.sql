CREATE TABLE "contracts"."adjustment_index_values" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"index_id" uuid NOT NULL,
	"reference_month" date NOT NULL,
	"monthly_rate" numeric(12, 6),
	"index_number" numeric(18, 8),
	"origin" text DEFAULT 'manual' NOT NULL,
	"source_reference" text NOT NULL,
	"retrieved_at" timestamp with time zone,
	"file_id" uuid,
	"supersedes_id" uuid,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "adjustment_index_values_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "adjustment_index_values_month_check" CHECK (extract(day from "contracts"."adjustment_index_values"."reference_month") = 1),
	CONSTRAINT "adjustment_index_values_value_check" CHECK ("contracts"."adjustment_index_values"."monthly_rate" is not null or "contracts"."adjustment_index_values"."index_number" is not null),
	CONSTRAINT "adjustment_index_values_number_check" CHECK ("contracts"."adjustment_index_values"."index_number" is null or "contracts"."adjustment_index_values"."index_number" > 0),
	CONSTRAINT "adjustment_index_values_rate_check" CHECK ("contracts"."adjustment_index_values"."monthly_rate" is null or "contracts"."adjustment_index_values"."monthly_rate" > -100),
	CONSTRAINT "adjustment_index_values_origin_check" CHECK ("contracts"."adjustment_index_values"."origin" in ('manual', 'sgs')),
	CONSTRAINT "adjustment_index_values_origin_date_check" CHECK ("contracts"."adjustment_index_values"."origin" = 'manual' or "contracts"."adjustment_index_values"."retrieved_at" is not null),
	CONSTRAINT "adjustment_index_values_supersedes_check" CHECK ("contracts"."adjustment_index_values"."supersedes_id" is null or "contracts"."adjustment_index_values"."reason" is not null),
	CONSTRAINT "adjustment_index_values_source_check" CHECK (length(trim("contracts"."adjustment_index_values"."source_reference")) >= 3)
);
--> statement-breakpoint
CREATE TABLE "contracts"."adjustment_indices" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"source" text NOT NULL,
	"source_url" text,
	"sgs_series" integer,
	"description" text,
	"is_system" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "adjustment_indices_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "adjustment_indices_tenant_code_key" UNIQUE("tenant_id","code"),
	CONSTRAINT "adjustment_indices_code_format" CHECK ("contracts"."adjustment_indices"."code" ~ '^[a-z0-9_]{2,40}$'),
	CONSTRAINT "adjustment_indices_source_url_format" CHECK ("contracts"."adjustment_indices"."source_url" is null or "contracts"."adjustment_indices"."source_url" ~ '^https://')
);
--> statement-breakpoint
CREATE TABLE "contracts"."change_limit_rules" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"legal_regime" text NOT NULL,
	"scope" text NOT NULL,
	"additions_pct" numeric(7, 4) NOT NULL,
	"suppressions_pct" numeric(7, 4) NOT NULL,
	"legal_basis" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "change_limit_rules_key" UNIQUE("tenant_id","legal_regime","scope"),
	CONSTRAINT "change_limit_rules_scope_check" CHECK ("contracts"."change_limit_rules"."scope" in ('padrao', 'reforma_edificio_equipamento')),
	CONSTRAINT "change_limit_rules_pct_check" CHECK ("contracts"."change_limit_rules"."additions_pct" >= 0 and "contracts"."change_limit_rules"."suppressions_pct" >= 0)
);
--> statement-breakpoint
CREATE TABLE "contracts"."change_workflow_steps" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"template_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"step_code" text NOT NULL,
	"role_code" text,
	"due_days" integer,
	"required" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "change_workflow_steps_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "change_workflow_steps_position_key" UNIQUE("template_id","position"),
	CONSTRAINT "change_workflow_steps_code_key" UNIQUE("template_id","step_code"),
	CONSTRAINT "change_workflow_steps_code_check" CHECK ("contracts"."change_workflow_steps"."step_code" in ('registro', 'analise_documental', 'analise_gestor', 'manifestacao_tecnica', 'analise_financeira', 'analise_juridica', 'decisao', 'formalizacao', 'assinatura', 'publicacao', 'atualizacao_contrato', 'encerramento')),
	CONSTRAINT "change_workflow_steps_position_check" CHECK ("contracts"."change_workflow_steps"."position" > 0),
	CONSTRAINT "change_workflow_steps_due_check" CHECK ("contracts"."change_workflow_steps"."due_days" is null or "contracts"."change_workflow_steps"."due_days" > 0)
);
--> statement-breakpoint
CREATE TABLE "contracts"."change_workflow_templates" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"track" text NOT NULL,
	"name" text NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "change_workflow_templates_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "change_workflow_templates_track_check" CHECK ("contracts"."change_workflow_templates"."track" in ('aditivo', 'apostilamento', 'reajuste', 'repactuacao', 'reequilibrio', 'registro'))
);
--> statement-breakpoint
CREATE TABLE "contracts"."contract_change_lines" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"change_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"nature" text NOT NULL,
	"direction" text,
	"contract_item_id" uuid,
	"new_item_description" text,
	"new_item_unit" text,
	"quantity_delta" numeric(18, 4),
	"unit_price_after" numeric(18, 4),
	"reference_unit_price" numeric(18, 4),
	"original_discount_pct" numeric(9, 4),
	"term_ends_after" date,
	"clause_reference" text,
	"text_before" text,
	"text_after" text,
	"description" text,
	"effects_on" date,
	"requested_amount" numeric(18, 2),
	"analyzed_amount" numeric(18, 2),
	"approved_amount" numeric(18, 2),
	"approved_quantity_delta" numeric(18, 4),
	"approved_unit_price" numeric(18, 4),
	"approved_term_ends" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "contract_change_lines_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "contract_change_lines_position_key" UNIQUE("change_id","position"),
	CONSTRAINT "contract_change_lines_position_check" CHECK ("contracts"."contract_change_lines"."position" > 0),
	CONSTRAINT "contract_change_lines_nature_check" CHECK ("contracts"."contract_change_lines"."nature" in ('quantitativa', 'qualitativa', 'prazo', 'preco', 'valor', 'clausula', 'cadastral')),
	CONSTRAINT "contract_change_lines_direction_check" CHECK ("contracts"."contract_change_lines"."direction" is null or "contracts"."contract_change_lines"."direction" in ('acrescimo', 'supressao')),
	CONSTRAINT "contract_change_lines_term_check" CHECK ("contracts"."contract_change_lines"."nature" <> 'prazo' or "contracts"."contract_change_lines"."term_ends_after" is not null),
	CONSTRAINT "contract_change_lines_price_check" CHECK ("contracts"."contract_change_lines"."nature" <> 'preco' or ("contracts"."contract_change_lines"."contract_item_id" is not null and "contracts"."contract_change_lines"."unit_price_after" is not null and "contracts"."contract_change_lines"."unit_price_after" >= 0)),
	CONSTRAINT "contract_change_lines_quantity_check" CHECK ("contracts"."contract_change_lines"."nature" not in ('quantitativa', 'qualitativa')
        or "contracts"."contract_change_lines"."quantity_delta" is null
        or ("contracts"."contract_change_lines"."contract_item_id" is not null or ("contracts"."contract_change_lines"."new_item_description" is not null and "contracts"."contract_change_lines"."new_item_unit" is not null and "contracts"."contract_change_lines"."unit_price_after" is not null))),
	CONSTRAINT "contract_change_lines_sign_check" CHECK (("contracts"."contract_change_lines"."direction" is null or "contracts"."contract_change_lines"."quantity_delta" is null or ("contracts"."contract_change_lines"."direction" = 'acrescimo' and "contracts"."contract_change_lines"."quantity_delta" > 0) or ("contracts"."contract_change_lines"."direction" = 'supressao' and "contracts"."contract_change_lines"."quantity_delta" < 0))
        and ("contracts"."contract_change_lines"."direction" is null or "contracts"."contract_change_lines"."approved_quantity_delta" is null or ("contracts"."contract_change_lines"."direction" = 'acrescimo' and "contracts"."contract_change_lines"."approved_quantity_delta" > 0) or ("contracts"."contract_change_lines"."direction" = 'supressao' and "contracts"."contract_change_lines"."approved_quantity_delta" < 0))),
	CONSTRAINT "contract_change_lines_value_check" CHECK ("contracts"."contract_change_lines"."nature" <> 'valor' or ("contracts"."contract_change_lines"."direction" is not null and "contracts"."contract_change_lines"."requested_amount" is not null))
);
--> statement-breakpoint
CREATE TABLE "contracts"."contract_change_steps" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"change_id" uuid NOT NULL,
	"step_code" text,
	"action" text NOT NULL,
	"opinion_kind" text,
	"from_status" text,
	"to_status" text,
	"assigned_role_code" text,
	"assigned_membership_id" uuid,
	"due_on" date,
	"text" text NOT NULL,
	"document_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "contract_change_steps_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "contract_change_steps_code_check" CHECK ("contracts"."contract_change_steps"."step_code" is null or "contracts"."contract_change_steps"."step_code" in ('registro', 'analise_documental', 'analise_gestor', 'manifestacao_tecnica', 'analise_financeira', 'analise_juridica', 'decisao', 'formalizacao', 'assinatura', 'publicacao', 'atualizacao_contrato', 'encerramento')),
	CONSTRAINT "contract_change_steps_action_check" CHECK ("contracts"."contract_change_steps"."action" in ('encaminhamento', 'despacho', 'devolucao', 'pendencia', 'manifestacao', 'decisao', 'anexo', 'situacao')),
	CONSTRAINT "contract_change_steps_opinion_check" CHECK (("contracts"."contract_change_steps"."action" = 'manifestacao') = ("contracts"."contract_change_steps"."opinion_kind" is not null)
        and ("contracts"."contract_change_steps"."opinion_kind" is null or "contracts"."contract_change_steps"."opinion_kind" in ('documental', 'gestor', 'tecnica', 'financeira', 'juridica'))),
	CONSTRAINT "contract_change_steps_text_check" CHECK (length(trim("contracts"."contract_change_steps"."text")) >= 3)
);
--> statement-breakpoint
CREATE TABLE "contracts"."contract_change_types" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"track" text NOT NULL,
	"default_instrument" text NOT NULL,
	"legal_regimes" text[],
	"legal_basis_hint" text,
	"description" text,
	"is_system" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "contract_change_types_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "contract_change_types_tenant_code_key" UNIQUE("tenant_id","code"),
	CONSTRAINT "contract_change_types_code_format" CHECK ("contracts"."contract_change_types"."code" ~ '^[a-z0-9_]{2,60}$'),
	CONSTRAINT "contract_change_types_track_check" CHECK ("contracts"."contract_change_types"."track" in ('aditivo', 'apostilamento', 'reajuste', 'repactuacao', 'reequilibrio', 'registro')),
	CONSTRAINT "contract_change_types_instrument_check" CHECK ("contracts"."contract_change_types"."default_instrument" in ('termo_aditivo', 'apostila', 'registro'))
);
--> statement-breakpoint
CREATE TABLE "contracts"."contract_changes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"number" integer DEFAULT 0 NOT NULL,
	"year" integer DEFAULT 0 NOT NULL,
	"change_type_id" uuid NOT NULL,
	"track" text NOT NULL,
	"origin" text,
	"initiative" text DEFAULT 'administracao' NOT NULL,
	"legal_basis" text,
	"description" text NOT NULL,
	"justification" text NOT NULL,
	"facts" text,
	"events_start_on" date,
	"events_end_on" date,
	"requested_on" date NOT NULL,
	"analyzed_on" date,
	"authorized_on" date,
	"effects_start_on" date,
	"org_unit_id" uuid,
	"planned_instrument" text NOT NULL,
	"instrument_choice_reason" text,
	"instrument_id" uuid,
	"limit_scope" text DEFAULT 'padrao' NOT NULL,
	"limit_override_reason" text,
	"limit_override_by" uuid,
	"workflow_template_id" uuid,
	"current_step" text,
	"step_due_on" date,
	"requested_amount" numeric(18, 2),
	"analyzed_amount" numeric(18, 2),
	"approved_amount" numeric(18, 2),
	"decision" text,
	"decision_basis" text,
	"decided_at" timestamp with time zone,
	"decided_by" uuid,
	"status" text DEFAULT 'solicitada' NOT NULL,
	"status_reason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "contract_changes_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "contract_changes_number_key" UNIQUE("contract_id","year","number"),
	CONSTRAINT "contract_changes_track_check" CHECK ("contracts"."contract_changes"."track" in ('aditivo', 'apostilamento', 'reajuste', 'repactuacao', 'reequilibrio', 'registro')),
	CONSTRAINT "contract_changes_origin_check" CHECK ("contracts"."contract_changes"."origin" is null or "contracts"."contract_changes"."origin" in ('unilateral', 'acordo')),
	CONSTRAINT "contract_changes_initiative_check" CHECK ("contracts"."contract_changes"."initiative" in ('administracao', 'contratada')),
	CONSTRAINT "contract_changes_status_check" CHECK ("contracts"."contract_changes"."status" in ('solicitada', 'em_instrucao', 'aguardando_documentos', 'aguardando_decisao', 'deferida', 'deferida_parcialmente', 'indeferida', 'em_formalizacao', 'formalizada', 'encerrada', 'cancelada')),
	CONSTRAINT "contract_changes_instrument_kind_check" CHECK ("contracts"."contract_changes"."planned_instrument" in ('termo_aditivo', 'apostila', 'registro')),
	CONSTRAINT "contract_changes_limit_scope_check" CHECK ("contracts"."contract_changes"."limit_scope" in ('padrao', 'reforma_edificio_equipamento')),
	CONSTRAINT "contract_changes_step_check" CHECK ("contracts"."contract_changes"."current_step" is null or "contracts"."contract_changes"."current_step" in ('registro', 'analise_documental', 'analise_gestor', 'manifestacao_tecnica', 'analise_financeira', 'analise_juridica', 'decisao', 'formalizacao', 'assinatura', 'publicacao', 'atualizacao_contrato', 'encerramento')),
	CONSTRAINT "contract_changes_decision_check" CHECK ("contracts"."contract_changes"."decision" is null or "contracts"."contract_changes"."decision" in ('deferido', 'deferido_parcialmente', 'indeferido')),
	CONSTRAINT "contract_changes_decided_check" CHECK ("contracts"."contract_changes"."status" not in ('deferida', 'deferida_parcialmente', 'indeferida', 'em_formalizacao', 'formalizada')
        or ("contracts"."contract_changes"."decision" is not null and "contracts"."contract_changes"."decided_at" is not null and "contracts"."contract_changes"."decided_by" is not null
          and "contracts"."contract_changes"."decision_basis" is not null)),
	CONSTRAINT "contract_changes_decision_status_check" CHECK ("contracts"."contract_changes"."decision" is null
        or ("contracts"."contract_changes"."decision" = 'indeferido' and "contracts"."contract_changes"."status" in ('indeferida', 'encerrada'))
        or ("contracts"."contract_changes"."decision" <> 'indeferido' and "contracts"."contract_changes"."status" in ('deferida', 'deferida_parcialmente', 'em_formalizacao', 'formalizada', 'encerrada', 'cancelada'))),
	CONSTRAINT "contract_changes_override_check" CHECK (("contracts"."contract_changes"."limit_override_reason" is null) = ("contracts"."contract_changes"."limit_override_by" is null)),
	CONSTRAINT "contract_changes_events_period_check" CHECK ("contracts"."contract_changes"."events_end_on" is null or "contracts"."contract_changes"."events_start_on" is null or "contracts"."contract_changes"."events_end_on" >= "contracts"."contract_changes"."events_start_on"),
	CONSTRAINT "contract_changes_cancel_check" CHECK ("contracts"."contract_changes"."status" <> 'cancelada' or "contracts"."contract_changes"."status_reason" is not null),
	CONSTRAINT "contract_changes_texts_check" CHECK (length(trim("contracts"."contract_changes"."description")) > 0 and length(trim("contracts"."contract_changes"."justification")) > 0)
);
--> statement-breakpoint
CREATE TABLE "contracts"."contract_instruments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"number" integer DEFAULT 0 NOT NULL,
	"summary" text,
	"legal_basis" text,
	"signed_on" date,
	"effects_start_on" date NOT NULL,
	"publication_required" boolean DEFAULT true NOT NULL,
	"published_on" date,
	"publication_reference" text,
	"signed_document_id" uuid,
	"publication_document_id" uuid,
	"status" text DEFAULT 'rascunho' NOT NULL,
	"status_reason" text,
	"formalized_at" timestamp with time zone,
	"formalized_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "contract_instruments_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "contract_instruments_number_key" UNIQUE("contract_id","kind","number"),
	CONSTRAINT "contract_instruments_kind_check" CHECK ("contracts"."contract_instruments"."kind" in ('termo_aditivo', 'apostila', 'registro')),
	CONSTRAINT "contract_instruments_status_check" CHECK ("contracts"."contract_instruments"."status" in ('rascunho', 'formalizado', 'cancelado')),
	CONSTRAINT "contract_instruments_formalized_check" CHECK ("contracts"."contract_instruments"."status" <> 'formalizado' or ("contracts"."contract_instruments"."formalized_at" is not null and "contracts"."contract_instruments"."formalized_by" is not null
        and "contracts"."contract_instruments"."signed_on" is not null and ("contracts"."contract_instruments"."kind" = 'registro' or "contracts"."contract_instruments"."signed_document_id" is not null))),
	CONSTRAINT "contract_instruments_published_check" CHECK ("contracts"."contract_instruments"."published_on" is null or ("contracts"."contract_instruments"."signed_on" is not null and "contracts"."contract_instruments"."published_on" >= "contracts"."contract_instruments"."signed_on")),
	CONSTRAINT "contract_instruments_cancel_check" CHECK ("contracts"."contract_instruments"."status" <> 'cancelado' or "contracts"."contract_instruments"."status_reason" is not null)
);
--> statement-breakpoint
CREATE TABLE "contracts"."contract_item_entries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"contract_item_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"quantity_delta" numeric(18, 4) DEFAULT '0' NOT NULL,
	"unit_price" numeric(18, 4),
	"effective_on" date NOT NULL,
	"instrument_id" uuid,
	"change_line_id" uuid,
	"corrects_entry_id" uuid,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "contract_item_entries_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "contract_item_entries_kind_check" CHECK ("contracts"."contract_item_entries"."kind" in ('original', 'acrescimo', 'supressao', 'preco', 'item_novo', 'correcao')),
	CONSTRAINT "contract_item_entries_values_check" CHECK (("contracts"."contract_item_entries"."kind" in ('original', 'item_novo') and "contracts"."contract_item_entries"."unit_price" is not null and "contracts"."contract_item_entries"."quantity_delta" >= 0)
        or ("contracts"."contract_item_entries"."kind" = 'acrescimo' and "contracts"."contract_item_entries"."quantity_delta" > 0)
        or ("contracts"."contract_item_entries"."kind" = 'supressao' and "contracts"."contract_item_entries"."quantity_delta" < 0)
        or ("contracts"."contract_item_entries"."kind" = 'preco' and "contracts"."contract_item_entries"."unit_price" is not null and "contracts"."contract_item_entries"."quantity_delta" = 0)
        or ("contracts"."contract_item_entries"."kind" = 'correcao' and "contracts"."contract_item_entries"."corrects_entry_id" is not null and "contracts"."contract_item_entries"."reason" is not null)),
	CONSTRAINT "contract_item_entries_price_check" CHECK ("contracts"."contract_item_entries"."unit_price" is null or "contracts"."contract_item_entries"."unit_price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "contracts"."contract_term_entries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"starts_on" date,
	"ends_on" date NOT NULL,
	"effective_on" date NOT NULL,
	"instrument_id" uuid,
	"change_line_id" uuid,
	"corrects_entry_id" uuid,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "contract_term_entries_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "contract_term_entries_kind_check" CHECK ("contracts"."contract_term_entries"."kind" in ('original', 'prorrogacao', 'prorrogacao_automatica', 'reducao', 'correcao')),
	CONSTRAINT "contract_term_entries_original_check" CHECK (("contracts"."contract_term_entries"."kind" = 'original') = ("contracts"."contract_term_entries"."starts_on" is not null)),
	CONSTRAINT "contract_term_entries_source_check" CHECK ("contracts"."contract_term_entries"."kind" = 'original' or ("contracts"."contract_term_entries"."kind" = 'correcao' and "contracts"."contract_term_entries"."corrects_entry_id" is not null and "contracts"."contract_term_entries"."reason" is not null)
        or ("contracts"."contract_term_entries"."kind" not in ('original', 'correcao') and "contracts"."contract_term_entries"."instrument_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "contracts"."cost_sheet_lines" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"module" text NOT NULL,
	"component" text NOT NULL,
	"kind" text NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"percentage" numeric(9, 4),
	"base_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "cost_sheet_lines_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "cost_sheet_lines_position_key" UNIQUE("version_id","position"),
	CONSTRAINT "cost_sheet_lines_kind_check" CHECK ("contracts"."cost_sheet_lines"."kind" in ('salario', 'beneficio', 'encargo', 'insumo', 'custo_indireto', 'lucro', 'tributo', 'outro')),
	CONSTRAINT "cost_sheet_lines_position_check" CHECK ("contracts"."cost_sheet_lines"."position" > 0),
	CONSTRAINT "cost_sheet_lines_amount_check" CHECK ("contracts"."cost_sheet_lines"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "contracts"."cost_sheet_versions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"sheet_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"kind" text NOT NULL,
	"change_id" uuid,
	"reference_date" date NOT NULL,
	"agreement_valid_from" date,
	"agreement_valid_to" date,
	"notes" text,
	"file_id" uuid,
	"status" text DEFAULT 'rascunho' NOT NULL,
	"status_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "cost_sheet_versions_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "cost_sheet_versions_number_key" UNIQUE("sheet_id","version"),
	CONSTRAINT "cost_sheet_versions_kind_check" CHECK ("contracts"."cost_sheet_versions"."kind" in ('original', 'proposta', 'analisada', 'aprovada')),
	CONSTRAINT "cost_sheet_versions_status_check" CHECK ("contracts"."cost_sheet_versions"."status" in ('rascunho', 'fechada')),
	CONSTRAINT "cost_sheet_versions_version_check" CHECK ("contracts"."cost_sheet_versions"."version" > 0),
	CONSTRAINT "cost_sheet_versions_agreement_check" CHECK ("contracts"."cost_sheet_versions"."agreement_valid_to" is null or "contracts"."cost_sheet_versions"."agreement_valid_from" is null or "contracts"."cost_sheet_versions"."agreement_valid_to" >= "contracts"."cost_sheet_versions"."agreement_valid_from"),
	CONSTRAINT "cost_sheet_versions_change_check" CHECK ("contracts"."cost_sheet_versions"."kind" = 'original' or "contracts"."cost_sheet_versions"."change_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "contracts"."cost_sheets" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"category" text NOT NULL,
	"cbo_code" text,
	"positions" numeric(10, 2) NOT NULL,
	"workload" text,
	"collective_agreement" text,
	"agreement_registration" text,
	"base_month" integer,
	"contract_item_id" uuid,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "cost_sheets_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "cost_sheets_positions_check" CHECK ("contracts"."cost_sheets"."positions" > 0),
	CONSTRAINT "cost_sheets_base_month_check" CHECK ("contracts"."cost_sheets"."base_month" is null or "contracts"."cost_sheets"."base_month" between 1 and 12)
);
--> statement-breakpoint
CREATE TABLE "contracts"."price_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"change_id" uuid NOT NULL,
	"method" text NOT NULL,
	"index_id" uuid,
	"base_date" date,
	"period_start_month" date,
	"period_end_month" date,
	"right_acquired_on" date,
	"factor" numeric(18, 8),
	"percentage" numeric(12, 6),
	"base_amount" numeric(18, 2),
	"adjustment_amount" numeric(18, 2),
	"previous_value" numeric(18, 2),
	"updated_value" numeric(18, 2),
	"effects_on" date,
	"memory" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"memory_document_id" uuid,
	"calculated_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "price_adjustments_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "price_adjustments_change_key" UNIQUE("change_id"),
	CONSTRAINT "price_adjustments_method_check" CHECK ("contracts"."price_adjustments"."method" in ('indice', 'planilha', 'manual')),
	CONSTRAINT "price_adjustments_index_check" CHECK ("contracts"."price_adjustments"."method" <> 'indice' or "contracts"."price_adjustments"."index_id" is not null),
	CONSTRAINT "price_adjustments_period_check" CHECK ("contracts"."price_adjustments"."period_end_month" is null or "contracts"."price_adjustments"."period_start_month" is null or "contracts"."price_adjustments"."period_end_month" >= "contracts"."price_adjustments"."period_start_month"),
	CONSTRAINT "price_adjustments_factor_check" CHECK ("contracts"."price_adjustments"."factor" is null or "contracts"."price_adjustments"."factor" > 0)
);
--> statement-breakpoint
CREATE TABLE "contracts"."retroactive_differences" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"instrument_id" uuid NOT NULL,
	"change_line_id" uuid NOT NULL,
	"measurement_valuation_id" uuid NOT NULL,
	"measurement_id" uuid NOT NULL,
	"measurement_item_id" uuid NOT NULL,
	"contract_item_id" uuid NOT NULL,
	"quantity" numeric(18, 4) NOT NULL,
	"previous_unit_price" numeric(18, 4) NOT NULL,
	"new_unit_price" numeric(18, 4) NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"effective_on" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "retroactive_differences_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "retroactive_differences_key" UNIQUE("instrument_id","change_line_id","measurement_valuation_id")
);
--> statement-breakpoint
ALTER TABLE "contracts"."contract_documents" DROP CONSTRAINT "contract_documents_kind_check";--> statement-breakpoint
ALTER TABLE "contracts"."contract_events" DROP CONSTRAINT "contract_events_type_check";--> statement-breakpoint
ALTER TABLE "contracts"."contract_items" DROP CONSTRAINT "contract_items_executed_check";--> statement-breakpoint
ALTER TABLE "contracts"."contract_items" DROP CONSTRAINT "contract_items_quantity_check";--> statement-breakpoint
ALTER TABLE "contracts"."contract_value_entries" DROP CONSTRAINT "contract_value_entries_kind_check";--> statement-breakpoint
ALTER TABLE "contracts"."contract_value_entries" DROP CONSTRAINT "contract_value_entries_sign_check";--> statement-breakpoint
ALTER TABLE "contracts"."record_sequences" DROP CONSTRAINT "record_sequences_kind_check";--> statement-breakpoint
ALTER TABLE "contracts"."contract_documents" ADD COLUMN "stage" text;--> statement-breakpoint
ALTER TABLE "contracts"."contract_documents" ADD COLUMN "change_id" uuid;--> statement-breakpoint
ALTER TABLE "contracts"."contract_value_entries" ADD COLUMN "change_line_id" uuid;--> statement-breakpoint
ALTER TABLE "contracts"."contract_value_entries" ADD COLUMN "reverses_entry_id" uuid;--> statement-breakpoint
ALTER TABLE "contracts"."adjustment_index_values" ADD CONSTRAINT "adjustment_index_values_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."adjustment_index_values" ADD CONSTRAINT "adjustment_index_values_index_fk" FOREIGN KEY ("tenant_id","index_id") REFERENCES "contracts"."adjustment_indices"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."adjustment_index_values" ADD CONSTRAINT "adjustment_index_values_file_fk" FOREIGN KEY ("tenant_id","file_id") REFERENCES "core"."files"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."adjustment_index_values" ADD CONSTRAINT "adjustment_index_values_supersedes_fk" FOREIGN KEY ("tenant_id","supersedes_id") REFERENCES "contracts"."adjustment_index_values"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."adjustment_indices" ADD CONSTRAINT "adjustment_indices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."change_limit_rules" ADD CONSTRAINT "change_limit_rules_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."change_workflow_steps" ADD CONSTRAINT "change_workflow_steps_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."change_workflow_steps" ADD CONSTRAINT "change_workflow_steps_template_fk" FOREIGN KEY ("tenant_id","template_id") REFERENCES "contracts"."change_workflow_templates"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."change_workflow_templates" ADD CONSTRAINT "change_workflow_templates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_change_lines" ADD CONSTRAINT "contract_change_lines_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_change_lines" ADD CONSTRAINT "contract_change_lines_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_change_lines" ADD CONSTRAINT "contract_change_lines_change_fk" FOREIGN KEY ("tenant_id","change_id") REFERENCES "contracts"."contract_changes"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_change_lines" ADD CONSTRAINT "contract_change_lines_item_fk" FOREIGN KEY ("tenant_id","contract_item_id") REFERENCES "contracts"."contract_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_change_steps" ADD CONSTRAINT "contract_change_steps_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_change_steps" ADD CONSTRAINT "contract_change_steps_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_change_steps" ADD CONSTRAINT "contract_change_steps_change_fk" FOREIGN KEY ("tenant_id","change_id") REFERENCES "contracts"."contract_changes"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_change_steps" ADD CONSTRAINT "contract_change_steps_membership_fk" FOREIGN KEY ("tenant_id","assigned_membership_id") REFERENCES "core"."memberships"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_change_steps" ADD CONSTRAINT "contract_change_steps_document_fk" FOREIGN KEY ("tenant_id","document_id") REFERENCES "contracts"."contract_documents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_change_types" ADD CONSTRAINT "contract_change_types_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_changes" ADD CONSTRAINT "contract_changes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_changes" ADD CONSTRAINT "contract_changes_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_changes" ADD CONSTRAINT "contract_changes_type_fk" FOREIGN KEY ("tenant_id","change_type_id") REFERENCES "contracts"."contract_change_types"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_changes" ADD CONSTRAINT "contract_changes_instrument_fk" FOREIGN KEY ("tenant_id","instrument_id") REFERENCES "contracts"."contract_instruments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_changes" ADD CONSTRAINT "contract_changes_org_unit_fk" FOREIGN KEY ("tenant_id","org_unit_id") REFERENCES "core"."organizational_units"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_changes" ADD CONSTRAINT "contract_changes_workflow_fk" FOREIGN KEY ("tenant_id","workflow_template_id") REFERENCES "contracts"."change_workflow_templates"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_instruments" ADD CONSTRAINT "contract_instruments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_instruments" ADD CONSTRAINT "contract_instruments_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_instruments" ADD CONSTRAINT "contract_instruments_signed_document_fk" FOREIGN KEY ("tenant_id","signed_document_id") REFERENCES "contracts"."contract_documents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_instruments" ADD CONSTRAINT "contract_instruments_publication_document_fk" FOREIGN KEY ("tenant_id","publication_document_id") REFERENCES "contracts"."contract_documents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_item_entries" ADD CONSTRAINT "contract_item_entries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_item_entries" ADD CONSTRAINT "contract_item_entries_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_item_entries" ADD CONSTRAINT "contract_item_entries_item_fk" FOREIGN KEY ("tenant_id","contract_item_id") REFERENCES "contracts"."contract_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_item_entries" ADD CONSTRAINT "contract_item_entries_instrument_fk" FOREIGN KEY ("tenant_id","instrument_id") REFERENCES "contracts"."contract_instruments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_item_entries" ADD CONSTRAINT "contract_item_entries_line_fk" FOREIGN KEY ("tenant_id","change_line_id") REFERENCES "contracts"."contract_change_lines"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_item_entries" ADD CONSTRAINT "contract_item_entries_corrects_fk" FOREIGN KEY ("tenant_id","corrects_entry_id") REFERENCES "contracts"."contract_item_entries"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_term_entries" ADD CONSTRAINT "contract_term_entries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_term_entries" ADD CONSTRAINT "contract_term_entries_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_term_entries" ADD CONSTRAINT "contract_term_entries_instrument_fk" FOREIGN KEY ("tenant_id","instrument_id") REFERENCES "contracts"."contract_instruments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_term_entries" ADD CONSTRAINT "contract_term_entries_line_fk" FOREIGN KEY ("tenant_id","change_line_id") REFERENCES "contracts"."contract_change_lines"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_term_entries" ADD CONSTRAINT "contract_term_entries_corrects_fk" FOREIGN KEY ("tenant_id","corrects_entry_id") REFERENCES "contracts"."contract_term_entries"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."cost_sheet_lines" ADD CONSTRAINT "cost_sheet_lines_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."cost_sheet_lines" ADD CONSTRAINT "cost_sheet_lines_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."cost_sheet_lines" ADD CONSTRAINT "cost_sheet_lines_version_fk" FOREIGN KEY ("tenant_id","version_id") REFERENCES "contracts"."cost_sheet_versions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."cost_sheet_versions" ADD CONSTRAINT "cost_sheet_versions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."cost_sheet_versions" ADD CONSTRAINT "cost_sheet_versions_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."cost_sheet_versions" ADD CONSTRAINT "cost_sheet_versions_sheet_fk" FOREIGN KEY ("tenant_id","sheet_id") REFERENCES "contracts"."cost_sheets"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."cost_sheet_versions" ADD CONSTRAINT "cost_sheet_versions_change_fk" FOREIGN KEY ("tenant_id","change_id") REFERENCES "contracts"."contract_changes"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."cost_sheet_versions" ADD CONSTRAINT "cost_sheet_versions_file_fk" FOREIGN KEY ("tenant_id","file_id") REFERENCES "core"."files"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."cost_sheets" ADD CONSTRAINT "cost_sheets_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."cost_sheets" ADD CONSTRAINT "cost_sheets_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."cost_sheets" ADD CONSTRAINT "cost_sheets_item_fk" FOREIGN KEY ("tenant_id","contract_item_id") REFERENCES "contracts"."contract_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_adjustments" ADD CONSTRAINT "price_adjustments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_adjustments" ADD CONSTRAINT "price_adjustments_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_adjustments" ADD CONSTRAINT "price_adjustments_change_fk" FOREIGN KEY ("tenant_id","change_id") REFERENCES "contracts"."contract_changes"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_adjustments" ADD CONSTRAINT "price_adjustments_index_fk" FOREIGN KEY ("tenant_id","index_id") REFERENCES "contracts"."adjustment_indices"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_adjustments" ADD CONSTRAINT "price_adjustments_memory_document_fk" FOREIGN KEY ("tenant_id","memory_document_id") REFERENCES "contracts"."contract_documents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."retroactive_differences" ADD CONSTRAINT "retroactive_differences_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."retroactive_differences" ADD CONSTRAINT "retroactive_differences_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."retroactive_differences" ADD CONSTRAINT "retroactive_differences_instrument_fk" FOREIGN KEY ("tenant_id","instrument_id") REFERENCES "contracts"."contract_instruments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."retroactive_differences" ADD CONSTRAINT "retroactive_differences_line_fk" FOREIGN KEY ("tenant_id","change_line_id") REFERENCES "contracts"."contract_change_lines"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."retroactive_differences" ADD CONSTRAINT "retroactive_differences_valuation_fk" FOREIGN KEY ("tenant_id","measurement_valuation_id") REFERENCES "contracts"."measurement_valuations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."retroactive_differences" ADD CONSTRAINT "retroactive_differences_measurement_fk" FOREIGN KEY ("tenant_id","measurement_id") REFERENCES "contracts"."contract_measurements"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."retroactive_differences" ADD CONSTRAINT "retroactive_differences_measurement_item_fk" FOREIGN KEY ("tenant_id","measurement_item_id") REFERENCES "contracts"."measurement_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."retroactive_differences" ADD CONSTRAINT "retroactive_differences_item_fk" FOREIGN KEY ("tenant_id","contract_item_id") REFERENCES "contracts"."contract_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "adjustment_index_values_supersedes_key" ON "contracts"."adjustment_index_values" USING btree ("supersedes_id") WHERE "contracts"."adjustment_index_values"."supersedes_id" is not null;--> statement-breakpoint
CREATE INDEX "adjustment_index_values_month_idx" ON "contracts"."adjustment_index_values" USING btree ("tenant_id","index_id","reference_month");--> statement-breakpoint
CREATE UNIQUE INDEX "change_workflow_templates_default_key" ON "contracts"."change_workflow_templates" USING btree ("tenant_id","track") WHERE "contracts"."change_workflow_templates"."is_default";--> statement-breakpoint
CREATE INDEX "contract_change_lines_change_idx" ON "contracts"."contract_change_lines" USING btree ("tenant_id","change_id");--> statement-breakpoint
CREATE INDEX "contract_change_lines_item_idx" ON "contracts"."contract_change_lines" USING btree ("tenant_id","contract_item_id");--> statement-breakpoint
CREATE INDEX "contract_change_steps_change_idx" ON "contracts"."contract_change_steps" USING btree ("tenant_id","change_id","created_at");--> statement-breakpoint
CREATE INDEX "contract_changes_contract_idx" ON "contracts"."contract_changes" USING btree ("tenant_id","contract_id");--> statement-breakpoint
CREATE INDEX "contract_changes_status_idx" ON "contracts"."contract_changes" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "contract_changes_instrument_idx" ON "contracts"."contract_changes" USING btree ("tenant_id","instrument_id");--> statement-breakpoint
CREATE INDEX "contract_instruments_contract_idx" ON "contracts"."contract_instruments" USING btree ("tenant_id","contract_id");--> statement-breakpoint
CREATE UNIQUE INDEX "contract_item_entries_original_key" ON "contracts"."contract_item_entries" USING btree ("contract_item_id") WHERE "contracts"."contract_item_entries"."kind" in ('original', 'item_novo');--> statement-breakpoint
CREATE INDEX "contract_item_entries_item_idx" ON "contracts"."contract_item_entries" USING btree ("tenant_id","contract_item_id","effective_on");--> statement-breakpoint
CREATE INDEX "contract_item_entries_contract_idx" ON "contracts"."contract_item_entries" USING btree ("tenant_id","contract_id");--> statement-breakpoint
CREATE UNIQUE INDEX "contract_term_entries_original_key" ON "contracts"."contract_term_entries" USING btree ("contract_id") WHERE "contracts"."contract_term_entries"."kind" = 'original';--> statement-breakpoint
CREATE INDEX "contract_term_entries_contract_idx" ON "contracts"."contract_term_entries" USING btree ("tenant_id","contract_id","created_at");--> statement-breakpoint
CREATE INDEX "cost_sheet_lines_version_idx" ON "contracts"."cost_sheet_lines" USING btree ("tenant_id","version_id");--> statement-breakpoint
CREATE INDEX "cost_sheet_versions_sheet_idx" ON "contracts"."cost_sheet_versions" USING btree ("tenant_id","sheet_id");--> statement-breakpoint
CREATE INDEX "cost_sheets_contract_idx" ON "contracts"."cost_sheets" USING btree ("tenant_id","contract_id");--> statement-breakpoint
CREATE INDEX "retroactive_differences_contract_idx" ON "contracts"."retroactive_differences" USING btree ("tenant_id","contract_id");--> statement-breakpoint
ALTER TABLE "contracts"."contract_value_entries" ADD CONSTRAINT "contract_value_entries_reverses_fk" FOREIGN KEY ("tenant_id","reverses_entry_id") REFERENCES "contracts"."contract_value_entries"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contract_documents_change_idx" ON "contracts"."contract_documents" USING btree ("tenant_id","change_id") WHERE "contracts"."contract_documents"."change_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "contract_value_entries_reverses_key" ON "contracts"."contract_value_entries" USING btree ("reverses_entry_id") WHERE "contracts"."contract_value_entries"."reverses_entry_id" is not null;--> statement-breakpoint
ALTER TABLE "contracts"."contract_items" DROP COLUMN "remaining_quantity";--> statement-breakpoint
ALTER TABLE "contracts"."contract_items" DROP COLUMN "executed_quantity";--> statement-breakpoint
ALTER TABLE "contracts"."contract_documents" ADD CONSTRAINT "contract_documents_stage_check" CHECK ("contracts"."contract_documents"."stage" is null or "contracts"."contract_documents"."stage" in ('minuta', 'em_analise', 'aprovado', 'assinado', 'publicado'));--> statement-breakpoint
ALTER TABLE "contracts"."contract_documents" ADD CONSTRAINT "contract_documents_kind_check" CHECK ("contracts"."contract_documents"."kind" in ('contrato_assinado', 'edital', 'termo_referencia', 'estudo_tecnico_preliminar', 'documento_formalizacao_demanda', 'proposta_comercial', 'planilha_custos', 'parecer_juridico', 'nota_empenho', 'publicacao', 'portaria_designacao', 'ordem_servico', 'solicitacao_alteracao', 'justificativa', 'parecer_tecnico', 'manifestacao_financeira', 'memoria_calculo', 'autorizacao', 'decisao', 'termo_aditivo', 'apostila', 'convencao_coletiva', 'outro'));--> statement-breakpoint
ALTER TABLE "contracts"."contract_events" ADD CONSTRAINT "contract_events_type_check" CHECK ("contracts"."contract_events"."type" in ('created', 'updated', 'approved', 'signed', 'published', 'validity_started', 'designation_added', 'designation_replaced', 'designation_revoked', 'document_added', 'document_replaced', 'document_cancelled', 'item_changed', 'value_entry', 'classification_changed', 'status_changed', 'suspended', 'resumed', 'closed', 'terminated', 'cancelled', 'note', 'inspection_plan_approved', 'inspection_scheduled', 'inspection_completed', 'inspection_cancelled', 'occurrence_registered', 'occurrence_closed', 'communication_sent', 'corrective_action_registered', 'measurement_registered', 'measurement_attested', 'inspection_report_issued', 'commitment_registered', 'commitment_moved', 'invoice_registered', 'invoice_attested', 'invoice_rejected', 'liquidation_registered', 'liquidation_reversed', 'payment_registered', 'payment_reversed', 'glosa_proposed', 'glosa_decided', 'glosa_reversed', 'change_requested', 'change_forwarded', 'change_returned', 'change_opinion', 'change_decided', 'change_cancelled', 'instrument_formalized', 'instrument_published', 'term_changed', 'price_changed', 'ledger_corrected'));--> statement-breakpoint
ALTER TABLE "contracts"."contract_items" ADD CONSTRAINT "contract_items_quantity_check" CHECK ("contracts"."contract_items"."quantity" >= 0);--> statement-breakpoint
ALTER TABLE "contracts"."contract_value_entries" ADD CONSTRAINT "contract_value_entries_kind_check" CHECK ("contracts"."contract_value_entries"."kind" in ('original', 'acrescimo', 'supressao', 'reajuste', 'repactuacao', 'revisao', 'outro', 'estorno'));--> statement-breakpoint
ALTER TABLE "contracts"."contract_value_entries" ADD CONSTRAINT "contract_value_entries_sign_check" CHECK (("contracts"."contract_value_entries"."kind" = 'original' and "contracts"."contract_value_entries"."amount" >= 0)
        or ("contracts"."contract_value_entries"."kind" = 'acrescimo' and "contracts"."contract_value_entries"."amount" > 0)
        or ("contracts"."contract_value_entries"."kind" = 'supressao' and "contracts"."contract_value_entries"."amount" < 0)
        or "contracts"."contract_value_entries"."kind" in ('reajuste', 'repactuacao', 'revisao', 'outro')
        or ("contracts"."contract_value_entries"."kind" = 'estorno' and "contracts"."contract_value_entries"."reverses_entry_id" is not null));--> statement-breakpoint
ALTER TABLE "contracts"."record_sequences" ADD CONSTRAINT "record_sequences_kind_check" CHECK ("contracts"."record_sequences"."kind" in ('inspection', 'occurrence', 'communication', 'measurement', 'glosa', 'change', 'termo_aditivo', 'apostila', 'registro'));--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Fase 07: alterações contratuais. Vigência, quantidades e preços dos itens e valor do contrato
-- só mudam por livros somente de inserção. As colunas contracts.ends_on, contract_items.quantity
-- e contract_items.unit_price passam a ser cópias mantidas pelos gatilhos desses livros, que
-- ligam a marca contracts.ledger_write durante a própria atualização. A formalização grava todos
-- os lançamentos de um instrumento numa função só (contracts.formalize_instrument), com o
-- contrato travado.
-- Ordem: chaves que dependem das tabelas novas, funções e gatilhos, visões, cargas (antes do
-- RLS forçado), RLS, privilégios e permissões.
-- ---------------------------------------------------------------------------
ALTER TABLE "contracts"."contract_documents" ADD CONSTRAINT "contract_documents_change_fk"
  FOREIGN KEY ("tenant_id","change_id") REFERENCES "contracts"."contract_changes"("tenant_id","id");
--> statement-breakpoint
ALTER TABLE "contracts"."contract_value_entries" ADD CONSTRAINT "contract_value_entries_change_line_fk"
  FOREIGN KEY ("tenant_id","change_line_id") REFERENCES "contracts"."contract_change_lines"("tenant_id","id");
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Marca de escrita pelos livros
-- ---------------------------------------------------------------------------
CREATE FUNCTION contracts.ledger_writing() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('contracts.ledger_write', true), '') = 'on'
$$;
--> statement-breakpoint
-- Depois da aprovação, início e fim da vigência só mudam pelo livro de vigência.
CREATE FUNCTION contracts.guard_contract_term() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'draft'
     AND (NEW.starts_on IS DISTINCT FROM OLD.starts_on OR NEW.ends_on IS DISTINCT FROM OLD.ends_on)
     AND NOT contracts.ledger_writing() THEN
    RAISE EXCEPTION 'depois da aprovação a vigência do contrato só muda pelo livro de vigência (termo aditivo ou registro)'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contracts_term_locked';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER guard_contract_term BEFORE UPDATE OF starts_on, ends_on ON contracts.contracts
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_contract_term();
--> statement-breakpoint
-- Depois da aprovação, itens só entram e quantidade e preço só mudam pelo livro dos itens.
CREATE FUNCTION contracts.guard_contract_item_ledger() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  st text;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.quantity IS NOT DISTINCT FROM OLD.quantity
     AND NEW.unit_price IS NOT DISTINCT FROM OLD.unit_price THEN
    RETURN NEW;
  END IF;
  SELECT status INTO st FROM contracts.contracts WHERE tenant_id = NEW.tenant_id AND id = NEW.contract_id;
  IF st IS DISTINCT FROM 'draft' AND NOT contracts.ledger_writing() THEN
    RAISE EXCEPTION 'depois da aprovação, itens, quantidades e preços só mudam por termo aditivo ou apostilamento formalizado'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_items_ledger_locked';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER guard_contract_item_ledger BEFORE INSERT OR UPDATE OF quantity, unit_price ON contracts.contract_items
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_contract_item_ledger();
--> statement-breakpoint
-- Na aprovação, os livros de vigência e dos itens recebem os lançamentos originais (o de valores
-- já recebe o seu em track_contract_status).
CREATE FUNCTION contracts.open_contract_ledgers() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status NOT IN ('draft', 'cancelled')
     AND (TG_OP = 'INSERT' OR OLD.status = 'draft') THEN
    INSERT INTO contracts.contract_term_entries
      (tenant_id, contract_id, kind, starts_on, ends_on, effective_on, reason, created_by)
    VALUES (NEW.tenant_id, NEW.id, 'original', NEW.starts_on, NEW.ends_on,
      coalesce(NEW.signed_on, NEW.starts_on), 'Vigência originalmente contratada',
      coalesce(NEW.approved_by, NEW.updated_by, NEW.created_by))
    ON CONFLICT DO NOTHING;
    INSERT INTO contracts.contract_item_entries
      (tenant_id, contract_id, contract_item_id, kind, quantity_delta, unit_price, effective_on,
       reason, created_by)
    SELECT ci.tenant_id, ci.contract_id, ci.id, 'original', ci.quantity, ci.unit_price,
      NEW.starts_on, 'Quantidade e preço originalmente contratados',
      coalesce(NEW.approved_by, NEW.updated_by, NEW.created_by)
    FROM contracts.contract_items ci
    WHERE ci.tenant_id = NEW.tenant_id AND ci.contract_id = NEW.id
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER open_contract_ledgers AFTER INSERT OR UPDATE OF status ON contracts.contracts
  FOR EACH ROW EXECUTE FUNCTION contracts.open_contract_ledgers();
--> statement-breakpoint
-- Item incluído no contrato já aprovado (só pela formalização) ganha o lançamento original dele
-- quando o livro do contrato já existe: a formalização grava o seu próprio (item_novo).
-- ---------------------------------------------------------------------------
-- Preço vigente numa data
-- ---------------------------------------------------------------------------
CREATE FUNCTION contracts.item_price_on(p_tenant uuid, p_item uuid, p_on date) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT coalesce(
    (SELECT e.unit_price FROM contracts.contract_item_entries e
     WHERE e.tenant_id = p_tenant AND e.contract_item_id = p_item AND e.unit_price IS NOT NULL
       AND e.effective_on <= p_on
     ORDER BY e.effective_on DESC, e.created_at DESC, e.id DESC LIMIT 1),
    -- data anterior ao primeiro lançamento: vale o preço original
    (SELECT e.unit_price FROM contracts.contract_item_entries e
     WHERE e.tenant_id = p_tenant AND e.contract_item_id = p_item AND e.unit_price IS NOT NULL
     ORDER BY e.effective_on, e.created_at, e.id LIMIT 1),
    (SELECT ci.unit_price FROM contracts.contract_items ci
     WHERE ci.tenant_id = p_tenant AND ci.id = p_item))
$$;
--> statement-breakpoint
-- Quantidade executada de um item com período (ou emissão da nota) antes da data: base do
-- reajuste, que só incide sobre o que falta executar.
CREATE FUNCTION contracts.item_executed_before(p_tenant uuid, p_item uuid, p_on date) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT coalesce((
    SELECT sum(v.accepted_quantity) FROM contracts.measurement_valuations v
    JOIN contracts.contract_measurements m ON m.tenant_id = v.tenant_id AND m.id = v.measurement_id
    WHERE v.tenant_id = p_tenant AND v.contract_item_id = p_item AND m.period_end < p_on), 0)
  + coalesce((
    SELECT sum(ii.quantity) FROM contracts.invoice_items ii
    JOIN contracts.invoices i ON i.tenant_id = ii.tenant_id AND i.id = ii.invoice_id
    WHERE ii.tenant_id = p_tenant AND ii.contract_item_id = p_item AND i.status = 'atestada'
      AND coalesce(i.period_end, i.issued_on) < p_on
      AND NOT EXISTS (SELECT 1 FROM contracts.invoice_measurements l
                      WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id)), 0)
$$;
--> statement-breakpoint
-- A valoração da medição usa o preço vigente no fim do período medido (e não o do dia do atesto).
CREATE OR REPLACE FUNCTION contracts.fill_measurement_valuation() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  src record;
  price numeric;
BEGIN
  SELECT m.contract_id, m.status, m.period_end, mi.measurement_id, mi.contract_item_id,
         mi.accepted_quantity
    INTO src
  FROM contracts.measurement_items mi
  JOIN contracts.contract_measurements m ON m.tenant_id = mi.tenant_id AND m.id = mi.measurement_id
  JOIN contracts.contract_items ci ON ci.tenant_id = mi.tenant_id AND ci.id = mi.contract_item_id
  WHERE mi.tenant_id = NEW.tenant_id AND mi.id = NEW.measurement_item_id;
  IF src IS NULL OR src.status <> 'atestada' THEN
    RAISE EXCEPTION 'só item de medição atestada, ligado a item do contrato, é valorado'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'measurement_valuations_source';
  END IF;
  price := contracts.item_price_on(NEW.tenant_id, src.contract_item_id, src.period_end);
  NEW.contract_id := src.contract_id;
  NEW.measurement_id := src.measurement_id;
  NEW.contract_item_id := src.contract_item_id;
  NEW.accepted_quantity := src.accepted_quantity;
  NEW.unit_price := price;
  NEW.amount := round(src.accepted_quantity * price, 2);
  RETURN NEW;
END
$$;
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Livro de vigência
-- ---------------------------------------------------------------------------
CREATE FUNCTION contracts.before_term_entry() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  latest uuid;
BEGIN
  PERFORM 1 FROM contracts.contracts WHERE tenant_id = NEW.tenant_id AND id = NEW.contract_id FOR UPDATE;
  IF NEW.kind NOT IN ('original', 'correcao') AND NOT contracts.ledger_writing() THEN
    RAISE EXCEPTION 'prorrogação e redução de vigência só entram pela formalização do instrumento'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_term_entries_formalization';
  END IF;
  IF NEW.kind <> 'original' AND NOT EXISTS (
    SELECT 1 FROM contracts.contract_term_entries
    WHERE tenant_id = NEW.tenant_id AND contract_id = NEW.contract_id AND kind = 'original') THEN
    RAISE EXCEPTION 'o contrato ainda não foi aprovado: não há vigência original registrada'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_term_entries_not_open';
  END IF;
  IF NEW.kind = 'correcao' THEN
    SELECT id INTO latest FROM contracts.contract_term_entries
    WHERE tenant_id = NEW.tenant_id AND contract_id = NEW.contract_id
    ORDER BY created_at DESC, id DESC LIMIT 1;
    IF latest IS DISTINCT FROM NEW.corrects_entry_id THEN
      RAISE EXCEPTION 'só o lançamento de vigência mais recente pode ser corrigido'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_term_entries_correction';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE FUNCTION contracts.after_term_entry() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  previous text;
BEGIN
  IF NEW.kind = 'original' THEN
    RETURN NULL;
  END IF;
  previous := coalesce(current_setting('contracts.ledger_write', true), '');
  PERFORM set_config('contracts.ledger_write', 'on', true);
  UPDATE contracts.contracts SET ends_on = NEW.ends_on, updated_by = coalesce(NEW.created_by, updated_by)
  WHERE tenant_id = NEW.tenant_id AND id = NEW.contract_id;
  PERFORM set_config('contracts.ledger_write', previous, true);
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER before_term_entry BEFORE INSERT ON contracts.contract_term_entries
  FOR EACH ROW EXECUTE FUNCTION contracts.before_term_entry();
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT ON contracts.contract_term_entries
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('instrument_id:contract_instruments', 'change_line_id:contract_change_lines', 'corrects_entry_id:contract_term_entries');
--> statement-breakpoint
CREATE TRIGGER after_term_entry AFTER INSERT ON contracts.contract_term_entries
  FOR EACH ROW EXECUTE FUNCTION contracts.after_term_entry();
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Livro dos itens
-- ---------------------------------------------------------------------------
CREATE FUNCTION contracts.before_item_entry() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM contracts.contract_items WHERE tenant_id = NEW.tenant_id AND id = NEW.contract_item_id FOR UPDATE;
  IF NEW.kind NOT IN ('original', 'correcao') AND NOT contracts.ledger_writing() THEN
    RAISE EXCEPTION 'acréscimo, supressão, preço e item novo só entram pela formalização do instrumento'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_item_entries_formalization';
  END IF;
  IF NEW.kind NOT IN ('original', 'item_novo', 'correcao') AND NEW.instrument_id IS NULL THEN
    RAISE EXCEPTION 'lançamento de item precisa do instrumento que o formaliza'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_item_entries_instrument';
  END IF;
  IF NEW.kind = 'item_novo' AND NEW.instrument_id IS NULL THEN
    RAISE EXCEPTION 'item novo precisa do instrumento que o formaliza'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_item_entries_instrument';
  END IF;
  IF NEW.kind NOT IN ('original', 'item_novo') AND NOT EXISTS (
    SELECT 1 FROM contracts.contract_item_entries
    WHERE tenant_id = NEW.tenant_id AND contract_item_id = NEW.contract_item_id
      AND kind IN ('original', 'item_novo')) THEN
    RAISE EXCEPTION 'o item ainda não tem lançamento original (contrato não aprovado)'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_item_entries_not_open';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
-- Quantidade do item = soma do livro; preço = o do lançamento de data de efeito mais recente.
-- A quantidade nunca fica abaixo da já executada.
CREATE FUNCTION contracts.after_item_entry() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  previous text;
  executed numeric;
  new_quantity numeric;
BEGIN
  IF NEW.kind IN ('original', 'item_novo') THEN
    RETURN NULL;
  END IF;
  SELECT coalesce(sum(quantity_delta), 0) INTO new_quantity
  FROM contracts.contract_item_entries
  WHERE tenant_id = NEW.tenant_id AND contract_item_id = NEW.contract_item_id;
  SELECT x.executed_quantity INTO executed FROM contracts.contract_item_execution x
  WHERE x.tenant_id = NEW.tenant_id AND x.contract_item_id = NEW.contract_item_id;
  IF new_quantity < 0 OR new_quantity < coalesce(executed, 0) THEN
    PERFORM contracts.raise_limit('contract_item_entries_below_executed',
      format('a quantidade do item ficaria em %s, abaixo da já executada (%s)', new_quantity, coalesce(executed, 0)));
  END IF;
  previous := coalesce(current_setting('contracts.ledger_write', true), '');
  PERFORM set_config('contracts.ledger_write', 'on', true);
  UPDATE contracts.contract_items
  SET quantity = new_quantity,
      unit_price = contracts.item_price_on(NEW.tenant_id, NEW.contract_item_id, 'infinity'::date),
      updated_by = coalesce(NEW.created_by, updated_by)
  WHERE tenant_id = NEW.tenant_id AND id = NEW.contract_item_id;
  PERFORM set_config('contracts.ledger_write', previous, true);
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER before_item_entry BEFORE INSERT ON contracts.contract_item_entries
  FOR EACH ROW EXECUTE FUNCTION contracts.before_item_entry();
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT ON contracts.contract_item_entries
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('contract_item_id:contract_items', 'instrument_id:contract_instruments', 'change_line_id:contract_change_lines', 'corrects_entry_id:contract_item_entries');
--> statement-breakpoint
CREATE TRIGGER after_item_entry AFTER INSERT ON contracts.contract_item_entries
  FOR EACH ROW EXECUTE FUNCTION contracts.after_item_entry();
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Livro de valores: origem obrigatória e estorno exato
-- ---------------------------------------------------------------------------
CREATE FUNCTION contracts.before_value_entry() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  target record;
BEGIN
  IF NEW.kind = 'estorno' THEN
    SELECT kind, amount, contract_id INTO target FROM contracts.contract_value_entries
    WHERE tenant_id = NEW.tenant_id AND id = NEW.reverses_entry_id;
    IF target IS NULL OR target.contract_id <> NEW.contract_id THEN
      RAISE EXCEPTION 'o lançamento estornado precisa ser do mesmo contrato'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_value_entries_reversal';
    END IF;
    IF target.kind IN ('original', 'estorno') THEN
      RAISE EXCEPTION 'o valor original e os estornos não são estornados'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_value_entries_reversal';
    END IF;
    NEW.amount := -target.amount;
  ELSIF NEW.kind <> 'original' AND NEW.source_type IS NULL THEN
    RAISE EXCEPTION 'lançamento de valor precisa da origem (instrumento que o formaliza)'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_value_entries_source_required';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER before_value_entry BEFORE INSERT ON contracts.contract_value_entries
  FOR EACH ROW EXECUTE FUNCTION contracts.before_value_entry();
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT ON contracts.contract_value_entries
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('change_line_id:contract_change_lines');
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Procedimentos de alteração
-- ---------------------------------------------------------------------------
-- Trilha copiada do tipo; tipo, trilha e contrato não mudam depois.
CREATE FUNCTION contracts.fill_change_track() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  type_track text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.change_type_id IS DISTINCT FROM OLD.change_type_id OR NEW.track IS DISTINCT FROM OLD.track THEN
      RAISE EXCEPTION 'o tipo do procedimento não muda; cancele e registre outro'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_changes_type_locked';
    END IF;
    RETURN NEW;
  END IF;
  SELECT track INTO type_track FROM contracts.contract_change_types
  WHERE tenant_id = NEW.tenant_id AND id = NEW.change_type_id AND active;
  IF type_track IS NULL THEN
    RAISE EXCEPTION 'tipo de alteração inexistente ou inativo'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_changes_type_inactive';
  END IF;
  NEW.track := type_track;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER fill_change_track BEFORE INSERT OR UPDATE ON contracts.contract_changes
  FOR EACH ROW EXECUTE FUNCTION contracts.fill_change_track();
--> statement-breakpoint
CREATE TRIGGER assign_record_number BEFORE INSERT ON contracts.contract_changes
  FOR EACH ROW EXECUTE FUNCTION contracts.assign_record_number('change');
--> statement-breakpoint
ALTER TABLE contracts.contract_changes ADD CONSTRAINT contract_changes_number_check CHECK (number > 0 AND year BETWEEN 2000 AND 2200);
--> statement-breakpoint
CREATE TRIGGER guard_record_number BEFORE UPDATE ON contracts.contract_changes
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_record_number();
--> statement-breakpoint
CREATE TRIGGER guard_status_transition BEFORE UPDATE OF status ON contracts.contract_changes
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_status_transition(
    'solicitada>em_instrucao', 'solicitada>aguardando_documentos', 'solicitada>aguardando_decisao', 'solicitada>cancelada',
    'em_instrucao>aguardando_documentos', 'em_instrucao>aguardando_decisao', 'em_instrucao>cancelada',
    'aguardando_documentos>em_instrucao', 'aguardando_documentos>aguardando_decisao', 'aguardando_documentos>cancelada',
    'aguardando_decisao>em_instrucao', 'aguardando_decisao>aguardando_documentos',
    'aguardando_decisao>deferida', 'aguardando_decisao>deferida_parcialmente', 'aguardando_decisao>indeferida',
    'aguardando_decisao>cancelada',
    'deferida>em_formalizacao', 'deferida>formalizada', 'deferida>cancelada',
    'deferida_parcialmente>em_formalizacao', 'deferida_parcialmente>formalizada', 'deferida_parcialmente>cancelada',
    'em_formalizacao>formalizada', 'em_formalizacao>cancelada',
    'indeferida>encerrada', 'formalizada>encerrada');
--> statement-breakpoint
-- Depois da decisão, o pedido não muda; só a ligação com o instrumento e a etapa do fluxo.
CREATE TRIGGER guard_frozen_columns BEFORE UPDATE ON contracts.contract_changes
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_frozen_columns(
    'solicitada,em_instrucao,aguardando_documentos,aguardando_decisao',
    'instrument_id', 'current_step', 'step_due_on', 'authorized_on', 'effects_start_on');
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT OR UPDATE ON contracts.contract_changes
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('instrument_id:contract_instruments');
--> statement-breakpoint
-- O instrumento ligado ao procedimento ainda não pode estar formalizado nem cancelado.
CREATE FUNCTION contracts.guard_change_instrument() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  inst record;
BEGIN
  IF NEW.instrument_id IS NULL OR NEW.instrument_id IS NOT DISTINCT FROM (CASE WHEN TG_OP = 'UPDATE' THEN OLD.instrument_id END) THEN
    RETURN NEW;
  END IF;
  IF NEW.status IN ('indeferida', 'cancelada', 'encerrada', 'formalizada') THEN
    RAISE EXCEPTION 'procedimento %: não recebe instrumento', NEW.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_changes_instrument_state';
  END IF;
  SELECT kind, status INTO inst FROM contracts.contract_instruments
  WHERE tenant_id = NEW.tenant_id AND id = NEW.instrument_id;
  IF inst.status <> 'rascunho' THEN
    RAISE EXCEPTION 'o instrumento já foi formalizado ou cancelado'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_changes_instrument_state';
  END IF;
  IF inst.kind <> NEW.planned_instrument THEN
    RAISE EXCEPTION 'o procedimento prevê %, e o instrumento é %', NEW.planned_instrument, inst.kind
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_changes_instrument_kind';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER guard_change_instrument BEFORE INSERT OR UPDATE OF instrument_id ON contracts.contract_changes
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_change_instrument();
--> statement-breakpoint
-- Alterações (linhas) só mudam enquanto o pedido está aberto.
CREATE TRIGGER guard_parent_open BEFORE INSERT OR UPDATE OR DELETE ON contracts.contract_change_lines
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_parent_open('contract_changes', 'change_id', 'solicitada,em_instrucao,aguardando_documentos,aguardando_decisao');
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT OR UPDATE ON contracts.contract_change_lines
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('change_id:contract_changes', 'contract_item_id:contract_items');
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT ON contracts.contract_change_steps
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('change_id:contract_changes', 'document_id:contract_documents');
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT OR UPDATE OF change_id ON contracts.contract_documents
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('change_id:contract_changes');
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Instrumentos
-- ---------------------------------------------------------------------------
-- Numeração por contrato e tipo (1º termo aditivo, 2ª apostila), sem ano.
CREATE FUNCTION contracts.assign_instrument_number() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  next_value integer;
BEGIN
  INSERT INTO contracts.record_sequences AS rs (tenant_id, contract_id, kind, year, last_value)
  VALUES (NEW.tenant_id, NEW.contract_id, NEW.kind, 0, 1)
  ON CONFLICT (contract_id, kind, year) DO UPDATE SET last_value = rs.last_value + 1
  RETURNING last_value INTO next_value;
  NEW.number := next_value;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER assign_instrument_number BEFORE INSERT ON contracts.contract_instruments
  FOR EACH ROW EXECUTE FUNCTION contracts.assign_instrument_number();
--> statement-breakpoint
ALTER TABLE contracts.contract_instruments ADD CONSTRAINT contract_instruments_number_check CHECK (number > 0);
--> statement-breakpoint
CREATE FUNCTION contracts.guard_instrument_identity() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.number IS DISTINCT FROM OLD.number OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.contract_id IS DISTINCT FROM OLD.contract_id THEN
    RAISE EXCEPTION 'número, tipo e contrato do instrumento não mudam'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_instruments_identity_locked';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER guard_instrument_identity BEFORE UPDATE ON contracts.contract_instruments
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_instrument_identity();
--> statement-breakpoint
CREATE TRIGGER guard_status_transition BEFORE UPDATE OF status ON contracts.contract_instruments
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_status_transition('rascunho>formalizado', 'rascunho>cancelado');
--> statement-breakpoint
-- Formalizado, só a publicação ainda é registrada.
CREATE TRIGGER guard_frozen_columns BEFORE UPDATE ON contracts.contract_instruments
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_frozen_columns(
    'rascunho', 'published_on', 'publication_reference', 'publication_document_id');
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT OR UPDATE ON contracts.contract_instruments
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('signed_document_id:contract_documents', 'publication_document_id:contract_documents');
--> statement-breakpoint
-- O status "formalizado" só vem da função de formalização (que grava os livros).
CREATE FUNCTION contracts.guard_instrument_formalization() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'formalizado' AND OLD.status <> 'formalizado' AND NOT contracts.ledger_writing() THEN
    RAISE EXCEPTION 'o instrumento só é formalizado pela função de formalização'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_instruments_formalization';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER guard_instrument_formalization BEFORE UPDATE OF status ON contracts.contract_instruments
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_instrument_formalization();
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Formalização: grava, numa transação e com o contrato travado, os lançamentos de vigência, de
-- itens e de valor de todas as alterações aprovadas ligadas ao instrumento.
-- Valor aplicado de cada linha: no deferimento integral vale o aprovado ou, sem ele, o pedido;
-- no deferimento parcial, só o aprovado.
-- ---------------------------------------------------------------------------
CREATE FUNCTION contracts.value_kind_for_track(p_track text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_track WHEN 'reajuste' THEN 'reajuste' WHEN 'repactuacao' THEN 'repactuacao' ELSE 'revisao' END
$$;
--> statement-breakpoint
CREATE FUNCTION contracts.formalize_instrument(p_instrument uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  inst record;
  ch record;
  ln record;
  val record;
  actor uuid := core.current_user_id();
  contract_status text;
  current_end date;
  eff date;
  v_qty numeric;
  v_price numeric;
  v_term date;
  v_amount numeric;
  old_price numeric;
  new_price numeric;
  remaining numeric;
  item_id uuid;
  label text;
  n_changes integer := 0;
  n_values integer := 0;
  n_terms integer := 0;
  n_items integer := 0;
  retro_total numeric := 0;
  olds jsonb;
BEGIN
  SELECT * INTO inst FROM contracts.contract_instruments WHERE id = p_instrument FOR UPDATE;
  IF inst IS NULL THEN
    RAISE EXCEPTION 'instrumento não encontrado'
      USING ERRCODE = 'no_data_found', CONSTRAINT = 'contract_instruments_not_found';
  END IF;
  IF inst.status <> 'rascunho' THEN
    RAISE EXCEPTION 'o instrumento já está %', inst.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_instruments_state';
  END IF;
  SELECT status, ends_on INTO contract_status, current_end FROM contracts.contracts
  WHERE tenant_id = inst.tenant_id AND id = inst.contract_id FOR UPDATE;
  IF contract_status NOT IN ('active', 'suspended') THEN
    RAISE EXCEPTION 'só contrato vigente ou suspenso recebe alterações (situação: %)', contract_status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_instruments_contract_state';
  END IF;
  IF inst.signed_on IS NULL OR (inst.kind <> 'registro' AND inst.signed_document_id IS NULL) THEN
    RAISE EXCEPTION 'informe a data de assinatura e anexe o documento assinado antes de formalizar'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_instruments_signature';
  END IF;
  label := CASE inst.kind WHEN 'termo_aditivo' THEN inst.number || 'º termo aditivo'
    WHEN 'apostila' THEN inst.number || 'ª apostila' ELSE 'registro ' || inst.number END;

  PERFORM set_config('contracts.ledger_write', 'on', true);
  FOR ch IN
    SELECT * FROM contracts.contract_changes
    WHERE tenant_id = inst.tenant_id AND instrument_id = inst.id
    ORDER BY year, number FOR UPDATE
  LOOP
    IF ch.status NOT IN ('deferida', 'deferida_parcialmente', 'em_formalizacao') THEN
      RAISE EXCEPTION 'o procedimento %/% está "%": só procedimento deferido é formalizado', ch.number, ch.year, ch.status
        USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_instruments_change_state';
    END IF;
    n_changes := n_changes + 1;
    FOR ln IN
      SELECT * FROM contracts.contract_change_lines
      WHERE tenant_id = ch.tenant_id AND change_id = ch.id ORDER BY position
    LOOP
      eff := coalesce(ln.effects_on, ch.effects_start_on, inst.effects_start_on);
      IF ch.decision = 'deferido' THEN
        v_qty := coalesce(ln.approved_quantity_delta, ln.quantity_delta);
        v_price := coalesce(ln.approved_unit_price, ln.unit_price_after);
        v_term := coalesce(ln.approved_term_ends, ln.term_ends_after);
        v_amount := coalesce(ln.approved_amount, ln.requested_amount);
      ELSE
        v_qty := ln.approved_quantity_delta;
        v_price := ln.approved_unit_price;
        v_term := ln.approved_term_ends;
        v_amount := ln.approved_amount;
      END IF;

      IF ln.nature = 'prazo' AND v_term IS NOT NULL AND v_term <> current_end THEN
        INSERT INTO contracts.contract_term_entries
          (tenant_id, contract_id, kind, ends_on, effective_on, instrument_id, change_line_id, reason, created_by)
        VALUES (inst.tenant_id, inst.contract_id,
          CASE WHEN ch.track = 'registro' THEN 'prorrogacao_automatica'
               WHEN v_term > current_end THEN 'prorrogacao' ELSE 'reducao' END,
          v_term, eff, inst.id, ln.id, coalesce(ln.description, ch.description), actor);
        current_end := v_term;
        n_terms := n_terms + 1;

      ELSIF ln.nature IN ('quantitativa', 'qualitativa') AND coalesce(v_qty, 0) <> 0 THEN
        IF ln.contract_item_id IS NULL THEN
          IF v_qty < 0 THEN
            RAISE EXCEPTION 'item novo não pode ter supressão'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_change_lines_new_item';
          END IF;
          v_price := coalesce(v_price, ln.unit_price_after);
          INSERT INTO contracts.contract_items
            (tenant_id, contract_id, position, description, unit, quantity, unit_price, created_by, updated_by)
          SELECT inst.tenant_id, inst.contract_id, coalesce(max(position), 0) + 1,
            ln.new_item_description, ln.new_item_unit, v_qty, v_price, actor, actor
          FROM contracts.contract_items WHERE tenant_id = inst.tenant_id AND contract_id = inst.contract_id
          RETURNING id INTO item_id;
          INSERT INTO contracts.contract_item_entries
            (tenant_id, contract_id, contract_item_id, kind, quantity_delta, unit_price, effective_on,
             instrument_id, change_line_id, reason, created_by)
          VALUES (inst.tenant_id, inst.contract_id, item_id, 'item_novo', v_qty, v_price, eff,
            inst.id, ln.id, coalesce(ln.description, ch.description), actor);
        ELSE
          item_id := ln.contract_item_id;
          v_price := contracts.item_price_on(inst.tenant_id, item_id, eff);
          INSERT INTO contracts.contract_item_entries
            (tenant_id, contract_id, contract_item_id, kind, quantity_delta, effective_on,
             instrument_id, change_line_id, reason, created_by)
          VALUES (inst.tenant_id, inst.contract_id, item_id,
            CASE WHEN v_qty > 0 THEN 'acrescimo' ELSE 'supressao' END, v_qty, eff,
            inst.id, ln.id, coalesce(ln.description, ch.description), actor);
        END IF;
        n_items := n_items + 1;
        v_amount := round(v_qty * v_price, 2);
        IF v_amount <> 0 THEN
          INSERT INTO contracts.contract_value_entries
            (tenant_id, contract_id, kind, amount, effective_on, description, source_type, source_id,
             change_line_id, created_by)
          VALUES (inst.tenant_id, inst.contract_id,
            CASE WHEN v_amount > 0 THEN 'acrescimo' ELSE 'supressao' END, v_amount, eff,
            format('%s: %s', label, coalesce(ln.description, ch.description)),
            'contract_instrument', inst.id, ln.id, actor);
          n_values := n_values + 1;
        END IF;

      ELSIF ln.nature = 'preco' AND v_price IS NOT NULL THEN
        item_id := ln.contract_item_id;
        old_price := contracts.item_price_on(inst.tenant_id, item_id, eff);
        IF v_price <> old_price THEN
          -- preços usados nas medições já valoradas a partir da data dos efeitos, antes do novo
          SELECT coalesce(jsonb_agg(jsonb_build_object('id', v.id,
              'price', contracts.item_price_on(v.tenant_id, item_id, m.period_end))), '[]'::jsonb)
            INTO olds
          FROM contracts.measurement_valuations v
          JOIN contracts.contract_measurements m ON m.tenant_id = v.tenant_id AND m.id = v.measurement_id
          WHERE v.tenant_id = inst.tenant_id AND v.contract_item_id = item_id AND m.period_end >= eff;
          remaining := (SELECT quantity FROM contracts.contract_items WHERE tenant_id = inst.tenant_id AND id = item_id)
            - contracts.item_executed_before(inst.tenant_id, item_id, eff);
          INSERT INTO contracts.contract_item_entries
            (tenant_id, contract_id, contract_item_id, kind, quantity_delta, unit_price, effective_on,
             instrument_id, change_line_id, reason, created_by)
          VALUES (inst.tenant_id, inst.contract_id, item_id, 'preco', 0, v_price, eff,
            inst.id, ln.id, coalesce(ln.description, ch.description), actor);
          n_items := n_items + 1;
          FOR val IN
            SELECT v.*, m.period_end, (o ->> 'price')::numeric AS previous_price
            FROM jsonb_array_elements(olds) o
            JOIN contracts.measurement_valuations v ON v.tenant_id = inst.tenant_id AND v.id = (o ->> 'id')::uuid
            JOIN contracts.contract_measurements m ON m.tenant_id = v.tenant_id AND m.id = v.measurement_id
          LOOP
            new_price := contracts.item_price_on(inst.tenant_id, item_id, val.period_end);
            IF new_price <> val.previous_price AND val.accepted_quantity <> 0 THEN
              INSERT INTO contracts.retroactive_differences
                (tenant_id, contract_id, instrument_id, change_line_id, measurement_valuation_id,
                 measurement_id, measurement_item_id, contract_item_id, quantity, previous_unit_price,
                 new_unit_price, amount, effective_on, created_by)
              VALUES (inst.tenant_id, inst.contract_id, inst.id, ln.id, val.id, val.measurement_id,
                val.measurement_item_id, item_id, val.accepted_quantity, val.previous_price, new_price,
                round(val.accepted_quantity * (new_price - val.previous_price), 2), eff, actor);
              retro_total := retro_total + round(val.accepted_quantity * (new_price - val.previous_price), 2);
            END IF;
          END LOOP;
          v_amount := round(greatest(remaining, 0) * (v_price - old_price), 2);
          IF v_amount <> 0 THEN
            INSERT INTO contracts.contract_value_entries
              (tenant_id, contract_id, kind, amount, effective_on, description, source_type, source_id,
               change_line_id, created_by)
            VALUES (inst.tenant_id, inst.contract_id, contracts.value_kind_for_track(ch.track), v_amount, eff,
              format('%s: %s', label, coalesce(ln.description, ch.description)),
              'contract_instrument', inst.id, ln.id, actor);
            n_values := n_values + 1;
          END IF;
        END IF;

      ELSIF ln.nature = 'valor' AND coalesce(v_amount, 0) <> 0 THEN
        INSERT INTO contracts.contract_value_entries
          (tenant_id, contract_id, kind, amount, effective_on, description, source_type, source_id,
           change_line_id, created_by)
        VALUES (inst.tenant_id, inst.contract_id,
          CASE WHEN ch.track = 'aditivo' THEN ln.direction ELSE contracts.value_kind_for_track(ch.track) END,
          CASE WHEN ln.direction = 'supressao' THEN -abs(v_amount) ELSE abs(v_amount) END, eff,
          format('%s: %s', label, coalesce(ln.description, ch.description)),
          'contract_instrument', inst.id, ln.id, actor);
        n_values := n_values + 1;
      END IF;
    END LOOP;

    UPDATE contracts.contract_changes
    SET status = 'formalizada', effects_start_on = coalesce(effects_start_on, inst.effects_start_on),
        updated_by = actor
    WHERE tenant_id = ch.tenant_id AND id = ch.id;
  END LOOP;

  IF n_changes = 0 THEN
    RAISE EXCEPTION 'o instrumento não tem procedimento deferido ligado'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_instruments_empty';
  END IF;

  UPDATE contracts.contract_instruments
  SET status = 'formalizado', formalized_at = now(), formalized_by = actor, updated_by = actor
  WHERE id = inst.id;
  PERFORM set_config('contracts.ledger_write', 'off', true);

  RETURN jsonb_build_object('changes', n_changes, 'valueEntries', n_values, 'termEntries', n_terms,
    'itemEntries', n_items, 'retroactiveAmount', retro_total::text);
END
$$;
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Índices, reajustes e planilhas
-- ---------------------------------------------------------------------------
CREATE TRIGGER guard_same_contract BEFORE INSERT OR UPDATE ON contracts.price_adjustments
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('change_id:contract_changes', 'memory_document_id:contract_documents');
--> statement-breakpoint
CREATE TRIGGER guard_parent_open BEFORE INSERT OR UPDATE OR DELETE ON contracts.price_adjustments
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_parent_open('contract_changes', 'change_id', 'solicitada,em_instrucao,aguardando_documentos,aguardando_decisao');
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT OR UPDATE ON contracts.cost_sheet_versions
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('sheet_id:cost_sheets', 'change_id:contract_changes');
--> statement-breakpoint
CREATE TRIGGER guard_status_transition BEFORE UPDATE OF status ON contracts.cost_sheet_versions
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_status_transition('rascunho>fechada');
--> statement-breakpoint
CREATE TRIGGER guard_frozen_columns BEFORE UPDATE ON contracts.cost_sheet_versions
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_frozen_columns('rascunho');
--> statement-breakpoint
CREATE TRIGGER guard_parent_open BEFORE INSERT OR UPDATE OR DELETE ON contracts.cost_sheet_lines
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_parent_open('cost_sheet_versions', 'version_id', 'rascunho');
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT OR UPDATE ON contracts.cost_sheet_lines
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('version_id:cost_sheet_versions');
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT OR UPDATE ON contracts.cost_sheets
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('contract_item_id:contract_items');
--> statement-breakpoint
-- Valor de índice corrigido aponta um valor do mesmo índice e mês.
CREATE FUNCTION contracts.guard_index_value() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  target record;
BEGIN
  IF NEW.supersedes_id IS NOT NULL THEN
    SELECT index_id, reference_month INTO target FROM contracts.adjustment_index_values
    WHERE tenant_id = NEW.tenant_id AND id = NEW.supersedes_id;
    IF target.index_id IS DISTINCT FROM NEW.index_id OR target.reference_month IS DISTINCT FROM NEW.reference_month THEN
      RAISE EXCEPTION 'a correção precisa ser do mesmo índice e mês do valor corrigido'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'adjustment_index_values_supersedes';
    END IF;
  ELSIF EXISTS (
    SELECT 1 FROM contracts.adjustment_index_values v
    WHERE v.tenant_id = NEW.tenant_id AND v.index_id = NEW.index_id AND v.reference_month = NEW.reference_month) THEN
    RAISE EXCEPTION 'o mês já tem valor registrado: registre uma correção apontando o valor anterior'
      USING ERRCODE = 'unique_violation', CONSTRAINT = 'adjustment_index_values_month_key';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER guard_index_value BEFORE INSERT ON contracts.adjustment_index_values
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_index_value();
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Histórico, updated_at e versão
-- ---------------------------------------------------------------------------
CREATE TRIGGER track_inspection_record AFTER INSERT OR UPDATE ON contracts.contract_changes
  FOR EACH ROW EXECUTE FUNCTION contracts.track_inspection_record();
--> statement-breakpoint
CREATE TRIGGER track_inspection_record AFTER INSERT OR UPDATE ON contracts.contract_change_lines
  FOR EACH ROW EXECUTE FUNCTION contracts.track_inspection_record();
--> statement-breakpoint
CREATE TRIGGER track_inspection_record AFTER INSERT OR UPDATE ON contracts.contract_instruments
  FOR EACH ROW EXECUTE FUNCTION contracts.track_inspection_record();
--> statement-breakpoint
CREATE TRIGGER track_inspection_record AFTER INSERT OR UPDATE ON contracts.price_adjustments
  FOR EACH ROW EXECUTE FUNCTION contracts.track_inspection_record();
--> statement-breakpoint
CREATE TRIGGER track_inspection_record AFTER INSERT OR UPDATE ON contracts.cost_sheet_versions
  FOR EACH ROW EXECUTE FUNCTION contracts.track_inspection_record();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.contract_change_types FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.change_limit_rules FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.change_workflow_templates FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.change_workflow_steps FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.contract_changes FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.contract_change_lines FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.contract_instruments FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.adjustment_indices FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.price_adjustments FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.cost_sheets FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.cost_sheet_versions FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.cost_sheet_lines FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER bump_record_version BEFORE UPDATE ON contracts.contract_changes
  FOR EACH ROW EXECUTE FUNCTION contracts.bump_contract_version();
--> statement-breakpoint
CREATE TRIGGER bump_record_version BEFORE UPDATE ON contracts.contract_instruments
  FOR EACH ROW EXECUTE FUNCTION contracts.bump_contract_version();
--> statement-breakpoint
CREATE TRIGGER bump_record_version BEFORE UPDATE ON contracts.price_adjustments
  FOR EACH ROW EXECUTE FUNCTION contracts.bump_contract_version();
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Visões (security_invoker: o RLS das tabelas vale para quem consulta)
-- ---------------------------------------------------------------------------
-- Valores do contrato. O estorno entra na mesma coluna do lançamento estornado.
CREATE OR REPLACE VIEW contracts.contract_values WITH (security_invoker = true) AS
WITH e AS (
  SELECT e.tenant_id, e.contract_id, e.id, e.amount, coalesce(r.kind, e.kind) AS k
  FROM contracts.contract_value_entries e
  LEFT JOIN contracts.contract_value_entries r ON r.tenant_id = e.tenant_id AND r.id = e.reverses_entry_id
)
SELECT
  c.tenant_id,
  c.id AS contract_id,
  coalesce(sum(e.amount) FILTER (WHERE e.k = 'original'), c.global_value)::numeric(18, 2) AS original_value,
  coalesce(sum(e.amount) FILTER (WHERE e.k = 'acrescimo'), 0)::numeric(18, 2) AS additions,
  coalesce(sum(e.amount) FILTER (WHERE e.k = 'supressao'), 0)::numeric(18, 2) AS suppressions,
  coalesce(sum(e.amount) FILTER (WHERE e.k = 'reajuste'), 0)::numeric(18, 2) AS readjustments,
  coalesce(sum(e.amount) FILTER (WHERE e.k = 'repactuacao'), 0)::numeric(18, 2) AS repactuations,
  coalesce(sum(e.amount) FILTER (WHERE e.k IN ('revisao', 'outro')), 0)::numeric(18, 2) AS revisions,
  CASE WHEN count(e.id) = 0 THEN c.global_value ELSE sum(e.amount) END::numeric(18, 2) AS current_value,
  -- valor inicial atualizado: base dos limites de acréscimo e supressão (art. 125)
  (coalesce(sum(e.amount) FILTER (WHERE e.k IN ('original', 'reajuste', 'repactuacao')), c.global_value))::numeric(18, 2)
    AS initial_updated_value
FROM contracts.contracts c
LEFT JOIN e ON e.tenant_id = c.tenant_id AND e.contract_id = c.id
GROUP BY c.tenant_id, c.id, c.global_value;
--> statement-breakpoint
-- Percentuais acumulados de acréscimo e supressão, contados separadamente, e os limites do
-- regime jurídico do contrato configurados pelo órgão.
CREATE VIEW contracts.contract_change_limits WITH (security_invoker = true) AS
SELECT v.tenant_id, v.contract_id, c.legal_regime, v.initial_updated_value, v.additions,
  abs(v.suppressions)::numeric(18, 2) AS suppressions,
  CASE WHEN v.initial_updated_value > 0 THEN round(v.additions * 100 / v.initial_updated_value, 4) END
    AS additions_pct,
  CASE WHEN v.initial_updated_value > 0 THEN round(abs(v.suppressions) * 100 / v.initial_updated_value, 4) END
    AS suppressions_pct,
  rp.additions_pct AS standard_additions_limit, rp.suppressions_pct AS standard_suppressions_limit,
  rr.additions_pct AS renovation_additions_limit, rr.suppressions_pct AS renovation_suppressions_limit
FROM contracts.contract_values v
JOIN contracts.contracts c ON c.tenant_id = v.tenant_id AND c.id = v.contract_id
LEFT JOIN contracts.change_limit_rules rp ON rp.tenant_id = c.tenant_id AND rp.legal_regime = c.legal_regime AND rp.scope = 'padrao'
LEFT JOIN contracts.change_limit_rules rr ON rr.tenant_id = c.tenant_id AND rr.legal_regime = c.legal_regime AND rr.scope = 'reforma_edificio_equipamento';
--> statement-breakpoint
-- Vigência original, vigente e quantidade de alterações de prazo.
CREATE VIEW contracts.contract_terms WITH (security_invoker = true) AS
SELECT c.tenant_id, c.id AS contract_id,
  coalesce(o.starts_on, c.starts_on) AS original_starts_on,
  coalesce(o.ends_on, c.ends_on) AS original_ends_on,
  c.ends_on AS current_ends_on,
  (SELECT count(*) FROM contracts.contract_term_entries t
   WHERE t.tenant_id = c.tenant_id AND t.contract_id = c.id AND t.kind <> 'original')::integer AS changes,
  (SELECT max(t.created_at) FROM contracts.contract_term_entries t
   WHERE t.tenant_id = c.tenant_id AND t.contract_id = c.id AND t.kind <> 'original') AS last_change_at
FROM contracts.contracts c
LEFT JOIN contracts.contract_term_entries o ON o.tenant_id = c.tenant_id AND o.contract_id = c.id AND o.kind = 'original';
--> statement-breakpoint
-- Períodos de preço de cada item (do lançamento até a véspera do seguinte).
CREATE VIEW contracts.contract_item_price_periods WITH (security_invoker = true) AS
SELECT x.tenant_id, x.contract_id, x.contract_item_id, x.id AS entry_id, x.kind, x.unit_price,
  x.effective_on AS valid_from,
  (lead(x.effective_on) OVER w - 1) AS valid_to
FROM (
  SELECT DISTINCT ON (e.contract_item_id, e.effective_on) e.*
  FROM contracts.contract_item_entries e
  WHERE e.unit_price IS NOT NULL
  ORDER BY e.contract_item_id, e.effective_on, e.created_at DESC, e.id DESC
) x
WINDOW w AS (PARTITION BY x.contract_item_id ORDER BY x.effective_on);
--> statement-breakpoint
-- Valores vigentes de cada índice (sem os substituídos por correção).
CREATE VIEW contracts.adjustment_index_current WITH (security_invoker = true) AS
SELECT v.* FROM contracts.adjustment_index_values v
WHERE NOT EXISTS (
  SELECT 1 FROM contracts.adjustment_index_values s
  WHERE s.tenant_id = v.tenant_id AND s.supersedes_id = v.id);
--> statement-breakpoint
-- Total mensal de cada versão de planilha (por posto e para todos os postos da categoria).
CREATE VIEW contracts.cost_sheet_version_totals WITH (security_invoker = true) AS
SELECT sv.tenant_id, sv.contract_id, sv.sheet_id, sv.id AS version_id, sv.version, sv.kind, sv.status,
  coalesce(sum(l.amount), 0)::numeric(18, 2) AS monthly_per_position,
  round(coalesce(sum(l.amount), 0) * s.positions, 2)::numeric(18, 2) AS monthly_total,
  coalesce(sum(l.amount) FILTER (WHERE l.kind IN ('salario', 'beneficio', 'encargo')), 0)::numeric(18, 2) AS labor_per_position,
  coalesce(sum(l.amount) FILTER (WHERE l.kind = 'insumo'), 0)::numeric(18, 2) AS supplies_per_position
FROM contracts.cost_sheet_versions sv
JOIN contracts.cost_sheets s ON s.tenant_id = sv.tenant_id AND s.id = sv.sheet_id
LEFT JOIN contracts.cost_sheet_lines l ON l.tenant_id = sv.tenant_id AND l.version_id = sv.id
GROUP BY sv.tenant_id, sv.contract_id, sv.sheet_id, sv.id, sv.version, sv.kind, sv.status, s.positions;
--> statement-breakpoint
GRANT SELECT ON contracts.contract_change_limits, contracts.contract_terms,
  contracts.contract_item_price_periods, contracts.adjustment_index_current,
  contracts.cost_sheet_version_totals TO nexmind_app, nexmind_readonly;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION contracts.formalize_instrument(uuid), contracts.item_price_on(uuid, uuid, date),
  contracts.item_executed_before(uuid, uuid, date) TO nexmind_app;
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Cargas (antes do RLS forçado das tabelas novas)
-- ---------------------------------------------------------------------------
-- Catálogos padrão do órgão: tipos de alteração, limites, fluxos e índices (sem valores de
-- índice: nenhum número é inventado). A migração e o seed chamam a mesma função. Idempotente.
CREATE FUNCTION contracts.seed_change_defaults(p_tenant uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  tpl uuid;
  tr text;
  steps text[];
  i integer;
  role_of jsonb := '{"registro": "contracts_office", "analise_documental": "contracts_office",
    "analise_gestor": "contract_manager", "manifestacao_tecnica": "technical_inspector",
    "analise_financeira": "finance", "analise_juridica": "legal", "decisao": "competent_authority",
    "formalizacao": "contracts_office", "assinatura": "competent_authority",
    "publicacao": "contracts_office", "atualizacao_contrato": "contracts_office",
    "encerramento": "contracts_office"}';
BEGIN
  INSERT INTO contracts.contract_change_types
    (tenant_id, code, name, track, default_instrument, legal_basis_hint, is_system)
  VALUES
    (p_tenant, 'aditivo_prazo', 'Termo aditivo de prazo', 'aditivo', 'termo_aditivo', 'Lei 14.133/2021, arts. 105 a 107', true),
    (p_tenant, 'aditivo_valor', 'Termo aditivo de valor', 'aditivo', 'termo_aditivo', 'Lei 14.133/2021, arts. 124 e 125', true),
    (p_tenant, 'aditivo_prazo_valor', 'Termo aditivo de prazo e valor', 'aditivo', 'termo_aditivo', 'Lei 14.133/2021, arts. 107, 124 e 125', true),
    (p_tenant, 'alteracao_qualitativa', 'Alteração qualitativa', 'aditivo', 'termo_aditivo', 'Lei 14.133/2021, art. 124, I, a', true),
    (p_tenant, 'alteracao_quantitativa', 'Alteração quantitativa', 'aditivo', 'termo_aditivo', 'Lei 14.133/2021, art. 124, I, b, e art. 125', true),
    (p_tenant, 'acrescimo', 'Acréscimo', 'aditivo', 'termo_aditivo', 'Lei 14.133/2021, art. 125', true),
    (p_tenant, 'supressao', 'Supressão', 'aditivo', 'termo_aditivo', 'Lei 14.133/2021, art. 125', true),
    (p_tenant, 'alteracao_clausulas', 'Alteração de cláusulas', 'aditivo', 'termo_aditivo', 'Lei 14.133/2021, art. 124', true),
    (p_tenant, 'apostilamento', 'Apostilamento', 'apostilamento', 'apostila', 'Lei 14.133/2021, art. 136', true),
    (p_tenant, 'reajuste', 'Reajuste', 'reajuste', 'apostila', 'Lei 14.133/2021, arts. 25, § 7º, 92, § 3º, e 136, I', true),
    (p_tenant, 'repactuacao', 'Repactuação', 'repactuacao', 'apostila', 'Lei 14.133/2021, arts. 92, § 4º, II, 135 e 136, I', true),
    (p_tenant, 'reequilibrio', 'Reequilíbrio econômico-financeiro', 'reequilibrio', 'termo_aditivo', 'Lei 14.133/2021, arts. 124, II, d, 130, 131 e 134', true),
    (p_tenant, 'prorrogacao_escopo', 'Prorrogação automática por escopo', 'registro', 'registro', 'Lei 14.133/2021, art. 111', true),
    (p_tenant, 'outra', 'Outra alteração formalmente admitida', 'aditivo', 'termo_aditivo', NULL, true)
  ON CONFLICT (tenant_id, code) DO NOTHING;

  INSERT INTO contracts.change_limit_rules (tenant_id, legal_regime, scope, additions_pct, suppressions_pct, legal_basis)
  VALUES
    (p_tenant, 'lei_14133', 'padrao', 25, 25, 'Lei 14.133/2021, art. 125'),
    (p_tenant, 'lei_14133', 'reforma_edificio_equipamento', 50, 25, 'Lei 14.133/2021, art. 125'),
    (p_tenant, 'lei_8666', 'padrao', 25, 25, 'Lei 8.666/1993, art. 65, § 1º'),
    (p_tenant, 'lei_8666', 'reforma_edificio_equipamento', 50, 25, 'Lei 8.666/1993, art. 65, § 1º')
  ON CONFLICT DO NOTHING;

  FOREACH tr IN ARRAY ARRAY['aditivo', 'apostilamento', 'reajuste', 'repactuacao', 'reequilibrio', 'registro'] LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM contracts.change_workflow_templates
      WHERE tenant_id = p_tenant AND track = tr AND is_default);
    steps := CASE tr
      WHEN 'aditivo' THEN ARRAY['registro', 'analise_documental', 'analise_gestor', 'manifestacao_tecnica', 'analise_financeira', 'analise_juridica', 'decisao', 'formalizacao', 'assinatura', 'publicacao', 'atualizacao_contrato', 'encerramento']
      WHEN 'apostilamento' THEN ARRAY['registro', 'analise_gestor', 'analise_financeira', 'decisao', 'formalizacao', 'atualizacao_contrato', 'encerramento']
      WHEN 'reajuste' THEN ARRAY['registro', 'analise_gestor', 'analise_financeira', 'decisao', 'formalizacao', 'atualizacao_contrato', 'encerramento']
      WHEN 'repactuacao' THEN ARRAY['registro', 'analise_documental', 'analise_gestor', 'analise_financeira', 'analise_juridica', 'decisao', 'formalizacao', 'atualizacao_contrato', 'encerramento']
      WHEN 'reequilibrio' THEN ARRAY['registro', 'analise_documental', 'manifestacao_tecnica', 'analise_financeira', 'analise_juridica', 'decisao', 'formalizacao', 'assinatura', 'publicacao', 'atualizacao_contrato', 'encerramento']
      ELSE ARRAY['registro', 'analise_gestor', 'decisao', 'atualizacao_contrato', 'encerramento'] END;
    INSERT INTO contracts.change_workflow_templates (tenant_id, track, name, is_default)
    VALUES (p_tenant, tr, 'Fluxo padrão', true)
    RETURNING id INTO tpl;
    FOR i IN 1 .. array_length(steps, 1) LOOP
      INSERT INTO contracts.change_workflow_steps (tenant_id, template_id, position, step_code, role_code, due_days, required)
      VALUES (p_tenant, tpl, i, steps[i], role_of ->> steps[i],
        CASE WHEN steps[i] LIKE 'analise%' OR steps[i] LIKE 'manifestacao%' THEN 5
             WHEN steps[i] = 'decisao' THEN 10 END,
        -- manifestação técnica e jurídica ficam opcionais no aditivo: o órgão decide quando cabem
        NOT (tr = 'aditivo' AND steps[i] IN ('manifestacao_tecnica', 'analise_juridica')));
    END LOOP;
  END LOOP;

  INSERT INTO contracts.adjustment_indices (tenant_id, code, name, source, source_url, sgs_series, is_system)
  VALUES
    (p_tenant, 'ipca', 'IPCA', 'IBGE', 'https://www.ibge.gov.br/explica/inflacao.php', 433, true),
    (p_tenant, 'inpc', 'INPC', 'IBGE', 'https://www.ibge.gov.br/explica/inflacao.php', 188, true),
    (p_tenant, 'igpm', 'IGP-M', 'FGV IBRE', 'https://portalibre.fgv.br/', 189, true)
  ON CONFLICT (tenant_id, code) DO NOTHING;
END
$$;
--> statement-breakpoint
SELECT contracts.seed_change_defaults(id) FROM core.tenants;
--> statement-breakpoint
-- Contratos já aprovados ganham a vigência e os itens originais no livro.
INSERT INTO contracts.contract_term_entries (tenant_id, contract_id, kind, starts_on, ends_on, effective_on, reason, created_by)
SELECT c.tenant_id, c.id, 'original', c.starts_on, c.ends_on, coalesce(c.signed_on, c.starts_on),
  'Vigência originalmente contratada', coalesce(c.approved_by, c.created_by)
FROM contracts.contracts c
WHERE c.status NOT IN ('draft', 'cancelled')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO contracts.contract_item_entries (tenant_id, contract_id, contract_item_id, kind, quantity_delta, unit_price, effective_on, reason, created_by)
SELECT ci.tenant_id, ci.contract_id, ci.id, 'original', ci.quantity, ci.unit_price, c.starts_on,
  'Quantidade e preço originalmente contratados', coalesce(c.approved_by, c.created_by)
FROM contracts.contract_items ci
JOIN contracts.contracts c ON c.tenant_id = ci.tenant_id AND c.id = ci.contract_id
WHERE c.status NOT IN ('draft', 'cancelled')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- RLS e privilégios
-- ---------------------------------------------------------------------------
SELECT core.apply_tenant_rls('contracts.contract_change_types');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.change_limit_rules');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.change_workflow_templates');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.change_workflow_steps');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.contract_instruments');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.contract_changes');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.contract_change_lines');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.contract_change_steps');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.contract_term_entries');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.contract_item_entries');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.retroactive_differences');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.adjustment_indices');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.adjustment_index_values');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.price_adjustments');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.cost_sheets');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.cost_sheet_versions');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.cost_sheet_lines');
--> statement-breakpoint
-- Nada formalizado é apagado: procedimentos e instrumentos saem por cancelamento; catálogos por
-- desativação. Só alterações de pedido aberto, linhas de planilha em rascunho, etapas de modelo
-- de fluxo e o cálculo do reajuste de pedido aberto podem ser removidos.
REVOKE DELETE, TRUNCATE ON contracts.contract_change_types, contracts.change_limit_rules,
  contracts.change_workflow_templates, contracts.contract_instruments, contracts.contract_changes,
  contracts.adjustment_indices, contracts.cost_sheets, contracts.cost_sheet_versions
  FROM nexmind_app;
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON contracts.contract_change_steps, contracts.contract_term_entries,
  contracts.contract_item_entries, contracts.retroactive_differences, contracts.adjustment_index_values
  FROM nexmind_app;
--> statement-breakpoint
CREATE TRIGGER contract_change_steps_immutable BEFORE UPDATE OR DELETE ON contracts.contract_change_steps
  FOR EACH ROW EXECUTE FUNCTION core.forbid_change();
--> statement-breakpoint
CREATE TRIGGER contract_term_entries_immutable BEFORE UPDATE OR DELETE ON contracts.contract_term_entries
  FOR EACH ROW EXECUTE FUNCTION core.forbid_change();
--> statement-breakpoint
CREATE TRIGGER contract_item_entries_immutable BEFORE UPDATE OR DELETE ON contracts.contract_item_entries
  FOR EACH ROW EXECUTE FUNCTION core.forbid_change();
--> statement-breakpoint
CREATE TRIGGER retroactive_differences_immutable BEFORE UPDATE OR DELETE ON contracts.retroactive_differences
  FOR EACH ROW EXECUTE FUNCTION core.forbid_change();
--> statement-breakpoint
CREATE TRIGGER adjustment_index_values_immutable BEFORE UPDATE OR DELETE ON contracts.adjustment_index_values
  FOR EACH ROW EXECUTE FUNCTION core.forbid_change();
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Permissões (módulo contracts.amendments) e segregação
-- ---------------------------------------------------------------------------
INSERT INTO core.permissions (code, module_code, description, requires_reason) VALUES
  ('contracts:change:read', 'contracts.amendments', 'Consultar alterações contratuais, instrumentos, vigências e memórias de cálculo', false),
  ('contracts:change:request', 'contracts.amendments', 'Registrar pedidos de alteração e suas alterações', false),
  ('contracts:amendment:manage', 'contracts.amendments', 'Instruir termos aditivos e prorrogações', false),
  ('contracts:apostille:manage', 'contracts.amendments', 'Instruir apostilamentos', false),
  ('contracts:price_adjustment:manage', 'contracts.amendments', 'Instruir reajustes e repactuações, índices e planilhas de custo', false),
  ('contracts:rebalancing:manage', 'contracts.amendments', 'Instruir pedidos de reequilíbrio econômico-financeiro', false),
  ('contracts:change:review', 'contracts.amendments', 'Registrar manifestações e despachos na tramitação', false),
  ('contracts:change:decide', 'contracts.amendments', 'Decidir pedidos de alteração (autoridade competente)', true),
  ('contracts:change:formalize', 'contracts.amendments', 'Formalizar instrumentos e atualizar os dados do contrato', true),
  ('contracts:change:limit_override', 'contracts.amendments', 'Registrar análise fundamentada de alteração acima do limite configurado', true),
  ('contracts:change:configure', 'contracts.amendments', 'Configurar tipos, limites, fluxos e índices das alterações', false)
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
ALTER TABLE core.roles NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.role_permissions NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.sod_rules NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Mesma tabela de CHANGES_ROLE_GRANTS (src/seed/catalog.ts).
WITH grants(role_code, permission_code) AS (
  SELECT 'contracts_office', p FROM unnest(ARRAY['contracts:change:read', 'contracts:change:request', 'contracts:amendment:manage', 'contracts:apostille:manage', 'contracts:price_adjustment:manage', 'contracts:rebalancing:manage', 'contracts:change:review', 'contracts:change:formalize']) p
  UNION ALL
  SELECT 'contract_manager', p FROM unnest(ARRAY['contracts:change:read', 'contracts:change:request', 'contracts:change:review']) p
  UNION ALL
  SELECT r, p FROM unnest(ARRAY['technical_inspector', 'sector_inspector', 'administrative_inspector', 'finance', 'legal']) r,
    unnest(ARRAY['contracts:change:read', 'contracts:change:review']) p
  UNION ALL
  SELECT 'competent_authority', p FROM unnest(ARRAY['contracts:change:read', 'contracts:change:review', 'contracts:change:decide', 'contracts:change:limit_override']) p
  UNION ALL
  SELECT 'tenant_admin', p FROM unnest(ARRAY['contracts:change:read', 'contracts:change:configure']) p
  UNION ALL
  SELECT r, 'contracts:change:read' FROM unnest(ARRAY['internal_control', 'viewer', 'procurement_agent']) r
)
INSERT INTO core.role_permissions (tenant_id, role_id, permission_id)
SELECT ro.tenant_id, ro.id, pe.id
FROM grants g
JOIN core.roles ro ON ro.code = g.role_code AND ro.is_system
JOIN core.permissions pe ON pe.code = g.permission_code
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Quem registrou o pedido não o decide; quem decidiu não formaliza sozinho (desligada por padrão).
INSERT INTO core.sod_rules (tenant_id, code, first_permission, second_permission, mode, enabled)
SELECT t.id, r.code, r.first_permission, r.second_permission, 'block', r.enabled
FROM core.tenants t
CROSS JOIN (VALUES
  ('change_request_vs_decide', 'contracts:change:request', 'contracts:change:decide', true),
  ('change_decide_vs_formalize', 'contracts:change:decide', 'contracts:change:formalize', false)
) r(code, first_permission, second_permission, enabled)
ON CONFLICT (tenant_id, code) DO NOTHING;
--> statement-breakpoint
ALTER TABLE core.roles FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.role_permissions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.sod_rules FORCE ROW LEVEL SECURITY;
