import { Th } from '@nexmind/ui';
import Link from 'next/link';

/**
 * Cabeçalho de coluna que ordena pela API (`ordem` e `direcao` na URL), mantendo os filtros.
 * Anuncia a ordem atual para leitores de tela.
 */
export function SortHeader({
  label,
  column,
  sort,
  dir,
  hrefFor,
  className,
}: {
  label: string;
  column: string;
  sort: string;
  dir: 'asc' | 'desc';
  hrefFor: (sort: string, dir: 'asc' | 'desc') => string;
  className?: string;
}) {
  const active = sort === column;
  const next = active && dir === 'asc' ? 'desc' : 'asc';
  return (
    <Th
      className={className}
      aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}
    >
      <Link
        href={hrefFor(column, next)}
        className="inline-flex items-center gap-1 hover:text-heading"
      >
        {label}
        <span aria-hidden="true" className={active ? 'text-heading' : 'text-fg-subtle'}>
          {active ? (dir === 'asc' ? '▲' : '▼') : '↕'}
        </span>
      </Link>
    </Th>
  );
}
