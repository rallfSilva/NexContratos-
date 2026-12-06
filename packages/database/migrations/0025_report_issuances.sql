-- Fase 10, decisão D7: a tabela de emissões serve a todas as áreas (fiscalização, financeiro,
-- alterações, atas e a central de relatórios) e passa a se chamar report_issuances. Nomes de
-- restrições e índices antigos continuam (só o da chave do órgão segue o novo nome).
-- Gatilhos, políticas de RLS e permissões acompanham a tabela renomeada.
ALTER TABLE contracts.inspection_reports RENAME TO report_issuances;
--> statement-breakpoint
ALTER TABLE contracts.report_issuances
  RENAME CONSTRAINT inspection_reports_tenant_id_tenants_id_fk TO report_issuances_tenant_id_tenants_id_fk;
--> statement-breakpoint
-- Visão de compatibilidade (só leitura) com o nome antigo; security_invoker mantém o RLS de
-- quem consulta.
CREATE VIEW contracts.inspection_reports WITH (security_invoker = true) AS
  SELECT * FROM contracts.report_issuances;
--> statement-breakpoint
REVOKE ALL ON contracts.inspection_reports FROM nexmind_app;
--> statement-breakpoint
GRANT SELECT ON contracts.inspection_reports TO nexmind_app;
--> statement-breakpoint
COMMENT ON VIEW contracts.inspection_reports IS 'Compatibilidade: use contracts.report_issuances (fase 10, D7).';
--> statement-breakpoint
COMMENT ON TABLE contracts.report_issuances IS 'Emissões de relatórios de todas as áreas, com código de verificação.';
