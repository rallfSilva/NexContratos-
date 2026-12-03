import { Injectable } from '@nestjs/common';
import { type SQL, type Transaction, sql } from '@nexmind/database';
import { ProblemException } from '../../common/problem/problem.exception';
import { AccessService } from '../../core/access/access.service';
import type { PermissionScope, TenantRequestContext } from '../../core/auth/auth.types';

/** Lista de UUIDs como um único parâmetro (`= any(...)`), sem montar SQL com texto. */
export const uuidList = (ids: string[]) => sql`string_to_array(${ids.join(',')}, ',')::uuid[]`;

export interface LockedContract extends Record<string, unknown> {
  id: string;
  number: string;
  status: 'draft' | 'active' | 'suspended' | 'closed' | 'terminated' | 'cancelled';
  organization_id: string;
  managing_unit_id: string | null;
}

export interface ContractVisibility {
  scope: 'all' | 'scoped' | 'assigned';
  /** Condição sobre o alias `c` (contracts.contracts). */
  where: SQL;
}

/**
 * Quem enxerga qual contrato. `contracts:contract:read` respeita o escopo (U) do perfil
 * (entidade ou unidade gestora); `contracts:contract:read_assigned` libera só os contratos em
 * que o servidor tem designação vigente (D). A combinação soma os dois alcances.
 */
@Injectable()
export class ContractAccess {
  constructor(private readonly access: AccessService) {}

  async visibility(tx: Transaction, tenant: TenantRequestContext): Promise<ContractVisibility> {
    const read = await this.access.scopeFor(tx, tenant.membershipId, 'contracts:contract:read');
    const assigned = await this.access.scopeFor(
      tx,
      tenant.membershipId,
      'contracts:contract:read_assigned',
    );
    if (!read && !assigned) {
      throw new ProblemException('permissionDenied', undefined, {
        permission: 'contracts:contract:read',
      });
    }
    if (read?.unrestricted) return { scope: 'all', where: sql`true` };

    const parts: SQL[] = [];
    if (read) parts.push(this.inScope(read, sql`c.organization_id`, sql`c.managing_unit_id`));
    if (assigned) {
      parts.push(sql`exists (
        select 1 from contracts.contract_designations d
        where d.contract_id = c.id and d.membership_id = ${tenant.membershipId}
          and d.revoked_at is null and d.starts_on <= current_date
          and (d.ends_on is null or d.ends_on >= current_date))`);
    }
    return { scope: read ? 'scoped' : 'assigned', where: sql`(${sql.join(parts, sql` or `)})` };
  }

  /** Confere se a entidade/unidade do contrato está no escopo da permissão de escrita. */
  async assertWriteScope(
    tx: Transaction,
    tenant: TenantRequestContext,
    permission: string,
    organizationId: string,
    unitId: string | null,
  ): Promise<void> {
    const scope = await this.access.scopeFor(tx, tenant.membershipId, permission);
    if (!scope) throw new ProblemException('permissionDenied', undefined, { permission });
    if (scope.unrestricted) return;
    const ok =
      scope.organizationIds.includes(organizationId) ||
      (unitId !== null && scope.unitIds.includes(unitId));
    if (!ok) {
      throw new ProblemException(
        'permissionDenied',
        'A entidade ou unidade do contrato está fora do alcance do seu perfil.',
        { permission },
      );
    }
  }

  /**
   * Trava o contrato para escrita: precisa estar visível ao usuário e no alcance da permissão.
   * Usado pelas rotas filhas (itens, documentos, designações).
   */
  async lockForWrite(
    tx: Transaction,
    tenant: TenantRequestContext,
    contractId: string,
    permission: string,
  ): Promise<LockedContract> {
    await tx.execute(sql`select 1 from contracts.contracts where id = ${contractId} for update`);
    const contract = await this.findVisible(tx, tenant, contractId);
    await this.assertWriteScope(
      tx,
      tenant,
      permission,
      contract.organization_id,
      contract.managing_unit_id,
    );
    return contract;
  }

  /** Contrato visível ao usuário (404 fora do alcance). */
  async findVisible(
    tx: Transaction,
    tenant: TenantRequestContext,
    contractId: string,
  ): Promise<LockedContract> {
    const v = await this.visibility(tx, tenant);
    const { rows } = await tx.execute<LockedContract>(sql`
      select c.id, c.number, c.status, c.organization_id, c.managing_unit_id
      from contracts.contracts c
      where c.id = ${contractId} and c.deleted_at is null and ${v.where}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Contrato não encontrado.');
    return rows[0];
  }

  async permissions(tx: Transaction, tenant: TenantRequestContext): Promise<Set<string>> {
    return new Set(await this.access.permissionCodes(tx, tenant.membershipId));
  }

  private inScope(scope: PermissionScope, org: SQL, unit: SQL): SQL {
    const parts: SQL[] = [];
    if (scope.organizationIds.length)
      parts.push(sql`${org} = any(${uuidList(scope.organizationIds)})`);
    if (scope.unitIds.length) parts.push(sql`${unit} = any(${uuidList(scope.unitIds)})`);
    return parts.length ? sql`(${sql.join(parts, sql` or `)})` : sql`false`;
  }
}
