-- Fase 04, entrega 2: a API passa a gravar exercício, origem, modalidade e categoria. Sai o
-- gatilho de transição da 0006 e saem as colunas antigas `kind` e `modality`.
DROP TRIGGER fill_contract_classification ON contracts.contracts;
--> statement-breakpoint
DROP FUNCTION contracts.fill_contract_classification();
--> statement-breakpoint
ALTER TABLE "contracts"."contracts" DROP CONSTRAINT "contracts_kind_check";--> statement-breakpoint
ALTER TABLE "contracts"."contracts" DROP CONSTRAINT "contracts_modality_check";--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ALTER COLUMN "year" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ALTER COLUMN "category_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" ALTER COLUMN "procurement_origin" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "contracts"."contracts" DROP COLUMN "kind";--> statement-breakpoint
ALTER TABLE "contracts"."contracts" DROP COLUMN "modality";
--> statement-breakpoint
-- Secretaria (ou unidade raiz) a que pertence uma unidade: sobe a árvore até a primeira unidade
-- do tipo secretaria. Usada na listagem e na distribuição do painel. SECURITY INVOKER: o RLS da
-- tabela de unidades vale para quem consulta.
CREATE FUNCTION core.unit_secretariat(p_unit uuid) RETURNS uuid
LANGUAGE sql STABLE AS $$
  WITH RECURSIVE up(id, parent_id, kind, depth) AS (
    SELECT id, parent_id, kind, 1 FROM core.organizational_units WHERE id = p_unit
    UNION ALL
    SELECT u.id, u.parent_id, u.kind, up.depth + 1
    FROM core.organizational_units u
    JOIN up ON u.id = up.parent_id
    WHERE up.kind <> 'secretaria' AND up.depth < 64
  )
  SELECT id FROM up
  ORDER BY (kind = 'secretaria') DESC, (parent_id IS NULL) DESC, depth DESC
  LIMIT 1;
$$;
--> statement-breakpoint
-- Subárvore de uma unidade (ela e as descendentes), para os filtros por secretaria e unidade.
CREATE FUNCTION core.unit_subtree(p_unit uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE AS $$
  WITH RECURSIVE down(id, depth) AS (
    SELECT id, 1 FROM core.organizational_units WHERE id = p_unit
    UNION ALL
    SELECT u.id, down.depth + 1
    FROM core.organizational_units u
    JOIN down ON u.parent_id = down.id
    WHERE down.depth < 64
  )
  SELECT id FROM down;
$$;
