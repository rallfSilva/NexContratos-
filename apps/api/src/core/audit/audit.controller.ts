import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { RequirePermission } from '../../common/policy/access-policy.decorators';
import { parseQuery } from '../../common/validation/zod';
import type { TenantRequestContext } from '../auth/auth.types';
import { CurrentTenant } from '../tenancy/current-tenant.decorator';
import { TenantDb } from '../tenancy/tenant-db.service';
import { AuditService } from './audit.service';

const listQuery = z.object({
  entityType: z.string().max(100).optional(),
  action: z.string().max(100).optional(),
  cursor: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

@Controller({ path: 'audit', version: '1' })
export class AuditController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
  ) {}

  /** Trilha do órgão, do evento mais novo para o mais antigo. */
  @Get()
  @RequirePermission('core:audit:read')
  list(@CurrentTenant() tenant: TenantRequestContext, @Query() raw: unknown) {
    const q = parseQuery(listQuery, raw);
    return this.tenantDb.run(tenant, (tx) =>
      this.audit.list(tx, {
        ...(q.entityType ? { entityType: q.entityType } : {}),
        ...(q.action ? { action: q.action } : {}),
        ...(q.cursor ? { beforeSequence: q.cursor } : {}),
        limit: q.limit,
      }),
    );
  }

  /** Recalcula a cadeia de hashes e aponta o primeiro elo quebrado, se houver. */
  @Get('integrity')
  @RequirePermission('core:audit:verify')
  integrity(@CurrentTenant() tenant: TenantRequestContext) {
    return this.tenantDb.run(tenant, (tx) => this.audit.verify(tx));
  }
}
