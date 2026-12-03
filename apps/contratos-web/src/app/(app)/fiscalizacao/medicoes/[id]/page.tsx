import { MEASUREMENT_STATUS, type MeasurementDetail } from '@nexmind/contracts';
import { Badge, buttonClass, Card, CardHeader, EmptyState, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { DetailItem } from '@/components/detail-item';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { ReasonAction } from '@/components/reason-action';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { MEASUREMENT_STATUS_TONE, formatWhen } from '@/lib/inspection-ui';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { addEvidence } from '../../actions';
import { EvidenceList } from '../../evidence-list';
import { EvidenceUpload } from '../../evidence-upload';
import { HistoryList } from '../../history-list';
import { measurementStep } from '../actions';
import { DecideMeasurementDialog, RegisterMeasurementDialog } from '../measurement-dialogs';

export const metadata = { title: 'Medição · Fiscalização · NexContratos' };

const OK: Record<string, string> = {
  criada: 'Medição salva em elaboração. Registre quando estiver pronta.',
  salva: 'Alterações salvas.',
  registrada: 'Medição registrada. Aguarda o ateste do gestor.',
  atestada: 'Medição atestada.',
  devolvida: 'Medição devolvida para correção.',
  cancelada: 'Medição cancelada.',
  evidencia: 'Evidência enviada.',
  'evidencia-cancelada': 'Evidência cancelada.',
};

const num = (s: string) => Number(s).toLocaleString('pt-BR', { maximumFractionDigits: 4 });

export default async function MeasurementPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string }>;
}) {
  const [{ id }, { ok }] = await Promise.all([params, searchParams]);
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<MeasurementDetail>(`/v1/measurements/${encodeURIComponent(id)}`)),
  ]);
  if (result.error) return <Problem error={result.error} />;
  const m = result.data;
  const designated = m.myDesignationRoles.length > 0;
  const editable = m.status === 'rascunho' || m.status === 'devolvida';
  const create = can(me, 'contracts:measurement:create') && designated;
  const attest = can(me, 'contracts:measurement:attest') && designated;
  const evidenceManage = can(me, 'contracts:inspection:evidence_manage') && designated && editable;
  const back = `/fiscalizacao/medicoes/${m.id}`;
  const exceeding = m.items.filter((i) => i.exceedsContracted).length;

  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Fiscalização', href: '/fiscalizacao' },
          { label: 'Medições', href: '/fiscalizacao/medicoes' },
          { label: `${m.number}/${m.year}` },
        ]}
      />
      <PageHeader
        title={`Medição ${m.number}/${m.year}`}
        description={`Contrato ${m.contract.number} · ${m.contract.supplierName} · ${formatDate(m.periodStart)} a ${formatDate(m.periodEnd)}`}
        action={
          (create && editable) || (attest && m.status === 'registrada') ? (
            <div className="flex flex-wrap gap-2">
              {create && editable ? (
                <>
                  <RegisterMeasurementDialog action={measurementStep} id={m.id} />
                  <Link href={`${back}/editar`} className={buttonClass('secondary')}>
                    Editar
                  </Link>
                  <ReasonAction
                    action={measurementStep}
                    fields={{ id: m.id, op: 'cancel' }}
                    label="Cancelar"
                    variant="ghost"
                    title="Cancelar a medição"
                    description="A medição fica cancelada com o motivo informado."
                    confirmLabel="Cancelar medição"
                  />
                </>
              ) : null}
              {attest && m.status === 'registrada' ? (
                <DecideMeasurementDialog action={measurementStep} id={m.id} />
              ) : null}
            </div>
          ) : null
        }
      />
      <Flash message={ok ? (OK[ok] ?? null) : null} />
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <Badge tone={MEASUREMENT_STATUS_TONE[m.status] ?? 'neutral'}>
          {MEASUREMENT_STATUS[m.status]}
        </Badge>
        {exceeding ? <Badge tone="critical">{exceeding} item(ns) acima do contratado</Badge> : null}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader
              title="Itens medidos"
              description="Aceito e recusado conferidos pelo fiscal. O saldo do contrato só muda na liquidação."
            />
            {m.items.length === 0 ? (
              <EmptyState title="Nenhum item medido" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-fg-muted">
                    <tr className="border-b border-line">
                      <th className="p-3 font-medium">Item</th>
                      <th className="p-3 text-right font-medium">Informada</th>
                      <th className="p-3 text-right font-medium">Aceita</th>
                      <th className="p-3 text-right font-medium">Recusada</th>
                    </tr>
                  </thead>
                  <tbody>
                    {m.items.map((i) => (
                      <tr key={i.id} className="border-b border-line align-top">
                        <td className="p-3">
                          <p className="text-fg">{i.description}</p>
                          {i.contractItem ? (
                            <p className="text-xs text-fg-muted">
                              Contratado {num(i.contractItem.contractedQuantity)}{' '}
                              {i.contractItem.unit} · já aceito em outras medições{' '}
                              {num(i.contractItem.previouslyAccepted)}
                            </p>
                          ) : (
                            <p className="text-xs text-fg-muted">Fora do contrato</p>
                          )}
                          {i.exceedsContracted ? (
                            <p className="text-xs font-medium text-critical">
                              O aceito passa do contratado
                            </p>
                          ) : null}
                          {i.notes ? <p className="text-xs text-fg-muted">{i.notes}</p> : null}
                        </td>
                        <td className="p-3 text-right tabular-nums">
                          {num(i.reportedQuantity)} {i.unit ?? ''}
                        </td>
                        <td className="p-3 text-right tabular-nums">{num(i.acceptedQuantity)}</td>
                        <td className="p-3 text-right tabular-nums">{num(i.rejectedQuantity)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {m.technicalOpinion || m.decisionOpinion || m.notes || m.pendingIssues ? (
            <Card>
              <CardHeader title="Manifestações" />
              <dl className="grid gap-4 p-5 text-sm">
                {m.technicalOpinion ? (
                  <DetailItem
                    label={`Manifestação técnica${m.registeredBy ? ` (${m.registeredBy})` : ''}`}
                    value={m.technicalOpinion}
                  />
                ) : null}
                {m.decisionOpinion ? (
                  <DetailItem
                    label={`Manifestação do gestor${m.decidedBy ? ` (${m.decidedBy})` : ''}`}
                    value={m.decisionOpinion}
                  />
                ) : null}
                {m.notes ? <DetailItem label="Observações" value={m.notes} /> : null}
                {m.pendingIssues ? <DetailItem label="Pendências" value={m.pendingIssues} /> : null}
                {m.statusReason ? <DetailItem label="Motivo" value={m.statusReason} /> : null}
              </dl>
            </Card>
          ) : null}

          <Card id="evidencias">
            <CardHeader title="Evidências" />
            {evidenceManage ? (
              <div className="border-b border-line p-5">
                <EvidenceUpload
                  action={addEvidence}
                  target="measurements"
                  targetId={m.id}
                  back={back}
                />
              </div>
            ) : null}
            <EvidenceList evidences={m.evidences} back={back} canCancel={evidenceManage} />
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Dados" />
            <dl className="grid gap-4 p-5 text-sm">
              <DetailItem
                label="Período"
                value={`${formatDate(m.periodStart)} a ${formatDate(m.periodEnd)}`}
              />
              {m.inspection ? (
                <DetailItem
                  label="Inspeção"
                  value={
                    <Link
                      href={`/fiscalizacao/inspecoes/${m.inspection.id}`}
                      className="text-primary hover:underline"
                    >
                      {m.inspection.number}/{m.inspection.year}
                    </Link>
                  }
                />
              ) : null}
              {m.registeredAt ? (
                <DetailItem label="Registrada" value={formatWhen(m.registeredAt)} />
              ) : null}
              {m.decidedAt ? <DetailItem label="Decidida" value={formatWhen(m.decidedAt)} /> : null}
            </dl>
          </Card>
          <HistoryList entries={m.history} labels={MEASUREMENT_STATUS} createdLabel="Criada" />
        </div>
      </div>
    </>
  );
}
