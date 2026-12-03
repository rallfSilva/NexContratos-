CREATE TABLE "contracts"."commitment_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"commitment_id" uuid NOT NULL,
	"contract_item_id" uuid NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "commitment_items_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "commitment_items_item_key" UNIQUE("commitment_id","contract_item_id"),
	CONSTRAINT "commitment_items_amount_check" CHECK ("contracts"."commitment_items"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "contracts"."commitment_movements" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"commitment_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"document_number" text,
	"moved_on" date NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"reverses_movement_id" uuid,
	"justification" text,
	"document_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "commitment_movements_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "commitment_movements_kind_check" CHECK ("contracts"."commitment_movements"."kind" in ('inicial', 'reforco', 'anulacao_parcial', 'anulacao_total', 'estorno')),
	CONSTRAINT "commitment_movements_sign_check" CHECK (("contracts"."commitment_movements"."kind" in ('inicial', 'reforco') and "contracts"."commitment_movements"."amount" > 0)
        or ("contracts"."commitment_movements"."kind" in ('anulacao_parcial', 'anulacao_total') and "contracts"."commitment_movements"."amount" < 0)
        or ("contracts"."commitment_movements"."kind" = 'estorno' and "contracts"."commitment_movements"."amount" <> 0)),
	CONSTRAINT "commitment_movements_reversal_check" CHECK (("contracts"."commitment_movements"."kind" = 'estorno') = ("contracts"."commitment_movements"."reverses_movement_id" is not null)),
	CONSTRAINT "commitment_movements_justification_check" CHECK ("contracts"."commitment_movements"."kind" = 'inicial' or length(trim(coalesce("contracts"."commitment_movements"."justification", ''))) > 0)
);
--> statement-breakpoint
CREATE TABLE "contracts"."commitments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"managing_unit_id" uuid,
	"supplier_id" uuid NOT NULL,
	"number" text NOT NULL,
	"year" integer NOT NULL,
	"issued_on" date NOT NULL,
	"kind" text NOT NULL,
	"process_number" text,
	"budget_unit" text,
	"program_work" text,
	"expense_nature" text,
	"funding_source" text,
	"allocation_code" text,
	"description" text,
	"document_id" uuid,
	"rp_status" text DEFAULT 'nao_inscrito' NOT NULL,
	"rp_inscribed_on" date,
	"rp_document" text,
	"status_reason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "commitments_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "commitments_number_key" UNIQUE("tenant_id","organization_id","year","number"),
	CONSTRAINT "commitments_kind_check" CHECK ("contracts"."commitments"."kind" in ('ordinario', 'estimativo', 'global')),
	CONSTRAINT "commitments_rp_status_check" CHECK ("contracts"."commitments"."rp_status" in ('nao_inscrito', 'processado', 'nao_processado')),
	CONSTRAINT "commitments_rp_check" CHECK ("contracts"."commitments"."rp_status" = 'nao_inscrito' or "contracts"."commitments"."rp_inscribed_on" is not null),
	CONSTRAINT "commitments_year_check" CHECK ("contracts"."commitments"."year" between 2000 and 2200 and "contracts"."commitments"."year" = extract(year from "contracts"."commitments"."issued_on")::integer),
	CONSTRAINT "commitments_number_check" CHECK (length(trim("contracts"."commitments"."number")) > 0),
	CONSTRAINT "commitments_expense_nature_format" CHECK ("contracts"."commitments"."expense_nature" is null or "contracts"."commitments"."expense_nature" ~ '^[0-9]\.[0-9]\.[0-9]{2}\.[0-9]{2}(\.[0-9]{2})?$')
);
--> statement-breakpoint
CREATE TABLE "contracts"."glosas" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"number" integer DEFAULT 0 NOT NULL,
	"year" integer DEFAULT 0 NOT NULL,
	"contract_item_id" uuid,
	"measurement_id" uuid,
	"invoice_id" uuid,
	"occurrence_id" uuid,
	"communication_id" uuid,
	"reason" text NOT NULL,
	"legal_basis" text,
	"amount" numeric(18, 2) NOT NULL,
	"reversal_amount" numeric(18, 2),
	"effective_amount" numeric(18, 2) GENERATED ALWAYS AS (case when status in ('efetivada', 'contestada', 'mantida') then amount when status = 'revertida' then amount - coalesce(reversal_amount, 0) else 0 end) STORED NOT NULL,
	"analysis_notes" text,
	"analyzed_at" timestamp with time zone,
	"analyzed_by" uuid,
	"decision_notes" text,
	"decided_at" timestamp with time zone,
	"decided_by" uuid,
	"contest_notes" text,
	"contested_at" timestamp with time zone,
	"reversal_reason" text,
	"reversed_at" timestamp with time zone,
	"reversed_by" uuid,
	"file_id" uuid,
	"status" text DEFAULT 'proposta' NOT NULL,
	"status_reason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "glosas_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "glosas_number_key" UNIQUE("contract_id","year","number"),
	CONSTRAINT "glosas_status_check" CHECK ("contracts"."glosas"."status" in ('proposta', 'em_analise', 'efetivada', 'indeferida', 'contestada', 'mantida', 'revertida', 'cancelada')),
	CONSTRAINT "glosas_amount_check" CHECK ("contracts"."glosas"."amount" > 0),
	CONSTRAINT "glosas_reason_text_check" CHECK (length(trim("contracts"."glosas"."reason")) > 0),
	CONSTRAINT "glosas_analysis_check" CHECK ("contracts"."glosas"."status" in ('proposta', 'cancelada') or ("contracts"."glosas"."analyzed_at" is not null and "contracts"."glosas"."analyzed_by" is not null)),
	CONSTRAINT "glosas_decided_check" CHECK ("contracts"."glosas"."status" in ('proposta', 'em_analise', 'cancelada')
        or ("contracts"."glosas"."decided_at" is not null and "contracts"."glosas"."decided_by" is not null and "contracts"."glosas"."decision_notes" is not null)),
	CONSTRAINT "glosas_contest_check" CHECK ("contracts"."glosas"."status" not in ('contestada', 'mantida') or ("contracts"."glosas"."contest_notes" is not null and "contracts"."glosas"."contested_at" is not null)),
	CONSTRAINT "glosas_reversal_check" CHECK ("contracts"."glosas"."status" <> 'revertida' or ("contracts"."glosas"."reversal_amount" is not null and "contracts"."glosas"."reversal_amount" > 0
        and "contracts"."glosas"."reversal_amount" <= "contracts"."glosas"."amount" and "contracts"."glosas"."reversal_reason" is not null
        and "contracts"."glosas"."reversed_at" is not null and "contracts"."glosas"."reversed_by" is not null)),
	CONSTRAINT "glosas_cancel_check" CHECK ("contracts"."glosas"."status" <> 'cancelada' or "contracts"."glosas"."status_reason" is not null)
);
--> statement-breakpoint
CREATE TABLE "contracts"."invoice_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"contract_item_id" uuid,
	"description" text NOT NULL,
	"quantity" numeric(18, 4) NOT NULL,
	"unit_price" numeric(18, 4) NOT NULL,
	"amount" numeric(18, 2) GENERATED ALWAYS AS (round(quantity * unit_price, 2)) STORED NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "invoice_items_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "invoice_items_values_check" CHECK ("contracts"."invoice_items"."quantity" > 0 and "contracts"."invoice_items"."unit_price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "contracts"."invoice_measurements" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"measurement_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "invoice_measurements_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "invoice_measurements_pair_key" UNIQUE("invoice_id","measurement_id"),
	CONSTRAINT "invoice_measurements_amount_check" CHECK ("contracts"."invoice_measurements"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "contracts"."invoice_reviews" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"notes" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "invoice_reviews_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "invoice_reviews_kind_check" CHECK ("contracts"."invoice_reviews"."kind" in ('conferencia', 'inconsistencia', 'correcao_solicitada', 'encaminhamento', 'atesto', 'devolucao', 'rejeicao', 'cancelamento', 'observacao')),
	CONSTRAINT "invoice_reviews_notes_check" CHECK (length(trim("contracts"."invoice_reviews"."notes")) > 0)
);
--> statement-breakpoint
CREATE TABLE "contracts"."invoices" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"number" text NOT NULL,
	"series" text DEFAULT '' NOT NULL,
	"access_key" text,
	"issuer_tax_id" text,
	"issuer_mismatch_reason" text,
	"issued_on" date NOT NULL,
	"received_on" date NOT NULL,
	"competence" date,
	"period_start" date,
	"period_end" date,
	"gross_amount" numeric(18, 2) NOT NULL,
	"discount_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"reported_withholdings_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"net_amount" numeric(18, 2) GENERATED ALWAYS AS (gross_amount - discount_amount - reported_withholdings_amount) STORED NOT NULL,
	"description" text,
	"file_id" uuid,
	"status" text DEFAULT 'recebida' NOT NULL,
	"status_reason" text,
	"attested_amount" numeric(18, 2),
	"attest_opinion" text,
	"attested_at" timestamp with time zone,
	"attested_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "invoices_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "invoices_kind_check" CHECK ("contracts"."invoices"."kind" in ('nfe', 'nfse', 'fatura', 'recibo', 'outro')),
	CONSTRAINT "invoices_status_check" CHECK ("contracts"."invoices"."status" in ('recebida', 'em_conferencia', 'aguardando_atesto', 'aguardando_correcao', 'atestada', 'rejeitada', 'cancelada')),
	CONSTRAINT "invoices_number_check" CHECK (length(trim("contracts"."invoices"."number")) > 0),
	CONSTRAINT "invoices_access_key_format" CHECK ("contracts"."invoices"."access_key" is null
        or ("contracts"."invoices"."kind" = 'nfe' and "contracts"."invoices"."access_key" ~ '^[0-9]{44}$')
        or ("contracts"."invoices"."kind" = 'nfse' and "contracts"."invoices"."access_key" ~ '^[0-9]{50}$')),
	CONSTRAINT "invoices_issuer_tax_id_format" CHECK ("contracts"."invoices"."issuer_tax_id" is null or "contracts"."invoices"."issuer_tax_id" ~ '^([0-9]{11}|[0-9]{14})$'),
	CONSTRAINT "invoices_amounts_check" CHECK ("contracts"."invoices"."gross_amount" > 0 and "contracts"."invoices"."discount_amount" >= 0 and "contracts"."invoices"."reported_withholdings_amount" >= 0
        and "contracts"."invoices"."discount_amount" + "contracts"."invoices"."reported_withholdings_amount" <= "contracts"."invoices"."gross_amount"),
	CONSTRAINT "invoices_dates_check" CHECK ("contracts"."invoices"."received_on" >= "contracts"."invoices"."issued_on"),
	CONSTRAINT "invoices_period_check" CHECK ("contracts"."invoices"."period_start" is null or "contracts"."invoices"."period_end" is null or "contracts"."invoices"."period_end" >= "contracts"."invoices"."period_start"),
	CONSTRAINT "invoices_competence_check" CHECK ("contracts"."invoices"."competence" is null or extract(day from "contracts"."invoices"."competence") = 1),
	CONSTRAINT "invoices_attested_check" CHECK ("contracts"."invoices"."status" <> 'atestada' or ("contracts"."invoices"."attested_at" is not null and "contracts"."invoices"."attested_by" is not null
        and "contracts"."invoices"."attest_opinion" is not null and "contracts"."invoices"."attested_amount" is not null)),
	CONSTRAINT "invoices_attested_amount_check" CHECK ("contracts"."invoices"."attested_amount" is null or ("contracts"."invoices"."attested_amount" >= 0 and "contracts"."invoices"."attested_amount" <= "contracts"."invoices"."gross_amount" - "contracts"."invoices"."discount_amount")),
	CONSTRAINT "invoices_reason_check" CHECK ("contracts"."invoices"."status" not in ('rejeitada', 'cancelada', 'aguardando_correcao') or "contracts"."invoices"."status_reason" is not null)
);
--> statement-breakpoint
CREATE TABLE "contracts"."liquidations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"commitment_id" uuid NOT NULL,
	"document_number" text NOT NULL,
	"liquidated_on" date NOT NULL,
	"gross_amount" numeric(18, 2) NOT NULL,
	"deductions_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"notes" text,
	"file_id" uuid,
	"status" text DEFAULT 'registrada' NOT NULL,
	"status_reason" text,
	"reversed_at" timestamp with time zone,
	"reversed_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "liquidations_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "liquidations_status_check" CHECK ("contracts"."liquidations"."status" in ('registrada', 'estornada')),
	CONSTRAINT "liquidations_amounts_check" CHECK ("contracts"."liquidations"."gross_amount" > 0 and "contracts"."liquidations"."deductions_amount" >= 0 and "contracts"."liquidations"."deductions_amount" <= "contracts"."liquidations"."gross_amount"),
	CONSTRAINT "liquidations_document_check" CHECK (length(trim("contracts"."liquidations"."document_number")) > 0),
	CONSTRAINT "liquidations_reversal_check" CHECK ("contracts"."liquidations"."status" <> 'estornada' or ("contracts"."liquidations"."status_reason" is not null and "contracts"."liquidations"."reversed_at" is not null and "contracts"."liquidations"."reversed_by" is not null))
);
--> statement-breakpoint
CREATE TABLE "contracts"."measurement_valuations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"measurement_id" uuid NOT NULL,
	"measurement_item_id" uuid NOT NULL,
	"contract_item_id" uuid NOT NULL,
	"accepted_quantity" numeric(18, 4) NOT NULL,
	"unit_price" numeric(18, 4) NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "measurement_valuations_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "measurement_valuations_item_key" UNIQUE("measurement_item_id"),
	CONSTRAINT "measurement_valuations_values_check" CHECK ("contracts"."measurement_valuations"."accepted_quantity" >= 0 and "contracts"."measurement_valuations"."unit_price" >= 0 and "contracts"."measurement_valuations"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "contracts"."payments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"liquidation_id" uuid NOT NULL,
	"document_number" text NOT NULL,
	"paid_on" date NOT NULL,
	"net_amount" numeric(18, 2) NOT NULL,
	"withheld_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"gross_amount" numeric(18, 2) GENERATED ALWAYS AS (net_amount + withheld_amount) STORED NOT NULL,
	"bank_account_id" uuid,
	"funding_source" text,
	"out_of_order_reason" text,
	"file_id" uuid,
	"status" text DEFAULT 'registrado' NOT NULL,
	"status_reason" text,
	"reversed_at" timestamp with time zone,
	"reversed_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "payments_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "payments_status_check" CHECK ("contracts"."payments"."status" in ('registrado', 'estornado')),
	CONSTRAINT "payments_amounts_check" CHECK ("contracts"."payments"."net_amount" >= 0 and "contracts"."payments"."withheld_amount" >= 0 and "contracts"."payments"."net_amount" + "contracts"."payments"."withheld_amount" > 0),
	CONSTRAINT "payments_document_check" CHECK (length(trim("contracts"."payments"."document_number")) > 0),
	CONSTRAINT "payments_reversal_check" CHECK ("contracts"."payments"."status" <> 'estornado' or ("contracts"."payments"."status_reason" is not null and "contracts"."payments"."reversed_at" is not null and "contracts"."payments"."reversed_by" is not null))
);
--> statement-breakpoint
CREATE TABLE "contracts"."withholding_types" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"tax" text NOT NULL,
	"description" text,
	"active" boolean DEFAULT true NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "withholding_types_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "withholding_types_code_key" UNIQUE("tenant_id","code"),
	CONSTRAINT "withholding_types_tax_check" CHECK ("contracts"."withholding_types"."tax" in ('irrf', 'csll_pis_cofins', 'inss', 'iss', 'ibs', 'cbs', 'outro')),
	CONSTRAINT "withholding_types_code_format" CHECK ("contracts"."withholding_types"."code" ~ '^[a-z0-9_]{2,40}$')
);
--> statement-breakpoint
CREATE TABLE "contracts"."withholdings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"liquidation_id" uuid NOT NULL,
	"withholding_type_id" uuid NOT NULL,
	"base_amount" numeric(18, 2) NOT NULL,
	"rate" numeric(9, 4),
	"amount" numeric(18, 2) NOT NULL,
	"withheld_on" date NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "withholdings_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "withholdings_values_check" CHECK ("contracts"."withholdings"."base_amount" >= 0 and "contracts"."withholdings"."amount" > 0 and ("contracts"."withholdings"."rate" is null or ("contracts"."withholdings"."rate" >= 0 and "contracts"."withholdings"."rate" <= 100)))
);
--> statement-breakpoint
ALTER TABLE "contracts"."contract_events" DROP CONSTRAINT "contract_events_type_check";--> statement-breakpoint
ALTER TABLE "contracts"."record_sequences" DROP CONSTRAINT "record_sequences_kind_check";--> statement-breakpoint
ALTER TABLE "contracts"."commitment_items" ADD CONSTRAINT "commitment_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."commitment_items" ADD CONSTRAINT "commitment_items_commitment_fk" FOREIGN KEY ("tenant_id","commitment_id") REFERENCES "contracts"."commitments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."commitment_items" ADD CONSTRAINT "commitment_items_contract_item_fk" FOREIGN KEY ("tenant_id","contract_item_id") REFERENCES "contracts"."contract_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."commitment_movements" ADD CONSTRAINT "commitment_movements_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."commitment_movements" ADD CONSTRAINT "commitment_movements_commitment_fk" FOREIGN KEY ("tenant_id","commitment_id") REFERENCES "contracts"."commitments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."commitment_movements" ADD CONSTRAINT "commitment_movements_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."commitment_movements" ADD CONSTRAINT "commitment_movements_reverses_fk" FOREIGN KEY ("tenant_id","reverses_movement_id") REFERENCES "contracts"."commitment_movements"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."commitment_movements" ADD CONSTRAINT "commitment_movements_document_fk" FOREIGN KEY ("tenant_id","document_id") REFERENCES "contracts"."contract_documents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."commitments" ADD CONSTRAINT "commitments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."commitments" ADD CONSTRAINT "commitments_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."commitments" ADD CONSTRAINT "commitments_organization_fk" FOREIGN KEY ("tenant_id","organization_id") REFERENCES "core"."organizations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."commitments" ADD CONSTRAINT "commitments_managing_unit_fk" FOREIGN KEY ("tenant_id","managing_unit_id") REFERENCES "core"."organizational_units"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."commitments" ADD CONSTRAINT "commitments_supplier_fk" FOREIGN KEY ("tenant_id","supplier_id") REFERENCES "contracts"."suppliers"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."commitments" ADD CONSTRAINT "commitments_document_fk" FOREIGN KEY ("tenant_id","document_id") REFERENCES "contracts"."contract_documents"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."glosas" ADD CONSTRAINT "glosas_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."glosas" ADD CONSTRAINT "glosas_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."glosas" ADD CONSTRAINT "glosas_contract_item_fk" FOREIGN KEY ("tenant_id","contract_item_id") REFERENCES "contracts"."contract_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."glosas" ADD CONSTRAINT "glosas_measurement_fk" FOREIGN KEY ("tenant_id","measurement_id") REFERENCES "contracts"."contract_measurements"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."glosas" ADD CONSTRAINT "glosas_invoice_fk" FOREIGN KEY ("tenant_id","invoice_id") REFERENCES "contracts"."invoices"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."glosas" ADD CONSTRAINT "glosas_occurrence_fk" FOREIGN KEY ("tenant_id","occurrence_id") REFERENCES "contracts"."contract_occurrences"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."glosas" ADD CONSTRAINT "glosas_communication_fk" FOREIGN KEY ("tenant_id","communication_id") REFERENCES "contracts"."occurrence_communications"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."glosas" ADD CONSTRAINT "glosas_file_fk" FOREIGN KEY ("tenant_id","file_id") REFERENCES "core"."files"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."invoice_items" ADD CONSTRAINT "invoice_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."invoice_items" ADD CONSTRAINT "invoice_items_invoice_fk" FOREIGN KEY ("tenant_id","invoice_id") REFERENCES "contracts"."invoices"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."invoice_items" ADD CONSTRAINT "invoice_items_contract_item_fk" FOREIGN KEY ("tenant_id","contract_item_id") REFERENCES "contracts"."contract_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."invoice_measurements" ADD CONSTRAINT "invoice_measurements_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."invoice_measurements" ADD CONSTRAINT "invoice_measurements_invoice_fk" FOREIGN KEY ("tenant_id","invoice_id") REFERENCES "contracts"."invoices"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."invoice_measurements" ADD CONSTRAINT "invoice_measurements_measurement_fk" FOREIGN KEY ("tenant_id","measurement_id") REFERENCES "contracts"."contract_measurements"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."invoice_measurements" ADD CONSTRAINT "invoice_measurements_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."invoice_reviews" ADD CONSTRAINT "invoice_reviews_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."invoice_reviews" ADD CONSTRAINT "invoice_reviews_invoice_fk" FOREIGN KEY ("tenant_id","invoice_id") REFERENCES "contracts"."invoices"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."invoice_reviews" ADD CONSTRAINT "invoice_reviews_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."invoices" ADD CONSTRAINT "invoices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."invoices" ADD CONSTRAINT "invoices_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."invoices" ADD CONSTRAINT "invoices_supplier_fk" FOREIGN KEY ("tenant_id","supplier_id") REFERENCES "contracts"."suppliers"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."invoices" ADD CONSTRAINT "invoices_file_fk" FOREIGN KEY ("tenant_id","file_id") REFERENCES "core"."files"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."liquidations" ADD CONSTRAINT "liquidations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."liquidations" ADD CONSTRAINT "liquidations_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."liquidations" ADD CONSTRAINT "liquidations_invoice_fk" FOREIGN KEY ("tenant_id","invoice_id") REFERENCES "contracts"."invoices"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."liquidations" ADD CONSTRAINT "liquidations_commitment_fk" FOREIGN KEY ("tenant_id","commitment_id") REFERENCES "contracts"."commitments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."liquidations" ADD CONSTRAINT "liquidations_file_fk" FOREIGN KEY ("tenant_id","file_id") REFERENCES "core"."files"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."measurement_valuations" ADD CONSTRAINT "measurement_valuations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."measurement_valuations" ADD CONSTRAINT "measurement_valuations_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."measurement_valuations" ADD CONSTRAINT "measurement_valuations_measurement_fk" FOREIGN KEY ("tenant_id","measurement_id") REFERENCES "contracts"."contract_measurements"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."measurement_valuations" ADD CONSTRAINT "measurement_valuations_item_fk" FOREIGN KEY ("tenant_id","measurement_item_id") REFERENCES "contracts"."measurement_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."measurement_valuations" ADD CONSTRAINT "measurement_valuations_contract_item_fk" FOREIGN KEY ("tenant_id","contract_item_id") REFERENCES "contracts"."contract_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."payments" ADD CONSTRAINT "payments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."payments" ADD CONSTRAINT "payments_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."payments" ADD CONSTRAINT "payments_liquidation_fk" FOREIGN KEY ("tenant_id","liquidation_id") REFERENCES "contracts"."liquidations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."payments" ADD CONSTRAINT "payments_bank_account_fk" FOREIGN KEY ("tenant_id","bank_account_id") REFERENCES "contracts"."supplier_bank_accounts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."payments" ADD CONSTRAINT "payments_file_fk" FOREIGN KEY ("tenant_id","file_id") REFERENCES "core"."files"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."withholding_types" ADD CONSTRAINT "withholding_types_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."withholdings" ADD CONSTRAINT "withholdings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."withholdings" ADD CONSTRAINT "withholdings_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."withholdings" ADD CONSTRAINT "withholdings_liquidation_fk" FOREIGN KEY ("tenant_id","liquidation_id") REFERENCES "contracts"."liquidations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."withholdings" ADD CONSTRAINT "withholdings_type_fk" FOREIGN KEY ("tenant_id","withholding_type_id") REFERENCES "contracts"."withholding_types"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "commitment_movements_initial_key" ON "contracts"."commitment_movements" USING btree ("commitment_id") WHERE "contracts"."commitment_movements"."kind" = 'inicial';--> statement-breakpoint
CREATE UNIQUE INDEX "commitment_movements_reversal_key" ON "contracts"."commitment_movements" USING btree ("reverses_movement_id") WHERE "contracts"."commitment_movements"."reverses_movement_id" is not null;--> statement-breakpoint
CREATE INDEX "commitment_movements_commitment_idx" ON "contracts"."commitment_movements" USING btree ("tenant_id","commitment_id","moved_on");--> statement-breakpoint
CREATE INDEX "commitment_movements_contract_idx" ON "contracts"."commitment_movements" USING btree ("tenant_id","contract_id");--> statement-breakpoint
CREATE INDEX "commitments_contract_idx" ON "contracts"."commitments" USING btree ("tenant_id","contract_id","year");--> statement-breakpoint
CREATE INDEX "commitments_year_idx" ON "contracts"."commitments" USING btree ("tenant_id","year");--> statement-breakpoint
CREATE INDEX "glosas_contract_idx" ON "contracts"."glosas" USING btree ("tenant_id","contract_id","status");--> statement-breakpoint
CREATE INDEX "glosas_invoice_idx" ON "contracts"."glosas" USING btree ("tenant_id","invoice_id");--> statement-breakpoint
CREATE INDEX "glosas_measurement_idx" ON "contracts"."glosas" USING btree ("tenant_id","measurement_id");--> statement-breakpoint
CREATE INDEX "invoice_items_invoice_idx" ON "contracts"."invoice_items" USING btree ("tenant_id","invoice_id");--> statement-breakpoint
CREATE INDEX "invoice_measurements_measurement_idx" ON "contracts"."invoice_measurements" USING btree ("tenant_id","measurement_id");--> statement-breakpoint
CREATE INDEX "invoice_reviews_invoice_idx" ON "contracts"."invoice_reviews" USING btree ("tenant_id","invoice_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_number_key" ON "contracts"."invoices" USING btree ("tenant_id","supplier_id","kind","series","number") WHERE "contracts"."invoices"."status" not in ('rejeitada', 'cancelada');--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_access_key_key" ON "contracts"."invoices" USING btree ("tenant_id","access_key") WHERE "contracts"."invoices"."access_key" is not null and "contracts"."invoices"."status" not in ('rejeitada', 'cancelada');--> statement-breakpoint
CREATE INDEX "invoices_contract_idx" ON "contracts"."invoices" USING btree ("tenant_id","contract_id","received_on");--> statement-breakpoint
CREATE INDEX "invoices_status_idx" ON "contracts"."invoices" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "liquidations_contract_idx" ON "contracts"."liquidations" USING btree ("tenant_id","contract_id","liquidated_on");--> statement-breakpoint
CREATE INDEX "liquidations_invoice_idx" ON "contracts"."liquidations" USING btree ("tenant_id","invoice_id");--> statement-breakpoint
CREATE INDEX "liquidations_commitment_idx" ON "contracts"."liquidations" USING btree ("tenant_id","commitment_id");--> statement-breakpoint
CREATE INDEX "measurement_valuations_measurement_idx" ON "contracts"."measurement_valuations" USING btree ("tenant_id","measurement_id");--> statement-breakpoint
CREATE INDEX "measurement_valuations_contract_item_idx" ON "contracts"."measurement_valuations" USING btree ("tenant_id","contract_item_id");--> statement-breakpoint
CREATE INDEX "payments_contract_idx" ON "contracts"."payments" USING btree ("tenant_id","contract_id","paid_on");--> statement-breakpoint
CREATE INDEX "payments_liquidation_idx" ON "contracts"."payments" USING btree ("tenant_id","liquidation_id");--> statement-breakpoint
CREATE INDEX "withholdings_liquidation_idx" ON "contracts"."withholdings" USING btree ("tenant_id","liquidation_id");--> statement-breakpoint
ALTER TABLE "contracts"."contract_events" ADD CONSTRAINT "contract_events_type_check" CHECK ("contracts"."contract_events"."type" in ('created', 'updated', 'approved', 'signed', 'published', 'validity_started', 'designation_added', 'designation_replaced', 'designation_revoked', 'document_added', 'document_replaced', 'document_cancelled', 'item_changed', 'value_entry', 'classification_changed', 'status_changed', 'suspended', 'resumed', 'closed', 'terminated', 'cancelled', 'note', 'inspection_plan_approved', 'inspection_scheduled', 'inspection_completed', 'inspection_cancelled', 'occurrence_registered', 'occurrence_closed', 'communication_sent', 'corrective_action_registered', 'measurement_registered', 'measurement_attested', 'inspection_report_issued', 'commitment_registered', 'commitment_moved', 'invoice_registered', 'invoice_attested', 'invoice_rejected', 'liquidation_registered', 'liquidation_reversed', 'payment_registered', 'payment_reversed', 'glosa_proposed', 'glosa_decided', 'glosa_reversed'));--> statement-breakpoint
ALTER TABLE "contracts"."record_sequences" ADD CONSTRAINT "record_sequences_kind_check" CHECK ("contracts"."record_sequences"."kind" in ('inspection', 'occurrence', 'communication', 'measurement', 'glosa'));--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Fase 06: acompanhamento financeiro. Nenhum saldo fica gravado: os valores entram por linhas
-- somente de inserção ou por documentos que saem por estorno, e os saldos são visões. Os
-- gatilhos travam a linha do empenho, da nota, da medição ou da liquidação (FOR UPDATE) antes de
-- conferir os limites, então duas operações simultâneas nunca passam do saldo.
-- Ordem: funções e gatilhos, visões, cargas (antes do RLS forçado), RLS, privilégios e permissões.
-- ---------------------------------------------------------------------------

-- Fornecedor do empenho e da nota é o do contrato.
CREATE FUNCTION contracts.guard_contract_supplier() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  contract_supplier uuid;
BEGIN
  SELECT supplier_id INTO contract_supplier FROM contracts.contracts
  WHERE tenant_id = NEW.tenant_id AND id = NEW.contract_id;
  IF contract_supplier IS DISTINCT FROM NEW.supplier_id THEN
    RAISE EXCEPTION 'o fornecedor precisa ser o do contrato'
      USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_supplier';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
-- Item do contrato ligado a um registro filho precisa ser do contrato do registro pai.
-- TG_ARGV: tabela pai, coluna que aponta o pai.
CREATE FUNCTION contracts.guard_item_same_contract() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  rec jsonb := to_jsonb(NEW);
  parent_contract uuid;
  item_contract uuid;
BEGIN
  IF rec ->> 'contract_item_id' IS NULL THEN
    RETURN NEW;
  END IF;
  EXECUTE format('SELECT contract_id FROM contracts.%I WHERE tenant_id = $1 AND id = $2', TG_ARGV[0])
    INTO parent_contract USING NEW.tenant_id, (rec ->> TG_ARGV[1])::uuid;
  SELECT contract_id INTO item_contract FROM contracts.contract_items
  WHERE tenant_id = NEW.tenant_id AND id = (rec ->> 'contract_item_id')::uuid;
  IF item_contract IS DISTINCT FROM parent_contract THEN
    RAISE EXCEPTION 'o item é de outro contrato'
      USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_same_contract';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Valoração da medição atestada
-- ---------------------------------------------------------------------------
-- A linha de valoração é sempre calculada aqui, a partir do item da medição e do preço do item
-- do contrato: uma inserção direta não consegue gravar outro valor, e só há uma por item.
CREATE FUNCTION contracts.fill_measurement_valuation() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  src record;
BEGIN
  SELECT m.contract_id, m.status, mi.measurement_id, mi.contract_item_id, mi.accepted_quantity,
         ci.unit_price
    INTO src
  FROM contracts.measurement_items mi
  JOIN contracts.contract_measurements m ON m.tenant_id = mi.tenant_id AND m.id = mi.measurement_id
  JOIN contracts.contract_items ci ON ci.tenant_id = mi.tenant_id AND ci.id = mi.contract_item_id
  WHERE mi.tenant_id = NEW.tenant_id AND mi.id = NEW.measurement_item_id;
  IF src IS NULL OR src.status <> 'atestada' THEN
    RAISE EXCEPTION 'só item de medição atestada, ligado a item do contrato, é valorado'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'measurement_valuations_source';
  END IF;
  NEW.contract_id := src.contract_id;
  NEW.measurement_id := src.measurement_id;
  NEW.contract_item_id := src.contract_item_id;
  NEW.accepted_quantity := src.accepted_quantity;
  NEW.unit_price := src.unit_price;
  NEW.amount := round(src.accepted_quantity * src.unit_price, 2);
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER fill_measurement_valuation BEFORE INSERT ON contracts.measurement_valuations
  FOR EACH ROW EXECUTE FUNCTION contracts.fill_measurement_valuation();
--> statement-breakpoint
-- No atesto, congela quantidade aceita e preço unitário de cada item ligado a item do contrato.
CREATE FUNCTION contracts.value_attested_measurement() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO contracts.measurement_valuations
    (tenant_id, contract_id, measurement_id, measurement_item_id, contract_item_id,
     accepted_quantity, unit_price, amount)
  SELECT mi.tenant_id, NEW.contract_id, NEW.id, mi.id, mi.contract_item_id, 0, 0, 0
  FROM contracts.measurement_items mi
  WHERE mi.tenant_id = NEW.tenant_id AND mi.measurement_id = NEW.id
    AND mi.contract_item_id IS NOT NULL
  ON CONFLICT (measurement_item_id) DO NOTHING;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER value_attested_measurement AFTER UPDATE OF status ON contracts.contract_measurements
  FOR EACH ROW WHEN (NEW.status = 'atestada' AND OLD.status IS DISTINCT FROM 'atestada')
  EXECUTE FUNCTION contracts.value_attested_measurement();
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Valores derivados usados pelos gatilhos (os mesmos cálculos das visões)
-- ---------------------------------------------------------------------------
CREATE FUNCTION contracts.commitment_total(p_tenant uuid, p_commitment uuid) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT coalesce(sum(amount), 0) FROM contracts.commitment_movements
  WHERE tenant_id = p_tenant AND commitment_id = p_commitment
$$;
--> statement-breakpoint
CREATE FUNCTION contracts.commitment_liquidated(p_tenant uuid, p_commitment uuid) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT coalesce(sum(gross_amount), 0) FROM contracts.liquidations
  WHERE tenant_id = p_tenant AND commitment_id = p_commitment AND status = 'registrada'
$$;
--> statement-breakpoint
-- Liquidável da nota: valor atestado menos as glosas que valem contra ela.
CREATE FUNCTION contracts.invoice_liquidable(p_tenant uuid, p_invoice uuid) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN i.status = 'atestada' THEN coalesce(i.attested_amount, 0) ELSE 0 END
    - coalesce((SELECT sum(g.effective_amount) FROM contracts.glosas g
                WHERE g.tenant_id = i.tenant_id AND g.invoice_id = i.id), 0)
  FROM contracts.invoices i
  WHERE i.tenant_id = p_tenant AND i.id = p_invoice
$$;
--> statement-breakpoint
CREATE FUNCTION contracts.invoice_liquidated(p_tenant uuid, p_invoice uuid) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT coalesce(sum(gross_amount), 0) FROM contracts.liquidations
  WHERE tenant_id = p_tenant AND invoice_id = p_invoice AND status = 'registrada'
$$;
--> statement-breakpoint
-- Alocável da medição: valor atestado (valoração) menos glosas da medição que não apontam nota.
CREATE FUNCTION contracts.measurement_allocable(p_tenant uuid, p_measurement uuid) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT coalesce((SELECT sum(amount) FROM contracts.measurement_valuations
                   WHERE tenant_id = p_tenant AND measurement_id = p_measurement), 0)
    - coalesce((SELECT sum(effective_amount) FROM contracts.glosas
                WHERE tenant_id = p_tenant AND measurement_id = p_measurement AND invoice_id IS NULL), 0)
$$;
--> statement-breakpoint
CREATE FUNCTION contracts.measurement_allocated(p_tenant uuid, p_measurement uuid) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT coalesce(sum(l.amount), 0)
  FROM contracts.invoice_measurements l
  JOIN contracts.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
  WHERE l.tenant_id = p_tenant AND l.measurement_id = p_measurement
    AND i.status NOT IN ('rejeitada', 'cancelada')
$$;
--> statement-breakpoint
CREATE FUNCTION contracts.raise_limit(p_constraint text, p_message text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '%', p_message USING ERRCODE = 'check_violation', CONSTRAINT = p_constraint;
END
$$;
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Empenhos e movimentos
-- ---------------------------------------------------------------------------
-- Contrato e fornecedor do empenho não mudam; qualquer outra alteração cadastral traz motivo novo.
CREATE FUNCTION contracts.guard_commitment_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.contract_id IS DISTINCT FROM OLD.contract_id OR NEW.supplier_id IS DISTINCT FROM OLD.supplier_id THEN
    RAISE EXCEPTION 'contrato e fornecedor do empenho não mudam'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'commitments_identity_locked';
  END IF;
  IF NEW.status_reason IS NULL OR btrim(NEW.status_reason) = ''
     OR NEW.status_reason IS NOT DISTINCT FROM OLD.status_reason THEN
    RAISE EXCEPTION 'a alteração do empenho exige uma justificativa nova'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'commitments_reason_required';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER guard_contract_supplier BEFORE INSERT ON contracts.commitments
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_contract_supplier();
--> statement-breakpoint
CREATE TRIGGER guard_commitment_update BEFORE UPDATE ON contracts.commitments
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_commitment_update();
--> statement-breakpoint
-- Antes do movimento: trava o empenho; o primeiro movimento é o inicial; estorno desfaz
-- exatamente um reforço ou uma anulação do mesmo empenho.
CREATE FUNCTION contracts.before_commitment_movement() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  reversed record;
BEGIN
  PERFORM 1 FROM contracts.commitments
  WHERE tenant_id = NEW.tenant_id AND id = NEW.commitment_id FOR UPDATE;
  IF NEW.kind <> 'inicial' AND NOT EXISTS (
    SELECT 1 FROM contracts.commitment_movements
    WHERE tenant_id = NEW.tenant_id AND commitment_id = NEW.commitment_id AND kind = 'inicial'
  ) THEN
    PERFORM contracts.raise_limit('commitment_movements_initial_first',
      'o primeiro movimento do empenho é o valor inicial');
  END IF;
  IF NEW.kind = 'estorno' THEN
    SELECT commitment_id, kind, amount INTO reversed FROM contracts.commitment_movements
    WHERE tenant_id = NEW.tenant_id AND id = NEW.reverses_movement_id;
    IF reversed.commitment_id IS DISTINCT FROM NEW.commitment_id
       OR reversed.kind NOT IN ('reforco', 'anulacao_parcial', 'anulacao_total')
       OR NEW.amount <> -reversed.amount THEN
      PERFORM contracts.raise_limit('commitment_movements_reversal',
        'o estorno desfaz o valor exato de um reforço ou anulação do mesmo empenho');
    END IF;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
-- Depois do movimento: o empenhado nunca fica abaixo do liquidado; anulação total zera o saldo.
CREATE FUNCTION contracts.after_commitment_movement() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  total numeric := contracts.commitment_total(NEW.tenant_id, NEW.commitment_id);
  liquidated numeric := contracts.commitment_liquidated(NEW.tenant_id, NEW.commitment_id);
BEGIN
  IF total < liquidated THEN
    PERFORM contracts.raise_limit('commitment_movements_balance',
      format('a anulação passa do saldo do empenho (empenhado %s, liquidado %s)', total - NEW.amount, liquidated));
  END IF;
  IF NEW.kind = 'anulacao_total' AND total <> liquidated THEN
    PERFORM contracts.raise_limit('commitment_movements_total_annulment',
      'a anulação total precisa ser igual ao saldo do empenho');
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER before_commitment_movement BEFORE INSERT ON contracts.commitment_movements
  FOR EACH ROW EXECUTE FUNCTION contracts.before_commitment_movement();
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT ON contracts.commitment_movements
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('commitment_id:commitments');
--> statement-breakpoint
CREATE TRIGGER after_commitment_movement AFTER INSERT ON contracts.commitment_movements
  FOR EACH ROW EXECUTE FUNCTION contracts.after_commitment_movement();
--> statement-breakpoint
CREATE TRIGGER guard_item_same_contract BEFORE INSERT OR UPDATE ON contracts.commitment_items
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_item_same_contract('commitments', 'commitment_id');
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Notas fiscais
-- ---------------------------------------------------------------------------
CREATE TRIGGER guard_contract_supplier BEFORE INSERT OR UPDATE OF supplier_id, contract_id ON contracts.invoices
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_contract_supplier();
--> statement-breakpoint
CREATE TRIGGER guard_status_transition BEFORE UPDATE OF status ON contracts.invoices
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_status_transition(
    'recebida>em_conferencia',
    'recebida>rejeitada',
    'recebida>cancelada',
    'em_conferencia>aguardando_atesto',
    'em_conferencia>aguardando_correcao',
    'em_conferencia>rejeitada',
    'em_conferencia>cancelada',
    'aguardando_correcao>em_conferencia',
    'aguardando_correcao>rejeitada',
    'aguardando_correcao>cancelada',
    'aguardando_atesto>atestada',
    'aguardando_atesto>aguardando_correcao',
    'aguardando_atesto>rejeitada',
    'atestada>cancelada');
--> statement-breakpoint
CREATE TRIGGER guard_frozen_columns BEFORE UPDATE ON contracts.invoices
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_frozen_columns('recebida,em_conferencia,aguardando_correcao', 'attested_amount', 'attest_opinion', 'attested_at', 'attested_by', 'net_amount');
--> statement-breakpoint
-- Colunas geradas (net_amount, gross_amount, effective_amount) chegam nulas no gatilho BEFORE
-- UPDATE e são recalculadas pelo banco depois; por isso entram na lista de colunas liberadas.
-- Nota com medições: o valor atestado é a soma alocada. Nota atestada só é cancelada sem
-- liquidação registrada.
CREATE FUNCTION contracts.guard_invoice_status() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  allocated numeric;
  links integer;
BEGIN
  IF NEW.status = 'atestada' AND OLD.status <> 'atestada' THEN
    SELECT count(*), coalesce(sum(amount), 0) INTO links, allocated
    FROM contracts.invoice_measurements WHERE tenant_id = NEW.tenant_id AND invoice_id = NEW.id;
    IF links > 0 AND NEW.attested_amount IS DISTINCT FROM allocated THEN
      PERFORM contracts.raise_limit('invoices_attested_allocation',
        format('nota com medições: o valor atestado é a soma alocada (%s)', allocated));
    END IF;
  END IF;
  IF OLD.status = 'atestada' AND NEW.status <> 'atestada'
     AND contracts.invoice_liquidated(NEW.tenant_id, NEW.id) > 0 THEN
    PERFORM contracts.raise_limit('invoices_has_liquidation',
      'a nota tem liquidação registrada; estorne a liquidação antes');
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER guard_invoice_status BEFORE UPDATE OF status ON contracts.invoices
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_invoice_status();
--> statement-breakpoint
CREATE TRIGGER guard_parent_open BEFORE INSERT OR UPDATE OR DELETE ON contracts.invoice_items
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_parent_open('invoices', 'invoice_id', 'recebida,em_conferencia,aguardando_correcao');
--> statement-breakpoint
CREATE TRIGGER guard_item_same_contract BEFORE INSERT OR UPDATE ON contracts.invoice_items
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_item_same_contract('invoices', 'invoice_id');
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT ON contracts.invoice_reviews
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('invoice_id:invoices');
--> statement-breakpoint
-- Nota x medição: medição atestada do mesmo contrato; trava as duas linhas antes de somar.
CREATE FUNCTION contracts.before_invoice_measurement() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  m_status text;
BEGIN
  PERFORM 1 FROM contracts.invoices WHERE tenant_id = NEW.tenant_id AND id = NEW.invoice_id FOR UPDATE;
  SELECT status INTO m_status FROM contracts.contract_measurements
  WHERE tenant_id = NEW.tenant_id AND id = NEW.measurement_id FOR UPDATE;
  IF m_status IS DISTINCT FROM 'atestada' THEN
    PERFORM contracts.raise_limit('invoice_measurements_attested',
      'só medição atestada pode ser vinculada a nota fiscal');
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
-- A soma alocada de uma medição não passa do valor atestado dela (menos glosas sem nota) e a de
-- uma nota não passa do valor da nota (bruto menos descontos): impede cobrança em duplicidade.
CREATE FUNCTION contracts.after_invoice_measurement() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  allocated numeric := contracts.measurement_allocated(NEW.tenant_id, NEW.measurement_id);
  allocable numeric := contracts.measurement_allocable(NEW.tenant_id, NEW.measurement_id);
  invoice_total numeric;
  invoice_cap numeric;
BEGIN
  IF allocated > allocable THEN
    PERFORM contracts.raise_limit('invoice_measurements_measurement_limit',
      format('a medição já tem %s alocados em notas; o atestado disponível é %s', allocated - NEW.amount, allocable));
  END IF;
  SELECT coalesce(sum(amount), 0) INTO invoice_total FROM contracts.invoice_measurements
  WHERE tenant_id = NEW.tenant_id AND invoice_id = NEW.invoice_id;
  SELECT gross_amount - discount_amount INTO invoice_cap FROM contracts.invoices
  WHERE tenant_id = NEW.tenant_id AND id = NEW.invoice_id;
  IF invoice_total > invoice_cap THEN
    PERFORM contracts.raise_limit('invoice_measurements_invoice_limit',
      format('a soma alocada (%s) passa do valor da nota (%s)', invoice_total, invoice_cap));
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER guard_parent_open BEFORE INSERT OR UPDATE OR DELETE ON contracts.invoice_measurements
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_parent_open('invoices', 'invoice_id', 'recebida,em_conferencia,aguardando_correcao');
--> statement-breakpoint
CREATE TRIGGER before_invoice_measurement BEFORE INSERT OR UPDATE ON contracts.invoice_measurements
  FOR EACH ROW EXECUTE FUNCTION contracts.before_invoice_measurement();
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT OR UPDATE ON contracts.invoice_measurements
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('invoice_id:invoices', 'measurement_id:contract_measurements');
--> statement-breakpoint
CREATE TRIGGER after_invoice_measurement AFTER INSERT OR UPDATE ON contracts.invoice_measurements
  FOR EACH ROW EXECUTE FUNCTION contracts.after_invoice_measurement();
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Liquidações
-- ---------------------------------------------------------------------------
CREATE FUNCTION contracts.before_liquidation() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  inv_status text;
BEGIN
  PERFORM 1 FROM contracts.commitments WHERE tenant_id = NEW.tenant_id AND id = NEW.commitment_id FOR UPDATE;
  SELECT status INTO inv_status FROM contracts.invoices
  WHERE tenant_id = NEW.tenant_id AND id = NEW.invoice_id FOR UPDATE;
  IF TG_OP = 'INSERT' AND inv_status IS DISTINCT FROM 'atestada' THEN
    PERFORM contracts.raise_limit('liquidations_invoice_attested', 'só nota atestada pode ser liquidada');
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
-- Liquidação dentro do saldo do empenho e do liquidável da nota; estorno só sem pagamento.
CREATE FUNCTION contracts.after_liquidation() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  c_total numeric := contracts.commitment_total(NEW.tenant_id, NEW.commitment_id);
  c_liquidated numeric := contracts.commitment_liquidated(NEW.tenant_id, NEW.commitment_id);
  i_liquidable numeric := contracts.invoice_liquidable(NEW.tenant_id, NEW.invoice_id);
  i_liquidated numeric := contracts.invoice_liquidated(NEW.tenant_id, NEW.invoice_id);
BEGIN
  IF NEW.status = 'registrada' THEN
    IF c_liquidated > c_total THEN
      PERFORM contracts.raise_limit('liquidations_commitment_balance',
        format('a liquidação passa do saldo do empenho (%s)', c_total - c_liquidated + NEW.gross_amount));
    END IF;
    IF i_liquidated > i_liquidable THEN
      PERFORM contracts.raise_limit('liquidations_invoice_balance',
        format('a liquidação passa do saldo a liquidar da nota (%s)', i_liquidable - i_liquidated + NEW.gross_amount));
    END IF;
  ELSIF TG_OP = 'UPDATE' AND OLD.status = 'registrada' AND EXISTS (
    SELECT 1 FROM contracts.payments
    WHERE tenant_id = NEW.tenant_id AND liquidation_id = NEW.id AND status = 'registrado'
  ) THEN
    PERFORM contracts.raise_limit('liquidations_has_payment',
      'a liquidação tem pagamento registrado; estorne o pagamento antes');
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER before_liquidation BEFORE INSERT OR UPDATE ON contracts.liquidations
  FOR EACH ROW EXECUTE FUNCTION contracts.before_liquidation();
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT ON contracts.liquidations
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('invoice_id:invoices', 'commitment_id:commitments');
--> statement-breakpoint
CREATE TRIGGER guard_status_transition BEFORE UPDATE OF status ON contracts.liquidations
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_status_transition('registrada>estornada');
--> statement-breakpoint
CREATE TRIGGER guard_frozen_columns BEFORE UPDATE ON contracts.liquidations
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_frozen_columns('', 'reversed_at', 'reversed_by');
--> statement-breakpoint
CREATE TRIGGER after_liquidation AFTER INSERT OR UPDATE OF status ON contracts.liquidations
  FOR EACH ROW EXECUTE FUNCTION contracts.after_liquidation();
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Retenções e pagamentos
-- ---------------------------------------------------------------------------
CREATE FUNCTION contracts.before_liquidation_child() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  l_status text;
BEGIN
  SELECT status INTO l_status FROM contracts.liquidations
  WHERE tenant_id = NEW.tenant_id AND id = NEW.liquidation_id FOR UPDATE;
  IF TG_OP = 'INSERT' AND l_status IS DISTINCT FROM 'registrada' THEN
    PERFORM contracts.raise_limit(TG_TABLE_NAME || '_liquidation_registered', 'a liquidação está estornada');
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE FUNCTION contracts.after_withholding() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  withheld numeric;
  payable numeric;
BEGIN
  SELECT coalesce(sum(amount), 0) INTO withheld FROM contracts.withholdings
  WHERE tenant_id = NEW.tenant_id AND liquidation_id = NEW.liquidation_id;
  SELECT gross_amount - deductions_amount INTO payable FROM contracts.liquidations
  WHERE tenant_id = NEW.tenant_id AND id = NEW.liquidation_id;
  IF withheld > payable THEN
    PERFORM contracts.raise_limit('withholdings_limit',
      format('as retenções (%s) passam do valor a pagar da liquidação (%s)', withheld, payable));
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER before_liquidation_child BEFORE INSERT ON contracts.withholdings
  FOR EACH ROW EXECUTE FUNCTION contracts.before_liquidation_child();
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT ON contracts.withholdings
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('liquidation_id:liquidations');
--> statement-breakpoint
CREATE TRIGGER after_withholding AFTER INSERT ON contracts.withholdings
  FOR EACH ROW EXECUTE FUNCTION contracts.after_withholding();
--> statement-breakpoint
-- Conta bancária do pagamento é do fornecedor do contrato.
CREATE FUNCTION contracts.guard_payment_account() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.bank_account_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM contracts.supplier_bank_accounts a
    JOIN contracts.contracts c ON c.tenant_id = a.tenant_id AND c.supplier_id = a.supplier_id
    WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.bank_account_id AND c.id = NEW.contract_id
  ) THEN
    PERFORM contracts.raise_limit('payments_bank_account', 'a conta bancária não é do fornecedor do contrato');
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
-- Pago (bruto) dentro do valor a pagar da liquidação; retenções quitadas dentro das apuradas.
CREATE FUNCTION contracts.after_payment() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  paid numeric;
  paid_withheld numeric;
  payable numeric;
  withheld numeric;
BEGIN
  IF NEW.status <> 'registrado' THEN
    RETURN NULL;
  END IF;
  SELECT coalesce(sum(gross_amount), 0), coalesce(sum(withheld_amount), 0) INTO paid, paid_withheld
  FROM contracts.payments
  WHERE tenant_id = NEW.tenant_id AND liquidation_id = NEW.liquidation_id AND status = 'registrado';
  SELECT gross_amount - deductions_amount INTO payable FROM contracts.liquidations
  WHERE tenant_id = NEW.tenant_id AND id = NEW.liquidation_id;
  SELECT coalesce(sum(amount), 0) INTO withheld FROM contracts.withholdings
  WHERE tenant_id = NEW.tenant_id AND liquidation_id = NEW.liquidation_id;
  IF paid > payable THEN
    PERFORM contracts.raise_limit('payments_liquidation_balance',
      format('o pagamento passa do saldo a pagar da liquidação (%s)', payable - paid + NEW.gross_amount));
  END IF;
  IF paid_withheld > withheld THEN
    PERFORM contracts.raise_limit('payments_withheld_limit',
      format('as retenções quitadas (%s) passam das apuradas na liquidação (%s)', paid_withheld, withheld));
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER before_liquidation_child BEFORE INSERT ON contracts.payments
  FOR EACH ROW EXECUTE FUNCTION contracts.before_liquidation_child();
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT ON contracts.payments
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('liquidation_id:liquidations');
--> statement-breakpoint
CREATE TRIGGER guard_payment_account BEFORE INSERT ON contracts.payments
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_payment_account();
--> statement-breakpoint
CREATE TRIGGER guard_status_transition BEFORE UPDATE OF status ON contracts.payments
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_status_transition('registrado>estornado');
--> statement-breakpoint
CREATE TRIGGER guard_frozen_columns BEFORE UPDATE ON contracts.payments
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_frozen_columns('', 'reversed_at', 'reversed_by', 'gross_amount');
--> statement-breakpoint
CREATE TRIGGER after_payment AFTER INSERT ON contracts.payments
  FOR EACH ROW EXECUTE FUNCTION contracts.after_payment();
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Glosas
-- ---------------------------------------------------------------------------
CREATE TRIGGER assign_record_number BEFORE INSERT ON contracts.glosas
  FOR EACH ROW EXECUTE FUNCTION contracts.assign_record_number('glosa');
--> statement-breakpoint
ALTER TABLE contracts.glosas ADD CONSTRAINT glosas_number_check CHECK (number > 0 AND year BETWEEN 2000 AND 2200);
--> statement-breakpoint
CREATE TRIGGER guard_record_number BEFORE UPDATE ON contracts.glosas
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_record_number();
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT OR UPDATE ON contracts.glosas
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('contract_item_id:contract_items', 'measurement_id:contract_measurements', 'invoice_id:invoices', 'occurrence_id:contract_occurrences', 'communication_id:occurrence_communications');
--> statement-breakpoint
CREATE TRIGGER guard_status_transition BEFORE UPDATE OF status ON contracts.glosas
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_status_transition(
    'proposta>em_analise',
    'proposta>cancelada',
    'em_analise>efetivada',
    'em_analise>indeferida',
    'em_analise>cancelada',
    'efetivada>contestada',
    'efetivada>revertida',
    'contestada>mantida',
    'contestada>revertida',
    'mantida>revertida');
--> statement-breakpoint
CREATE TRIGGER guard_frozen_columns BEFORE UPDATE ON contracts.glosas
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_frozen_columns('proposta', 'analysis_notes', 'analyzed_at', 'analyzed_by', 'decision_notes', 'decided_at', 'decided_by', 'contest_notes', 'contested_at', 'reversal_amount', 'reversal_reason', 'reversed_at', 'reversed_by', 'communication_id', 'effective_amount');
--> statement-breakpoint
-- Glosa efetivada depois da liquidação não pode deixar a nota (ou a medição) com mais liquidado
-- (ou alocado) do que o permitido: estorne antes.
CREATE FUNCTION contracts.after_glosa() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.invoice_id IS NOT NULL THEN
    PERFORM 1 FROM contracts.invoices WHERE tenant_id = NEW.tenant_id AND id = NEW.invoice_id FOR UPDATE;
    IF contracts.invoice_liquidated(NEW.tenant_id, NEW.invoice_id)
       > contracts.invoice_liquidable(NEW.tenant_id, NEW.invoice_id) THEN
      PERFORM contracts.raise_limit('glosas_invoice_liquidated',
        'a glosa deixa a nota com liquidação acima do liquidável; estorne a liquidação antes');
    END IF;
  ELSIF NEW.measurement_id IS NOT NULL THEN
    PERFORM 1 FROM contracts.contract_measurements WHERE tenant_id = NEW.tenant_id AND id = NEW.measurement_id FOR UPDATE;
    IF contracts.measurement_allocated(NEW.tenant_id, NEW.measurement_id)
       > contracts.measurement_allocable(NEW.tenant_id, NEW.measurement_id) THEN
      PERFORM contracts.raise_limit('glosas_measurement_allocated',
        'a glosa deixa a medição com mais valor alocado em notas do que o atestado; ajuste as notas antes');
    END IF;
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER after_glosa AFTER INSERT OR UPDATE ON contracts.glosas
  FOR EACH ROW EXECUTE FUNCTION contracts.after_glosa();
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Histórico, updated_at e versão
-- ---------------------------------------------------------------------------
CREATE TRIGGER track_inspection_record AFTER INSERT OR UPDATE ON contracts.commitments
  FOR EACH ROW EXECUTE FUNCTION contracts.track_inspection_record();
--> statement-breakpoint
CREATE TRIGGER track_inspection_record AFTER INSERT OR UPDATE ON contracts.invoices
  FOR EACH ROW EXECUTE FUNCTION contracts.track_inspection_record();
--> statement-breakpoint
CREATE TRIGGER track_inspection_record AFTER INSERT OR UPDATE ON contracts.liquidations
  FOR EACH ROW EXECUTE FUNCTION contracts.track_inspection_record();
--> statement-breakpoint
CREATE TRIGGER track_inspection_record AFTER INSERT OR UPDATE ON contracts.payments
  FOR EACH ROW EXECUTE FUNCTION contracts.track_inspection_record();
--> statement-breakpoint
CREATE TRIGGER track_inspection_record AFTER INSERT OR UPDATE ON contracts.glosas
  FOR EACH ROW EXECUTE FUNCTION contracts.track_inspection_record();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.commitments FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.invoices FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.invoice_items FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.liquidations FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.payments FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.glosas FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.withholding_types FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER bump_record_version BEFORE UPDATE ON contracts.commitments
  FOR EACH ROW EXECUTE FUNCTION contracts.bump_contract_version();
--> statement-breakpoint
CREATE TRIGGER bump_record_version BEFORE UPDATE ON contracts.invoices
  FOR EACH ROW EXECUTE FUNCTION contracts.bump_contract_version();
--> statement-breakpoint
CREATE TRIGGER bump_record_version BEFORE UPDATE ON contracts.liquidations
  FOR EACH ROW EXECUTE FUNCTION contracts.bump_contract_version();
--> statement-breakpoint
CREATE TRIGGER bump_record_version BEFORE UPDATE ON contracts.payments
  FOR EACH ROW EXECUTE FUNCTION contracts.bump_contract_version();
--> statement-breakpoint
CREATE TRIGGER bump_record_version BEFORE UPDATE ON contracts.glosas
  FOR EACH ROW EXECUTE FUNCTION contracts.bump_contract_version();
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Saldos (visões com security_invoker: o RLS das tabelas vale para quem consulta)
-- Fórmulas: docs/database/DATABASE_MODEL.md, seção "Financeiro".
-- ---------------------------------------------------------------------------
-- Execução por item: quantidade aceita nas medições atestadas (valoração) mais itens de notas
-- atestadas que não têm medição vinculada (compras com recebimento pela nota).
CREATE VIEW contracts.contract_item_execution WITH (security_invoker = true) AS
WITH executed AS (
  SELECT tenant_id, contract_item_id, accepted_quantity AS quantity, amount
  FROM contracts.measurement_valuations
  UNION ALL
  SELECT ii.tenant_id, ii.contract_item_id, ii.quantity, ii.amount
  FROM contracts.invoice_items ii
  JOIN contracts.invoices i ON i.tenant_id = ii.tenant_id AND i.id = ii.invoice_id
  WHERE i.status = 'atestada' AND ii.contract_item_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM contracts.invoice_measurements l
                    WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id)
)
SELECT ci.tenant_id, ci.contract_id, ci.id AS contract_item_id,
  ci.quantity, ci.unit_price, ci.total,
  coalesce(sum(e.quantity), 0)::numeric(18, 4) AS executed_quantity,
  coalesce(sum(e.amount), 0)::numeric(18, 2) AS executed_amount,
  (ci.quantity - coalesce(sum(e.quantity), 0))::numeric(18, 4) AS remaining_quantity,
  (ci.total - coalesce(sum(e.amount), 0))::numeric(18, 2) AS remaining_amount
FROM contracts.contract_items ci
LEFT JOIN executed e ON e.tenant_id = ci.tenant_id AND e.contract_item_id = ci.id
GROUP BY ci.tenant_id, ci.contract_id, ci.id, ci.quantity, ci.unit_price, ci.total;
--> statement-breakpoint
-- Empenho: inicial, reforços, anulações e estornos; empenhado; liquidado; saldo; pago.
CREATE VIEW contracts.commitment_balances WITH (security_invoker = true) AS
SELECT c.tenant_id, c.id AS commitment_id, c.contract_id, c.year,
  coalesce(mv.initial, 0)::numeric(18, 2) AS initial_amount,
  coalesce(mv.reinforcements, 0)::numeric(18, 2) AS reinforcements,
  coalesce(mv.annulments, 0)::numeric(18, 2) AS annulments,
  coalesce(mv.reversals, 0)::numeric(18, 2) AS reversals,
  coalesce(mv.total, 0)::numeric(18, 2) AS committed_amount,
  coalesce(lq.liquidated, 0)::numeric(18, 2) AS liquidated_amount,
  (coalesce(mv.total, 0) - coalesce(lq.liquidated, 0))::numeric(18, 2) AS available_amount,
  coalesce(pg.paid, 0)::numeric(18, 2) AS paid_amount,
  CASE WHEN coalesce(mv.total, 0) = 0 AND mv.annulled THEN 'anulado'
       WHEN coalesce(mv.total, 0) - coalesce(lq.liquidated, 0) = 0 AND coalesce(mv.total, 0) > 0 THEN 'liquidado'
       ELSE 'ativo' END AS balance_status
FROM contracts.commitments c
LEFT JOIN (
  SELECT tenant_id, commitment_id,
    sum(amount) FILTER (WHERE kind = 'inicial') AS initial,
    sum(amount) FILTER (WHERE kind = 'reforco') AS reinforcements,
    -sum(amount) FILTER (WHERE kind IN ('anulacao_parcial', 'anulacao_total')) AS annulments,
    sum(amount) FILTER (WHERE kind = 'estorno') AS reversals,
    sum(amount) AS total,
    bool_or(kind = 'anulacao_total') AS annulled
  FROM contracts.commitment_movements GROUP BY tenant_id, commitment_id
) mv ON mv.tenant_id = c.tenant_id AND mv.commitment_id = c.id
LEFT JOIN (
  SELECT tenant_id, commitment_id, sum(gross_amount) AS liquidated
  FROM contracts.liquidations WHERE status = 'registrada' GROUP BY tenant_id, commitment_id
) lq ON lq.tenant_id = c.tenant_id AND lq.commitment_id = c.id
LEFT JOIN (
  SELECT l.tenant_id, l.commitment_id, sum(p.gross_amount) AS paid
  FROM contracts.payments p
  JOIN contracts.liquidations l ON l.tenant_id = p.tenant_id AND l.id = p.liquidation_id
  WHERE p.status = 'registrado' GROUP BY l.tenant_id, l.commitment_id
) pg ON pg.tenant_id = c.tenant_id AND pg.commitment_id = c.id;
--> statement-breakpoint
-- Liquidação: retenções, a pagar, pago e saldo a pagar.
CREATE VIEW contracts.liquidation_balances WITH (security_invoker = true) AS
SELECT l.tenant_id, l.id AS liquidation_id, l.contract_id, l.invoice_id, l.commitment_id, l.status,
  l.gross_amount, l.deductions_amount,
  coalesce(w.withheld, 0)::numeric(18, 2) AS withheld_amount,
  (l.gross_amount - l.deductions_amount - coalesce(w.withheld, 0))::numeric(18, 2) AS net_amount,
  (l.gross_amount - l.deductions_amount)::numeric(18, 2) AS payable_amount,
  coalesce(p.paid, 0)::numeric(18, 2) AS paid_amount,
  coalesce(p.paid_withheld, 0)::numeric(18, 2) AS paid_withheld_amount,
  CASE WHEN l.status = 'registrada'
       THEN (l.gross_amount - l.deductions_amount - coalesce(p.paid, 0)) ELSE 0 END::numeric(18, 2) AS to_pay_amount
FROM contracts.liquidations l
LEFT JOIN (
  SELECT tenant_id, liquidation_id, sum(amount) AS withheld
  FROM contracts.withholdings GROUP BY tenant_id, liquidation_id
) w ON w.tenant_id = l.tenant_id AND w.liquidation_id = l.id
LEFT JOIN (
  SELECT tenant_id, liquidation_id, sum(gross_amount) AS paid, sum(withheld_amount) AS paid_withheld
  FROM contracts.payments WHERE status = 'registrado' GROUP BY tenant_id, liquidation_id
) p ON p.tenant_id = l.tenant_id AND p.liquidation_id = l.id;
--> statement-breakpoint
-- Nota: alocado em medições, glosado, liquidável, liquidado, pago e situação financeira calculada.
CREATE VIEW contracts.invoice_balances WITH (security_invoker = true) AS
SELECT i.tenant_id, i.id AS invoice_id, i.contract_id, i.status,
  i.gross_amount, i.discount_amount, i.net_amount,
  coalesce(al.allocated, 0)::numeric(18, 2) AS allocated_amount,
  (al.allocated IS NOT NULL) AS has_measurements,
  coalesce(gl.glosado, 0)::numeric(18, 2) AS glosa_amount,
  (CASE WHEN i.status = 'atestada' THEN coalesce(i.attested_amount, 0) ELSE 0 END
    - coalesce(gl.glosado, 0))::numeric(18, 2) AS liquidable_amount,
  coalesce(lq.liquidated, 0)::numeric(18, 2) AS liquidated_amount,
  (CASE WHEN i.status = 'atestada' THEN coalesce(i.attested_amount, 0) ELSE 0 END
    - coalesce(gl.glosado, 0) - coalesce(lq.liquidated, 0))::numeric(18, 2) AS to_liquidate_amount,
  coalesce(lq.payable, 0)::numeric(18, 2) AS payable_amount,
  coalesce(pg.paid, 0)::numeric(18, 2) AS paid_amount,
  CASE
    WHEN coalesce(lq.liquidated, 0) = 0 THEN 'sem_liquidacao'
    WHEN coalesce(pg.paid, 0) = 0 AND coalesce(lq.liquidated, 0) < CASE WHEN i.status = 'atestada' THEN coalesce(i.attested_amount, 0) ELSE 0 END - coalesce(gl.glosado, 0) THEN 'parcialmente_liquidada'
    WHEN coalesce(pg.paid, 0) = 0 THEN 'liquidada'
    WHEN coalesce(pg.paid, 0) < coalesce(lq.payable, 0)
      OR coalesce(lq.liquidated, 0) < CASE WHEN i.status = 'atestada' THEN coalesce(i.attested_amount, 0) ELSE 0 END - coalesce(gl.glosado, 0) THEN 'parcialmente_paga'
    ELSE 'paga'
  END AS financial_status
FROM contracts.invoices i
LEFT JOIN (
  SELECT tenant_id, invoice_id, sum(amount) AS allocated
  FROM contracts.invoice_measurements GROUP BY tenant_id, invoice_id
) al ON al.tenant_id = i.tenant_id AND al.invoice_id = i.id
LEFT JOIN (
  SELECT tenant_id, invoice_id, sum(effective_amount) AS glosado
  FROM contracts.glosas WHERE invoice_id IS NOT NULL GROUP BY tenant_id, invoice_id
) gl ON gl.tenant_id = i.tenant_id AND gl.invoice_id = i.id
LEFT JOIN (
  SELECT tenant_id, invoice_id, sum(gross_amount) AS liquidated,
    sum(gross_amount - deductions_amount) AS payable
  FROM contracts.liquidations WHERE status = 'registrada' GROUP BY tenant_id, invoice_id
) lq ON lq.tenant_id = i.tenant_id AND lq.invoice_id = i.id
LEFT JOIN (
  SELECT l.tenant_id, l.invoice_id, sum(p.gross_amount) AS paid
  FROM contracts.payments p
  JOIN contracts.liquidations l ON l.tenant_id = p.tenant_id AND l.id = p.liquidation_id
  WHERE p.status = 'registrado' GROUP BY l.tenant_id, l.invoice_id
) pg ON pg.tenant_id = i.tenant_id AND pg.invoice_id = i.id;
--> statement-breakpoint
-- Contrato: composição de todos os saldos. Cada evento entra uma única vez em cada fórmula.
--   saldo a empenhar   = valor atualizado − empenhado
--   saldo de empenhos  = empenhado − liquidado
--   saldo a liquidar   = atestado − glosado − liquidado
--   saldo a pagar      = liquidado − deduções − pago
--   saldo contratual   = valor atualizado − (atestado − glosado)
CREATE VIEW contracts.contract_financial_balances WITH (security_invoker = true) AS
SELECT cv.tenant_id, cv.contract_id, cv.original_value, cv.current_value,
  coalesce(cm.committed, 0)::numeric(18, 2) AS committed_amount,
  coalesce(cm.reinforcements, 0)::numeric(18, 2) AS reinforcements,
  coalesce(cm.annulments, 0)::numeric(18, 2) AS annulments,
  coalesce(at.attested, 0)::numeric(18, 2) AS attested_amount,
  coalesce(gl.glosado, 0)::numeric(18, 2) AS glosa_amount,
  coalesce(lq.liquidated, 0)::numeric(18, 2) AS liquidated_amount,
  coalesce(lq.deductions, 0)::numeric(18, 2) AS deductions_amount,
  coalesce(wh.withheld, 0)::numeric(18, 2) AS withheld_amount,
  coalesce(pg.paid, 0)::numeric(18, 2) AS paid_amount,
  coalesce(inv.received, 0)::numeric(18, 2) AS invoiced_amount,
  (cv.current_value - coalesce(cm.committed, 0))::numeric(18, 2) AS to_commit_amount,
  (coalesce(cm.committed, 0) - coalesce(lq.liquidated, 0))::numeric(18, 2) AS commitment_balance,
  (coalesce(at.attested, 0) - coalesce(gl.glosado, 0) - coalesce(lq.liquidated, 0))::numeric(18, 2) AS to_liquidate_amount,
  (coalesce(lq.liquidated, 0) - coalesce(lq.deductions, 0) - coalesce(pg.paid, 0))::numeric(18, 2) AS to_pay_amount,
  (cv.current_value - (coalesce(at.attested, 0) - coalesce(gl.glosado, 0)))::numeric(18, 2) AS contract_balance
FROM contracts.contract_values cv
LEFT JOIN (
  SELECT tenant_id, contract_id, sum(amount) AS committed,
    sum(amount) FILTER (WHERE kind = 'reforco') AS reinforcements,
    -sum(amount) FILTER (WHERE kind IN ('anulacao_parcial', 'anulacao_total')) AS annulments
  FROM contracts.commitment_movements GROUP BY tenant_id, contract_id
) cm ON cm.tenant_id = cv.tenant_id AND cm.contract_id = cv.contract_id
LEFT JOIN (
  SELECT tenant_id, contract_id, sum(amount) AS attested FROM (
    SELECT tenant_id, contract_id, amount FROM contracts.measurement_valuations
    UNION ALL
    SELECT i.tenant_id, i.contract_id, i.attested_amount FROM contracts.invoices i
    WHERE i.status = 'atestada'
      AND NOT EXISTS (SELECT 1 FROM contracts.invoice_measurements l
                      WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id)
  ) a GROUP BY tenant_id, contract_id
) at ON at.tenant_id = cv.tenant_id AND at.contract_id = cv.contract_id
LEFT JOIN (
  SELECT tenant_id, contract_id, sum(effective_amount) AS glosado
  FROM contracts.glosas GROUP BY tenant_id, contract_id
) gl ON gl.tenant_id = cv.tenant_id AND gl.contract_id = cv.contract_id
LEFT JOIN (
  SELECT tenant_id, contract_id, sum(gross_amount) AS liquidated, sum(deductions_amount) AS deductions
  FROM contracts.liquidations WHERE status = 'registrada' GROUP BY tenant_id, contract_id
) lq ON lq.tenant_id = cv.tenant_id AND lq.contract_id = cv.contract_id
LEFT JOIN (
  SELECT w.tenant_id, w.contract_id, sum(w.amount) AS withheld
  FROM contracts.withholdings w
  JOIN contracts.liquidations l ON l.tenant_id = w.tenant_id AND l.id = w.liquidation_id
  WHERE l.status = 'registrada' GROUP BY w.tenant_id, w.contract_id
) wh ON wh.tenant_id = cv.tenant_id AND wh.contract_id = cv.contract_id
LEFT JOIN (
  SELECT tenant_id, contract_id, sum(gross_amount) AS paid
  FROM contracts.payments WHERE status = 'registrado' GROUP BY tenant_id, contract_id
) pg ON pg.tenant_id = cv.tenant_id AND pg.contract_id = cv.contract_id
LEFT JOIN (
  SELECT tenant_id, contract_id, sum(gross_amount) AS received
  FROM contracts.invoices WHERE status NOT IN ('rejeitada', 'cancelada') GROUP BY tenant_id, contract_id
) inv ON inv.tenant_id = cv.tenant_id AND inv.contract_id = cv.contract_id;
--> statement-breakpoint
GRANT SELECT ON contracts.contract_item_execution, contracts.commitment_balances,
  contracts.liquidation_balances, contracts.invoice_balances, contracts.contract_financial_balances
  TO nexmind_app, nexmind_readonly;
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Cargas (antes do RLS forçado das tabelas novas)
-- ---------------------------------------------------------------------------
-- Tipos de retenção padrão, sem alíquota. A migração e o seed chamam a mesma função. Idempotente.
CREATE FUNCTION contracts.seed_default_withholding_types(p_tenant uuid) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO contracts.withholding_types (tenant_id, code, name, tax, description, is_system)
  SELECT p_tenant, d.code, d.name, d.tax, d.description, true
  FROM (VALUES
    ('irrf', 'Imposto de renda retido na fonte', 'irrf', 'Base, alíquota e código de receita conforme a legislação e a natureza do serviço.'),
    ('csll_pis_cofins', 'CSLL, PIS/Pasep e Cofins', 'csll_pis_cofins', 'Retenção conjunta quando aplicável; confira a natureza do serviço e o regime do fornecedor.'),
    ('inss', 'Contribuição previdenciária (INSS)', 'inss', 'Cessão de mão de obra e empreitada, conforme a legislação previdenciária.'),
    ('iss', 'Imposto sobre serviços (ISS)', 'iss', 'Conforme a lei do município competente.'),
    ('ibs', 'Imposto sobre bens e serviços (IBS)', 'ibs', 'Reforma tributária: registre conforme a regra vigente no período de transição.'),
    ('cbs', 'Contribuição sobre bens e serviços (CBS)', 'cbs', 'Reforma tributária: registre conforme a regra vigente no período de transição.'),
    ('outra', 'Outra retenção', 'outro', 'Use para retenções não listadas, descrevendo a base legal na observação.')
  ) AS d(code, name, tax, description)
  ON CONFLICT (tenant_id, code) DO NOTHING
$$;
--> statement-breakpoint
SELECT contracts.seed_default_withholding_types(t.id) FROM core.tenants t;
--> statement-breakpoint
-- Medições já atestadas na fase 05 ganham a valoração com o preço atual do item.
INSERT INTO contracts.measurement_valuations
  (tenant_id, contract_id, measurement_id, measurement_item_id, contract_item_id, accepted_quantity, unit_price, amount)
SELECT mi.tenant_id, m.contract_id, m.id, mi.id, mi.contract_item_id, 0, 0, 0
FROM contracts.measurement_items mi
JOIN contracts.contract_measurements m ON m.tenant_id = mi.tenant_id AND m.id = mi.measurement_id
WHERE m.status = 'atestada' AND mi.contract_item_id IS NOT NULL;
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- RLS e privilégios
-- ---------------------------------------------------------------------------
SELECT core.apply_tenant_rls('contracts.measurement_valuations');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.commitments');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.commitment_movements');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.commitment_items');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.invoices');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.invoice_items');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.invoice_reviews');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.invoice_measurements');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.liquidations');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.withholding_types');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.withholdings');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.payments');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.glosas');
--> statement-breakpoint
-- Nada com efeito financeiro é apagado: documentos saem por estorno, cancelamento ou rejeição.
-- Só ligações de nota ainda em conferência (itens e medições) e itens previstos do empenho podem
-- ser removidos.
REVOKE DELETE, TRUNCATE ON contracts.commitments, contracts.invoices, contracts.liquidations,
  contracts.payments, contracts.glosas, contracts.withholding_types
  FROM nexmind_app;
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON contracts.measurement_valuations, contracts.commitment_movements,
  contracts.invoice_reviews, contracts.withholdings
  FROM nexmind_app;
--> statement-breakpoint
CREATE TRIGGER measurement_valuations_immutable BEFORE UPDATE OR DELETE ON contracts.measurement_valuations
  FOR EACH ROW EXECUTE FUNCTION core.forbid_change();
--> statement-breakpoint
CREATE TRIGGER commitment_movements_immutable BEFORE UPDATE OR DELETE ON contracts.commitment_movements
  FOR EACH ROW EXECUTE FUNCTION core.forbid_change();
--> statement-breakpoint
CREATE TRIGGER invoice_reviews_immutable BEFORE UPDATE OR DELETE ON contracts.invoice_reviews
  FOR EACH ROW EXECUTE FUNCTION core.forbid_change();
--> statement-breakpoint
CREATE TRIGGER withholdings_immutable BEFORE UPDATE OR DELETE ON contracts.withholdings
  FOR EACH ROW EXECUTE FUNCTION core.forbid_change();
--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Permissões (módulo contracts.finance)
-- ---------------------------------------------------------------------------
INSERT INTO core.permissions (code, module_code, description, requires_reason) VALUES
  ('contracts:finance:read', 'contracts.finance', 'Consultar empenhos, notas, liquidações, pagamentos, glosas, saldos e as medições atestadas', false),
  ('contracts:commitment:create', 'contracts.finance', 'Cadastrar empenhos e alterar seus dados cadastrais', false),
  ('contracts:commitment:move', 'contracts.finance', 'Registrar reforços, anulações e estornos de empenho', true),
  ('contracts:invoice:create', 'contracts.finance', 'Cadastrar notas fiscais, conferir, registrar inconsistências e vincular medições', false),
  ('contracts:invoice:attest', 'contracts.finance', 'Atestar ou devolver nota fiscal (gestor ou fiscal designado)', false),
  ('contracts:settlement:create', 'contracts.finance', 'Registrar e estornar liquidações e suas retenções', false),
  ('contracts:payment:create', 'contracts.finance', 'Registrar e estornar pagamentos', false),
  ('contracts:payment:out_of_order', 'contracts.finance', 'Registrar pagamento fora da ordem cronológica, com justificativa', true),
  ('contracts:glosa:propose', 'contracts.finance', 'Propor glosa', false),
  ('contracts:glosa:decide', 'contracts.finance', 'Analisar, decidir e reverter glosas', true),
  ('contracts:finance:report', 'contracts.finance', 'Emitir relatórios financeiros', false),
  ('contracts:withholding_type:manage', 'contracts.finance', 'Configurar os tipos de retenção do órgão', false)
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
ALTER TABLE core.roles NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.role_permissions NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Mesma tabela de FINANCE_ROLE_GRANTS (src/seed/catalog.ts): o setor financeiro registra, gestor e
-- fiscais atestam notas e propõem glosas nos contratos em que estão designados, o gestor e a
-- autoridade decidem glosas, a autoridade e o financeiro registram pagamento fora da ordem.
WITH grants(role_code, permission_code) AS (
  SELECT 'finance', p FROM unnest(ARRAY['contracts:finance:read', 'contracts:commitment:create', 'contracts:commitment:move', 'contracts:invoice:create', 'contracts:settlement:create', 'contracts:payment:create', 'contracts:payment:out_of_order', 'contracts:finance:report', 'contracts:withholding_type:manage']) p
  UNION ALL
  SELECT 'contract_manager', p FROM unnest(ARRAY['contracts:finance:read', 'contracts:invoice:attest', 'contracts:glosa:propose', 'contracts:glosa:decide', 'contracts:finance:report']) p
  UNION ALL
  SELECT r, p FROM unnest(ARRAY['technical_inspector', 'sector_inspector', 'administrative_inspector']) r,
    unnest(ARRAY['contracts:finance:read', 'contracts:invoice:attest', 'contracts:glosa:propose']) p
  UNION ALL
  SELECT 'competent_authority', p FROM unnest(ARRAY['contracts:finance:read', 'contracts:payment:out_of_order', 'contracts:glosa:decide', 'contracts:finance:report']) p
  UNION ALL
  SELECT 'tenant_admin', p FROM unnest(ARRAY['contracts:finance:read', 'contracts:finance:report', 'contracts:withholding_type:manage']) p
  UNION ALL
  SELECT r, p FROM unnest(ARRAY['contracts_office', 'internal_control']) r,
    unnest(ARRAY['contracts:finance:read', 'contracts:finance:report']) p
  UNION ALL
  SELECT r, 'contracts:finance:read' FROM unnest(ARRAY['legal', 'viewer']) r
)
INSERT INTO core.role_permissions (tenant_id, role_id, permission_id)
SELECT ro.tenant_id, ro.id, pe.id
FROM grants g
JOIN core.roles ro ON ro.code = g.role_code AND ro.is_system
JOIN core.permissions pe ON pe.code = g.permission_code
ON CONFLICT DO NOTHING;
--> statement-breakpoint
ALTER TABLE core.roles FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE core.role_permissions FORCE ROW LEVEL SECURITY;
