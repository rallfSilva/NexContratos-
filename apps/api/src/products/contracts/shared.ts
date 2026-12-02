import type { ContractSummary } from '@nexmind/contracts';
import { sql } from '@nexmind/database';

/** Escapa curingas do ILIKE: a busca trata % e _ como texto. */
export const likePattern = (term: string | undefined) =>
  term ? `%${term.replace(/[%_\\]/g, '\\$&')}%` : null;

/** Erro de chave única do PostgreSQL com a constraint informada. */
export function isUniqueViolation(error: unknown, constraint: string): boolean {
  let e: unknown = error;
  while (e && typeof e === 'object') {
    const pg = e as { code?: string; constraint?: string; cause?: unknown };
    if (pg.code === '23505' && pg.constraint === constraint) return true;
    e = pg.cause;
  }
  return false;
}

export interface ContractRow extends Record<string, unknown> {
  id: string;
  number: string;
  object: string;
  status: ContractSummary['status'];
  kind: ContractSummary['kind'];
  modality: ContractSummary['modality'];
  supplier_id: string;
  supplier_name: string;
  organization_id: string;
  organization_name: string;
  managing_unit_id: string | null;
  managing_unit_name: string | null;
  starts_on: string;
  ends_on: string;
  global_value: string;
  days_to_end: number;
}

/** Colunas do resumo; exige os aliases c (contrato), s (fornecedor), o (entidade) e u (unidade). */
export const CONTRACT_SUMMARY_COLUMNS = sql`
  c.id, c.number, c.object, c.status, c.kind, c.modality,
  c.supplier_id, s.name as supplier_name,
  c.organization_id, o.name as organization_name,
  c.managing_unit_id, u.name as managing_unit_name,
  c.starts_on::text as starts_on, c.ends_on::text as ends_on,
  c.global_value::text as global_value, (c.ends_on - current_date)::int as days_to_end`;

export const CONTRACT_JOINS = sql`
  from contracts.contracts c
  join contracts.suppliers s on s.tenant_id = c.tenant_id and s.id = c.supplier_id
  join core.organizations o on o.tenant_id = c.tenant_id and o.id = c.organization_id
  left join core.organizational_units u on u.tenant_id = c.tenant_id and u.id = c.managing_unit_id`;

export const toContractSummary = (r: ContractRow): ContractSummary => ({
  id: r.id,
  number: r.number,
  object: r.object,
  status: r.status,
  kind: r.kind,
  modality: r.modality,
  supplier: { id: r.supplier_id, name: r.supplier_name },
  organization: { id: r.organization_id, name: r.organization_name },
  managingUnit: r.managing_unit_id
    ? { id: r.managing_unit_id, name: r.managing_unit_name ?? '' }
    : null,
  startsOn: r.starts_on,
  endsOn: r.ends_on,
  globalValue: r.global_value,
  daysToEnd: r.days_to_end,
});
