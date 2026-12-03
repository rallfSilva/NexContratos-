import {
  type ContractList,
  FINANCE_REPORT_KINDS,
  type FinanceReportSummary,
  REPORT_STATUS,
} from '@nexmind/contracts';
import { Badge, buttonClass, Card, CardHeader, EmptyState, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { FinanceDisclaimer } from '@/components/finance-notes';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatWhen, todayIso } from '@/lib/inspection-ui';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { ReportRefresh } from '../../fiscalizacao/relatorios/report-refresh';
import { requestFinanceReport } from './actions';
import { FinanceReportForm } from './report-form';

export const metadata = { title: 'Relatórios financeiros · NexContratos' };

const TONE = { pendente: 'info', emitido: 'ok', falhou: 'critical' } as const;

export default async function FinanceReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string }>;
}) {
  const { ok } = await searchParams;
  const me = await getMe();
  const issue = can(me, 'contracts:finance:report');
  const [reports, contracts] = await Promise.all([
    load(() => api<{ items: FinanceReportSummary[] }>('/v1/finance/reports?limit=50')),
    issue ? load(() => api<ContractList>('/v1/contracts?limit=200&ordem=numero')) : null,
  ]);
  const pending = reports.data?.items.some((r) => r.status === 'pendente') ?? false;
  return (
    <>
      <Breadcrumb items={[{ label: 'Financeiro', href: '/financeiro' }, { label: 'Relatórios' }]} />
      <PageHeader
        title="Relatórios financeiros"
        description="Empenhos, notas, liquidações, pagamentos e a execução consolidada, em PDF com código de verificação ou em planilha."
        action={
          <Link href="/financeiro/relatorios/verificar" className={buttonClass('ghost')}>
            Conferir código
          </Link>
        }
      />
      <Flash
        message={ok === 'pedido' ? 'Relatório pedido. O PDF fica pronto em instantes.' : null}
      />
      {pending ? <ReportRefresh /> : null}
      {issue ? (
        <Card className="mb-6">
          <CardHeader title="Novo relatório" />
          <FinanceReportForm
            action={requestFinanceReport}
            year={todayIso().slice(0, 4)}
            contracts={Object.fromEntries(
              (contracts?.data?.items ?? []).map((c) => [c.id, `${c.number} · ${c.supplier.name}`]),
            )}
          />
        </Card>
      ) : null}
      {reports.error ? (
        <Problem error={reports.error} />
      ) : (
        <Card>
          <CardHeader title="Emitidos e pedidos" />
          {reports.data.items.length === 0 ? (
            <EmptyState title="Nenhum relatório financeiro ainda" />
          ) : (
            <ul className="divide-y divide-line">
              {reports.data.items.map((r) => (
                <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 p-4">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-fg">{r.title || FINANCE_REPORT_KINDS[r.kind]}</p>
                    <p className="text-sm text-fg-muted">
                      Pedido em {formatWhen(r.createdAt)} por {r.requestedBy ?? '—'}
                      {r.status === 'emitido' ? ` · código ${r.verificationCode}` : ''}
                    </p>
                    {r.status === 'falhou' && r.statusReason ? (
                      <p className="text-sm text-critical">{r.statusReason}</p>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone={TONE[r.status]}>{REPORT_STATUS[r.status]}</Badge>
                    {r.status === 'emitido' ? (
                      <a
                        href={`/financeiro/relatorios/${r.id}/arquivo`}
                        className={buttonClass('secondary')}
                      >
                        Baixar PDF
                      </a>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
      <FinanceDisclaimer />
    </>
  );
}
