import type { ContractDetail, InvoiceDetail } from '@nexmind/contracts';
import { formatDecimalBR } from '@nexmind/shared';
import { Card, CardHeader, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { redirect } from 'next/navigation';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { updateInvoice } from '../../actions';
import { InvoiceForm } from '../../invoice-form';
import { itemRows, measurementRows } from '../../rows';

export const metadata = { title: 'Editar nota fiscal · NexContratos' };

const br = (v: string) => formatDecimalBR(v, 2);

export default async function EditInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<InvoiceDetail>(`/v1/invoices/${encodeURIComponent(id)}`)),
  ]);
  if (result.error) return <Problem error={result.error} />;
  if (!can(me, 'contracts:invoice:create')) return <Denied />;
  const n = result.data;
  if (!['recebida', 'em_conferencia', 'aguardando_correcao'].includes(n.status)) {
    redirect(`/financeiro/notas/${n.id}`);
  }
  const [contract, measurements] = await Promise.all([
    load(() => api<ContractDetail>(`/v1/contracts/${encodeURIComponent(n.contract.id)}`)),
    measurementRows(n.contract.id, n.measurements),
  ]);
  if (contract.error) return <Problem error={contract.error} />;
  const label = `${n.number}${n.series ? `/${n.series}` : ''}`;
  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Financeiro' },
          { label: 'Notas fiscais', href: '/financeiro/notas' },
          { label, href: `/financeiro/notas/${n.id}` },
          { label: 'Editar' },
        ]}
      />
      <PageHeader
        title={`Editar nota ${label}`}
        description={`Contrato ${n.contract.number} · ${n.contract.supplierName}`}
      />
      <Card>
        <CardHeader title="Dados da nota" />
        <InvoiceForm
          action={updateInvoice}
          hidden={{ id: n.id, contractId: n.contract.id }}
          currentFile={Boolean(n.fileId)}
          initial={{
            kind: n.kind,
            number: n.number,
            series: n.series,
            accessKey: n.accessKey ?? '',
            issuerTaxId: n.issuerTaxId ?? '',
            issuerMismatchReason: n.issuerMismatchReason ?? '',
            issuedOn: n.issuedOn,
            receivedOn: n.receivedOn,
            competence: n.competence ?? '',
            periodStart: n.periodStart ?? '',
            periodEnd: n.periodEnd ?? '',
            grossAmount: br(n.grossAmount),
            discountAmount: br(n.discountAmount),
            reportedWithholdingsAmount: br(n.reportedWithholdingsAmount),
            description: n.description ?? '',
          }}
          items={itemRows(contract.data.items ?? [], n.items)}
          measurements={measurements}
          submitLabel="Salvar alterações"
        />
      </Card>
    </>
  );
}
