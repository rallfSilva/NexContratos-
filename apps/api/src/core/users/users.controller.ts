import { Controller, Get, Query } from '@nestjs/common';
import { sql } from '@nexmind/database';
import { z } from 'zod';
import { RequirePermission } from '../../common/policy/access-policy.decorators';
import { parseQuery } from '../../common/validation/zod';
import type { TenantRequestContext } from '../auth/auth.types';
import { CurrentTenant } from '../tenancy/current-tenant.decorator';
import { TenantDb } from '../tenancy/tenant-db.service';

const listQuery = z.object({
  status: z.enum(['invited', 'active', 'suspended', 'revoked']).optional(),
  search: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

interface UserRow extends Record<string, unknown> {
  membership_id: string;
  user_id: string;
  full_name: string;
  email: string;
  job_title: string | null;
  status: string;
  roles: { code: string; name: string; organization: string | null; unit: string | null }[];
}

@Controller({ path: 'users', version: '1' })
export class UsersController {
  constructor(private readonly tenantDb: TenantDb) {}

  /** Servidores do órgão com seus perfis e o escopo de cada perfil (entidade/unidade). */
  @Get()
  @RequirePermission('core:user:read')
  list(@CurrentTenant() tenant: TenantRequestContext, @Query() raw: unknown) {
    const q = parseQuery(listQuery, raw);
    const search = q.search ? `%${q.search.replace(/[%_\\]/g, '\\$&')}%` : null;
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<UserRow>(sql`
        select m.id as membership_id, u.id as user_id, u.full_name, u.email, m.job_title, m.status,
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
        where (${q.status ?? null}::text is null or m.status = ${q.status ?? null})
          and (${search}::text is null
               or u.full_name ilike ${search} escape '\\' or u.email ilike ${search} escape '\\')
        order by u.full_name
        limit ${q.limit}
      `);
      return {
        items: rows.map((r) => ({
          membershipId: r.membership_id,
          userId: r.user_id,
          fullName: r.full_name,
          email: r.email,
          jobTitle: r.job_title,
          status: r.status,
          roles: r.roles,
        })),
      };
    });
  }
}
