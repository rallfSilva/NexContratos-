import {
  CONFORMITY_VALUES,
  EVIDENCE_STATUS,
  FILE_STATUS,
  INSPECTION_KINDS,
  INSPECTION_RESULTS,
  INSPECTION_STATUS,
  type EvidenceSummary,
  type InspectionDetail,
} from '@nexmind/contracts';
import { Badge, Card, CardHeader, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { DetailItem } from '@/components/detail-item';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { ReasonAction } from '@/components/reason-action';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import {
  CONFORMITY_TONE,
  INSPECTION_RESULT_TONE,
  INSPECTION_STATUS_TONE,
  formatWhen,
  toLocalInput,
} from '@/lib/inspection-ui';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import {
  addEvidence,
  answerItem,
  cancelEvidence,
  completeInspection,
  inspectionStep,
  rescheduleInspection,
  updateInspectionNotes,
} from '../../actions';
import {
  AnswerForm,
  CompleteDialog,
  EvidenceUpload,
  NotesDialog,
  RescheduleDialog,
} from './field-forms';

export const metadata = { title: 'Inspeção · Fiscalização · NexContratos' };

const OK: Record<string, string> = {
  agendada: 'Inspeção agendada.',
  reagendada: 'Inspeção reagendada.',
  iniciada: 'Inspeção iniciada. Responda o roteiro e anexe as evidências.',
  cancelada: 'Inspeção cancelada.',
  concluida: 'Inspeção concluída.',
  anotacoes: 'Anotações salvas.',
  evidencia: 'Evidência enviada.',
  'evidencia-cancelada': 'Evidência cancelada.',
};

const PREVIEW = new Set(['image/jpeg', 'image/png', 'image/webp']);

export default async function InspectionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string }>;
}) {
  const [{ id }, { ok }] = await Promise.all([params, searchParams]);
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<InspectionDetail>(`/v1/inspections/${encodeURIComponent(id)}`)),
  ]);
  if (result.error) return <Problem error={result.error} />;
  const i = result.data;

  const designated = i.myDesignationRoles.length > 0;
  const perform = can(me, 'contracts:inspection:perform') && designated;
  const manageEvidence = can(me, 'contracts:inspection:evidence_manage') && designated;
  const open = i.status === 'agendada' || i.status === 'em_andamento';
  const running = i.status === 'em_andamento';
  const items = i.checklist?.items ?? [];
  const answered = items.filter((q) => q.response).length;
  const missing = items.filter((q) => q.required && !q.response).length;
  const activeEvidences = i.evidences.filter((e) => e.status === 'ativa');
  const sections = new Map<string, typeof items>();
  for (const q of items) {
    const key = q.section ?? '';
    sections.set(key, [...(sections.get(key) ?? []), q]);
  }

  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Fiscalização', href: '/fiscalizacao' },
          { label: 'Inspeções', href: '/fiscalizacao/inspecoes' },
          { label: `${i.number}/${i.year}` },
        ]}
      />
      <PageHeader
        title={`Inspeção ${i.number}/${i.year}`}
        description={`${INSPECTION_KINDS[i.kind]} · contrato ${i.contract.number} · ${i.contract.supplierName}`}
        action={
          perform && open ? (
            <div className="flex flex-wrap gap-2">
              {i.status === 'agendada' ? (
                <>
                  <ReasonAction
                    action={inspectionStep}
                    fields={{ id: i.id, op: 'start' }}
                    label="Iniciar"
                    variant="primary"
                    title="Iniciar a inspeção"
                    description="Registra o início agora. Depois disso, as respostas do roteiro podem ser gravadas."
                    confirmLabel="Iniciar"
                    needsReason={false}
                  />
                  <RescheduleDialog
                    action={rescheduleInspection}
                    inspectionId={i.id}
                    start={toLocalInput(i.scheduledStart)}
                    end={toLocalInput(i.scheduledEnd)}
                  />
                </>
              ) : (
                <CompleteDialog
                  action={completeInspection}
                  inspectionId={i.id}
                  observations={i.observations}
                  pendingIssues={i.pendingIssues}
                />
              )}
              <ReasonAction
                action={inspectionStep}
                fields={{ id: i.id, op: 'cancel' }}
                label="Cancelar"
                variant="ghost"
                title="Cancelar a inspeção"
                description="A inspeção fica cancelada com o motivo informado e não pode ser retomada."
                confirmLabel="Cancelar inspeção"
              />
            </div>
          ) : null
        }
      />
      <Flash message={ok ? (OK[ok] ?? null) : null} />

      <div className="mb-6 flex flex-wrap items-center gap-2">
        <Badge tone={INSPECTION_STATUS_TONE[i.status]}>{INSPECTION_STATUS[i.status]}</Badge>
        {i.overdue ? <Badge tone="critical">Atrasada</Badge> : null}
        {i.result ? (
          <Badge tone={INSPECTION_RESULT_TONE[i.result]}>{INSPECTION_RESULTS[i.result]}</Badge>
        ) : null}
        {i.checklist ? (
          <span className="text-sm text-fg-muted">
            Roteiro: {answered} de {items.length} respondidas
            {missing ? ` · ${missing} obrigatória(s) pendente(s)` : ''}
          </span>
        ) : null}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {i.checklist ? (
            <Card>
              <CardHeader
                title={`Roteiro: ${i.checklist.templateName}`}
                description={
                  running
                    ? 'Responda cada pergunta e salve. Não conformidades sugerem registrar ocorrência.'
                    : i.status === 'agendada'
                      ? 'As respostas ficam liberadas depois de iniciar a inspeção.'
                      : `Versão ${i.checklist.versionNumber}`
                }
              />
              {[...sections.entries()].map(([section, qs]) => (
                <section key={section || 'geral'} aria-label={section || 'Perguntas'}>
                  {section ? (
                    <h3 className="border-b border-line bg-hover/30 px-5 py-2 text-sm font-semibold text-heading">
                      {section}
                    </h3>
                  ) : null}
                  <ol className="divide-y divide-line">
                    {qs.map((q) => (
                      <li key={q.id} id={`pergunta-${q.id}`} className="space-y-2 p-5">
                        <p className="font-medium text-fg">
                          {q.position}. {q.question}
                          {q.required ? <span className="text-critical-fg"> *</span> : null}
                        </p>
                        {q.criterion ? (
                          <p className="text-sm text-fg-muted">Critério: {q.criterion}</p>
                        ) : null}
                        {q.evidenceOnNonConformity ? (
                          <p className="text-xs text-fg-subtle">
                            Não conformidade exige evidência vinculada a esta pergunta.
                          </p>
                        ) : null}
                        {perform && running ? (
                          <AnswerForm
                            action={answerItem}
                            inspectionId={i.id}
                            item={q}
                            disabled={false}
                          />
                        ) : q.response ? (
                          <p className="text-sm">
                            {q.response.conformity ? (
                              <Badge tone={CONFORMITY_TONE[q.response.conformity] ?? 'neutral'}>
                                {CONFORMITY_VALUES[q.response.conformity]}
                              </Badge>
                            ) : (
                              <span>
                                {q.response.booleanValue === null
                                  ? (q.response.textValue ??
                                    q.response.numberValue ??
                                    q.response.dateValue ??
                                    '—')
                                  : q.response.booleanValue
                                    ? 'Sim'
                                    : 'Não'}
                              </span>
                            )}
                            {q.response.observation ? (
                              <span className="mt-1 block text-fg-muted">
                                {q.response.observation}
                              </span>
                            ) : null}
                          </p>
                        ) : (
                          <p className="text-sm text-fg-subtle">Sem resposta.</p>
                        )}
                      </li>
                    ))}
                  </ol>
                </section>
              ))}
            </Card>
          ) : null}

          <Card id="evidencias">
            <CardHeader
              title="Evidências"
              description="Fotos e documentos com o hash de integridade do arquivo recebido."
            />
            {manageEvidence && open ? (
              <div className="border-b border-line p-5">
                <EvidenceUpload
                  action={addEvidence}
                  inspectionId={i.id}
                  items={items
                    .filter((q) => q.response)
                    .map((q) => ({ id: q.id, label: `${q.position}. ${q.question}` }))}
                />
              </div>
            ) : null}
            {i.evidences.length === 0 ? (
              <p className="p-5 text-sm text-fg-muted">Nenhuma evidência anexada.</p>
            ) : (
              <ul className="grid gap-4 p-5 sm:grid-cols-2">
                {i.evidences.map((e) => (
                  <EvidenceCard
                    key={e.id}
                    e={e}
                    inspectionId={i.id}
                    question={items.find((q) => q.id === e.checklistItemId)?.position}
                    canCancel={manageEvidence && open && e.status === 'ativa'}
                  />
                ))}
              </ul>
            )}
            {activeEvidences.length !== i.evidences.length ? (
              <p className="border-t border-line px-5 py-3 text-xs text-fg-muted">
                Evidências canceladas continuam listadas para o histórico.
              </p>
            ) : null}
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Dados" />
            <dl className="grid gap-4 p-5">
              <DetailItem label="Objetivo" value={i.objective} />
              <DetailItem label="Agendada para" value={formatWhen(i.scheduledStart)} />
              {i.scheduledEnd ? (
                <DetailItem label="Fim previsto" value={formatWhen(i.scheduledEnd)} />
              ) : null}
              <DetailItem label="Local" value={i.location ?? '—'} />
              <DetailItem label="Responsável" value={i.responsible.name} />
              {i.startedAt ? (
                <DetailItem label="Iniciada em" value={formatWhen(i.startedAt)} />
              ) : null}
              {i.completedAt ? (
                <DetailItem label="Concluída em" value={formatWhen(i.completedAt)} />
              ) : null}
              {i.statusReason ? <DetailItem label="Motivo" value={i.statusReason} /> : null}
              {i.description ? <DetailItem label="Orientações" value={i.description} /> : null}
              <DetailItem
                label="Contrato"
                value={
                  <Link
                    href={`/contratos/${i.contract.id}`}
                    className="text-primary hover:underline"
                  >
                    {i.contract.number}
                  </Link>
                }
              />
              {i.participants.length ? (
                <DetailItem
                  label="Participantes"
                  value={i.participants
                    .map((p) => (p.role ? `${p.name} (${p.role})` : p.name))
                    .join(', ')}
                />
              ) : null}
            </dl>
          </Card>

          <Card id="anotacoes">
            <CardHeader
              title="Anotações"
              action={
                perform && open ? (
                  <NotesDialog
                    action={updateInspectionNotes}
                    inspectionId={i.id}
                    observations={i.observations}
                    pendingIssues={i.pendingIssues}
                  />
                ) : null
              }
            />
            <dl className="grid gap-4 p-5">
              <DetailItem label="Observações" value={i.observations ?? '—'} />
              <DetailItem label="Pendências" value={i.pendingIssues ?? '—'} />
            </dl>
          </Card>

          <Card>
            <CardHeader title="Histórico" />
            <ol className="space-y-3 p-5 text-sm">
              {i.history.map((h) => (
                <li key={h.id}>
                  <p className="text-fg">
                    {h.action === 'created'
                      ? 'Agendada'
                      : h.toStatus && h.fromStatus !== h.toStatus
                        ? (INSPECTION_STATUS[h.toStatus as keyof typeof INSPECTION_STATUS] ??
                          h.toStatus)
                        : 'Dados alterados'}
                  </p>
                  <p className="text-xs text-fg-muted">
                    {formatDateTime(h.occurredAt)} · {h.actor ?? 'sistema'}
                    {h.reason ? ` · ${h.reason}` : ''}
                  </p>
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
    </>
  );
}

function EvidenceCard({
  e,
  inspectionId,
  question,
  canCancel,
}: {
  e: EvidenceSummary;
  inspectionId: string;
  question: number | undefined;
  canCancel: boolean;
}) {
  const href = `/fiscalizacao/evidencias/${e.id}/arquivo`;
  const preview =
    e.file.status === 'stored' && e.status === 'ativa' && PREVIEW.has(e.file.mimeType);
  return (
    <li
      className={`rounded-lg border border-line p-3 ${e.status === 'cancelada' ? 'opacity-60' : ''}`}
    >
      {preview ? (
        // eslint-disable-next-line @next/next/no-img-element -- arquivo privado servido pelo proxy autenticado
        <img
          src={href}
          alt={e.description ?? e.file.name}
          loading="lazy"
          className="mb-2 h-40 w-full rounded-md bg-hover/30 object-contain"
        />
      ) : null}
      <p className="text-sm font-medium text-fg">
        {e.file.status === 'stored' && e.status === 'ativa' ? (
          <a href={href} className="text-primary hover:underline">
            {e.file.name}
          </a>
        ) : (
          e.file.name
        )}
      </p>
      {e.description ? <p className="text-sm text-fg-muted">{e.description}</p> : null}
      <p className="mt-1 text-xs text-fg-muted">
        {formatDateTime(e.createdAt)} · {e.createdBy}
        {question ? ` · pergunta ${question}` : ''}
        {e.location
          ? ` · local ${e.location.latitude.toFixed(5)}, ${e.location.longitude.toFixed(5)}`
          : ''}
      </p>
      <p
        className="mt-1 break-all font-mono text-[11px] text-fg-subtle"
        title="SHA-256 do arquivo recebido"
      >
        SHA-256 {e.receivedSha256}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {e.status === 'cancelada' ? (
          <Badge tone="neutral">{EVIDENCE_STATUS.cancelada}</Badge>
        ) : e.file.status !== 'stored' ? (
          <Badge tone={e.file.status === 'rejected' ? 'critical' : 'info'}>
            {FILE_STATUS[e.file.status]}
          </Badge>
        ) : null}
        {canCancel ? (
          <ReasonAction
            action={cancelEvidence}
            fields={{ id: e.id, inspectionId }}
            label="Cancelar"
            variant="ghost"
            title="Cancelar evidência"
            description="A evidência continua no histórico, marcada como cancelada."
            confirmLabel="Cancelar evidência"
          />
        ) : null}
      </div>
    </li>
  );
}
