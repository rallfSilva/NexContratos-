CREATE TABLE "contracts"."change_document_templates" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"body_html" text NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "change_document_templates_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "change_document_templates_kind_check" CHECK ("contracts"."change_document_templates"."kind" in ('termo_aditivo', 'apostila', 'solicitacao_alteracao', 'justificativa', 'parecer_tecnico', 'manifestacao_financeira', 'parecer_juridico', 'autorizacao', 'decisao')),
	CONSTRAINT "change_document_templates_name_check" CHECK (length("contracts"."change_document_templates"."name") between 2 and 200),
	CONSTRAINT "change_document_templates_body_check" CHECK (length("contracts"."change_document_templates"."body_html") between 10 and 200000)
);
--> statement-breakpoint
ALTER TABLE "contracts"."inspection_reports" DROP CONSTRAINT "inspection_reports_kind_check";--> statement-breakpoint
ALTER TABLE "contracts"."change_document_templates" ADD CONSTRAINT "change_document_templates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "change_document_templates_default_key" ON "contracts"."change_document_templates" USING btree ("tenant_id","kind") WHERE "contracts"."change_document_templates"."is_default";--> statement-breakpoint
ALTER TABLE "contracts"."inspection_reports" ADD CONSTRAINT "inspection_reports_kind_check" CHECK ("contracts"."inspection_reports"."kind" in ('inspecao', 'ocorrencia', 'providencias', 'fotografico', 'consolidado', 'financeiro_contrato', 'financeiro_empenhos', 'financeiro_notas', 'financeiro_liquidacoes', 'financeiro_pagamentos', 'financeiro_execucao', 'alteracoes_contrato', 'alteracoes_consolidado', 'minuta_documento'));--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Modelos de documento: RLS, histórico de versão e modelos padrão (fase 07, entrega 6b)
-- ---------------------------------------------------------------------------
SELECT core.apply_tenant_rls('contracts.change_document_templates');
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON contracts.change_document_templates FROM nexmind_app;
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.change_document_templates
  FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
-- Mudar o texto ou o nome conta como nova versão do modelo.
CREATE FUNCTION contracts.bump_template_version() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.body_html IS DISTINCT FROM OLD.body_html OR NEW.name IS DISTINCT FROM OLD.name THEN
    NEW.version := OLD.version + 1;
  ELSE
    NEW.version := OLD.version;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER bump_template_version BEFORE UPDATE ON contracts.change_document_templates
  FOR EACH ROW EXECUTE FUNCTION contracts.bump_template_version();
--> statement-breakpoint
CREATE FUNCTION contracts.seed_change_templates(p_tenant uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM contracts.change_document_templates WHERE tenant_id = p_tenant) THEN
    RETURN;
  END IF;
  INSERT INTO contracts.change_document_templates (tenant_id, kind, name, description, body_html, is_system, is_default)
  VALUES
  (p_tenant, 'termo_aditivo', 'Termo aditivo (padrão)',
   'Modelo inicial do termo aditivo. Revise com a assessoria jurídica antes de usar.',
   '<h1 style="text-align:center">{{instrumento.titulo}} ao Contrato nº {{contrato.numero}}</h1>
<p><strong>Processo:</strong> {{contrato.processo}}</p>
<p>{{orgao.nome}}, inscrito no CNPJ sob o nº {{orgao.cnpj}}, doravante CONTRATANTE, e {{contratada.nome}}, inscrita sob o nº {{contratada.documento}}, doravante CONTRATADA, resolvem celebrar o presente termo aditivo ao contrato cujo objeto é {{contrato.objeto}}, com fundamento em {{alteracoes.fundamento}}, mediante as cláusulas seguintes.</p>
<h2>Cláusula primeira – Do objeto</h2>
<p>{{instrumento.resumo}}</p>
{{alteracoes.lista}}
<h2>Cláusula segunda – Da justificativa</h2>
<p>{{alteracoes.justificativa}}</p>
<h2>Cláusula terceira – Do valor</h2>
<p>Impacto financeiro deste termo: {{alteracoes.impacto}}. Valor do contrato antes deste termo: {{contrato.valor_atual}}.</p>
<h2>Cláusula quarta – Da vigência</h2>
<p>Os efeitos deste termo começam em {{instrumento.efeitos}}. Vigência do contrato: {{contrato.vigencia}}.</p>
<h2>Cláusula quinta – Da ratificação</h2>
<p>Permanecem inalteradas as demais cláusulas do contrato original e dos termos anteriores que não conflitem com este.</p>
<p>{{orgao.cidade}}, {{data.hoje}}.</p>
<p style="margin-top:48px">______________________________<br>CONTRATANTE</p>
<p style="margin-top:48px">______________________________<br>CONTRATADA</p>', true, true),
  (p_tenant, 'apostila', 'Apostila (padrão)',
   'Modelo inicial da apostila (art. 136 da Lei 14.133/2021).',
   '<h1 style="text-align:center">{{instrumento.titulo}} ao Contrato nº {{contrato.numero}}</h1>
<p><strong>Processo:</strong> {{contrato.processo}} · <strong>Contratada:</strong> {{contratada.nome}} ({{contratada.documento}})</p>
<p>Com fundamento em {{alteracoes.fundamento}}, registra-se por apostila, sem necessidade de termo aditivo:</p>
<p>{{instrumento.resumo}}</p>
{{alteracoes.lista}}
<p>Impacto financeiro: {{alteracoes.impacto}}. Efeitos a partir de {{instrumento.efeitos}}.</p>
<p>{{orgao.cidade}}, {{data.hoje}}.</p>
<p style="margin-top:48px">______________________________<br>Autoridade competente</p>', true, true),
  (p_tenant, 'decisao', 'Decisão da autoridade (padrão)',
   'Despacho de decisão sobre o pedido de alteração.',
   '<h1 style="text-align:center">Decisão</h1>
<p><strong>Contrato nº</strong> {{contrato.numero}} · <strong>Pedido</strong> {{pedido.numero}} ({{pedido.tipo}})</p>
<p>Trata-se de pedido de {{pedido.tipo}} referente ao contrato cujo objeto é {{contrato.objeto}}, firmado com {{contratada.nome}}.</p>
<p><strong>Justificativa apresentada:</strong> {{alteracoes.justificativa}}</p>
{{alteracoes.lista}}
<p>Considerando as manifestações juntadas aos autos e o fundamento em {{alteracoes.fundamento}}, DECIDO ______________________.</p>
<p>{{orgao.cidade}}, {{data.hoje}}.</p>
<p style="margin-top:48px">______________________________<br>Autoridade competente</p>', true, true),
  (p_tenant, 'parecer_tecnico', 'Manifestação técnica (padrão)',
   'Roteiro da manifestação técnica do gestor ou fiscal.',
   '<h1 style="text-align:center">Manifestação técnica</h1>
<p><strong>Contrato nº</strong> {{contrato.numero}} · <strong>Pedido</strong> {{pedido.numero}} ({{pedido.tipo}})</p>
<h2>1. Do pedido</h2>
<p>{{pedido.descricao}}</p>
{{alteracoes.lista}}
<h2>2. Da análise</h2>
<p>______________________</p>
<h2>3. Conclusão</h2>
<p>______________________</p>
<p>{{orgao.cidade}}, {{data.hoje}}.</p>', true, true);
END
$$;
--> statement-breakpoint
SELECT contracts.seed_change_templates(id) FROM core.tenants;
