import {
  ACTION_PRIORITIES,
  ACTION_STATUS,
  type CorrectiveActionDetail,
  type EvidenceSummary,
} from '@nexmind/contracts';
import { Badge, Card, CardHeader, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { DetailItem } from '@/components/detail-item';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { ReasonAction } from '@/components/reason-action';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { ACTION_STATUS_TONE, todayIso } from '@/lib/inspection-ui';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { addEvidence } from '../../actions';
import { EvidenceList } from '../../evidence-list';
import { EvidenceUpload } from '../../evidence-upload';
import { HistoryList } from '../../history-list';
import { ActionCompleteDialog, ActionEditDialog } from '../../record-dialogs';
import { contractTeam } from '../../team';
import { actionStep, updateAction } from '../actions';

export const metadata = { title: 'Providência · Fiscalização · NexContratos' };

const OK: Record<string, string> = {
  criada: 'Providência criada.',
  salva: 'Alterações salvas.',
  start: 'Providência em andamento.',
  complete: 'Providência concluída.',
  cancel: 'Providência cancelada.',
  reopen: 'Providência reaberta.',
  evidencia: 'Evidência enviada.',
  'evidencia-cancelada': 'Evidência cancelada.',
};

export default async function ActionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string }>;
}) {
  const [{ id }, { ok }] = await Promise.all([params, searchParams]);
  const [me, result, evidences] = await Promise.all([
    getMe(),
    load(() => api<CorrectiveActionDetail>(`/v1/corrective-actions/${encodeURIComponent(id)}`)),
    load(() =>
      api<{ items: EvidenceSummary[] }>(
        `/v1/corrective-actions/${encodeURIComponent(id)}/evidences`,
      ),
    ),
  ]);
  if (result.error) return <Problem error={result.error} />;
  const a = result.data;
  const manage = can(me, 'contracts:corrective_action:manage');
  const open = a.status === 'pendente' || a.status === 'em_andamento';
  const team = manage && open ? await load(() => contractTeam(a.contract.id)) : null;
  const back = `/fiscalizacao/providencias/${a.id}`;
  const evidenceManage = can(me, 'contracts:inspection:evidence_manage') && open;

  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Fiscalização', href: '/fiscalizacao' },
          { label: 'Providências', href: '/fiscalizacao/providencias' },
          { label: 'Providência' },
        ]}
      />
      <PageHeader
        title="Providência"
        description={`Contrato ${a.contract.number}${a.occurrence ? ` · ocorrência ${a.occurrence.number}/${a.occurrence.year}` : ''}`}
        action={
          manage ? (
            <div className="flex flex-wrap gap-2">
              {a.status === 'pendente' ? (
                <ReasonAction
                  action={actionStep}
                  fields={{ id: a.id, op: 'start' }}
                  label="Iniciar"
                  title="Marcar como em andamento"
                  description="Indica que o tratamento começou."
                  confirmLabel="Iniciar"
                  needsReason={false}
                />
              ) : null}
              {open ? (
                <>
                  <ActionCompleteDialog action={actionStep} id={a.id} today={todayIso()} />
                  <ActionEditDialog
                    action={updateAction}
                    id={a.id}
                    team={Object.fromEntries(
                      (team?.data?.team ?? []).map((t) => [t.membershipId, t.label]),
                    )}
                    initial={{
                      requiredAction: a.requiredAction,
                      responsibleMembershipId: a.responsible.membershipId ?? '',
                      responsibleName: a.responsible.membershipId ? '' : a.responsible.name,
                      dueOn: a.dueOn,
                      priority: a.priority,
                    }}
                  />
                  <ReasonAction
                    action={actionStep}
                    fields={{ id: a.id, op: 'cancel' }}
                    label="Cancelar"
                    variant="ghost"
                    title="Cancelar a providência"
                    description="Explique por que a providência não é mais necessária."
                    confirmLabel="Cancelar providência"
                  />
                </>
              ) : (
                <ReasonAction
                  action={actionStep}
                  fields={{ id: a.id, op: 'reopen' }}
                  label="Reabrir"
                  title="Reabrir a providência"
                  description="Explique por que o tratamento precisa continuar."
                  confirmLabel="Reabrir"
                />
              )}
            </div>
          ) : null
        }
      />
      <Flash message={ok ? (OK[ok] ?? null) : null} />
      <div className="mb-6 flex flex-wrap gap-2">
        <Badge tone={ACTION_STATUS_TONE[a.status] ?? 'neutral'}>{ACTION_STATUS[a.status]}</Badge>
        <Badge
          tone={a.priority === 'urgente' ? 'critical' : a.priority === 'alta' ? 'warn' : 'neutral'}
        >
          Prioridade {ACTION_PRIORITIES[a.priority].toLowerCase()}
        </Badge>
        {a.overdue ? <Badge tone="critical">Vencida</Badge> : null}
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader title="O que deve ser feito" />
            <dl className="grid gap-4 p-5 text-sm">
              <DetailItem label="Descrição" value={a.description} />
              <DetailItem label="Ação exigida" value={a.requiredAction} />
              {a.statusReason ? (
                <DetailItem label="Registro da situação" value={a.statusReason} />
              ) : null}
            </dl>
          </Card>
          <Card id="evidencias">
            <CardHeader title="Evidências" />
            {evidenceManage ? (
              <div className="border-b border-line p-5">
                <EvidenceUpload
                  action={addEvidence}
                  target="corrective-actions"
                  targetId={a.id}
                  back={back}
                />
              </div>
            ) : null}
            {evidences.data ? (
              <EvidenceList
                evidences={evidences.data.items}
                back={back}
                canCancel={evidenceManage}
              />
            ) : null}
          </Card>
        </div>
        <div className="space-y-6">
          <Card>
            <CardHeader title="Dados" />
            <dl className="grid gap-4 p-5 text-sm">
              <DetailItem label="Responsável" value={a.responsible.name} />
              <DetailItem label="Prazo" value={formatDate(a.dueOn)} />
              {a.completedOn ? (
                <DetailItem label="Concluída em" value={formatDate(a.completedOn)} />
              ) : null}
              {a.occurrence ? (
                <DetailItem
                  label="Ocorrência"
                  value={
                    <Link
                      href={`/fiscalizacao/ocorrencias/${a.occurrence.id}`}
                      className="text-primary hover:underline"
                    >
                      {a.occurrence.number}/{a.occurrence.year}
                    </Link>
                  }
                />
              ) : null}
              {a.inspectionId ? (
                <DetailItem
                  label="Inspeção"
                  value={
                    <Link
                      href={`/fiscalizacao/inspecoes/${a.inspectionId}`}
                      className="text-primary hover:underline"
                    >
                      Abrir inspeção
                    </Link>
                  }
                />
              ) : null}
            </dl>
          </Card>
          <HistoryList entries={a.history} labels={ACTION_STATUS} createdLabel="Criada" />
        </div>
      </div>
    </>
  );
}
