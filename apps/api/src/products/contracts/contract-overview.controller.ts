import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type {
  ContractsOverview,
  ContractsOverviewGroup,
  ContractsOverviewMonth,
  ContractsOverviewStatus,
} from '@nexmind/contracts';
import { sql } from '@nexmind/database';
import { AnyMember, RequireModule } from '../../common/policy/access-policy.decorators';
import type { TenantRequestContext } from '../../core/auth/auth.types';
import { CurrentTenant } from '../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../core/tenancy/tenant-db.service';
import { ContractAccess } from './contract-access.service';

/**
 * Painel com dados reais: distribuição por secretaria e por situação e evolução mensal, no
 * alcance de leitura do perfil. Valores somados no banco (numeric) e entregues como texto
 * decimal; sem `contracts:contract:value_read`, só as contagens.
 */
@ApiTags('Contratos')
@Controller({ version: '1' })
@RequireModule('contracts.core')
export class ContractOverviewController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: ContractAccess,
  ) {}

  /** A permissão de leitura (ampla ou só dos designados) é conferida pela visibilidade. */
  @Get('contract-overview')
  @AnyMember()
  overview(@CurrentTenant() tenant: TenantRequestContext): Promise<ContractsOverview> {
    return this.tenantDb.run(tenant, async (tx) => {
      const v = await this.access.visibility(tx, tenant);
      const perms = await this.access.permissions(tx, tenant);
      const showValues = perms.has('contracts:contract:value_read');
      const money = (value: string | null) => (showValues ? (value ?? '0.00') : null);

      const { rows: groups } = await tx.execute<{
        id: string | null;
        name: string | null;
        count: number;
        current_value: string | null;
      }>(sql`
        select sec.id, sec.name, count(*)::int as count, sum(cv.current_value)::text as current_value
        from contracts.contracts c
        join contracts.contract_values cv on cv.contract_id = c.id
        left join core.organizational_units sec
          on sec.tenant_id = c.tenant_id and sec.id = core.unit_secretariat(c.managing_unit_id)
        where c.deleted_at is null and c.status in ('active', 'suspended') and ${v.where}
        group by sec.id, sec.name
        order by sum(cv.current_value) desc nulls last, count(*) desc, sec.name`);

      const { rows: statuses } = await tx.execute<{
        status: ContractsOverviewStatus['status'];
        count: number;
        current_value: string | null;
      }>(sql`
        select
          case when c.status in ('active', 'suspended') and c.ends_on < current_date
               then 'expired' else c.status end as status,
          count(*)::int as count, sum(cv.current_value)::text as current_value
        from contracts.contracts c
        join contracts.contract_values cv on cv.contract_id = c.id
        where c.deleted_at is null and ${v.where}
        group by 1
        order by 2 desc`);

      const { rows: months } = await tx.execute<{
        month: string;
        started: number;
        ending: number;
        started_value: string | null;
      }>(sql`
        with m as (
          select to_char(d, 'YYYY-MM') as month, d::date as first_day
          from generate_series(
            date_trunc('month', current_date) - interval '11 months',
            date_trunc('month', current_date) + interval '6 months',
            interval '1 month') as d
        ), base as (
          select c.starts_on, c.ends_on, cv.original_value
          from contracts.contracts c
          join contracts.contract_values cv on cv.contract_id = c.id
          where c.deleted_at is null and c.status not in ('draft', 'cancelled') and ${v.where}
        )
        select m.month,
          (select count(*) from base b
            where b.starts_on >= m.first_day
              and b.starts_on < m.first_day + interval '1 month')::int as started,
          (select count(*) from base b
            where b.ends_on >= m.first_day
              and b.ends_on < m.first_day + interval '1 month')::int as ending,
          (select coalesce(sum(b.original_value), 0) from base b
            where b.starts_on >= m.first_day
              and b.starts_on < m.first_day + interval '1 month')::text as started_value
        from m
        order by m.month`);

      return {
        generatedAt: new Date().toISOString(),
        scope: v.scope,
        showValues,
        bySecretariat: groups.map((g): ContractsOverviewGroup => ({
          id: g.id,
          name: g.name ?? 'Sem unidade gestora',
          count: g.count,
          currentValue: money(g.current_value),
        })),
        byStatus: statuses.map((s): ContractsOverviewStatus => ({
          status: s.status,
          count: s.count,
          currentValue: money(s.current_value),
        })),
        monthly: months.map((m): ContractsOverviewMonth => ({
          month: m.month,
          started: m.started,
          ending: m.ending,
          startedValue: money(m.started_value),
        })),
      };
    });
  }
}
