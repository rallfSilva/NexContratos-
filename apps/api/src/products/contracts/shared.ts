import type { ContractSummary } from '@nexmind/contracts';
import { sql } from '@nexmind/database';
import { formatCnpj, maskCpf } from '@nexmind/shared';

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
  year: number;
  process_number: string | null;
  object: string;
  status: ContractSummary['status'];
  is_expired: boolean;
  category_id: string;
  category_name: string;
  procurement_origin: ContractSummary['procurementOrigin'];
  bidding_modality: ContractSummary['biddingModality'];
  supplier_id: string;
  supplier_name: string;
  supplier_document: string;
  supplier_person_type: 'pj' | 'pf';
  organization_id: string;
  organization_name: string;
  managing_unit_id: string | null;
  managing_unit_name: string | null;
  secretariat_id: string | null;
  secretariat_name: string | null;
  starts_on: string;
  ends_on: string;
  global_value: string;
  current_value: string;
  days_to_end: number;
}

/**
 * Colunas do resumo; exigem os aliases de `CONTRACT_JOINS`: c (contrato), s (fornecedor),
 * o (entidade), u (unidade), sec (secretaria), cat (categoria) e cv (valores).
 */
export const CONTRACT_SUMMARY_COLUMNS = sql`
  c.id, c.number, c.year, c.process_number, c.object, c.status,
  (c.status in ('active', 'suspended') and c.ends_on < current_date) as is_expired,
  c.category_id, cat.name as category_name, c.procurement_origin, c.bidding_modality,
  c.supplier_id, s.name as supplier_name, s.document as supplier_document,
  s.person_type as supplier_person_type,
  c.organization_id, o.name as organization_name,
  c.managing_unit_id, u.name as managing_unit_name,
  sec.id as secretariat_id, sec.name as secretariat_name,
  c.starts_on::text as starts_on, c.ends_on::text as ends_on,
  c.global_value::text as global_value, cv.current_value::text as current_value,
  (c.ends_on - current_date)::int as days_to_end`;

export const CONTRACT_JOINS = sql`
  from contracts.contracts c
  join contracts.suppliers s on s.tenant_id = c.tenant_id and s.id = c.supplier_id
  join core.organizations o on o.tenant_id = c.tenant_id and o.id = c.organization_id
  join contracts.contract_categories cat on cat.tenant_id = c.tenant_id and cat.id = c.category_id
  join contracts.contract_values cv on cv.contract_id = c.id
  left join core.organizational_units u on u.tenant_id = c.tenant_id and u.id = c.managing_unit_id
  left join core.organizational_units sec
    on sec.tenant_id = c.tenant_id and sec.id = core.unit_secretariat(c.managing_unit_id)`;

/** CNPJ formatado; CPF sempre mascarado nos resumos (LGPD). */
export const supplierDocument = (personType: 'pj' | 'pf', document: string) =>
  personType === 'pj' ? formatCnpj(document) : maskCpf(document);

export const toContractSummary = (r: ContractRow, showValues: boolean): ContractSummary => ({
  id: r.id,
  number: r.number,
  year: r.year,
  processNumber: r.process_number,
  object: r.object,
  status: r.status,
  isExpired: r.is_expired,
  category: { id: r.category_id, name: r.category_name },
  procurementOrigin: r.procurement_origin,
  biddingModality: r.bidding_modality,
  supplier: {
    id: r.supplier_id,
    name: r.supplier_name,
    document: supplierDocument(r.supplier_person_type, r.supplier_document),
  },
  organization: { id: r.organization_id, name: r.organization_name },
  managingUnit: r.managing_unit_id
    ? { id: r.managing_unit_id, name: r.managing_unit_name ?? '' }
    : null,
  secretariat: r.secretariat_id ? { id: r.secretariat_id, name: r.secretariat_name ?? '' } : null,
  startsOn: r.starts_on,
  endsOn: r.ends_on,
  globalValue: showValues ? r.global_value : null,
  currentValue: showValues ? r.current_value : null,
  daysToEnd: r.days_to_end,
});
