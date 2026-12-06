CREATE TABLE "contracts"."ai_document_chunks" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"ordinal" integer NOT NULL,
	"page_start" integer,
	"page_end" integer,
	"content" text NOT NULL,
	"search_vector" "tsvector",
	"embedding" halfvec(1536),
	"embedding_model" text,
	"content_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"embedded_at" timestamp with time zone,
	CONSTRAINT "ai_document_chunks_document_file_ordinal_key" UNIQUE("document_id","file_id","ordinal")
);
--> statement-breakpoint
CREATE TABLE "contracts"."ai_document_index_state" (
	"document_id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"file_id" uuid,
	"status" text DEFAULT 'pendente' NOT NULL,
	"detail" text,
	"chunks" integer DEFAULT 0 NOT NULL,
	"embedded_chunks" integer DEFAULT 0 NOT NULL,
	"embedding_model" text,
	"text_hash" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"indexed_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_document_index_state_status_check" CHECK ("contracts"."ai_document_index_state"."status" in ('pendente', 'indexado', 'somente_texto', 'sem_texto', 'falha'))
);
--> statement-breakpoint
ALTER TABLE "contracts"."ai_document_chunks" ADD CONSTRAINT "ai_document_chunks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."ai_document_chunks" ADD CONSTRAINT "ai_document_chunks_document_fk" FOREIGN KEY ("tenant_id","document_id") REFERENCES "contracts"."document_index"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."ai_document_index_state" ADD CONSTRAINT "ai_document_index_state_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."ai_document_index_state" ADD CONSTRAINT "ai_document_index_state_document_fk" FOREIGN KEY ("tenant_id","document_id") REFERENCES "contracts"."document_index"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_document_chunks_document_idx" ON "contracts"."ai_document_chunks" USING btree ("tenant_id","document_id");--> statement-breakpoint
CREATE INDEX "ai_document_chunks_search_idx" ON "contracts"."ai_document_chunks" USING gin ("search_vector");--> statement-breakpoint
CREATE INDEX "ai_document_chunks_embedding_idx" ON "contracts"."ai_document_chunks" USING hnsw ("embedding" halfvec_cosine_ops);--> statement-breakpoint
CREATE INDEX "ai_document_index_state_status_idx" ON "contracts"."ai_document_index_state" USING btree ("tenant_id","status");--> statement-breakpoint
-- Texto pesquisável do fragmento, com o mesmo dicionário do repositório de documentos.
CREATE FUNCTION contracts.ai_document_chunks_search_vector() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.search_vector := to_tsvector('core.portuguese_unaccent', NEW.content);
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER ai_document_chunks_search_vector BEFORE INSERT OR UPDATE OF content
  ON contracts.ai_document_chunks
  FOR EACH ROW EXECUTE FUNCTION contracts.ai_document_chunks_search_vector();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.ai_document_index_state
  FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.ai_document_chunks');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.ai_document_index_state');
--> statement-breakpoint
REVOKE TRUNCATE ON contracts.ai_document_chunks, contracts.ai_document_index_state FROM nexmind_app;
