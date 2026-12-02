import { Badge, Card, EmptyState, PageHeader, Table, Td, Th } from '@nexmind/ui';
import Link from 'next/link';
import { api } from '@/lib/api';
import { SPHERE, SUBSCRIPTION_STATUS, TENANT_STATUS } from '@/lib/format';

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

export default async function TenantsPage() {
  const { items } = await api<{ items: TenantRow[] }>('/v1/platform/tenants');
  return (
    <>
      <PageHeader
        title="Clientes"
        description="Órgãos contratantes da plataforma, com plano e módulos ativos."
      />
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
                        className="font-medium text-brand-deep underline-offset-2 hover:underline"
                      >
                        {t.name}
                      </Link>
                      <p className="font-mono text-xs text-slate-600">{t.slug}</p>
                    </Td>
                    <Td>{SPHERE[t.sphere] ?? t.sphere}</Td>
                    <Td>
                      {t.plan ? (
                        <>
                          <p>{t.plan.name}</p>
                          {sub ? <Badge tone={sub.tone}>{sub.label}</Badge> : null}
                        </>
                      ) : (
                        <span className="text-slate-600">Sem plano</span>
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
