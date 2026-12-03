import { ApiTags } from '@nestjs/swagger';
import { Body, Controller, Get, Put, Query } from '@nestjs/common';
import {
  FINANCE_DISCLAIMER,
  FINANCE_SITUATIONS,
  financeDashboardQuerySchema,
  financeSettingsSchema,
  type ContractFinancialBalance,
  type FinanceDashboard,
  type FinanceSettings,
  type FinanceSituation,
} from '@nexmind/contracts';
import { type SQL, sql } from '@nexmind/database';
import { z } from 'zod';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { parseBody, parseQuery } from '../../../common/validation/zod';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { ContractAccess } from '../contract-access.service';
import { FINANCE_READ, FINANCE_SETTINGS_KEY, exigibility, readFinanceSettings } from './shared';

/** Quem configura os tipos de retenção também configura prazos e percentuais do financeiro. */
const CONFIGURE = 'contracts:withholding_type:manage';

const BALANCE_COLUMNS = [
  ['original_value', 'originalValue'],
  ['current_value', 'currentValue'],
  ['committed_amount', 'committedAmount'],
  ['reinforcements', 'reinforcements'],
  ['annulments', 'annulments'],
  ['attested_amount', 'attestedAmount'],
  ['glosa_amount', 'glosaAmount'],
  ['invoiced_amount', 'invoicedAmount'],
  ['liquidated_amount', 'liquidatedAmount'],
  ['deductions_amount', 'deductionsAmount'],
  ['withheld_amount', 'withheldAmount'],
  ['paid_amount', 'paidAmount'],
  ['to_commit_amount', 'toCommitAmount'],
  ['commitment_balance', 'commitmentBalance'],
  ['to_liquidate_amount', 'toLiquidateAmount'],
  ['to_pay_amount', 'toPayAmount'],
  ['contract_balance', 'contractBalance'],
] as const;

const YEAR_COLUMNS = [
  ['year_committed', 'yearCommitted'],
  ['year_liquidated', 'yearLiquidated'],
  ['year_paid', 'yearPaid'],
  ['year_available', 'yearAvailable'],
] as const;

const settingsBody = z.object({
  settings: financeSettingsSchema,
  reason: z.string().trim().min(10, 'informe o motivo (mínimo de 10 caracteres)').max(500),
});

type Row = Record<string, string | null>;
const balanceOf = (r: Row): ContractFinancialBalance =>
  Object.fromEntries(
    BALANCE_COLUMNS.map(([col, key]) => [key, r[col] ?? '0.00']),
  ) as unknown as ContractFinancialBalance;

/**
 * Painel financeiro (fase 06, entrega 6): indicadores com dados das visões, filtros combinados e
 * situação de cada contrato (regular, empenho insuficiente, nota parada, pagamento vencido),
 * calculada com os prazos configurados pelo órgão.
 */
@ApiTags('Financeiro')
@Controller({ version: '1' })
@RequireModule('contracts.finance')
export class FinanceDashboardController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: ContractAccess,
    private readonly audit: AuditService,
  ) {}

  @Get('finance/dashboard')
  @RequirePermission(FINANCE_READ)
  dashboard(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<FinanceDashboard> {
    const q = parseQuery(financeDashboardQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const settings = await readFinanceSettings(tx);
      const v = await this.access.visibility(tx, tenant);
      const { rows: today } = await tx.execute<{ d: string; y: number }>(sql`
        select (now() at time zone coalesce(
          (select timezone from core.tenants where id = ${tenant.tenantId}), 'America/Sao_Paulo'))::date::text as d,
          extract(year from (now() at time zone coalesce(
          (select timezone from core.tenants where id = ${tenant.tenantId}), 'America/Sao_Paulo')))::int as y`);
      const day = today[0]!.d;
      const year = q.year ?? today[0]!.y;
      const where: SQL[] = [
        sql`c.deleted_at is null`,
        sql`c.status not in ('draft', 'cancelled')`,
        v.where,
      ];
      if (q.organizationId) where.push(sql`c.organization_id = ${q.organizationId}`);
      if (q.unitId) where.push(sql`c.managing_unit_id = ${q.unitId}`);
      if (q.supplierId) where.push(sql`c.supplier_id = ${q.supplierId}`);
      if (q.contractId) where.push(sql`c.id = ${q.contractId}`);
      const base = sql`
        select c.id, c.number, s.name as supplier_name, o.name as organization_name,
          u.name as unit_name,
          ${sql.raw(BALANCE_COLUMNS.map(([col]) => `b.${col}`).join(', '))},
          coalesce(y.committed, 0)::numeric(18, 2) as year_committed,
          coalesce(y.liquidated, 0)::numeric(18, 2) as year_liquidated,
          coalesce(y.paid, 0)::numeric(18, 2) as year_paid,
          coalesce(y.available, 0)::numeric(18, 2) as year_available,
          (select max(ve.effective_on)::text from contracts.contract_value_entries ve
            where ve.contract_id = c.id) as last_value_entry_on,
          (b.to_liquidate_amount > 0 and coalesce(y.available, 0) < b.to_liquidate_amount)
            as empenho_insuficiente,
          exists (
            select 1 from contracts.invoices i
            where i.contract_id = c.id and (
              (i.status in ('recebida', 'em_conferencia', 'aguardando_correcao')
                and i.received_on + ${settings.invoiceReviewDays}::int < ${day}::date)
              or (i.status = 'aguardando_atesto'
                and i.updated_at::date + ${settings.invoiceAttestDays}::int < ${day}::date))
          ) as nota_parada,
          exists (
            select 1 from contracts.liquidations l
            join contracts.liquidation_balances lb on lb.liquidation_id = l.id
            join contracts.invoices i on i.id = l.invoice_id
            where l.contract_id = c.id and l.status = 'registrada' and lb.to_pay_amount > 0
              and ${exigibility(settings.queueBasis)} + ${settings.paymentDays}::int < ${day}::date
          ) as pagamento_vencido
        from contracts.contracts c
        join contracts.suppliers s on s.tenant_id = c.tenant_id and s.id = c.supplier_id
        join core.organizations o on o.tenant_id = c.tenant_id and o.id = c.organization_id
        left join core.organizational_units u
          on u.tenant_id = c.tenant_id and u.id = c.managing_unit_id
        join contracts.contract_financial_balances b on b.contract_id = c.id
        left join (
          select e.contract_id, sum(cb.committed_amount) as committed,
            sum(cb.liquidated_amount) as liquidated, sum(cb.paid_amount) as paid,
            sum(cb.available_amount) as available
          from contracts.commitments e
          join contracts.commitment_balances cb on cb.commitment_id = e.id
          where e.year = ${year}
          group by e.contract_id
        ) y on y.contract_id = c.id
        where ${sql.join(where, sql` and `)}`;
      const situationFilter =
        q.situation === undefined
          ? sql`true`
          : q.situation === 'regular'
            ? sql`not (x.empenho_insuficiente or x.nota_parada or x.pagamento_vencido)`
            : sql`${sql.raw(`x.${q.situation}`)}`;
      const { rows } = await tx.execute<
        Row & { empenho_insuficiente: boolean; nota_parada: boolean; pagamento_vencido: boolean }
      >(sql`
        with x as (${base})
        select x.id, x.number, x.supplier_name, x.organization_name, x.unit_name,
          ${sql.raw(BALANCE_COLUMNS.map(([col]) => `x.${col}::text as ${col}`).join(', '))},
          ${sql.raw(YEAR_COLUMNS.map(([col]) => `x.${col}::text as ${col}`).join(', '))},
          x.last_value_entry_on, x.empenho_insuficiente, x.nota_parada, x.pagamento_vencido
        from x where ${situationFilter}
        order by x.number`);
      const { rows: totals } = await tx.execute<Row>(sql`
        with x as (${base})
        select
          ${sql.raw(
            [...BALANCE_COLUMNS, ...YEAR_COLUMNS]
              .map(([col]) => `coalesce(sum(x.${col}), 0)::numeric(18, 2)::text as ${col}`)
              .join(', '),
          )}
        from x where ${situationFilter}`);
      const ids = rows.map((r) => r.id!);
      const { rows: pending } = ids.length
        ? await tx.execute<{ invoices: number; glosas: number }>(sql`
            select
              (select count(*)::int from contracts.invoices
                where contract_id in (${sql.join(
                  ids.map((i) => sql`${i}::uuid`),
                  sql`, `,
                )})
                  and status in ('recebida', 'em_conferencia', 'aguardando_atesto', 'aguardando_correcao'))
                as invoices,
              (select count(*)::int from contracts.glosas
                where contract_id in (${sql.join(
                  ids.map((i) => sql`${i}::uuid`),
                  sql`, `,
                )})
                  and status in ('proposta', 'em_analise', 'contestada')) as glosas`)
        : { rows: [{ invoices: 0, glosas: 0 }] };
      const situations = Object.fromEntries(
        Object.keys(FINANCE_SITUATIONS).map((k) => [k, 0]),
      ) as Record<FinanceSituation, number>;
      const contracts = rows.map((r) => {
        const list: FinanceSituation[] = [];
        if (r.empenho_insuficiente) list.push('empenho_insuficiente');
        if (r.nota_parada) list.push('nota_parada');
        if (r.pagamento_vencido) list.push('pagamento_vencido');
        if (list.length === 0) list.push('regular');
        list.forEach((s) => (situations[s] += 1));
        return {
          id: r.id!,
          number: r.number!,
          supplierName: r.supplier_name!,
          organizationName: r.organization_name!,
          unitName: r.unit_name ?? null,
          situations: list,
          lastValueEntryOn: r.last_value_entry_on ?? null,
          balance: balanceOf(r),
          yearCommitted: r.year_committed!,
          yearLiquidated: r.year_liquidated!,
          yearPaid: r.year_paid!,
          yearAvailable: r.year_available!,
        };
      });
      const t = totals[0]!;
      return {
        year,
        totals: {
          ...balanceOf(t),
          yearCommitted: t.year_committed!,
          yearLiquidated: t.year_liquidated!,
          yearPaid: t.year_paid!,
          yearAvailable: t.year_available!,
        },
        situations,
        contracts,
        pendingInvoices: pending[0]!.invoices,
        pendingGlosas: pending[0]!.glosas,
        disclaimer: FINANCE_DISCLAIMER,
      };
    });
  }

  @Get('finance/settings')
  @RequirePermission(FINANCE_READ)
  settings(@CurrentTenant() tenant: TenantRequestContext): Promise<FinanceSettings> {
    return this.tenantDb.run(tenant, (tx) => readFinanceSettings(tx));
  }

  /** Prazos e percentuais do financeiro, com motivo e auditoria. */
  @Put('finance/settings')
  @RequirePermission(CONFIGURE)
  updateSettings(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<FinanceSettings> {
    const body = parseBody(settingsBody, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const before = await readFinanceSettings(tx);
      await tx.execute(sql`
        insert into core.tenant_settings (tenant_id, key, value, created_by, updated_by)
        values (${tenant.tenantId}, ${FINANCE_SETTINGS_KEY}, ${JSON.stringify(body.settings)}::jsonb,
          ${tenant.userId}, ${tenant.userId})
        on conflict (tenant_id, key)
        do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`);
      await this.audit.record(tx, tenant, {
        action: 'finance_settings.updated',
        entityType: 'tenant_setting',
        before: { key: FINANCE_SETTINGS_KEY, value: before },
        after: { key: FINANCE_SETTINGS_KEY, value: body.settings },
        reason: body.reason,
      });
      return body.settings;
    });
  }
}
