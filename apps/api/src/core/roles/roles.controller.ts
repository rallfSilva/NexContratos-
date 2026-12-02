import { Controller, Get } from '@nestjs/common';
import { sql } from '@nexmind/database';
import { RequirePermission } from '../../common/policy/access-policy.decorators';
import type { TenantRequestContext } from '../auth/auth.types';
import { CurrentTenant } from '../tenancy/current-tenant.decorator';
import { TenantDb } from '../tenancy/tenant-db.service';

@Controller({ path: 'roles', version: '1' })
export class RolesController {
  constructor(private readonly tenantDb: TenantDb) {}

  /** Perfis do órgão com a quantidade de permissões de cada um. */
  @Get()
  @RequirePermission('core:role:read')
  list(@CurrentTenant() tenant: TenantRequestContext) {
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{
        code: string;
        name: string;
        is_system: boolean;
        permissions: number;
      }>(sql`
        select r.code, r.name, r.is_system, count(rp.permission_id)::int as permissions
        from core.roles r
        left join core.role_permissions rp on rp.tenant_id = r.tenant_id and rp.role_id = r.id
        group by r.id order by r.name
      `);
      return {
        items: rows.map((r) => ({
          code: r.code,
          name: r.name,
          isSystem: r.is_system,
          permissionCount: r.permissions,
        })),
      };
    });
  }
}
