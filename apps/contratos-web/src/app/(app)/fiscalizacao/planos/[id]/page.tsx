import {
  OBJECT_TYPES,
  PERIODICITIES,
  PLAN_STATUS,
  PLAN_VERSION_STATUS,
  type PlanDetail,
  type PlanVersion,
} from '@nexmind/contracts';
import { Badge, buttonClass, Card, CardHeader, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { DetailItem } from '@/components/detail-item';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { ReasonAction } from '@/components/reason-action';
import { api } from '@/lib/api';
import { formatDate, formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { planStep } from '../actions';

export const metadata = { title: 'Plano de fiscalização · NexContratos' };

const OK: Record<string, string> = {
  criado: 'Plano criado. Revise e envie para aprovação.',
  salvo: 'Versão salva.',
  'nova-versao': 'Nova versão criada em rascunho.',
  enviado: 'Versão enviada para aprovação do gestor.',
  retirado: 'Versão retirada da aprovação e de volta ao rascunho.',
  aprovado: 'Versão aprovada. Ela passa a valer.',
  reprovado: 'Versão reprovada.',
  encerrado: 'Plano encerrado.',
};

const STATUS_TONE = { rascunho: 'info', vigente: 'ok', encerrado: 'neutral' } as const;
const VERSION_TONE = {
  rascunho: 'info',
  aguardando_aprovacao: 'warn',
  aprovada: 'ok',
  reprovada: 'critical',
  substituida: 'neutral',
} as const;

export default async function PlanPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string }>;
}) {
  const [{ id }, { ok }] = await Promise.all([params, searchParams]);
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<PlanDetail>(`/v1/inspection-plans/${encodeURIComponent(id)}`)),
  ]);
  if (result.error) return <Problem error={result.error} />;
  const p = result.data;
  const manage = can(me, 'contracts:inspection:plan_manage');
  const approve = can(me, 'contracts:inspection:plan_approve');
  const open = p.openVersion ? p.versions.find((v) => v.id === p.openVersion!.id) : undefined;
  const current = p.currentVersion
    ? p.versions.find((v) => v.id === p.currentVersion!.id)
    : undefined;
  const closed = p.status === 'encerrado';
  const fields = (v: PlanVersion) => ({ planId: p.id, versionId: v.id });

  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Fiscalização', href: '/fiscalizacao' },
          { label: 'Planos', href: '/fiscalizacao/planos' },
          { label: p.title },
        ]}
      />
      <PageHeader
        title={p.title}
        description={`Contrato ${p.contractNumber} · ${OBJECT_TYPES[p.objectType]}`}
        action={
          <div className="flex flex-wrap gap-2">
            {manage && !closed && open?.status !== 'aguardando_aprovacao' ? (
              <Link
                href={`/fiscalizacao/planos/${p.id}/versao`}
                className={buttonClass('secondary')}
              >
                {open ? `Editar versão ${open.versionNumber}` : 'Nova versão'}
              </Link>
            ) : null}
            {manage && open?.status === 'rascunho' ? (
              <ReasonAction
                action={planStep}
                fields={{ ...fields(open), op: 'submit' }}
                label="Enviar para aprovação"
                variant="primary"
                title="Enviar para aprovação"
                description="O gestor do contrato aprova ou reprova. Quem elaborou não pode aprovar a própria versão."
                confirmLabel="Enviar"
                needsReason={false}
              />
            ) : null}
            {open?.status === 'aguardando_aprovacao' ? (
              <>
                {approve ? (
                  <>
                    <ReasonAction
                      action={planStep}
                      fields={{ ...fields(open), op: 'approve' }}
                      label="Aprovar"
                      variant="primary"
                      title={`Aprovar a versão ${open.versionNumber}`}
                      description="A versão passa a valer e substitui a anterior."
                      confirmLabel="Aprovar"
                      needsReason={false}
                    />
                    <ReasonAction
                      action={planStep}
                      fields={{ ...fields(open), op: 'reject' }}
                      label="Reprovar"
                      variant="danger"
                      title={`Reprovar a versão ${open.versionNumber}`}
                      description="Explique o que precisa mudar; quem elaborou pode abrir nova versão."
                      confirmLabel="Reprovar"
                    />
                  </>
                ) : null}
                {manage ? (
                  <ReasonAction
                    action={planStep}
                    fields={{ ...fields(open), op: 'withdraw' }}
                    label="Retirar"
                    variant="ghost"
                    title="Retirar da aprovação"
                    description="A versão volta ao rascunho para ajustes."
                    confirmLabel="Retirar"
                    needsReason={false}
                  />
                ) : null}
              </>
            ) : null}
            {approve && !closed ? (
              <ReasonAction
                action={planStep}
                fields={{ planId: p.id, op: 'close' }}
                label="Encerrar plano"
                variant="ghost"
                title="Encerrar o plano"
                description="As inspeções ainda agendadas por este plano são canceladas."
                confirmLabel="Encerrar"
              />
            ) : null}
          </div>
        }
      />
      <Flash message={ok ? (OK[ok] ?? null) : null} />
      <div className="mb-6 flex flex-wrap gap-2">
        <Badge tone={STATUS_TONE[p.status]}>{PLAN_STATUS[p.status]}</Badge>
        {p.scheduledInspections ? (
          <span className="text-sm text-fg-muted">
            {p.scheduledInspections} inspeção(ões) agendada(s)
          </span>
        ) : null}
        {p.statusReason ? (
          <span className="text-sm text-fg-muted">Motivo: {p.statusReason}</span>
        ) : null}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {current ? <VersionCard title="Versão vigente" v={current} /> : null}
        {open ? <VersionCard title="Versão em andamento" v={open} /> : null}
      </div>

      <Card className="mt-6">
        <CardHeader title="Versões" />
        <ol className="divide-y divide-line">
          {p.versions.map((v) => (
            <li
              key={v.id}
              className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm"
            >
              <span>
                Versão {v.versionNumber} · {PERIODICITIES[v.periodicity]} · desde{' '}
                {formatDate(v.startsOn)}
                {v.changeReason ? (
                  <span className="block text-xs text-fg-muted">Motivo: {v.changeReason}</span>
                ) : null}
                {v.statusReason ? (
                  <span className="block text-xs text-fg-muted">Decisão: {v.statusReason}</span>
                ) : null}
              </span>
              <span className="flex items-center gap-2">
                {v.decidedAt ? (
                  <span className="text-xs text-fg-muted">
                    {formatDateTime(v.decidedAt)} · {v.decidedBy}
                  </span>
                ) : null}
                <Badge tone={VERSION_TONE[v.status]}>{PLAN_VERSION_STATUS[v.status]}</Badge>
              </span>
            </li>
          ))}
        </ol>
      </Card>
    </>
  );
}

function VersionCard({ title, v }: { title: string; v: PlanVersion }) {
  return (
    <Card>
      <CardHeader
        title={`${title}: ${v.versionNumber}`}
        action={<Badge tone={VERSION_TONE[v.status]}>{PLAN_VERSION_STATUS[v.status]}</Badge>}
      />
      <dl className="grid gap-4 p-5 text-sm">
        <DetailItem label="Objetivos" value={v.objectives} />
        <DetailItem label="Escopo" value={v.scope} />
        <DetailItem
          label="Periodicidade e período"
          value={`${PERIODICITIES[v.periodicity]} · ${formatDate(v.startsOn)} a ${v.endsOn ? formatDate(v.endsOn) : 'fim do contrato'}`}
        />
        {v.verificationCriteria ? (
          <DetailItem label="Critérios" value={v.verificationCriteria} />
        ) : null}
        {v.risks ? <DetailItem label="Riscos" value={v.risks} /> : null}
        <DetailItem
          label="Responsáveis"
          value={
            v.responsibles.length ? (
              <ul className="space-y-1">
                {v.responsibles.map((r) => (
                  <li key={r.membershipId}>
                    {r.name} <span className="font-normal text-fg-muted">· {r.responsibility}</span>
                  </li>
                ))}
              </ul>
            ) : (
              '—'
            )
          }
        />
        {v.submittedAt ? (
          <DetailItem
            label="Enviada"
            value={`${formatDateTime(v.submittedAt)} · ${v.submittedBy ?? '—'}`}
          />
        ) : null}
      </dl>
    </Card>
  );
}
