import {
  COMMITMENT_BALANCE_STATUSES,
  COMMITMENT_KINDS,
  COMMITMENT_MOVEMENT_KINDS,
  type CommitmentDetail,
  RP_STATUSES,
} from '@nexmind/contracts';
import { Badge, buttonClass, Card, CardHeader, PageHeader, Stat, Table, Td, Th } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { DetailItem } from '@/components/detail-item';
import { FinanceDisclaimer, Warnings } from '@/components/finance-notes';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/contracts-ui';
import { COMMITMENT_STATUS_TONE, warningList } from '@/lib/finance-ui';
import { formatDate, formatDateTime } from '@/lib/format';
import { todayIso } from '@/lib/inspection-ui';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { HistoryList } from '../../../fiscalizacao/history-list';
import { moveCommitment } from '../actions';
import { MovementDialog } from '../commitment-dialogs';

export const metadata = { title: 'Empenho · Financeiro · NexContratos' };

const OK: Record<string, string> = {
  criado: 'Empenho registrado.',
  salvo: 'Alterações salvas.',
  'mov-reforco': 'Reforço lançado.',
  'mov-anulacao_parcial': 'Anulação parcial lançada.',
  'mov-anulacao_total': 'Anulação total lançada.',
  'mov-estorno': 'Movimento estornado.',
};

export default async function CommitmentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string; aviso?: string | string[] }>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<CommitmentDetail>(`/v1/commitments/${encodeURIComponent(id)}`)),
  ]);
  if (result.error) return <Problem error={result.error} />;
  const c = result.data;
  const b = c.balance;
  const reversible = Object.fromEntries(
    c.movements
      .filter((m) => m.kind !== 'inicial' && m.kind !== 'estorno' && !m.reversedBy)
      .map((m) => [
        m.id,
        `${COMMITMENT_MOVEMENT_KINDS[m.kind]} de ${formatDate(m.movedOn)} · ${formatMoney(m.amount.replace('-', ''))}`,
      ]),
  );

  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Financeiro' },
          { label: 'Empenhos', href: '/financeiro/empenhos' },
          { label: c.number },
        ]}
      />
      <PageHeader
        title={`Empenho ${c.number}`}
        description={`Contrato ${c.contract.number} · ${c.contract.supplierName}`}
        action={
          <div className="flex flex-wrap gap-2">
            {can(me, 'contracts:commitment:move') && b.status !== 'anulado' ? (
              <MovementDialog
                action={moveCommitment}
                id={c.id}
                today={todayIso()}
                reversible={reversible}
              />
            ) : null}
            {can(me, 'contracts:commitment:create') ? (
              <Link
                href={`/financeiro/empenhos/${c.id}/editar`}
                className={buttonClass('secondary')}
              >
                Editar
              </Link>
            ) : null}
          </div>
        }
      />
      <Flash message={sp.ok ? (OK[sp.ok] ?? null) : null} />
      <Warnings items={warningList(sp.aviso)} />
      <div className="mb-6 flex flex-wrap gap-2">
        <Badge tone={COMMITMENT_STATUS_TONE[b.status]}>
          {COMMITMENT_BALANCE_STATUSES[b.status]}
        </Badge>
        <Badge>{COMMITMENT_KINDS[c.kind]}</Badge>
        {c.rpStatus !== 'nao_inscrito' ? (
          <Badge tone="warn">{RP_STATUSES[c.rpStatus]}</Badge>
        ) : null}
      </div>
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Empenhado"
          value={formatMoney(b.committedAmount)}
          hint={`Inicial ${formatMoney(b.initialAmount)}`}
        />
        <Stat label="Liquidado" value={formatMoney(b.liquidatedAmount)} />
        <Stat label="Disponível para liquidar" value={formatMoney(b.availableAmount)} />
        <Stat label="Pago" value={formatMoney(b.paidAmount)} />
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader
              title="Movimentos"
              description="Empenho inicial, reforços, anulações e estornos."
            />
            <Table>
              <thead>
                <tr>
                  <Th>Data</Th>
                  <Th>Movimento</Th>
                  <Th className="text-right">Valor</Th>
                  <Th>Justificativa</Th>
                </tr>
              </thead>
              <tbody>
                {c.movements.map((m) => (
                  <tr key={m.id}>
                    <Td className="whitespace-nowrap">{formatDate(m.movedOn)}</Td>
                    <Td>
                      {COMMITMENT_MOVEMENT_KINDS[m.kind]}
                      {m.documentNumber ? (
                        <span className="block text-xs text-fg-muted">Doc. {m.documentNumber}</span>
                      ) : null}
                      {m.reversedBy ? (
                        <span className="block text-xs text-fg-muted">Estornado</span>
                      ) : null}
                    </Td>
                    <Td className="text-right tabular-nums">
                      {m.amount.startsWith('-')
                        ? `− ${formatMoney(m.amount.slice(1))}`
                        : formatMoney(m.amount)}
                    </Td>
                    <Td className="text-sm">
                      {m.justification ?? '—'}
                      <span className="block text-xs text-fg-muted">
                        {m.createdBy ?? 'sistema'} · {formatDateTime(m.createdAt)}
                      </span>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
          {c.items.length > 0 ? (
            <Card>
              <CardHeader title="Distribuição por item" />
              <Table>
                <thead>
                  <tr>
                    <Th>Item do contrato</Th>
                    <Th className="text-right">Valor</Th>
                  </tr>
                </thead>
                <tbody>
                  {c.items.map((it) => (
                    <tr key={it.id}>
                      <Td>{it.description}</Td>
                      <Td className="text-right tabular-nums">{formatMoney(it.amount)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </Card>
          ) : null}
        </div>
        <div className="space-y-6">
          <Card>
            <CardHeader title="Dados" />
            <dl className="grid gap-4 p-5 text-sm">
              <DetailItem label="Emissão" value={formatDate(c.issuedOn)} />
              <DetailItem label="Exercício" value={String(c.year)} />
              <DetailItem label="Entidade" value={c.organization.name} />
              {c.managingUnit ? (
                <DetailItem label="Unidade gestora" value={c.managingUnit.name} />
              ) : null}
              <DetailItem label="Processo" value={c.processNumber} />
              <DetailItem label="Unidade orçamentária" value={c.budgetUnit} />
              <DetailItem label="Programa de trabalho" value={c.programWork} />
              <DetailItem label="Natureza da despesa" value={c.expenseNature} />
              <DetailItem label="Fonte de recursos" value={c.fundingSource} />
              <DetailItem label="Dotação" value={c.allocationCode} />
              {c.rpStatus !== 'nao_inscrito' ? (
                <DetailItem
                  label="Inscrição em restos a pagar"
                  value={`${formatDate(c.rpInscribedOn)}${c.rpDocument ? ` · ${c.rpDocument}` : ''}`}
                />
              ) : null}
              {c.description ? <DetailItem label="Descrição" value={c.description} /> : null}
              <DetailItem
                label="Contrato"
                value={
                  <Link
                    href={`/contratos/${c.contract.id}`}
                    className="text-primary hover:underline"
                  >
                    {c.contract.number}
                  </Link>
                }
              />
            </dl>
          </Card>
          <HistoryList entries={c.history} labels={{}} createdLabel="Empenho registrado" />
        </div>
      </div>
      <FinanceDisclaimer text={c.disclaimer} />
    </>
  );
}
