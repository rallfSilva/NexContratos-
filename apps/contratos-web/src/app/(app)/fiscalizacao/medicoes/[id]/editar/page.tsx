import type { MeasurementDetail } from '@nexmind/contracts';
import { Card, CardHeader, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { redirect } from 'next/navigation';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { contractTeam } from '../../../team';
import { updateMeasurement } from '../../actions';
import { MeasurementForm } from '../../measurement-form';
import { inspectionOptions } from '../../options';
import { measurementRows } from '../../rows';

export const metadata = { title: 'Editar medição · NexContratos' };

export default async function EditMeasurementPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<MeasurementDetail>(`/v1/measurements/${encodeURIComponent(id)}`)),
  ]);
  if (result.error) return <Problem error={result.error} />;
  const m = result.data;
  if (!can(me, 'contracts:measurement:create') || m.myDesignationRoles.length === 0) {
    return <Denied />;
  }
  if (m.status !== 'rascunho' && m.status !== 'devolvida')
    redirect(`/fiscalizacao/medicoes/${m.id}`);
  const [contract, inspections] = await Promise.all([
    load(() => contractTeam(m.contract.id)),
    inspectionOptions(m.contract.id),
  ]);
  if (contract.error) return <Problem error={contract.error} />;
  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Fiscalização', href: '/fiscalizacao' },
          { label: 'Medições', href: '/fiscalizacao/medicoes' },
          { label: `${m.number}/${m.year}`, href: `/fiscalizacao/medicoes/${m.id}` },
          { label: 'Editar' },
        ]}
      />
      <PageHeader
        title={`Editar medição ${m.number}/${m.year}`}
        description={`Contrato ${m.contract.number} · ${m.contract.supplierName}`}
      />
      <Card>
        <CardHeader title="Dados da medição" />
        <MeasurementForm
          action={updateMeasurement}
          hidden={{ id: m.id }}
          rows={measurementRows(contract.data.contract.items ?? [], m.items)}
          inspections={inspections}
          initial={{
            periodStart: m.periodStart,
            periodEnd: m.periodEnd,
            inspectionId: m.inspection?.id ?? '',
            notes: m.notes ?? '',
            pendingIssues: m.pendingIssues ?? '',
          }}
          submitLabel="Salvar alterações"
        />
      </Card>
    </>
  );
}
