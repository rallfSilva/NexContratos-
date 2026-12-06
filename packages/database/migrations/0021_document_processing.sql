CREATE TABLE "contracts"."document_extracted_fields" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"field_type" text NOT NULL,
	"raw_value" text NOT NULL,
	"value" text NOT NULL,
	"occurrences" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'automatico' NOT NULL,
	"corrected_value" text,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_extracted_fields_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "document_extracted_fields_value_key" UNIQUE("run_id","field_type","value"),
	CONSTRAINT "document_extracted_fields_type_check" CHECK ("contracts"."document_extracted_fields"."field_type" in ('cnpj', 'cpf', 'data', 'valor', 'processo', 'contrato')),
	CONSTRAINT "document_extracted_fields_status_check" CHECK ("contracts"."document_extracted_fields"."status" in ('automatico', 'confirmado', 'corrigido', 'descartado')),
	CONSTRAINT "document_extracted_fields_correction_check" CHECK (("contracts"."document_extracted_fields"."status" = 'corrigido') = ("contracts"."document_extracted_fields"."corrected_value" is not null)),
	CONSTRAINT "document_extracted_fields_review_check" CHECK (("contracts"."document_extracted_fields"."status" = 'automatico') = ("contracts"."document_extracted_fields"."reviewed_at" is null))
);
--> statement-breakpoint
CREATE TABLE "contracts"."document_processing_runs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"status" text DEFAULT 'aguardando' NOT NULL,
	"trigger" text DEFAULT 'automatico' NOT NULL,
	"method" text,
	"pages" integer,
	"chars" integer,
	"warnings" text[] DEFAULT '{}'::text[] NOT NULL,
	"error" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"integrity_ok" boolean,
	"requested_by" uuid,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_processing_runs_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "document_processing_runs_status_check" CHECK ("contracts"."document_processing_runs"."status" in ('aguardando', 'processando', 'concluido', 'concluido_ressalvas', 'falha', 'cancelado')),
	CONSTRAINT "document_processing_runs_method_check" CHECK ("contracts"."document_processing_runs"."method" is null or "contracts"."document_processing_runs"."method" in ('texto', 'ocr', 'sem_texto')),
	CONSTRAINT "document_processing_runs_trigger_check" CHECK ("contracts"."document_processing_runs"."trigger" in ('automatico', 'manual'))
);
--> statement-breakpoint
ALTER TABLE "contracts"."document_extracted_fields" ADD CONSTRAINT "document_extracted_fields_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_extracted_fields" ADD CONSTRAINT "document_extracted_fields_document_fk" FOREIGN KEY ("tenant_id","document_id") REFERENCES "contracts"."document_index"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_extracted_fields" ADD CONSTRAINT "document_extracted_fields_run_fk" FOREIGN KEY ("tenant_id","run_id") REFERENCES "contracts"."document_processing_runs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_processing_runs" ADD CONSTRAINT "document_processing_runs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_processing_runs" ADD CONSTRAINT "document_processing_runs_document_fk" FOREIGN KEY ("tenant_id","document_id") REFERENCES "contracts"."document_index"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."document_processing_runs" ADD CONSTRAINT "document_processing_runs_file_fk" FOREIGN KEY ("tenant_id","file_id") REFERENCES "core"."files"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_extracted_fields_document_idx" ON "contracts"."document_extracted_fields" USING btree ("tenant_id","document_id");--> statement-breakpoint
CREATE UNIQUE INDEX "document_processing_runs_open_key" ON "contracts"."document_processing_runs" USING btree ("document_id") WHERE "contracts"."document_processing_runs"."status" in ('aguardando', 'processando');--> statement-breakpoint
CREATE INDEX "document_processing_runs_document_idx" ON "contracts"."document_processing_runs" USING btree ("tenant_id","document_id","created_at");--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Processamento dos arquivos do índice (fase 10, entrega 3)
-- ---------------------------------------------------------------------------
SELECT core.apply_tenant_rls('contracts.document_processing_runs');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.document_extracted_fields');
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON contracts.document_processing_runs,
  contracts.document_extracted_fields FROM nexmind_app;
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.document_processing_runs FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
-- O que a regra achou não muda: a pessoa confirma, corrige (valor novo ao lado) ou descarta.
CREATE FUNCTION contracts.document_field_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.document_id IS DISTINCT FROM OLD.document_id OR NEW.run_id IS DISTINCT FROM OLD.run_id
     OR NEW.field_type IS DISTINCT FROM OLD.field_type OR NEW.raw_value IS DISTINCT FROM OLD.raw_value
     OR NEW.value IS DISTINCT FROM OLD.value OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'o valor achado pela extração automática não pode ser alterado'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'document_extracted_fields_immutable';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER document_field_guard BEFORE UPDATE ON contracts.document_extracted_fields
  FOR EACH ROW EXECUTE FUNCTION contracts.document_field_guard();
--> statement-breakpoint
-- Pede o processamento de um documento do índice: um pedido em aberto por documento (o pedido
-- repetido devolve o que já existe) e evento no outbox para a fila do worker.
CREATE FUNCTION contracts.request_document_processing(p_document uuid, p_trigger text,
  p_requested_by uuid) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE
  d record;
  run_id uuid;
BEGIN
  SELECT id, tenant_id, file_id INTO d FROM contracts.document_index WHERE id = p_document;
  IF d.id IS NULL OR d.file_id IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT r.id INTO run_id FROM contracts.document_processing_runs r
  WHERE r.document_id = p_document AND r.status IN ('aguardando', 'processando');
  IF run_id IS NOT NULL THEN
    RETURN run_id;
  END IF;
  INSERT INTO contracts.document_processing_runs (tenant_id, document_id, file_id, trigger,
    requested_by)
  VALUES (d.tenant_id, d.id, d.file_id, p_trigger, p_requested_by)
  RETURNING id INTO run_id;
  INSERT INTO core.outbox_events (tenant_id, event_type, payload, actor_user_id)
  VALUES (d.tenant_id, 'contracts.document.process_requested',
    jsonb_build_object('runId', run_id, 'documentId', d.id), p_requested_by);
  RETURN run_id;
END
$$;
--> statement-breakpoint
-- Arquivo novo no índice (inclusão, versão nova ou troca de arquivo): processa automaticamente.
-- O pedido em aberto do arquivo anterior é cancelado.
CREATE FUNCTION contracts.document_index_process() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    UPDATE contracts.document_processing_runs
      SET status = 'cancelado', finished_at = now(), error = 'arquivo substituído'
    WHERE document_id = NEW.id AND status IN ('aguardando', 'processando');
  END IF;
  PERFORM contracts.request_document_processing(NEW.id, 'automatico', NULL);
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER document_index_process AFTER INSERT ON contracts.document_index
  FOR EACH ROW WHEN (NEW.file_id IS NOT NULL)
  EXECUTE FUNCTION contracts.document_index_process();
--> statement-breakpoint
CREATE TRIGGER document_index_process_file AFTER UPDATE OF file_id ON contracts.document_index
  FOR EACH ROW WHEN (NEW.file_id IS NOT NULL AND NEW.file_id IS DISTINCT FROM OLD.file_id)
  EXECUTE FUNCTION contracts.document_index_process();
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION contracts.request_document_processing(uuid, text, uuid) TO nexmind_app;
