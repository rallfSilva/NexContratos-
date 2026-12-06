CREATE TABLE "contracts"."task_claims" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"source" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"step_key" text NOT NULL,
	"membership_id" uuid NOT NULL,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_claims_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "task_claims_entity_key" UNIQUE("tenant_id","source","entity_id"),
	CONSTRAINT "task_claims_source_check" CHECK ("contracts"."task_claims"."source" in ('alteracao', 'pedido_ata', 'nota_fiscal', 'comunicacao', 'providencia', 'inspecao'))
);
--> statement-breakpoint
ALTER TABLE "contracts"."task_claims" ADD CONSTRAINT "task_claims_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."task_claims" ADD CONSTRAINT "task_claims_membership_fk" FOREIGN KEY ("tenant_id","membership_id") REFERENCES "core"."memberships"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_claims_membership_idx" ON "contracts"."task_claims" USING btree ("tenant_id","membership_id");--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.task_claims');
--> statement-breakpoint
-- A trava é a própria linha: assumir insere (ou troca a de etapa anterior), devolver apaga.
COMMENT ON TABLE contracts.task_claims IS 'Pendência assumida em Minhas tarefas (perfil, unidade ou designação), por etapa.';
