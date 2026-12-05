import 'server-only';
import type { ContractItem, FinanceMeasurement, InvoiceDetail } from '@nexmind/contracts';
import { formatDecimalBR } from '@nexmind/shared';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/contracts-ui';
import { formatDate } from '@/lib/format';
import type { InvoiceItemRow, InvoiceMeasurementRow } from './invoice-form';

const br = (v: string) => formatDecimalBR(v, 2);
/** "10.5000" → "10,5"; "100" fica "100". */
const qty = (v: string) =>
  (v.includes('.') ? v.replace(/0+$/, '').replace(/\.$/, '') : v).replace('.', ',');

/** Medições atestadas do contrato com valor ainda não cobrado (e as já ligadas à nota). */
export async function measurementRows(
  contractId: string,
  current: InvoiceDetail['measurements'] = [],
): Promise<InvoiceMeasurementRow[]> {
  let available: FinanceMeasurement[] = [];
  try {
    ({ items: available } = await api<{ items: FinanceMeasurement[] }>(
      `/v1/finance/measurements?contractId=${encodeURIComponent(contractId)}&available=true&limit=100`,
    ));
  } catch {
    available = [];
  }
  const byId = new Map(current.map((m) => [m.measurementId, m]));
  const rows: InvoiceMeasurementRow[] = available.map((m) => ({
    measurementId: m.id,
    label: `Medição ${m.number}/${m.year} · ${formatDate(m.periodStart)} a ${formatDate(m.periodEnd)}`,
    available:
      Number(m.retroactiveAmount) !== 0
        ? `${formatMoney(m.availableAmount)} (inclui diferença retroativa de ${formatMoney(m.retroactiveAmount)})`
        : formatMoney(m.availableAmount),
    amount: byId.has(m.id) ? br(byId.get(m.id)!.amount) : '',
  }));
  for (const m of current.filter((x) => !available.some((a) => a.id === x.measurementId))) {
    rows.push({
      measurementId: m.measurementId,
      label: `Medição ${m.number}/${m.year} · ${formatDate(m.periodStart)} a ${formatDate(m.periodEnd)}`,
      available: 'já alocada nesta nota',
      amount: br(m.amount),
    });
  }
  return rows;
}

/** Itens do contrato (vazios ou com o que a nota já cobra) e os itens fora do contrato. */
export function itemRows(
  contractItems: ContractItem[],
  current: InvoiceDetail['items'] = [],
): InvoiceItemRow[] {
  const byItem = new Map(
    current.filter((i) => i.contractItemId).map((i) => [i.contractItemId!, i]),
  );
  const rows: InvoiceItemRow[] = contractItems.map((it) => {
    const c = byItem.get(it.id);
    return {
      key: it.id,
      contractItemId: it.id,
      label: `${it.position}. ${it.description} (${it.unit})${it.unitPrice ? ` · ${formatMoney(it.unitPrice)}` : ''}`,
      description: it.description,
      quantity: c ? qty(c.quantity) : '',
      unitPrice: c ? qty(c.unitPrice) : it.unitPrice ? qty(it.unitPrice) : '',
    };
  });
  for (const c of current.filter((i) => !i.contractItemId)) {
    rows.push({
      key: c.id,
      contractItemId: null,
      label: '',
      description: c.description,
      quantity: qty(c.quantity),
      unitPrice: qty(c.unitPrice),
    });
  }
  return rows;
}
