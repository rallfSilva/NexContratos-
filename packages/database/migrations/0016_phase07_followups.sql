CREATE TABLE "contracts"."supplier_name_entries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"field" text NOT NULL,
	"value_before" text,
	"value_after" text NOT NULL,
	"effective_on" date NOT NULL,
	"instrument_id" uuid NOT NULL,
	"change_line_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	CONSTRAINT "supplier_name_entries_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "supplier_name_entries_line_key" UNIQUE("change_line_id"),
	CONSTRAINT "supplier_name_entries_field_check" CHECK ("contracts"."supplier_name_entries"."field" in ('razao_social', 'nome_fantasia'))
);
--> statement-breakpoint
ALTER TABLE "contracts"."contract_change_lines" ADD COLUMN "cadastral_field" text;--> statement-breakpoint
ALTER TABLE "contracts"."contract_change_lines" ADD COLUMN "commitment_id" uuid;--> statement-breakpoint
ALTER TABLE "contracts"."supplier_name_entries" ADD CONSTRAINT "supplier_name_entries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "core"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."supplier_name_entries" ADD CONSTRAINT "supplier_name_entries_contract_fk" FOREIGN KEY ("tenant_id","contract_id") REFERENCES "contracts"."contracts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."supplier_name_entries" ADD CONSTRAINT "supplier_name_entries_supplier_fk" FOREIGN KEY ("tenant_id","supplier_id") REFERENCES "contracts"."suppliers"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."supplier_name_entries" ADD CONSTRAINT "supplier_name_entries_instrument_fk" FOREIGN KEY ("tenant_id","instrument_id") REFERENCES "contracts"."contract_instruments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."supplier_name_entries" ADD CONSTRAINT "supplier_name_entries_line_fk" FOREIGN KEY ("tenant_id","change_line_id") REFERENCES "contracts"."contract_change_lines"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "supplier_name_entries_supplier_idx" ON "contracts"."supplier_name_entries" USING btree ("tenant_id","supplier_id","created_at");--> statement-breakpoint
ALTER TABLE "contracts"."contract_change_lines" ADD CONSTRAINT "contract_change_lines_commitment_fk" FOREIGN KEY ("tenant_id","commitment_id") REFERENCES "contracts"."commitments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts"."contract_change_lines" ADD CONSTRAINT "contract_change_lines_cadastral_field_check" CHECK ("contracts"."contract_change_lines"."cadastral_field" is null or ("contracts"."contract_change_lines"."nature" = 'cadastral' and "contracts"."contract_change_lines"."cadastral_field" in ('razao_social', 'nome_fantasia', 'empenho', 'outro')));--> statement-breakpoint
ALTER TABLE "contracts"."contract_change_lines" ADD CONSTRAINT "contract_change_lines_cadastral_target_check" CHECK (("contracts"."contract_change_lines"."cadastral_field" is distinct from 'empenho' or "contracts"."contract_change_lines"."commitment_id" is not null)
        and ("contracts"."contract_change_lines"."commitment_id" is null or "contracts"."contract_change_lines"."cadastral_field" = 'empenho')
        and ("contracts"."contract_change_lines"."cadastral_field" not in ('razao_social', 'nome_fantasia') or nullif(btrim("contracts"."contract_change_lines"."text_after"), '') is not null));--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Pendências da fase 07 (entrega 0 da fase 08)
-- ---------------------------------------------------------------------------
SELECT core.apply_tenant_rls('contracts.supplier_name_entries');
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON contracts.supplier_name_entries FROM nexmind_app;
--> statement-breakpoint
CREATE TRIGGER supplier_name_entries_immutable BEFORE UPDATE OR DELETE ON contracts.supplier_name_entries
  FOR EACH ROW EXECUTE FUNCTION core.forbid_change();
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT ON contracts.supplier_name_entries
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('instrument_id:contract_instruments', 'change_line_id:contract_change_lines');
--> statement-breakpoint
-- O empenho vinculado por apostila tem de ser do mesmo contrato.
DROP TRIGGER guard_same_contract ON contracts.contract_change_lines;
--> statement-breakpoint
CREATE TRIGGER guard_same_contract BEFORE INSERT OR UPDATE ON contracts.contract_change_lines
  FOR EACH ROW EXECUTE FUNCTION contracts.guard_same_contract('change_id:contract_changes', 'contract_item_id:contract_items', 'commitment_id:commitments');
--> statement-breakpoint
-- Alocável da medição passa a somar as diferenças retroativas de reajuste, repactuação e
-- reequilíbrio: a nota complementar cobra a diferença sobre a mesma medição.
CREATE OR REPLACE FUNCTION contracts.measurement_allocable(p_tenant uuid, p_measurement uuid) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT coalesce((SELECT sum(amount) FROM contracts.measurement_valuations
                   WHERE tenant_id = p_tenant AND measurement_id = p_measurement), 0)
    + coalesce((SELECT sum(amount) FROM contracts.retroactive_differences
                WHERE tenant_id = p_tenant AND measurement_id = p_measurement), 0)
    - coalesce((SELECT sum(effective_amount) FROM contracts.glosas
                WHERE tenant_id = p_tenant AND measurement_id = p_measurement AND invoice_id IS NULL), 0)
$$;
--> statement-breakpoint
-- Formalização com as alterações cadastrais por apostila (razão social, nome fantasia, empenho).
CREATE OR REPLACE FUNCTION contracts.formalize_instrument(p_instrument uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  inst record;
  ch record;
  ln record;
  val record;
  actor uuid := core.current_user_id();
  contract_status text;
  current_end date;
  eff date;
  v_qty numeric;
  v_price numeric;
  v_term date;
  v_amount numeric;
  old_price numeric;
  new_price numeric;
  remaining numeric;
  item_id uuid;
  label text;
  n_changes integer := 0;
  n_values integer := 0;
  n_terms integer := 0;
  n_items integer := 0;
  n_cadastral integer := 0;
  v_supplier uuid;
  v_before text;
  retro_total numeric := 0;
  olds jsonb;
  -- Simulação (contracts.formalize_preview = on): grava os lançamentos sem exigir a assinatura,
  -- para a API ler o resultado e desfazer tudo (ROLLBACK TO SAVEPOINT). O instrumento não muda.
  preview boolean := coalesce(current_setting('contracts.formalize_preview', true), '') = 'on';
BEGIN
  SELECT * INTO inst FROM contracts.contract_instruments WHERE id = p_instrument FOR UPDATE;
  IF inst IS NULL THEN
    RAISE EXCEPTION 'instrumento não encontrado'
      USING ERRCODE = 'no_data_found', CONSTRAINT = 'contract_instruments_not_found';
  END IF;
  IF inst.status <> 'rascunho' THEN
    RAISE EXCEPTION 'o instrumento já está %', inst.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_instruments_state';
  END IF;
  SELECT status, ends_on INTO contract_status, current_end FROM contracts.contracts
  WHERE tenant_id = inst.tenant_id AND id = inst.contract_id FOR UPDATE;
  IF contract_status NOT IN ('active', 'suspended') THEN
    RAISE EXCEPTION 'só contrato vigente ou suspenso recebe alterações (situação: %)', contract_status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_instruments_contract_state';
  END IF;
  IF NOT preview AND (inst.signed_on IS NULL OR (inst.kind <> 'registro' AND inst.signed_document_id IS NULL)) THEN
    RAISE EXCEPTION 'informe a data de assinatura e anexe o documento assinado antes de formalizar'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_instruments_signature';
  END IF;
  label := CASE inst.kind WHEN 'termo_aditivo' THEN inst.number || 'º termo aditivo'
    WHEN 'apostila' THEN inst.number || 'ª apostila' ELSE 'registro ' || inst.number END;

  PERFORM set_config('contracts.ledger_write', 'on', true);
  FOR ch IN
    SELECT * FROM contracts.contract_changes
    WHERE tenant_id = inst.tenant_id AND instrument_id = inst.id
    ORDER BY year, number FOR UPDATE
  LOOP
    IF ch.status NOT IN ('deferida', 'deferida_parcialmente', 'em_formalizacao') THEN
      RAISE EXCEPTION 'o procedimento %/% está "%": só procedimento deferido é formalizado', ch.number, ch.year, ch.status
        USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_instruments_change_state';
    END IF;
    n_changes := n_changes + 1;
    FOR ln IN
      SELECT * FROM contracts.contract_change_lines
      WHERE tenant_id = ch.tenant_id AND change_id = ch.id ORDER BY position
    LOOP
      eff := coalesce(ln.effects_on, ch.effects_start_on, inst.effects_start_on);
      IF ch.decision = 'deferido' THEN
        v_qty := coalesce(ln.approved_quantity_delta, ln.quantity_delta);
        v_price := coalesce(ln.approved_unit_price, ln.unit_price_after);
        v_term := coalesce(ln.approved_term_ends, ln.term_ends_after);
        v_amount := coalesce(ln.approved_amount, ln.requested_amount);
      ELSE
        v_qty := ln.approved_quantity_delta;
        v_price := ln.approved_unit_price;
        v_term := ln.approved_term_ends;
        v_amount := ln.approved_amount;
      END IF;

      IF ln.nature = 'prazo' AND v_term IS NOT NULL AND v_term <> current_end THEN
        INSERT INTO contracts.contract_term_entries
          (tenant_id, contract_id, kind, ends_on, effective_on, instrument_id, change_line_id, reason, created_by)
        VALUES (inst.tenant_id, inst.contract_id,
          CASE WHEN ch.track = 'registro' THEN 'prorrogacao_automatica'
               WHEN v_term > current_end THEN 'prorrogacao' ELSE 'reducao' END,
          v_term, eff, inst.id, ln.id, coalesce(ln.description, ch.description), actor);
        current_end := v_term;
        n_terms := n_terms + 1;

      ELSIF ln.nature IN ('quantitativa', 'qualitativa') AND coalesce(v_qty, 0) <> 0 THEN
        IF ln.contract_item_id IS NULL THEN
          IF v_qty < 0 THEN
            RAISE EXCEPTION 'item novo não pode ter supressão'
              USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_change_lines_new_item';
          END IF;
          v_price := coalesce(v_price, ln.unit_price_after);
          INSERT INTO contracts.contract_items
            (tenant_id, contract_id, position, description, unit, quantity, unit_price, created_by, updated_by)
          SELECT inst.tenant_id, inst.contract_id, coalesce(max(position), 0) + 1,
            ln.new_item_description, ln.new_item_unit, v_qty, v_price, actor, actor
          FROM contracts.contract_items WHERE tenant_id = inst.tenant_id AND contract_id = inst.contract_id
          RETURNING id INTO item_id;
          INSERT INTO contracts.contract_item_entries
            (tenant_id, contract_id, contract_item_id, kind, quantity_delta, unit_price, effective_on,
             instrument_id, change_line_id, reason, created_by)
          VALUES (inst.tenant_id, inst.contract_id, item_id, 'item_novo', v_qty, v_price, eff,
            inst.id, ln.id, coalesce(ln.description, ch.description), actor);
        ELSE
          item_id := ln.contract_item_id;
          v_price := contracts.item_price_on(inst.tenant_id, item_id, eff);
          INSERT INTO contracts.contract_item_entries
            (tenant_id, contract_id, contract_item_id, kind, quantity_delta, effective_on,
             instrument_id, change_line_id, reason, created_by)
          VALUES (inst.tenant_id, inst.contract_id, item_id,
            CASE WHEN v_qty > 0 THEN 'acrescimo' ELSE 'supressao' END, v_qty, eff,
            inst.id, ln.id, coalesce(ln.description, ch.description), actor);
        END IF;
        n_items := n_items + 1;
        v_amount := round(v_qty * v_price, 2);
        IF v_amount <> 0 THEN
          INSERT INTO contracts.contract_value_entries
            (tenant_id, contract_id, kind, amount, effective_on, description, source_type, source_id,
             change_line_id, created_by)
          VALUES (inst.tenant_id, inst.contract_id,
            CASE WHEN v_amount > 0 THEN 'acrescimo' ELSE 'supressao' END, v_amount, eff,
            format('%s: %s', label, coalesce(ln.description, ch.description)),
            'contract_instrument', inst.id, ln.id, actor);
          n_values := n_values + 1;
        END IF;

      ELSIF ln.nature = 'preco' AND v_price IS NOT NULL THEN
        item_id := ln.contract_item_id;
        old_price := contracts.item_price_on(inst.tenant_id, item_id, eff);
        IF v_price <> old_price THEN
          -- preços usados nas medições já valoradas a partir da data dos efeitos, antes do novo
          SELECT coalesce(jsonb_agg(jsonb_build_object('id', v.id,
              'price', contracts.item_price_on(v.tenant_id, item_id, m.period_end))), '[]'::jsonb)
            INTO olds
          FROM contracts.measurement_valuations v
          JOIN contracts.contract_measurements m ON m.tenant_id = v.tenant_id AND m.id = v.measurement_id
          WHERE v.tenant_id = inst.tenant_id AND v.contract_item_id = item_id AND m.period_end >= eff;
          remaining := (SELECT quantity FROM contracts.contract_items WHERE tenant_id = inst.tenant_id AND id = item_id)
            - contracts.item_executed_before(inst.tenant_id, item_id, eff);
          INSERT INTO contracts.contract_item_entries
            (tenant_id, contract_id, contract_item_id, kind, quantity_delta, unit_price, effective_on,
             instrument_id, change_line_id, reason, created_by)
          VALUES (inst.tenant_id, inst.contract_id, item_id, 'preco', 0, v_price, eff,
            inst.id, ln.id, coalesce(ln.description, ch.description), actor);
          n_items := n_items + 1;
          FOR val IN
            SELECT v.*, m.period_end, (o ->> 'price')::numeric AS previous_price
            FROM jsonb_array_elements(olds) o
            JOIN contracts.measurement_valuations v ON v.tenant_id = inst.tenant_id AND v.id = (o ->> 'id')::uuid
            JOIN contracts.contract_measurements m ON m.tenant_id = v.tenant_id AND m.id = v.measurement_id
          LOOP
            new_price := contracts.item_price_on(inst.tenant_id, item_id, val.period_end);
            IF new_price <> val.previous_price AND val.accepted_quantity <> 0 THEN
              INSERT INTO contracts.retroactive_differences
                (tenant_id, contract_id, instrument_id, change_line_id, measurement_valuation_id,
                 measurement_id, measurement_item_id, contract_item_id, quantity, previous_unit_price,
                 new_unit_price, amount, effective_on, created_by)
              VALUES (inst.tenant_id, inst.contract_id, inst.id, ln.id, val.id, val.measurement_id,
                val.measurement_item_id, item_id, val.accepted_quantity, val.previous_price, new_price,
                round(val.accepted_quantity * (new_price - val.previous_price), 2), eff, actor);
              retro_total := retro_total + round(val.accepted_quantity * (new_price - val.previous_price), 2);
            END IF;
          END LOOP;
          v_amount := round(greatest(remaining, 0) * (v_price - old_price), 2);
          IF v_amount <> 0 THEN
            INSERT INTO contracts.contract_value_entries
              (tenant_id, contract_id, kind, amount, effective_on, description, source_type, source_id,
               change_line_id, created_by)
            VALUES (inst.tenant_id, inst.contract_id, contracts.value_kind_for_track(ch.track), v_amount, eff,
              format('%s: %s', label, coalesce(ln.description, ch.description)),
              'contract_instrument', inst.id, ln.id, actor);
            n_values := n_values + 1;
          END IF;
        END IF;

      ELSIF ln.nature = 'cadastral' AND ln.cadastral_field IN ('razao_social', 'nome_fantasia') THEN
        -- Razão social ou nome fantasia (art. 136): o fornecedor muda e o nome anterior fica no
        -- histórico, ligado ao instrumento.
        SELECT s.id, CASE ln.cadastral_field WHEN 'razao_social' THEN s.name ELSE s.trade_name END
        INTO v_supplier, v_before
        FROM contracts.contracts c
        JOIN contracts.suppliers s ON s.tenant_id = c.tenant_id AND s.id = c.supplier_id
        WHERE c.tenant_id = inst.tenant_id AND c.id = inst.contract_id
        FOR UPDATE OF s;
        INSERT INTO contracts.supplier_name_entries
          (tenant_id, supplier_id, contract_id, field, value_before, value_after, effective_on,
           instrument_id, change_line_id, created_by)
        VALUES (inst.tenant_id, v_supplier, inst.contract_id, ln.cadastral_field, v_before,
          btrim(ln.text_after), eff, inst.id, ln.id, actor);
        IF ln.cadastral_field = 'razao_social' THEN
          UPDATE contracts.suppliers SET name = btrim(ln.text_after), updated_by = actor
          WHERE tenant_id = inst.tenant_id AND id = v_supplier;
        ELSE
          UPDATE contracts.suppliers SET trade_name = btrim(ln.text_after), updated_by = actor
          WHERE tenant_id = inst.tenant_id AND id = v_supplier;
        END IF;
        n_cadastral := n_cadastral + 1;

      ELSIF ln.nature = 'cadastral' AND ln.cadastral_field = 'empenho' THEN
        -- O empenho já é do contrato (gatilho guard_same_contract); a apostila só o registra.
        n_cadastral := n_cadastral + 1;

      ELSIF ln.nature = 'valor' AND coalesce(v_amount, 0) <> 0 THEN
        INSERT INTO contracts.contract_value_entries
          (tenant_id, contract_id, kind, amount, effective_on, description, source_type, source_id,
           change_line_id, created_by)
        VALUES (inst.tenant_id, inst.contract_id,
          CASE WHEN ch.track = 'aditivo' THEN ln.direction ELSE contracts.value_kind_for_track(ch.track) END,
          CASE WHEN ln.direction = 'supressao' THEN -abs(v_amount) ELSE abs(v_amount) END, eff,
          format('%s: %s', label, coalesce(ln.description, ch.description)),
          'contract_instrument', inst.id, ln.id, actor);
        n_values := n_values + 1;
      END IF;
    END LOOP;

    UPDATE contracts.contract_changes
    SET status = 'formalizada', effects_start_on = coalesce(effects_start_on, inst.effects_start_on),
        updated_by = actor
    WHERE tenant_id = ch.tenant_id AND id = ch.id;
  END LOOP;

  IF n_changes = 0 THEN
    RAISE EXCEPTION 'o instrumento não tem procedimento deferido ligado'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contract_instruments_empty';
  END IF;

  IF NOT preview THEN
    UPDATE contracts.contract_instruments
    SET status = 'formalizado', formalized_at = now(), formalized_by = actor, updated_by = actor
    WHERE id = inst.id;
  END IF;
  PERFORM set_config('contracts.ledger_write', 'off', true);

  RETURN jsonb_build_object('changes', n_changes, 'valueEntries', n_values, 'termEntries', n_terms,
    'itemEntries', n_items, 'retroactiveAmount', retro_total::text,
    'cadastralEntries', n_cadastral);
END
$$;

