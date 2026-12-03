import 'server-only';
import type { InspectionSummary } from '@nexmind/contracts';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';

/** Inspeções concluídas do contrato, para ligar a medição à vistoria que a embasou. */
export async function inspectionOptions(contractId: string): Promise<Record<string, string>> {
  try {
    const { items } = await api<{ items: InspectionSummary[] }>(
      `/v1/inspections?contractId=${encodeURIComponent(contractId)}&status=concluida&limit=100`,
    );
    return Object.fromEntries(
      items.map((i) => [
        i.id,
        `${i.number}/${i.year} · ${formatDate(i.scheduledStart.slice(0, 10))}`,
      ]),
    );
  } catch {
    return {};
  }
}
