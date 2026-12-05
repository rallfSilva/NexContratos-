import 'server-only';
import type { ChangeType, CommitmentSummary, ContractDetail, OrgUnit } from '@nexmind/contracts';
import { api } from '@/lib/api';
import { formatQuantity } from '@/lib/contracts-ui';
import { load } from '@/lib/load';
import type { ItemOption, Option } from './change-form';

/**
 * Tipos ativos que valem para o regime do contrato, itens, unidades e empenhos do contrato (para
 * a apostila de empenho) para o formulário. Sem acesso ao financeiro, a lista de empenhos vem
 * vazia.
 */
export async function changeFormOptions(c: ContractDetail) {
  const [types, units, commitments] = await Promise.all([
    load(() => api<{ items: ChangeType[] }>('/v1/contract-change-types')),
    load(() => api<{ items: OrgUnit[] }>('/v1/org-units?status=active')),
    load(() =>
      api<{ items: CommitmentSummary[] }>(
        `/v1/commitments?contractId=${encodeURIComponent(c.id)}&limit=500`,
      ),
    ),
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
    commitments: (commitments.data?.items ?? []).map((e): Option => ({
      id: e.id,
      label: `${e.number}/${e.year} (emitido em ${e.issuedOn.split('-').reverse().join('/')})`,
    })),
  };
}
