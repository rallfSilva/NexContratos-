import type { ContractDetail, SupplierDetail } from '@nexmind/contracts';
import { Card, PageHeader } from '@nexmind/ui';
import { notFound } from 'next/navigation';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { load } from '@/lib/load';
import { updateContract } from '../../actions';
import { ContractForm } from '../../contract-form';
import { contractFormOptions } from '../../form-data';

const REPRESENTATIVE_KINDS: string[] = ['representante_legal', 'procurador', 'preposto'];

export const metadata = { title: 'Editar contrato · NexContratos' };

export default async function EditContractPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const result = await load(() => api<ContractDetail>(`/v1/contracts/${encodeURIComponent(id)}`));
  if (result.error?.problem.status === 404 || result.error?.problem.status === 400) notFound();
  if (result.error) return <Problem error={result.error} />;
  const c = result.data;
  if (!c.can.edit) return <Denied />;
  const [options, supplier] = await Promise.all([
    load(contractFormOptions),
    load(() => api<SupplierDetail>(`/v1/suppliers/${c.supplier.id}`)),
  ]);
  if (options.error) return <Problem error={options.error} />;
  // Representantes do fornecedor atual; o escolhido aparece mesmo se o cadastro mudou.
  const representatives = (supplier.data?.contacts ?? [])
    .filter((x) => REPRESENTATIVE_KINDS.includes(x.kind) || x.id === c.supplierRepresentative?.id)
    .map((x) => ({ id: x.id, name: x.name, jobTitle: x.jobTitle }));
  if (
    c.supplierRepresentative &&
    !representatives.some((r) => r.id === c.supplierRepresentative!.id)
  ) {
    representatives.push({
      id: c.supplierRepresentative.id,
      name: c.supplierRepresentative.name,
      jobTitle: null,
    });
  }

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
            version: c.version,
            organizationId: c.organization.id,
            managingUnitId: c.managingUnit?.id ?? null,
            supplierId: c.supplier.id,
            supplierRepresentativeId: c.supplierRepresentative?.id ?? null,
            representatives,
            number: c.number,
            year: String(c.year),
            instrumentType: c.instrumentType,
            instrumentNumber: c.instrumentNumber,
            processNumber: c.processNumber,
            procurementNumber: c.procurementNumber,
            object: c.object,
            objectDetails: c.objectDetails,
            categoryId: c.category.id,
            characteristicIds: c.characteristics.map((x) => x.id),
            procurementOrigin: c.procurementOrigin,
            biddingModality: c.biddingModality,
            biddingNumber: c.biddingNumber,
            biddingYear: c.biddingYear === null ? null : String(c.biddingYear),
            legalRegime: c.legalRegime,
            legalBasis: c.legalBasis,
            legalArticle: c.legalArticle,
            legalItem: c.legalItem,
            pncpControlNumber: c.pncpControlNumber,
            pncpUrl: c.pncpUrl,
            pncpPurchaseCnpj: c.pncpPurchaseCnpj,
            pncpPurchaseYear: c.pncpPurchaseYear === null ? null : String(c.pncpPurchaseYear),
            pncpPurchaseSequence:
              c.pncpPurchaseSequence === null ? null : String(c.pncpPurchaseSequence),
            pncpAtaSequence: c.pncpAtaSequence === null ? null : String(c.pncpAtaSequence),
            globalValue: c.globalValue ?? '',
            estimatedValue: c.estimatedValue,
            baseDate: c.baseDate,
            financialNotes: c.financialNotes,
            signedOn: c.signedOn,
            publishedOn: c.publishedOn,
            startsOn: c.startsOn,
            endsOn: c.endsOn,
            executionStartsOn: c.executionStartsOn,
            expectedEndOn: c.expectedEndOn,
            termQuantity: c.termQuantity === null ? null : String(c.termQuantity),
            termUnit: c.termUnit,
            validityRegime: c.validityRegime,
            extensionPossibility: c.extensionPossibility,
            termNotes: c.termNotes,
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
