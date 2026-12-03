import { PAYMENT_STATUSES, type PaymentQueueEntry, type PaymentSummary } from '@nexmind/contracts';
import {
  Badge,
  buttonClass,
  Card,
  CardHeader,
  EmptyState,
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
import { listHref } from '@/lib/form-data';
import { load } from '@/lib/load';

export const metadata = { title: 'Pagamentos · Financeiro · NexContratos' };

export default async function PaymentsPage({
  searchParams,
}: {
  searchParams: Promise<{ ver?: string; fora?: string }>;
}) {
  const p = await searchParams;
  const ver = p.ver === 'pagos' ? 'pagos' : 'fila';
  const fora = p.fora === '1';
  const qs = new URLSearchParams({ limit: '500' });
  if (fora) qs.set('outOfOrder', 'true');
  const [queue, payments] = await Promise.all([
    ver === 'fila'
      ? load(() => api<{ items: PaymentQueueEntry[] }>('/v1/finance/payment-queue?limit=500'))
      : null,
    ver === 'pagos' ? load(() => api<{ items: PaymentSummary[] }>(`/v1/payments?${qs}`)) : null,
  ]);
  const tab = (key: string, label: string) => (
    <Link
      href={listHref('/financeiro/pagamentos', {}, { ver: key === 'fila' ? undefined : key })}
      aria-current={ver === key ? 'page' : undefined}
      className={buttonClass(ver === key ? 'primary' : 'secondary')}
    >
      {label}
    </Link>
  );
  return (
    <>
      <Breadcrumb items={[{ label: 'Financeiro' }, { label: 'Pagamentos' }]} />
      <PageHeader
        title="Pagamentos"
        description="Fila por ordem cronológica de exigibilidade, por entidade e fonte de recursos (art. 141 da Lei 14.133/2021), e os pagamentos registrados."
      />
      <nav className="mb-4 flex flex-wrap gap-2" aria-label="Visões">
        {tab('fila', 'Ordem cronológica')}
        {tab('pagos', 'Pagamentos registrados')}
      </nav>
      {queue ? (
        queue.error ? (
          <Problem error={queue.error} />
        ) : (
          <Card>
            <CardHeader
              title="Fila de pagamento"
              description="Liquidações com saldo a pagar. Pagar fora desta ordem exige justificativa."
            />
            {queue.data.items.length === 0 ? (
              <EmptyState title="Nenhuma liquidação aguardando pagamento" />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Posição</Th>
                    <Th>Entidade e fonte</Th>
                    <Th>Liquidação</Th>
                    <Th>Contrato</Th>
                    <Th className="text-right">A pagar</Th>
                  </tr>
                </thead>
                <tbody>
                  {queue.data.items.map((q) => (
                    <tr key={q.liquidation.id}>
                      <Td className="tabular-nums">{q.position}º</Td>
                      <Td>
                        {q.organization.name}
                        <span className="block text-xs text-fg-muted">
                          {q.fundingSource ?? 'Fonte não informada'}
                        </span>
                      </Td>
                      <Td>
                        <Link
                          href={`/financeiro/liquidacoes/${q.liquidation.id}`}
                          className="text-primary hover:underline"
                        >
                          {q.liquidation.documentNumber}
                        </Link>
                        <span className="block text-xs text-fg-muted">
                          {formatDate(q.liquidation.liquidatedOn)} · nota {q.invoice.number}
                        </span>
                      </Td>
                      <Td>
                        {q.contract.number}
                        <span className="block text-xs text-fg-muted">
                          {q.contract.supplierName}
                        </span>
                      </Td>
                      <Td className="text-right tabular-nums">{formatMoney(q.toPayAmount)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        )
      ) : null}
      {payments ? (
        <>
          <form method="get" className="mb-4 flex flex-wrap items-end gap-3" role="search">
            <input type="hidden" name="ver" value="pagos" />
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" name="fora" value="1" defaultChecked={fora} />
              Só pagos fora da ordem cronológica
            </label>
            <button type="submit" className={buttonClass('secondary')}>
              Filtrar
            </button>
          </form>
          {payments.error ? (
            <Problem error={payments.error} />
          ) : (
            <Card>
              {payments.data.items.length === 0 ? (
                <EmptyState title="Nenhum pagamento encontrado" />
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <Th>Ordem bancária</Th>
                      <Th>Contrato e nota</Th>
                      <Th className="text-right">Pago</Th>
                      <Th className="text-right">Retenções</Th>
                      <Th>Situação</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {payments.data.items.map((x) => (
                      <tr key={x.id}>
                        <Td>
                          <Link
                            href={`/financeiro/pagamentos/${x.id}`}
                            className="font-medium text-primary hover:underline"
                          >
                            {x.documentNumber}
                          </Link>
                          <span className="block text-xs text-fg-muted">
                            {formatDate(x.paidOn)}
                          </span>
                        </Td>
                        <Td>
                          {x.contract.number} · nota {x.invoice.number}
                          <span className="block text-xs text-fg-muted">
                            {x.contract.supplierName}
                          </span>
                        </Td>
                        <Td className="text-right tabular-nums">{formatMoney(x.netAmount)}</Td>
                        <Td className="text-right tabular-nums">{formatMoney(x.withheldAmount)}</Td>
                        <Td>
                          <div className="flex flex-wrap gap-1">
                            <Badge tone={x.status === 'registrado' ? 'ok' : 'neutral'}>
                              {PAYMENT_STATUSES[x.status]}
                            </Badge>
                            {x.outOfOrder ? <Badge tone="warn">Fora da ordem</Badge> : null}
                          </div>
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Card>
          )}
        </>
      ) : null}
      <FinanceDisclaimer />
    </>
  );
}
