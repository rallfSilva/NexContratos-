import type { ContractItem, MeasurementItem } from '@nexmind/contracts';
import type { MeasurementRow } from './measurement-form';

const num = (s: string) => Number(s).toLocaleString('pt-BR', { maximumFractionDigits: 4 });

const base = (it: ContractItem): MeasurementRow => ({
  key: it.id,
  contractItemId: it.id,
  itemLabel: `${it.position}. ${it.description} (${it.unit})`,
  balance: `Contratado ${num(it.quantity)} ${it.unit}`,
  description: it.description,
  unit: it.unit,
  reportedQuantity: '',
  acceptedQuantity: '',
  rejectedQuantity: '',
  notes: '',
});

/**
 * Linhas do editor: todos os itens do contrato (vazios ou com o que já foi medido) e, ao editar,
 * os itens fora do contrato.
 */
export function measurementRows(
  contractItems: ContractItem[],
  measured: MeasurementItem[] = [],
): MeasurementRow[] {
  const byItem = new Map(
    measured.filter((m) => m.contractItem).map((m) => [m.contractItem!.id, m]),
  );
  const rows = contractItems.map((it) => {
    const m = byItem.get(it.id);
    return m
      ? {
          ...base(it),
          reportedQuantity: m.reportedQuantity,
          acceptedQuantity: m.acceptedQuantity,
          rejectedQuantity: m.rejectedQuantity,
          notes: m.notes ?? '',
        }
      : base(it);
  });
  for (const m of measured.filter((x) => !x.contractItem)) {
    rows.push({
      key: m.id,
      contractItemId: null,
      itemLabel: '',
      balance: null,
      description: m.description,
      unit: m.unit ?? '',
      reportedQuantity: m.reportedQuantity,
      acceptedQuantity: m.acceptedQuantity,
      rejectedQuantity: m.rejectedQuantity,
      notes: m.notes ?? '',
    });
  }
  return rows;
}
