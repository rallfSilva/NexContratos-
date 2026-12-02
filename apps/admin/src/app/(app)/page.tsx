import { Card, CardHeader, PageHeader, Stat } from '@nexmind/ui';
import { api } from '@/lib/api';
import { SUBSCRIPTION_STATUS, TENANT_STATUS } from '@/lib/format';

export const metadata = { title: 'Resumo · Painel NexMind' };

interface Summary {
  totalTenants: number;
  tenantsByStatus: Record<string, number>;
  subscriptionsByStatus: Record<string, number>;
}

export default async function SummaryPage() {
  const s = await api<Summary>('/v1/platform/summary');
  return (
    <>
      <PageHeader
        title="Resumo da plataforma"
        description="Visão geral dos clientes e das assinaturas."
      />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Clientes" value={s.totalTenants} />
        <Stat label="Ativos" value={s.tenantsByStatus.active ?? 0} />
        <Stat label="Em teste" value={s.tenantsByStatus.trial ?? 0} />
        <Stat label="Suspensos" value={s.tenantsByStatus.suspended ?? 0} />
      </div>
      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Clientes por situação" />
          <ul className="divide-y divide-slate-100">
            {Object.entries(s.tenantsByStatus).map(([k, n]) => (
              <li key={k} className="flex justify-between px-5 py-3 text-sm">
                <span>{TENANT_STATUS[k]?.label ?? k}</span>
                <span className="tabular-nums font-medium">{n}</span>
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          <CardHeader title="Assinaturas por situação" />
          <ul className="divide-y divide-slate-100">
            {Object.entries(s.subscriptionsByStatus).map(([k, n]) => (
              <li key={k} className="flex justify-between px-5 py-3 text-sm">
                <span>{SUBSCRIPTION_STATUS[k]?.label ?? k}</span>
                <span className="tabular-nums font-medium">{n}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
