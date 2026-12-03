import {
  DESIGNATION_ROLES,
  type ChecklistTemplateSummary,
  type ContractDetail,
  type ContractList,
} from '@nexmind/contracts';
import { buttonClass, Card, CardHeader, Field, inputClass, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { addDaysIso, todayIso } from '@/lib/inspection-ui';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { scheduleInspection } from '../../actions';
import { ScheduleForm } from './schedule-form';

export const metadata = { title: 'Agendar inspeção · Fiscalização · NexContratos' };

export default async function NewInspectionPage({
  searchParams,
}: {
  searchParams: Promise<{ contrato?: string }>;
}) {
  const { contrato = '' } = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:inspection:perform')) return <Denied />;
  const crumbs = (
    <Breadcrumb
      items={[
        { label: 'Fiscalização', href: '/fiscalizacao' },
        { label: 'Inspeções', href: '/fiscalizacao/inspecoes' },
        { label: 'Agendar' },
      ]}
    />
  );

  if (!/^[0-9a-f-]{36}$/i.test(contrato)) {
    // Passo 1: escolher o contrato (vigentes e suspensos que a pessoa vê).
    const [active, suspended] = await Promise.all([
      load(() => api<ContractList>('/v1/contracts?situacao=active&limit=200&ordem=numero')),
      load(() => api<ContractList>('/v1/contracts?situacao=suspended&limit=200&ordem=numero')),
    ]);
    if (active.error) return <Problem error={active.error} />;
    const contracts = [...active.data.items, ...(suspended.data?.items ?? [])];
    return (
      <>
        {crumbs}
        <PageHeader title="Agendar inspeção" description="Escolha o contrato a ser fiscalizado." />
        <Card className="p-5">
          {contracts.length === 0 ? (
            <p className="text-sm text-fg-muted">
              Nenhum contrato vigente ou suspenso em que você possa agendar inspeções.
            </p>
          ) : (
            <form method="get" className="flex flex-wrap items-end gap-3">
              <Field label="Contrato" htmlFor="contrato">
                <select id="contrato" name="contrato" required className={`${inputClass} min-w-72`}>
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

  const [contract, templates] = await Promise.all([
    load(() => api<ContractDetail>(`/v1/contracts/${encodeURIComponent(contrato)}`)),
    load(() => api<{ items: ChecklistTemplateSummary[] }>('/v1/checklist-templates?active=true')),
  ]);
  if (contract.error) return <Problem error={contract.error} />;
  const c = contract.data;
  const responsibles = Object.fromEntries(
    (c.designations ?? [])
      .filter((d) => d.state === 'vigente')
      .map((d) => [d.membershipId, `${d.person} (${DESIGNATION_ROLES[d.role]})`]),
  );
  const mine = (c.designations ?? []).find(
    (d) => d.state === 'vigente' && d.person === me.user.name,
  )?.membershipId;
  const checklists = Object.fromEntries(
    (templates.data?.items ?? [])
      .filter((t) => t.publishedVersion)
      .map((t) => [
        t.publishedVersion!.id,
        `${t.name} (versão ${t.publishedVersion!.versionNumber}, ${t.publishedVersion!.items} perguntas)`,
      ]),
  );

  return (
    <>
      {crumbs}
      <PageHeader
        title="Agendar inspeção"
        description={`Contrato ${c.number} · ${c.supplier.name}`}
        action={
          <Link href="/fiscalizacao/inspecoes/nova" className={buttonClass('ghost')}>
            Trocar contrato
          </Link>
        }
      />
      <Card>
        <CardHeader title="Dados da inspeção" description={c.object} />
        {Object.keys(responsibles).length === 0 ? (
          <p className="p-5 text-sm text-fg-muted">
            O contrato não tem gestor ou fiscal com designação vigente. Designe a equipe no contrato
            antes de agendar inspeções.
          </p>
        ) : (
          <ScheduleForm
            action={scheduleInspection}
            contractId={c.id}
            responsibles={responsibles}
            defaultResponsible={mine ?? null}
            checklists={checklists}
            defaultStart={`${addDaysIso(todayIso(), 1)}T09:00`}
          />
        )}
      </Card>
    </>
  );
}
