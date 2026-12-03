import {
  INVOICE_FINANCIAL_STATUSES,
  INVOICE_KINDS,
  INVOICE_STATUSES,
  type InvoiceSummary,
} from '@nexmind/contracts';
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
import { INVOICE_FINANCIAL_TONE, INVOICE_STATUS_TONE } from '@/lib/finance-ui';
import { formatDate } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';

export const metadata = { title: 'Notas fiscais · Financeiro · NexContratos' };

export default async function InvoicesPage({
  searchParams,
}: {
  searchParams: Promise<{
    situacao?: string;
    financeira?: string;
    pendentes?: string;
    q?: string;
    contrato?: string;
  }>;
}) {
  const p = await searchParams;
  const situacao = p.situacao && p.situacao in INVOICE_STATUSES ? p.situacao : '';
  const financeira = p.financeira && p.financeira in INVOICE_FINANCIAL_STATUSES ? p.financeira : '';
  const pendentes = p.pendentes === '1';
  const q = (p.q ?? '').trim().slice(0, 100);
  const qs = new URLSearchParams({ limit: '500' });
  if (situacao) qs.set('status', situacao);
  if (financeira) qs.set('financialStatus', financeira);
  if (pendentes) qs.set('pending', 'true');
  if (q) qs.set('q', q);
  if (p.contrato && /^[0-9a-f-]{36}$/i.test(p.contrato)) qs.set('contractId', p.contrato);
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<{ items: InvoiceSummary[] }>(`/v1/invoices?${qs}`)),
  ]);
  return (
    <>
      <Breadcrumb items={[{ label: 'Financeiro' }, { label: 'Notas fiscais' }]} />
      <PageHeader
        title="Notas fiscais"
        description="Documentos de cobrança recebidos: conferência pelo financeiro, atesto do gestor ou fiscal e acompanhamento até o pagamento."
        action={
          can(me, 'contracts:invoice:create') ? (
            <Link href="/financeiro/notas/nova" className={buttonClass('primary')}>
              Registrar nota
            </Link>
          ) : null
        }
      />
      <form method="get" className="mb-4 flex flex-wrap items-end gap-3" role="search">
        <Field label="Buscar" htmlFor="q">
          <input
            id="q"
            name="q"
            defaultValue={q}
            placeholder="Número, contrato ou fornecedor"
            className={inputClass}
          />
        </Field>
        <Field label="Conferência" htmlFor="situacao">
          <select id="situacao" name="situacao" defaultValue={situacao} className={inputClass}>
            <option value="">Todas</option>
            {Object.entries(INVOICE_STATUSES).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Situação financeira" htmlFor="financeira">
          <select
            id="financeira"
            name="financeira"
            defaultValue={financeira}
            className={inputClass}
          >
            <option value="">Todas</option>
            {Object.entries(INVOICE_FINANCIAL_STATUSES).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" name="pendentes" value="1" defaultChecked={pendentes} />
          Só pendentes de conferência ou atesto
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
            <EmptyState title="Nenhuma nota encontrada" />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Nota</Th>
                  <Th>Contrato</Th>
                  <Th className="text-right">Líquido</Th>
                  <Th className="text-right">A liquidar</Th>
                  <Th>Situação</Th>
                </tr>
              </thead>
              <tbody>
                {result.data.items.map((n) => (
                  <tr key={n.id}>
                    <Td>
                      <Link
                        href={`/financeiro/notas/${n.id}`}
                        className="font-medium text-primary hover:underline"
                      >
                        {n.number}
                        {n.series ? `/${n.series}` : ''}
                      </Link>
                      <span className="block text-xs text-fg-muted">
                        {INVOICE_KINDS[n.kind]} · recebida em {formatDate(n.receivedOn)}
                      </span>
                    </Td>
                    <Td>
                      {n.contract.number}
                      <span className="block text-xs text-fg-muted">{n.contract.supplierName}</span>
                    </Td>
                    <Td className="text-right tabular-nums">{formatMoney(n.netAmount)}</Td>
                    <Td className="text-right tabular-nums">
                      {formatMoney(n.balance.toLiquidateAmount)}
                    </Td>
                    <Td>
                      <div className="flex flex-wrap gap-1">
                        <Badge tone={INVOICE_STATUS_TONE[n.status]}>
                          {INVOICE_STATUSES[n.status]}
                        </Badge>
                        {n.status === 'atestada' ? (
                          <Badge tone={INVOICE_FINANCIAL_TONE[n.balance.financialStatus]}>
                            {INVOICE_FINANCIAL_STATUSES[n.balance.financialStatus]}
                          </Badge>
                        ) : null}
                      </div>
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
