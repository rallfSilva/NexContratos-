import { NOTIFICATION_CATEGORIES, type NotificationList } from '@nexmind/contracts';
import { Button, Card, EmptyState, PageHeader, buttonClass } from '@nexmind/ui';
import { NotificationItem, Select } from '@nexmind/ui/next';
import Link from 'next/link';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { markAllRead, markRead, openNotification } from './actions';

export const metadata = { title: 'Notificações · NexContratos' };

const STATUS = { all: 'Todas', unread: 'Não lidas', read: 'Lidas' } as const;

type Search = { status?: string; categoria?: string; antes?: string };

export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const sp = await searchParams;
  const status = sp.status && sp.status in STATUS ? sp.status : 'all';
  const category = sp.categoria && sp.categoria in NOTIFICATION_CATEGORIES ? sp.categoria : '';
  const qs = new URLSearchParams({ status, limit: '20' });
  if (category) qs.set('category', category);
  if (sp.antes) qs.set('before', sp.antes);

  const [result, count] = await Promise.all([
    load(() => api<NotificationList>(`/v1/notifications?${qs}`)),
    load(() => api<{ unread: number }>('/v1/notifications/unread-count')),
  ]);
  if (result.error) return <Problem error={result.error} />;

  const filterQs = new URLSearchParams({ status, ...(category ? { categoria: category } : {}) });
  const current = `/notificacoes?${filterQs}${sp.antes ? `&antes=${encodeURIComponent(sp.antes)}` : ''}`;
  const unread = count.data?.unread ?? 0;

  return (
    <>
      <PageHeader
        title="Notificações"
        description="Avisos do sistema para você. Cada aviso leva ao registro relacionado, quando houver."
        action={
          unread > 0 ? (
            <form action={markAllRead}>
              <input type="hidden" name="return" value={current} />
              <Button type="submit" variant="secondary">
                Marcar todas como lidas ({unread})
              </Button>
            </form>
          ) : null
        }
      />

      <form method="get" className="mb-4 flex flex-wrap items-end gap-3" aria-label="Filtros">
        <div className="space-y-1.5">
          <label htmlFor="f-status" className="block text-sm font-medium text-fg">
            Situação
          </label>
          <Select id="f-status" name="status" defaultValue={status} className="w-40">
            {Object.entries(STATUS).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="f-categoria" className="block text-sm font-medium text-fg">
            Categoria
          </label>
          <Select id="f-categoria" name="categoria" defaultValue={category} className="w-48">
            <option value="">Todas</option>
            {Object.entries(NOTIFICATION_CATEGORIES).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
        </div>
        <Button type="submit" variant="secondary">
          Filtrar
        </Button>
      </form>

      <Card>
        {result.data.items.length === 0 ? (
          <EmptyState
            title={
              status === 'all' && !category
                ? 'Nenhuma notificação por enquanto'
                : 'Nenhuma notificação com esses filtros'
            }
            description="Os avisos do sistema aparecem aqui assim que forem gerados."
          />
        ) : (
          <ul aria-label="Lista de notificações">
            {result.data.items.map((n) => (
              <NotificationItem
                key={n.id}
                title={n.title}
                body={n.body}
                read={n.readAt !== null}
                timestamp={`${NOTIFICATION_CATEGORIES[n.category as keyof typeof NOTIFICATION_CATEGORIES] ?? 'Outros'} · ${formatDateTime(n.createdAt)}`}
                action={
                  <div className="flex shrink-0 flex-col items-end gap-1.5 sm:flex-row">
                    {n.href ? (
                      <form action={openNotification}>
                        <input type="hidden" name="id" value={n.id} />
                        <input type="hidden" name="href" value={n.href} />
                        <input type="hidden" name="return" value={current} />
                        <button type="submit" className={buttonClass('ghost', 'h-8 px-3')}>
                          Abrir
                        </button>
                      </form>
                    ) : null}
                    {n.readAt ? null : (
                      <form action={markRead}>
                        <input type="hidden" name="id" value={n.id} />
                        <input type="hidden" name="return" value={current} />
                        <button
                          type="submit"
                          className={buttonClass('ghost', 'h-8 px-3')}
                          aria-label={`Marcar “${n.title}” como lida`}
                        >
                          Marcar como lida
                        </button>
                      </form>
                    )}
                  </div>
                }
              />
            ))}
          </ul>
        )}
      </Card>

      {result.data.nextCursor ? (
        <div className="mt-4 flex justify-center">
          <Link
            href={`/notificacoes?${filterQs}&antes=${encodeURIComponent(result.data.nextCursor)}`}
            className={buttonClass('secondary')}
          >
            Ver mais antigas
          </Link>
        </div>
      ) : null}
    </>
  );
}
