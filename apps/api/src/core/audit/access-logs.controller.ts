import { Controller, Get, Query } from '@nestjs/common';
import { sql } from '@nexmind/database';
import { z } from 'zod';
import { RequirePermission } from '../../common/policy/access-policy.decorators';
import { parseQuery } from '../../common/validation/zod';
import type { TenantRequestContext } from '../auth/auth.types';
import { CurrentTenant } from '../tenancy/current-tenant.decorator';
import { TenantDb } from '../tenancy/tenant-db.service';

const listQuery = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) });

@Controller({ path: 'access-logs', version: '1' })
export class AccessLogsController {
  constructor(private readonly tenantDb: TenantDb) {}

  @Get()
  @RequirePermission('core:access_log:read')
  list(@CurrentTenant() tenant: TenantRequestContext, @Query() raw: unknown) {
    const { limit } = parseQuery(listQuery, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{
        id: string;
        user_id: string | null;
        event: string;
        ip: string | null;
        occurred_at: Date;
      }>(sql`
        select id, user_id, event, host(ip) as ip, occurred_at from core.access_logs
        order by occurred_at desc limit ${limit}
      `);
      return {
        items: rows.map((r) => ({
          id: r.id,
          userId: r.user_id,
          event: r.event,
          ip: r.ip,
          occurredAt: new Date(r.occurred_at).toISOString(),
        })),
      };
    });
  }
}
