import type { ObligationEvent } from '@nexmind/contracts';
import { Card, CardHeader, EmptyState } from '@nexmind/ui';
import { formatDateTime } from '@/lib/format';

/** Histórico de situação: quem mudou, de quê para quê e por quê. */
export function HistoryList({
  events,
  labels,
}: {
  events: ObligationEvent[];
  labels: Record<string, string>;
}) {
  return (
    <Card>
      <CardHeader title="Histórico" />
      {events.length === 0 ? (
        <EmptyState title="Sem registros" />
      ) : (
        <ol className="divide-y divide-line">
          {events.map((e) => (
            <li key={e.id} className="p-4 text-sm">
              <p className="font-medium">
                {e.fromStatus ? `${labels[e.fromStatus] ?? e.fromStatus} → ` : ''}
                {labels[e.toStatus] ?? e.toStatus}
              </p>
              <p className="text-xs text-fg-muted">
                {e.actor} · {formatDateTime(e.at)}
              </p>
              {e.reason ? (
                <p className="mt-1 whitespace-pre-line text-fg-muted">{e.reason}</p>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
