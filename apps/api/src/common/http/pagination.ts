import { type SQL, sql } from '@nexmind/database';
import type { Page } from '@nexmind/contracts';

export interface PageQuery<S extends string = string> {
  page: number;
  pageSize: number;
  sort: S;
  dir: 'asc' | 'desc';
}

/**
 * `order by` a partir de uma lista fechada de colunas (o texto do cliente nunca entra no SQL) e
 * `limit/offset` da página. `tiebreak` garante ordem estável entre páginas.
 */
export function pageClause<S extends string>(
  q: PageQuery<S>,
  columns: Record<S, SQL>,
  tiebreak: SQL,
): SQL {
  const dir = q.dir === 'desc' ? sql.raw('desc nulls last') : sql.raw('asc nulls last');
  return sql`order by ${columns[q.sort]} ${dir}, ${tiebreak}
    limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`;
}

/** Monta a página a partir das linhas que trazem `total` (via `count(*) over()`). */
export function toPage<R extends { total?: number | string }, T>(
  rows: R[],
  q: PageQuery,
  map: (row: R) => T,
): Page<T> {
  return {
    items: rows.map(map),
    total: rows[0]?.total === undefined ? 0 : Number(rows[0].total),
    page: q.page,
    pageSize: q.pageSize,
  };
}
