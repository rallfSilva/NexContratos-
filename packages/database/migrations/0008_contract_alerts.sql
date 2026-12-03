CREATE TABLE "contracts"."alert_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"alert_kind" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"milestone" integer NOT NULL,
	"user_id" uuid NOT NULL,
	"delivered_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "alert_deliveries_kind_check" CHECK ("contracts"."alert_deliveries"."alert_kind" in ('contract_expiry', 'supplier_certificate'))
);
--> statement-breakpoint
ALTER TABLE "contracts"."alert_deliveries" ADD CONSTRAINT "alert_deliveries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "alert_deliveries_once_key" ON "contracts"."alert_deliveries" USING btree ("tenant_id","alert_kind","entity_id","milestone","user_id");--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.alert_deliveries');
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON contracts.alert_deliveries FROM nexmind_app;
--> statement-breakpoint
-- Defesa em profundidade (além do REVOKE da 0006): linha do tempo, livro de valores e histórico
-- de situação recusam UPDATE e DELETE até para o dono das tabelas.
CREATE TRIGGER contract_events_immutable BEFORE UPDATE OR DELETE ON contracts.contract_events
  FOR EACH ROW EXECUTE FUNCTION core.forbid_change();
--> statement-breakpoint
CREATE TRIGGER contract_value_entries_immutable BEFORE UPDATE OR DELETE ON contracts.contract_value_entries
  FOR EACH ROW EXECUTE FUNCTION core.forbid_change();
--> statement-breakpoint
CREATE TRIGGER contract_status_history_immutable BEFORE UPDATE OR DELETE ON contracts.contract_status_history
  FOR EACH ROW EXECUTE FUNCTION core.forbid_change();
--> statement-breakpoint
-- Órgãos em que a rotina diária de alertas roda. A aplicação só enxerga o próprio órgão
-- (RLS em core.tenants); esta função devolve apenas os ids dos órgãos ativos ou em teste, sem
-- nenhum outro dado, para o worker abrir o contexto de cada um.
CREATE FUNCTION contracts.alert_tenants() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, core AS $$
  SELECT id FROM core.tenants WHERE status IN ('trial', 'active') ORDER BY id;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION contracts.alert_tenants() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION contracts.alert_tenants() TO nexmind_app;
