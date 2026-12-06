import { Injectable } from '@nestjs/common';
import type { RecordHistoryEntry } from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';
import { ProblemException } from '../../../common/problem/problem.exception';
import { AccessService } from '../../../core/access/access.service';
import type { PermissionScope, TenantRequestContext } from '../../../core/auth/auth.types';
import { uuidList } from '../contract-access.service';
import { dbConstraint } from '../inspection/shared';

export const PR_READ = 'contracts:price_registration:read';
export const PR_VALUE_READ = 'contracts:price_registration:value_read';
export const PR_CREATE = 'contracts:price_registration:create';
export const PR_UPDATE = 'contracts:price_registration:update';
export const PR_MANAGE_ITEMS = 'contracts:price_registration:manage_items';
export const PR_MANAGE_PARTIES = 'contracts:price_registration:manage_parties';
export const PR_CONFIGURE = 'contracts:price_registration:configure';
export const PR_EXPORT = 'contracts:price_registration:export';
export const PR_REQUEST_CREATE = 'contracts:pr_request:create';
export const PR_REQUEST_REVIEW = 'contracts:pr_request:review';
export const PR_REQUEST_DECIDE = 'contracts:pr_request:decide';

export interface LockedRegistration extends Record<string, unknown> {
  id: string;
  number: string;
  year: number;
  role: 'gerenciador' | 'participante' | 'aderente';
  status: 'rascunho' | 'vigente' | 'suspensa' | 'encerrada' | 'cancelada';
  organization_id: string;
  managing_unit_id: string | null;
  legal_regime: string;
  starts_on: string;
  ends_on: string;
}

/**
 * Quem enxerga e altera qual ata: o alcance (U) da permissão do perfil, pela entidade ou unidade
 * gestora da ata. Fora do alcance de leitura a ata não existe (404).
 */
@Injectable()
export class PriceRegistrationAccess {
  constructor(private readonly access: AccessService) {}

  /** Condição sobre o alias `pr` (contracts.price_registrations). */
  async visibility(tx: Transaction, tenant: TenantRequestContext): Promise<SQL> {
    const scope = await this.access.scopeFor(tx, tenant.membershipId, PR_READ);
    if (!scope) throw new ProblemException('permissionDenied', undefined, { permission: PR_READ });
    return this.inScope(scope);
  }

  /** Quem lê todas as atas do órgão (sem restrição de entidade ou unidade). */
  async readsAll(tx: Transaction, tenant: TenantRequestContext): Promise<boolean> {
    const scope = await this.access.scopeFor(tx, tenant.membershipId, PR_READ);
    return scope?.unrestricted === true;
  }

  async permissions(tx: Transaction, tenant: TenantRequestContext): Promise<Set<string>> {
    return new Set(await this.access.permissionCodes(tx, tenant.membershipId));
  }

  async canWrite(
    tx: Transaction,
    tenant: TenantRequestContext,
    permission: string,
    organizationId: string,
    unitId: string | null,
  ): Promise<boolean> {
    const scope = await this.access.scopeFor(tx, tenant.membershipId, permission);
    if (!scope) return false;
    return (
      scope.unrestricted ||
      scope.organizationIds.includes(organizationId) ||
      (unitId !== null && scope.unitIds.includes(unitId))
    );
  }

  async assertWriteScope(
    tx: Transaction,
    tenant: TenantRequestContext,
    permission: string,
    organizationId: string,
    unitId: string | null,
  ): Promise<void> {
    const scope = await this.access.scopeFor(tx, tenant.membershipId, permission);
    if (!scope) throw new ProblemException('permissionDenied', undefined, { permission });
    if (!(await this.canWrite(tx, tenant, permission, organizationId, unitId))) {
      throw new ProblemException(
        'permissionDenied',
        'A entidade ou unidade da ata está fora do alcance do seu perfil.',
        { permission },
      );
    }
  }

  async findVisible(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<LockedRegistration> {
    const where = await this.visibility(tx, tenant);
    const { rows } = await tx.execute<LockedRegistration>(sql`
      select pr.id, pr.number, pr.year, pr.role, pr.status, pr.organization_id,
        pr.managing_unit_id, pr.legal_regime, pr.starts_on::text as starts_on,
        pr.ends_on::text as ends_on
      from contracts.price_registrations pr
      where pr.id = ${id} and pr.deleted_at is null and ${where}`);
    if (!rows[0])
      throw new ProblemException('notFound', 'Ata de registro de preços não encontrada.');
    return rows[0];
  }

  /** Trava a ata para escrita: visível ao usuário e no alcance da permissão. */
  async lockForWrite(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
    permission: string,
  ): Promise<LockedRegistration> {
    await tx.execute(sql`select 1 from contracts.price_registrations where id = ${id} for update`);
    const pr = await this.findVisible(tx, tenant, id);
    await this.assertWriteScope(tx, tenant, permission, pr.organization_id, pr.managing_unit_id);
    return pr;
  }

  private inScope(scope: PermissionScope): SQL {
    if (scope.unrestricted) return sql`true`;
    const parts: SQL[] = [];
    if (scope.organizationIds.length)
      parts.push(sql`pr.organization_id = any(${uuidList(scope.organizationIds)})`);
    if (scope.unitIds.length)
      parts.push(sql`pr.managing_unit_id = any(${uuidList(scope.unitIds)})`);
    return parts.length ? sql`(${sql.join(parts, sql` or `)})` : sql`false`;
  }
}

/** Recusas do banco das atas traduzidas em 422 (campo) ou 409 (situação). */
const FIELDS: Record<string, string> = {
  external_agencies_cnpj_check: 'cnpj',
  external_agencies_tenant_cnpj_key: 'cnpj',
  external_agencies_location_check: 'uf',
  price_registrations_manager_check: 'managerAgencyId',
  price_registrations_period_check: 'endsOn',
  price_registrations_irp_check: 'irpEndsOn',
  price_registrations_pncp_purchase_check: 'pncpPurchaseCnpj',
  price_registrations_reason_check: 'reason',
  price_registrations_own_number_key: 'number',
  price_registrations_external_number_key: 'number',
  price_registrations_organization_fk: 'organizationId',
  price_registrations_managing_unit_fk: 'managingUnitId',
  price_registrations_manager_agency_fk: 'managerAgencyId',
  price_registration_parties_who_check: 'organizationId',
  price_registration_parties_manager_key: 'kind',
  price_registration_parties_organization_key: 'organizationId',
  price_registration_parties_agency_key: 'externalAgencyId',
  price_registration_parties_organization_fk: 'organizationId',
  price_registration_parties_agency_fk: 'externalAgencyId',
  price_registration_parties_unit_fk: 'managingUnitId',
  price_registration_suppliers_key: 'supplierId',
  price_registration_suppliers_reserve_check: 'reserveKind',
  price_registration_suppliers_reason_check: 'statusReason',
  price_registration_suppliers_supplier_fk: 'supplierId',
  price_registration_items_number_key: 'number',
  price_registration_items_reason_check: 'statusReason',
  price_registration_items_same_registration: 'registrationSupplierId',
  price_registration_item_allocations_party: 'allocations',
  price_registration_item_allocations_same_registration: 'allocations',
  price_registration_item_allocations_key: 'allocations',
  price_registration_term_entries_extend: 'endsOn',
  price_registration_term_entries_limit: 'endsOn',
  price_registration_rules_code_key: 'code',
  price_registration_quantity_entries_balance: 'quantity',
};

const dbMessage = (error: unknown): string | undefined => {
  let e: unknown = error;
  while (e && typeof e === 'object') {
    const pg = e as { constraint?: string; message?: string; cause?: unknown };
    if (pg.constraint && pg.message) return pg.message;
    e = pg.cause;
  }
  return undefined;
};

const MESSAGES: Record<string, string> = {
  external_agencies_tenant_cnpj_key: 'já existe órgão externo com este CNPJ',
  price_registrations_own_number_key: 'já existe ata com este número e ano nesta entidade',
  price_registrations_external_number_key: 'já existe ata com este número e ano deste gerenciador',
  price_registration_parties_manager_key: 'a ata já tem um órgão gerenciador',
  price_registration_parties_organization_key: 'esta entidade já é parte da ata',
  price_registration_parties_agency_key: 'este órgão já é parte da ata',
  price_registration_suppliers_key: 'este fornecedor já está registrado na ata',
  price_registration_items_number_key: 'já existe item com este número na ata',
  price_registration_item_allocations_key: 'a mesma parte aparece duas vezes na distribuição',
  price_registration_rules_code_key: 'já existe regra com este código',
};

/** Executa a gravação e traduz as recusas do banco. */
export async function prGuard<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    const c = dbConstraint(error);
    if (!c) throw error;
    const message = MESSAGES[c] ?? dbMessage(error) ?? 'Operação recusada.';
    if (c in FIELDS) {
      throw new ProblemException('validation', 'Verifique os campos informados.', {
        errors: [{ field: FIELDS[c]!, message }],
      });
    }
    if (
      c.endsWith('_locked') ||
      c.endsWith('_transition') ||
      c.endsWith('_activation') ||
      c.endsWith('_state') ||
      c.endsWith('_party') ||
      c.endsWith('_balance')
    ) {
      throw new ProblemException('invalidState', message);
    }
    throw error;
  }
}

interface HistoryRow extends Record<string, unknown> {
  id: string;
  action: 'created' | 'updated';
  from_status: string | null;
  to_status: string | null;
  changes: RecordHistoryEntry['changes'];
  reason: string | null;
  actor: string | null;
  occurred_at: Date;
}

const HIDDEN = new Set(['updated_at', 'updated_by', 'version', 'created_at', 'created_by']);

/** Histórico da ata e dos seus registros, do mais antigo para o mais novo. */
export async function registrationHistory(
  tx: Transaction,
  registrationId: string,
  limit = 200,
): Promise<RecordHistoryEntry[]> {
  const { rows } = await tx.execute<HistoryRow>(sql`
    select * from (
      select h.id, h.action, h.from_status, h.to_status, h.changes, h.reason, h.occurred_at,
        us.full_name as actor
      from contracts.price_registration_history h
      left join core.users us on us.id = h.actor_user_id
      where h.price_registration_id = ${registrationId}
      order by h.occurred_at desc, h.id desc
      limit ${limit}) x
    order by x.occurred_at, x.id`);
  return rows.map((r) => ({
    id: r.id,
    action: r.action,
    fromStatus: r.from_status,
    toStatus: r.to_status,
    changes: Object.fromEntries(Object.entries(r.changes).filter(([k]) => !HIDDEN.has(k))),
    reason: r.reason,
    actor: r.actor,
    occurredAt: new Date(r.occurred_at).toISOString(),
  }));
}

/** Fim máximo da vigência com a prorrogação: um ano mais igual período (art. 84). */
export function maxEndsOn(legalRegime: string, startsOn: string): string | null {
  if (legalRegime !== 'lei_14133') return null;
  const d = new Date(`${startsOn}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() + 2);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
