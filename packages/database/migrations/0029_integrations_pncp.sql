CREATE TABLE "core"."integration_connections" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"connector" text NOT NULL,
	"environment" text DEFAULT 'treinamento' NOT NULL,
	"status" text DEFAULT 'nao_configurado' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"production_enabled_at" timestamp with time zone,
	"production_enabled_by" text,
	"production_evidence" text,
	"segregate_production" boolean DEFAULT true NOT NULL,
	"last_check_at" timestamp with time zone,
	"last_check_status" text,
	"last_success_at" timestamp with time zone,
	"last_failure_at" timestamp with time zone,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "integration_connections_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "integration_connections_connector_key" UNIQUE("tenant_id","connector"),
	CONSTRAINT "integration_connections_connector_check" CHECK ("core"."integration_connections"."connector" in ('pncp')),
	CONSTRAINT "integration_connections_environment_check" CHECK ("core"."integration_connections"."environment" in ('treinamento', 'producao')),
	CONSTRAINT "integration_connections_status_check" CHECK ("core"."integration_connections"."status" in ('nao_configurado', 'pendente_credencial', 'em_homologacao', 'operacional', 'atencao', 'indisponivel', 'credencial_invalida', 'desativado')),
	CONSTRAINT "integration_connections_production_check" CHECK ("core"."integration_connections"."environment" = 'treinamento' or "core"."integration_connections"."production_enabled_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "core"."integration_health_checks" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"connector" text NOT NULL,
	"environment" text NOT NULL,
	"status" text DEFAULT 'pendente' NOT NULL,
	"api_ok" boolean,
	"login_ok" boolean,
	"authorized_ok" boolean,
	"authorized_cnpjs" jsonb,
	"result" text,
	"message" text,
	"http_status" integer,
	"duration_ms" integer,
	"requested_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "integration_health_checks_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "integration_health_checks_status_check" CHECK ("core"."integration_health_checks"."status" in ('pendente', 'concluido')),
	CONSTRAINT "integration_health_checks_result_check" CHECK ("core"."integration_health_checks"."result" is null or "core"."integration_health_checks"."result" in ('ok', 'falha', 'pendente_credencial', 'credencial_invalida', 'nao_autorizado', 'indisponivel')),
	CONSTRAINT "integration_health_checks_done_check" CHECK (("core"."integration_health_checks"."status" = 'concluido') = ("core"."integration_health_checks"."result" is not null and "core"."integration_health_checks"."finished_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "contracts"."pncp_authorizations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"basis" text NOT NULL,
	"basis_description" text NOT NULL,
	"file_id" uuid,
	"responsible_name" text NOT NULL,
	"authorized_on" date NOT NULL,
	"verified_treinamento_at" timestamp with time zone,
	"verified_producao_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "pncp_authorizations_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "pncp_authorizations_basis_check" CHECK ("contracts"."pncp_authorizations"."basis" in ('clausula_contratual', 'termo_autorizacao', 'outro')),
	CONSTRAINT "pncp_authorizations_revoked_check" CHECK (("contracts"."pncp_authorizations"."revoked_at" is null) = ("contracts"."pncp_authorizations"."revoked_reason" is null)),
	CONSTRAINT "pncp_authorizations_text_check" CHECK (length(trim("contracts"."pncp_authorizations"."basis_description")) >= 5 and length(trim("contracts"."pncp_authorizations"."responsible_name")) >= 3)
);
--> statement-breakpoint
CREATE TABLE "contracts"."pncp_domain_mappings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"domain" text NOT NULL,
	"local_value" text NOT NULL,
	"pncp_code" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "pncp_domain_mappings_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "pncp_domain_mappings_key" UNIQUE("tenant_id","domain","local_value"),
	CONSTRAINT "pncp_domain_mappings_code_check" CHECK (length("contracts"."pncp_domain_mappings"."pncp_code") between 1 and 20)
);
--> statement-breakpoint
CREATE TABLE "contracts"."pncp_domain_values" (
	"environment" text NOT NULL,
	"domain" text NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"source" text DEFAULT 'api' NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pncp_domain_values_pkey" PRIMARY KEY("environment","domain","code"),
	CONSTRAINT "pncp_domain_values_environment_check" CHECK ("contracts"."pncp_domain_values"."environment" in ('treinamento', 'producao')),
	CONSTRAINT "pncp_domain_values_source_check" CHECK ("contracts"."pncp_domain_values"."source" in ('api', 'manual'))
);
--> statement-breakpoint
CREATE TABLE "contracts"."pncp_operation_attempts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"operation_id" uuid NOT NULL,
	"step" text NOT NULL,
	"outcome" text NOT NULL,
	"http_status" integer,
	"duration_ms" integer,
	"request" jsonb,
	"response" jsonb,
	"error" text,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pncp_operation_attempts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "pncp_operation_attempts_step_check" CHECK ("contracts"."pncp_operation_attempts"."step" in ('envio', 'arquivo', 'confirmacao', 'reconciliacao')),
	CONSTRAINT "pncp_operation_attempts_outcome_check" CHECK ("contracts"."pncp_operation_attempts"."outcome" in ('sucesso', 'rejeitada', 'falha', 'incerta', 'encontrado', 'nao_encontrado'))
);
--> statement-breakpoint
CREATE TABLE "contracts"."pncp_operations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"environment" text NOT NULL,
	"kind" text NOT NULL,
	"record_type" text NOT NULL,
	"entity_key" text NOT NULL,
	"organization_id" uuid NOT NULL,
	"contract_id" uuid,
	"instrument_id" uuid,
	"contract_document_id" uuid,
	"invoice_id" uuid,
	"price_registration_id" uuid,
	"record_id" uuid,
	"status" text DEFAULT 'pendencias' NOT NULL,
	"payload" jsonb,
	"payload_hash" text,
	"file_id" uuid,
	"validation" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"source_stamp" text NOT NULL,
	"justification" text,
	"prepared_by" uuid NOT NULL,
	"prepared_at" timestamp with time zone DEFAULT now() NOT NULL,
	"requested_by" uuid,
	"requested_at" timestamp with time zone,
	"authorized_by" uuid,
	"authorized_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"http_status" integer,
	"result_message" text,
	"response" jsonb,
	"attempts" integer DEFAULT 0 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "pncp_operations_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "pncp_operations_record_type_check" CHECK ("contracts"."pncp_operations"."record_type" in ('contrato', 'termo', 'documento_contrato', 'documento_termo', 'ata', 'instrumento_cobranca')),
	CONSTRAINT "pncp_operations_entity_check" CHECK (case "contracts"."pncp_operations"."record_type"
      when 'contrato' then "contracts"."pncp_operations"."contract_id" is not null and "contracts"."pncp_operations"."instrument_id" is null and "contracts"."pncp_operations"."contract_document_id" is null and "contracts"."pncp_operations"."invoice_id" is null and "contracts"."pncp_operations"."price_registration_id" is null
      when 'termo' then "contracts"."pncp_operations"."contract_id" is not null and "contracts"."pncp_operations"."instrument_id" is not null and "contracts"."pncp_operations"."contract_document_id" is null and "contracts"."pncp_operations"."invoice_id" is null and "contracts"."pncp_operations"."price_registration_id" is null
      when 'documento_contrato' then "contracts"."pncp_operations"."contract_id" is not null and "contracts"."pncp_operations"."instrument_id" is null and "contracts"."pncp_operations"."contract_document_id" is not null and "contracts"."pncp_operations"."invoice_id" is null and "contracts"."pncp_operations"."price_registration_id" is null
      when 'documento_termo' then "contracts"."pncp_operations"."contract_id" is not null and "contracts"."pncp_operations"."instrument_id" is not null and "contracts"."pncp_operations"."contract_document_id" is not null and "contracts"."pncp_operations"."invoice_id" is null and "contracts"."pncp_operations"."price_registration_id" is null
      when 'instrumento_cobranca' then "contracts"."pncp_operations"."contract_id" is not null and "contracts"."pncp_operations"."instrument_id" is null and "contracts"."pncp_operations"."contract_document_id" is null and "contracts"."pncp_operations"."invoice_id" is not null and "contracts"."pncp_operations"."price_registration_id" is null
      when 'ata' then "contracts"."pncp_operations"."contract_id" is null and "contracts"."pncp_operations"."instrument_id" is null and "contracts"."pncp_operations"."contract_document_id" is null and "contracts"."pncp_operations"."invoice_id" is null and "contracts"."pncp_operations"."price_registration_id" is not null
      else false end),
	CONSTRAINT "pncp_operations_environment_check" CHECK ("contracts"."pncp_operations"."environment" in ('treinamento', 'producao')),
	CONSTRAINT "pncp_operations_kind_check" CHECK ("contracts"."pncp_operations"."kind" in ('incluir', 'retificar', 'excluir')),
	CONSTRAINT "pncp_operations_status_check" CHECK ("contracts"."pncp_operations"."status" in ('pendencias', 'pronta', 'aguardando_autorizacao', 'autorizada', 'enviando', 'publicada', 'rejeitada', 'falha', 'incerta', 'cancelada')),
	CONSTRAINT "pncp_operations_record_check" CHECK ("contracts"."pncp_operations"."kind" = 'incluir' or "contracts"."pncp_operations"."record_id" is not null),
	CONSTRAINT "pncp_operations_justification_check" CHECK ("contracts"."pncp_operations"."kind" = 'incluir' or "contracts"."pncp_operations"."justification" is not null and length(trim("contracts"."pncp_operations"."justification")) between 10 and 255),
	CONSTRAINT "pncp_operations_authorized_check" CHECK ("contracts"."pncp_operations"."status" not in ('autorizada', 'enviando', 'publicada', 'incerta') or ("contracts"."pncp_operations"."authorized_by" is not null and "contracts"."pncp_operations"."authorized_at" is not null and "contracts"."pncp_operations"."payload_hash" is not null)),
	CONSTRAINT "pncp_operations_published_check" CHECK ("contracts"."pncp_operations"."status" <> 'publicada' or "contracts"."pncp_operations"."record_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "contracts"."pncp_records" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"environment" text NOT NULL,
	"record_type" text NOT NULL,
	"entity_key" text NOT NULL,
	"organization_id" uuid NOT NULL,
	"contract_id" uuid,
	"instrument_id" uuid,
	"contract_document_id" uuid,
	"invoice_id" uuid,
	"price_registration_id" uuid,
	"parent_record_id" uuid,
	"cnpj" text NOT NULL,
	"year" integer NOT NULL,
	"sequence" integer NOT NULL,
	"child_sequence" integer,
	"control_number" text,
	"url" text,
	"status" text DEFAULT 'ativo' NOT NULL,
	"published_at" timestamp with time zone NOT NULL,
	"imported" boolean DEFAULT false NOT NULL,
	"last_checked_at" timestamp with time zone,
	"divergent" boolean DEFAULT false NOT NULL,
	"divergence" jsonb,
	"removed_at" timestamp with time zone,
	"removed_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "pncp_records_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "pncp_records_record_type_check" CHECK ("contracts"."pncp_records"."record_type" in ('contrato', 'termo', 'documento_contrato', 'documento_termo', 'ata', 'instrumento_cobranca')),
	CONSTRAINT "pncp_records_entity_check" CHECK (case "contracts"."pncp_records"."record_type"
      when 'contrato' then "contracts"."pncp_records"."contract_id" is not null and "contracts"."pncp_records"."instrument_id" is null and "contracts"."pncp_records"."contract_document_id" is null and "contracts"."pncp_records"."invoice_id" is null and "contracts"."pncp_records"."price_registration_id" is null
      when 'termo' then "contracts"."pncp_records"."contract_id" is not null and "contracts"."pncp_records"."instrument_id" is not null and "contracts"."pncp_records"."contract_document_id" is null and "contracts"."pncp_records"."invoice_id" is null and "contracts"."pncp_records"."price_registration_id" is null
      when 'documento_contrato' then "contracts"."pncp_records"."contract_id" is not null and "contracts"."pncp_records"."instrument_id" is null and "contracts"."pncp_records"."contract_document_id" is not null and "contracts"."pncp_records"."invoice_id" is null and "contracts"."pncp_records"."price_registration_id" is null
      when 'documento_termo' then "contracts"."pncp_records"."contract_id" is not null and "contracts"."pncp_records"."instrument_id" is not null and "contracts"."pncp_records"."contract_document_id" is not null and "contracts"."pncp_records"."invoice_id" is null and "contracts"."pncp_records"."price_registration_id" is null
      when 'instrumento_cobranca' then "contracts"."pncp_records"."contract_id" is not null and "contracts"."pncp_records"."instrument_id" is null and "contracts"."pncp_records"."contract_document_id" is null and "contracts"."pncp_records"."invoice_id" is not null and "contracts"."pncp_records"."price_registration_id" is null
      when 'ata' then "contracts"."pncp_records"."contract_id" is null and "contracts"."pncp_records"."instrument_id" is null and "contracts"."pncp_records"."contract_document_id" is null and "contracts"."pncp_records"."invoice_id" is null and "contracts"."pncp_records"."price_registration_id" is not null
      else false end),
	CONSTRAINT "pncp_records_environment_check" CHECK ("contracts"."pncp_records"."environment" in ('treinamento', 'producao')),
	CONSTRAINT "pncp_records_status_check" CHECK ("contracts"."pncp_records"."status" in ('ativo', 'excluido')),
	CONSTRAINT "pncp_records_removed_check" CHECK (("contracts"."pncp_records"."status" = 'excluido') = ("contracts"."pncp_records"."removed_at" is not null)),
	CONSTRAINT "pncp_records_url_check" CHECK ("contracts"."pncp_records"."url" is null or "contracts"."pncp_records"."url" ~ '^https://'),
	CONSTRAINT "pncp_records_parent_check" CHECK (("contracts"."pncp_records"."record_type" in ('contrato', 'ata')) = ("contracts"."pncp_records"."parent_record_id" is null))
);
--> statement-breakpoint
ALTER TABLE "core"."integration_connections" ADD CONSTRAINT "integration_connections_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."integration_health_checks" ADD CONSTRAINT "integration_health_checks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."pncp_authorizations" ADD CONSTRAINT "pncp_authorizations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."pncp_authorizations" ADD CONSTRAINT "pncp_authorizations_organization_fk" FOREIGN KEY ("tenant_id","organization_id") REFERENCES "core"."organizations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."pncp_authorizations" ADD CONSTRAINT "pncp_authorizations_file_fk" FOREIGN KEY ("tenant_id","file_id") REFERENCES "core"."files"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."pncp_domain_mappings" ADD CONSTRAINT "pncp_domain_mappings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."pncp_operation_attempts" ADD CONSTRAINT "pncp_operation_attempts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."pncp_operation_attempts" ADD CONSTRAINT "pncp_operation_attempts_operation_fk" FOREIGN KEY ("tenant_id","operation_id") REFERENCES "contracts"."pncp_operations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."pncp_operations" ADD CONSTRAINT "pncp_operations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."pncp_operations" ADD CONSTRAINT "pncp_operations_organization_fk" FOREIGN KEY ("tenant_id","organization_id") REFERENCES "core"."organizations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."pncp_operations" ADD CONSTRAINT "pncp_operations_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."pncp_operations" ADD CONSTRAINT "pncp_operations_instrument_fk" FOREIGN KEY ("tenant_id","instrument_id") REFERENCES "contracts"."contract_instruments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."pncp_operations" ADD CONSTRAINT "pncp_operations_document_fk" FOREIGN KEY ("tenant_id","contract_document_id") REFERENCES "contracts"."contract_documents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."pncp_operations" ADD CONSTRAINT "pncp_operations_invoice_fk" FOREIGN KEY ("tenant_id","invoice_id") REFERENCES "contracts"."invoices"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."pncp_operations" ADD CONSTRAINT "pncp_operations_price_registration_fk" FOREIGN KEY ("tenant_id","price_registration_id") REFERENCES "contracts"."price_registrations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."pncp_operations" ADD CONSTRAINT "pncp_operations_record_fk" FOREIGN KEY ("tenant_id","record_id") REFERENCES "contracts"."pncp_records"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."pncp_operations" ADD CONSTRAINT "pncp_operations_file_fk" FOREIGN KEY ("tenant_id","file_id") REFERENCES "core"."files"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."pncp_records" ADD CONSTRAINT "pncp_records_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."pncp_records" ADD CONSTRAINT "pncp_records_organization_fk" FOREIGN KEY ("tenant_id","organization_id") REFERENCES "core"."organizations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."pncp_records" ADD CONSTRAINT "pncp_records_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."pncp_records" ADD CONSTRAINT "pncp_records_instrument_fk" FOREIGN KEY ("tenant_id","instrument_id") REFERENCES "contracts"."contract_instruments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."pncp_records" ADD CONSTRAINT "pncp_records_document_fk" FOREIGN KEY ("tenant_id","contract_document_id") REFERENCES "contracts"."contract_documents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."pncp_records" ADD CONSTRAINT "pncp_records_invoice_fk" FOREIGN KEY ("tenant_id","invoice_id") REFERENCES "contracts"."invoices"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."pncp_records" ADD CONSTRAINT "pncp_records_price_registration_fk" FOREIGN KEY ("tenant_id","price_registration_id") REFERENCES "contracts"."price_registrations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."pncp_records" ADD CONSTRAINT "pncp_records_parent_fk" FOREIGN KEY ("tenant_id","parent_record_id") REFERENCES "contracts"."pncp_records"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "integration_health_checks_recent_idx" ON "core"."integration_health_checks" USING btree ("tenant_id","connector","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "pncp_authorizations_active_key" ON "contracts"."pncp_authorizations" USING btree ("tenant_id","organization_id") WHERE "contracts"."pncp_authorizations"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "pncp_operation_attempts_operation_idx" ON "contracts"."pncp_operation_attempts" USING btree ("tenant_id","operation_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "pncp_operations_open_key" ON "contracts"."pncp_operations" USING btree ("tenant_id","environment","entity_key") WHERE "contracts"."pncp_operations"."status" in ('pendencias', 'pronta', 'aguardando_autorizacao', 'autorizada', 'enviando', 'falha', 'incerta');--> statement-breakpoint
CREATE INDEX "pncp_operations_status_idx" ON "contracts"."pncp_operations" USING btree ("tenant_id","status","updated_at");--> statement-breakpoint
CREATE INDEX "pncp_operations_contract_idx" ON "contracts"."pncp_operations" USING btree ("tenant_id","contract_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pncp_records_active_key" ON "contracts"."pncp_records" USING btree ("tenant_id","environment","entity_key") WHERE "contracts"."pncp_records"."status" = 'ativo';--> statement-breakpoint
CREATE INDEX "pncp_records_contract_idx" ON "contracts"."pncp_records" USING btree ("tenant_id","contract_id");
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON core.integration_connections FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.pncp_authorizations FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.pncp_domain_mappings FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.pncp_records FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.pncp_operations FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
SELECT core.apply_tenant_rls('core.integration_connections');
--> statement-breakpoint
SELECT core.apply_tenant_rls('core.integration_health_checks');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.pncp_authorizations');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.pncp_domain_mappings');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.pncp_records');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.pncp_operations');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.pncp_operation_attempts');
--> statement-breakpoint
-- O Painel NexMind lê as conexões e os testes de todos os clientes e libera a produção.
GRANT SELECT, UPDATE ON core.integration_connections TO nexmind_platform;
--> statement-breakpoint
GRANT SELECT ON core.integration_health_checks TO nexmind_platform;
--> statement-breakpoint
CREATE POLICY platform_all ON core.integration_connections TO nexmind_platform USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY platform_read ON core.integration_health_checks FOR SELECT TO nexmind_platform USING (true);
--> statement-breakpoint
-- Só a plataforma libera produção: o papel da aplicação não grava as colunas de liberação.
CREATE FUNCTION core.integration_production_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF current_user <> 'nexmind_platform' AND (
    (TG_OP = 'INSERT' AND (NEW.production_enabled_at IS NOT NULL OR NEW.production_enabled_by IS NOT NULL))
    OR (TG_OP = 'UPDATE' AND (
      NEW.production_enabled_at IS DISTINCT FROM OLD.production_enabled_at
      OR NEW.production_enabled_by IS DISTINCT FROM OLD.production_enabled_by
      OR NEW.production_evidence IS DISTINCT FROM OLD.production_evidence))
  ) THEN
    RAISE EXCEPTION 'a liberação de produção é feita pela equipe NexMind'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER integration_production_guard BEFORE INSERT OR UPDATE ON core.integration_connections
  FOR EACH ROW EXECUTE FUNCTION core.integration_production_guard();
--> statement-breakpoint
-- Tentativas são o histórico do envio: nunca mudam.
CREATE TRIGGER pncp_operation_attempts_immutable BEFORE UPDATE OR DELETE ON contracts.pncp_operation_attempts
  FOR EACH ROW EXECUTE FUNCTION core.forbid_change();
--> statement-breakpoint
CREATE TRIGGER pncp_operation_attempts_no_truncate BEFORE TRUNCATE ON contracts.pncp_operation_attempts
  FOR EACH STATEMENT EXECUTE FUNCTION core.forbid_change();
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON core.integration_connections, core.integration_health_checks,
  contracts.pncp_authorizations, contracts.pncp_records, contracts.pncp_operations,
  contracts.pncp_operation_attempts FROM nexmind_app;
--> statement-breakpoint
-- Domínios do PNCP: públicos, sem tenant; a aplicação lê e o worker (mesmo papel) atualiza.
REVOKE DELETE, TRUNCATE ON contracts.pncp_domain_values FROM nexmind_app;
--> statement-breakpoint
INSERT INTO contracts.pncp_domain_values (environment, domain, code, name, active, source) VALUES
  ('treinamento', 'categoria_processo', '1', 'Cessão', true, 'manual'),
  ('treinamento', 'categoria_processo', '2', 'Compras', true, 'manual'),
  ('treinamento', 'categoria_processo', '3', 'Informática (TIC)', true, 'manual'),
  ('treinamento', 'categoria_processo', '4', 'Internacional', true, 'manual'),
  ('treinamento', 'categoria_processo', '5', 'Locação Imóveis', true, 'manual'),
  ('treinamento', 'categoria_processo', '6', 'Mão de Obra', true, 'manual'),
  ('treinamento', 'categoria_processo', '7', 'Obras', true, 'manual'),
  ('treinamento', 'categoria_processo', '8', 'Serviços', true, 'manual'),
  ('treinamento', 'categoria_processo', '9', 'Serviços de Engenharia', true, 'manual'),
  ('treinamento', 'categoria_processo', '10', 'Serviços de Saúde', true, 'manual'),
  ('treinamento', 'categoria_processo', '11', 'Alienação de bens móveis/imóveis', true, 'manual'),
  ('treinamento', 'tipo_termo_contrato', '1', 'Termo de Rescisão', true, 'manual'),
  ('treinamento', 'tipo_termo_contrato', '2', 'Termo Aditivo', true, 'manual'),
  ('treinamento', 'tipo_termo_contrato', '3', 'Termo de Apostilamento', true, 'manual'),
  ('treinamento', 'tipo_parte_ata', '1', 'Gerenciadora', true, 'manual'),
  ('treinamento', 'tipo_parte_ata', '2', 'Participante', true, 'manual'),
  ('treinamento', 'tipo_parte_ata', '3', 'Não Participante', true, 'manual'),
  ('producao', 'categoria_processo', '1', 'Cessão', true, 'manual'),
  ('producao', 'categoria_processo', '2', 'Compras', true, 'manual'),
  ('producao', 'categoria_processo', '3', 'Informática (TIC)', true, 'manual'),
  ('producao', 'categoria_processo', '4', 'Internacional', true, 'manual'),
  ('producao', 'categoria_processo', '5', 'Locação Imóveis', true, 'manual'),
  ('producao', 'categoria_processo', '6', 'Mão de Obra', true, 'manual'),
  ('producao', 'categoria_processo', '7', 'Obras', true, 'manual'),
  ('producao', 'categoria_processo', '8', 'Serviços', true, 'manual'),
  ('producao', 'categoria_processo', '9', 'Serviços de Engenharia', true, 'manual'),
  ('producao', 'categoria_processo', '10', 'Serviços de Saúde', true, 'manual'),
  ('producao', 'categoria_processo', '11', 'Alienação de bens móveis/imóveis', true, 'manual'),
  ('producao', 'tipo_termo_contrato', '1', 'Termo de Rescisão', true, 'manual'),
  ('producao', 'tipo_termo_contrato', '2', 'Termo Aditivo', true, 'manual'),
  ('producao', 'tipo_termo_contrato', '3', 'Termo de Apostilamento', true, 'manual'),
  ('producao', 'tipo_parte_ata', '1', 'Gerenciadora', true, 'manual'),
  ('producao', 'tipo_parte_ata', '2', 'Participante', true, 'manual'),
  ('producao', 'tipo_parte_ata', '3', 'Não Participante', true, 'manual')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Integração PNCP (fase 11): consultar, configurar, importar, preparar, autorizar e excluir.
INSERT INTO core.permissions (code, module_code, description, requires_reason) VALUES
  ('contracts:pncp:read', 'contracts.pncp', 'Consultar a situação das publicações no PNCP e o histórico', false),
  ('contracts:pncp:configure', 'contracts.pncp', 'Configurar a integração com o PNCP, autorizações e correspondências', false),
  ('contracts:pncp:consult', 'contracts.pncp', 'Consultar o PNCP e vincular a contratação de origem', false),
  ('contracts:pncp:import', 'contracts.pncp', 'Importar contratos e atas já publicados no PNCP', false),
  ('contracts:pncp:prepare', 'contracts.pncp', 'Preparar publicações e pedir autorização', false),
  ('contracts:pncp:authorize', 'contracts.pncp', 'Autorizar envio, retificação e reprocessamento no PNCP', true),
  ('contracts:pncp:delete', 'contracts.pncp', 'Autorizar exclusão de registro no PNCP', true)
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
ALTER TABLE core.roles NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.role_permissions NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Mesma tabela de PNCP_ROLE_GRANTS (src/seed/catalog.ts).
WITH grants(role_code, permission_code) AS (
  SELECT 'tenant_admin', p FROM unnest(ARRAY['contracts:pncp:read', 'contracts:pncp:configure', 'contracts:pncp:consult']) p
  UNION ALL
  SELECT 'contracts_office', p FROM unnest(ARRAY['contracts:pncp:read', 'contracts:pncp:consult', 'contracts:pncp:import', 'contracts:pncp:prepare', 'contracts:pncp:authorize', 'contracts:pncp:delete']) p
  UNION ALL
  SELECT 'competent_authority', p FROM unnest(ARRAY['contracts:pncp:read', 'contracts:pncp:authorize', 'contracts:pncp:delete']) p
  UNION ALL
  SELECT 'contract_manager', p FROM unnest(ARRAY['contracts:pncp:read', 'contracts:pncp:consult']) p
  UNION ALL
  SELECT r, 'contracts:pncp:read' FROM unnest(ARRAY['internal_control', 'finance', 'legal', 'procurement_agent']) r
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
-- Em produção, quem prepara a publicação não a autoriza (o órgão pode desligar).
INSERT INTO core.sod_rules (tenant_id, code, first_permission, second_permission, mode, enabled)
SELECT t.id, 'pncp_prepare_vs_authorize', 'contracts:pncp:prepare', 'contracts:pncp:authorize', 'block', true
FROM core.tenants t
ON CONFLICT (tenant_id, code) DO NOTHING;
--> statement-breakpoint
ALTER TABLE core.sod_rules FORCE ROW LEVEL SECURITY;
