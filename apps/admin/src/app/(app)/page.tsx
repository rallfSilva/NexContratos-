import { Badge, Card, CardHeader, PageHeader, Stat } from '@nexmind/ui';
import Link from 'next/link';
import { api } from '@/lib/api';
import {
  formatBytes,
  formatCents,
  formatDate,
  SUBSCRIPTION_STATUS,
  TENANT_STATUS,
} from '@/lib/format';

/** Download do CSV (rota que repassa a resposta da API). */
const exportHref = (kind: string) => `/exportar/${kind}`;

export const metadata = { title: 'Resumo · Painel NexMind' };

interface Summary {
  totalTenants: number;
  tenantsByStatus: Record<string, number>;
  subscriptionsByStatus: Record<string, number>;
  expiringIn60Days: number;
  overdueInvoices: number;
  pricesVisible: boolean;
  contractedMonthlyCents: number | null;
  receivedThisMonthCents: number | null;
  usage: {
    activeUsers: number;
    storageBytes: number;
    aiCostCents: number;
    updatedAt: string;
  } | null;
  tenantsOver80Percent: number;
}

interface Attention {
  expiring: {
    tenantId: string;
    tenantName: string;
    contractNumber: string | null;
    status: string;
    endsOn: string;
    daysLeft: number;
    milestone: number | 'expired' | null;
  }[];
  overdueInvoices: {
    tenantId: string;
    tenantName: string;
    invoiceId: string;
    invoiceNumber: string;
    dueOn: string;
    amountCents: number | null;
    daysLate: number;
  }[];
}

export default async function SummaryPage() {
  const [s, attention] = await Promise.all([
    api<Summary>('/v1/platform/summary'),
    api<Attention>('/v1/platform/subscriptions/attention'),
  ]);
  return (
    <>
      <PageHeader
        title="Resumo da plataforma"
        description="Visão geral dos clientes e das assinaturas."
      />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Clientes" value={s.totalTenants} />
        <Stat label="Ativos" value={s.tenantsByStatus.active ?? 0} />
        <Stat
          label="Em implantação ou avaliação"
          value={(s.tenantsByStatus.implementation ?? 0) + (s.tenantsByStatus.trial ?? 0)}
        />
        <Stat label="Suspensos" value={s.tenantsByStatus.suspended ?? 0} />
        <Stat label="Vigências nos próximos 60 dias" value={s.expiringIn60Days} />
        <Stat label="Notas fiscais em atraso" value={s.overdueInvoices} />
        <Stat label="Clientes acima de 80% de um limite" value={s.tenantsOver80Percent} />
        {s.pricesVisible ? (
          <Stat label="Valor mensal contratado" value={formatCents(s.contractedMonthlyCents)} />
        ) : null}
        {s.pricesVisible ? (
          <Stat label="Recebido no mês (NFs pagas)" value={formatCents(s.receivedThisMonthCents)} />
        ) : null}
        <Stat label="Usuários ativos" value={s.usage ? s.usage.activeUsers : 'Sem dados'} />
        <Stat
          label="Armazenamento usado"
          value={s.usage ? formatBytes(s.usage.storageBytes) : 'Sem dados'}
        />
        <Stat
          label="Custo do NexMind AI no mês"
          value={s.usage ? formatCents(s.usage.aiCostCents) : 'Sem dados'}
        />
      </div>
      <p className="mt-2 text-xs text-fg-muted">
        {s.usage
          ? `Consumo medido pela rotina diária em ${new Date(s.usage.updatedAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}.`
          : 'O consumo é medido pela rotina diária do worker; ainda não há medição neste mês.'}{' '}
        Exportar:{' '}
        <a className="text-heading underline" href={exportHref('clientes')} download>
          clientes
        </a>
        ,{' '}
        <a className="text-heading underline" href={exportHref('assinaturas')} download>
          assinaturas
        </a>
        ,{' '}
        <a className="text-heading underline" href={exportHref('consumo')} download>
          consumo
        </a>{' '}
        (CSV).
      </p>
      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Clientes por situação" />
          <ul className="divide-y divide-line">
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
          <ul className="divide-y divide-line">
            {Object.entries(s.subscriptionsByStatus).map(([k, n]) => (
              <li key={k} className="flex justify-between px-5 py-3 text-sm">
                <span>{SUBSCRIPTION_STATUS[k]?.label ?? k}</span>
                <span className="tabular-nums font-medium">{n}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Vigências a vencer"
            description="Avisos a 120, 90, 60 e 30 dias do fim, para o órgão instruir a prorrogação ou nova contratação."
          />
          {attention.expiring.length === 0 ? (
            <p className="p-5 text-sm text-fg-muted">Nenhuma vigência nos próximos 120 dias.</p>
          ) : (
            <ul className="divide-y divide-line">
              {attention.expiring.map((e) => (
                <li
                  key={e.tenantId}
                  className="flex items-center justify-between gap-2 px-5 py-3 text-sm"
                >
                  <Link href={`/clientes/${e.tenantId}`} className="text-heading underline">
                    {e.tenantName}
                    {e.contractNumber ? ` · contrato ${e.contractNumber}` : ''}
                  </Link>
                  <span className="flex items-center gap-2">
                    {formatDate(e.endsOn)}
                    <Badge tone={e.daysLeft < 0 || e.daysLeft <= 30 ? 'critical' : 'warn'}>
                      {e.daysLeft < 0 ? 'Vencida' : `${e.daysLeft} dias`}
                    </Badge>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <CardHeader
            title="Notas fiscais em atraso"
            description="Sem pagamento informado após o prazo. Nada é suspenso automaticamente."
          />
          {attention.overdueInvoices.length === 0 ? (
            <p className="p-5 text-sm text-fg-muted">Nenhuma nota em atraso.</p>
          ) : (
            <ul className="divide-y divide-line">
              {attention.overdueInvoices.map((i) => (
                <li
                  key={i.invoiceId}
                  className="flex items-center justify-between gap-2 px-5 py-3 text-sm"
                >
                  <Link href={`/clientes/${i.tenantId}`} className="text-heading underline">
                    {i.tenantName} · NF {i.invoiceNumber}
                  </Link>
                  <span className="flex items-center gap-2 tabular-nums">
                    {i.amountCents !== null ? formatCents(i.amountCents) : null}
                    <Badge tone="critical">{i.daysLate} dias</Badge>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
