import type { RecordHistoryEntry } from '@nexmind/contracts';
import { Card, CardHeader } from '@nexmind/ui';
import { formatDateTime } from '@/lib/format';

/** Histórico de um registro da fiscalização (criação, mudanças de situação e alterações). */
export function HistoryList({
  entries,
  labels,
  createdLabel,
}: {
  entries: RecordHistoryEntry[];
  labels: Record<string, string>;
  createdLabel: string;
}) {
  return (
    <Card>
      <CardHeader title="Histórico" />
      <ol className="space-y-3 p-5 text-sm">
        {entries.map((h) => (
          <li key={h.id}>
            <p className="text-fg">
              {h.action === 'created'
                ? createdLabel
                : h.toStatus && h.fromStatus !== h.toStatus
                  ? (labels[h.toStatus] ?? h.toStatus)
                  : 'Dados alterados'}
            </p>
            <p className="text-xs text-fg-muted">
              {formatDateTime(h.occurredAt)} · {h.actor ?? 'sistema'}
              {h.reason ? ` · ${h.reason}` : ''}
            </p>
          </li>
        ))}
      </ol>
    </Card>
  );
}
