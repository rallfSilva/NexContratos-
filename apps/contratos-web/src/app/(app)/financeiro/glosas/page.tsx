import { GLOSA_STATUSES, type GlosaSummary } from '@nexmind/contracts';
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
import { GLOSA_STATUS_TONE } from '@/lib/finance-ui';
import { formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';

export const metadata = { title: 'Glosas · Financeiro · NexContratos' };

export default async function GlosasPage({
  searchParams,
}: {
  searchParams: Promise<{ situacao?: string; contrato?: string; nota?: string }>;
}) {
  const p = await searchParams;
  const situacao = p.situacao && p.situacao in GLOSA_STATUSES ? p.situacao : '';
  const qs = new URLSearchParams({ limit: '500' });
  if (situacao) qs.set('status', situacao);
  if (p.contrato && /^[0-9a-f-]{36}$/i.test(p.contrato)) qs.set('contractId', p.contrato);
  if (p.nota && /^[0-9a-f-]{36}$/i.test(p.nota)) qs.set('invoiceId', p.nota);
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<{ items: GlosaSummary[] }>(`/v1/glosas?${qs}`)),
  ]);
  return (
    <>
      <Breadcrumb items={[{ label: 'Financeiro' }, { label: 'Glosas' }]} />
      <PageHeader
        title="Glosas"
        description="Descontos por execução em desacordo com o contrato. O gestor ou fiscal propõe, a decisão é de outra pessoa, e a glosa efetivada reduz o valor a liquidar."
        action={
          can(me, 'contracts:glosa:propose') ? (
            <Link href="/financeiro/glosas/nova" className={buttonClass('primary')}>
              Propor glosa
            </Link>
          ) : null
        }
      />
      <form method="get" className="mb-4 flex flex-wrap items-end gap-3" role="search">
        <Field label="Situação" htmlFor="situacao">
          <select id="situacao" name="situacao" defaultValue={situacao} className={inputClass}>
            <option value="">Todas</option>
            {Object.entries(GLOSA_STATUSES).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <button type="submit" className={buttonClass('secondary')}>
          Filtrar
        </button>
      </form>
      {result.error ? (
        <Problem error={result.error} />
      ) : (
        <Card>
          {result.data.items.length === 0 ? (
            <EmptyState title="Nenhuma glosa encontrada" />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Glosa</Th>
                  <Th>Contrato</Th>
                  <Th>Sobre</Th>
                  <Th className="text-right">Valor</Th>
                  <Th>Situação</Th>
                </tr>
              </thead>
              <tbody>
                {result.data.items.map((g) => (
                  <tr key={g.id}>
                    <Td>
                      <Link
                        href={`/financeiro/glosas/${g.id}`}
                        className="font-medium text-primary hover:underline"
                      >
                        {g.number}/{g.year}
                      </Link>
                      <span className="block text-xs text-fg-muted">
                        {formatDateTime(g.createdAt)}
                      </span>
                    </Td>
                    <Td>
                      {g.contract.number}
                      <span className="block text-xs text-fg-muted">{g.contract.supplierName}</span>
                    </Td>
                    <Td>
                      {g.invoice
                        ? `Nota ${g.invoice.number}${g.invoice.series ? `/${g.invoice.series}` : ''}`
                        : g.measurement
                          ? `Medição ${g.measurement.number}/${g.measurement.year}`
                          : '—'}
                    </Td>
                    <Td className="text-right tabular-nums">
                      {formatMoney(g.amount)}
                      {g.reversalAmount ? (
                        <span className="block text-xs text-fg-muted">
                          revertido {formatMoney(g.reversalAmount)}
                        </span>
                      ) : null}
                    </Td>
                    <Td>
                      <Badge tone={GLOSA_STATUS_TONE[g.status] ?? 'neutral'}>
                        {GLOSA_STATUSES[g.status]}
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
