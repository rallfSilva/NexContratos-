import {
  CHANGE_TEMPLATE_KINDS,
  type ChangeDetail,
  type ChangeDocumentTemplate,
  type ChangeReportSummary,
  type ChangeTemplateKind,
  type DocumentDraftPreview,
  type InstrumentDetail,
} from '@nexmind/contracts';
import {
  Badge,
  buttonClass,
  Card,
  CardHeader,
  EmptyState,
  Field,
  inputClass,
  PageHeader,
} from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { CHANGE_REPORT_STATUS, CHANGE_REPORT_TONE, changeLabel } from '@/lib/changes-ui';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { ReportRefresh } from '../../../fiscalizacao/relatorios/report-refresh';
import { isUuid } from '../../../fiscalizacao/contract-picker';
import { requestDraft } from '../actions';
import { DraftRequestForm } from './draft-form';

export const metadata = { title: 'Minuta · Alterações contratuais · NexContratos' };

const enc = encodeURIComponent;

/** Tipos de documento de um pedido; o do instrumento vem do próprio instrumento. */
const CHANGE_DOC_KINDS = Object.fromEntries(
  Object.entries(CHANGE_TEMPLATE_KINDS).filter(([k]) => k !== 'termo_aditivo' && k !== 'apostila'),
) as Record<string, string>;

export default async function DraftPage({
  searchParams,
}: {
  searchParams: Promise<{
    pedido?: string;
    instrumento?: string;
    tipo?: string;
    modelo?: string;
    ok?: string;
  }>;
}) {
  const p = await searchParams;
  const instrumentId = isUuid(p.instrumento) ? p.instrumento : undefined;
  const changeId = !instrumentId && isUuid(p.pedido) ? p.pedido : undefined;
  if (!instrumentId && !changeId) {
    return <EmptyState title="Escolha um pedido ou instrumento para preparar a minuta." />;
  }

  let contractId: string;
  let title: string;
  let back: string;
  let kind: ChangeTemplateKind | undefined;
  if (instrumentId) {
    const r = await load(() => api<InstrumentDetail>(`/v1/instruments/${enc(instrumentId)}`));
    if (r.error) return <Problem error={r.error} />;
    contractId = r.data.contractId;
    title = `${r.data.label} do contrato ${r.data.contractNumber}`;
    back = `/contratos/instrumentos/${r.data.id}`;
    kind = r.data.kind === 'apostila' ? 'apostila' : 'termo_aditivo';
  } else {
    const r = await load(() => api<ChangeDetail>(`/v1/contract-changes/${enc(changeId!)}`));
    if (r.error) return <Problem error={r.error} />;
    contractId = r.data.contract.id;
    title = `Pedido ${changeLabel(r.data)} do contrato ${r.data.contract.number}`;
    back = `/contratos/alteracoes/${r.data.id}`;
    kind = p.tipo && p.tipo in CHANGE_DOC_KINDS ? (p.tipo as ChangeTemplateKind) : 'decisao';
  }

  const [templates, reports] = await Promise.all([
    load(() =>
      api<{ items: ChangeDocumentTemplate[] }>(`/v1/change-document-templates?kind=${kind}`),
    ),
    load(() =>
      api<{ items: ChangeReportSummary[] }>(
        `/v1/change-reports?kind=minuta_documento&contractId=${enc(contractId)}&limit=20`,
      ),
    ),
  ]);
  const active = (templates.data?.items ?? []).filter((t) => t.active);
  const templateId =
    p.modelo && active.some((t) => t.id === p.modelo)
      ? p.modelo
      : (active.find((t) => t.isDefault)?.id ?? active[0]?.id);
  const preview = templateId
    ? await load(() =>
        api<DocumentDraftPreview>(
          instrumentId
            ? `/v1/instruments/${enc(instrumentId)}/draft/preview`
            : `/v1/contract-changes/${enc(changeId!)}/draft/preview`,
          {
            method: 'POST',
            body: JSON.stringify({ templateId, ...(changeId ? { kind } : {}) }),
          },
        ),
      )
    : null;
  const items = reports.data?.items ?? [];
  const pending = items.some((r) => r.status === 'pendente');

  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Gestão contratual' },
          { label: 'Alterações contratuais', href: '/contratos/alteracoes' },
          { label: 'Minuta' },
        ]}
      />
      <PageHeader
        title={`Minuta: ${CHANGE_TEMPLATE_KINDS[kind]}`}
        description={title}
        action={
          <Link href={back} className={buttonClass('ghost')}>
            Voltar
          </Link>
        }
      />
      <Flash
        message={
          p.ok === 'pedida'
            ? 'PDF da minuta pedido. Ele aparece na lista ao lado em alguns segundos.'
            : null
        }
      />
      {pending ? <ReportRefresh /> : null}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <form method="get" className="flex flex-wrap items-end gap-3">
            {instrumentId ? (
              <input type="hidden" name="instrumento" value={instrumentId} />
            ) : (
              <>
                <input type="hidden" name="pedido" value={changeId} />
                <Field label="Documento" htmlFor="tipo">
                  <select id="tipo" name="tipo" defaultValue={kind} className={inputClass}>
                    {Object.entries(CHANGE_DOC_KINDS).map(([k, l]) => (
                      <option key={k} value={k}>
                        {l}
                      </option>
                    ))}
                  </select>
                </Field>
              </>
            )}
            {active.length > 1 ? (
              <Field label="Modelo" htmlFor="modelo">
                <select id="modelo" name="modelo" defaultValue={templateId} className={inputClass}>
                  {active.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                      {t.isDefault ? ' (padrão)' : ''}
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}
            <button type="submit" className={buttonClass('secondary')}>
              Ver prévia
            </button>
          </form>
          {templates.error ? <Problem error={templates.error} /> : null}
          {!templateId ? (
            <EmptyState
              title="Nenhum modelo ativo para este documento"
              description="Cadastre um modelo em Configurações das alterações."
            />
          ) : preview?.error ? (
            <Problem error={preview.error} />
          ) : preview ? (
            <Card>
              <CardHeader
                title="Prévia"
                description={`Modelo "${preview.data.template.name}", versão ${preview.data.template.version}. O PDF sai com a marca MINUTA.`}
                action={
                  <DraftRequestForm
                    action={requestDraft}
                    hidden={{
                      target: instrumentId ? 'instrumento' : 'pedido',
                      id: (instrumentId ?? changeId)!,
                      templateId: templateId,
                      kind: changeId ? kind : '',
                    }}
                  />
                }
              />
              {preview.data.missing.length ? (
                <div
                  role="status"
                  className="mx-5 mt-4 rounded-lg border border-warn-line bg-warn-soft px-3 py-2 text-sm text-warn-fg"
                >
                  Campos sem valor (aparecem destacados): {preview.data.missing.join(', ')}.
                </div>
              ) : null}
              <iframe
                title="Prévia da minuta"
                sandbox=""
                srcDoc={preview.data.html}
                className="m-5 h-[70vh] w-[calc(100%-2.5rem)] rounded-lg border border-line bg-white"
              />
            </Card>
          ) : null}
        </div>
        <Card>
          <CardHeader title="Minutas geradas" description="Suas minutas deste contrato." />
          {items.length === 0 ? (
            <p className="p-5 text-sm text-fg-muted">Nenhuma minuta gerada ainda.</p>
          ) : (
            <ul className="divide-y divide-line text-sm">
              {items.map((r) => (
                <li key={r.id} className="space-y-1 p-4">
                  <p className="font-medium text-fg">{r.title}</p>
                  <p className="text-xs text-fg-muted">
                    {formatDateTime(r.createdAt)} · código {r.verificationCode}
                  </p>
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
                    {r.statusReason ? (
                      <span className="text-xs text-critical-fg">{r.statusReason}</span>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
