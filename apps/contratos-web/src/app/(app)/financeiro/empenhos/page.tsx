import {
  COMMITMENT_BALANCE_STATUSES,
  COMMITMENT_KINDS,
  type CommitmentSummary,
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
import { COMMITMENT_STATUS_TONE } from '@/lib/finance-ui';
import { formatDate } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';

export const metadata = { title: 'Empenhos · Financeiro · NexContratos' };

export default async function CommitmentsPage({
  searchParams,
}: {
  searchParams: Promise<{ situacao?: string; ano?: string; q?: string; contrato?: string }>;
}) {
  const p = await searchParams;
  const situacao = p.situacao && p.situacao in COMMITMENT_BALANCE_STATUSES ? p.situacao : '';
  const ano = /^\d{4}$/.test(p.ano ?? '') ? p.ano! : '';
  const q = (p.q ?? '').trim().slice(0, 100);
  const qs = new URLSearchParams({ limit: '500' });
  if (situacao) qs.set('status', situacao);
  if (ano) qs.set('year', ano);
  if (q) qs.set('q', q);
  if (p.contrato && /^[0-9a-f-]{36}$/i.test(p.contrato)) qs.set('contractId', p.contrato);
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<{ items: CommitmentSummary[] }>(`/v1/commitments?${qs}`)),
  ]);
  return (
    <>
      <Breadcrumb items={[{ label: 'Financeiro' }, { label: 'Empenhos' }]} />
      <PageHeader
        title="Empenhos"
        description="Notas de empenho emitidas no sistema contábil, com reforços, anulações e o saldo disponível para liquidar."
        action={
          can(me, 'contracts:commitment:create') ? (
            <Link href="/financeiro/empenhos/novo" className={buttonClass('primary')}>
              Novo empenho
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
        <Field label="Exercício" htmlFor="ano">
          <input
            id="ano"
            name="ano"
            inputMode="numeric"
            defaultValue={ano}
            className={`${inputClass} w-28`}
          />
        </Field>
        <Field label="Situação" htmlFor="situacao">
          <select id="situacao" name="situacao" defaultValue={situacao} className={inputClass}>
            <option value="">Todas</option>
            {Object.entries(COMMITMENT_BALANCE_STATUSES).map(([v, l]) => (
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
            <EmptyState title="Nenhum empenho encontrado" />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Empenho</Th>
                  <Th>Contrato</Th>
                  <Th className="text-right">Empenhado</Th>
                  <Th className="text-right">Liquidado</Th>
                  <Th className="text-right">Disponível</Th>
                  <Th>Situação</Th>
                </tr>
              </thead>
              <tbody>
                {result.data.items.map((c) => (
                  <tr key={c.id}>
                    <Td>
                      <Link
                        href={`/financeiro/empenhos/${c.id}`}
                        className="font-medium text-primary hover:underline"
                      >
                        {c.number}
                      </Link>
                      <span className="block text-xs text-fg-muted">
                        {COMMITMENT_KINDS[c.kind]} · {formatDate(c.issuedOn)}
                      </span>
                    </Td>
                    <Td>
                      {c.contract.number}
                      <span className="block text-xs text-fg-muted">{c.contract.supplierName}</span>
                    </Td>
                    <Td className="text-right tabular-nums">
                      {formatMoney(c.balance.committedAmount)}
                    </Td>
                    <Td className="text-right tabular-nums">
                      {formatMoney(c.balance.liquidatedAmount)}
                    </Td>
                    <Td className="text-right tabular-nums">
                      {formatMoney(c.balance.availableAmount)}
                    </Td>
                    <Td>
                      <Badge tone={COMMITMENT_STATUS_TONE[c.balance.status]}>
                        {COMMITMENT_BALANCE_STATUSES[c.balance.status]}
                      </Badge>
                      {c.rpStatus !== 'nao_inscrito' ? (
                        <span className="mt-1 block text-xs text-fg-muted">
                          {c.rpStatus === 'processado' ? 'RP processado' : 'RP não processado'}
                        </span>
                      ) : null}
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
