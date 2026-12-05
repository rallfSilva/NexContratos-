import {
  PR_REPORT_KINDS,
  PR_STATUSES,
  type PriceRegistrationListResult,
  type PrReportSummary,
} from '@nexmind/contracts';
import { Badge, buttonClass, Card, CardHeader, Field, inputClass, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { ActionForm } from '@/components/action-form';
import { Flash } from '@/components/flash';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { CHANGE_REPORT_STATUS, CHANGE_REPORT_TONE } from '@/lib/changes-ui';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { ReportRefresh } from '../../fiscalizacao/relatorios/report-refresh';
import { requestRegistrationReport } from './actions';

export const metadata = { title: 'Relatórios das atas · NexContratos' };

function Filters({ atas }: { atas: PriceRegistrationListResult['items'] }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Relatório *" htmlFor="kind">
        <select id="kind" name="kind" className={inputClass} defaultValue="atas_relacao">
          {Object.entries(PR_REPORT_KINDS).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Ata" htmlFor="priceRegistrationId">
        <select
          id="priceRegistrationId"
          name="priceRegistrationId"
          className={inputClass}
          defaultValue=""
        >
          <option value="">Todas</option>
          {atas.map((a) => (
            <option key={a.id} value={a.id}>
              Ata {a.number}/{a.year}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Situação da ata" htmlFor="status">
        <select id="status" name="status" className={inputClass} defaultValue="">
          <option value="">Todas</option>
          {Object.entries(PR_STATUSES).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="De" htmlFor="periodStart">
          <input id="periodStart" name="periodStart" type="date" className={inputClass} />
        </Field>
        <Field label="Até" htmlFor="periodEnd">
          <input id="periodEnd" name="periodEnd" type="date" className={inputClass} />
        </Field>
      </div>
    </div>
  );
}

export default async function RegistrationReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; codigo?: string }>;
}) {
  const p = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:price_registration:read')) return <Denied />;
  const exportAllowed = can(me, 'contracts:price_registration:export');
  const code = p.codigo?.trim().toUpperCase().slice(0, 40);
  const [atas, reports, check] = await Promise.all([
    load(() => api<PriceRegistrationListResult>('/v1/price-registrations?pageSize=200')),
    exportAllowed
      ? load(() => api<{ items: PrReportSummary[] }>('/v1/price-registration-reports?limit=50'))
      : Promise.resolve(null),
    code
      ? load(() =>
          api<{ valid: boolean; report: PrReportSummary | null }>(
            `/v1/price-registration-reports/verify/${encodeURIComponent(code)}`,
          ),
        )
      : Promise.resolve(null),
  ]);
  const items = reports?.data?.items ?? [];
  const list = atas.data?.items ?? [];
  return (
    <>
      <Breadcrumb
        items={[{ label: 'Atas de registro de preços', href: '/atas' }, { label: 'Relatórios' }]}
      />
      <PageHeader
        title="Relatórios das atas"
        description="Relação de atas, itens e saldos, consumo, adesões, procedimentos e contratações, em PDF com código de verificação ou em planilha."
      />
      <Flash
        message={
          p.ok === 'pedido' ? 'Relatório pedido. Ele aparece na lista em alguns segundos.' : null
        }
      />
      {items.some((r) => r.status === 'pendente') ? <ReportRefresh /> : null}
      {exportAllowed ? (
        <div className="mb-6 grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader title="Gerar PDF" />
            <ActionForm
              action={requestRegistrationReport}
              submitLabel="Gerar PDF"
              className="space-y-4 p-5"
            >
              <Filters atas={list} />
            </ActionForm>
          </Card>
          <Card>
            <CardHeader
              title="Baixar planilha (XLSX)"
              description="Gerada na hora, com os mesmos filtros."
            />
            <form method="get" action="/atas/relatorios/planilha" className="space-y-4 p-5">
              <Filters atas={list} />
              <div className="flex justify-end">
                <button type="submit" className={buttonClass('secondary')}>
                  Baixar planilha
                </button>
              </div>
            </form>
          </Card>
        </div>
      ) : (
        <p className="mb-6 text-sm text-fg-muted">
          Gerar relatórios exige a permissão de exportar dados das atas.
        </p>
      )}
      <div className="grid gap-6 lg:grid-cols-3">
        {exportAllowed ? (
          <Card className="lg:col-span-2">
            <CardHeader title="Seus relatórios" />
            {reports?.error ? (
              <Problem error={reports.error} />
            ) : items.length === 0 ? (
              <p className="p-5 text-sm text-fg-muted">Nenhum relatório gerado ainda.</p>
            ) : (
              <ul className="divide-y divide-line text-sm" data-testid="pr-reports">
                {items.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 p-4">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-fg">{r.title}</p>
                      <p className="text-xs text-fg-muted">
                        {PR_REPORT_KINDS[r.kind]} · {formatDateTime(r.createdAt)} · código{' '}
                        {r.verificationCode}
                      </p>
                      {r.statusReason ? (
                        <p className="text-xs text-critical-fg">{r.statusReason}</p>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge tone={CHANGE_REPORT_TONE[r.status]}>
                        {CHANGE_REPORT_STATUS[r.status]}
                      </Badge>
                      {r.status === 'emitido' ? (
                        <a
                          href={`/atas/relatorios/${r.id}/arquivo`}
                          className="text-primary hover:underline"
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
        ) : null}
        <Card>
          <CardHeader
            title="Conferir um relatório"
            description="Pelo código impresso no rodapé do PDF."
          />
          <form method="get" className="flex flex-wrap items-end gap-3 p-5">
            <Field label="Código" htmlFor="codigo">
              <input id="codigo" name="codigo" defaultValue={code ?? ''} className={inputClass} />
            </Field>
            <button type="submit" className={buttonClass('secondary')}>
              Conferir
            </button>
          </form>
          {check?.error ? <Problem error={check.error} /> : null}
          {check?.data ? (
            <p
              role="status"
              className={`mx-5 mb-5 rounded-lg px-3 py-2 text-sm ${check.data.valid ? 'bg-ok-soft text-ok-fg' : 'bg-critical-soft text-critical-fg'}`}
            >
              {check.data.valid && check.data.report
                ? `Relatório válido: ${check.data.report.title}, emitido em ${formatDateTime(check.data.report.issuedAt ?? check.data.report.createdAt)}.`
                : 'Nenhum relatório emitido com este código.'}
            </p>
          ) : null}
        </Card>
      </div>
    </>
  );
}
