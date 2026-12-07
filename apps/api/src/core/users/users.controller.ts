import { ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  type InviteResult,
  type Page,
  type UserSummary,
  inviteInputSchema,
  membershipStatusSchema,
  membershipUpdateSchema,
  reasonBodySchema,
  roleGrantCreateSchema,
  userListQuerySchema,
} from '@nexmind/contracts';
import { sql } from '@nexmind/database';
import { isValidCpf } from '@nexmind/shared';
import { pageClause, toPage } from '../../common/http/pagination';
import { ZodBody } from '../../common/openapi/openapi';
import { RequirePermission } from '../../common/policy/access-policy.decorators';
import { fieldError, mapConstraint } from '../../common/problem/db-errors';
import { ProblemException } from '../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../common/validation/zod';
import { AccessService } from '../access/access.service';
import { EntitlementsService } from '../access/entitlements.service';
import { SegregationOfDutiesService } from '../access/sod.service';
import { AuditService } from '../audit/audit.service';
import type { TenantRequestContext } from '../auth/auth.types';
import {
  IDENTITY_PROVISIONER,
  type IdentityProvisioner,
} from '../identity-provider/identity-provisioner';
import { CurrentTenant } from '../tenancy/current-tenant.decorator';
import { TenantDb } from '../tenancy/tenant-db.service';
import { GRANT_CONSTRAINTS, UsersService } from './users.service';

interface UserRow extends Record<string, unknown> {
  membership_id: string;
  user_id: string;
  full_name: string;
  email: string;
  job_title: string | null;
  unit: string | null;
  status: string;
  total: number;
  roles: { code: string; name: string; organization: string | null; unit: string | null }[];
}

const SORT = {
  name: sql`u.full_name`,
  email: sql`u.email`,
  status: sql`m.status`,
  unit: sql`lot.name`,
};

/**
 * Servidores do órgão: convite (conta no Keycloak e e-mail de ativação), dados do vínculo,
 * lotação, situação e perfis com escopo. Toda autorização é conferida aqui, no servidor.
 */
@ApiTags('Usuários')
@Controller({ path: 'users', version: '1' })
export class UsersController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: AccessService,
    private readonly sod: SegregationOfDutiesService,
    private readonly users: UsersService,
    private readonly entitlements: EntitlementsService,
    @Inject(IDENTITY_PROVISIONER) private readonly idp: IdentityProvisioner,
  ) {}

  @Get()
  @RequirePermission('core:user:read')
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<Page<UserSummary>> {
    const q = parseQuery(userListQuerySchema, raw);
    const search = q.search ? `%${q.search.replace(/[%_\\]/g, '\\$&')}%` : null;
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<UserRow>(sql`
        select m.id as membership_id, u.id as user_id, u.full_name, u.email, m.job_title,
          lot.name as unit, m.status, count(*) over() as total,
          coalesce((
            select jsonb_agg(jsonb_build_object(
                     'code', r.code, 'name', r.name, 'organization', o.name, 'unit', ou.name)
                   order by r.name)
            from core.user_roles ur
            join core.roles r on r.tenant_id = ur.tenant_id and r.id = ur.role_id
            left join core.organizations o on o.tenant_id = ur.tenant_id and o.id = ur.organization_id
            left join core.organizational_units ou
              on ou.tenant_id = ur.tenant_id and ou.id = ur.organizational_unit_id
            where ur.membership_id = m.id
          ), '[]'::jsonb) as roles
        from core.memberships m
        join core.users u on u.id = m.user_id
        left join core.organizational_units lot
          on lot.tenant_id = m.tenant_id and lot.id = m.organizational_unit_id
        where (${q.status ?? null}::text is null or m.status = ${q.status ?? null})
          and (${search}::text is null
               or u.full_name ilike ${search} escape '\\' or u.email ilike ${search} escape '\\'
               or m.registration_number ilike ${search} escape '\\')
          and (${q.unitId ?? null}::uuid is null or m.organizational_unit_id = ${q.unitId ?? null})
          and (${q.roleId ?? null}::uuid is null or exists (
                select 1 from core.user_roles ur
                where ur.membership_id = m.id and ur.role_id = ${q.roleId ?? null}))
        ${pageClause(q, SORT, sql`m.id`)}`);
      return toPage(rows, q, (r) => ({
        membershipId: r.membership_id,
        userId: r.user_id,
        fullName: r.full_name,
        email: r.email,
        jobTitle: r.job_title,
        unit: r.unit,
        status: r.status,
        roles: r.roles,
      }));
    });
  }

  @Get(':id')
  @RequirePermission('core:user:read')
  get(@CurrentTenant() tenant: TenantRequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.tenantDb.run(tenant, async (tx) => {
      const perms = new Set(await this.access.permissionCodes(tx, tenant.membershipId));
      return this.users.detail(tx, id, perms.has('core:user:read_sensitive'));
    });
  }

  /**
   * Convida um servidor. Com o Keycloak configurado, cria a conta (ou reaproveita a existente)
   * e, depois de gravar o vínculo, pede ao Keycloak o e-mail para confirmar o endereço e definir
   * a senha. O vínculo nasce `invited` e vira `active` no primeiro login.
   */
  @Post('invite')
  @RequirePermission('core:user:invite', 'core:role:assign')
  @ZodBody(inviteInputSchema)
  async invite(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<InviteResult> {
    const body = parseBody(inviteInputSchema, raw);
    if (body.cpf && !isValidCpf(body.cpf)) fieldError('cpf', 'CPF inválido');

    // Confere o limite de usuários antes de criar a conta no provedor de identidade; a
    // conferência que vale é a de dentro da transação, com trava.
    await this.tenantDb.run(tenant, (tx) =>
      this.entitlements.assertLimit(tx, tenant.tenantId, 'users', 1),
    );

    let subject: string | null = null;
    let createdInIdp = false;
    if (this.idp.configured) {
      subject = await this.idp.findByEmail(body.email);
      if (!subject) {
        subject = await this.idp.create({ email: body.email, fullName: body.fullName });
        createdInIdp = true;
      }
    }

    const membershipId = await this.tenantDb.run(tenant, async (tx) => {
      await this.users.assertLotacao(tx, tenant, 'core:user:invite', body.organizationalUnitId);
      await this.entitlements.assertLimit(tx, tenant.tenantId, 'users', 1);
      const grants = [];
      for (const g of body.roles)
        grants.push({ g, scope: await this.users.assertGrant(tx, tenant, g) });

      const { rows: ids } = await tx.execute<{ user_id: string; created: boolean }>(
        sql`select * from core.invite_identity(${body.email}, ${body.fullName}, ${subject})`,
      );
      const userId = ids[0]!.user_id;
      const { rows: existing } = await tx.execute<{ id: string; status: string }>(
        sql`select id, status from core.memberships where user_id = ${userId}`,
      );
      if (existing[0]) {
        throw new ProblemException(
          'conflict',
          existing[0].status === 'revoked'
            ? 'Esta pessoa já teve vínculo com o órgão. Reative o vínculo na ficha do usuário.'
            : 'Esta pessoa já tem vínculo com o órgão.',
        );
      }
      const { rows } = await tx
        .execute<{ id: string }>(
          sql`
          insert into core.memberships (tenant_id, user_id, job_title, registration_number,
            organizational_unit_id, status, valid_from, valid_until, invited_at, created_by, updated_by)
          values (${tenant.tenantId}, ${userId}, ${body.jobTitle ?? null},
            ${body.registrationNumber ?? null}, ${body.organizationalUnitId ?? null}, 'invited',
            current_date, ${body.validUntil ?? null}, now(), ${tenant.userId}, ${tenant.userId})
          returning id`,
        )
        .catch((e: unknown) => mapConstraint(e, GRANT_CONSTRAINTS));
      const id = rows[0]!.id;
      // A identidade só fica visível (e editável) para o órgão depois que o vínculo existe.
      if (ids[0]!.created && body.phone) {
        await tx.execute(sql`update core.users set phone = ${body.phone} where id = ${userId}`);
      }
      if (body.cpf) await this.users.setCpf(tx, userId, body.cpf);
      const grantIds: string[] = [];
      for (const { g, scope } of grants) {
        grantIds.push(await this.users.insertGrant(tx, tenant, id, g, scope));
      }
      await this.audit.record(tx, tenant, {
        action: 'user.invited',
        entityType: 'membership',
        entityId: id,
        after: {
          email: body.email,
          fullName: body.fullName,
          jobTitle: body.jobTitle,
          organizationalUnitId: body.organizationalUnitId,
          cpfInformed: Boolean(body.cpf),
          roles: body.roles.map((g, i) => ({ ...g, grantId: grantIds[i] })),
        },
      });
      return id;
    });

    // Fora da transação: o e-mail só sai depois que o vínculo foi gravado.
    if (subject && createdInIdp) await this.idp.sendActivation(subject);
    return {
      membershipId,
      delivery: !this.idp.configured ? 'not_configured' : createdInIdp ? 'sent' : 'existing',
    };
  }

  /** Reenvia o e-mail de ativação de um convite ainda não aceito. */
  @Post(':id/resend-invite')
  @RequirePermission('core:user:invite')
  async resendInvite(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<InviteResult> {
    if (!this.idp.configured) {
      throw new ProblemException(
        'unavailable',
        'O envio de convites não está configurado neste ambiente.',
      );
    }
    const member = await this.tenantDb.run(tenant, async (tx) => {
      const m = await this.users.load(tx, id);
      if (m.status !== 'invited') {
        throw new ProblemException(
          'invalidState',
          'O convite já foi aceito ou o vínculo foi encerrado.',
        );
      }
      await this.users.assertLotacao(tx, tenant, 'core:user:invite', m.organizational_unit_id);
      await this.audit.record(tx, tenant, {
        action: 'user.invite_resent',
        entityType: 'membership',
        entityId: id,
      });
      return m;
    });
    const subject = member.keycloak_subject ?? (await this.idp.findByEmail(member.email));
    if (!subject)
      throw new ProblemException(
        'invalidState',
        'A conta da pessoa não foi encontrada no provedor.',
      );
    await this.idp.sendActivation(subject);
    return { membershipId: id, delivery: 'sent' };
  }

  @Patch(':id')
  @RequirePermission('core:user:update')
  @ZodBody(membershipUpdateSchema)
  update(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(membershipUpdateSchema, raw);
    if (body.cpf && !isValidCpf(body.cpf)) fieldError('cpf', 'CPF inválido');
    return this.tenantDb.run(tenant, async (tx) => {
      const before = await this.users.load(tx, id, true);
      await this.users.assertLotacao(tx, tenant, 'core:user:update', before.organizational_unit_id);
      if (
        body.organizationalUnitId &&
        body.organizationalUnitId !== before.organizational_unit_id
      ) {
        await this.users.assertLotacao(tx, tenant, 'core:user:update', body.organizationalUnitId);
      }
      const changed: Record<string, unknown> = {};
      const previous: Record<string, unknown> = {};
      const track = (key: string, from: unknown, to: unknown) => {
        if (to !== undefined && to !== from) {
          changed[key] = to;
          previous[key] = from;
        }
      };
      track('fullName', before.full_name, body.fullName);
      track('phone', before.phone, body.phone);
      track('jobTitle', before.job_title, body.jobTitle);
      track('registrationNumber', before.registration_number, body.registrationNumber);
      track('organizationalUnitId', before.organizational_unit_id, body.organizationalUnitId);
      track('validUntil', before.valid_until, body.validUntil);

      if ('fullName' in changed || 'phone' in changed) {
        await tx.execute(sql`update core.users set
          full_name = ${(changed.fullName as string | undefined) ?? before.full_name},
          phone = ${'phone' in changed ? (changed.phone as string | null) : before.phone},
          updated_at = now()
          where id = ${before.user_id}`);
      }
      await tx
        .execute(
          sql`update core.memberships set
          job_title = ${'jobTitle' in changed ? (changed.jobTitle as string | null) : before.job_title},
          registration_number = ${'registrationNumber' in changed ? (changed.registrationNumber as string | null) : before.registration_number},
          organizational_unit_id = ${'organizationalUnitId' in changed ? (changed.organizationalUnitId as string | null) : before.organizational_unit_id},
          valid_until = ${'validUntil' in changed ? (changed.validUntil as string | null) : before.valid_until},
          updated_by = ${tenant.userId}
          where id = ${id}`,
        )
        .catch((e: unknown) => mapConstraint(e, GRANT_CONSTRAINTS));
      if (body.cpf) {
        await this.users.setCpf(tx, before.user_id, body.cpf);
        changed.cpf = 'informado';
      }
      if (Object.keys(changed).length > 0) {
        await this.audit.record(tx, tenant, {
          action: 'membership.updated',
          entityType: 'membership',
          entityId: id,
          before: previous,
          after: changed,
        });
      }
      return { id };
    });
  }

  /** Suspende, desliga ou reativa o vínculo. Ninguém muda a própria situação. */
  @Post(':id/status')
  @RequirePermission('core:user:suspend')
  @ZodBody(membershipStatusSchema)
  status(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(membershipStatusSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      if (id === tenant.membershipId) {
        throw new ProblemException(
          'forbidden',
          'Você não pode alterar a situação do próprio vínculo.',
        );
      }
      const m = await this.users.load(tx, id, true);
      await this.users.assertLotacao(tx, tenant, 'core:user:suspend', m.organizational_unit_id);
      if (m.status === body.status) {
        throw new ProblemException('invalidState', 'O vínculo já está nesta situação.');
      }
      if (body.status === 'active' && m.status === 'invited') {
        throw new ProblemException(
          'invalidState',
          'O vínculo fica ativo quando a pessoa aceita o convite.',
        );
      }
      // Reativar volta a ocupar uma vaga do limite contratado de usuários.
      if (body.status === 'active' && !['active', 'invited'].includes(m.status)) {
        await this.entitlements.assertLimit(tx, tenant.tenantId, 'users', 1);
      }
      await tx.execute(sql`update core.memberships set status = ${body.status},
        updated_by = ${tenant.userId} where id = ${id}`);
      if (body.status !== 'active') await this.users.assertAdminRemains(tx);
      await this.audit.record(tx, tenant, {
        action: 'membership.status_changed',
        entityType: 'membership',
        entityId: id,
        before: { status: m.status },
        after: { status: body.status },
        reason: body.reason,
      });
      return { id };
    });
  }

  /** Atribui um perfil com escopo (entidade ou unidade) e validade. */
  @Post(':id/roles')
  @RequirePermission('core:role:assign')
  @ZodBody(roleGrantCreateSchema)
  grant(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const { grant, reason } = parseBody(roleGrantCreateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const m = await this.users.load(tx, id, true);
      await this.sod.assertDifferentUsers(tx, 'role_assign_self', tenant.userId, m.user_id);
      if (m.status === 'revoked') {
        throw new ProblemException('invalidState', 'O vínculo foi encerrado. Reative-o antes.');
      }
      const scope = await this.users.assertGrant(tx, tenant, grant);
      const grantId = await this.users.insertGrant(tx, tenant, id, grant, scope);
      await this.audit.record(tx, tenant, {
        action: 'user_role.granted',
        entityType: 'user_role',
        entityId: grantId,
        after: { membershipId: id, ...grant, ...scope },
        reason,
      });
      return { id: grantId };
    });
  }

  /** Retira um perfil. Ninguém retira o próprio perfil, e o órgão mantém um administrador. */
  @Post(':id/roles/:grantId/revoke')
  @RequirePermission('core:role:assign')
  @ZodBody(reasonBodySchema)
  revokeGrant(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('grantId', ParseUUIDPipe) grantId: string,
    @Body() raw: unknown,
  ) {
    const { reason } = parseBody(reasonBodySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const m = await this.users.load(tx, id, true);
      await this.sod.assertDifferentUsers(tx, 'role_assign_self', tenant.userId, m.user_id);
      const grant = (await this.users.grants(tx, id)).find((g) => g.id === grantId);
      if (!grant) throw new ProblemException('notFound', 'Atribuição de perfil não encontrada.');
      await this.access.assertInScope(tx, tenant.membershipId, 'core:role:assign', {
        organizationId: grant.organizationId,
        unitId: grant.organizationalUnitId,
      });
      await tx.execute(
        sql`delete from core.user_roles where id = ${grantId} and membership_id = ${id}`,
      );
      await this.users.assertAdminRemains(tx);
      await this.audit.record(tx, tenant, {
        action: 'user_role.revoked',
        entityType: 'user_role',
        entityId: grantId,
        before: { membershipId: id, ...grant },
        reason,
      });
      return { id: grantId };
    });
  }
}
