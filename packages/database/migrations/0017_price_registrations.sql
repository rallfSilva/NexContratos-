CREATE TABLE "contracts"."external_agencies" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"cnpj" text NOT NULL,
	"sphere" text NOT NULL,
	"uf" text,
	"city" text,
	"ibge_code" text,
	"unit_code" text,
	"email" text,
	"phone" text,
	"notes" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "external_agencies_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "external_agencies_tenant_cnpj_key" UNIQUE("tenant_id","cnpj"),
	CONSTRAINT "external_agencies_cnpj_check" CHECK ("contracts"."external_agencies"."cnpj" ~ '^[0-9]{14}$'),
	CONSTRAINT "external_agencies_sphere_check" CHECK ("contracts"."external_agencies"."sphere" in ('federal', 'estadual', 'distrital', 'municipal')),
	CONSTRAINT "external_agencies_uf_check" CHECK ("contracts"."external_agencies"."uf" is null or "contracts"."external_agencies"."uf" ~ '^[A-Z]{2}$'),
	CONSTRAINT "external_agencies_location_check" CHECK ("contracts"."external_agencies"."sphere" = 'federal' or "contracts"."external_agencies"."uf" is not null)
);
--> statement-breakpoint
CREATE TABLE "contracts"."price_registration_documents" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"price_registration_id" uuid NOT NULL,
	"request_id" uuid,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"document_date" date,
	"file_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"supersedes_id" uuid,
	"status" text DEFAULT 'current' NOT NULL,
	"status_reason" text,
	"stage" text,
	"publication_vehicle" text,
	"publication_reference" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "price_registration_documents_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "price_registration_documents_kind_check" CHECK ("contracts"."price_registration_documents"."kind" in ('ata_assinada', 'edital', 'termo_referencia', 'proposta', 'publicacao', 'intencao_registro_precos', 'pedido_adesao', 'aceite_gerenciador', 'aceite_fornecedor', 'concordancia_orgao', 'pesquisa_precos', 'planilha_custos', 'parecer_juridico', 'parecer_tecnico', 'notificacao', 'defesa', 'decisao', 'termo_prorrogacao', 'outro')),
	CONSTRAINT "price_registration_documents_stage_check" CHECK ("contracts"."price_registration_documents"."stage" is null or "contracts"."price_registration_documents"."stage" in ('minuta', 'em_analise', 'aprovado', 'assinado', 'publicado')),
	CONSTRAINT "price_registration_documents_status_check" CHECK ("contracts"."price_registration_documents"."status" in ('current', 'superseded', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE "contracts"."price_registration_history" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"price_registration_id" uuid,
	"record_type" text NOT NULL,
	"record_id" uuid NOT NULL,
	"action" text NOT NULL,
	"from_status" text,
	"to_status" text,
	"changes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"reason" text,
	"actor_user_id" uuid,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_registration_history_action_check" CHECK ("contracts"."price_registration_history"."action" in ('created', 'updated'))
);
--> statement-breakpoint
CREATE TABLE "contracts"."price_registration_item_allocations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"price_registration_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"party_id" uuid NOT NULL,
	"quantity" numeric(18, 4) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "price_registration_item_allocations_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "price_registration_item_allocations_key" UNIQUE("item_id","party_id"),
	CONSTRAINT "price_registration_item_allocations_quantity_check" CHECK ("contracts"."price_registration_item_allocations"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "contracts"."price_registration_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"price_registration_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"lot" text,
	"catalog_code" text,
	"description" text NOT NULL,
	"unit" text NOT NULL,
	"brand" text,
	"model" text,
	"specification" text,
	"registration_supplier_id" uuid NOT NULL,
	"region" text,
	"registered_quantity" numeric(18, 4) NOT NULL,
	"unit_price" numeric(18, 4) NOT NULL,
	"status" text DEFAULT 'ativo' NOT NULL,
	"status_reason" text,
	"notes" text,
	"data_origin" text DEFAULT 'digitado' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "price_registration_items_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "price_registration_items_number_key" UNIQUE("price_registration_id","number"),
	CONSTRAINT "price_registration_items_number_check" CHECK ("contracts"."price_registration_items"."number" > 0),
	CONSTRAINT "price_registration_items_quantity_check" CHECK ("contracts"."price_registration_items"."registered_quantity" > 0),
	CONSTRAINT "price_registration_items_price_check" CHECK ("contracts"."price_registration_items"."unit_price" >= 0),
	CONSTRAINT "price_registration_items_status_check" CHECK ("contracts"."price_registration_items"."status" in ('ativo', 'suspenso', 'cancelado')),
	CONSTRAINT "price_registration_items_reason_check" CHECK ("contracts"."price_registration_items"."status" = 'ativo' or nullif(btrim("contracts"."price_registration_items"."status_reason"), '') is not null),
	CONSTRAINT "price_registration_items_data_origin_check" CHECK ("contracts"."price_registration_items"."data_origin" in ('digitado', 'importado'))
);
--> statement-breakpoint
CREATE TABLE "contracts"."price_registration_parties" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"price_registration_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"organization_id" uuid,
	"managing_unit_id" uuid,
	"external_agency_id" uuid,
	"joined_on" date,
	"document_id" uuid,
	"notes" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "price_registration_parties_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "price_registration_parties_kind_check" CHECK ("contracts"."price_registration_parties"."kind" in ('gerenciador', 'participante', 'nao_participante')),
	CONSTRAINT "price_registration_parties_who_check" CHECK (("contracts"."price_registration_parties"."organization_id" is null) <> ("contracts"."price_registration_parties"."external_agency_id" is null))
);
--> statement-breakpoint
CREATE TABLE "contracts"."price_registration_price_entries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"price_registration_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"unit_price" numeric(18, 4) NOT NULL,
	"effective_on" date NOT NULL,
	"request_id" uuid,
	"corrects_entry_id" uuid,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "price_registration_price_entries_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "price_registration_price_entries_kind_check" CHECK ("contracts"."price_registration_price_entries"."kind" in ('original', 'revisao', 'correcao')),
	CONSTRAINT "price_registration_price_entries_price_check" CHECK ("contracts"."price_registration_price_entries"."unit_price" >= 0),
	CONSTRAINT "price_registration_price_entries_source_check" CHECK ("contracts"."price_registration_price_entries"."kind" = 'original'
        or ("contracts"."price_registration_price_entries"."kind" = 'revisao' and "contracts"."price_registration_price_entries"."request_id" is not null)
        or ("contracts"."price_registration_price_entries"."kind" = 'correcao' and "contracts"."price_registration_price_entries"."corrects_entry_id" is not null and nullif(btrim("contracts"."price_registration_price_entries"."reason"), '') is not null))
);
--> statement-breakpoint
CREATE TABLE "contracts"."price_registration_quantity_entries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"price_registration_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"party_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"quantity" numeric(18, 4) NOT NULL,
	"effective_on" date NOT NULL,
	"request_id" uuid,
	"request_line_id" uuid,
	"contract_id" uuid,
	"contract_item_id" uuid,
	"corrects_entry_id" uuid,
	"reason" text,
	"document_id" uuid,
	"idempotency_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "price_registration_quantity_entries_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "price_registration_quantity_entries_kind_check" CHECK ("contracts"."price_registration_quantity_entries"."kind" in ('registro', 'remanejamento_entrada', 'remanejamento_saida', 'reserva', 'liberacao', 'consumo', 'estorno', 'cancelamento', 'correcao')),
	CONSTRAINT "price_registration_quantity_entries_quantity_check" CHECK (("contracts"."price_registration_quantity_entries"."kind" = 'correcao' and "contracts"."price_registration_quantity_entries"."quantity" <> 0) or ("contracts"."price_registration_quantity_entries"."kind" <> 'correcao' and "contracts"."price_registration_quantity_entries"."quantity" > 0)),
	CONSTRAINT "price_registration_quantity_entries_source_check" CHECK (("contracts"."price_registration_quantity_entries"."kind" <> 'correcao' or ("contracts"."price_registration_quantity_entries"."corrects_entry_id" is not null and nullif(btrim("contracts"."price_registration_quantity_entries"."reason"), '') is not null))
        and ("contracts"."price_registration_quantity_entries"."kind" not in ('consumo', 'estorno') or ("contracts"."price_registration_quantity_entries"."contract_id" is not null and "contracts"."price_registration_quantity_entries"."contract_item_id" is not null))
        and ("contracts"."price_registration_quantity_entries"."kind" not in ('reserva', 'remanejamento_entrada', 'remanejamento_saida') or "contracts"."price_registration_quantity_entries"."request_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "contracts"."price_registration_request_lines" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"price_registration_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"item_id" uuid NOT NULL,
	"party_id" uuid,
	"from_party_id" uuid,
	"from_party_consent_on" date,
	"requested_quantity" numeric(18, 4),
	"approved_quantity" numeric(18, 4),
	"requested_unit_price" numeric(18, 4),
	"market_unit_price" numeric(18, 4),
	"approved_unit_price" numeric(18, 4),
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "price_registration_request_lines_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "price_registration_request_lines_position_key" UNIQUE("request_id","position"),
	CONSTRAINT "price_registration_request_lines_position_check" CHECK ("contracts"."price_registration_request_lines"."position" > 0),
	CONSTRAINT "price_registration_request_lines_values_check" CHECK (("contracts"."price_registration_request_lines"."requested_quantity" is null or "contracts"."price_registration_request_lines"."requested_quantity" > 0)
        and ("contracts"."price_registration_request_lines"."approved_quantity" is null or "contracts"."price_registration_request_lines"."approved_quantity" >= 0)
        and ("contracts"."price_registration_request_lines"."requested_unit_price" is null or "contracts"."price_registration_request_lines"."requested_unit_price" >= 0)
        and ("contracts"."price_registration_request_lines"."market_unit_price" is null or "contracts"."price_registration_request_lines"."market_unit_price" >= 0)
        and ("contracts"."price_registration_request_lines"."approved_unit_price" is null or "contracts"."price_registration_request_lines"."approved_unit_price" >= 0)),
	CONSTRAINT "price_registration_request_lines_parties_check" CHECK ("contracts"."price_registration_request_lines"."from_party_id" is null or "contracts"."price_registration_request_lines"."from_party_id" is distinct from "contracts"."price_registration_request_lines"."party_id")
);
--> statement-breakpoint
CREATE TABLE "contracts"."price_registration_request_steps" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"price_registration_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"step_code" text,
	"action" text NOT NULL,
	"opinion_kind" text,
	"from_status" text,
	"to_status" text,
	"assigned_role_code" text,
	"due_on" date,
	"text" text NOT NULL,
	"document_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "price_registration_request_steps_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "price_registration_request_steps_action_check" CHECK ("contracts"."price_registration_request_steps"."action" in ('situacao', 'encaminhamento', 'manifestacao', 'despacho', 'devolucao', 'decisao')),
	CONSTRAINT "price_registration_request_steps_opinion_check" CHECK (("contracts"."price_registration_request_steps"."action" = 'manifestacao') = ("contracts"."price_registration_request_steps"."opinion_kind" is not null)
        and ("contracts"."price_registration_request_steps"."opinion_kind" is null or "contracts"."price_registration_request_steps"."opinion_kind" in ('gerenciador', 'fornecedor', 'orgao_cedente', 'tecnica', 'juridica', 'financeira'))),
	CONSTRAINT "price_registration_request_steps_text_check" CHECK (length(btrim("contracts"."price_registration_request_steps"."text")) >= 3)
);
--> statement-breakpoint
CREATE TABLE "contracts"."price_registration_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"price_registration_id" uuid NOT NULL,
	"track" text NOT NULL,
	"number" integer NOT NULL,
	"year" integer NOT NULL,
	"status" text DEFAULT 'rascunho' NOT NULL,
	"status_reason" text,
	"party_id" uuid,
	"registration_supplier_id" uuid,
	"description" text NOT NULL,
	"justification" text NOT NULL,
	"legal_basis" text,
	"requested_on" date NOT NULL,
	"advantage_justification" text,
	"market_compatibility" text,
	"manager_consent_on" date,
	"supplier_consent_on" date,
	"workflow_template_id" uuid,
	"current_step" text,
	"step_due_on" date,
	"impediments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"override_reason" text,
	"decision" text,
	"decision_basis" text,
	"decided_at" timestamp with time zone,
	"decided_by" uuid,
	"authorized_on" date,
	"expires_on" date,
	"cancellation_reason" text,
	"notice_on" date,
	"defense_on" date,
	"keep_without_new_contracts" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "price_registration_requests_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "price_registration_requests_number_key" UNIQUE("price_registration_id","track","year","number"),
	CONSTRAINT "price_registration_requests_track_check" CHECK ("contracts"."price_registration_requests"."track" in ('adesao_recebida', 'adesao_solicitada', 'remanejamento', 'revisao_preco', 'cancelamento')),
	CONSTRAINT "price_registration_requests_status_check" CHECK ("contracts"."price_registration_requests"."status" in ('rascunho', 'em_instrucao', 'aguardando_gerenciador', 'aguardando_fornecedor', 'aguardando_decisao', 'autorizada', 'recusada', 'contratada', 'expirada', 'cancelada', 'encerrada')),
	CONSTRAINT "price_registration_requests_decision_check" CHECK ("contracts"."price_registration_requests"."decision" is null or "contracts"."price_registration_requests"."decision" in ('autorizado', 'autorizado_parcialmente', 'recusado')),
	CONSTRAINT "price_registration_requests_cancellation_check" CHECK ("contracts"."price_registration_requests"."cancellation_reason" is null or "contracts"."price_registration_requests"."cancellation_reason" in ('descumprimento_condicoes', 'nao_retirada_nota', 'preco_superior_mercado', 'sancao', 'caso_fortuito', 'interesse_publico', 'pedido_fornecedor', 'outro')),
	CONSTRAINT "price_registration_requests_accession_check" CHECK ("contracts"."price_registration_requests"."track" not in ('adesao_recebida', 'adesao_solicitada') or "contracts"."price_registration_requests"."party_id" is not null),
	CONSTRAINT "price_registration_requests_authorized_check" CHECK ("contracts"."price_registration_requests"."status" <> 'autorizada' or ("contracts"."price_registration_requests"."authorized_on" is not null and "contracts"."price_registration_requests"."decided_by" is not null)),
	CONSTRAINT "price_registration_requests_texts_check" CHECK (length(btrim("contracts"."price_registration_requests"."description")) >= 10 and length(btrim("contracts"."price_registration_requests"."justification")) >= 10),
	CONSTRAINT "price_registration_requests_reason_check" CHECK ("contracts"."price_registration_requests"."status" not in ('cancelada', 'recusada') or nullif(btrim(coalesce("contracts"."price_registration_requests"."status_reason", "contracts"."price_registration_requests"."decision_basis")), '') is not null)
);
--> statement-breakpoint
CREATE TABLE "contracts"."price_registration_rules" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"regulation" text,
	"legal_basis" text NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"per_agency_limit_pct" numeric(7, 4),
	"total_limit_multiple" numeric(7, 4),
	"accession_contract_days" integer,
	"renews_quantities_on_extension" boolean DEFAULT false NOT NULL,
	"federal_blocked_from_subnational" boolean DEFAULT true NOT NULL,
	"municipal_requires_bidding" boolean DEFAULT true NOT NULL,
	"additions_consume_balance" boolean DEFAULT false NOT NULL,
	"exceptions" text,
	"is_system" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "price_registration_rules_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "price_registration_rules_code_key" UNIQUE("tenant_id","code"),
	CONSTRAINT "price_registration_rules_code_format" CHECK ("contracts"."price_registration_rules"."code" ~ '^[a-z0-9_]{2,60}$'),
	CONSTRAINT "price_registration_rules_period_check" CHECK ("contracts"."price_registration_rules"."valid_to" is null or "contracts"."price_registration_rules"."valid_to" >= "contracts"."price_registration_rules"."valid_from"),
	CONSTRAINT "price_registration_rules_values_check" CHECK (("contracts"."price_registration_rules"."per_agency_limit_pct" is null or "contracts"."price_registration_rules"."per_agency_limit_pct" >= 0)
        and ("contracts"."price_registration_rules"."total_limit_multiple" is null or "contracts"."price_registration_rules"."total_limit_multiple" >= 0)
        and ("contracts"."price_registration_rules"."accession_contract_days" is null or "contracts"."price_registration_rules"."accession_contract_days" > 0))
);
--> statement-breakpoint
CREATE TABLE "contracts"."price_registration_suppliers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"price_registration_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"position" text DEFAULT 'titular' NOT NULL,
	"classification" integer DEFAULT 1 NOT NULL,
	"reserve_kind" text,
	"status" text DEFAULT 'ativo' NOT NULL,
	"status_reason" text,
	"signed_on" date,
	"document_id" uuid,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "price_registration_suppliers_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "price_registration_suppliers_key" UNIQUE("price_registration_id","supplier_id"),
	CONSTRAINT "price_registration_suppliers_position_check" CHECK ("contracts"."price_registration_suppliers"."position" in ('titular', 'reserva')),
	CONSTRAINT "price_registration_suppliers_reserve_check" CHECK (("contracts"."price_registration_suppliers"."position" = 'reserva') = ("contracts"."price_registration_suppliers"."reserve_kind" is not null)
        and ("contracts"."price_registration_suppliers"."reserve_kind" is null or "contracts"."price_registration_suppliers"."reserve_kind" in ('igualou_preco', 'manteve_proposta'))),
	CONSTRAINT "price_registration_suppliers_status_check" CHECK ("contracts"."price_registration_suppliers"."status" in ('ativo', 'suspenso', 'liberado', 'cancelado')),
	CONSTRAINT "price_registration_suppliers_reason_check" CHECK ("contracts"."price_registration_suppliers"."status" = 'ativo' or nullif(btrim("contracts"."price_registration_suppliers"."status_reason"), '') is not null),
	CONSTRAINT "price_registration_suppliers_classification_check" CHECK ("contracts"."price_registration_suppliers"."classification" > 0)
);
--> statement-breakpoint
CREATE TABLE "contracts"."price_registration_term_entries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"price_registration_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"starts_on" date,
	"ends_on" date NOT NULL,
	"effective_on" date NOT NULL,
	"justification" text,
	"document_id" uuid,
	"corrects_entry_id" uuid,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "price_registration_term_entries_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "price_registration_term_entries_kind_check" CHECK ("contracts"."price_registration_term_entries"."kind" in ('original', 'prorrogacao', 'correcao')),
	CONSTRAINT "price_registration_term_entries_original_check" CHECK (("contracts"."price_registration_term_entries"."kind" = 'original') = ("contracts"."price_registration_term_entries"."starts_on" is not null)),
	CONSTRAINT "price_registration_term_entries_source_check" CHECK ("contracts"."price_registration_term_entries"."kind" = 'original'
        or ("contracts"."price_registration_term_entries"."kind" = 'prorrogacao' and nullif(btrim("contracts"."price_registration_term_entries"."justification"), '') is not null)
        or ("contracts"."price_registration_term_entries"."kind" = 'correcao' and "contracts"."price_registration_term_entries"."corrects_entry_id" is not null and nullif(btrim("contracts"."price_registration_term_entries"."reason"), '') is not null))
);
--> statement-breakpoint
CREATE TABLE "contracts"."price_registrations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"number" text NOT NULL,
	"year" integer NOT NULL,
	"role" text NOT NULL,
	"organization_id" uuid NOT NULL,
	"managing_unit_id" uuid,
	"manager_agency_id" uuid,
	"process_number" text,
	"object" text NOT NULL,
	"procurement_origin" text DEFAULT 'licitacao' NOT NULL,
	"bidding_modality" text,
	"bidding_number" text,
	"bidding_year" integer,
	"judgment_criterion" text,
	"legal_regime" text DEFAULT 'lei_14133' NOT NULL,
	"regulation" text,
	"irp_number" text,
	"irp_starts_on" date,
	"irp_ends_on" date,
	"signed_on" date,
	"pncp_published_on" date,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"status" text DEFAULT 'rascunho' NOT NULL,
	"status_reason" text,
	"allows_accession" boolean DEFAULT true NOT NULL,
	"pncp_control_number" text,
	"pncp_url" text,
	"notes" text,
	"data_origin" text DEFAULT 'digitado' NOT NULL,
	"activated_at" timestamp with time zone,
	"activated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "price_registrations_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "price_registrations_role_check" CHECK ("contracts"."price_registrations"."role" in ('gerenciador', 'participante', 'aderente')),
	CONSTRAINT "price_registrations_manager_check" CHECK (("contracts"."price_registrations"."role" = 'gerenciador') = ("contracts"."price_registrations"."manager_agency_id" is null)),
	CONSTRAINT "price_registrations_status_check" CHECK ("contracts"."price_registrations"."status" in ('rascunho', 'vigente', 'suspensa', 'encerrada', 'cancelada')),
	CONSTRAINT "price_registrations_origin_check" CHECK ("contracts"."price_registrations"."procurement_origin" in ('licitacao', 'contratacao_direta')),
	CONSTRAINT "price_registrations_data_origin_check" CHECK ("contracts"."price_registrations"."data_origin" in ('digitado', 'importado')),
	CONSTRAINT "price_registrations_period_check" CHECK ("contracts"."price_registrations"."ends_on" >= "contracts"."price_registrations"."starts_on"),
	CONSTRAINT "price_registrations_irp_check" CHECK ("contracts"."price_registrations"."irp_ends_on" is null or "contracts"."price_registrations"."irp_starts_on" is null or "contracts"."price_registrations"."irp_ends_on" >= "contracts"."price_registrations"."irp_starts_on"),
	CONSTRAINT "price_registrations_year_check" CHECK ("contracts"."price_registrations"."year" between 2000 and 2200),
	CONSTRAINT "price_registrations_reason_check" CHECK ("contracts"."price_registrations"."status" not in ('suspensa', 'cancelada') or nullif(btrim("contracts"."price_registrations"."status_reason"), '') is not null)
);
--> statement-breakpoint
ALTER TABLE "contracts"."change_workflow_steps" DROP CONSTRAINT "change_workflow_steps_code_check";--> statement-breakpoint
ALTER TABLE "contracts"."change_workflow_templates" DROP CONSTRAINT "change_workflow_templates_track_check";--> statement-breakpoint
ALTER TABLE "contracts"."contract_change_steps" DROP CONSTRAINT "contract_change_steps_code_check";--> statement-breakpoint
ALTER TABLE "contracts"."contract_changes" DROP CONSTRAINT "contract_changes_step_check";--> statement-breakpoint
ALTER TABLE "contracts"."contract_items" ADD COLUMN "price_registration_item_id" uuid;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "price_registration_id" uuid;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD COLUMN "price_registration_request_id" uuid;--> statement-breakpoint
ALTER TABLE "contracts"."external_agencies" ADD CONSTRAINT "external_agencies_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_documents" ADD CONSTRAINT "price_registration_documents_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_documents" ADD CONSTRAINT "price_registration_documents_registration_fk" FOREIGN KEY ("tenant_id","price_registration_id") REFERENCES "contracts"."price_registrations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_documents" ADD CONSTRAINT "price_registration_documents_request_fk" FOREIGN KEY ("tenant_id","request_id") REFERENCES "contracts"."price_registration_requests"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_documents" ADD CONSTRAINT "price_registration_documents_file_fk" FOREIGN KEY ("tenant_id","file_id") REFERENCES "core"."files"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_documents" ADD CONSTRAINT "price_registration_documents_supersedes_fk" FOREIGN KEY ("tenant_id","supersedes_id") REFERENCES "contracts"."price_registration_documents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_history" ADD CONSTRAINT "price_registration_history_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_item_allocations" ADD CONSTRAINT "price_registration_item_allocations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_item_allocations" ADD CONSTRAINT "price_registration_item_allocations_registration_fk" FOREIGN KEY ("tenant_id","price_registration_id") REFERENCES "contracts"."price_registrations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_item_allocations" ADD CONSTRAINT "price_registration_item_allocations_item_fk" FOREIGN KEY ("tenant_id","item_id") REFERENCES "contracts"."price_registration_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_item_allocations" ADD CONSTRAINT "price_registration_item_allocations_party_fk" FOREIGN KEY ("tenant_id","party_id") REFERENCES "contracts"."price_registration_parties"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_items" ADD CONSTRAINT "price_registration_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_items" ADD CONSTRAINT "price_registration_items_registration_fk" FOREIGN KEY ("tenant_id","price_registration_id") REFERENCES "contracts"."price_registrations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_items" ADD CONSTRAINT "price_registration_items_supplier_fk" FOREIGN KEY ("tenant_id","registration_supplier_id") REFERENCES "contracts"."price_registration_suppliers"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_parties" ADD CONSTRAINT "price_registration_parties_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_parties" ADD CONSTRAINT "price_registration_parties_registration_fk" FOREIGN KEY ("tenant_id","price_registration_id") REFERENCES "contracts"."price_registrations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_parties" ADD CONSTRAINT "price_registration_parties_organization_fk" FOREIGN KEY ("tenant_id","organization_id") REFERENCES "core"."organizations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_parties" ADD CONSTRAINT "price_registration_parties_unit_fk" FOREIGN KEY ("tenant_id","managing_unit_id") REFERENCES "core"."organizational_units"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_parties" ADD CONSTRAINT "price_registration_parties_agency_fk" FOREIGN KEY ("tenant_id","external_agency_id") REFERENCES "contracts"."external_agencies"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_price_entries" ADD CONSTRAINT "price_registration_price_entries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_price_entries" ADD CONSTRAINT "price_registration_price_entries_registration_fk" FOREIGN KEY ("tenant_id","price_registration_id") REFERENCES "contracts"."price_registrations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_price_entries" ADD CONSTRAINT "price_registration_price_entries_item_fk" FOREIGN KEY ("tenant_id","item_id") REFERENCES "contracts"."price_registration_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_price_entries" ADD CONSTRAINT "price_registration_price_entries_request_fk" FOREIGN KEY ("tenant_id","request_id") REFERENCES "contracts"."price_registration_requests"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_price_entries" ADD CONSTRAINT "price_registration_price_entries_corrects_fk" FOREIGN KEY ("tenant_id","corrects_entry_id") REFERENCES "contracts"."price_registration_price_entries"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_quantity_entries" ADD CONSTRAINT "price_registration_quantity_entries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_quantity_entries" ADD CONSTRAINT "price_registration_quantity_entries_registration_fk" FOREIGN KEY ("tenant_id","price_registration_id") REFERENCES "contracts"."price_registrations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_quantity_entries" ADD CONSTRAINT "price_registration_quantity_entries_item_fk" FOREIGN KEY ("tenant_id","item_id") REFERENCES "contracts"."price_registration_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_quantity_entries" ADD CONSTRAINT "price_registration_quantity_entries_party_fk" FOREIGN KEY ("tenant_id","party_id") REFERENCES "contracts"."price_registration_parties"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_quantity_entries" ADD CONSTRAINT "price_registration_quantity_entries_request_fk" FOREIGN KEY ("tenant_id","request_id") REFERENCES "contracts"."price_registration_requests"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_quantity_entries" ADD CONSTRAINT "price_registration_quantity_entries_line_fk" FOREIGN KEY ("tenant_id","request_line_id") REFERENCES "contracts"."price_registration_request_lines"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_quantity_entries" ADD CONSTRAINT "price_registration_quantity_entries_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_quantity_entries" ADD CONSTRAINT "price_registration_quantity_entries_contract_item_fk" FOREIGN KEY ("tenant_id","contract_item_id") REFERENCES "contracts"."contract_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_quantity_entries" ADD CONSTRAINT "price_registration_quantity_entries_corrects_fk" FOREIGN KEY ("tenant_id","corrects_entry_id") REFERENCES "contracts"."price_registration_quantity_entries"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_request_lines" ADD CONSTRAINT "price_registration_request_lines_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_request_lines" ADD CONSTRAINT "price_registration_request_lines_registration_fk" FOREIGN KEY ("tenant_id","price_registration_id") REFERENCES "contracts"."price_registrations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_request_lines" ADD CONSTRAINT "price_registration_request_lines_request_fk" FOREIGN KEY ("tenant_id","request_id") REFERENCES "contracts"."price_registration_requests"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_request_lines" ADD CONSTRAINT "price_registration_request_lines_item_fk" FOREIGN KEY ("tenant_id","item_id") REFERENCES "contracts"."price_registration_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_request_lines" ADD CONSTRAINT "price_registration_request_lines_party_fk" FOREIGN KEY ("tenant_id","party_id") REFERENCES "contracts"."price_registration_parties"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_request_lines" ADD CONSTRAINT "price_registration_request_lines_from_party_fk" FOREIGN KEY ("tenant_id","from_party_id") REFERENCES "contracts"."price_registration_parties"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_request_steps" ADD CONSTRAINT "price_registration_request_steps_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_request_steps" ADD CONSTRAINT "price_registration_request_steps_registration_fk" FOREIGN KEY ("tenant_id","price_registration_id") REFERENCES "contracts"."price_registrations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_request_steps" ADD CONSTRAINT "price_registration_request_steps_request_fk" FOREIGN KEY ("tenant_id","request_id") REFERENCES "contracts"."price_registration_requests"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_requests" ADD CONSTRAINT "price_registration_requests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_requests" ADD CONSTRAINT "price_registration_requests_registration_fk" FOREIGN KEY ("tenant_id","price_registration_id") REFERENCES "contracts"."price_registrations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_requests" ADD CONSTRAINT "price_registration_requests_party_fk" FOREIGN KEY ("tenant_id","party_id") REFERENCES "contracts"."price_registration_parties"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_requests" ADD CONSTRAINT "price_registration_requests_supplier_fk" FOREIGN KEY ("tenant_id","registration_supplier_id") REFERENCES "contracts"."price_registration_suppliers"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_rules" ADD CONSTRAINT "price_registration_rules_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_suppliers" ADD CONSTRAINT "price_registration_suppliers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_suppliers" ADD CONSTRAINT "price_registration_suppliers_registration_fk" FOREIGN KEY ("tenant_id","price_registration_id") REFERENCES "contracts"."price_registrations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_suppliers" ADD CONSTRAINT "price_registration_suppliers_supplier_fk" FOREIGN KEY ("tenant_id","supplier_id") REFERENCES "contracts"."suppliers"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_term_entries" ADD CONSTRAINT "price_registration_term_entries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_term_entries" ADD CONSTRAINT "price_registration_term_entries_registration_fk" FOREIGN KEY ("tenant_id","price_registration_id") REFERENCES "contracts"."price_registrations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_term_entries" ADD CONSTRAINT "price_registration_term_entries_corrects_fk" FOREIGN KEY ("tenant_id","corrects_entry_id") REFERENCES "contracts"."price_registration_term_entries"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registrations" ADD CONSTRAINT "price_registrations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registrations" ADD CONSTRAINT "price_registrations_organization_fk" FOREIGN KEY ("tenant_id","organization_id") REFERENCES "core"."organizations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registrations" ADD CONSTRAINT "price_registrations_managing_unit_fk" FOREIGN KEY ("tenant_id","managing_unit_id") REFERENCES "core"."organizational_units"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."price_registrations" ADD CONSTRAINT "price_registrations_manager_agency_fk" FOREIGN KEY ("tenant_id","manager_agency_id") REFERENCES "contracts"."external_agencies"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "price_registration_documents_supersedes_key" ON "contracts"."price_registration_documents" USING btree ("supersedes_id") WHERE "contracts"."price_registration_documents"."supersedes_id" is not null;--> statement-breakpoint
CREATE INDEX "price_registration_documents_registration_idx" ON "contracts"."price_registration_documents" USING btree ("tenant_id","price_registration_id");--> statement-breakpoint
CREATE INDEX "price_registration_history_registration_idx" ON "contracts"."price_registration_history" USING btree ("tenant_id","price_registration_id","occurred_at");--> statement-breakpoint
CREATE INDEX "price_registration_history_record_idx" ON "contracts"."price_registration_history" USING btree ("tenant_id","record_id","occurred_at");--> statement-breakpoint
CREATE INDEX "price_registration_items_registration_idx" ON "contracts"."price_registration_items" USING btree ("tenant_id","price_registration_id");--> statement-breakpoint
CREATE UNIQUE INDEX "price_registration_parties_manager_key" ON "contracts"."price_registration_parties" USING btree ("price_registration_id") WHERE "contracts"."price_registration_parties"."kind" = 'gerenciador';--> statement-breakpoint
CREATE UNIQUE INDEX "price_registration_parties_organization_key" ON "contracts"."price_registration_parties" USING btree ("price_registration_id","organization_id") WHERE "contracts"."price_registration_parties"."organization_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "price_registration_parties_agency_key" ON "contracts"."price_registration_parties" USING btree ("price_registration_id","external_agency_id") WHERE "contracts"."price_registration_parties"."external_agency_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "price_registration_price_entries_original_key" ON "contracts"."price_registration_price_entries" USING btree ("item_id") WHERE "contracts"."price_registration_price_entries"."kind" = 'original';--> statement-breakpoint
CREATE INDEX "price_registration_price_entries_item_idx" ON "contracts"."price_registration_price_entries" USING btree ("tenant_id","item_id","effective_on");--> statement-breakpoint
CREATE UNIQUE INDEX "price_registration_quantity_entries_idempotency_key" ON "contracts"."price_registration_quantity_entries" USING btree ("tenant_id","idempotency_key") WHERE "contracts"."price_registration_quantity_entries"."idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX "price_registration_quantity_entries_item_idx" ON "contracts"."price_registration_quantity_entries" USING btree ("tenant_id","item_id","party_id");--> statement-breakpoint
CREATE INDEX "price_registration_quantity_entries_contract_idx" ON "contracts"."price_registration_quantity_entries" USING btree ("tenant_id","contract_id") WHERE "contracts"."price_registration_quantity_entries"."contract_id" is not null;--> statement-breakpoint
CREATE INDEX "price_registration_request_lines_request_idx" ON "contracts"."price_registration_request_lines" USING btree ("tenant_id","request_id");--> statement-breakpoint
CREATE INDEX "price_registration_request_lines_item_idx" ON "contracts"."price_registration_request_lines" USING btree ("tenant_id","item_id");--> statement-breakpoint
CREATE INDEX "price_registration_request_steps_request_idx" ON "contracts"."price_registration_request_steps" USING btree ("tenant_id","request_id","created_at");--> statement-breakpoint
CREATE INDEX "price_registration_requests_registration_idx" ON "contracts"."price_registration_requests" USING btree ("tenant_id","price_registration_id","status");--> statement-breakpoint
CREATE INDEX "price_registration_requests_expiry_idx" ON "contracts"."price_registration_requests" USING btree ("tenant_id","expires_on") WHERE "contracts"."price_registration_requests"."status" = 'autorizada';--> statement-breakpoint
CREATE UNIQUE INDEX "price_registration_term_entries_original_key" ON "contracts"."price_registration_term_entries" USING btree ("price_registration_id") WHERE "contracts"."price_registration_term_entries"."kind" = 'original';--> statement-breakpoint
CREATE INDEX "price_registration_term_entries_registration_idx" ON "contracts"."price_registration_term_entries" USING btree ("tenant_id","price_registration_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "price_registrations_own_number_key" ON "contracts"."price_registrations" USING btree ("tenant_id","organization_id","number","year") WHERE "contracts"."price_registrations"."role" = 'gerenciador' and "contracts"."price_registrations"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "price_registrations_external_number_key" ON "contracts"."price_registrations" USING btree ("tenant_id","manager_agency_id","organization_id","number","year") WHERE "contracts"."price_registrations"."role" <> 'gerenciador' and "contracts"."price_registrations"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "price_registrations_status_idx" ON "contracts"."price_registrations" USING btree ("tenant_id","status","ends_on");--> statement-breakpoint
ALTER TABLE "contracts"."change_workflow_steps" ADD CONSTRAINT "change_workflow_steps_code_check" CHECK ("contracts"."change_workflow_steps"."step_code" in ('registro', 'analise_documental', 'analise_gestor', 'manifestacao_tecnica', 'analise_financeira', 'analise_juridica', 'consulta_gerenciador', 'aceite_fornecedor', 'concordancia_orgao', 'negociacao', 'notificacao_defesa', 'decisao', 'formalizacao', 'assinatura', 'publicacao', 'atualizacao_contrato', 'encerramento'));--> statement-breakpoint
ALTER TABLE "contracts"."change_workflow_templates" ADD CONSTRAINT "change_workflow_templates_track_check" CHECK ("contracts"."change_workflow_templates"."track" in ('aditivo', 'apostilamento', 'reajuste', 'repactuacao', 'reequilibrio', 'registro', 'adesao_recebida', 'adesao_solicitada', 'remanejamento', 'revisao_preco', 'cancelamento'));--> statement-breakpoint
ALTER TABLE "contracts"."contract_change_steps" ADD CONSTRAINT "contract_change_steps_code_check" CHECK ("contracts"."contract_change_steps"."step_code" is null or "contracts"."contract_change_steps"."step_code" in ('registro', 'analise_documental', 'analise_gestor', 'manifestacao_tecnica', 'analise_financeira', 'analise_juridica', 'consulta_gerenciador', 'aceite_fornecedor', 'concordancia_orgao', 'negociacao', 'notificacao_defesa', 'decisao', 'formalizacao', 'assinatura', 'publicacao', 'atualizacao_contrato', 'encerramento'));--> statement-breakpoint
ALTER TABLE "contracts"."contract_changes" ADD CONSTRAINT "contract_changes_step_check" CHECK ("contracts"."contract_changes"."current_step" is null or "contracts"."contract_changes"."current_step" in ('registro', 'analise_documental', 'analise_gestor', 'manifestacao_tecnica', 'analise_financeira', 'analise_juridica', 'consulta_gerenciador', 'aceite_fornecedor', 'concordancia_orgao', 'negociacao', 'notificacao_defesa', 'decisao', 'formalizacao', 'assinatura', 'publicacao', 'atualizacao_contrato', 'encerramento'));--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Fase 08: atas de registro de preços. Vigência, preços e quantidades só mudam por livros
-- somente de inserção; `price_registrations.starts_on/ends_on` e `price_registration_items
-- .unit_price` são cópias mantidas pelos gatilhos desses livros, que ligam a marca
-- contracts.ledger_write durante a própria atualização. O livro de quantidades trava o item e
-- recusa saldo negativo. O consumo nasce na aprovação do contrato decorrente e o estorno no
-- cancelamento dele.
-- ---------------------------------------------------------------------------
ALTER TABLE "contracts"."contracts" ADD CONSTRAINT "contracts_price_registration_fk"
  FOREIGN KEY ("tenant_id","price_registration_id") REFERENCES "contracts"."price_registrations"("tenant_id","id");
--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD CONSTRAINT "contracts_price_registration_request_fk"
  FOREIGN KEY ("tenant_id","price_registration_request_id") REFERENCES "contracts"."price_registration_requests"("tenant_id","id");
--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ADD CONSTRAINT "contracts_price_registration_origin_check"
  CHECK ("price_registration_request_id" IS NULL OR "price_registration_id" IS NOT NULL);
--> statement-breakpoint
ALTER TABLE "contracts"."contract_items" ADD CONSTRAINT "contract_items_price_registration_item_fk"
  FOREIGN KEY ("tenant_id","price_registration_item_id") REFERENCES "contracts"."price_registration_items"("tenant_id","id");
--> statement-breakpoint
CREATE INDEX "contracts_price_registration_idx" ON "contracts"."contracts" ("tenant_id","price_registration_id")
  WHERE "price_registration_id" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_requests" ADD CONSTRAINT "price_registration_requests_workflow_fk"
  FOREIGN KEY ("tenant_id","workflow_template_id") REFERENCES "contracts"."change_workflow_templates"("tenant_id","id");
--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_requests" ADD CONSTRAINT "price_registration_requests_step_check"
  CHECK ("current_step" IS NULL OR "current_step" IN ('registro', 'analise_documental', 'analise_gestor', 'manifestacao_tecnica', 'analise_financeira', 'analise_juridica', 'consulta_gerenciador', 'aceite_fornecedor', 'concordancia_orgao', 'negociacao', 'notificacao_defesa', 'decisao', 'formalizacao', 'assinatura', 'publicacao', 'atualizacao_contrato', 'encerramento'));
--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_request_steps" ADD CONSTRAINT "price_registration_request_steps_code_check"
  CHECK ("step_code" IS NULL OR "step_code" IN ('registro', 'analise_documental', 'analise_gestor', 'manifestacao_tecnica', 'analise_financeira', 'analise_juridica', 'consulta_gerenciador', 'aceite_fornecedor', 'concordancia_orgao', 'negociacao', 'notificacao_defesa', 'decisao', 'formalizacao', 'assinatura', 'publicacao', 'atualizacao_contrato', 'encerramento'));
--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_term_entries" ADD CONSTRAINT "price_registration_term_entries_document_fk"
  FOREIGN KEY ("tenant_id","document_id") REFERENCES "contracts"."price_registration_documents"("tenant_id","id");
--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_parties" ADD CONSTRAINT "price_registration_parties_document_fk"
  FOREIGN KEY ("tenant_id","document_id") REFERENCES "contracts"."price_registration_documents"("tenant_id","id");
--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_suppliers" ADD CONSTRAINT "price_registration_suppliers_document_fk"
  FOREIGN KEY ("tenant_id","document_id") REFERENCES "contracts"."price_registration_documents"("tenant_id","id");
--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_quantity_entries" ADD CONSTRAINT "price_registration_quantity_entries_document_fk"
  FOREIGN KEY ("tenant_id","document_id") REFERENCES "contracts"."price_registration_documents"("tenant_id","id");
--> statement-breakpoint
ALTER TABLE "contracts"."price_registration_request_steps" ADD CONSTRAINT "price_registration_request_steps_document_fk"
  FOREIGN KEY ("tenant_id","document_id") REFERENCES "contracts"."price_registration_documents"("tenant_id","id");
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Registros ligados precisam ser da mesma ata. TG_ARGV: pares 'coluna:tabela'.
-- ---------------------------------------------------------------------------
CREATE FUNCTION contracts.guard_same_registration() RETURNS trigger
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
    EXECUTE format('SELECT price_registration_id FROM contracts.%I WHERE tenant_id = $1 AND id = $2', tbl)
      INTO linked USING NEW.tenant_id, (rec ->> col)::uuid;
    IF linked IS DISTINCT FROM NEW.price_registration_id THEN
      RAISE EXCEPTION 'o registro ligado em % é de outra ata', col
        USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_same_registration';
    END IF;
  END LOOP;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER guard_same_registration BEFORE INSERT ON contracts.price_registration_term_entries
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_registration('document_id:price_registration_documents', 'corrects_entry_id:price_registration_term_entries');
--> statement-breakpoint
CREATE TRIGGER guard_same_registration BEFORE INSERT OR UPDATE ON contracts.price_registration_parties
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_registration('document_id:price_registration_documents');
--> statement-breakpoint
CREATE TRIGGER guard_same_registration BEFORE INSERT OR UPDATE ON contracts.price_registration_suppliers
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_registration('document_id:price_registration_documents');
--> statement-breakpoint
CREATE TRIGGER guard_same_registration BEFORE INSERT OR UPDATE ON contracts.price_registration_items
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_registration('registration_supplier_id:price_registration_suppliers');
--> statement-breakpoint
CREATE TRIGGER guard_same_registration BEFORE INSERT OR UPDATE ON contracts.price_registration_item_allocations
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_registration('item_id:price_registration_items', 'party_id:price_registration_parties');
--> statement-breakpoint
CREATE TRIGGER guard_same_registration BEFORE INSERT OR UPDATE ON contracts.price_registration_requests
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_registration('party_id:price_registration_parties', 'registration_supplier_id:price_registration_suppliers');
--> statement-breakpoint
CREATE TRIGGER guard_same_registration BEFORE INSERT OR UPDATE ON contracts.price_registration_request_lines
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_registration('request_id:price_registration_requests', 'item_id:price_registration_items', 'party_id:price_registration_parties', 'from_party_id:price_registration_parties');
--> statement-breakpoint
CREATE TRIGGER guard_same_registration BEFORE INSERT ON contracts.price_registration_request_steps
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_registration('request_id:price_registration_requests', 'document_id:price_registration_documents');
--> statement-breakpoint
CREATE TRIGGER guard_same_registration BEFORE INSERT ON contracts.price_registration_price_entries
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_registration('item_id:price_registration_items', 'request_id:price_registration_requests', 'corrects_entry_id:price_registration_price_entries');
--> statement-breakpoint
CREATE TRIGGER guard_same_registration BEFORE INSERT ON contracts.price_registration_quantity_entries
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_registration('item_id:price_registration_items', 'party_id:price_registration_parties', 'request_id:price_registration_requests', 'request_line_id:price_registration_request_lines', 'corrects_entry_id:price_registration_quantity_entries', 'document_id:price_registration_documents');
--> statement-breakpoint
CREATE TRIGGER guard_same_registration BEFORE INSERT OR UPDATE ON contracts.price_registration_documents
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_registration('request_id:price_registration_requests', 'supersedes_id:price_registration_documents');
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Situação da ata e entrada em vigor
-- ---------------------------------------------------------------------------
CREATE FUNCTION contracts.guard_price_registration() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  n integer;
  bad record;
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status = 'rascunho' AND NEW.status IN ('vigente', 'cancelada'))
      OR (OLD.status = 'vigente' AND NEW.status IN ('suspensa', 'encerrada', 'cancelada'))
      OR (OLD.status = 'suspensa' AND NEW.status IN ('vigente', 'encerrada', 'cancelada'))
    ) THEN
      RAISE EXCEPTION 'a ata não passa de "%" para "%"', OLD.status, NEW.status
        USING ERRCODE = 'check_violation', CONSTRAINT = 'price_registrations_transition';
    END IF;
    IF OLD.status = 'rascunho' AND NEW.status = 'vigente' THEN
      SELECT count(*) INTO n FROM contracts.price_registration_items
      WHERE tenant_id = NEW.tenant_id AND price_registration_id = NEW.id;
      IF n = 0 THEN
        RAISE EXCEPTION 'a ata precisa de ao menos um item para entrar em vigor'
          USING ERRCODE = 'check_violation', CONSTRAINT = 'price_registrations_activation';
      END IF;
      SELECT count(*) INTO n FROM contracts.price_registration_parties
      WHERE tenant_id = NEW.tenant_id AND price_registration_id = NEW.id AND kind = 'gerenciador';
      IF n = 0 THEN
        RAISE EXCEPTION 'informe o órgão gerenciador da ata antes de colocá-la em vigor'
          USING ERRCODE = 'check_violation', CONSTRAINT = 'price_registrations_activation';
      END IF;
      IF NEW.role = 'gerenciador' THEN
        SELECT i.number, i.registered_quantity, coalesce(sum(a.quantity), 0) AS allocated INTO bad
        FROM contracts.price_registration_items i
        LEFT JOIN contracts.price_registration_item_allocations a
          ON a.tenant_id = i.tenant_id AND a.item_id = i.id
        WHERE i.tenant_id = NEW.tenant_id AND i.price_registration_id = NEW.id
        GROUP BY i.id, i.number, i.registered_quantity
        HAVING coalesce(sum(a.quantity), 0) <> i.registered_quantity
        ORDER BY i.number LIMIT 1;
        IF bad IS NOT NULL THEN
          RAISE EXCEPTION 'item %: a distribuição entre gerenciador e participantes (%) difere da quantidade registrada (%)',
            bad.number, bad.allocated, bad.registered_quantity
            USING ERRCODE = 'check_violation', CONSTRAINT = 'price_registrations_activation';
        END IF;
      END IF;
      NEW.activated_at := now();
      NEW.activated_by := coalesce(NEW.updated_by, core.current_user_id());
    END IF;
  END IF;
  IF OLD.status <> 'rascunho'
     AND (NEW.starts_on IS DISTINCT FROM OLD.starts_on OR NEW.ends_on IS DISTINCT FROM OLD.ends_on)
     AND NOT contracts.ledger_writing() THEN
    RAISE EXCEPTION 'depois da entrada em vigor, a vigência da ata só muda pelo livro de vigência (prorrogação ou correção)'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'price_registrations_term_locked';
  END IF;
  IF OLD.status <> 'rascunho' AND NEW.role IS DISTINCT FROM OLD.role THEN
    RAISE EXCEPTION 'o papel do órgão na ata não muda depois da entrada em vigor'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'price_registrations_role_locked';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER guard_price_registration BEFORE UPDATE ON contracts.price_registrations
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_price_registration();
--> statement-breakpoint
-- Ata nova sempre nasce em rascunho.
CREATE FUNCTION contracts.guard_price_registration_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status <> 'rascunho' THEN
    RAISE EXCEPTION 'a ata nasce em rascunho e entra em vigor depois de conferida'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'price_registrations_transition';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER guard_price_registration_insert BEFORE INSERT ON contracts.price_registrations
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_price_registration_insert();
--> statement-breakpoint
-- Na entrada em vigor, os livros recebem a vigência original, o preço original de cada item e o
-- registro da quantidade de cada parte (da distribuição planejada).
CREATE FUNCTION contracts.open_price_registration_ledgers() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  actor uuid := coalesce(NEW.activated_by, NEW.updated_by, NEW.created_by);
  previous text := coalesce(current_setting('contracts.ledger_write', true), '');
BEGIN
  IF OLD.status = 'rascunho' AND NEW.status = 'vigente' THEN
    PERFORM set_config('contracts.ledger_write', 'on', true);
    INSERT INTO contracts.price_registration_term_entries
      (tenant_id, price_registration_id, kind, starts_on, ends_on, effective_on, reason, created_by)
    VALUES (NEW.tenant_id, NEW.id, 'original', NEW.starts_on, NEW.ends_on,
      coalesce(NEW.signed_on, NEW.starts_on), 'Vigência original da ata', actor);
    INSERT INTO contracts.price_registration_price_entries
      (tenant_id, price_registration_id, item_id, kind, unit_price, effective_on, reason, created_by)
    SELECT i.tenant_id, i.price_registration_id, i.id, 'original', i.unit_price, NEW.starts_on,
      'Preço registrado na ata', actor
    FROM contracts.price_registration_items i
    WHERE i.tenant_id = NEW.tenant_id AND i.price_registration_id = NEW.id;
    INSERT INTO contracts.price_registration_quantity_entries
      (tenant_id, price_registration_id, item_id, party_id, kind, quantity, effective_on, reason, created_by)
    SELECT a.tenant_id, a.price_registration_id, a.item_id, a.party_id, 'registro', a.quantity,
      NEW.starts_on, 'Quantidade registrada na ata', actor
    FROM contracts.price_registration_item_allocations a
    WHERE a.tenant_id = NEW.tenant_id AND a.price_registration_id = NEW.id;
    PERFORM set_config('contracts.ledger_write', previous, true);
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER open_price_registration_ledgers AFTER UPDATE OF status ON contracts.price_registrations
  FOR EACH ROW EXECUTE FUNCTION contracts.open_price_registration_ledgers();
--> statement-breakpoint
-- Situação da ata para os registros filhos (trava a ata quando pedida).
CREATE FUNCTION contracts.price_registration_status(p_tenant uuid, p_registration uuid, p_lock boolean DEFAULT false)
RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  st text;
BEGIN
  IF p_lock THEN
    SELECT status INTO st FROM contracts.price_registrations
    WHERE tenant_id = p_tenant AND id = p_registration FOR UPDATE;
  ELSE
    SELECT status INTO st FROM contracts.price_registrations
    WHERE tenant_id = p_tenant AND id = p_registration;
  END IF;
  RETURN st;
END
$$;
--> statement-breakpoint
-- Depois da entrada em vigor: itens não entram nem saem (Decreto 11.462, art. 23), quantidade
-- registrada fica fixa e o preço só muda pelo livro de preços; a distribuição planejada congela;
-- partes e fornecedores não são apagados (saem por situação).
CREATE FUNCTION contracts.guard_price_registration_children() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  rec record := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  st text := contracts.price_registration_status(rec.tenant_id, rec.price_registration_id);
BEGIN
  IF st IS DISTINCT FROM 'rascunho' AND NOT contracts.ledger_writing() THEN
    IF TG_TABLE_NAME = 'price_registration_items' THEN
      IF TG_OP <> 'UPDATE'
         OR NEW.registered_quantity IS DISTINCT FROM OLD.registered_quantity
         OR NEW.unit_price IS DISTINCT FROM OLD.unit_price THEN
        RAISE EXCEPTION 'depois da entrada em vigor, itens não entram nem saem, a quantidade registrada não muda e o preço só muda por revisão'
          USING ERRCODE = 'check_violation', CONSTRAINT = 'price_registration_items_locked';
      END IF;
    ELSIF TG_TABLE_NAME = 'price_registration_item_allocations' THEN
      RAISE EXCEPTION 'depois da entrada em vigor, a distribuição muda só por remanejamento'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'price_registration_item_allocations_locked';
    ELSIF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'depois da entrada em vigor, partes e fornecedores saem por situação, não por exclusão'
        USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_locked';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER guard_price_registration_children BEFORE INSERT OR UPDATE OR DELETE ON contracts.price_registration_items
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_price_registration_children();
--> statement-breakpoint
CREATE TRIGGER guard_price_registration_children BEFORE INSERT OR UPDATE OR DELETE ON contracts.price_registration_item_allocations
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_price_registration_children();
--> statement-breakpoint
CREATE TRIGGER guard_price_registration_children BEFORE DELETE ON contracts.price_registration_parties
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_price_registration_children();
--> statement-breakpoint
CREATE TRIGGER guard_price_registration_children BEFORE DELETE ON contracts.price_registration_suppliers
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_price_registration_children();
--> statement-breakpoint
-- A distribuição planejada só vale para gerenciador e participantes.
CREATE FUNCTION contracts.guard_price_registration_allocation() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  k text;
BEGIN
  SELECT kind INTO k FROM contracts.price_registration_parties
  WHERE tenant_id = NEW.tenant_id AND id = NEW.party_id;
  IF k NOT IN ('gerenciador', 'participante') THEN
    RAISE EXCEPTION 'só gerenciador e participantes recebem quantidade registrada; o não participante recebe por adesão'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'price_registration_item_allocations_party';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER guard_price_registration_allocation BEFORE INSERT OR UPDATE ON contracts.price_registration_item_allocations
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_price_registration_allocation();
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Livro de vigência: prorrogação só estende, por até igual período na Lei 14.133 (art. 84)
-- ---------------------------------------------------------------------------
CREATE FUNCTION contracts.before_pr_term_entry() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  pr record;
  corrected record;
BEGIN
  SELECT * INTO pr FROM contracts.price_registrations
  WHERE tenant_id = NEW.tenant_id AND id = NEW.price_registration_id FOR UPDATE;
  IF NEW.kind = 'original' THEN
    IF NOT contracts.ledger_writing() THEN
      RAISE EXCEPTION 'a vigência original é gravada na entrada em vigor da ata'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'price_registration_term_entries_original';
    END IF;
    RETURN NEW;
  END IF;
  IF pr.status NOT IN ('vigente', 'suspensa') THEN
    RAISE EXCEPTION 'só ata vigente ou suspensa tem a vigência alterada (situação: %)', pr.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'price_registration_term_entries_state';
  END IF;
  IF NEW.kind = 'prorrogacao' AND NEW.ends_on <= pr.ends_on THEN
    RAISE EXCEPTION 'a prorrogação precisa estender a vigência (fim atual: %)', to_char(pr.ends_on, 'DD/MM/YYYY')
      USING ERRCODE = 'check_violation', CONSTRAINT = 'price_registration_term_entries_extend';
  END IF;
  IF NEW.kind = 'correcao' THEN
    SELECT * INTO corrected FROM contracts.price_registration_term_entries
    WHERE tenant_id = NEW.tenant_id AND id = NEW.corrects_entry_id;
    IF corrected.kind = 'correcao' THEN
      RAISE EXCEPTION 'corrija o lançamento original ou a prorrogação, não outra correção'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'price_registration_term_entries_correction';
    END IF;
  END IF;
  IF pr.legal_regime = 'lei_14133' AND NEW.ends_on > (pr.starts_on + interval '2 years' - interval '1 day')::date THEN
    RAISE EXCEPTION 'a vigência da ata é de um ano, prorrogável por igual período (art. 84 da Lei 14.133/2021): o fim não passa de %',
      to_char((pr.starts_on + interval '2 years' - interval '1 day')::date, 'DD/MM/YYYY')
      USING ERRCODE = 'check_violation', CONSTRAINT = 'price_registration_term_entries_limit';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER before_pr_term_entry BEFORE INSERT ON contracts.price_registration_term_entries
  FOR EACH ROW EXECUTE FUNCTION contracts.before_pr_term_entry();
--> statement-breakpoint
CREATE FUNCTION contracts.after_pr_term_entry() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  previous text := coalesce(current_setting('contracts.ledger_write', true), '');
BEGIN
  IF NEW.kind <> 'original' THEN
    PERFORM set_config('contracts.ledger_write', 'on', true);
    UPDATE contracts.price_registrations SET ends_on = NEW.ends_on, updated_by = NEW.created_by
    WHERE tenant_id = NEW.tenant_id AND id = NEW.price_registration_id;
    PERFORM set_config('contracts.ledger_write', previous, true);
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER after_pr_term_entry AFTER INSERT ON contracts.price_registration_term_entries
  FOR EACH ROW EXECUTE FUNCTION contracts.after_pr_term_entry();
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Livro de preços: preço vigente numa data e cópia no item
-- ---------------------------------------------------------------------------
CREATE FUNCTION contracts.pr_item_price_on(p_tenant uuid, p_item uuid, p_on date) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT coalesce(
    (SELECT e.unit_price FROM contracts.price_registration_price_entries e
     WHERE e.tenant_id = p_tenant AND e.item_id = p_item AND e.effective_on <= p_on
     ORDER BY e.effective_on DESC, e.created_at DESC, e.id DESC LIMIT 1),
    (SELECT e.unit_price FROM contracts.price_registration_price_entries e
     WHERE e.tenant_id = p_tenant AND e.item_id = p_item AND e.kind = 'original'),
    (SELECT i.unit_price FROM contracts.price_registration_items i
     WHERE i.tenant_id = p_tenant AND i.id = p_item))
$$;
--> statement-breakpoint
CREATE FUNCTION contracts.before_pr_price_entry() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  st text;
  corrected record;
BEGIN
  PERFORM 1 FROM contracts.price_registration_items
  WHERE tenant_id = NEW.tenant_id AND id = NEW.item_id FOR UPDATE;
  IF NEW.kind = 'original' THEN
    IF NOT contracts.ledger_writing() THEN
      RAISE EXCEPTION 'o preço original é gravado na entrada em vigor da ata'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'price_registration_price_entries_original';
    END IF;
    RETURN NEW;
  END IF;
  st := contracts.price_registration_status(NEW.tenant_id, NEW.price_registration_id);
  IF st NOT IN ('vigente', 'suspensa') THEN
    RAISE EXCEPTION 'só ata vigente ou suspensa tem preço revisto (situação: %)', st
      USING ERRCODE = 'check_violation', CONSTRAINT = 'price_registration_price_entries_state';
  END IF;
  IF NEW.kind = 'correcao' THEN
    SELECT * INTO corrected FROM contracts.price_registration_price_entries
    WHERE tenant_id = NEW.tenant_id AND id = NEW.corrects_entry_id;
    IF corrected.item_id <> NEW.item_id OR corrected.kind = 'correcao' THEN
      RAISE EXCEPTION 'a correção aponta um lançamento de preço do mesmo item que não seja outra correção'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'price_registration_price_entries_correction';
    END IF;
    -- a correção vale a partir da mesma data do lançamento corrigido
    NEW.effective_on := corrected.effective_on;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER before_pr_price_entry BEFORE INSERT ON contracts.price_registration_price_entries
  FOR EACH ROW EXECUTE FUNCTION contracts.before_pr_price_entry();
--> statement-breakpoint
CREATE FUNCTION contracts.after_pr_price_entry() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  previous text := coalesce(current_setting('contracts.ledger_write', true), '');
  latest numeric;
BEGIN
  SELECT e.unit_price INTO latest FROM contracts.price_registration_price_entries e
  WHERE e.tenant_id = NEW.tenant_id AND e.item_id = NEW.item_id
  ORDER BY e.effective_on DESC, e.created_at DESC, e.id DESC LIMIT 1;
  PERFORM set_config('contracts.ledger_write', 'on', true);
  UPDATE contracts.price_registration_items SET unit_price = latest
  WHERE tenant_id = NEW.tenant_id AND id = NEW.item_id AND unit_price IS DISTINCT FROM latest;
  PERFORM set_config('contracts.ledger_write', previous, true);
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER after_pr_price_entry AFTER INSERT ON contracts.price_registration_price_entries
  FOR EACH ROW EXECUTE FUNCTION contracts.after_pr_price_entry();
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Livro de quantidades: saldos por parte e trava
-- ---------------------------------------------------------------------------
-- Cada lançamento cai num saldo: distribuído, reservado, consumido ou cancelado. A correção cai
-- no saldo do lançamento corrigido, com o sinal informado.
CREATE VIEW contracts.price_registration_quantity_buckets WITH (security_invoker = true) AS
SELECT e.tenant_id, e.price_registration_id, e.item_id, e.party_id, e.id AS entry_id,
  CASE coalesce(c.kind, e.kind)
    WHEN 'registro' THEN 'distribuido' WHEN 'remanejamento_entrada' THEN 'distribuido'
    WHEN 'remanejamento_saida' THEN 'distribuido'
    WHEN 'reserva' THEN 'reservado' WHEN 'liberacao' THEN 'reservado'
    WHEN 'consumo' THEN 'consumido' WHEN 'estorno' THEN 'consumido'
    ELSE 'cancelado' END AS bucket,
  CASE
    WHEN e.kind = 'correcao' THEN e.quantity
    WHEN e.kind IN ('remanejamento_saida', 'liberacao', 'estorno') THEN -e.quantity
    ELSE e.quantity END AS signed_quantity
FROM contracts.price_registration_quantity_entries e
LEFT JOIN contracts.price_registration_quantity_entries c
  ON c.tenant_id = e.tenant_id AND c.id = e.corrects_entry_id;
--> statement-breakpoint
-- Saldo de cada parte no item: disponível = distribuído + reservado − consumido − cancelado.
CREATE VIEW contracts.price_registration_party_balances WITH (security_invoker = true) AS
SELECT p.tenant_id, p.price_registration_id, i.id AS item_id, p.id AS party_id, p.kind AS party_kind,
  coalesce(sum(b.signed_quantity) FILTER (WHERE b.bucket = 'distribuido'), 0) AS distributed,
  coalesce(sum(b.signed_quantity) FILTER (WHERE b.bucket = 'reservado'), 0) AS reserved,
  coalesce(sum(b.signed_quantity) FILTER (WHERE b.bucket = 'consumido'), 0) AS consumed,
  coalesce(sum(b.signed_quantity) FILTER (WHERE b.bucket = 'cancelado'), 0) AS cancelled,
  coalesce(sum(b.signed_quantity) FILTER (WHERE b.bucket IN ('distribuido', 'reservado')), 0)
    - coalesce(sum(b.signed_quantity) FILTER (WHERE b.bucket IN ('consumido', 'cancelado')), 0) AS available
FROM contracts.price_registration_parties p
JOIN contracts.price_registration_items i
  ON i.tenant_id = p.tenant_id AND i.price_registration_id = p.price_registration_id
LEFT JOIN contracts.price_registration_quantity_buckets b
  ON b.tenant_id = p.tenant_id AND b.item_id = i.id AND b.party_id = p.id
GROUP BY p.tenant_id, p.price_registration_id, i.id, p.id, p.kind;
--> statement-breakpoint
-- Totais por item: registrado, distribuído a gerenciador e participantes, uso das adesões
-- (reservado ou recebido por não participantes), consumido, cancelado e disponível.
CREATE VIEW contracts.price_registration_item_balances WITH (security_invoker = true) AS
SELECT i.tenant_id, i.price_registration_id, i.id AS item_id, i.number, i.registered_quantity,
  i.unit_price,
  coalesce(sum(pb.distributed) FILTER (WHERE pb.party_kind <> 'nao_participante'), 0) AS distributed,
  coalesce(sum(pb.distributed + pb.reserved) FILTER (WHERE pb.party_kind = 'nao_participante'), 0) AS accession_used,
  coalesce(sum(pb.reserved), 0) AS reserved,
  coalesce(sum(pb.consumed), 0) AS consumed,
  coalesce(sum(pb.cancelled), 0) AS cancelled,
  coalesce(sum(pb.available), 0) AS available,
  coalesce(sum(pb.available) FILTER (WHERE pb.party_kind <> 'nao_participante'), 0) AS available_participants
FROM contracts.price_registration_items i
LEFT JOIN contracts.price_registration_party_balances pb
  ON pb.tenant_id = i.tenant_id AND pb.item_id = i.id
GROUP BY i.tenant_id, i.price_registration_id, i.id, i.number, i.registered_quantity, i.unit_price;
--> statement-breakpoint
-- Antes do lançamento: trava o item (lançamentos do mesmo item ficam em fila), confere a
-- situação da ata e do item e o tipo da parte.
CREATE FUNCTION contracts.before_pr_quantity_entry() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  item record;
  st text;
  party_kind text;
  corrected record;
BEGIN
  SELECT * INTO item FROM contracts.price_registration_items
  WHERE tenant_id = NEW.tenant_id AND id = NEW.item_id FOR UPDATE;
  st := contracts.price_registration_status(NEW.tenant_id, NEW.price_registration_id);
  SELECT kind INTO party_kind FROM contracts.price_registration_parties
  WHERE tenant_id = NEW.tenant_id AND id = NEW.party_id;
  IF NEW.kind = 'correcao' THEN
    SELECT * INTO corrected FROM contracts.price_registration_quantity_entries
    WHERE tenant_id = NEW.tenant_id AND id = NEW.corrects_entry_id;
    IF corrected.kind = 'correcao' OR corrected.item_id <> NEW.item_id OR corrected.party_id <> NEW.party_id THEN
      RAISE EXCEPTION 'a correção aponta um lançamento do mesmo item e da mesma parte que não seja outra correção'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'price_registration_quantity_entries_correction';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.kind = 'registro' THEN
    IF NOT contracts.ledger_writing() THEN
      RAISE EXCEPTION 'o registro das quantidades é gravado na entrada em vigor da ata'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'price_registration_quantity_entries_registro';
    END IF;
    RETURN NEW;
  END IF;
  IF st = 'rascunho' OR st = 'cancelada' THEN
    RAISE EXCEPTION 'a ata está em "%": não recebe movimentação de quantidades', st
      USING ERRCODE = 'check_violation', CONSTRAINT = 'price_registration_quantity_entries_state';
  END IF;
  IF NEW.kind IN ('reserva', 'remanejamento_entrada', 'remanejamento_saida') AND st <> 'vigente' THEN
    RAISE EXCEPTION 'só ata vigente recebe adesão ou remanejamento (situação: %)', st
      USING ERRCODE = 'check_violation', CONSTRAINT = 'price_registration_quantity_entries_state';
  END IF;
  IF NEW.kind = 'consumo' AND st = 'suspensa' THEN
    RAISE EXCEPTION 'ata suspensa não recebe novas contratações'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'price_registration_quantity_entries_state';
  END IF;
  IF NEW.kind IN ('reserva', 'consumo') AND item.status <> 'ativo' THEN
    RAISE EXCEPTION 'o item % está "%": não recebe adesão nem contratação', item.number, item.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'price_registration_quantity_entries_item_state';
  END IF;
  IF NEW.kind IN ('reserva', 'liberacao') AND party_kind <> 'nao_participante' THEN
    RAISE EXCEPTION 'reserva e liberação são de adesão (órgão não participante)'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'price_registration_quantity_entries_party';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER before_pr_quantity_entry BEFORE INSERT ON contracts.price_registration_quantity_entries
  FOR EACH ROW EXECUTE FUNCTION contracts.before_pr_quantity_entry();
--> statement-breakpoint
-- Depois do lançamento (o item já está travado): nenhum saldo da parte fica negativo.
CREATE FUNCTION contracts.after_pr_quantity_entry() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  b record;
  num integer;
BEGIN
  SELECT * INTO b FROM contracts.price_registration_party_balances
  WHERE tenant_id = NEW.tenant_id AND item_id = NEW.item_id AND party_id = NEW.party_id;
  IF b.available < 0 OR b.distributed < 0 OR b.reserved < 0 OR b.consumed < 0 OR b.cancelled < 0 THEN
    SELECT number INTO num FROM contracts.price_registration_items
    WHERE tenant_id = NEW.tenant_id AND id = NEW.item_id;
    RAISE EXCEPTION 'saldo insuficiente no item %: disponível %, lançamento de % (%)',
      num, round(b.available + CASE WHEN NEW.kind IN ('consumo', 'cancelamento', 'remanejamento_saida', 'liberacao') THEN NEW.quantity ELSE 0 END, 4),
      round(NEW.quantity, 4), NEW.kind
      USING ERRCODE = 'check_violation', CONSTRAINT = 'price_registration_quantity_entries_balance';
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER after_pr_quantity_entry AFTER INSERT ON contracts.price_registration_quantity_entries
  FOR EACH ROW EXECUTE FUNCTION contracts.after_pr_quantity_entry();
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Procedimentos: numeração por ata, trilha e ano
-- ---------------------------------------------------------------------------
CREATE FUNCTION contracts.before_pr_request() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM 1 FROM contracts.price_registrations
    WHERE tenant_id = NEW.tenant_id AND id = NEW.price_registration_id FOR UPDATE;
    NEW.year := coalesce(NEW.year, extract(year FROM NEW.requested_on)::integer);
    SELECT coalesce(max(number), 0) + 1 INTO NEW.number FROM contracts.price_registration_requests
    WHERE tenant_id = NEW.tenant_id AND price_registration_id = NEW.price_registration_id
      AND track = NEW.track AND year = NEW.year;
  ELSIF NEW.number IS DISTINCT FROM OLD.number OR NEW.year IS DISTINCT FROM OLD.year
     OR NEW.track IS DISTINCT FROM OLD.track OR NEW.price_registration_id IS DISTINCT FROM OLD.price_registration_id THEN
    RAISE EXCEPTION 'número, ano, trilha e ata do procedimento não mudam'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'price_registration_requests_identity';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER before_pr_request BEFORE INSERT OR UPDATE ON contracts.price_registration_requests
  FOR EACH ROW EXECUTE FUNCTION contracts.before_pr_request();
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Contratação decorrente: vínculo, consumo na aprovação e estorno no cancelamento
-- ---------------------------------------------------------------------------
-- O item do contrato aponta item da mesma ata do contrato; o vínculo com a ata só muda em
-- rascunho.
CREATE FUNCTION contracts.guard_contract_item_registration() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  c record;
  linked uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.price_registration_item_id IS NOT DISTINCT FROM OLD.price_registration_item_id THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' AND NEW.price_registration_item_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT status, price_registration_id INTO c FROM contracts.contracts
  WHERE tenant_id = NEW.tenant_id AND id = NEW.contract_id;
  IF NEW.price_registration_item_id IS NOT NULL THEN
    SELECT price_registration_id INTO linked FROM contracts.price_registration_items
    WHERE tenant_id = NEW.tenant_id AND id = NEW.price_registration_item_id;
    IF c.price_registration_id IS DISTINCT FROM linked THEN
      RAISE EXCEPTION 'o item da ata não é da ata ligada ao contrato'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_items_price_registration';
    END IF;
  END IF;
  -- depois da aprovação o consumo já foi lançado: ligar, trocar ou desfazer o vínculo
  -- deixaria o livro de quantidades sem o contrato correspondente
  IF c.status <> 'draft' AND NOT contracts.ledger_writing() THEN
    RAISE EXCEPTION 'o vínculo do item com a ata só muda enquanto o contrato está em rascunho'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_items_price_registration_locked';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER guard_contract_item_registration BEFORE INSERT OR UPDATE OF price_registration_item_id ON contracts.contract_items
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_contract_item_registration();
--> statement-breakpoint
CREATE FUNCTION contracts.guard_contract_registration() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  req record;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status <> 'draft'
     AND (NEW.price_registration_id IS DISTINCT FROM OLD.price_registration_id
       OR NEW.price_registration_request_id IS DISTINCT FROM OLD.price_registration_request_id) THEN
    RAISE EXCEPTION 'o vínculo do contrato com a ata só muda em rascunho'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contracts_price_registration_locked';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.price_registration_id IS DISTINCT FROM OLD.price_registration_id
     AND EXISTS (SELECT 1 FROM contracts.contract_items ci
                 WHERE ci.tenant_id = NEW.tenant_id AND ci.contract_id = NEW.id
                   AND ci.price_registration_item_id IS NOT NULL) THEN
    RAISE EXCEPTION 'desfaça o vínculo dos itens com a ata antes de trocar a ata do contrato'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contracts_price_registration_items';
  END IF;
  IF NEW.price_registration_request_id IS NOT NULL THEN
    SELECT price_registration_id, track INTO req FROM contracts.price_registration_requests
    WHERE tenant_id = NEW.tenant_id AND id = NEW.price_registration_request_id;
    IF req.price_registration_id IS DISTINCT FROM NEW.price_registration_id
       OR req.track NOT IN ('adesao_solicitada', 'adesao_recebida') THEN
      RAISE EXCEPTION 'a adesão informada não é desta ata'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'contracts_price_registration_request';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER guard_contract_registration BEFORE INSERT OR UPDATE OF price_registration_id, price_registration_request_id ON contracts.contracts
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_contract_registration();
--> statement-breakpoint
-- Aprovação do contrato decorrente: consome a quantidade de cada item ligado, na parte do órgão
-- contratante (a entidade do contrato). Cancelamento: estorna o consumo líquido.
CREATE FUNCTION contracts.track_contract_registration() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  party uuid;
  actor uuid := coalesce(NEW.approved_by, NEW.updated_by, NEW.created_by);
  r record;
BEGIN
  IF NEW.price_registration_id IS NULL THEN
    RETURN NULL;
  END IF;
  IF NEW.status NOT IN ('draft', 'cancelled') AND (TG_OP = 'INSERT' OR OLD.status = 'draft') THEN
    IF NEW.price_registration_request_id IS NOT NULL THEN
      SELECT party_id INTO party FROM contracts.price_registration_requests
      WHERE tenant_id = NEW.tenant_id AND id = NEW.price_registration_request_id;
    ELSE
      SELECT id INTO party FROM contracts.price_registration_parties
      WHERE tenant_id = NEW.tenant_id AND price_registration_id = NEW.price_registration_id
        AND organization_id = NEW.organization_id;
    END IF;
    IF party IS NULL AND EXISTS (SELECT 1 FROM contracts.contract_items ci
        WHERE ci.tenant_id = NEW.tenant_id AND ci.contract_id = NEW.id AND ci.price_registration_item_id IS NOT NULL) THEN
      RAISE EXCEPTION 'a entidade do contrato não é parte da ata: inclua-a como participante ou registre a adesão'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'contracts_price_registration_party';
    END IF;
    INSERT INTO contracts.price_registration_quantity_entries
      (tenant_id, price_registration_id, item_id, party_id, kind, quantity, effective_on,
       request_id, contract_id, contract_item_id, reason, idempotency_key, created_by)
    SELECT ci.tenant_id, NEW.price_registration_id, ci.price_registration_item_id, party, 'consumo',
      ci.quantity, coalesce(NEW.signed_on, NEW.starts_on), NEW.price_registration_request_id,
      NEW.id, ci.id, format('Contrato %s aprovado', NEW.number),
      'consumo:' || ci.id::text, actor
    FROM contracts.contract_items ci
    WHERE ci.tenant_id = NEW.tenant_id AND ci.contract_id = NEW.id
      AND ci.price_registration_item_id IS NOT NULL AND ci.quantity > 0
    ORDER BY ci.position;
    IF NEW.price_registration_request_id IS NOT NULL THEN
      UPDATE contracts.price_registration_requests SET status = 'contratada', updated_by = actor
      WHERE tenant_id = NEW.tenant_id AND id = NEW.price_registration_request_id AND status = 'autorizada';
    END IF;
  ELSIF TG_OP = 'UPDATE' AND NEW.status = 'cancelled' AND OLD.status <> 'cancelled' THEN
    FOR r IN
      SELECT b.item_id, b.party_id, e.contract_item_id, sum(b.signed_quantity) AS net
      FROM contracts.price_registration_quantity_entries e
      JOIN contracts.price_registration_quantity_buckets b
        ON b.tenant_id = e.tenant_id AND b.entry_id = e.id
      WHERE e.tenant_id = NEW.tenant_id AND e.contract_id = NEW.id AND b.bucket = 'consumido'
      GROUP BY b.item_id, b.party_id, e.contract_item_id
      HAVING sum(b.signed_quantity) > 0
    LOOP
      INSERT INTO contracts.price_registration_quantity_entries
        (tenant_id, price_registration_id, item_id, party_id, kind, quantity, effective_on,
         request_id, contract_id, contract_item_id, reason, idempotency_key, created_by)
      VALUES (NEW.tenant_id, NEW.price_registration_id, r.item_id, r.party_id, 'estorno', r.net,
        (now() AT TIME ZONE 'America/Sao_Paulo')::date, NEW.price_registration_request_id, NEW.id,
        r.contract_item_id, format('Contrato %s cancelado', NEW.number),
        'estorno:' || r.contract_item_id::text, coalesce(NEW.updated_by, actor));
    END LOOP;
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER track_contract_registration AFTER INSERT OR UPDATE OF status ON contracts.contracts
  FOR EACH ROW EXECUTE FUNCTION contracts.track_contract_registration();
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Histórico (somente inserção)
-- ---------------------------------------------------------------------------
CREATE FUNCTION contracts.track_price_registration_record() RETURNS trigger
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
  INSERT INTO contracts.price_registration_history
    (tenant_id, price_registration_id, record_type, record_id, action, from_status, to_status,
     changes, reason, actor_user_id)
  VALUES (NEW.tenant_id,
    CASE WHEN TG_TABLE_NAME = 'price_registrations' THEN NEW.id
      ELSE (rec ->> 'price_registration_id')::uuid END,
    TG_TABLE_NAME, NEW.id,
    CASE WHEN TG_OP = 'INSERT' THEN 'created' ELSE 'updated' END,
    CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ->> 'status' END,
    rec ->> 'status', diff,
    CASE WHEN TG_OP = 'UPDATE' THEN rec ->> 'status_reason' END,
    coalesce((rec ->> 'updated_by')::uuid, (rec ->> 'created_by')::uuid, core.current_user_id()));
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER track_price_registration_record AFTER INSERT OR UPDATE ON contracts.price_registrations
  FOR EACH ROW EXECUTE FUNCTION contracts.track_price_registration_record();
--> statement-breakpoint
CREATE TRIGGER track_price_registration_record AFTER INSERT OR UPDATE ON contracts.price_registration_parties
  FOR EACH ROW EXECUTE FUNCTION contracts.track_price_registration_record();
--> statement-breakpoint
CREATE TRIGGER track_price_registration_record AFTER INSERT OR UPDATE ON contracts.price_registration_suppliers
  FOR EACH ROW EXECUTE FUNCTION contracts.track_price_registration_record();
--> statement-breakpoint
CREATE TRIGGER track_price_registration_record AFTER INSERT OR UPDATE ON contracts.price_registration_items
  FOR EACH ROW EXECUTE FUNCTION contracts.track_price_registration_record();
--> statement-breakpoint
CREATE TRIGGER track_price_registration_record AFTER INSERT OR UPDATE ON contracts.price_registration_requests
  FOR EACH ROW EXECUTE FUNCTION contracts.track_price_registration_record();
--> statement-breakpoint
CREATE TRIGGER track_price_registration_record AFTER INSERT OR UPDATE ON contracts.price_registration_documents
  FOR EACH ROW EXECUTE FUNCTION contracts.track_price_registration_record();
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Regras e fluxos padrão do órgão (a migração e o seed chamam a mesma função). Idempotente.
-- ---------------------------------------------------------------------------
CREATE FUNCTION contracts.seed_price_registration_defaults(p_tenant uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  tpl uuid;
  tr text;
  steps text[];
  optional text[];
  i integer;
  role_of jsonb := '{"registro": "contracts_office", "analise_documental": "contracts_office",
    "consulta_gerenciador": "contracts_office", "aceite_fornecedor": "contracts_office",
    "concordancia_orgao": "contracts_office", "negociacao": "contracts_office",
    "notificacao_defesa": "contracts_office", "analise_financeira": "finance",
    "analise_juridica": "legal", "decisao": "competent_authority",
    "publicacao": "contracts_office", "encerramento": "contracts_office"}';
BEGIN
  INSERT INTO contracts.price_registration_rules
    (tenant_id, code, name, regulation, legal_basis, valid_from, per_agency_limit_pct,
     total_limit_multiple, accession_contract_days, renews_quantities_on_extension,
     federal_blocked_from_subnational, municipal_requires_bidding, additions_consume_balance,
     exceptions, is_system)
  VALUES (p_tenant, 'lei_14133_art86', 'Lei 14.133/2021, art. 86 (regra geral)', NULL,
    'Lei 14.133/2021, art. 86, §§ 2º a 5º e 8º (com a Lei 14.770/2023); prazo de 90 dias do Decreto 11.462/2023, art. 31, § 2º, como referência',
    '2021-04-01', 50, 2, 90, false, true, true, false,
    'Sem limite total para aquisição emergencial de medicamentos e material de consumo médico-hospitalar pelo Ministério da Saúde e para bens de transferências voluntárias (art. 86, §§ 6º e 7º). O regulamento local pode fixar outra regra por cima desta.',
    true)
  ON CONFLICT (tenant_id, code) DO NOTHING;

  FOREACH tr IN ARRAY ARRAY['adesao_recebida', 'adesao_solicitada', 'remanejamento', 'revisao_preco', 'cancelamento'] LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM contracts.change_workflow_templates
      WHERE tenant_id = p_tenant AND track = tr AND is_default);
    steps := CASE tr
      WHEN 'adesao_recebida' THEN ARRAY['registro', 'analise_documental', 'aceite_fornecedor', 'analise_juridica', 'decisao', 'encerramento']
      WHEN 'adesao_solicitada' THEN ARRAY['registro', 'analise_documental', 'consulta_gerenciador', 'aceite_fornecedor', 'analise_juridica', 'decisao', 'encerramento']
      WHEN 'remanejamento' THEN ARRAY['registro', 'concordancia_orgao', 'aceite_fornecedor', 'decisao', 'encerramento']
      WHEN 'revisao_preco' THEN ARRAY['registro', 'analise_documental', 'negociacao', 'analise_juridica', 'decisao', 'publicacao', 'encerramento']
      ELSE ARRAY['registro', 'notificacao_defesa', 'analise_juridica', 'decisao', 'publicacao', 'encerramento'] END;
    optional := CASE tr
      WHEN 'remanejamento' THEN ARRAY['aceite_fornecedor']
      WHEN 'cancelamento' THEN ARRAY['publicacao']
      WHEN 'revisao_preco' THEN ARRAY['analise_juridica', 'publicacao']
      ELSE ARRAY['analise_juridica'] END;
    INSERT INTO contracts.change_workflow_templates (tenant_id, track, name, is_default)
    VALUES (p_tenant, tr, 'Fluxo padrão', true)
    RETURNING id INTO tpl;
    FOR i IN 1 .. array_length(steps, 1) LOOP
      INSERT INTO contracts.change_workflow_steps (tenant_id, template_id, position, step_code, role_code, due_days, required)
      VALUES (p_tenant, tpl, i, steps[i], role_of ->> steps[i],
        CASE WHEN steps[i] IN ('registro', 'encerramento', 'publicacao') THEN NULL
             WHEN steps[i] = 'decisao' THEN 10 ELSE 5 END,
        NOT (steps[i] = ANY (optional)));
    END LOOP;
  END LOOP;
END
$$;
--> statement-breakpoint
SELECT contracts.seed_price_registration_defaults(id) FROM core.tenants;
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- RLS e privilégios
-- ---------------------------------------------------------------------------
SELECT core.apply_tenant_rls('contracts.external_agencies');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.price_registrations');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.price_registration_term_entries');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.price_registration_parties');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.price_registration_suppliers');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.price_registration_items');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.price_registration_item_allocations');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.price_registration_requests');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.price_registration_request_lines');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.price_registration_request_steps');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.price_registration_price_entries');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.price_registration_quantity_entries');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.price_registration_rules');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.price_registration_documents');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.price_registration_history');
--> statement-breakpoint
-- Nada registrado é apagado: atas, procedimentos, regras, documentos e órgãos externos saem por
-- situação ou desativação. Itens, distribuição, partes e fornecedores só saem no rascunho.
REVOKE DELETE, TRUNCATE ON contracts.external_agencies, contracts.price_registrations,
  contracts.price_registration_requests, contracts.price_registration_rules,
  contracts.price_registration_documents
  FROM nexmind_app;
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON contracts.price_registration_term_entries,
  contracts.price_registration_price_entries, contracts.price_registration_quantity_entries,
  contracts.price_registration_request_steps, contracts.price_registration_history
  FROM nexmind_app;
--> statement-breakpoint
CREATE TRIGGER price_registration_term_entries_immutable BEFORE UPDATE OR DELETE ON contracts.price_registration_term_entries
  FOR EACH ROW EXECUTE FUNCTION core.forbid_change();
--> statement-breakpoint
CREATE TRIGGER price_registration_price_entries_immutable BEFORE UPDATE OR DELETE ON contracts.price_registration_price_entries
  FOR EACH ROW EXECUTE FUNCTION core.forbid_change();
--> statement-breakpoint
CREATE TRIGGER price_registration_quantity_entries_immutable BEFORE UPDATE OR DELETE ON contracts.price_registration_quantity_entries
  FOR EACH ROW EXECUTE FUNCTION core.forbid_change();
--> statement-breakpoint
CREATE TRIGGER price_registration_request_steps_immutable BEFORE UPDATE OR DELETE ON contracts.price_registration_request_steps
  FOR EACH ROW EXECUTE FUNCTION core.forbid_change();
--> statement-breakpoint
CREATE TRIGGER price_registration_history_immutable BEFORE UPDATE OR DELETE ON contracts.price_registration_history
  FOR EACH ROW EXECUTE FUNCTION core.forbid_change();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.external_agencies FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.price_registrations FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.price_registration_parties FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.price_registration_suppliers FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.price_registration_items FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.price_registration_item_allocations FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.price_registration_requests FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.price_registration_request_lines FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.price_registration_rules FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.price_registration_documents FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
GRANT SELECT ON contracts.price_registration_quantity_buckets, contracts.price_registration_party_balances,
  contracts.price_registration_item_balances TO nexmind_app, nexmind_readonly;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION contracts.pr_item_price_on(uuid, uuid, date),
  contracts.price_registration_status(uuid, uuid, boolean) TO nexmind_app;
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Permissões (módulo contracts.price_registration) e segregação
-- ---------------------------------------------------------------------------
INSERT INTO core.permissions (code, module_code, description, requires_reason) VALUES
  ('contracts:price_registration:read', 'contracts.price_registration', 'Consultar atas de registro de preços, itens, saldos e procedimentos', false),
  ('contracts:price_registration:value_read', 'contracts.price_registration', 'Ver valores registrados, contratados e financeiros das atas', false),
  ('contracts:price_registration:create', 'contracts.price_registration', 'Cadastrar atas de registro de preços e órgãos externos', false),
  ('contracts:price_registration:update', 'contracts.price_registration', 'Editar atas, vigência, situação e documentos', true),
  ('contracts:price_registration:manage_items', 'contracts.price_registration', 'Cadastrar itens, preços, fornecedores e cadastro de reserva da ata', false),
  ('contracts:price_registration:manage_parties', 'contracts.price_registration', 'Cadastrar gerenciador, participantes e distribuição das quantidades', false),
  ('contracts:price_registration:configure', 'contracts.price_registration', 'Configurar regras de adesão e fluxos dos procedimentos das atas', false),
  ('contracts:price_registration:export', 'contracts.price_registration', 'Exportar relatórios das atas', false),
  ('contracts:pr_request:create', 'contracts.price_registration', 'Registrar pedidos de adesão, remanejamento, revisão de preço e cancelamento', false),
  ('contracts:pr_request:review', 'contracts.price_registration', 'Registrar manifestações e despachos nos procedimentos das atas', false),
  ('contracts:pr_request:decide', 'contracts.price_registration', 'Autorizar ou recusar adesões, remanejamentos, revisões e cancelamentos', true)
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
ALTER TABLE core.roles NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.role_permissions NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.sod_rules NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Mesma tabela de PRICE_REGISTRATION_ROLE_GRANTS (src/seed/catalog.ts).
WITH grants(role_code, permission_code) AS (
  SELECT 'contracts_office', p FROM unnest(ARRAY['contracts:price_registration:read', 'contracts:price_registration:value_read', 'contracts:price_registration:create', 'contracts:price_registration:update', 'contracts:price_registration:manage_items', 'contracts:price_registration:manage_parties', 'contracts:price_registration:export', 'contracts:pr_request:create', 'contracts:pr_request:review']) p
  UNION ALL
  SELECT 'procurement_agent', p FROM unnest(ARRAY['contracts:price_registration:read', 'contracts:price_registration:value_read', 'contracts:price_registration:create', 'contracts:price_registration:update', 'contracts:price_registration:manage_items', 'contracts:price_registration:manage_parties', 'contracts:pr_request:create']) p
  UNION ALL
  SELECT 'contract_manager', p FROM unnest(ARRAY['contracts:price_registration:read', 'contracts:price_registration:value_read', 'contracts:pr_request:create', 'contracts:pr_request:review']) p
  UNION ALL
  SELECT r, p FROM unnest(ARRAY['finance', 'legal']) r,
    unnest(ARRAY['contracts:price_registration:read', 'contracts:price_registration:value_read', 'contracts:pr_request:review']) p
  UNION ALL
  SELECT 'competent_authority', p FROM unnest(ARRAY['contracts:price_registration:read', 'contracts:price_registration:value_read', 'contracts:pr_request:review', 'contracts:pr_request:decide']) p
  UNION ALL
  SELECT 'tenant_admin', p FROM unnest(ARRAY['contracts:price_registration:read', 'contracts:price_registration:value_read', 'contracts:price_registration:configure', 'contracts:price_registration:export']) p
  UNION ALL
  SELECT r, p FROM unnest(ARRAY['internal_control', 'viewer']) r,
    unnest(ARRAY['contracts:price_registration:read', 'contracts:price_registration:value_read']) p
  UNION ALL
  SELECT r, 'contracts:price_registration:read' FROM unnest(ARRAY['technical_inspector', 'sector_inspector', 'administrative_inspector']) r
)
INSERT INTO core.role_permissions (tenant_id, role_id, permission_id)
SELECT ro.tenant_id, ro.id, pe.id
FROM grants g
JOIN core.roles ro ON ro.code = g.role_code AND ro.is_system
JOIN core.permissions pe ON pe.code = g.permission_code
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Quem registrou o procedimento não o decide.
INSERT INTO core.sod_rules (tenant_id, code, first_permission, second_permission, mode, enabled)
SELECT t.id, 'pr_request_vs_decide', 'contracts:pr_request:create', 'contracts:pr_request:decide', 'block', true
FROM core.tenants t
ON CONFLICT (tenant_id, code) DO NOTHING;
--> statement-breakpoint
ALTER TABLE core.roles FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.role_permissions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.sod_rules FORCE ROW LEVEL SECURITY;
