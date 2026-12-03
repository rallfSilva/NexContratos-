import {
  FINANCE_SITUATIONS,
  type FinanceDashboard,
  type FinanceSituation,
} from '@nexmind/contracts';
import {
  Badge,
  buttonClass,
  Card,
  CardHeader,
  EmptyState,
  Field,
  inputClass,
  PageHeader,
  Stat,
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
import { SITUATION_TONE } from '@/lib/finance-ui';
import { listHref } from '@/lib/form-data';
import { load } from '@/lib/load';

export const metadata = { title: 'Painel financeiro · NexContratos' };

export default async function FinanceDashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ ano?: string; situacao?: string }>;
}) {
  const p = await searchParams;
  const ano = /^\d{4}$/.test(p.ano ?? '') ? p.ano! : '';
  const situacao = p.situacao && p.situacao in FINANCE_SITUATIONS ? p.situacao : '';
  const qs = new URLSearchParams();
  if (ano) qs.set('year', ano);
  if (situacao) qs.set('situation', situacao);
  const result = await load(() =>
    api<FinanceDashboard>(`/v1/finance/dashboard${qs.size ? `?${qs}` : ''}`),
  );
  if (result.error) return <Problem error={result.error} />;
  const d = result.data;
  const t = d.totals;
  return (
    <>
      <Breadcrumb items={[{ label: 'Financeiro' }, { label: 'Painel' }]} />
      <PageHeader
        title="Painel financeiro"
        description={`Execução financeira dos contratos no exercício de ${d.year}: empenhado, liquidado, pago e o que precisa de atenção.`}
        action={
          <Link href="/financeiro/relatorios" className={buttonClass('secondary')}>
            Relatórios
          </Link>
        }
      />
      <form method="get" className="mb-4 flex flex-wrap items-end gap-3" role="search">
        <Field label="Exercício" htmlFor="ano">
          <input
            id="ano"
            name="ano"
            inputMode="numeric"
            defaultValue={ano || String(d.year)}
            className={`${inputClass} w-28`}
          />
        </Field>
        <Field label="Situação" htmlFor="situacao">
          <select id="situacao" name="situacao" defaultValue={situacao} className={inputClass}>
            <option value="">Todas</option>
            {Object.entries(FINANCE_SITUATIONS).map(([v, l]) => (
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

      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label={`Empenhado em ${d.year}`}
          value={formatMoney(t.yearCommitted)}
          hint={`Saldo de empenho ${formatMoney(t.yearAvailable)}`}
        />
        <Stat label={`Liquidado em ${d.year}`} value={formatMoney(t.yearLiquidated)} />
        <Stat label={`Pago em ${d.year}`} value={formatMoney(t.yearPaid)} />
        <Stat
          label="A pagar"
          value={formatMoney(t.toPayAmount)}
          hint="Liquidado e ainda não pago"
        />
      </div>
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Valor atual dos contratos" value={formatMoney(t.currentValue)} />
        <Stat
          label="A empenhar"
          value={formatMoney(t.toCommitAmount)}
          hint="Valor do contrato sem empenho"
        />
        <Stat label="Glosado" value={formatMoney(t.glosaAmount)} />
        <Stat label="Retido na fonte" value={formatMoney(t.withheldAmount)} />
      </div>

      <div className="mb-6 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader
            title="Situações"
            description="Contratos que precisam de atenção, segundo os prazos configurados."
          />
          <ul className="grid gap-2 p-5 sm:grid-cols-2">
            {(Object.keys(FINANCE_SITUATIONS) as FinanceSituation[]).map((s) => (
              <li key={s}>
                <Link
                  href={listHref('/financeiro', { ano }, { situacao: s })}
                  className="flex items-center justify-between rounded-lg border border-line px-3 py-2 text-sm hover:bg-hover/40"
                >
                  <span>{FINANCE_SITUATIONS[s]}</span>
                  <Badge tone={SITUATION_TONE[s]}>{d.situations[s] ?? 0}</Badge>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          <CardHeader title="Pendências" />
          <ul className="space-y-2 p-5 text-sm">
            <li>
              <Link href="/financeiro/notas?pendentes=1" className="text-primary hover:underline">
                {d.pendingInvoices} nota(s) em conferência ou aguardando atesto
              </Link>
            </li>
            <li>
              <Link
                href="/financeiro/glosas?situacao=proposta"
                className="text-primary hover:underline"
              >
                {d.pendingGlosas} glosa(s) aguardando análise ou decisão
              </Link>
            </li>
            <li>
              <Link href="/financeiro/pagamentos" className="text-primary hover:underline">
                Fila de pagamento em ordem cronológica
              </Link>
            </li>
          </ul>
        </Card>
      </div>

      <Card>
        <CardHeader title="Contratos" />
        {d.contracts.length === 0 ? (
          <EmptyState title="Nenhum contrato com movimento financeiro" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Contrato</Th>
                <Th className="text-right">Empenhado no exercício</Th>
                <Th className="text-right">Pago no exercício</Th>
                <Th className="text-right">Saldo do contrato</Th>
                <Th>Situação</Th>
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
                    <span className="block text-xs text-fg-muted">
                      {c.supplierName} · {c.unitName ?? c.organizationName}
                    </span>
                  </Td>
                  <Td className="text-right tabular-nums">{formatMoney(c.yearCommitted)}</Td>
                  <Td className="text-right tabular-nums">{formatMoney(c.yearPaid)}</Td>
                  <Td className="text-right tabular-nums">
                    {formatMoney(c.balance.contractBalance)}
                  </Td>
                  <Td>
                    <div className="flex flex-wrap gap-1">
                      {c.situations.map((s) => (
                        <Badge key={s} tone={SITUATION_TONE[s]}>
                          {FINANCE_SITUATIONS[s]}
                        </Badge>
                      ))}
                    </div>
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
