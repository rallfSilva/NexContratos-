import { Badge, buttonClass, Card, EmptyState, PageHeader, Table, Td, Th } from '@nexmind/ui';
import Link from 'next/link';
import { api } from '@/lib/api';
import { SPHERE, SUBSCRIPTION_STATUS, TENANT_STATUS } from '@/lib/format';
import { can, getPlatformUser } from '@/lib/platform';

/** Download do CSV (rota que repassa a resposta da API). */
const exportHref = (kind: string) => `/exportar/${kind}`;

export const metadata = { title: 'Clientes · Painel NexMind' };

interface TenantRow {
  id: string;
  slug: string;
  name: string;
  sphere: string;
  status: string;
  plan: { code: string; name: string } | null;
  subscriptionStatus: string | null;
  activeModules: number;
}

export default async function TenantsPage({
  searchParams,
}: {
  searchParams: Promise<{ situacao?: string }>;
}) {
  const [sp, user, data] = await Promise.all([
    searchParams,
    getPlatformUser(),
    api<{ items: TenantRow[] }>('/v1/platform/tenants'),
  ]);
  const items = sp.situacao ? data.items.filter((t) => t.status === sp.situacao) : data.items;
  return (
    <>
      <PageHeader
        title="Clientes"
        description="Órgãos contratantes da plataforma, com plano e módulos ativos."
        action={
          <div className="flex gap-2">
            <a href={exportHref('clientes')} download className={buttonClass('secondary')}>
              Exportar CSV
            </a>
            {can(user, 'platform:tenants:manage') ? (
              <Link href="/clientes/novo" className={buttonClass()}>
                Novo cliente
              </Link>
            ) : null}
          </div>
        }
      />
      <nav aria-label="Filtrar por situação" className="mb-4 flex flex-wrap gap-2 text-sm">
        <Link
          href="/clientes"
          aria-current={sp.situacao ? undefined : 'page'}
          className="rounded-full border border-line px-3 py-1 aria-[current=page]:bg-surface"
        >
          Todos ({data.items.length})
        </Link>
        {Object.entries(TENANT_STATUS).map(([code, s]) => {
          const n = data.items.filter((t) => t.status === code).length;
          return (
            <Link
              key={code}
              href={`/clientes?situacao=${code}`}
              aria-current={sp.situacao === code ? 'page' : undefined}
              className="rounded-full border border-line px-3 py-1 aria-[current=page]:bg-surface"
            >
              {s.label} ({n})
            </Link>
          );
        })}
      </nav>
      <Card>
        {items.length === 0 ? (
          <EmptyState title="Nenhum cliente cadastrado" />
        ) : (
          <Table>
            <caption className="sr-only">Clientes da plataforma</caption>
            <thead>
              <tr>
                <Th>Cliente</Th>
                <Th>Esfera</Th>
                <Th>Plano</Th>
                <Th className="text-right">Módulos ativos</Th>
                <Th>Situação</Th>
              </tr>
            </thead>
            <tbody>
              {items.map((t) => {
                const status = TENANT_STATUS[t.status] ?? {
                  label: t.status,
                  tone: 'neutral' as const,
                };
                const sub = t.subscriptionStatus ? SUBSCRIPTION_STATUS[t.subscriptionStatus] : null;
                return (
                  <tr key={t.id}>
                    <Td>
                      <Link
                        href={`/clientes/${t.id}`}
                        className="font-medium text-heading underline-offset-2 hover:underline"
                      >
                        {t.name}
                      </Link>
                      <p className="font-mono text-xs text-fg-muted">{t.slug}</p>
                    </Td>
                    <Td>{SPHERE[t.sphere] ?? t.sphere}</Td>
                    <Td>
                      {t.plan ? (
                        <>
                          <p>{t.plan.name}</p>
                          {sub ? <Badge tone={sub.tone}>{sub.label}</Badge> : null}
                        </>
                      ) : (
                        <span className="text-fg-muted">Sem plano</span>
                      )}
                    </Td>
                    <Td className="text-right tabular-nums">{t.activeModules}</Td>
                    <Td>
                      <Badge tone={status.tone}>{status.label}</Badge>
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
