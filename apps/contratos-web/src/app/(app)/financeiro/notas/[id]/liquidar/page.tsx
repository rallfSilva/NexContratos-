import type { CommitmentSummary, InvoiceDetail, WithholdingType } from '@nexmind/contracts';
import { formatDecimalBR } from '@nexmind/shared';
import { Card, CardHeader, PageHeader } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import { redirect } from 'next/navigation';
import { Denied, Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/contracts-ui';
import { todayIso } from '@/lib/inspection-ui';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { createLiquidation } from '../../../liquidacoes/actions';
import { LiquidationForm } from '../../../liquidacoes/liquidation-form';

export const metadata = { title: 'Liquidar nota · NexContratos' };

export default async function LiquidatePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<InvoiceDetail>(`/v1/invoices/${encodeURIComponent(id)}`)),
  ]);
  if (result.error) return <Problem error={result.error} />;
  if (!can(me, 'contracts:settlement:create')) return <Denied />;
  const n = result.data;
  if (n.status !== 'atestada') redirect(`/financeiro/notas/${n.id}`);
  const [commitments, types] = await Promise.all([
    load(() =>
      api<{ items: CommitmentSummary[] }>(
        `/v1/commitments?contractId=${encodeURIComponent(n.contract.id)}&status=ativo&limit=200`,
      ),
    ),
    load(() => api<{ items: WithholdingType[] }>('/v1/finance/withholding-types')),
  ]);
  if (commitments.error) return <Problem error={commitments.error} />;
  const label = `${n.number}${n.series ? `/${n.series}` : ''}`;
  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Financeiro' },
          { label: 'Notas fiscais', href: '/financeiro/notas' },
          { label, href: `/financeiro/notas/${n.id}` },
          { label: 'Liquidar' },
        ]}
      />
      <PageHeader
        title={`Liquidar a nota ${label}`}
        description={`Contrato ${n.contract.number} · ${n.contract.supplierName} · a liquidar ${formatMoney(n.balance.toLiquidateAmount)}`}
      />
      <Card>
        <CardHeader
          title="Dados da liquidação"
          description="Registre a liquidação já feita no sistema contábil. Quem registrou a nota não pode liquidá-la."
        />
        {commitments.data.items.length === 0 ? (
          <p className="p-5 text-sm text-fg-muted">
            O contrato não tem empenho com saldo disponível. Registre ou reforce um empenho antes de
            liquidar.
          </p>
        ) : (
          <LiquidationForm
            action={createLiquidation}
            invoiceId={n.id}
            contractId={n.contract.id}
            commitments={Object.fromEntries(
              commitments.data.items.map((c) => [
                c.id,
                `${c.number} · disponível ${formatMoney(c.balance.availableAmount)}`,
              ]),
            )}
            types={types.data?.items ?? []}
            initial={{
              liquidatedOn: todayIso(),
              grossAmount: formatDecimalBR(n.balance.toLiquidateAmount, 2),
            }}
          />
        )}
      </Card>
    </>
  );
}
