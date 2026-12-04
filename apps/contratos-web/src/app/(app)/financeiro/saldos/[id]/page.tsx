import type { ContractFinance } from '@nexmind/contracts';
import { buttonClass, Card, CardHeader, PageHeader, Stat, Table, Td, Th } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { FinanceDisclaimer, Warnings } from '@/components/finance-notes';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/contracts-ui';
import { formatDate } from '@/lib/format';
import { load } from '@/lib/load';

export const metadata = { title: 'Saldos do contrato · Financeiro · NexContratos' };

const ROWS: [keyof ContractFinance['balance'], string, string?][] = [
  ['originalValue', 'Valor original'],
  ['currentValue', 'Valor atual', 'Com aditivos, supressões e reajustes lançados no contrato'],
  ['committedAmount', 'Empenhado', 'Inicial mais reforços, menos anulações'],
  ['toCommitAmount', 'A empenhar', 'Valor atual sem empenho'],
  ['invoicedAmount', 'Faturado (notas válidas)'],
  ['attestedAmount', 'Atestado'],
  ['glosaAmount', 'Glosado (em vigor)'],
  ['liquidatedAmount', 'Liquidado'],
  ['deductionsAmount', 'Deduções na liquidação'],
  ['withheldAmount', 'Retido na fonte'],
  ['commitmentBalance', 'Saldo de empenho', 'Empenhado e ainda não liquidado'],
  ['toLiquidateAmount', 'A liquidar', 'Atestado, menos glosa, ainda não liquidado'],
  ['paidAmount', 'Pago'],
  ['toPayAmount', 'A pagar', 'Liquidado e ainda não pago'],
  ['contractBalance', 'Saldo do contrato', 'Valor atual menos o liquidado'],
];

export default async function ContractBalancePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const result = await load(() =>
    api<ContractFinance>(`/v1/contracts/${encodeURIComponent(id)}/finance`),
  );
  if (result.error) return <Problem error={result.error} />;
  const f = result.data;
  const b = f.balance;
  const q = `contrato=${f.contract.id}`;
  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Financeiro' },
          { label: 'Saldos', href: '/financeiro/saldos' },
          { label: f.contract.number },
        ]}
      />
      <PageHeader
        title={`Saldos do contrato ${f.contract.number}`}
        description={f.contract.supplierName}
        action={
          <Link href={`/contratos/${f.contract.id}`} className={buttonClass('secondary')}>
            Abrir contrato
          </Link>
        }
      />
      <Warnings items={f.warnings} />
      <p className="mb-6 text-sm text-fg-muted">
        O valor atual soma o livro de valores do contrato, com os aditivos, apostilas e reajustes
        formalizados na central de alterações
        {f.lastValueEntryOn ? ` (último lançamento em ${formatDate(f.lastValueEntryOn)})` : ''}.
      </p>
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Empenhado" value={formatMoney(b.committedAmount)} />
        <Stat label="Liquidado" value={formatMoney(b.liquidatedAmount)} />
        <Stat label="Pago" value={formatMoney(b.paidAmount)} />
        <Stat label="Saldo do contrato" value={formatMoney(b.contractBalance)} />
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Composição" />
          <Table>
            <tbody>
              {ROWS.map(([key, label, hint]) => (
                <tr key={key}>
                  <Td>
                    {label}
                    {hint ? <span className="block text-xs text-fg-muted">{hint}</span> : null}
                  </Td>
                  <Td className="text-right tabular-nums">{formatMoney(b[key])}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
        <Card>
          <CardHeader title="Atalhos" />
          <ul className="space-y-2 p-5 text-sm">
            {(
              [
                ['empenhos', 'Empenhos'],
                ['notas', 'Notas fiscais'],
                ['liquidacoes', 'Liquidações'],
                ['glosas', 'Glosas'],
              ] as const
            ).map(([path, label]) => (
              <li key={path}>
                <Link href={`/financeiro/${path}?${q}`} className="text-primary hover:underline">
                  {label} deste contrato
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      </div>
      <Card className="mt-6">
        <CardHeader
          title="Por exercício"
          description="Restos a pagar: o que ficou de exercícios anteriores."
        />
        <Table>
          <thead>
            <tr>
              <Th>Exercício</Th>
              <Th className="text-right">Empenhado</Th>
              <Th className="text-right">Liquidado</Th>
              <Th className="text-right">Pago</Th>
              <Th className="text-right">RP processados</Th>
              <Th className="text-right">RP não processados</Th>
            </tr>
          </thead>
          <tbody>
            {f.years.map((y) => (
              <tr key={y.year}>
                <Td>
                  {y.year}
                  <span className="block text-xs text-fg-muted">{y.commitments} empenho(s)</span>
                </Td>
                <Td className="text-right tabular-nums">{formatMoney(y.committedAmount)}</Td>
                <Td className="text-right tabular-nums">{formatMoney(y.liquidatedAmount)}</Td>
                <Td className="text-right tabular-nums">{formatMoney(y.paidAmount)}</Td>
                <Td className="text-right tabular-nums">{formatMoney(y.rpProcessedAmount)}</Td>
                <Td className="text-right tabular-nums">{formatMoney(y.rpUnprocessedAmount)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
      <FinanceDisclaimer text={f.disclaimer} />
    </>
  );
}
