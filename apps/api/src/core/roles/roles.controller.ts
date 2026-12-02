import { ApiTags } from '@nestjs/swagger';
import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import {
  ADMIN_LOCKED_PERMISSIONS,
  type AccessHistoryItem,
  AUDIT_ACTION_LABELS,
  type Page,
  type Permission,
  type RoleDetail,
  type RoleSummary,
  pageQuery,
  reasonBodySchema,
  roleInputSchema,
  roleUpdateSchema,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import { z } from 'zod';
import { pageClause, toPage } from '../../common/http/pagination';
import { ZodBody } from '../../common/openapi/openapi';
import { RequirePermission } from '../../common/policy/access-policy.decorators';
import { fieldError, isUniqueViolation } from '../../common/problem/db-errors';
import { ProblemException } from '../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../common/validation/zod';
import { AuditService } from '../audit/audit.service';
import type { TenantRequestContext } from '../auth/auth.types';
import { CurrentTenant } from '../tenancy/current-tenant.decorator';
import { TenantDb } from '../tenancy/tenant-db.service';

const ADMIN_LOCKED: readonly string[] = ADMIN_LOCKED_PERMISSIONS;

const listQuery = z.object({ includeArchived: z.enum(['true', 'false']).default('false') });
const historyQuery = pageQuery(['occurredAt'], 'occurredAt').extend({
  dir: z.enum(['asc', 'desc']).default('desc'),
  roleId: z.uuid().optional(),
  membershipId: z.uuid().optional(),
});

interface RoleRow extends Record<string, unknown> {
  id: string;
  code: string;
  name: string;
  description: string | null;
  is_system: boolean;
  archived_at: Date | null;
  permission_count: number;
  member_count: number;
}

const ROLE_COLUMNS = sql`
  r.id, r.code, r.name, r.description, r.is_system, r.archived_at,
  (select count(*)::int from core.role_permissions rp
   where rp.tenant_id = r.tenant_id and rp.role_id = r.id) as permission_count,
  (select count(distinct ur.membership_id)::int from core.user_roles ur
   join core.memberships m on m.tenant_id = ur.tenant_id and m.id = ur.membership_id
   where ur.tenant_id = r.tenant_id and ur.role_id = r.id and m.status in ('invited', 'active'))
   as member_count`;

const toSummary = (r: RoleRow): RoleSummary => ({
  id: r.id,
  code: r.code,
  name: r.name,
  description: r.description,
  isSystem: r.is_system,
  archived: r.archived_at !== null,
  permissionCount: r.permission_count,
  memberCount: r.member_count,
});

const slug = (name: string) =>
  name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40) || 'perfil';

/**
 * Perfis e permissões configuráveis por órgão. Os perfis padrão (`is_system`) podem ter as
 * permissões ajustadas, mas não são renomeados nem arquivados. A autorização das rotas de
 * negócio lê estas tabelas no servidor; o frontend só reflete o resultado.
 */
@ApiTags('Perfis e permissões')
@Controller({ path: 'roles', version: '1' })
export class RolesController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermission('core:role:read')
  list(@CurrentTenant() tenant: TenantRequestContext, @Query() raw: unknown) {
    const q = parseQuery(listQuery, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<RoleRow>(sql`
        select ${ROLE_COLUMNS} from core.roles r
        where ${q.includeArchived === 'true'} or r.archived_at is null
        order by r.archived_at nulls first, r.is_system desc, r.name`);
      return { items: rows.map(toSummary) };
    });
  }

  /** Catálogo de permissões, agrupável por módulo, indicando os módulos contratados. */
  @Get('permissions')
  @RequirePermission('core:role:read')
  permissions(@CurrentTenant() tenant: TenantRequestContext): Promise<{ items: Permission[] }> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{
        code: string;
        module_code: string;
        module_name: string | null;
        enabled: boolean;
        description: string;
        requires_reason: boolean;
      }>(sql`
        select p.code, p.module_code, pm.name as module_name,
          (p.module_code = 'core' or core.module_enabled(p.module_code)) as enabled,
          p.description, p.requires_reason
        from core.permissions p
        left join core.product_modules pm on pm.code = p.module_code
        order by p.module_code = 'core' desc, p.module_code, p.code`);
      return {
        items: rows.map((r) => ({
          code: r.code,
          moduleCode: r.module_code,
          moduleName: r.module_name ?? 'Administração do órgão',
          moduleEnabled: r.enabled,
          description: r.description,
          requiresReason: r.requires_reason,
        })),
      };
    });
  }

  /** Histórico de alterações de perfis e de atribuições (trilha de auditoria). */
  @Get('history')
  @RequirePermission('core:role:read')
  history(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<Page<AccessHistoryItem>> {
    const q = parseQuery(historyQuery, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{
        sequence: string;
        occurred_at: Date;
        actor: string | null;
        action: string;
        entity_type: string;
        entity_id: string | null;
        before_data: Record<string, unknown> | null;
        after_data: Record<string, unknown> | null;
        reason: string | null;
        role_name: string | null;
        member_name: string | null;
        total: number;
      }>(sql`
        select a.sequence, a.occurred_at, u.full_name as actor, a.action, a.entity_type,
          a.entity_id, a.before_data, a.after_data, a.reason,
          (select r.name from core.roles r
            where r.id::text = coalesce(a.after_data ->> 'roleId', a.before_data ->> 'roleId')
          ) as role_name,
          (select mu.full_name from core.memberships m
             join core.users mu on mu.id = m.user_id
            where m.id::text = coalesce(a.after_data ->> 'membershipId',
                                        a.before_data ->> 'membershipId',
                                        case when a.entity_type = 'membership'
                                             then a.entity_id::text end)
          ) as member_name,
          count(*) over() as total
        from core.audit_logs a
        left join core.users u on u.id = a.actor_user_id
        where (a.entity_type in ('role', 'user_role')
               or a.action in ('user.invited', 'membership.status_changed', 'membership.updated'))
          and (${q.membershipId ?? null}::uuid is null
               or (a.entity_type = 'membership' and a.entity_id = ${q.membershipId ?? null})
               or a.after_data ->> 'membershipId' = ${q.membershipId ?? null}::text
               or a.before_data ->> 'membershipId' = ${q.membershipId ?? null}::text)
          and (${q.roleId ?? null}::uuid is null
               or (a.entity_type = 'role' and a.entity_id = ${q.roleId ?? null})
               or a.after_data ->> 'roleId' = ${q.roleId ?? null}::text
               or a.before_data ->> 'roleId' = ${q.roleId ?? null}::text)
        ${pageClause(q, { occurredAt: sql`a.sequence` }, sql`a.sequence`)}`);
      return toPage(rows, q, (r) => ({
        sequence: Number(r.sequence),
        occurredAt: new Date(r.occurred_at).toISOString(),
        actor: r.actor,
        action: r.action,
        entityType: r.entity_type,
        entityId: r.entity_id,
        summary: describe(r.action, r.before_data, r.after_data, r.role_name, r.member_name),
        reason: r.reason,
      }));
    });
  }

  @Get(':id')
  @RequirePermission('core:role:read')
  get(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<RoleDetail> {
    return this.tenantDb.run(tenant, async (tx) => {
      const role = await this.load(tx, id);
      const { rows: perms } = await tx.execute<{ code: string }>(sql`
        select p.code from core.role_permissions rp join core.permissions p on p.id = rp.permission_id
        where rp.role_id = ${id} order by p.code`);
      const { rows: members } = await tx.execute<{
        membership_id: string;
        full_name: string;
        scope: string | null;
      }>(sql`
        select m.id as membership_id, u.full_name, coalesce(ou.name, o.name) as scope
        from core.user_roles ur
        join core.memberships m on m.tenant_id = ur.tenant_id and m.id = ur.membership_id
        join core.users u on u.id = m.user_id
        left join core.organizations o on o.tenant_id = ur.tenant_id and o.id = ur.organization_id
        left join core.organizational_units ou
          on ou.tenant_id = ur.tenant_id and ou.id = ur.organizational_unit_id
        where ur.role_id = ${id} and m.status in ('invited', 'active')
        order by u.full_name`);
      return {
        ...toSummary(role),
        permissions: perms.map((p) => p.code),
        members: members.map((m) => ({
          membershipId: m.membership_id,
          fullName: m.full_name,
          scope: m.scope,
        })),
      };
    });
  }

  @Post()
  @RequirePermission('core:role:manage')
  @ZodBody(roleInputSchema)
  create(@CurrentTenant() tenant: TenantRequestContext, @Body() raw: unknown) {
    const body = parseBody(roleInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const permissionIds = await this.resolvePermissions(tx, body.permissions);
      let id: string | undefined;
      for (let attempt = 0; !id && attempt < 5; attempt++) {
        const code = `org_${slug(body.name)}${attempt ? `_${attempt + 1}` : ''}`;
        const result = await tx
          .execute<{ id: string }>(
            sql`
            insert into core.roles (tenant_id, code, name, description, is_system, created_by, updated_by)
            values (${tenant.tenantId}, ${code}, ${body.name}, ${body.description ?? null}, false,
              ${tenant.userId}, ${tenant.userId})
            on conflict (tenant_id, code) do nothing
            returning id`,
          )
          .catch((e: unknown) => {
            if (isUniqueViolation(e)) return { rows: [] };
            throw e;
          });
        id = result.rows[0]?.id;
      }
      if (!id) throw new ProblemException('conflict', 'Já existe um perfil com este nome.');
      await this.setPermissions(tx, tenant, id, permissionIds);
      await this.audit.record(tx, tenant, {
        action: 'role.created',
        entityType: 'role',
        entityId: id,
        after: { name: body.name, description: body.description, permissions: body.permissions },
        reason: body.reason,
      });
      return { id };
    });
  }

  @Patch(':id')
  @RequirePermission('core:role:manage')
  @ZodBody(roleUpdateSchema)
  update(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(roleUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const role = await this.load(tx, id, true);
      if (role.archived_at) throw new ProblemException('invalidState', 'O perfil está arquivado.');
      if (role.is_system && body.name !== undefined && body.name !== role.name) {
        throw new ProblemException('invalidState', 'Perfis padrão não podem ser renomeados.');
      }
      const before: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};
      if (!role.is_system && body.name !== undefined && body.name !== role.name) {
        before.name = role.name;
        after.name = body.name;
      }
      if (body.description !== undefined && body.description !== role.description) {
        before.description = role.description;
        after.description = body.description;
      }
      if (Object.keys(after).length > 0) {
        await tx.execute(sql`update core.roles set
          name = ${(after.name as string | undefined) ?? role.name},
          description = ${'description' in after ? (after.description as string | null) : role.description},
          updated_by = ${tenant.userId} where id = ${id}`);
      }
      if (body.permissions) {
        if (role.code === 'tenant_admin') {
          const missing = ADMIN_LOCKED.filter((p) => !body.permissions!.includes(p));
          if (missing.length > 0) {
            fieldError(
              'permissions',
              `o administrador institucional precisa manter: ${missing.join(', ')}`,
            );
          }
        }
        const { rows: current } = await tx.execute<{ code: string }>(sql`
          select p.code from core.role_permissions rp join core.permissions p on p.id = rp.permission_id
          where rp.role_id = ${id}`);
        const now = new Set(current.map((c) => c.code));
        const next = new Set(body.permissions);
        const added = [...next].filter((c) => !now.has(c)).sort();
        const removed = [...now].filter((c) => !next.has(c)).sort();
        if (added.length + removed.length > 0) {
          await this.setPermissions(
            tx,
            tenant,
            id,
            await this.resolvePermissions(tx, body.permissions),
          );
          before.removedPermissions = removed;
          after.addedPermissions = added;
        }
      }
      if (Object.keys(after).length + Object.keys(before).length === 0) return { id };
      await this.audit.record(tx, tenant, {
        action: 'role.updated',
        entityType: 'role',
        entityId: id,
        before,
        after,
        reason: body.reason,
      });
      return { id };
    });
  }

  /** Arquiva um perfil criado pelo órgão, desde que ninguém o tenha. */
  @Post(':id/archive')
  @RequirePermission('core:role:manage')
  @ZodBody(reasonBodySchema)
  archive(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const { reason } = parseBody(reasonBodySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const role = await this.load(tx, id, true);
      if (role.is_system)
        throw new ProblemException('invalidState', 'Perfis padrão não são arquivados.');
      if (role.archived_at)
        throw new ProblemException('invalidState', 'O perfil já está arquivado.');
      const { rows } = await tx.execute<{ n: number }>(
        sql`select count(*)::int as n from core.user_roles where role_id = ${id}`,
      );
      if (rows[0]!.n > 0) {
        throw new ProblemException(
          'invalidState',
          'Retire o perfil dos usuários que o possuem antes de arquivá-lo.',
        );
      }
      await tx.execute(sql`update core.roles set archived_at = now(), updated_by = ${tenant.userId}
                           where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'role.archived',
        entityType: 'role',
        entityId: id,
        before: { archived: false },
        after: { archived: true },
        reason,
      });
      return { id };
    });
  }

  private async resolvePermissions(tx: Transaction, codes: string[]): Promise<string[]> {
    const unique = [...new Set(codes)];
    if (unique.length === 0) return [];
    const { rows } = await tx.execute<{ id: string; code: string }>(sql`
      select id, code from core.permissions
      where code = any(string_to_array(${unique.join(',')}, ','))`);
    const known = new Set(rows.map((r) => r.code));
    const unknown = unique.filter((c) => !known.has(c));
    if (unknown.length > 0)
      fieldError('permissions', `permissões inexistentes: ${unknown.join(', ')}`);
    return rows.map((r) => r.id);
  }

  private async setPermissions(
    tx: Transaction,
    tenant: TenantRequestContext,
    roleId: string,
    permissionIds: string[],
  ) {
    await tx.execute(sql`delete from core.role_permissions where role_id = ${roleId}`);
    if (permissionIds.length === 0) return;
    await tx.execute(sql`
      insert into core.role_permissions (tenant_id, role_id, permission_id, created_by)
      select ${tenant.tenantId}, ${roleId}, p, ${tenant.userId}
      from unnest(string_to_array(${permissionIds.join(',')}, ',')::uuid[]) p`);
  }

  private async load(tx: Transaction, id: string, forUpdate = false): Promise<RoleRow> {
    const { rows } = await tx.execute<RoleRow>(sql`
      select ${ROLE_COLUMNS} from core.roles r where r.id = ${id}
      ${forUpdate ? sql`for update of r` : sql``}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Perfil não encontrado.');
    return rows[0];
  }
}

function describe(
  action: string,
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
  roleName: string | null = null,
  memberName: string | null = null,
): string {
  let label = AUDIT_ACTION_LABELS[action] ?? action;
  if (action.startsWith('user_role.') && roleName) label += `: ${roleName}`;
  if (memberName) label += ` (${memberName})`;
  const added = (after?.addedPermissions as string[] | undefined) ?? [];
  const removed = (before?.removedPermissions as string[] | undefined) ?? [];
  const parts = [label];
  if (added.length) parts.push(`incluiu ${added.join(', ')}`);
  if (removed.length) parts.push(`retirou ${removed.join(', ')}`);
  if (after?.name && before?.name)
    parts.push(`nome "${String(before.name)}" → "${String(after.name)}"`);
  if (after?.status && before?.status)
    parts.push(`${String(before.status)} → ${String(after.status)}`);
  return parts.join('; ');
}
