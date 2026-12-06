CREATE TABLE "contracts"."ai_analyses" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"other_document_id" uuid,
	"document_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"input_hash" text NOT NULL,
	"prompt_version" text NOT NULL,
	"status" text NOT NULL,
	"output" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"flags" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"model" text,
	"request_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"notice" text,
	"error" text,
	"membership_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_analyses_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "ai_analyses_kind_check" CHECK ("contracts"."ai_analyses"."kind" in ('resumo', 'clausulas', 'comparacao', 'extracao')),
	CONSTRAINT "ai_analyses_entity_check" CHECK ("contracts"."ai_analyses"."entity_type" in ('contrato', 'documento')),
	CONSTRAINT "ai_analyses_status_check" CHECK ("contracts"."ai_analyses"."status" in ('concluida', 'falha'))
);
--> statement-breakpoint
ALTER TABLE "contracts"."document_extracted_fields" ALTER COLUMN "run_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "contracts"."document_extracted_fields" ADD COLUMN "method" text DEFAULT 'regra' NOT NULL;--> statement-breakpoint
ALTER TABLE "contracts"."document_extracted_fields" ADD COLUMN "analysis_id" uuid;--> statement-breakpoint
ALTER TABLE "contracts"."document_extracted_fields" ADD COLUMN "label" text;--> statement-breakpoint
ALTER TABLE "contracts"."document_extracted_fields" ADD COLUMN "excerpt" text;--> statement-breakpoint
ALTER TABLE "contracts"."document_extracted_fields" ADD COLUMN "page" integer;--> statement-breakpoint
ALTER TABLE "contracts"."document_extracted_fields" ADD COLUMN "confidence" text;--> statement-breakpoint
ALTER TABLE "contracts"."ai_analyses" ADD CONSTRAINT "ai_analyses_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."ai_analyses" ADD CONSTRAINT "ai_analyses_membership_id_memberships_id_fk" FOREIGN KEY ("membership_id") REFERENCES "core"."memberships"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_analyses_entity_idx" ON "contracts"."ai_analyses" USING btree ("tenant_id","entity_type","entity_id","kind","created_at");--> statement-breakpoint
CREATE INDEX "ai_analyses_hash_idx" ON "contracts"."ai_analyses" USING btree ("tenant_id","input_hash","prompt_version");--> statement-breakpoint
CREATE UNIQUE INDEX "document_extracted_fields_ai_value_key" ON "contracts"."document_extracted_fields" USING btree ("analysis_id","field_type","value") WHERE "contracts"."document_extracted_fields"."analysis_id" is not null;--> statement-breakpoint
ALTER TABLE "contracts"."document_extracted_fields" ADD CONSTRAINT "document_extracted_fields_method_check" CHECK ("contracts"."document_extracted_fields"."method" in ('regra', 'ia'));--> statement-breakpoint
ALTER TABLE "contracts"."document_extracted_fields" ADD CONSTRAINT "document_extracted_fields_origin_check" CHECK (("contracts"."document_extracted_fields"."method" = 'regra' and "contracts"."document_extracted_fields"."run_id" is not null and "contracts"."document_extracted_fields"."analysis_id" is null) or ("contracts"."document_extracted_fields"."method" = 'ia' and "contracts"."document_extracted_fields"."analysis_id" is not null and "contracts"."document_extracted_fields"."run_id" is null));--> statement-breakpoint
ALTER TABLE "contracts"."document_extracted_fields" ADD CONSTRAINT "document_extracted_fields_confidence_check" CHECK ("contracts"."document_extracted_fields"."confidence" is null or "contracts"."document_extracted_fields"."confidence" in ('alta', 'media', 'baixa'));--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.ai_analyses');
--> statement-breakpoint
-- A análise é registro: não muda nem some (refazer grava outra).
REVOKE UPDATE, DELETE, TRUNCATE ON contracts.ai_analyses FROM nexmind_app;
--> statement-breakpoint
-- O que a regra ou a IA achou não muda: a pessoa confirma, corrige (valor novo ao lado) ou descarta.
CREATE OR REPLACE FUNCTION contracts.document_field_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.document_id IS DISTINCT FROM OLD.document_id OR NEW.run_id IS DISTINCT FROM OLD.run_id
     OR NEW.field_type IS DISTINCT FROM OLD.field_type OR NEW.raw_value IS DISTINCT FROM OLD.raw_value
     OR NEW.value IS DISTINCT FROM OLD.value OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.method IS DISTINCT FROM OLD.method OR NEW.analysis_id IS DISTINCT FROM OLD.analysis_id
     OR NEW.label IS DISTINCT FROM OLD.label OR NEW.excerpt IS DISTINCT FROM OLD.excerpt
     OR NEW.page IS DISTINCT FROM OLD.page OR NEW.confidence IS DISTINCT FROM OLD.confidence THEN
    RAISE EXCEPTION 'o valor achado pela extração automática não pode ser alterado'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'document_extracted_fields_immutable';
  END IF;
  RETURN NEW;
END
$$;
