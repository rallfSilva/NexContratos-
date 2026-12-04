import {
  INVOICE_ACTIONS,
  INVOICE_FINANCIAL_STATUSES,
  INVOICE_KINDS,
  INVOICE_REVIEW_KINDS,
  INVOICE_STATUSES,
  type InvoiceAction,
  type InvoiceDetail,
  type InvoiceStatus,
} from '@nexmind/contracts';
import { formatDecimalBR } from '@nexmind/shared';
import { Badge, buttonClass, Card, CardHeader, PageHeader, Stat, Table, Td, Th } from '@nexmind/ui';
import { Breadcrumb } from '@nexmind/ui/next';
import Link from 'next/link';
import { DetailItem } from '@/components/detail-item';
import { FileItem } from '@/components/file-item';
import { FinanceDisclaimer, Warnings } from '@/components/finance-notes';
import { Flash } from '@/components/flash';
import { Problem } from '@/components/problem';
import { ReasonAction } from '@/components/reason-action';
import { api } from '@/lib/api';
import { formatMoney, formatQuantity } from '@/lib/contracts-ui';
import { INVOICE_FINANCIAL_TONE, INVOICE_STATUS_TONE, warningList } from '@/lib/finance-ui';
import { formatCnpj, formatDate, formatDateTime } from '@/lib/format';
import { load } from '@/lib/load';
import { can, getMe } from '@/lib/me';
import { HistoryList } from '../../../fiscalizacao/history-list';
import { addInvoiceReview, attestInvoice, invoiceStep } from '../actions';
import { AttestDialog, ReviewDialog } from '../invoice-dialogs';

export const metadata = { title: 'Nota fiscal · Financeiro · NexContratos' };

const OK: Record<string, string> = {
  criada: 'Nota registrada. Agora é conferida pelo financeiro.',
  salva: 'Alterações salvas.',
  registro: 'Registro incluído na conferência.',
  atestada: 'Nota atestada. Está apta à liquidação.',
  devolvida: 'Nota devolvida ao financeiro.',
  iniciar_conferencia: 'Conferência iniciada.',
  enviar_atesto: 'Nota encaminhada para atesto do gestor ou fiscal.',
  solicitar_correcao: 'Correção solicitada ao fornecedor.',
  retomar_conferencia: 'Conferência retomada.',
  rejeitar: 'Nota rejeitada.',
  cancelar: 'Nota cancelada.',
};

/** Passos disponíveis em cada situação (a API confere de novo). */
const STEPS: Record<InvoiceAction, { from: InvoiceStatus[]; reason: boolean; danger?: boolean }> = {
  iniciar_conferencia: { from: ['recebida'], reason: false },
  enviar_atesto: { from: ['em_conferencia'], reason: false },
  retomar_conferencia: { from: ['aguardando_correcao'], reason: false },
  solicitar_correcao: { from: ['em_conferencia', 'aguardando_atesto'], reason: true },
  rejeitar: {
    from: ['recebida', 'em_conferencia', 'aguardando_correcao', 'aguardando_atesto'],
    reason: true,
    danger: true,
  },
  cancelar: {
    from: ['recebida', 'em_conferencia', 'aguardando_correcao', 'atestada'],
    reason: true,
    danger: true,
  },
};

const EDITABLE: InvoiceStatus[] = ['recebida', 'em_conferencia', 'aguardando_correcao'];

export default async function InvoicePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string; aviso?: string | string[] }>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const [me, result] = await Promise.all([
    getMe(),
    load(() => api<InvoiceDetail>(`/v1/invoices/${encodeURIComponent(id)}`)),
  ]);
  if (result.error) return <Problem error={result.error} />;
  const n = result.data;
  const b = n.balance;
  const office = can(me, 'contracts:invoice:create');
  const canAttest =
    can(me, 'contracts:invoice:attest') &&
    n.status === 'aguardando_atesto' &&
    n.myDesignationRoles.length > 0;
  const steps = office
    ? (Object.keys(STEPS) as InvoiceAction[]).filter((a) => STEPS[a].from.includes(n.status))
    : [];
  const label = `${n.number}${n.series ? `/${n.series}` : ''}`;

  return (
    <>
      <Breadcrumb
        items={[
          { label: 'Financeiro' },
          { label: 'Notas fiscais', href: '/financeiro/notas' },
          { label },
        ]}
      />
      <PageHeader
        title={`${INVOICE_KINDS[n.kind]} ${label}`}
        description={`Contrato ${n.contract.number} · ${n.contract.supplierName}`}
        action={
          <div className="flex flex-wrap gap-2">
            {can(me, 'contracts:settlement:create') &&
            n.status === 'atestada' &&
            !/^0*(\.0*)?$/.test(b.toLiquidateAmount) ? (
              <Link href={`/financeiro/notas/${n.id}/liquidar`} className={buttonClass('primary')}>
                Liquidar
              </Link>
            ) : null}
            {can(me, 'contracts:glosa:propose') &&
            n.myDesignationRoles.length > 0 &&
            n.status !== 'cancelada' &&
            n.status !== 'rejeitada' ? (
              <Link
                href={`/financeiro/glosas/nova?contrato=${n.contract.id}&nota=${n.id}`}
                className={buttonClass('secondary')}
              >
                Propor glosa
              </Link>
            ) : null}
            {canAttest ? (
              <AttestDialog
                action={attestInvoice}
                id={n.id}
                hasMeasurements={b.hasMeasurements}
                suggested={formatDecimalBR(n.netAmount, 2)}
              />
            ) : null}
            {steps.map((a) => (
              <ReasonAction
                key={a}
                action={invoiceStep}
                fields={{ id: n.id, action: a }}
                label={INVOICE_ACTIONS[a]}
                title={INVOICE_ACTIONS[a]}
                description={
                  STEPS[a].reason
                    ? 'Explique o motivo. Fica registrado na conferência da nota.'
                    : 'Confirme o passo da conferência.'
                }
                confirmLabel="Confirmar"
                needsReason={STEPS[a].reason}
                variant={
                  STEPS[a].danger ? 'ghost' : a === 'enviar_atesto' ? 'primary' : 'secondary'
                }
              />
            ))}
            {office && EDITABLE.includes(n.status) ? (
              <>
                <ReviewDialog action={addInvoiceReview} id={n.id} />
                <Link
                  href={`/financeiro/notas/${n.id}/editar`}
                  className={buttonClass('secondary')}
                >
                  Editar
                </Link>
              </>
            ) : null}
          </div>
        }
      />
      <Flash message={sp.ok ? (OK[sp.ok] ?? null) : null} />
      <Warnings items={warningList(sp.aviso)} />
      <div className="mb-6 flex flex-wrap gap-2">
        <Badge tone={INVOICE_STATUS_TONE[n.status]}>{INVOICE_STATUSES[n.status]}</Badge>
        {n.status === 'atestada' ? (
          <Badge tone={INVOICE_FINANCIAL_TONE[b.financialStatus]}>
            {INVOICE_FINANCIAL_STATUSES[b.financialStatus]}
          </Badge>
        ) : null}
        {n.status === 'aguardando_atesto' && !canAttest ? (
          <Badge tone="info">Aguarda o gestor ou fiscal designado</Badge>
        ) : null}
      </div>
      {n.statusReason ? (
        <p className="mb-6 rounded-lg border border-line bg-surface-muted px-3 py-2 text-sm">
          <span className="font-medium">Motivo registrado:</span> {n.statusReason}
        </p>
      ) : null}
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Valor líquido"
          value={formatMoney(n.netAmount)}
          hint={`Bruto ${formatMoney(n.grossAmount)}`}
        />
        <Stat
          label="Atestado"
          value={n.attestedAmount ? formatMoney(n.attestedAmount) : '—'}
          {...(b.glosaAmount !== '0.00' && b.glosaAmount !== '0'
            ? { hint: `Glosado ${formatMoney(b.glosaAmount)}` }
            : {})}
        />
        <Stat
          label="Liquidado"
          value={formatMoney(b.liquidatedAmount)}
          hint={`A liquidar ${formatMoney(b.toLiquidateAmount)}`}
        />
        <Stat label="Pago" value={formatMoney(b.paidAmount)} />
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {n.measurements.length > 0 ? (
            <Card>
              <CardHeader title="Medições cobradas" />
              <Table>
                <thead>
                  <tr>
                    <Th>Medição</Th>
                    <Th>Período</Th>
                    <Th className="text-right">Valor</Th>
                  </tr>
                </thead>
                <tbody>
                  {n.measurements.map((m) => (
                    <tr key={m.id}>
                      <Td>
                        <Link
                          href={`/fiscalizacao/medicoes/${m.measurementId}`}
                          className="text-primary hover:underline"
                        >
                          {m.number}/{m.year}
                        </Link>
                      </Td>
                      <Td>
                        {formatDate(m.periodStart)} a {formatDate(m.periodEnd)}
                      </Td>
                      <Td className="text-right tabular-nums">{formatMoney(m.amount)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </Card>
          ) : null}
          {n.items.length > 0 ? (
            <Card>
              <CardHeader title="Itens faturados" />
              <Table>
                <thead>
                  <tr>
                    <Th>Item</Th>
                    <Th className="text-right">Quantidade</Th>
                    <Th className="text-right">Preço unitário</Th>
                    <Th className="text-right">Total</Th>
                  </tr>
                </thead>
                <tbody>
                  {n.items.map((it) => (
                    <tr key={it.id}>
                      <Td>
                        {it.description}
                        {!it.contractItemId ? (
                          <span className="block text-xs text-fg-muted">Fora do contrato</span>
                        ) : null}
                      </Td>
                      <Td className="text-right tabular-nums">{formatQuantity(it.quantity)}</Td>
                      <Td className="text-right tabular-nums">
                        R$&nbsp;{formatDecimalBR(it.unitPrice, 4).replace(/0{1,2}$/, '')}
                      </Td>
                      <Td className="text-right tabular-nums">{formatMoney(it.amount)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </Card>
          ) : null}
          <Card>
            <CardHeader
              title="Conferência"
              description="Registros do financeiro, do atesto e das devoluções."
            />
            {n.reviews.length === 0 ? (
              <p className="p-5 text-sm text-fg-muted">Nenhum registro ainda.</p>
            ) : (
              <ol className="divide-y divide-line">
                {n.reviews.map((r) => (
                  <li key={r.id} className="p-4 text-sm">
                    <p className="font-medium text-fg">{INVOICE_REVIEW_KINDS[r.kind]}</p>
                    <p className="mt-1 whitespace-pre-line text-fg">{r.notes}</p>
                    <p className="mt-1 text-xs text-fg-muted">
                      {r.createdBy ?? 'sistema'} · {formatDateTime(r.createdAt)}
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </Card>
          {b.liquidatedAmount !== '0.00' || b.glosaAmount !== '0.00' ? (
            <p className="text-sm">
              <Link
                href={`/financeiro/liquidacoes?nota=${n.id}`}
                className="text-primary hover:underline"
              >
                Ver as liquidações desta nota
              </Link>
              {' · '}
              <Link
                href={`/financeiro/glosas?nota=${n.id}`}
                className="text-primary hover:underline"
              >
                Ver as glosas desta nota
              </Link>
            </p>
          ) : null}
          {n.attestOpinion ? (
            <Card>
              <CardHeader title="Atesto" />
              <dl className="grid gap-4 p-5 text-sm">
                <DetailItem label="Manifestação" value={n.attestOpinion} />
                <DetailItem
                  label="Atestado por"
                  value={`${n.attestedBy ?? '—'}${n.attestedAt ? ` · ${formatDateTime(n.attestedAt)}` : ''}`}
                />
              </dl>
            </Card>
          ) : null}
        </div>
        <div className="space-y-6">
          <Card>
            <CardHeader title="Dados" />
            <dl className="grid gap-4 p-5 text-sm">
              <DetailItem label="Emissão" value={formatDate(n.issuedOn)} />
              <DetailItem label="Recebimento" value={formatDate(n.receivedOn)} />
              {n.competence ? (
                <DetailItem
                  label="Competência"
                  value={n.competence.split('-').reverse().join('/')}
                />
              ) : null}
              {n.periodStart ? (
                <DetailItem
                  label="Período"
                  value={`${formatDate(n.periodStart)} a ${formatDate(n.periodEnd)}`}
                />
              ) : null}
              {n.accessKey ? <DetailItem label="Chave de acesso" value={n.accessKey} /> : null}
              <DetailItem
                label="Emitente"
                value={n.issuerTaxId ? formatCnpj(n.issuerTaxId) : formatCnpj(n.supplierDocument)}
              />
              {n.issuerMismatchReason ? (
                <DetailItem
                  label="Emitente diferente do fornecedor"
                  value={n.issuerMismatchReason}
                />
              ) : null}
              <DetailItem label="Descontos" value={formatMoney(n.discountAmount)} />
              <DetailItem
                label="Retenções destacadas"
                value={formatMoney(n.reportedWithholdingsAmount)}
              />
              {n.description ? <DetailItem label="Observações" value={n.description} /> : null}
              {n.fileId ? <FileItem fileId={n.fileId} label="Arquivo da nota" /> : null}
              <DetailItem label="Registrada por" value={n.createdBy} />
              <DetailItem
                label="Contrato"
                value={
                  <Link
                    href={`/contratos/${n.contract.id}`}
                    className="text-primary hover:underline"
                  >
                    {n.contract.number}
                  </Link>
                }
              />
            </dl>
          </Card>
          <HistoryList
            entries={n.history}
            labels={INVOICE_STATUSES}
            createdLabel="Nota registrada"
          />
        </div>
      </div>
      <FinanceDisclaimer text={n.disclaimer} />
    </>
  );
}
