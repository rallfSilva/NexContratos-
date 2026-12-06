CREATE TABLE "contracts"."ai_drafts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"contract_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"period_start" date,
	"period_end" date,
	"guidance" text,
	"generated_body" text NOT NULL,
	"body" text NOT NULL,
	"sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"flags" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"model" text,
	"prompt_version" text NOT NULL,
	"request_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"membership_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_drafts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "ai_drafts_kind_check" CHECK ("contracts"."ai_drafts"."kind" in ('comunicacao_contratada', 'pedido_esclarecimento', 'resumo_alteracoes', 'relatorio_acompanhamento')),
	CONSTRAINT "ai_drafts_title_check" CHECK (length(btrim("contracts"."ai_drafts"."title")) between 3 and 200),
	CONSTRAINT "ai_drafts_body_check" CHECK (length("contracts"."ai_drafts"."body") <= 100000),
	CONSTRAINT "ai_drafts_period_check" CHECK ("contracts"."ai_drafts"."period_start" is null or "contracts"."ai_drafts"."period_end" is null or "contracts"."ai_drafts"."period_end" >= "contracts"."ai_drafts"."period_start")
);
--> statement-breakpoint
ALTER TABLE "contracts"."report_issuances" DROP CONSTRAINT "inspection_reports_kind_check";--> statement-breakpoint
ALTER TABLE "contracts"."ai_drafts" ADD CONSTRAINT "ai_drafts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."ai_drafts" ADD CONSTRAINT "ai_drafts_membership_id_memberships_id_fk" FOREIGN KEY ("membership_id") REFERENCES "core"."memberships"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_drafts_created_idx" ON "contracts"."ai_drafts" USING btree ("tenant_id","created_at");--> statement-breakpoint
ALTER TABLE "contracts"."report_issuances" ADD CONSTRAINT "inspection_reports_kind_check" CHECK ("contracts"."report_issuances"."kind" in ('inspecao', 'ocorrencia', 'providencias', 'fotografico', 'consolidado', 'financeiro_contrato', 'financeiro_empenhos', 'financeiro_notas', 'financeiro_liquidacoes', 'financeiro_pagamentos', 'financeiro_execucao', 'alteracoes_contrato', 'alteracoes_consolidado', 'minuta_documento', 'minuta_ia', 'atas_relacao', 'atas_itens_saldos', 'atas_consumo', 'atas_adesoes', 'atas_procedimentos', 'atas_contratacoes', 'contratos_relacao', 'contratos_situacao', 'contratos_fornecedor', 'contratos_unidade', 'contratos_modalidade', 'contratos_a_vencer', 'contratos_historico', 'execucao_medicoes', 'execucao_glosas', 'execucao_retencoes', 'documentos_categoria', 'documentos_vencidos', 'documentos_pendentes', 'documentos_em_analise', 'documentos_versoes', 'documentos_contrato', 'tarefas_andamento', 'tarefas_vencidas', 'tarefas_tempo_etapa', 'tarefas_paradas', 'tarefas_concluidas', 'tarefas_decisoes'));--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.ai_drafts');
--> statement-breakpoint
-- Minuta não some: o histórico de geração e edição fica preservado.
REVOKE DELETE, TRUNCATE ON contracts.ai_drafts FROM nexmind_app;
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.ai_drafts FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
-- O texto gerado pela IA, a origem e o autor não mudam; só o texto editado por pessoa.
CREATE FUNCTION contracts.ai_draft_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.generated_body IS DISTINCT FROM OLD.generated_body OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.sources IS DISTINCT FROM OLD.sources OR NEW.contract_ids IS DISTINCT FROM OLD.contract_ids
     OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.membership_id IS DISTINCT FROM OLD.membership_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.request_ids IS DISTINCT FROM OLD.request_ids THEN
    RAISE EXCEPTION 'texto gerado e origem da minuta não podem ser alterados'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ai_drafts_immutable';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'cada edição da minuta gera uma nova versão'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ai_drafts_version';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER ai_draft_guard BEFORE UPDATE ON contracts.ai_drafts
  FOR EACH ROW EXECUTE FUNCTION contracts.ai_draft_guard();
