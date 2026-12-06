ALTER TABLE "contracts"."document_index" ADD COLUMN "page_offsets" integer[];--> statement-breakpoint
-- NexMind AI (fase 12): a busca por sentido usa o pgvector. A extensão é criada pelo script de
-- inicialização do PostgreSQL (imagem pgvector/pgvector); sem ela, a migração para aqui com a causa.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') THEN
    RAISE EXCEPTION 'extensão pgvector (vector) ausente: use a imagem pgvector/pgvector:pg18 e o script infrastructure/postgres/init/01-roles-and-extensions.sh';
  END IF;
END
$$;
