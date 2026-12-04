import { PAYMENT_STATUSES, type PaymentDetail } from '@nexmind/contracts';
import { Badge, Card, CardHeader, PageHeader, Stat } from '@nexmind/ui';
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
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { HistoryList } from '../../../fiscalizacao/history-list';
import { reversePayment } from '../actions';

export const metadata = { title: 'Pagamento · Financeiro · NexContratos' };

const OK: Record<string, string> = {
  criado: 'Pagamento registrado.',
  estornado: 'Pagamento estornado.',
};

export default async function PaymentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string; aviso?: string | string[] }>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<PaymentDetail>(`/v1/payments/${encodeURIComponent(id)}`)),
  ]);
  if (result.error) return <Problem error={result.error} />;
  const p = result.data;
  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Financeiro' },
          { label: 'Pagamentos', href: '/financeiro/pagamentos?ver=pagos' },
          { label: p.documentNumber },
        ]}
      />
      <PageHeader
        title={`Pagamento ${p.documentNumber}`}
        description={`Contrato ${p.contract.number} · ${p.contract.supplierName}`}
        action={
          can(me, 'contracts:payment:create') && p.status === 'registrado' ? (
            <ReasonAction
              action={reversePayment}
              fields={{ id: p.id }}
              label="Estornar"
              variant="ghost"
              title="Estornar o pagamento"
              description="Use quando o pagamento foi registrado por engano ou devolvido pelo banco. O valor volta a ficar a pagar."
              confirmLabel="Estornar pagamento"
            />
          ) : null
        }
      />
      <Flash message={sp.ok ? (OK[sp.ok] ?? null) : null} />
      <Warnings items={warningList(sp.aviso)} />
      <div className="mb-6 flex flex-wrap gap-2">
        <Badge tone={p.status === 'registrado' ? 'ok' : 'neutral'}>
          {PAYMENT_STATUSES[p.status]}
        </Badge>
        {p.outOfOrder ? <Badge tone="warn">Fora da ordem cronológica</Badge> : null}
      </div>
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label="Pago ao fornecedor" value={formatMoney(p.netAmount)} />
        <Stat label="Retenções recolhidas" value={formatMoney(p.withheldAmount)} />
        <Stat label="Total" value={formatMoney(p.grossAmount)} />
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Dados" />
          <dl className="grid gap-4 p-5 text-sm sm:grid-cols-2">
            <DetailItem label="Data do pagamento" value={formatDate(p.paidOn)} />
            <DetailItem
              label="Liquidação"
              value={
                <Link
                  href={`/financeiro/liquidacoes/${p.liquidation.id}`}
                  className="text-primary hover:underline"
                >
                  {p.liquidation.documentNumber}
                </Link>
              }
            />
            <DetailItem
              label="Nota fiscal"
              value={
                <Link
                  href={`/financeiro/notas/${p.invoice.id}`}
                  className="text-primary hover:underline"
                >
                  {p.invoice.number}
                </Link>
              }
            />
            <DetailItem label="Fonte de recursos" value={p.fundingSource} />
            {p.bankAccount ? (
              <DetailItem
                label="Conta do fornecedor"
                value={`${p.bankAccount.bankName ?? p.bankAccount.bankCode} · final ${p.bankAccount.last4}`}
              />
            ) : null}
            {p.outOfOrderReason ? (
              <DetailItem label="Justificativa da quebra da ordem" value={p.outOfOrderReason} />
            ) : null}
            {p.statusReason ? (
              <DetailItem label="Motivo do estorno" value={p.statusReason} />
            ) : null}
            {p.fileId ? <FileItem fileId={p.fileId} label="Comprovante" /> : null}
            <DetailItem label="Registrado por" value={p.createdBy} />
          </dl>
        </Card>
        <HistoryList
          entries={p.history}
          labels={PAYMENT_STATUSES}
          createdLabel="Pagamento registrado"
        />
      </div>
      <FinanceDisclaimer text={p.disclaimer} />
    </>
  );
}
