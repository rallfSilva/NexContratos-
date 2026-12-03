import type { ContractList } from '@nexmind/contracts';
import { buttonClass, Card, CardHeader, Field, inputClass, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { todayIso } from '@/lib/inspection-ui';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { savePlan } from '../actions';
import { PlanForm } from '../plan-form';
import { contractTeam } from '../../team';

export const metadata = { title: 'Novo plano de fiscalização · NexContratos' };

export default async function NewPlanPage({
  searchParams,
}: {
  searchParams: Promise<{ contrato?: string }>;
}) {
  const { contrato = '' } = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:inspection:plan_manage')) return <Denied />;
  const crumbs = (
    <Breadcrumb
      items={[
        { label: 'Fiscalização', href: '/fiscalizacao' },
        { label: 'Planos', href: '/fiscalizacao/planos' },
        { label: 'Novo' },
      ]}
    />
  );
  if (!/^[0-9a-f-]{36}$/i.test(contrato)) {
    const [active, suspended] = await Promise.all([
      load(() => api<ContractList>('/v1/contracts?situacao=active&limit=200&ordem=numero')),
      load(() => api<ContractList>('/v1/contracts?situacao=suspended&limit=200&ordem=numero')),
    ]);
    if (active.error) return <Problem error={active.error} />;
    const contracts = [...active.data.items, ...(suspended.data?.items ?? [])];
    return (
      <>
        {crumbs}
        <PageHeader title="Novo plano de fiscalização" description="Escolha o contrato." />
        <Card className="p-5">
          {contracts.length === 0 ? (
            <p className="text-sm text-fg-muted">Nenhum contrato vigente ou suspenso disponível.</p>
          ) : (
            <form method="get" className="flex flex-wrap items-end gap-3">
              <Field label="Contrato" htmlFor="contrato">
                <select
                  id="contrato"
                  name="contrato"
                  required
                  className={`${inputClass} max-w-full sm:min-w-72`}
                >
                  {contracts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.number} · {c.supplier.name}
                    </option>
                  ))}
                </select>
              </Field>
              <button type="submit" className={buttonClass('primary')}>
                Continuar
              </button>
            </form>
          )}
        </Card>
      </>
    );
  }
  const result = await load(() => contractTeam(contrato));
  if (result.error) return <Problem error={result.error} />;
  const { contract, team } = result.data;
  return (
    <>
      {crumbs}
      <PageHeader
        title="Novo plano de fiscalização"
        description={`Contrato ${contract.number} · ${contract.supplier.name}`}
        action={
          <Link href="/fiscalizacao/planos/novo" className={buttonClass('ghost')}>
            Trocar contrato
          </Link>
        }
      />
      <Card>
        <CardHeader
          title="Primeira versão"
          description="Fica em rascunho até ser enviada para aprovação do gestor do contrato."
        />
        <PlanForm
          action={savePlan}
          mode="create"
          contractId={contract.id}
          initial={null}
          team={team}
          askReason={false}
          defaultStart={todayIso()}
        />
      </Card>
    </>
  );
}
