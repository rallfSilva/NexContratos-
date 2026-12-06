import {
  WORKFLOW_EVENT_TYPES,
  WORKFLOW_INSTANCE_STATUSES,
  WORKFLOW_OUTCOMES,
  WORKFLOW_TASK_STATUSES,
  type WorkflowInstanceDetail,
  type WorkflowTask,
} from '@nexmind/contracts';
import { Badge, Card, CardHeader, EmptyState, Field, inputClass, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { Flash } from '@/components/flash';
import { Denied, Problem } from '@/components/problem';
import { ReasonAction } from '@/components/reason-action';
import { api } from '@/lib/api';
import { type AssigneeOptions, assigneeOptions } from '@/lib/assignees';
import { formatDay } from '@/lib/contracts-ui';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { INSTANCE_TONE, TASK_TONE } from '@/lib/workflows-ui';
import {
  cancelInstance,
  claimWorkflowTask,
  complementInstance,
  decideTask,
  extendTask,
  forwardTask,
  resumeInstance,
  suspendInstance,
} from '../actions';

export const metadata = { title: 'Processo · NexContratos' };

const DONE: Record<string, string> = {
  iniciado: 'Processo iniciado.',
  decidida: 'Decisão registrada.',
  claim: 'Tarefa assumida.',
  release: 'Tarefa liberada.',
  prorrogada: 'Prazo prorrogado.',
  encaminhada: 'Tarefa encaminhada.',
  complementado: 'Complementação enviada.',
  suspenso: 'Processo suspenso.',
  retomado: 'Processo retomado.',
  cancelado: 'Processo cancelado.',
};

const OPEN = ['pendente', 'em_andamento', 'aguardando_complementacao'];

/** Detalhe do processo do fluxo genérico (fase 10, tela 10: detalhe da tarefa). */
export default async function InstancePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string }>;
}) {
  const { id } = await params;
  const { ok } = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:workflow:read')) return <Denied />;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return <EmptyState title="Processo não encontrado" />;
  const res = await load(() => api<WorkflowInstanceDetail>(`/v1/workflow-instances/${id}`));
  if (res.error) return <Problem error={res.error} />;
  const w = res.data;
  const openTasks = w.tasks.filter((t) => OPEN.includes(t.status));
  const canAssign = can(me, 'contracts:workflow:assign');
  const options = canAssign && openTasks.length ? await assigneeOptions() : null;
  const running = ['em_andamento', 'aguardando_complementacao'].includes(w.status);
  return (
    <>
      <Breadcrumb items={[{ label: 'Fluxos de trabalho', href: '/fluxos' }, { label: w.number }]} />
      <PageHeader
        title={`${w.number} · ${w.title}`}
        description={`${w.definition.name} (versão ${w.definition.version}) · iniciado por ${w.startedBy.name} em ${formatDateTime(w.startedAt)}`}
        action={
          <div className="flex flex-wrap gap-2">
            {running && can(me, 'contracts:workflow:cancel') ? (
              <ReasonAction
                action={suspendInstance}
                fields={{ id: w.id }}
                label="Suspender"
                title="Suspender o processo"
                description="Os prazos param até a retomada."
                confirmLabel="Suspender"
              />
            ) : null}
            {w.status === 'suspensa' && can(me, 'contracts:workflow:cancel') ? (
              <ReasonAction
                action={resumeInstance}
                fields={{ id: w.id }}
                label="Retomar"
                title="Retomar o processo"
                description="As tarefas abertas voltam a contar prazo."
                confirmLabel="Retomar"
              />
            ) : null}
            {(running || w.status === 'suspensa') && can(me, 'contracts:workflow:cancel') ? (
              <ReasonAction
                action={cancelInstance}
                fields={{ id: w.id }}
                label="Cancelar"
                title="Cancelar o processo"
                description="O processo é encerrado sem decisão. O histórico fica guardado."
                confirmLabel="Cancelar processo"
                variant="danger"
              />
            ) : null}
          </div>
        }
      />
      <Flash message={ok ? (DONE[ok] ?? null) : null} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Badge tone={INSTANCE_TONE[w.status]}>{WORKFLOW_INSTANCE_STATUSES[w.status]}</Badge>
        {w.dueOn ? <Badge tone="neutral">Prazo {formatDay(w.dueOn)}</Badge> : null}
        {w.document ? (
          <Link
            href={`/documentos/${w.document.id}`}
            className="text-sm text-primary hover:underline"
          >
            Documento {w.document.protocol}: {w.document.title}
          </Link>
        ) : null}
        {w.processNumber ? (
          <span className="text-sm text-fg-muted">Processo nº {w.processNumber}</span>
        ) : null}
      </div>
      {w.statusReason ? (
        <p className="mb-4 text-sm text-fg-muted">Motivo: {w.statusReason}</p>
      ) : null}

      <ol
        className="mb-6 flex flex-wrap gap-2"
        aria-label="Etapas do processo"
        data-testid="workflow-stages"
      >
        {w.stages.map((s, i) => (
          <li
            key={s.code}
            aria-current={s.current ? 'step' : undefined}
            className={`rounded-full border px-3 py-1 text-sm ${
              s.current
                ? 'border-primary bg-primary text-primary-fg'
                : s.skipped
                  ? 'border-line text-fg-subtle line-through'
                  : 'border-line text-fg-muted'
            }`}
          >
            {i + 1}. {s.name}
            {s.skipped ? ' (dispensada)' : ''}
          </li>
        ))}
      </ol>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {openTasks.map((t) => (
            <TaskCard key={t.id} w={w} t={t} options={options} canAssign={canAssign} />
          ))}
          {w.status === 'aguardando_complementacao' ? (
            <Card>
              <CardHeader
                title="Enviar complementação"
                description="Responda ao pedido de complementação para o processo seguir."
              />
              <ActionForm
                action={complementInstance}
                hidden={{ id: w.id }}
                submitLabel="Enviar complementação"
                className="space-y-4 p-5"
              >
                <Field label="Complementação" htmlFor="note">
                  <textarea id="note" name="note" rows={3} className={inputClass} />
                </Field>
              </ActionForm>
            </Card>
          ) : null}
          <Card>
            <CardHeader title="Tarefas" />
            <ul className="divide-y divide-line">
              {w.tasks.map((t) => (
                <li
                  key={t.id}
                  className="flex flex-wrap items-start justify-between gap-3 p-4 text-sm"
                >
                  <div>
                    <p className="font-medium">{t.stage.name}</p>
                    <p className="text-fg-muted">
                      {t.assignee.label}
                      {t.decidedBy
                        ? ` · decidida por ${t.decidedBy.name} em ${formatDateTime(t.decidedAt!)}`
                        : ''}
                    </p>
                    {t.justification ? <p className="text-fg-subtle">“{t.justification}”</p> : null}
                  </div>
                  <div className="flex gap-2">
                    {t.outcome ? (
                      <Badge tone="neutral">{WORKFLOW_OUTCOMES[t.outcome]}</Badge>
                    ) : null}
                    <Badge tone={TASK_TONE[t.status]}>{WORKFLOW_TASK_STATUSES[t.status]}</Badge>
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        </div>
        <Card>
          <CardHeader title="Histórico" />
          <ol className="divide-y divide-line" data-testid="workflow-events">
            {[...w.events].reverse().map((e) => (
              <li key={e.id} className="p-4 text-sm">
                <p className="font-medium">
                  {WORKFLOW_EVENT_TYPES[e.type]}
                  {e.stageName ? ` · ${e.stageName}` : ''}
                </p>
                <p className="text-xs text-fg-muted">
                  {formatDateTime(e.createdAt)}
                  {e.actor ? ` · ${e.actor.name}` : ''}
                  {e.toAssignee ? ` → ${e.toAssignee}` : ''}
                </p>
                {e.justification ? <p className="text-fg-subtle">{e.justification}</p> : null}
              </li>
            ))}
          </ol>
        </Card>
      </div>
    </>
  );
}

function TaskCard({
  w,
  t,
  options,
  canAssign,
}: {
  w: WorkflowInstanceDetail;
  t: WorkflowTask;
  options: AssigneeOptions | null;
  canAssign: boolean;
}) {
  const assigneeChoices = options
    ? [
        ...options.people.map((p) => [`pessoa:${p.id}`, `Pessoa: ${p.label}`]),
        ...options.roles.map((r) => [`perfil:${r.id}`, `Perfil: ${r.label}`]),
        ...options.units.map((u) => [`unidade:${u.id}`, `Unidade: ${u.label}`]),
      ]
    : [];
  return (
    <Card>
      <CardHeader
        title={`Etapa: ${t.stage.name}`}
        description={`Com ${t.assignee.label}${t.claimedBy ? `, assumida por ${t.claimedBy.name}` : ''}${t.dueOn ? ` · prazo ${formatDay(t.dueOn)}` : ''}${t.overdue ? ' (vencida)' : ''}`}
      />
      <div className="space-y-4 p-5">
        <div className="flex flex-wrap gap-2">
          {t.canClaim && !t.claimedBy ? (
            <ActionForm
              action={claimWorkflowTask}
              hidden={{ id: w.id, taskId: t.id, op: 'claim' }}
              submitLabel="Assumir"
              variant="secondary"
            />
          ) : null}
          {t.claimedBy && t.canDecide ? (
            <ActionForm
              action={claimWorkflowTask}
              hidden={{ id: w.id, taskId: t.id, op: 'release' }}
              submitLabel="Liberar"
              variant="ghost"
            />
          ) : null}
        </div>
        {t.canDecide ? (
          <ActionForm
            action={decideTask}
            hidden={{ id: w.id, taskId: t.id, version: String(t.version) }}
            submitLabel="Registrar decisão"
            className="space-y-4"
          >
            <Field label="Decisão" htmlFor={`outcome-${t.id}`}>
              <select id={`outcome-${t.id}`} name="outcome" className={inputClass}>
                {Object.entries(WORKFLOW_OUTCOMES).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label="Justificativa"
              htmlFor={`just-${t.id}`}
              hint="Obrigatória para rejeitar, devolver ou pedir complementação."
            >
              <textarea id={`just-${t.id}`} name="justification" rows={3} className={inputClass} />
            </Field>
          </ActionForm>
        ) : (
          <p className="text-sm text-fg-muted">
            {t.canClaim
              ? 'Assuma a tarefa para decidir.'
              : 'Esta etapa está com outra pessoa ou unidade.'}
          </p>
        )}
        {canAssign ? (
          <details className="rounded-md border border-line p-3">
            <summary className="cursor-pointer text-sm font-medium">
              Encaminhar ou prorrogar
            </summary>
            <div className="mt-3 grid gap-4 md:grid-cols-2">
              <ActionForm
                action={forwardTask}
                hidden={{ id: w.id, taskId: t.id }}
                submitLabel="Encaminhar"
                variant="secondary"
              >
                <Field label="Para" htmlFor={`to-${t.id}`}>
                  <select id={`to-${t.id}`} name="assignee" className={inputClass}>
                    {assigneeChoices.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Justificativa" htmlFor={`fj-${t.id}`}>
                  <input id={`fj-${t.id}`} name="justification" className={inputClass} />
                </Field>
              </ActionForm>
              <ActionForm
                action={extendTask}
                hidden={{ id: w.id, taskId: t.id }}
                submitLabel="Prorrogar"
                variant="secondary"
              >
                <Field label="Dias" htmlFor={`days-${t.id}`}>
                  <input
                    id={`days-${t.id}`}
                    name="days"
                    inputMode="numeric"
                    defaultValue="5"
                    className={inputClass}
                  />
                </Field>
                <Field label="Contagem" htmlFor={`bd-${t.id}`}>
                  <select id={`bd-${t.id}`} name="businessDays" className={inputClass}>
                    <option value="true">Dias úteis</option>
                    <option value="false">Dias corridos</option>
                  </select>
                </Field>
                <Field label="Motivo" htmlFor={`er-${t.id}`}>
                  <input id={`er-${t.id}`} name="reason" className={inputClass} />
                </Field>
              </ActionForm>
            </div>
          </details>
        ) : null}
      </div>
    </Card>
  );
}
