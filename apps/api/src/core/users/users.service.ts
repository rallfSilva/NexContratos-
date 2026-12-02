import { Inject, Injectable } from '@nestjs/common';
import type { RoleGrant, RoleGrantInput, UserDetail } from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import { formatCpf, maskCpf } from '@nexmind/shared';
import { FieldCrypto } from '../../common/crypto/field-crypto.service';
import { fieldError, mapConstraint } from '../../common/problem/db-errors';
import { ProblemException } from '../../common/problem/problem.exception';
import { AccessService } from '../access/access.service';
import type { TenantRequestContext } from '../auth/auth.types';

export interface MemberRow extends Record<string, unknown> {
  membership_id: string;
  user_id: string;
  full_name: string;
  email: string;
  phone: string | null;
  cpf_encrypted: string | null;
  keycloak_subject: string | null;
  job_title: string | null;
  registration_number: string | null;
  organizational_unit_id: string | null;
  unit: string | null;
  unit_organization_id: string | null;
  status: string;
  valid_from: string | null;
  valid_until: string | null;
  invited_at: Date | null;
  activated_at: Date | null;
}

export const GRANT_CONSTRAINTS = {
  user_roles_role_fk: { field: 'grant.roleId', message: 'perfil inválido' },
  user_roles_organization_fk: { field: 'grant.organizationId', message: 'entidade inválida' },
  user_roles_unit_fk: { field: 'grant.organizationalUnitId', message: 'unidade inválida' },
  memberships_unit_fk: { field: 'organizationalUnitId', message: 'unidade de lotação inválida' },
  memberships_tenant_registration_key: {
    message: 'Já existe um servidor com esta matrícula no órgão.',
    conflict: true,
  },
  users_cpf_hash_key: { message: 'Este CPF já está cadastrado para outra pessoa.', conflict: true },
};

/** Regras de vínculo e de perfis compartilhadas pelas rotas de usuários. */
@Injectable()
export class UsersService {
  constructor(
    private readonly access: AccessService,
    @Inject(FieldCrypto) private readonly crypto: FieldCrypto,
  ) {}

  async load(tx: Transaction, membershipId: string, forUpdate = false): Promise<MemberRow> {
    const { rows } = await tx.execute<MemberRow>(sql`
      select m.id as membership_id, u.id as user_id, u.full_name, u.email, u.phone, u.cpf_encrypted,
        u.keycloak_subject, m.job_title, m.registration_number, m.organizational_unit_id,
        ou.name as unit, ou.organization_id as unit_organization_id, m.status,
        m.valid_from::text as valid_from, m.valid_until::text as valid_until,
        m.invited_at, m.activated_at
      from core.memberships m
      join core.users u on u.id = m.user_id
      left join core.organizational_units ou
        on ou.tenant_id = m.tenant_id and ou.id = m.organizational_unit_id
      where m.id = ${membershipId}
      ${forUpdate ? sql`for update of m` : sql``}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Usuário não encontrado no órgão.');
    return rows[0];
  }

  async grants(tx: Transaction, membershipId: string): Promise<RoleGrant[]> {
    const { rows } = await tx.execute<{
      id: string;
      role_id: string;
      role_code: string;
      role_name: string;
      organization_id: string | null;
      organization: string | null;
      organizational_unit_id: string | null;
      unit: string | null;
      include_subunits: boolean;
      valid_from: string | null;
      valid_until: string | null;
    }>(sql`
      select ur.id, r.id as role_id, r.code as role_code, r.name as role_name,
        ur.organization_id, o.name as organization, ur.organizational_unit_id, ou.name as unit,
        ur.include_subunits, ur.valid_from::text as valid_from, ur.valid_until::text as valid_until
      from core.user_roles ur
      join core.roles r on r.tenant_id = ur.tenant_id and r.id = ur.role_id
      left join core.organizations o on o.tenant_id = ur.tenant_id and o.id = ur.organization_id
      left join core.organizational_units ou
        on ou.tenant_id = ur.tenant_id and ou.id = ur.organizational_unit_id
      where ur.membership_id = ${membershipId}
      order by r.name`);
    return rows.map((r) => ({
      id: r.id,
      roleId: r.role_id,
      roleCode: r.role_code,
      roleName: r.role_name,
      organizationId: r.organization_id,
      organization: r.organization,
      organizationalUnitId: r.organizational_unit_id,
      unit: r.unit,
      includeSubunits: r.include_subunits,
      validFrom: r.valid_from,
      validUntil: r.valid_until,
    }));
  }

  async detail(tx: Transaction, membershipId: string, fullCpf: boolean): Promise<UserDetail> {
    const m = await this.load(tx, membershipId);
    const grants = await this.grants(tx, membershipId);
    return {
      membershipId: m.membership_id,
      userId: m.user_id,
      fullName: m.full_name,
      email: m.email,
      jobTitle: m.job_title,
      unit: m.unit,
      status: m.status,
      roles: grants.map((g) => ({
        code: g.roleCode,
        name: g.roleName,
        organization: g.organization,
        unit: g.unit,
      })),
      phone: m.phone,
      cpf: this.cpfFor(m.cpf_encrypted, fullCpf),
      registrationNumber: m.registration_number,
      organizationalUnitId: m.organizational_unit_id,
      validFrom: m.valid_from,
      validUntil: m.valid_until,
      invitedAt: m.invited_at ? new Date(m.invited_at).toISOString() : null,
      activatedAt: m.activated_at ? new Date(m.activated_at).toISOString() : null,
      linkedToIdentityProvider: Boolean(m.keycloak_subject),
      grants,
    };
  }

  cpfFor(encrypted: string | null, full: boolean): string | null {
    if (!encrypted || !this.crypto.available) return null;
    const cpf = this.crypto.decrypt(encrypted);
    return full ? formatCpf(cpf) : maskCpf(cpf);
  }

  /** Grava o CPF da pessoa se ainda não houver; não substitui o de outra conta. */
  async setCpf(tx: Transaction, userId: string, cpf: string): Promise<void> {
    const hash = this.crypto.blindIndex(cpf);
    const { rows } = await tx.execute<{ cpf_hash: string | null }>(
      sql`select cpf_hash from core.users where id = ${userId}`,
    );
    const current = rows[0]?.cpf_hash ?? null;
    if (current === hash) return;
    if (current) fieldError('cpf', 'o CPF não confere com o já registrado para esta pessoa');
    await tx
      .execute(
        sql`update core.users set cpf_encrypted = ${this.crypto.encrypt(cpf)},
                   cpf_hash = ${hash}, updated_at = now() where id = ${userId}`,
      )
      .catch((e: unknown) => mapConstraint(e, GRANT_CONSTRAINTS));
  }

  /** Confere unidade de lotação: ativa e no escopo de quem altera. */
  async assertLotacao(
    tx: Transaction,
    tenant: TenantRequestContext,
    permission: string,
    unitId: string | null | undefined,
  ): Promise<void> {
    if (!unitId) return;
    const { rows } = await tx.execute<{ organization_id: string; status: string }>(sql`
      select organization_id, status from core.organizational_units
      where id = ${unitId} and deleted_at is null`);
    const unit = rows[0];
    if (!unit) fieldError('organizationalUnitId', 'unidade de lotação não encontrada');
    if (unit.status !== 'active') fieldError('organizationalUnitId', 'a unidade está arquivada');
    await this.access.assertInScope(tx, tenant.membershipId, permission, {
      organizationId: unit.organization_id,
      unitId,
    });
  }

  /**
   * Confere a atribuição de perfil: o perfil existe e não está arquivado, a unidade pertence à
   * entidade informada e o escopo cabe no escopo de quem atribui (`core:role:assign`).
   */
  async assertGrant(
    tx: Transaction,
    tenant: TenantRequestContext,
    grant: RoleGrantInput,
  ): Promise<{ organizationId: string | null; unitId: string | null }> {
    const { rows: roles } = await tx.execute<{ archived_at: Date | null }>(
      sql`select archived_at from core.roles where id = ${grant.roleId}`,
    );
    if (!roles[0]) fieldError('grant.roleId', 'perfil não encontrado');
    if (roles[0].archived_at) fieldError('grant.roleId', 'o perfil está arquivado');

    let organizationId = grant.organizationId ?? null;
    const unitId = grant.organizationalUnitId ?? null;
    if (unitId) {
      const { rows } = await tx.execute<{ organization_id: string }>(sql`
        select organization_id from core.organizational_units
        where id = ${unitId} and deleted_at is null and status = 'active'`);
      if (!rows[0]) fieldError('grant.organizationalUnitId', 'unidade não encontrada ou arquivada');
      if (organizationId && organizationId !== rows[0].organization_id) {
        fieldError('grant.organizationalUnitId', 'a unidade não pertence à entidade escolhida');
      }
      organizationId = rows[0].organization_id;
    }
    // Perfil sem escopo (órgão inteiro) só é atribuído por quem tem escopo irrestrito.
    await this.access.assertInScope(tx, tenant.membershipId, 'core:role:assign', {
      organizationId,
      unitId,
    });
    return { organizationId: unitId ? null : organizationId, unitId };
  }

  async insertGrant(
    tx: Transaction,
    tenant: TenantRequestContext,
    membershipId: string,
    grant: RoleGrantInput,
    scope: { organizationId: string | null; unitId: string | null },
  ): Promise<string> {
    const { rows } = await tx
      .execute<{ id: string }>(
        sql`
        insert into core.user_roles (tenant_id, membership_id, role_id, organization_id,
          organizational_unit_id, include_subunits, valid_from, valid_until, created_by, updated_by)
        values (${tenant.tenantId}, ${membershipId}, ${grant.roleId}, ${scope.organizationId},
          ${scope.unitId}, ${grant.includeSubunits ?? true}, ${grant.validFrom ?? null},
          ${grant.validUntil ?? null}, ${tenant.userId}, ${tenant.userId})
        returning id`,
      )
      .catch((e: unknown) => mapConstraint(e, GRANT_CONSTRAINTS));
    return rows[0]!.id;
  }

  /**
   * O órgão não pode ficar sem administrador: depois da mudança, precisa restar ao menos um
   * vínculo ativo com o perfil `tenant_admin` sem restrição de escopo.
   */
  async assertAdminRemains(tx: Transaction): Promise<void> {
    const { rows } = await tx.execute<{ n: number }>(sql`
      select count(distinct m.id)::int as n
      from core.memberships m
      join core.user_roles ur on ur.tenant_id = m.tenant_id and ur.membership_id = m.id
      join core.roles r on r.tenant_id = ur.tenant_id and r.id = ur.role_id
      where m.status = 'active' and r.code = 'tenant_admin' and r.archived_at is null
        and ur.organization_id is null and ur.organizational_unit_id is null
        and (ur.valid_until is null or ur.valid_until >= current_date)`);
    if ((rows[0]?.n ?? 0) === 0) {
      throw new ProblemException(
        'invalidState',
        'O órgão precisa manter ao menos um administrador institucional ativo.',
      );
    }
  }
}
