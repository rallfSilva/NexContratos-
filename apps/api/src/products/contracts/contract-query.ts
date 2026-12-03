import type { ContractListQuery, contractListQuerySchema } from '@nexmind/contracts';
import { type SQL, sql } from '@nexmind/database';
import type { z } from 'zod';
import { likePattern } from './shared';

type Query = z.output<typeof contractListQuerySchema>;

/**
 * Filtros combinados da listagem e da exportação (sobre os aliases de `CONTRACT_JOINS`). A faixa
 * de valor só vale para quem consulta valores: para os demais o filtro é ignorado, para não
 * revelar valores por tentativa.
 */
export function contractFilters(q: Query, showValues: boolean): SQL {
  const parts: SQL[] = [sql`c.deleted_at is null`];
  const term = likePattern(q.busca);
  if (term) {
    const digits = q.busca!.replace(/[.\-/\s]/g, '').toUpperCase();
    parts.push(sql`(c.number ilike ${term} escape '\\' or c.object ilike ${term} escape '\\'
      or c.process_number ilike ${term} escape '\\' or s.name ilike ${term} escape '\\'
      or c.procurement_number ilike ${term} escape '\\'
      or (${digits.length >= 3} and s.document like ${`%${digits}%`}))`);
  }
  if (q.situacao === 'expired') {
    parts.push(sql`c.status in ('active', 'suspended') and c.ends_on < current_date`);
  } else if (q.situacao === 'active') {
    // "Vigente" é o contrato ativo dentro do período; o ativo com fim no passado é "vencido".
    parts.push(sql`c.status = 'active' and c.ends_on >= current_date`);
  } else if (q.situacao) {
    parts.push(sql`c.status = ${q.situacao}`);
  }
  if (q.exercicio) parts.push(sql`c.year = ${q.exercicio}`);
  if (q.entidade) parts.push(sql`c.organization_id = ${q.entidade}`);
  if (q.secretaria) {
    parts.push(sql`c.managing_unit_id in (select core.unit_subtree(${q.secretaria}))`);
  }
  if (q.unidade) parts.push(sql`c.managing_unit_id in (select core.unit_subtree(${q.unidade}))`);
  if (q.fornecedor) parts.push(sql`c.supplier_id = ${q.fornecedor}`);
  if (q.categoria) parts.push(sql`c.category_id = ${q.categoria}`);
  if (q.origem) parts.push(sql`c.procurement_origin = ${q.origem}`);
  if (q.modalidade) parts.push(sql`c.bidding_modality = ${q.modalidade}`);
  if (q.vigenciaDe) parts.push(sql`c.ends_on >= ${q.vigenciaDe}::date`);
  if (q.vigenciaAte) parts.push(sql`c.starts_on <= ${q.vigenciaAte}::date`);
  if (showValues && q.valorMin) parts.push(sql`cv.current_value >= ${q.valorMin}::numeric`);
  if (showValues && q.valorMax) parts.push(sql`cv.current_value <= ${q.valorMax}::numeric`);
  if (q.vencendo) {
    parts.push(sql`c.status = 'active'
      and c.ends_on between current_date and current_date + ${q.vencendo}::int`);
  }
  return sql.join(parts, sql` and `);
}

const SORT_COLUMNS: Record<NonNullable<ContractListQuery['ordem']>, SQL> = {
  numero: sql`c.number`,
  ano: sql`c.year`,
  processo: sql`c.process_number`,
  fornecedor: sql`s.name`,
  objeto: sql`c.object`,
  unidade: sql`u.name`,
  situacao: sql`c.status`,
  valor: sql`cv.current_value`,
  inicio: sql`c.starts_on`,
  fim: sql`c.ends_on`,
};

/** Ordenação: a pedida (valor só para quem consulta valores) ou a padrão. Sempre estável. */
export function contractOrder(q: Query, showValues: boolean): SQL {
  const ordem = q.ordem === 'valor' && !showValues ? undefined : q.ordem;
  if (!ordem) {
    return q.vencendo
      ? sql`c.ends_on asc, c.id`
      : sql`c.year desc, c.starts_on desc, c.number desc, c.id`;
  }
  const dir = q.direcao === 'desc' ? sql`desc` : sql`asc`;
  return sql`${SORT_COLUMNS[ordem]} ${dir} nulls last, c.id`;
}
