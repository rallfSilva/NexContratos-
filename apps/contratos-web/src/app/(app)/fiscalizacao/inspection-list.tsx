import { INSPECTION_KINDS, INSPECTION_STATUS, type InspectionSummary } from '@nexmind/contracts';
import { Badge, EmptyState } from '@nexmind/ui';
import Link from 'next/link';
import { INSPECTION_STATUS_TONE, formatWhen } from '@/lib/inspection-ui';

/** Lista de inspeções em cartões (lê bem no celular e na mesa). */
export function InspectionList({
  items,
  empty,
}: {
  items: InspectionSummary[];
  empty: { title: string; description?: string };
}) {
  if (items.length === 0) return <EmptyState {...empty} />;
  return (
    <ul className="divide-y divide-line">
      {items.map((i) => (
        <li key={i.id}>
          <Link
            href={`/fiscalizacao/inspecoes/${i.id}`}
            className="flex flex-wrap items-start justify-between gap-3 p-4 hover:bg-hover/40"
          >
            <div className="min-w-0 flex-1">
              <p className="font-medium text-primary">
                Inspeção {i.number}/{i.year} · {INSPECTION_KINDS[i.kind]}
              </p>
              <p className="mt-0.5 line-clamp-2 text-sm text-fg">{i.objective}</p>
              <p className="mt-1 text-xs text-fg-muted">
                Contrato {i.contract.number} · {i.contract.supplierName}
                {i.location ? ` · ${i.location}` : ''}
              </p>
            </div>
            <div className="flex flex-col items-end gap-1 text-right">
              <span className="text-sm tabular-nums text-fg">{formatWhen(i.scheduledStart)}</span>
              <span className="text-xs text-fg-muted">{i.responsible.name}</span>
              <span className="flex gap-1">
                {i.overdue ? <Badge tone="critical">Atrasada</Badge> : null}
                <Badge tone={INSPECTION_STATUS_TONE[i.status]}>{INSPECTION_STATUS[i.status]}</Badge>
              </span>
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}
