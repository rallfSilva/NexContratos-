import type { FinanceDashboard } from '@nexmind/contracts';
import { Card, EmptyState, PageHeader, Table, Td, Th } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { FinanceDisclaimer } from '@/components/finance-notes';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/contracts-ui';
import { load } from '@/lib/load';

export const metadata = { title: 'Saldos · Financeiro · NexContratos' };

/** Saldos por contrato, calculados a partir dos movimentos (nunca gravados). */
export default async function BalancesPage() {
  const result = await load(() => api<FinanceDashboard>('/v1/finance/dashboard'));
  if (result.error) return <Problem error={result.error} />;
  const d = result.data;
  return (
    <>
      <Breadcrumb items={[{ label: 'Financeiro' }, { label: 'Saldos' }]} />
      <PageHeader
        title="Saldos"
        description="Valor atual, empenhado, liquidado e pago de cada contrato. Os saldos são calculados a partir dos lançamentos, nunca digitados."
      />
      <Card>
        {d.contracts.length === 0 ? (
          <EmptyState title="Nenhum contrato com movimento financeiro" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Contrato</Th>
                <Th className="text-right">Valor atual</Th>
                <Th className="text-right">Empenhado</Th>
                <Th className="text-right">Liquidado</Th>
                <Th className="text-right">Pago</Th>
                <Th className="text-right">Saldo do contrato</Th>
              </tr>
            </thead>
            <tbody>
              {d.contracts.map((c) => (
                <tr key={c.id}>
                  <Td>
                    <Link
                      href={`/financeiro/saldos/${c.id}`}
                      className="font-medium text-primary hover:underline"
                    >
                      {c.number}
                    </Link>
                    <span className="block text-xs text-fg-muted">{c.supplierName}</span>
                  </Td>
                  <Td className="text-right tabular-nums">{formatMoney(c.balance.currentValue)}</Td>
                  <Td className="text-right tabular-nums">
                    {formatMoney(c.balance.committedAmount)}
                  </Td>
                  <Td className="text-right tabular-nums">
                    {formatMoney(c.balance.liquidatedAmount)}
                  </Td>
                  <Td className="text-right tabular-nums">{formatMoney(c.balance.paidAmount)}</Td>
                  <Td className="text-right tabular-nums">
                    {formatMoney(c.balance.contractBalance)}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      <FinanceDisclaimer text={d.disclaimer} />
    </>
  );
}
