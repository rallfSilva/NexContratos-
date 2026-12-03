import type { ContractDetail } from '@nexmind/contracts';
import { Card, PageHeader } from '@nexmind/ui';
import { notFound } from 'next/navigation';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { load } from '@/lib/load';
import { updateContract } from '../../actions';
import { ContractForm } from '../../contract-form';
import { contractFormOptions } from '../../form-data';

export const metadata = { title: 'Editar contrato · NexContratos' };

export default async function EditContractPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const result = await load(() => api<ContractDetail>(`/v1/contracts/${encodeURIComponent(id)}`));
  if (result.error?.problem.status === 404 || result.error?.problem.status === 400) notFound();
  if (result.error) return <Problem error={result.error} />;
  const c = result.data;
  if (!c.can.edit) return <Denied />;
  const options = await load(contractFormOptions);
  if (options.error) return <Problem error={options.error} />;

  return (
    <>
      <PageHeader title={`Editar contrato ${c.number}`} description={c.supplier.name} />
      <Card className="p-5">
        <ContractForm
          action={updateContract}
          {...options.data}
          initial={{
            id: c.id,
            status: c.status,
            organizationId: c.organization.id,
            managingUnitId: c.managingUnit?.id ?? null,
            supplierId: c.supplier.id,
            number: c.number,
            processNumber: c.processNumber,
            object: c.object,
            categoryId: c.category.id,
            procurementOrigin: c.procurementOrigin,
            biddingModality: c.biddingModality,
            version: c.version,
            signedOn: c.signedOn,
            startsOn: c.startsOn,
            endsOn: c.endsOn,
            globalValue: c.globalValue ?? '',
            notes: c.notes,
            items: c.items.map((i) => ({
              description: i.description,
              unit: i.unit,
              quantity: i.quantity,
              unitPrice: i.unitPrice ?? '',
            })),
          }}
        />
      </Card>
    </>
  );
}
