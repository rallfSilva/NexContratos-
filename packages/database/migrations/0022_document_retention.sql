CREATE TABLE "contracts"."fiscal_year_accounts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"organization_id" uuid,
	"year" integer NOT NULL,
	"judged_on" date NOT NULL,
	"reference" text NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "fiscal_year_accounts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "fiscal_year_accounts_year_check" CHECK ("contracts"."fiscal_year_accounts"."year" between 1990 and 2200),
	CONSTRAINT "fiscal_year_accounts_reference_check" CHECK (length(btrim("contracts"."fiscal_year_accounts"."reference")) >= 3)
);
--> statement-breakpoint
CREATE TABLE "contracts"."retention_listing_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"listing_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"chain_id" uuid NOT NULL,
	"category_id" uuid,
	"base_date" date NOT NULL,
	"eligible_on" date NOT NULL,
	"previous_lifecycle" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "retention_listing_items_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "retention_listing_items_chain_key" UNIQUE("listing_id","chain_id")
);
--> statement-breakpoint
CREATE TABLE "contracts"."retention_listings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"number" text NOT NULL,
	"description" text NOT NULL,
	"status" text DEFAULT 'rascunho' NOT NULL,
	"submitted_at" timestamp with time zone,
	"submitted_by" uuid,
	"decided_on" date,
	"decision_reference" text,
	"decision_notes" text,
	"decision_file_id" uuid,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "retention_listings_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "retention_listings_number_key" UNIQUE("tenant_id","number"),
	CONSTRAINT "retention_listings_status_check" CHECK ("contracts"."retention_listings"."status" in ('rascunho', 'submetida', 'aprovada', 'rejeitada', 'cancelada')),
	CONSTRAINT "retention_listings_decision_check" CHECK ("contracts"."retention_listings"."status" not in ('aprovada', 'rejeitada')
        or ("contracts"."retention_listings"."decided_on" is not null and length(btrim(coalesce("contracts"."retention_listings"."decision_reference", ''))) >= 3)),
	CONSTRAINT "retention_listings_cancel_check" CHECK ("contracts"."retention_listings"."status" <> 'cancelada' or length(btrim(coalesce("contracts"."retention_listings"."cancel_reason", ''))) >= 5)
);
--> statement-breakpoint
ALTER TABLE "contracts"."alert_deliveries" DROP CONSTRAINT "alert_deliveries_kind_check";--> statement-breakpoint
ALTER TABLE "contracts"."fiscal_year_accounts" ADD CONSTRAINT "fiscal_year_accounts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."fiscal_year_accounts" ADD CONSTRAINT "fiscal_year_accounts_organization_fk" FOREIGN KEY ("tenant_id","organization_id") REFERENCES "core"."organizations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."retention_listing_items" ADD CONSTRAINT "retention_listing_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."retention_listing_items" ADD CONSTRAINT "retention_listing_items_listing_fk" FOREIGN KEY ("tenant_id","listing_id") REFERENCES "contracts"."retention_listings"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."retention_listing_items" ADD CONSTRAINT "retention_listing_items_document_fk" FOREIGN KEY ("tenant_id","document_id") REFERENCES "contracts"."document_index"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."retention_listing_items" ADD CONSTRAINT "retention_listing_items_category_fk" FOREIGN KEY ("tenant_id","category_id") REFERENCES "contracts"."document_categories"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."retention_listings" ADD CONSTRAINT "retention_listings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."retention_listings" ADD CONSTRAINT "retention_listings_decision_file_fk" FOREIGN KEY ("tenant_id","decision_file_id") REFERENCES "core"."files"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_year_accounts_key" ON "contracts"."fiscal_year_accounts" USING btree ("tenant_id",coalesce("organization_id", '00000000-0000-0000-0000-000000000000'::uuid),"year");--> statement-breakpoint
CREATE INDEX "retention_listing_items_chain_idx" ON "contracts"."retention_listing_items" USING btree ("tenant_id","chain_id");--> statement-breakpoint
ALTER TABLE "contracts"."alert_deliveries" ADD CONSTRAINT "alert_deliveries_kind_check" CHECK ("contracts"."alert_deliveries"."alert_kind" in ('contract_expiry', 'supplier_certificate', 'inspection_upcoming', 'inspection_overdue', 'corrective_action_due', 'communication_response_due', 'critical_occurrence', 'invoice_pending', 'commitment_low_balance', 'commitment_insufficient', 'payment_due', 'glosa_pending', 'change_step_overdue', 'change_returned', 'instrument_unsigned', 'instrument_publication', 'readjustment_due', 'repactuation_due', 'term_limit', 'rebalancing_before_end', 'unformalized_change', 'pr_expiry', 'pr_accession_deadline', 'pr_step_overdue', 'pr_accession_limit', 'pr_supplier_certificate', 'pr_contract_mismatch', 'document_expiry'));--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Temporalidade e destinação (fase 10, entrega 4). Nenhum arquivo é apagado.
-- ---------------------------------------------------------------------------
SELECT core.apply_tenant_rls('contracts.fiscal_year_accounts');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.retention_listings');
--> statement-breakpoint
SELECT core.apply_tenant_rls('contracts.retention_listing_items');
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON contracts.fiscal_year_accounts, contracts.retention_listings FROM nexmind_app;
--> statement-breakpoint
REVOKE TRUNCATE ON contracts.retention_listing_items FROM nexmind_app;
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.fiscal_year_accounts FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contracts.retention_listings FOR EACH ROW EXECUTE FUNCTION core.touch_updated_at();
--> statement-breakpoint
-- Itens só mudam enquanto a listagem é rascunho.
CREATE FUNCTION contracts.retention_listing_item_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  st text;
BEGIN
  SELECT status INTO st FROM contracts.retention_listings
  WHERE id = coalesce(NEW.listing_id, OLD.listing_id);
  IF st IS DISTINCT FROM 'rascunho' THEN
    RAISE EXCEPTION 'a listagem de eliminação só muda enquanto é rascunho'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'retention_listing_items_draft';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'item da listagem não é alterado: retire e inclua de novo'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'retention_listing_items_draft';
  END IF;
  RETURN coalesce(NEW, OLD);
END
$$;
--> statement-breakpoint
CREATE TRIGGER retention_listing_item_guard BEFORE INSERT OR UPDATE OR DELETE
  ON contracts.retention_listing_items
  FOR EACH ROW EXECUTE FUNCTION contracts.retention_listing_item_guard();
--> statement-breakpoint
-- Decisão registrada não volta atrás.
CREATE FUNCTION contracts.retention_listing_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IN ('aprovada', 'rejeitada', 'cancelada') THEN
    RAISE EXCEPTION 'listagem de eliminação encerrada não é alterada'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'retention_listings_closed';
  END IF;
  IF NOT (
    (OLD.status = NEW.status)
    OR (OLD.status = 'rascunho' AND NEW.status IN ('submetida', 'cancelada'))
    OR (OLD.status = 'submetida' AND NEW.status IN ('aprovada', 'rejeitada', 'cancelada'))
  ) THEN
    RAISE EXCEPTION 'passagem inválida da listagem: % para %', OLD.status, NEW.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'retention_listings_transition';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER retention_listing_guard BEFORE UPDATE ON contracts.retention_listings
  FOR EACH ROW EXECUTE FUNCTION contracts.retention_listing_guard();
--> statement-breakpoint
CREATE FUNCTION contracts.next_retention_listing_number(p_tenant uuid, p_on date) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  y integer := extract(year FROM p_on)::int;
  v integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('retention_listing:' || p_tenant::text || ':' || y));
  SELECT count(*) + 1 INTO v FROM contracts.retention_listings
  WHERE tenant_id = p_tenant AND number LIKE format('ELIM-%s-%%', y);
  RETURN format('ELIM-%s-%s', y, lpad(v::text, 3, '0'));
END
$$;
--> statement-breakpoint
-- Elegibilidade à destinação de cada documento lógico (versão vigente). A contagem parte da data
-- mais tardia entre o documento e o fim dos contratos e atas a que ele pertence. Motivos que
-- impedem a eliminação, em ordem: sem temporalidade, guarda permanente, contrato ou ata em vigor,
-- processo (alteração) em aberto, exercício sem prestação de contas julgada, prazo em curso e
-- documento já em listagem.
CREATE FUNCTION contracts.document_retention(p_today date)
RETURNS TABLE (document_id uuid, chain_id uuid, category_id uuid, final_destination text,
  base_date date, eligible_on date, blocker text)
LANGUAGE sql STABLE AS $$
  WITH docs AS (
    SELECT i.id, i.chain_id, i.category_id, i.contract_id, i.price_registration_id,
      i.organizational_unit_id,
      coalesce(i.document_date, i.received_on, i.created_at::date) AS doc_date,
      cat.final_destination, cat.current_retention_years, cat.intermediate_retention_years
    FROM contracts.document_index i
    LEFT JOIN contracts.document_categories cat ON cat.id = i.category_id
    WHERE i.is_current
  ),
  related AS (
    SELECT d.id,
      array_remove(array_agg(DISTINCT c.id), NULL) AS contracts,
      array_remove(array_agg(DISTINCT p.id), NULL) AS atas
    FROM docs d
    LEFT JOIN contracts.document_links l ON l.chain_id = d.chain_id
    LEFT JOIN contracts.contracts c ON c.id IN (d.contract_id, l.contract_id)
    LEFT JOIN contracts.price_registrations p ON p.id IN (d.price_registration_id, l.price_registration_id)
    GROUP BY d.id
  ),
  base AS (
    SELECT d.*, r.contracts, r.atas,
      greatest(d.doc_date,
        (SELECT max(c.ends_on) FROM contracts.contracts c WHERE c.id = ANY (r.contracts)),
        (SELECT max(p.ends_on) FROM contracts.price_registrations p WHERE p.id = ANY (r.atas))
      ) AS base_date,
      coalesce(
        (SELECT u.organization_id FROM core.organizational_units u WHERE u.id = d.organizational_unit_id),
        (SELECT c.organization_id FROM contracts.contracts c WHERE c.id = ANY (r.contracts) LIMIT 1)
      ) AS organization_id
    FROM docs d JOIN related r ON r.id = d.id
  )
  SELECT b.id, b.chain_id, b.category_id, b.final_destination, b.base_date,
    (b.base_date + make_interval(years => coalesce(b.current_retention_years, 0)
      + coalesce(b.intermediate_retention_years, 0)))::date,
    CASE
      WHEN b.category_id IS NULL OR b.final_destination IS NULL
        OR (b.current_retention_years IS NULL AND b.intermediate_retention_years IS NULL)
        THEN 'sem_temporalidade'
      WHEN b.final_destination = 'guarda_permanente' THEN 'guarda_permanente'
      WHEN EXISTS (SELECT 1 FROM contracts.contracts c WHERE c.id = ANY (b.contracts)
                   AND c.deleted_at IS NULL AND c.status IN ('draft', 'active', 'suspended'))
        THEN 'contrato_vigente'
      WHEN EXISTS (SELECT 1 FROM contracts.price_registrations p WHERE p.id = ANY (b.atas)
                   AND p.status IN ('rascunho', 'vigente', 'suspensa'))
        THEN 'ata_vigente'
      WHEN EXISTS (SELECT 1 FROM contracts.contract_changes ch
                   WHERE (ch.contract_id = ANY (b.contracts)
                          OR ch.id IN (SELECT l.contract_change_id FROM contracts.document_links l
                                       WHERE l.chain_id = b.chain_id))
                     AND ch.status NOT IN ('indeferida', 'formalizada', 'encerrada', 'cancelada'))
        THEN 'processo_aberto'
      WHEN NOT EXISTS (SELECT 1 FROM contracts.fiscal_year_accounts f
                       WHERE f.year = extract(year FROM b.base_date)::int
                         AND (f.organization_id IS NULL OR f.organization_id = b.organization_id))
        THEN 'contas_nao_julgadas'
      WHEN (b.base_date + make_interval(years => coalesce(b.current_retention_years, 0)
              + coalesce(b.intermediate_retention_years, 0)))::date > p_today
        THEN 'prazo_em_curso'
      WHEN EXISTS (SELECT 1 FROM contracts.retention_listing_items it
                   JOIN contracts.retention_listings rl ON rl.id = it.listing_id
                   WHERE it.chain_id = b.chain_id AND rl.status IN ('rascunho', 'submetida', 'aprovada'))
        THEN 'em_listagem'
    END
  FROM base b
$$;
