ALTER TABLE "contracts"."report_issuances" DROP CONSTRAINT "inspection_reports_kind_check";--> statement-breakpoint
ALTER TABLE "contracts"."report_issuances" ADD CONSTRAINT "inspection_reports_kind_check" CHECK ("contracts"."report_issuances"."kind" in ('inspecao', 'ocorrencia', 'providencias', 'fotografico', 'consolidado', 'financeiro_contrato', 'financeiro_empenhos', 'financeiro_notas', 'financeiro_liquidacoes', 'financeiro_pagamentos', 'financeiro_execucao', 'alteracoes_contrato', 'alteracoes_consolidado', 'minuta_documento', 'atas_relacao', 'atas_itens_saldos', 'atas_consumo', 'atas_adesoes', 'atas_procedimentos', 'atas_contratacoes', 'contratos_relacao', 'contratos_situacao', 'contratos_fornecedor', 'contratos_unidade', 'contratos_modalidade', 'contratos_a_vencer', 'contratos_historico', 'execucao_medicoes', 'execucao_glosas', 'execucao_retencoes', 'documentos_categoria', 'documentos_vencidos', 'documentos_pendentes', 'documentos_em_analise', 'documentos_versoes', 'documentos_contrato', 'tarefas_andamento', 'tarefas_vencidas', 'tarefas_tempo_etapa', 'tarefas_paradas', 'tarefas_concluidas', 'tarefas_decisoes'));--> statement-breakpoint
-- Central de relatórios (fase 10, §11): ler a central e emitir, montar modelos no construtor e
-- agendar. Os dados de cada relatório continuam limitados pela leitura do próprio módulo.
INSERT INTO core.permissions (code, module_code, description, requires_reason) VALUES
  ('contracts:report:read', 'contracts.core', 'Consultar a central de relatórios e emitir relatórios', false),
  ('contracts:report:build', 'contracts.core', 'Montar e compartilhar modelos no construtor de relatórios', false),
  ('contracts:report:schedule', 'contracts.core', 'Agendar relatórios para pessoas do órgão', false)
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
ALTER TABLE core.roles NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.role_permissions NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Mesma tabela de REPORT_ROLE_GRANTS (src/seed/catalog.ts).
WITH grants(role_code, permission_code) AS (
  SELECT r, p FROM unnest(ARRAY['tenant_admin', 'contracts_office', 'internal_control']) r,
    unnest(ARRAY['contracts:report:read', 'contracts:report:build', 'contracts:report:schedule']) p
  UNION ALL
  SELECT r, p FROM unnest(ARRAY['contract_manager', 'finance']) r,
    unnest(ARRAY['contracts:report:read', 'contracts:report:build']) p
  UNION ALL
  SELECT r, 'contracts:report:read' FROM unnest(ARRAY['procurement_agent', 'legal', 'competent_authority', 'technical_inspector', 'sector_inspector', 'administrative_inspector', 'viewer']) r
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
