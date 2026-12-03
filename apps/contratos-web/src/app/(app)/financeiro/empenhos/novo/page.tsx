import { buttonClass, Card, CardHeader, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { todayIso } from '@/lib/inspection-ui';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import type { ContractDetail } from '@nexmind/contracts';
import { ContractPicker, isUuid } from '../../../fiscalizacao/contract-picker';
import { createCommitment } from '../actions';
import { CommitmentForm } from '../commitment-form';

export const metadata = { title: 'Novo empenho · NexContratos' };

export default async function NewCommitmentPage({
  searchParams,
}: {
  searchParams: Promise<{ contrato?: string }>;
}) {
  const p = await searchParams;
  const me = await getMe();
  if (!can(me, 'contracts:commitment:create')) return <Denied />;
  const crumbs = (
    <Breadcrumb
      items={[
        { label: 'Financeiro' },
        { label: 'Empenhos', href: '/financeiro/empenhos' },
        { label: 'Novo' },
      ]}
    />
  );
  if (!isUuid(p.contrato)) {
    return (
      <>
        {crumbs}
        <PageHeader
          title="Novo empenho"
          description="Todo empenho é vinculado a um contrato. Escolha o contrato."
        />
        <ContractPicker />
      </>
    );
  }
  const result = await load(() =>
    api<ContractDetail>(`/v1/contracts/${encodeURIComponent(p.contrato!)}`),
  );
  if (result.error) return <Problem error={result.error} />;
  const contract = result.data;
  return (
    <>
      {crumbs}
      <PageHeader
        title="Novo empenho"
        description={`Contrato ${contract.number} · ${contract.supplier.name}`}
        action={
          <Link href="/financeiro/empenhos/novo" className={buttonClass('ghost')}>
            Trocar contrato
          </Link>
        }
      />
      <Card>
        <CardHeader
          title="Dados do empenho"
          description="Registre o empenho já emitido no sistema contábil do órgão."
        />
        <CommitmentForm
          action={createCommitment}
          hidden={{ contractId: contract.id }}
          initial={{ issuedOn: todayIso(), kind: 'ordinario' }}
          rows={(contract.items ?? []).map((it) => ({
            contractItemId: it.id,
            label: `${it.position}. ${it.description} (${it.unit})`,
            amount: '',
          }))}
          mode="create"
          submitLabel="Registrar empenho"
        />
      </Card>
    </>
  );
}
