import { Badge, Card, EmptyState, PageHeader } from '@nexmind/ui';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';

export const metadata = { title: 'Notificações · NexContratos' };

export default async function NotificationsPage() {
  const result = await load(() =>
    api<{
      items: {
        id: string;
        title: string;
        body: string | null;
        readAt: string | null;
        createdAt: string;
      }[];
    }>('/v1/notifications'),
  );
  if (result.error) return <Problem error={result.error} />;

  return (
    <>
      <PageHeader
        title="Notificações"
        description="Avisos para você: prazos, tarefas e movimentações dos seus contratos."
      />
      <Card>
        {result.data.items.length === 0 ? (
          <EmptyState
            title="Nenhuma notificação por enquanto"
            description="Os alertas de prazos e tarefas aparecem aqui."
          />
        ) : (
          <ul className="divide-y divide-slate-100">
            {result.data.items.map((n) => (
              <li key={n.id} className="px-5 py-4">
                <div className="flex items-center justify-between gap-3">
                  <p className="font-medium text-slate-900">{n.title}</p>
                  {n.readAt ? null : <Badge tone="info">Nova</Badge>}
                </div>
                {n.body ? <p className="mt-1 text-sm text-slate-700">{n.body}</p> : null}
                <p className="mt-1 text-xs text-slate-500">{formatDateTime(n.createdAt)}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
