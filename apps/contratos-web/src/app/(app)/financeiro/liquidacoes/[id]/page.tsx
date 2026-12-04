import {
  type ContractDetail,
  LIQUIDATION_STATUSES,
  type LiquidationDetail,
  PAYMENT_STATUSES,
  type PaymentQueueEntry,
  type PaymentStatus,
  type SupplierBankAccount,
  WITHHOLDING_TAXES,
  type WithholdingType,
} from '@nexmind/contracts';
import { formatDecimalBR } from '@nexmind/shared';
import { Badge, Card, CardHeader, PageHeader, Stat, Table, Td, Th } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { DetailItem } from '@/components/detail-item';
import { FileItem } from '@/components/file-item';
import { FinanceDisclaimer, Warnings } from '@/components/finance-notes';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { ReasonAction } from '@/components/reason-action';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/contracts-ui';
import { warningList } from '@/lib/finance-ui';
import { formatDate } from '@/lib/format';
import { todayIso } from '@/lib/inspection-ui';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { HistoryList } from '../../../fiscalizacao/history-list';
import { createPayment } from '../../pagamentos/actions';
import { addWithholdings, reverseLiquidation } from '../actions';
import { PaymentDialog, WithholdingDialog } from '../liquidation-dialogs';

export const metadata = { title: 'Liquidação · Financeiro · NexContratos' };

const OK: Record<string, string> = {
  criada: 'Liquidação registrada.',
  retencao: 'Retenção incluída.',
  estornada: 'Liquidação estornada.',
};

const isZero = (v: string) => /^0*(\.0*)?$/.test(v);

export default async function LiquidationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string; aviso?: string | string[] }>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<LiquidationDetail>(`/v1/liquidations/${encodeURIComponent(id)}`)),
  ]);
  if (result.error) return <Problem error={result.error} />;
  const l = result.data;
  const open = l.status === 'registrada';
  const settle = can(me, 'contracts:settlement:create') && open;
  const pay = can(me, 'contracts:payment:create') && open && !isZero(l.toPayAmount);
  const [types, queue, contract] = await Promise.all([
    settle ? load(() => api<{ items: WithholdingType[] }>('/v1/finance/withholding-types')) : null,
    pay
      ? load(() => api<{ items: PaymentQueueEntry[] }>('/v1/finance/payment-queue?limit=500'))
      : null,
    pay
      ? load(() => api<ContractDetail>(`/v1/contracts/${encodeURIComponent(l.contract.id)}`))
      : null,
  ]);
  const supplierId = contract?.data?.supplier.id;
  const accounts =
    pay && supplierId
      ? await load(() =>
          api<{ items: SupplierBankAccount[] }>(
            `/v1/suppliers/${encodeURIComponent(supplierId)}/bank-accounts`,
          ),
        )
      : null;
  const bankAccounts = (accounts?.data?.items ?? [])
    .map((b) => ({
      id: b.id,
      isPrimary: b.isPrimary,
      label: `${b.bankName ?? b.bankCode} · ag. ${b.branch} · conta ${b.account}${b.isPrimary ? ' (principal)' : ''}`,
    }))
    .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary));
  const mine = queue?.data?.items.find((q) => q.liquidation.id === l.id);
  const ahead = mine
    ? (queue?.data?.items ?? []).filter(
        (q) =>
          q.organization.id === mine.organization.id &&
          q.fundingSource === mine.fundingSource &&
          q.position < mine.position,
      ).length
    : 0;
  const withheldOpen = (Number(l.withheldAmount) - Number(l.paidWithheldAmount)).toFixed(2);

  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Financeiro' },
          { label: 'Liquidações', href: '/financeiro/liquidacoes' },
          { label: l.documentNumber },
        ]}
      />
      <PageHeader
        title={`Liquidação ${l.documentNumber}`}
        description={`Contrato ${l.contract.number} · ${l.contract.supplierName}`}
        action={
          <div className="flex flex-wrap gap-2">
            {pay ? (
              <PaymentDialog
                action={createPayment}
                liquidationId={l.id}
                contractId={l.contract.id}
                bankAccounts={bankAccounts}
                today={todayIso()}
                netAmount={formatDecimalBR(
                  (Number(l.toPayAmount) - Math.max(Number(withheldOpen), 0)).toFixed(2),
                  2,
                )}
                withheldAmount={formatDecimalBR(Math.max(Number(withheldOpen), 0).toFixed(2), 2)}
                ahead={ahead}
              />
            ) : null}
            {settle && types?.data ? (
              <WithholdingDialog
                action={addWithholdings}
                id={l.id}
                today={todayIso()}
                types={types.data.items}
              />
            ) : null}
            {settle ? (
              <ReasonAction
                action={reverseLiquidation}
                fields={{ id: l.id }}
                label="Estornar"
                variant="ghost"
                title="Estornar a liquidação"
                description="O valor volta ao saldo do empenho e da nota. Pagamentos registrados precisam ser estornados antes."
                confirmLabel="Estornar liquidação"
              />
            ) : null}
          </div>
        }
      />
      <Flash message={sp.ok ? (OK[sp.ok] ?? null) : null} />
      <Warnings items={warningList(sp.aviso)} />
      <div className="mb-6 flex flex-wrap gap-2">
        <Badge tone={open ? 'ok' : 'neutral'}>{LIQUIDATION_STATUSES[l.status]}</Badge>
        {mine ? (
          <Badge tone={ahead > 0 ? 'warn' : 'info'}>
            {ahead > 0 ? `${ahead} à frente na ordem cronológica` : 'Próxima da ordem cronológica'}
          </Badge>
        ) : null}
      </div>
      {l.statusReason ? (
        <p className="mb-6 rounded-lg border border-line bg-surface-muted px-3 py-2 text-sm">
          <span className="font-medium">Motivo do estorno:</span> {l.statusReason}
        </p>
      ) : null}
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Liquidado (bruto)"
          value={formatMoney(l.grossAmount)}
          hint={`Deduções ${formatMoney(l.deductionsAmount)}`}
        />
        <Stat label="Retido na fonte" value={formatMoney(l.withheldAmount)} />
        <Stat label="Pago" value={formatMoney(l.paidAmount)} />
        <Stat label="A pagar" value={formatMoney(l.toPayAmount)} />
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader title="Retenções" />
            {l.withholdings.length === 0 ? (
              <p className="p-5 text-sm text-fg-muted">Nenhuma retenção registrada.</p>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Tipo</Th>
                    <Th className="text-right">Base</Th>
                    <Th className="text-right">Alíquota</Th>
                    <Th className="text-right">Retido</Th>
                  </tr>
                </thead>
                <tbody>
                  {l.withholdings.map((w) => (
                    <tr key={w.id}>
                      <Td>
                        {w.type.name}
                        <span className="block text-xs text-fg-muted">
                          {WITHHOLDING_TAXES[w.type.tax]} · {formatDate(w.withheldOn)}
                        </span>
                      </Td>
                      <Td className="text-right tabular-nums">{formatMoney(w.baseAmount)}</Td>
                      <Td className="text-right tabular-nums">
                        {w.rate ? `${formatDecimalBR(w.rate, 2)}%` : '—'}
                      </Td>
                      <Td className="text-right tabular-nums">{formatMoney(w.amount)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
          <Card>
            <CardHeader title="Pagamentos" />
            {l.payments.length === 0 ? (
              <p className="p-5 text-sm text-fg-muted">Nenhum pagamento registrado.</p>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Ordem bancária</Th>
                    <Th className="text-right">Pago</Th>
                    <Th className="text-right">Retenções</Th>
                    <Th>Situação</Th>
                  </tr>
                </thead>
                <tbody>
                  {l.payments.map((p) => (
                    <tr key={p.id}>
                      <Td>
                        <Link
                          href={`/financeiro/pagamentos/${p.id}`}
                          className="text-primary hover:underline"
                        >
                          {p.documentNumber}
                        </Link>
                        <span className="block text-xs text-fg-muted">{formatDate(p.paidOn)}</span>
                      </Td>
                      <Td className="text-right tabular-nums">{formatMoney(p.netAmount)}</Td>
                      <Td className="text-right tabular-nums">{formatMoney(p.withheldAmount)}</Td>
                      <Td>
                        <Badge tone={p.status === 'registrado' ? 'ok' : 'neutral'}>
                          {PAYMENT_STATUSES[p.status as PaymentStatus] ?? p.status}
                        </Badge>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        </div>
        <div className="space-y-6">
          <Card>
            <CardHeader title="Dados" />
            <dl className="grid gap-4 p-5 text-sm">
              <DetailItem label="Data" value={formatDate(l.liquidatedOn)} />
              <DetailItem
                label="Nota fiscal"
                value={
                  <Link
                    href={`/financeiro/notas/${l.invoice.id}`}
                    className="text-primary hover:underline"
                  >
                    {l.invoice.number}
                    {l.invoice.series ? `/${l.invoice.series}` : ''}
                  </Link>
                }
              />
              <DetailItem
                label="Empenho"
                value={
                  <Link
                    href={`/financeiro/empenhos/${l.commitment.id}`}
                    className="text-primary hover:underline"
                  >
                    {l.commitment.number}
                  </Link>
                }
              />
              <DetailItem label="Líquido" value={formatMoney(l.netAmount)} />
              {l.notes ? <DetailItem label="Observações" value={l.notes} /> : null}
              {l.fileId ? <FileItem fileId={l.fileId} label="Comprovante" /> : null}
              <DetailItem label="Registrada por" value={l.createdBy} />
            </dl>
          </Card>
          <HistoryList
            entries={l.history}
            labels={LIQUIDATION_STATUSES}
            createdLabel="Liquidação registrada"
          />
        </div>
      </div>
      <FinanceDisclaimer text={l.disclaimer} />
    </>
  );
}
