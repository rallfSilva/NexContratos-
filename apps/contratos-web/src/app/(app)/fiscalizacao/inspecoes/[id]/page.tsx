import {
  CONFORMITY_VALUES,
  INSPECTION_KINDS,
  INSPECTION_RESULTS,
  INSPECTION_STATUS,
  type InspectionDetail,
  type OccurrenceSummary,
} from '@nexmind/contracts';
import { Badge, buttonClass, Card, CardHeader, PageHeader } from '@nexmind/ui';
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
  completeInspection,
  inspectionStep,
  rescheduleInspection,
  updateInspectionNotes,
} from '../../actions';
import { AnswerForm, CompleteDialog, NotesDialog, RescheduleDialog } from './field-forms';
import { EvidenceList } from '../../evidence-list';
import { EvidenceUpload } from '../../evidence-upload';
import { createAction } from '../../providencias/actions';
import { NewActionDialog } from '../../record-dialogs';
import { OccurrenceList } from '../../record-lists';
import { ReportsCard } from '../../relatorios/reports-card';
import { contractTeam } from '../../team';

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
  const occurrences = await load(() =>
    api<{ items: OccurrenceSummary[] }>(`/v1/occurrences?inspectionId=${encodeURIComponent(i.id)}`),
  );

  const designated = i.myDesignationRoles.length > 0;
  const perform = can(me, 'contracts:inspection:perform') && designated;
  const manageEvidence = can(me, 'contracts:inspection:evidence_manage') && designated;
  const open = i.status === 'agendada' || i.status === 'em_andamento';
  const registerOccurrence =
    can(me, 'contracts:occurrence:create') && designated && i.status !== 'cancelada';
  const newAction =
    can(me, 'contracts:corrective_action:manage') && designated && i.status !== 'cancelada';
  const team = newAction ? await load(() => contractTeam(i.contract.id)) : null;
  const teamOptions = Object.fromEntries(
    (team?.data?.team ?? []).map((t) => [t.membershipId, t.label]),
  );
  const running = i.status === 'em_andamento';
  const items = i.checklist?.items ?? [];
  const answered = items.filter((q) => q.response).length;
  const missing = items.filter((q) => q.required && !q.response).length;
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
                  target="inspections"
                  targetId={i.id}
                  back={`/fiscalizacao/inspecoes/${i.id}`}
                  items={items
                    .filter((q) => q.response)
                    .map((q) => ({ id: q.id, label: `${q.position}. ${q.question}` }))}
                />
              </div>
            ) : null}
            <EvidenceList
              evidences={i.evidences}
              back={`/fiscalizacao/inspecoes/${i.id}`}
              canCancel={manageEvidence && open}
              questionOf={(qid) => items.find((q) => q.id === qid)?.position}
            />
          </Card>

          <Card id="ocorrencias">
            <CardHeader
              title="Ocorrências"
              description="Fatos registrados a partir desta inspeção."
              action={
                registerOccurrence || newAction ? (
                  <div className="flex flex-wrap gap-2">
                    {newAction ? (
                      <NewActionDialog
                        action={createAction}
                        origin="inspections"
                        originId={i.id}
                        team={teamOptions}
                      />
                    ) : null}
                    {registerOccurrence ? (
                      <Link
                        href={`/fiscalizacao/ocorrencias/nova?inspecao=${i.id}`}
                        className={buttonClass('secondary')}
                      >
                        Registrar ocorrência
                      </Link>
                    ) : null}
                  </div>
                ) : null
              }
            />
            {occurrences.error ? (
              <p className="p-5 text-sm text-fg-muted">Não foi possível carregar as ocorrências.</p>
            ) : (
              <OccurrenceList
                items={occurrences.data.items}
                empty="Nenhuma ocorrência registrada"
              />
            )}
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

          <ReportsCard
            filter={{ inspectionId: i.id }}
            newHref={`/fiscalizacao/relatorios/novo?inspecao=${i.id}`}
            canIssue={can(me, 'contracts:inspection_report:issue')}
          />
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
