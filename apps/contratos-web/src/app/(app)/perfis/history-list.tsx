import type { AccessHistoryItem } from '@nexmind/contracts';
import { formatDateTime } from '@/lib/format';

/** Linha do tempo de alterações de perfis e atribuições. */
export function HistoryList({ items }: { items: AccessHistoryItem[] }) {
  if (items.length === 0)
    return <p className="p-5 text-sm text-fg-muted">Sem alterações registradas.</p>;
  return (
    <ol className="divide-y divide-line text-sm">
      {items.map((h) => (
        <li key={h.sequence} className="px-5 py-3">
          <p className="break-words text-fg">{h.summary}</p>
          <p className="text-xs text-fg-muted">
            {formatDateTime(h.occurredAt)} · {h.actor ?? 'Sistema'}
            {h.reason ? ` · Motivo: ${h.reason}` : ''}
          </p>
        </li>
      ))}
    </ol>
  );
}
