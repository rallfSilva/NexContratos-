import { Controller, Get } from '@nestjs/common';
import { sql } from '@nexmind/database';
import { RequirePermission } from '../../common/policy/access-policy.decorators';
import type { TenantRequestContext } from '../auth/auth.types';
import { CurrentTenant } from '../tenancy/current-tenant.decorator';
import { TenantDb } from '../tenancy/tenant-db.service';
import { EntitlementsService } from './entitlements.service';

/**
 * "Plano e uso" do órgão (fase 14, entrega 3): plano, vigência, módulos, limites e uso atual.
 * Só leitura e sem valores: o órgão não altera limites, e preços ficam no Painel NexMind.
 */
@Controller({ path: 'plan-usage', version: '1' })
export class PlanUsageController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly entitlements: EntitlementsService,
  ) {}

  @Get()
  @RequirePermission('core:settings:read')
  get(@CurrentTenant() tenant: TenantRequestContext) {
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows: subs } = await tx.execute<{
        status: string;
        plan_name: string;
        starts_on: string;
        ends_on: string | null;
        contract_number: string | null;
      }>(sql`
        select s.status, p.name as plan_name, s.starts_on::text, s.ends_on::text, s.contract_number
        from core.subscriptions s join core.plans p on p.id = s.plan_id
        where s.status in ('trial', 'active', 'irregular', 'suspended')
        order by s.starts_on desc limit 1`);
      const { rows: modules } = await tx.execute<{
        code: string;
        name: string;
        source: string;
        valid_until: string | null;
      }>(sql`
        select pm.code, pm.name, tm.source, tm.valid_until::text
        from core.tenant_modules tm join core.product_modules pm on pm.id = tm.product_module_id
        where tm.enabled and (tm.valid_until is null or tm.valid_until >= current_date)
        order by pm.name`);
      const limits = await this.entitlements.limits(tx, tenant.tenantId);
      const sub = subs[0];
      return {
        tenantStatus: tenant.tenantStatus ?? null,
        readOnly: tenant.tenantStatus === 'suspended',
        subscription: sub
          ? {
              status: sub.status,
              planName: sub.plan_name,
              startsOn: sub.starts_on,
              endsOn: sub.ends_on,
              contractNumber: sub.contract_number,
            }
          : null,
        modules: modules.map((m) => ({
          code: m.code,
          name: m.name,
          source: m.source,
          validUntil: m.valid_until,
        })),
        limits,
      };
    });
  }
}
