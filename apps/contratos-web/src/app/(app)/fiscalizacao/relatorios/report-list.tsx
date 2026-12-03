import { REPORT_STATUS, type ReportSummary } from '@nexmind/contracts';
import { Badge, EmptyState } from '@nexmind/ui';
import Link from 'next/link';
import { formatWhen } from '@/lib/inspection-ui';

export const REPORT_STATUS_TONE = { pendente: 'info', emitido: 'ok', falhou: 'critical' } as const;

export function ReportList({ items, empty }: { items: ReportSummary[]; empty: string }) {
  if (items.length === 0) return <EmptyState title={empty} />;
  return (
    <ul className="divide-y divide-line">
      {items.map((r) => (
        <li key={r.id}>
          <Link
            href={`/fiscalizacao/relatorios/${r.id}`}
            className="flex flex-wrap items-start justify-between gap-3 p-4 hover:bg-hover/40"
          >
            <div className="min-w-0 flex-1">
              <p className="font-medium text-primary">{r.title}</p>
              <p className="text-sm text-fg-muted">
                {r.version > 1 ? `Versão ${r.version} · ` : ''}
                Pedido em {formatWhen(r.requestedAt)} por {r.requestedBy}
              </p>
            </div>
            <Badge tone={REPORT_STATUS_TONE[r.status]}>{REPORT_STATUS[r.status]}</Badge>
          </Link>
        </li>
      ))}
    </ul>
  );
}
