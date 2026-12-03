import { buttonClass, Card, CardHeader, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { Denied, Problem } from '@/components/problem';
import { addDaysIso, todayIso } from '@/lib/inspection-ui';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { ContractPicker, isUuid } from '../../contract-picker';
import { contractTeam } from '../../team';
import { createMeasurement } from '../actions';
import { MeasurementForm } from '../measurement-form';
import { inspectionOptions } from '../options';
import { measurementRows } from '../rows';

export const metadata = { title: 'Nova medição · NexContratos' };

export default async function NewMeasurementPage({
  searchParams,
}: {
  searchParams: Promise<{ contrato?: string }>;
}) {
  const p = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:measurement:create')) return <Denied />;
  const crumbs = (
    <Breadcrumb
      items={[
        { label: 'Fiscalização', href: '/fiscalizacao' },
        { label: 'Medições', href: '/fiscalizacao/medicoes' },
        { label: 'Nova' },
      ]}
    />
  );
  if (!isUuid(p.contrato)) {
    return (
      <>
        {crumbs}
        <PageHeader title="Nova medição" description="Escolha o contrato." />
        <ContractPicker />
      </>
    );
  }
  const [result, inspections] = await Promise.all([
    load(() => contractTeam(p.contrato!)),
    inspectionOptions(p.contrato),
  ]);
  if (result.error) return <Problem error={result.error} />;
  const { contract } = result.data;
  const today = todayIso();
  return (
    <>
      {crumbs}
      <PageHeader
        title="Nova medição"
        description={`Contrato ${contract.number} · ${contract.supplier.name}`}
        action={
          <Link href="/fiscalizacao/medicoes/nova" className={buttonClass('ghost')}>
            Trocar contrato
          </Link>
        }
      />
      <Card>
        <CardHeader
          title="Dados da medição"
          description="Fica em elaboração até ser registrada com a manifestação técnica."
        />
        <MeasurementForm
          action={createMeasurement}
          hidden={{ contractId: contract.id }}
          rows={measurementRows(contract.items ?? [])}
          inspections={inspections}
          initial={{ periodStart: addDaysIso(today, -29), periodEnd: today }}
          submitLabel="Salvar medição"
          idempotent
        />
      </Card>
    </>
  );
}
