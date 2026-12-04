import {
  CHANGE_DOCUMENT_REPORT_KINDS,
  CHANGE_REPORT_KINDS,
  type ChangeReportSummary,
  type ContractList,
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
import { ReportRefresh } from '../../../fiscalizacao/relatorios/report-refresh';
import { requestChangeReport } from './actions';

export const metadata = { title: 'Relatórios das alterações · NexContratos' };

function Filters({ contracts }: { contracts: ContractList['items'] }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <Field label="Relatório *" htmlFor="kind">
        <select id="kind" name="kind" className={inputClass} defaultValue="alteracoes_consolidado">
          {Object.entries(CHANGE_REPORT_KINDS).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Contrato" htmlFor="contractId" hint="Obrigatório no histórico do contrato.">
        <select id="contractId" name="contractId" className={inputClass} defaultValue="">
          <option value="">Todos</option>
          {contracts.map((c) => (
            <option key={c.id} value={c.id}>
              {c.number} · {c.supplier.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="De" htmlFor="periodStart">
        <input id="periodStart" name="periodStart" type="date" className={inputClass} />
      </Field>
      <Field label="Até" htmlFor="periodEnd">
        <input id="periodEnd" name="periodEnd" type="date" className={inputClass} />
      </Field>
    </div>
  );
}

export default async function ChangeReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; codigo?: string }>;
}) {
  const p = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:change:read')) return <Denied />;
  const exportAllowed = can(me, 'contracts:contract:export');
  const code = p.codigo?.trim().toUpperCase().slice(0, 40);
  const [contracts, reports, check] = await Promise.all([
    load(() => api<ContractList>('/v1/contracts?limit=200&ordem=numero')),
    load(() => api<{ items: ChangeReportSummary[] }>('/v1/change-reports?limit=50')),
    code
      ? load(() =>
          api<{ valid: boolean; report: ChangeReportSummary | null }>(
            `/v1/change-reports/verify/${encodeURIComponent(code)}`,
          ),
        )
      : Promise.resolve(null),
  ]);
  const items = reports.data?.items ?? [];
  const list = contracts.data?.items ?? [];
  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Alterações contratuais', href: '/contratos/alteracoes' },
          { label: 'Relatórios' },
        ]}
      />
      <PageHeader
        title="Relatórios das alterações"
        description="Histórico de alterações por contrato e consolidado do órgão, em PDF com código de verificação ou em planilha."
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
              action={requestChangeReport}
              submitLabel="Gerar PDF"
              className="space-y-4 p-5"
            >
              <Filters contracts={list} />
            </ActionForm>
          </Card>
          <Card>
            <CardHeader
              title="Baixar planilha (XLSX)"
              description="Gerada na hora, com os mesmos filtros."
            />
            <form
              method="get"
              action="/contratos/alteracoes/relatorios/planilha"
              className="space-y-4 p-5"
            >
              <Filters contracts={list} />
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
          Gerar relatórios exige a permissão de exportar contratos.
        </p>
      )}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Seus relatórios e minutas" />
          {reports.error ? (
            <Problem error={reports.error} />
          ) : items.length === 0 ? (
            <p className="p-5 text-sm text-fg-muted">Nenhum relatório gerado ainda.</p>
          ) : (
            <ul className="divide-y divide-line text-sm">
              {items.map((r) => (
                <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 p-4">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-fg">{r.title}</p>
                    <p className="text-xs text-fg-muted">
                      {CHANGE_DOCUMENT_REPORT_KINDS[r.kind]} · {formatDateTime(r.createdAt)} ·
                      código {r.verificationCode}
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
                        href={`/contratos/alteracoes/documentos/${r.id}`}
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
        <Card>
          <CardHeader
            title="Conferir um documento"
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
                ? `Documento válido: ${check.data.report.title}, emitido em ${formatDateTime(check.data.report.issuedAt ?? check.data.report.createdAt)}.`
                : 'Nenhum documento emitido com este código.'}
            </p>
          ) : null}
        </Card>
      </div>
    </>
  );
}
