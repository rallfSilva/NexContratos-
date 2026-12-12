import { PORTAL_NOTIFICATION_CATEGORY_LABELS, type PortalNotification } from '@nexmind/contracts';
import { Badge, Button, Card, EmptyState, PageHeader } from '@nexmind/ui';
import Link from 'next/link';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { openNotice, readAll } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Avisos · Portal do Contratado' };

export default async function NoticesPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string }>;
}) {
  const { ok } = await searchParams;
  const { items, unread } = await api<{ items: PortalNotification[]; unread: number }>(
    '/v1/portal/notifications',
  );
  return (
    <div className="space-y-6">
      <PageHeader
        title="Avisos"
        description="Novidades do órgão nos contratos liberados para a sua empresa."
        action={
          unread > 0 ? (
            <form action={readAll}>
              <Button type="submit" variant="secondary">
                Marcar todos como lidos
              </Button>
            </form>
          ) : null
        }
      />
      {ok === 'lidos' ? (
        <p
          role="status"
          className="rounded-lg border border-ok-line bg-ok-soft px-3 py-2 text-sm text-ok-fg"
        >
          Todos os avisos foram marcados como lidos.
        </p>
      ) : null}
      <Card>
        {items.length === 0 ? (
          <EmptyState title="Nenhum aviso por enquanto." />
        ) : (
          <ul className="divide-y divide-line">
            {items.map((n) => (
              <li key={n.id}>
                <form action={openNotice}>
                  <input type="hidden" name="id" value={n.id} />
                  <input type="hidden" name="href" value={n.href} />
                  <button
                    type="submit"
                    className="flex w-full flex-wrap items-start justify-between gap-2 p-4 text-left text-sm hover:bg-hover"
                  >
                    <span className="min-w-0">
                      <span className={n.readAt ? 'text-fg' : 'font-semibold text-heading'}>
                        {n.title}
                      </span>
                      <span className="block text-xs text-fg-muted">
                        {PORTAL_NOTIFICATION_CATEGORY_LABELS[n.category]} ·{' '}
                        {formatDateTime(n.createdAt)}
                      </span>
                    </span>
                    {n.readAt ? null : <Badge tone="info">Novo</Badge>}
                  </button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <p className="text-xs text-fg-muted">
        Escolha quais avisos também chegam por e-mail em{' '}
        <Link href="/conta#avisos-email" className="underline">
          Minha conta
        </Link>
        . O e-mail traz só o aviso e o link; o conteúdo fica aqui no portal.
      </p>
    </div>
  );
}
