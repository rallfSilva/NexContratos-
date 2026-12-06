import {
  DEFAULT_DOCUMENT_EXPIRY_DAYS,
  type DocumentAccessLevel,
  type DocumentLifecycleStatus,
  type DocumentOriginStatus,
  type DocumentReviewStatus,
  type DocumentSource,
  type DocumentSummary,
  type DocumentValidity,
} from '@nexmind/contracts';
import { type SQL, sql } from '@nexmind/database';

/** Hoje no horário de Brasília (a validade vence no fim do dia local). */
export const TODAY = sql`(now() at time zone 'America/Sao_Paulo')::date`;

export const VALIDITY_SQL = sql`case
  when i.valid_until is null then 'sem_validade'
  when i.valid_until < ${TODAY} then 'vencido'
  when i.valid_until <= ${TODAY} + coalesce(cat.expiry_alert_days, ${DEFAULT_DOCUMENT_EXPIRY_DAYS}::int) then 'a_vencer'
  else 'valido' end`;

/** Consulta textual (websearch: aspas, OR e sinal de menos), sem acentos. */
export const tsQuery = (q: string) => sql`websearch_to_tsquery('core.portuguese_unaccent', ${q})`;

/** Casa por texto (título, descrição, etiquetas, texto extraído) ou por protocolo e número. */
export function textMatch(q: string): SQL {
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  return sql`(i.search_vector @@ ${tsQuery(q)}
    or i.protocol ilike ${like} escape '\\'
    or coalesce(i.document_number, '') ilike ${like} escape '\\')`;
}

export const SUMMARY_COLUMNS = sql`
  i.id, i.chain_id, i.protocol, i.source, i.kind, i.title, i.document_number,
  i.document_date::text as document_date, i.valid_until::text as valid_until, i.version,
  i.origin_status, i.is_current, i.category_id, cat.name as category_name,
  to_char(i.competence, 'YYYY-MM') as competence, i.received_on::text as received_on, i.tags,
  i.access_level, i.review_status, i.lifecycle_status, i.contract_id, c.number as contract_number,
  i.supplier_id, s.name as supplier_name, i.price_registration_id,
  case when pr.id is null then null else pr.number || '/' || pr.year end as pr_number,
  i.organizational_unit_id, u.name as unit_name, i.inspection_id, ${VALIDITY_SQL} as validity`;

export const SUMMARY_JOINS = sql`
  left join contracts.document_categories cat on cat.tenant_id = i.tenant_id and cat.id = i.category_id
  left join contracts.contracts c on c.tenant_id = i.tenant_id and c.id = i.contract_id
  left join contracts.suppliers s on s.tenant_id = i.tenant_id and s.id = i.supplier_id
  left join contracts.price_registrations pr on pr.tenant_id = i.tenant_id and pr.id = i.price_registration_id
  left join core.organizational_units u on u.tenant_id = i.tenant_id and u.id = i.organizational_unit_id`;

export interface SummaryRow extends Record<string, unknown> {
  id: string;
  chain_id: string;
  protocol: string;
  source: DocumentSource;
  kind: string;
  title: string;
  document_number: string | null;
  document_date: string | null;
  valid_until: string | null;
  version: number;
  origin_status: DocumentOriginStatus;
  is_current: boolean;
  category_id: string | null;
  category_name: string | null;
  competence: string | null;
  received_on: string | null;
  tags: string[];
  access_level: DocumentAccessLevel;
  review_status: DocumentReviewStatus;
  lifecycle_status: DocumentLifecycleStatus;
  contract_id: string | null;
  contract_number: string | null;
  supplier_id: string | null;
  supplier_name: string | null;
  price_registration_id: string | null;
  pr_number: string | null;
  organizational_unit_id: string | null;
  unit_name: string | null;
  inspection_id: string | null;
  validity: DocumentValidity;
  snippet?: string | null;
}

/** CPF no trecho exibido aparece mascarado (LGPD). CNPJ é dado público e fica como está. */
export function maskCpf(text: string): string {
  return text.replace(
    /(?<!\d|\d[./-])(\d{3})\.?(\d{3})\.?(\d{3})-?(\d{2})(?!\d|[./-]\d)/g,
    (_m, _a: string, _b: string, _c: string, d: string) => `***.***.***-${d}`,
  );
}

export function originHref(r: SummaryRow): string | null {
  switch (r.source) {
    case 'contrato':
      return r.contract_id ? `/contratos/${r.contract_id}?aba=documentos` : null;
    case 'evidencia':
      return r.inspection_id
        ? `/fiscalizacao/inspecoes/${r.inspection_id}`
        : r.contract_id
          ? `/contratos/${r.contract_id}`
          : null;
    case 'fornecedor':
      return r.supplier_id ? `/fornecedores/${r.supplier_id}` : null;
    case 'ata':
      return r.price_registration_id ? `/atas/${r.price_registration_id}?aba=documentos` : null;
    case 'avulso':
      return `/documentos/${r.id}`;
  }
}

export const toSummary = (r: SummaryRow): DocumentSummary => ({
  id: r.id,
  chainId: r.chain_id,
  protocol: r.protocol,
  source: r.source,
  kind: r.kind,
  title: r.title,
  documentNumber: r.document_number,
  documentDate: r.document_date,
  validUntil: r.valid_until,
  validity: r.validity,
  version: r.version,
  originStatus: r.origin_status,
  isCurrent: r.is_current,
  category: r.category_id ? { id: r.category_id, name: r.category_name ?? '' } : null,
  competence: r.competence,
  receivedOn: r.received_on,
  tags: r.tags ?? [],
  accessLevel: r.access_level,
  reviewStatus: r.review_status,
  lifecycleStatus: r.lifecycle_status,
  contract: r.contract_id ? { id: r.contract_id, number: r.contract_number ?? '' } : null,
  supplier: r.supplier_id ? { id: r.supplier_id, name: r.supplier_name ?? '' } : null,
  priceRegistration: r.price_registration_id
    ? { id: r.price_registration_id, number: r.pr_number ?? '' }
    : null,
  unit: r.organizational_unit_id ? { id: r.organizational_unit_id, name: r.unit_name ?? '' } : null,
  originHref: originHref(r),
  snippet: r.snippet ? maskCpf(r.snippet) : null,
});
