import { LIQUIDATION_STATUSES, type LiquidationSummary } from '@nexmind/contracts';
import {
  Badge,
  buttonClass,
  Card,
  EmptyState,
  Field,
  inputClass,
  PageHeader,
  Table,
  Td,
  Th,
} from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { FinanceDisclaimer } from '@/components/finance-notes';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/contracts-ui';
import { formatDate } from '@/lib/format';
import { load } from '@/lib/load';

export const metadata = { title: 'Liquidações · Financeiro · NexContratos' };

export default async function LiquidationsPage({
  searchParams,
}: {
  searchParams: Promise<{ situacao?: string; apagar?: string; contrato?: string; nota?: string }>;
}) {
  const p = await searchParams;
  const situacao = p.situacao && p.situacao in LIQUIDATION_STATUSES ? p.situacao : '';
  const apagar = p.apagar === '1';
  const qs = new URLSearchParams({ limit: '500' });
  if (situacao) qs.set('status', situacao);
  if (apagar) qs.set('toPay', 'true');
  if (p.contrato && /^[0-9a-f-]{36}$/i.test(p.contrato)) qs.set('contractId', p.contrato);
  if (p.nota && /^[0-9a-f-]{36}$/i.test(p.nota)) qs.set('invoiceId', p.nota);
  const result = await load(() => api<{ items: LiquidationSummary[] }>(`/v1/liquidations?${qs}`));
  return (
    <>
      <Breadcrumb items={[{ label: 'Financeiro' }, { label: 'Liquidações' }]} />
      <PageHeader
        title="Liquidações"
        description="Liquidações das notas atestadas, com retenções na fonte e o saldo a pagar. Para liquidar, abra a nota atestada."
      />
      <form method="get" className="mb-4 flex flex-wrap items-end gap-3" role="search">
        <Field label="Situação" htmlFor="situacao">
          <select id="situacao" name="situacao" defaultValue={situacao} className={inputClass}>
            <option value="">Todas</option>
            {Object.entries(LIQUIDATION_STATUSES).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" name="apagar" value="1" defaultChecked={apagar} />
          Só com saldo a pagar
        </label>
        <button type="submit" className={buttonClass('secondary')}>
          Filtrar
        </button>
      </form>
      {result.error ? (
        <Problem error={result.error} />
      ) : (
        <Card>
          {result.data.items.length === 0 ? (
            <EmptyState title="Nenhuma liquidação encontrada" />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Liquidação</Th>
                  <Th>Contrato e nota</Th>
                  <Th className="text-right">Bruto</Th>
                  <Th className="text-right">Retido</Th>
                  <Th className="text-right">A pagar</Th>
                  <Th>Situação</Th>
                </tr>
              </thead>
              <tbody>
                {result.data.items.map((l) => (
                  <tr key={l.id}>
                    <Td>
                      <Link
                        href={`/financeiro/liquidacoes/${l.id}`}
                        className="font-medium text-primary hover:underline"
                      >
                        {l.documentNumber}
                      </Link>
                      <span className="block text-xs text-fg-muted">
                        {formatDate(l.liquidatedOn)} · empenho {l.commitment.number}
                      </span>
                    </Td>
                    <Td>
                      {l.contract.number} · nota {l.invoice.number}
                      <span className="block text-xs text-fg-muted">{l.contract.supplierName}</span>
                    </Td>
                    <Td className="text-right tabular-nums">{formatMoney(l.grossAmount)}</Td>
                    <Td className="text-right tabular-nums">{formatMoney(l.withheldAmount)}</Td>
                    <Td className="text-right tabular-nums">{formatMoney(l.toPayAmount)}</Td>
                    <Td>
                      <Badge tone={l.status === 'registrada' ? 'ok' : 'neutral'}>
                        {LIQUIDATION_STATUSES[l.status]}
                      </Badge>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      )}
      <FinanceDisclaimer />
    </>
  );
}
