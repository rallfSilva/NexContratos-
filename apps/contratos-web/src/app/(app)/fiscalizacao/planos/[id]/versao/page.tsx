import type { PlanDetail } from '@nexmind/contracts';
import { Card, CardHeader, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { todayIso } from '@/lib/inspection-ui';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { savePlan } from '../../actions';
import { PlanForm } from '../../plan-form';
import { contractTeam } from '../../../team';

export const metadata = { title: 'Versão do plano · NexContratos' };

/** Edita a versão em rascunho ou, sem ela, abre nova versão a partir da vigente (com motivo). */
export default async function PlanVersionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await getMe();
  if (!can(me, 'contracts:inspection:plan_manage')) return <Denied />;
  const plan = await load(() => api<PlanDetail>(`/v1/inspection-plans/${encodeURIComponent(id)}`));
  if (plan.error) return <Problem error={plan.error} />;
  const p = plan.data;
  const team = await load(() => contractTeam(p.contractId));
  if (team.error) return <Problem error={team.error} />;

  const draft =
    p.openVersion?.status === 'rascunho'
      ? p.versions.find((v) => v.id === p.openVersion!.id)
      : undefined;
  const current = p.currentVersion
    ? p.versions.find((v) => v.id === p.currentVersion!.id)
    : undefined;
  const blocked = p.status === 'encerrado' || p.openVersion?.status === 'aguardando_aprovacao';

  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Fiscalização', href: '/fiscalizacao' },
          { label: 'Planos', href: '/fiscalizacao/planos' },
          { label: p.title, href: `/fiscalizacao/planos/${p.id}` },
          { label: draft ? `Versão ${draft.versionNumber}` : 'Nova versão' },
        ]}
      />
      <PageHeader
        title={draft ? `Editar versão ${draft.versionNumber}` : 'Nova versão do plano'}
        description={`${p.title} · contrato ${p.contractNumber}`}
      />
      <Card>
        <CardHeader
          title="Dados da versão"
          description={
            draft
              ? 'Rascunho: as alterações só valem depois de aprovadas.'
              : 'A nova versão parte da vigente e precisa de nova aprovação. A vigente continua valendo até lá.'
          }
        />
        {blocked ? (
          <p className="p-5 text-sm text-fg-muted">
            {p.status === 'encerrado'
              ? 'O plano está encerrado.'
              : 'Há uma versão aguardando aprovação. Retire-a para editar.'}
          </p>
        ) : (
          <PlanForm
            action={savePlan}
            mode={draft ? 'edit' : 'version'}
            planId={p.id}
            {...(draft ? { versionId: draft.id } : {})}
            initial={draft ?? current ?? null}
            team={team.data.team}
            askReason={!draft || draft.versionNumber > 1}
            defaultStart={todayIso()}
          />
        )}
      </Card>
    </>
  );
}
