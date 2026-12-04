import 'server-only';
import type { ChangeType, ContractDetail, OrgUnit } from '@nexmind/contracts';
import { api } from '@/lib/api';
import { formatQuantity } from '@/lib/contracts-ui';
import { load } from '@/lib/load';
import type { ItemOption } from './change-form';

/** Tipos ativos que valem para o regime do contrato, itens e unidades para o formulário. */
export async function changeFormOptions(c: ContractDetail) {
  const [types, units] = await Promise.all([
    load(() => api<{ items: ChangeType[] }>('/v1/contract-change-types')),
    load(() => api<{ items: OrgUnit[] }>('/v1/org-units?status=active')),
  ]);
  const items: ItemOption[] = (c.items ?? []).map((it) => ({
    id: it.id,
    label: `${it.position}. ${it.description} (saldo ${formatQuantity(it.remainingQuantity)} ${it.unit})`,
    unit: it.unit,
    unitPrice: it.unitPrice ?? '',
  }));
  return {
    error: types.error,
    types: (types.data?.items ?? []).filter(
      (t) => t.active && (!t.legalRegimes?.length || t.legalRegimes.includes(c.legalRegime)),
    ),
    units: (units.data?.items ?? []).map((u) => ({ id: u.id, name: u.name })),
    items,
  };
}
