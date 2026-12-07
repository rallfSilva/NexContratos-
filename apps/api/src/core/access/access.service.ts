import { Injectable } from '@nestjs/common';
import type { Transaction } from '@nexmind/database';
import { sql } from '@nexmind/database';
import { ProblemException } from '../../common/problem/problem.exception';
import type { PermissionScope } from '../auth/auth.types';

interface GrantRow extends Record<string, unknown> {
  organization_id: string | null;
  organizational_unit_id: string | null;
  include_subunits: boolean;
}

/** Vínculo fictício do acesso de suporte (fase 14): só as permissões de leitura do catálogo. */
export const SUPPORT_MEMBERSHIP_ID = '00000000-0000-0000-0000-000000000000';

/** Leituras que o suporte nunca recebe (dados pessoais e bancários). */
const SUPPORT_EXCLUDED = ['core:user:read_sensitive', 'contracts:supplier_bank:read'];

/**
 * RBAC no servidor: permissões e escopos de um vínculo (membership). Sempre dentro da transação
 * com o contexto do órgão, então o RLS já restringe as linhas ao cliente certo.
 */
@Injectable()
export class AccessService {
  /** Escopo do vínculo para a permissão, ou `null` se ele não a possui. */
  async scopeFor(
    tx: Transaction,
    membershipId: string,
    permissionCode: string,
  ): Promise<PermissionScope | null> {
    if (membershipId === SUPPORT_MEMBERSHIP_ID) {
      const codes = await this.permissionCodes(tx, membershipId);
      return codes.includes(permissionCode)
        ? { unrestricted: true, organizationIds: [], unitIds: [] }
        : null;
    }
    const { rows } = await tx.execute<GrantRow>(sql`
      select ur.organization_id, ur.organizational_unit_id, ur.include_subunits
      from core.user_roles ur
      join core.role_permissions rp on rp.tenant_id = ur.tenant_id and rp.role_id = ur.role_id
      join core.permissions p on p.id = rp.permission_id
      where ur.membership_id = ${membershipId}
        and p.code = ${permissionCode}
        and (ur.valid_from is null or ur.valid_from <= current_date)
        and (ur.valid_until is null or ur.valid_until >= current_date)
    `);
    if (rows.length === 0) return null;

    // Uma atribuição sem entidade nem unidade vale para o órgão inteiro.
    if (rows.some((r) => !r.organization_id && !r.organizational_unit_id)) {
      return { unrestricted: true, organizationIds: [], unitIds: [] };
    }

    const organizationIds = new Set<string>();
    const unitRoots: { id: string; includeSubunits: boolean }[] = [];
    for (const r of rows) {
      if (r.organizational_unit_id) {
        unitRoots.push({ id: r.organizational_unit_id, includeSubunits: r.include_subunits });
      } else if (r.organization_id) {
        organizationIds.add(r.organization_id);
      }
    }

    const unitIds = await this.expandUnits(tx, unitRoots);
    return { unrestricted: false, organizationIds: [...organizationIds], unitIds };
  }

  /**
   * Garante que a entidade (e a unidade, quando houver) está no escopo da permissão. Escopo por
   * unidade só alcança registros daquela unidade; registros sem unidade exigem escopo de entidade.
   */
  async assertInScope(
    tx: Transaction,
    membershipId: string,
    permissionCode: string,
    target: { organizationId: string | null; unitId?: string | null },
  ): Promise<void> {
    const scope = await this.scopeFor(tx, membershipId, permissionCode);
    if (!scope) throw new ProblemException('permissionDenied');
    if (scope.unrestricted) return;
    if (target.organizationId && scope.organizationIds.includes(target.organizationId)) return;
    if (target.unitId && scope.unitIds.includes(target.unitId)) return;
    throw new ProblemException(
      'forbidden',
      'O registro está fora da entidade ou unidade em que o seu perfil atua.',
    );
  }

  /** Todas as permissões do vínculo (para o frontend esconder o que o usuário não pode fazer). */
  async permissionCodes(tx: Transaction, membershipId: string): Promise<string[]> {
    if (membershipId === SUPPORT_MEMBERSHIP_ID) {
      const { rows } = await tx.execute<{ code: string }>(sql`
        select code from core.permissions
        where code like '%:read' and code <> all(${`{${SUPPORT_EXCLUDED.join(',')}}`}::text[])
        order by code`);
      return rows.map((r) => r.code);
    }
    const { rows } = await tx.execute<{ code: string }>(sql`
      select distinct p.code
      from core.user_roles ur
      join core.role_permissions rp on rp.tenant_id = ur.tenant_id and rp.role_id = ur.role_id
      join core.permissions p on p.id = rp.permission_id
      where ur.membership_id = ${membershipId}
        and (ur.valid_from is null or ur.valid_from <= current_date)
        and (ur.valid_until is null or ur.valid_until >= current_date)
      order by p.code
    `);
    return rows.map((r) => r.code);
  }

  /** Expande as unidades-raiz com suas subunidades (quando o perfil inclui subunidades). */
  private async expandUnits(
    tx: Transaction,
    roots: { id: string; includeSubunits: boolean }[],
  ): Promise<string[]> {
    if (roots.length === 0) return [];
    const withChildren = roots.filter((r) => r.includeSubunits).map((r) => r.id);
    const exact = roots.filter((r) => !r.includeSubunits).map((r) => r.id);

    const ids = new Set<string>(exact);
    if (withChildren.length > 0) {
      const { rows } = await tx.execute<{ id: string }>(sql`
        with recursive subtree as (
          select id from core.organizational_units
          where id = any(${sql.raw(`array[${withChildren.map((id) => `'${assertUuid(id)}'`).join(',')}]::uuid[]`)})
            and deleted_at is null
          union
          select u.id from core.organizational_units u
          join subtree s on u.parent_id = s.id
          where u.deleted_at is null
        )
        select id from subtree
      `);
      for (const r of rows) ids.add(r.id);
    }
    return [...ids];
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertUuid(value: string): string {
  if (!UUID.test(value)) throw new Error('identificador inválido');
  return value;
}
