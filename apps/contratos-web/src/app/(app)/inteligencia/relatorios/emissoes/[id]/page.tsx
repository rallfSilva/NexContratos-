import type { ReportIssuance } from '@nexmind/contracts';
import { Badge, buttonClass, Card, EmptyState, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatDay } from '@/lib/contracts-ui';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { ReportRefresh } from '../../../../fiscalizacao/relatorios/report-refresh';

export const metadata = { title: 'Emissão de relatório · NexContratos' };

/** Situação de uma emissão da central, com o download quando pronta. */
export default async function IssuancePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string }>;
}) {
  const { id } = await params;
  const { ok } = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return <EmptyState title="Relatório não encontrado" />;
  const res = await load(() => api<ReportIssuance>(`/v1/reports/issuances/${id}`));
  if (res.error) return <Problem error={res.error} />;
  const r = res.data;
  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Central de relatórios', href: '/inteligencia/relatorios' },
          { label: r.title },
        ]}
      />
      <PageHeader title={r.title} description={`Código de verificação ${r.verificationCode}`} />
      <Flash
        message={ok === 'pedido' ? 'Relatório pedido. O PDF fica pronto em instantes.' : null}
      />
      {r.status === 'pendente' ? <ReportRefresh /> : null}
      <Card className="space-y-3 p-5 text-sm">
        <p>
          <Badge tone={r.status === 'emitido' ? 'ok' : r.status === 'falhou' ? 'critical' : 'info'}>
            {r.status === 'emitido' ? 'Emitido' : r.status === 'falhou' ? 'Falhou' : 'Gerando'}
          </Badge>
        </p>
        <p>
          Pedido em {formatDateTime(r.createdAt)} por {r.requestedBy ?? '—'}
        </p>
        {r.issuedAt ? <p>Emitido em {formatDateTime(r.issuedAt)}</p> : null}
        {r.contract ? <p>Contrato {r.contract.number}</p> : null}
        {r.periodStart || r.periodEnd ? (
          <p>
            Período: {formatDay(r.periodStart)} a {r.periodEnd ? formatDay(r.periodEnd) : 'hoje'}
          </p>
        ) : null}
        {r.statusReason ? <p className="text-critical">{r.statusReason}</p> : null}
        {r.status === 'emitido' && r.downloadable ? (
          <a
            href={`/inteligencia/relatorios/emissoes/${r.id}/arquivo`}
            className={buttonClass('primary')}
          >
            Baixar PDF
          </a>
        ) : null}
      </Card>
    </>
  );
}
