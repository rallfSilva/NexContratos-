'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { cn } from './cn';
import { Table, Td, Th, EmptyState } from './components';
import { Icon } from './icons';

export interface Column<T> {
  key: string;
  header: string;
  /** Valor usado na ordenação; sem ele a coluna não ordena. */
  sortValue?: (row: T) => string | number;
  render: (row: T) => ReactNode;
  className?: string;
}

/**
 * Tabela com ordenação por coluna (teclado e leitor de tela) e, em telas estreitas,
 * rolagem horizontal contida. A paginação é responsabilidade da API (Pagination).
 */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  caption,
  emptyTitle = 'Nada para mostrar',
  emptyDescription,
}: {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  caption: string;
  emptyTitle?: string;
  emptyDescription?: string;
}) {
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(null);

  const sorted = useMemo(() => {
    const col = columns.find((c) => c.key === sort?.key);
    if (!sort || !col?.sortValue) return rows;
    const get = col.sortValue;
    const factor = sort.dir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const va = get(a);
      const vb = get(b);
      return (va < vb ? -1 : va > vb ? 1 : 0) * factor;
    });
  }, [rows, columns, sort]);

  if (rows.length === 0) return <EmptyState title={emptyTitle} description={emptyDescription} />;

  return (
    <Table>
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr>
          {columns.map((c) => {
            const active = sort?.key === c.key;
            return (
              <Th
                key={c.key}
                aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                className={c.className}
              >
                {c.sortValue ? (
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 uppercase"
                    onClick={() =>
                      setSort(
                        active && sort.dir === 'asc'
                          ? { key: c.key, dir: 'desc' }
                          : { key: c.key, dir: 'asc' },
                      )
                    }
                  >
                    {c.header}
                    <Icon
                      name="chevron-down"
                      size={14}
                      className={cn(
                        'transition-transform',
                        active ? '' : 'opacity-30',
                        active && sort.dir === 'asc' ? 'rotate-180' : '',
                      )}
                    />
                  </button>
                ) : (
                  c.header
                )}
              </Th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        {sorted.map((row) => (
          <tr key={rowKey(row)}>
            {columns.map((c) => (
              <Td key={c.key} className={c.className}>
                {c.render(row)}
              </Td>
            ))}
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
