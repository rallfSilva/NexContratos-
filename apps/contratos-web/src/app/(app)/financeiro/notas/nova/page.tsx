import type { ContractDetail } from '@nexmind/contracts';
import { buttonClass, Card, CardHeader, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { todayIso } from '@/lib/inspection-ui';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { ContractPicker, isUuid } from '../../../fiscalizacao/contract-picker';
import { createInvoice } from '../actions';
import { InvoiceForm } from '../invoice-form';
import { itemRows, measurementRows } from '../rows';

export const metadata = { title: 'Registrar nota fiscal · NexContratos' };

export default async function NewInvoicePage({
  searchParams,
}: {
  searchParams: Promise<{ contrato?: string }>;
}) {
  const p = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:invoice:create')) return <Denied />;
  const crumbs = (
    <Breadcrumb
      items={[
        { label: 'Financeiro' },
        { label: 'Notas fiscais', href: '/financeiro/notas' },
        { label: 'Registrar' },
      ]}
    />
  );
  if (!isUuid(p.contrato)) {
    return (
      <>
        {crumbs}
        <PageHeader title="Registrar nota fiscal" description="Escolha o contrato cobrado." />
        <ContractPicker />
      </>
    );
  }
  const [result, measurements] = await Promise.all([
    load(() => api<ContractDetail>(`/v1/contracts/${encodeURIComponent(p.contrato!)}`)),
    measurementRows(p.contrato),
  ]);
  if (result.error) return <Problem error={result.error} />;
  const contract = result.data;
  const today = todayIso();
  return (
    <>
      {crumbs}
      <PageHeader
        title="Registrar nota fiscal"
        description={`Contrato ${contract.number} · ${contract.supplier.name}`}
        action={
          <Link href="/financeiro/notas/nova" className={buttonClass('ghost')}>
            Trocar contrato
          </Link>
        }
      />
      <Card>
        <CardHeader
          title="Dados da nota"
          description="A nota entra como recebida e segue para conferência do financeiro e atesto do gestor ou fiscal."
        />
        <InvoiceForm
          action={createInvoice}
          hidden={{ contractId: contract.id }}
          initial={{ issuedOn: today, receivedOn: today, kind: 'nfse' }}
          items={itemRows(contract.items ?? [])}
          measurements={measurements}
          submitLabel="Registrar nota"
          idempotent
        />
      </Card>
    </>
  );
}
