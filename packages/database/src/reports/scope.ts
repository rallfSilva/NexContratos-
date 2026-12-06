import type { ReportQuery } from './finance.js';

/**
 * Alcance de leitura de uma pessoa para relatórios (fase 10): os mesmos critérios das telas
 * (`ContractAccess`, `DocumentAccess`, `PriceRegistrationAccess` e a visibilidade dos processos
 * do fluxo), em SQL de texto, para rodar tanto na API (emissão e construtor) quanto no worker
 * (agendamentos, com o alcance do destinatário em cada execução). Um teste de integração da API
 * confere que os dois caminhos devolvem os mesmos registros.
 */

export interface PermissionScope {
  unrestricted: boolean;
  organizationIds: string[];
  unitIds: string[];
}

export interface ReportScope {
  permissions: Set<string>;
  /** `null`: todos os do órgão; lista: só estes. */
  contractIds: string[] | null;
  documentIds: string[] | null;
  instanceIds: string[] | null;
}

export class ScopeTooLargeError extends Error {
  constructor(public readonly what: string) {
    super(`alcance grande demais (${what})`);
  }
}

const VALID = `(ur.valid_from is null or ur.valid_from <= current_date)
  and (ur.valid_until is null or ur.valid_until >= current_date)`;

export async function permissionCodes(q: ReportQuery, membershipId: string): Promise<Set<string>> {
  const rows = await q<{ code: string }>(
    `select distinct p.code from core.user_roles ur
     join core.role_permissions rp on rp.tenant_id = ur.tenant_id and rp.role_id = ur.role_id
     join core.permissions p on p.id = rp.permission_id
     where ur.membership_id = $1 and ${VALID}`,
    [membershipId],
  );
  return new Set(rows.map((r) => r.code));
}

export async function permissionScope(
  q: ReportQuery,
  membershipId: string,
  code: string,
): Promise<PermissionScope | null> {
  const rows = await q<{
    organization_id: string | null;
    organizational_unit_id: string | null;
    include_subunits: boolean;
  }>(
    `select ur.organization_id, ur.organizational_unit_id, ur.include_subunits
     from core.user_roles ur
     join core.role_permissions rp on rp.tenant_id = ur.tenant_id and rp.role_id = ur.role_id
     join core.permissions p on p.id = rp.permission_id
     where ur.membership_id = $1 and p.code = $2 and ${VALID}`,
    [membershipId, code],
  );
  if (rows.length === 0) return null;
  if (rows.some((r) => !r.organization_id && !r.organizational_unit_id)) {
    return { unrestricted: true, organizationIds: [], unitIds: [] };
  }
  const organizationIds = new Set<string>();
  const exact: string[] = [];
  const roots: string[] = [];
  for (const r of rows) {
    if (r.organizational_unit_id) {
      (r.include_subunits ? roots : exact).push(r.organizational_unit_id);
    } else if (r.organization_id) {
      organizationIds.add(r.organization_id);
    }
  }
  const unitIds = new Set(exact);
  if (roots.length) {
    const sub = await q<{ id: string }>(
      `with recursive subtree as (
         select id from core.organizational_units where id = any($1::uuid[]) and deleted_at is null
         union
         select u.id from core.organizational_units u join subtree s on u.parent_id = s.id
         where u.deleted_at is null)
       select id from subtree`,
      [`{${roots.join(',')}}`],
    );
    for (const r of sub) unitIds.add(r.id);
  }
  return { unrestricted: false, organizationIds: [...organizationIds], unitIds: [...unitIds] };
}

/** Condição em texto, com parâmetros posicionais acumulados em `params`. */
type Clause = (params: unknown[]) => string;
const param = (params: unknown[], v: unknown) => {
  params.push(v);
  return `$${params.length}`;
};
const uuids = (ids: string[]) => `{${ids.join(',')}}`;

function inScope(scope: PermissionScope | null, org: string, unit: string): Clause {
  return (params) => {
    if (!scope) return 'false';
    if (scope.unrestricted) return 'true';
    const parts: string[] = [];
    if (scope.organizationIds.length) {
      parts.push(`${org} = any(${param(params, uuids(scope.organizationIds))}::uuid[])`);
    }
    if (scope.unitIds.length) {
      parts.push(`${unit} = any(${param(params, uuids(scope.unitIds))}::uuid[])`);
    }
    return parts.length ? `(${parts.join(' or ')})` : 'false';
  };
}

/** Contratos visíveis (alias `c`), ou null sem leitura de contratos. */
async function contractClause(
  q: ReportQuery,
  membershipId: string,
): Promise<{ clause: Clause; all: boolean } | null> {
  const read = await permissionScope(q, membershipId, 'contracts:contract:read');
  const assigned = await permissionScope(q, membershipId, 'contracts:contract:read_assigned');
  if (!read && !assigned) return null;
  if (read?.unrestricted) return { clause: () => 'true', all: true };
  return {
    all: false,
    clause: (params) => {
      const parts: string[] = [];
      if (read) parts.push(inScope(read, 'c.organization_id', 'c.managing_unit_id')(params));
      if (assigned) {
        parts.push(`exists (select 1 from contracts.contract_designations d
          where d.contract_id = c.id and d.membership_id = ${param(params, membershipId)}::uuid
            and d.revoked_at is null and d.starts_on <= current_date
            and (d.ends_on is null or d.ends_on >= current_date))`);
      }
      return `(${parts.join(' or ')})`;
    },
  };
}

/** Documentos visíveis (alias `i`), ou null sem leitura documental. */
async function documentClause(
  q: ReportQuery,
  membershipId: string,
  permissions: Set<string>,
  contracts: { clause: Clause } | null,
): Promise<Clause | null> {
  const docScope = await permissionScope(q, membershipId, 'contracts:document:read');
  if (!docScope) return null;
  const pr = permissions.has('contracts:price_registration:read')
    ? await permissionScope(q, membershipId, 'contracts:price_registration:read')
    : null;
  return (params) => {
    const parts: string[] = [];
    if (contracts) {
      const where = contracts.clause(params);
      parts.push(`(i.source = 'contrato' and exists (select 1 from contracts.contracts c
        where c.id = i.contract_id and c.deleted_at is null and ${where}))`);
      if (permissions.has('contracts:inspection:read')) {
        parts.push(`(i.source = 'evidencia' and exists (select 1 from contracts.contracts c
          where c.id = i.contract_id and c.deleted_at is null and ${where}))`);
      }
    }
    if (permissions.has('contracts:supplier:read')) parts.push(`i.source = 'fornecedor'`);
    if (pr) {
      parts.push(`(i.source = 'ata' and exists (select 1 from contracts.price_registrations pr
        where pr.id = i.price_registration_id and ${inScope(pr, 'pr.organization_id', 'pr.managing_unit_id')(params)}))`);
    }
    if (docScope.unrestricted) parts.push(`i.source = 'avulso'`);
    else {
      parts.push(
        `(i.source = 'avulso' and (i.organizational_unit_id is null${
          docScope.unitIds.length
            ? ` or i.organizational_unit_id = any(${param(params, uuids(docScope.unitIds))}::uuid[])`
            : ''
        }))`,
      );
    }
    const me = param(params, membershipId);
    const grant = `exists (select 1 from contracts.document_access_grants g
      where g.chain_id = i.chain_id and (
        g.membership_id = ${me}::uuid
        or g.role_id in (select ur.role_id from core.user_roles ur
          where ur.membership_id = ${me}::uuid and ${VALID})
        or g.organizational_unit_id = (
          select m.organizational_unit_id from core.memberships m where m.id = ${me}::uuid)))`;
    const level = permissions.has('contracts:document:restricted')
      ? `(i.access_level in ('interno', 'restrito') or ${grant})`
      : `(i.access_level = 'interno' or ${grant})`;
    return `((${parts.join(' or ')}) and ${level})`;
  };
}

/** Processos do fluxo genérico visíveis (alias `w`). */
async function instanceClause(
  q: ReportQuery,
  membershipId: string,
  documents: Clause | null,
): Promise<Clause> {
  const scope = await permissionScope(q, membershipId, 'contracts:workflow:read');
  return (params) => {
    const me = param(params, membershipId);
    const designated = `(t.assignee_membership_id = ${me}::uuid
      or t.assignee_role_id in (select ur.role_id from core.user_roles ur
        where ur.membership_id = ${me}::uuid and ${VALID})
      or t.assignee_unit_id = (
        select m.organizational_unit_id from core.memberships m where m.id = ${me}::uuid))`;
    const participant = `(w.started_by_membership_id = ${me}::uuid or exists (
      select 1 from contracts.workflow_tasks t where t.instance_id = w.id and (
        ${designated} or t.claimed_by_membership_id = ${me}::uuid
        or t.decided_by_membership_id = ${me}::uuid)))`;
    let byScope = 'false';
    if (scope?.unrestricted) byScope = 'true';
    else if (scope) {
      byScope = `(w.organizational_unit_id = any(${param(params, uuids(scope.unitIds))}::uuid[])
        or (select ou.organization_id from core.organizational_units ou
            where ou.id = w.organizational_unit_id) = any(${param(params, uuids(scope.organizationIds))}::uuid[]))`;
    }
    const doc = documents
      ? `exists (select 1 from contracts.document_index i where i.id = w.document_id and ${documents(params)})`
      : 'false';
    return `((${byScope} and (w.document_id is null or ${doc})) or ${participant})`;
  };
}

/**
 * Calcula e congela o alcance de quem lê. `areas` diz o que o relatório usa; o resto fica
 * nulo. Acima de `max` registros, recusa (o relatório precisa de filtro).
 */
export async function computeReportScope(
  q: ReportQuery,
  membershipId: string,
  areas: { contracts?: boolean; documents?: boolean; instances?: boolean },
  max = 20_000,
): Promise<ReportScope> {
  const permissions = await permissionCodes(q, membershipId);
  const out: ReportScope = { permissions, contractIds: null, documentIds: null, instanceIds: null };
  const contracts = await contractClause(q, membershipId);
  const ids = async (text: string, params: unknown[], what: string) => {
    const rows = await q<{ id: string }>(`${text} limit ${max + 1}`, params);
    if (rows.length > max) throw new ScopeTooLargeError(what);
    return rows.map((r) => r.id);
  };
  if (areas.contracts) {
    if (!contracts) out.contractIds = [];
    else if (!contracts.all) {
      const params: unknown[] = [];
      out.contractIds = await ids(
        `select c.id from contracts.contracts c where c.deleted_at is null and ${contracts.clause(params)}`,
        params,
        'contratos',
      );
    }
  }
  const documents =
    areas.documents || areas.instances
      ? await documentClause(q, membershipId, permissions, contracts)
      : null;
  if (areas.documents) {
    if (!documents) out.documentIds = [];
    else {
      const params: unknown[] = [];
      out.documentIds = await ids(
        `select i.id from contracts.document_index i where ${documents(params)}`,
        params,
        'documentos',
      );
    }
  }
  if (areas.instances) {
    const clause = await instanceClause(q, membershipId, documents);
    const params: unknown[] = [];
    out.instanceIds = await ids(
      `select w.id from contracts.workflow_instances w where ${clause(params)}`,
      params,
      'processos',
    );
  }
  return out;
}
