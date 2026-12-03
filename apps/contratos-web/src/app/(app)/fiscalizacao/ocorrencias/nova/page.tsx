import type { InspectionDetail } from '@nexmind/contracts';
import { buttonClass, Card, CardHeader, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { todayIso } from '@/lib/inspection-ui';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { ContractPicker, isUuid } from '../../contract-picker';
import { OccurrenceForm } from '../../record-dialogs';
import { contractTeam } from '../../team';
import { createOccurrence } from '../actions';

export const metadata = { title: 'Registrar ocorrência · NexContratos' };

export default async function NewOccurrencePage({
  searchParams,
}: {
  searchParams: Promise<{ contrato?: string; inspecao?: string; corrige?: string }>;
}) {
  const p = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:occurrence:create')) return <Denied />;
  const crumbs = (
    <Breadcrumb
      items={[
        { label: 'Fiscalização', href: '/fiscalizacao' },
        { label: 'Ocorrências', href: '/fiscalizacao/ocorrencias' },
        { label: 'Registrar' },
      ]}
    />
  );
  // Vinda de uma inspeção: o contrato é o da inspeção.
  let inspection: InspectionDetail | null = null;
  if (isUuid(p.inspecao)) {
    const r = await load(() => api<InspectionDetail>(`/v1/inspections/${p.inspecao}`));
    if (r.error) return <Problem error={r.error} />;
    inspection = r.data;
  }
  const contractId = inspection?.contract.id ?? (isUuid(p.contrato) ? p.contrato : null);
  if (!contractId) {
    return (
      <>
        {crumbs}
        <PageHeader title="Registrar ocorrência" description="Escolha o contrato." />
        <ContractPicker />
      </>
    );
  }
  const result = await load(() => contractTeam(contractId));
  if (result.error) return <Problem error={result.error} />;
  const { contract, team } = result.data;
  return (
    <>
      {crumbs}
      <PageHeader
        title="Registrar ocorrência"
        description={`Contrato ${contract.number} · ${contract.supplier.name}${inspection ? ` · inspeção ${inspection.number}/${inspection.year}` : ''}`}
        action={
          inspection ? null : (
            <Link href="/fiscalizacao/ocorrencias/nova" className={buttonClass('ghost')}>
              Trocar contrato
            </Link>
          )
        }
      />
      <Card>
        <CardHeader
          title={isUuid(p.corrige) ? 'Correção de ocorrência' : 'Dados da ocorrência'}
          description="Ocorrência crítica avisa na hora o gestor e os fiscais do contrato."
        />
        <OccurrenceForm
          action={createOccurrence}
          hidden={{
            contractId: contract.id,
            inspectionId: inspection?.id ?? '',
            correctsId: isUuid(p.corrige) ? p.corrige : '',
          }}
          team={Object.fromEntries(team.map((t) => [t.membershipId, t.label]))}
          items={Object.fromEntries(
            (contract.items ?? []).map((i) => [i.id, `${i.position}. ${i.description}`]),
          )}
          today={todayIso()}
        />
      </Card>
    </>
  );
}
