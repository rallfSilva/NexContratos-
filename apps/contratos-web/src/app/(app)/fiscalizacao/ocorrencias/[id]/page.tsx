import {
  OCCURRENCE_CATEGORIES,
  OCCURRENCE_SEVERITIES,
  OCCURRENCE_STATUS,
  OCCURRENCE_TYPES,
  type OccurrenceDetail,
} from '@nexmind/contracts';
import { Badge, buttonClass, Card, CardHeader, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { DetailItem } from '@/components/detail-item';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { ReasonAction } from '@/components/reason-action';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { OCCURRENCE_STATUS_TONE, SEVERITY_TONE, formatWhen } from '@/lib/inspection-ui';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { addEvidence } from '../../actions';
import { EvidenceList } from '../../evidence-list';
import { EvidenceUpload } from '../../evidence-upload';
import { HistoryList } from '../../history-list';
import { createAction } from '../../providencias/actions';
import { ActionList, CommunicationList } from '../../record-lists';
import {
  NewActionDialog,
  OccurrenceEditDialog,
  OccurrenceStatusDialog,
} from '../../record-dialogs';
import { ReportsCard } from '../../relatorios/reports-card';
import { contractTeam } from '../../team';
import { occurrenceStep, updateOccurrence } from '../actions';

export const metadata = { title: 'Ocorrência · Fiscalização · NexContratos' };

const OK: Record<string, string> = {
  registrada: 'Ocorrência registrada.',
  salva: 'Alterações salvas.',
  andamento: 'Andamento atualizado.',
  close: 'Ocorrência encerrada.',
  cancel: 'Ocorrência cancelada.',
  reopen: 'Ocorrência reaberta.',
  evidencia: 'Evidência enviada.',
  'evidencia-cancelada': 'Evidência cancelada.',
};

export default async function OccurrencePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string }>;
}) {
  const [{ id }, { ok }] = await Promise.all([params, searchParams]);
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<OccurrenceDetail>(`/v1/occurrences/${encodeURIComponent(id)}`)),
  ]);
  if (result.error) return <Problem error={result.error} />;
  const o = result.data;
  const designated = o.myDesignationRoles.length > 0;
  const finished = o.status === 'encerrada' || o.status === 'cancelada';
  const work = can(me, 'contracts:occurrence:create') && designated && !finished;
  const manager = can(me, 'contracts:occurrence:close') && designated;
  const team =
    work || can(me, 'contracts:corrective_action:manage')
      ? await load(() => contractTeam(o.contract.id))
      : null;
  const teamOptions = Object.fromEntries(
    (team?.data?.team ?? []).map((t) => [t.membershipId, t.label]),
  );
  const back = `/fiscalizacao/ocorrencias/${o.id}`;

  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Fiscalização', href: '/fiscalizacao' },
          { label: 'Ocorrências', href: '/fiscalizacao/ocorrencias' },
          { label: `${o.number}/${o.year}` },
        ]}
      />
      <PageHeader
        title={`${OCCURRENCE_TYPES[o.type]} ${o.number}/${o.year}`}
        description={`${OCCURRENCE_CATEGORIES[o.category]} · contrato ${o.contract.number} · ${o.contract.supplierName}`}
        action={
          <div className="flex flex-wrap gap-2">
            {work ? (
              <OccurrenceStatusDialog action={occurrenceStep} id={o.id} current={o.status} />
            ) : null}
            {work ? (
              <OccurrenceEditDialog
                action={updateOccurrence}
                id={o.id}
                team={teamOptions}
                initial={{
                  category: o.category,
                  severity: o.severity,
                  handlerMembershipId: o.handler?.membershipId ?? '',
                  dueOn: o.dueOn,
                  location: o.location,
                  recommendedActions: o.recommendedActions,
                }}
              />
            ) : null}
            {manager && !finished ? (
              <>
                <ReasonAction
                  action={occurrenceStep}
                  fields={{ id: o.id, op: 'close' }}
                  label="Encerrar"
                  variant="primary"
                  title="Encerrar a ocorrência"
                  description="Registre como a ocorrência foi tratada. Providências abertas continuam com seus prazos."
                  confirmLabel="Encerrar"
                />
                <ReasonAction
                  action={occurrenceStep}
                  fields={{ id: o.id, op: 'cancel' }}
                  label="Cancelar"
                  variant="ghost"
                  title="Cancelar a ocorrência"
                  description="Use quando foi registrada por engano. O registro continua no histórico."
                  confirmLabel="Cancelar ocorrência"
                />
              </>
            ) : null}
            {manager && (o.status === 'encerrada' || o.status === 'resolvida') ? (
              <ReasonAction
                action={occurrenceStep}
                fields={{ id: o.id, op: 'reopen' }}
                label="Reabrir"
                title="Reabrir a ocorrência"
                description="Explique por que o problema voltou ou não foi resolvido."
                confirmLabel="Reabrir"
              />
            ) : null}
          </div>
        }
      />
      <Flash message={ok ? (OK[ok] ?? null) : null} />
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <Badge tone={SEVERITY_TONE[o.severity] ?? 'neutral'}>
          Gravidade {OCCURRENCE_SEVERITIES[o.severity].toLowerCase()}
        </Badge>
        <Badge tone={OCCURRENCE_STATUS_TONE[o.status] ?? 'neutral'}>
          {OCCURRENCE_STATUS[o.status]}
        </Badge>
        {o.overdue ? <Badge tone="critical">Prazo vencido</Badge> : null}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader title="Descrição" />
            <p className="p-5 text-sm whitespace-pre-line text-fg">{o.description}</p>
            {o.recommendedActions ? (
              <div className="border-t border-line p-5 text-sm">
                <p className="font-medium text-fg-muted">Providências recomendadas</p>
                <p className="mt-1 whitespace-pre-line text-fg">{o.recommendedActions}</p>
              </div>
            ) : null}
          </Card>

          <Card>
            <CardHeader
              title="Providências"
              action={
                can(me, 'contracts:corrective_action:manage') && designated && !finished ? (
                  <NewActionDialog
                    action={createAction}
                    origin="occurrences"
                    originId={o.id}
                    team={teamOptions}
                  />
                ) : null
              }
            />
            <ActionList items={o.correctiveActions} empty="Nenhuma providência" />
          </Card>

          <Card>
            <CardHeader
              title="Comunicações com a contratada"
              action={
                can(me, 'contracts:communication:draft') && designated && !finished ? (
                  <Link
                    href={`/fiscalizacao/comunicacoes/nova?contrato=${o.contract.id}&ocorrencia=${o.id}`}
                    className={buttonClass('secondary')}
                  >
                    Nova comunicação
                  </Link>
                ) : null
              }
            />
            <CommunicationList items={o.communications} empty="Nenhuma comunicação" />
          </Card>

          <Card id="evidencias">
            <CardHeader title="Evidências" />
            {can(me, 'contracts:inspection:evidence_manage') && designated && !finished ? (
              <div className="border-b border-line p-5">
                <EvidenceUpload
                  action={addEvidence}
                  target="occurrences"
                  targetId={o.id}
                  back={back}
                />
              </div>
            ) : null}
            <EvidenceList
              evidences={o.evidences}
              back={back}
              canCancel={can(me, 'contracts:inspection:evidence_manage') && designated && !finished}
            />
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Dados" />
            <dl className="grid gap-4 p-5 text-sm">
              <DetailItem label="Identificada em" value={formatDate(o.identifiedOn)} />
              <DetailItem
                label="Registrada"
                value={`${formatWhen(o.createdAt)} · ${o.createdBy}`}
              />
              <DetailItem label="Local" value={o.location ?? '—'} />
              <DetailItem label="Responsável" value={o.handler?.name ?? '—'} />
              <DetailItem label="Prazo" value={o.dueOn ? formatDate(o.dueOn) : '—'} />
              {o.contractItem ? (
                <DetailItem label="Item do contrato" value={o.contractItem.description} />
              ) : null}
              {o.inspection ? (
                <DetailItem
                  label="Inspeção"
                  value={
                    <Link
                      href={`/fiscalizacao/inspecoes/${o.inspection.id}`}
                      className="text-primary hover:underline"
                    >
                      {o.inspection.number}/{o.inspection.year}
                    </Link>
                  }
                />
              ) : null}
              {o.corrects ? (
                <DetailItem
                  label="Corrige"
                  value={
                    <Link
                      href={`/fiscalizacao/ocorrencias/${o.corrects.id}`}
                      className="text-primary hover:underline"
                    >
                      {o.corrects.number}/{o.corrects.year}
                    </Link>
                  }
                />
              ) : null}
              {o.correctedBy.length ? (
                <DetailItem
                  label="Corrigida por"
                  value={o.correctedBy.map((c) => (
                    <Link
                      key={c.id}
                      href={`/fiscalizacao/ocorrencias/${c.id}`}
                      className="mr-2 text-primary hover:underline"
                    >
                      {c.number}/{c.year}
                    </Link>
                  ))}
                />
              ) : null}
              {o.statusReason ? (
                <DetailItem label="Motivo da situação" value={o.statusReason} />
              ) : null}
              {o.closedAt ? (
                <DetailItem
                  label="Encerrada"
                  value={`${formatWhen(o.closedAt)} · ${o.closedBy ?? '—'}`}
                />
              ) : null}
            </dl>
            {work ? (
              <div className="border-t border-line p-5">
                <Link
                  href={`/fiscalizacao/ocorrencias/nova?contrato=${o.contract.id}${o.inspection ? `&inspecao=${o.inspection.id}` : ''}&corrige=${o.id}`}
                  className="text-sm text-primary hover:underline"
                >
                  Registrar correção desta ocorrência
                </Link>
              </div>
            ) : null}
          </Card>
          <ReportsCard
            filter={{ occurrenceId: o.id }}
            newHref={`/fiscalizacao/relatorios/novo?ocorrencia=${o.id}`}
            canIssue={can(me, 'contracts:inspection_report:issue')}
          />
          <HistoryList entries={o.history} labels={OCCURRENCE_STATUS} createdLabel="Registrada" />
        </div>
      </div>
    </>
  );
}
