import { ApiTags } from '@nestjs/swagger';
import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import {
  financeMeasurementQuerySchema,
  retroactiveDifferenceQuerySchema,
  type FinanceMeasurement,
  type InstrumentKind,
  type RetroactiveDifference,
} from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseQuery } from '../../../common/validation/zod';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { ContractAccess } from '../contract-access.service';
import { instrumentLabel } from '../changes/instruments.controller';
import { iso } from '../inspection/record-history';
import { FINANCE_READ } from './shared';

interface Row extends Record<string, unknown> {
  id: string;
  number: number;
  year: number;
  contract_id: string;
  contract_number: string;
  supplier_name: string;
  period_start: string;
  period_end: string;
  decided_at: Date | null;
  decided_by_name: string | null;
  technical_opinion: string | null;
  decision_opinion: string | null;
  pending_issues: string | null;
  valued_amount: string;
  glosa_amount: string;
  retroactive_amount: string;
  allocated_amount: string;
  available_amount: string;
  unvalued_items: number;
}

/**
 * Valores por medição atestada: valorado (quantidade aceita x preço do item no atesto), diferença
 * retroativa de reajuste, repactuação ou reequilíbrio, glosas sem nota, alocado em notas ativas e
 * disponível. Mesmas contas das funções do banco
 * (`measurement_allocable` e `measurement_allocated`).
 */
const SELECT = sql`
  select m.id, m.number, m.year, m.contract_id, c.number as contract_number,
    s.name as supplier_name, m.period_start::text as period_start,
    m.period_end::text as period_end, m.decided_at, ud.full_name as decided_by_name,
    m.technical_opinion, m.decision_opinion, m.pending_issues,
    coalesce(v.valued, 0)::numeric(18, 2)::text as valued_amount,
    coalesce(g.glosado, 0)::numeric(18, 2)::text as glosa_amount,
    coalesce(rd.retroactive, 0)::numeric(18, 2)::text as retroactive_amount,
    coalesce(a.allocated, 0)::numeric(18, 2)::text as allocated_amount,
    (coalesce(v.valued, 0) + coalesce(rd.retroactive, 0) - coalesce(g.glosado, 0)
      - coalesce(a.allocated, 0))::numeric(18, 2)::text as available_amount,
    (select count(*)::int from contracts.measurement_items mi
      where mi.measurement_id = m.id and mi.contract_item_id is null
        and mi.accepted_quantity > 0) as unvalued_items
  from contracts.contract_measurements m
  join contracts.contracts c on c.tenant_id = m.tenant_id and c.id = m.contract_id
  join contracts.suppliers s on s.tenant_id = c.tenant_id and s.id = c.supplier_id
  left join core.users ud on ud.id = m.decided_by
  left join (
    select measurement_id, sum(amount) as valued from contracts.measurement_valuations
    group by measurement_id
  ) v on v.measurement_id = m.id
  left join (
    select measurement_id, sum(effective_amount) as glosado from contracts.glosas
    where measurement_id is not null and invoice_id is null group by measurement_id
  ) g on g.measurement_id = m.id
  left join (
    select measurement_id, sum(amount) as retroactive from contracts.retroactive_differences
    group by measurement_id
  ) rd on rd.measurement_id = m.id
  left join (
    select l.measurement_id, sum(l.amount) as allocated
    from contracts.invoice_measurements l
    join contracts.invoices i on i.tenant_id = l.tenant_id and i.id = l.invoice_id
    where i.status not in ('rejeitada', 'cancelada')
    group by l.measurement_id
  ) a on a.measurement_id = m.id`;

/**
 * Leitura das medições atestadas pelo setor financeiro (fase 06, entrega 3). A permissão de
 * leitura da fiscalização não é exigida: o financeiro vê o que precisa para conferir a nota.
 */
@ApiTags('Financeiro')
@Controller({ version: '1' })
@RequireModule('contracts.finance')
export class FinanceMeasurementsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly access: ContractAccess,
  ) {}

  @Get('finance/measurements')
  @RequirePermission(FINANCE_READ)
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<{ items: FinanceMeasurement[] }> {
    const q = parseQuery(financeMeasurementQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const rows = await this.query(
        tx,
        tenant,
        q.contractId,
        null,
        q.limit,
        q.available === true,
        q.retroactive === true,
      );
      return { items: await this.withItems(tx, rows) };
    });
  }

  /** Diferenças retroativas do contrato, por medição: base da nota complementar. */
  @Get('finance/retroactive-differences')
  @RequirePermission(FINANCE_READ)
  retroactive(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<{ items: RetroactiveDifference[]; totalAmount: string }> {
    const q = parseQuery(retroactiveDifferenceQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const v = await this.access.visibility(tx, tenant);
      const { rows } = await tx.execute<{
        id: string;
        measurement_id: string;
        m_number: number;
        m_year: number;
        period_start: string;
        period_end: string;
        instrument_id: string;
        instrument_kind: InstrumentKind;
        instrument_number: number;
        item_description: string;
        quantity: string;
        previous_unit_price: string;
        new_unit_price: string;
        amount: string;
        effective_on: string;
      }>(sql`
        select rd.id, rd.measurement_id, m.number as m_number, m.year as m_year,
          m.period_start::text as period_start, m.period_end::text as period_end,
          rd.instrument_id, i.kind as instrument_kind, i.number as instrument_number,
          ci.description as item_description, rd.quantity::text as quantity,
          rd.previous_unit_price::text as previous_unit_price,
          rd.new_unit_price::text as new_unit_price, rd.amount::text as amount,
          rd.effective_on::text as effective_on
        from contracts.retroactive_differences rd
        join contracts.contracts c on c.tenant_id = rd.tenant_id and c.id = rd.contract_id
        join contracts.contract_measurements m
          on m.tenant_id = rd.tenant_id and m.id = rd.measurement_id
        join contracts.contract_instruments i
          on i.tenant_id = rd.tenant_id and i.id = rd.instrument_id
        join contracts.contract_items ci on ci.tenant_id = rd.tenant_id and ci.id = rd.contract_item_id
        where rd.contract_id = ${q.contractId} and c.deleted_at is null and ${v.where}
        order by m.year, m.number, i.number, rd.created_at`);
      const items = rows.map((r) => ({
        id: r.id,
        measurement: {
          id: r.measurement_id,
          number: r.m_number,
          year: r.m_year,
          periodStart: r.period_start,
          periodEnd: r.period_end,
        },
        instrument: {
          id: r.instrument_id,
          label: instrumentLabel(r.instrument_kind, r.instrument_number),
        },
        itemDescription: r.item_description,
        quantity: r.quantity,
        previousUnitPrice: r.previous_unit_price,
        newUnitPrice: r.new_unit_price,
        amount: r.amount,
        effectiveOn: r.effective_on,
      }));
      const total = rows.reduce((sum, r) => sum + Math.round(Number(r.amount) * 100), 0);
      return { items, totalAmount: (total / 100).toFixed(2) };
    });
  }

  @Get('finance/measurements/:id')
  @RequirePermission(FINANCE_READ)
  detail(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<FinanceMeasurement> {
    return this.tenantDb.run(tenant, async (tx) => {
      const rows = await this.query(tx, tenant, undefined, id, 1);
      if (!rows[0]) throw new ProblemException('notFound', 'Medição atestada não encontrada.');
      return (await this.withItems(tx, rows))[0]!;
    });
  }

  private async query(
    tx: Transaction,
    tenant: TenantRequestContext,
    contractId: string | undefined,
    id: string | null,
    limit: number,
    onlyAvailable = false,
    onlyRetroactive = false,
  ): Promise<Row[]> {
    const v = await this.access.visibility(tx, tenant);
    const where: SQL[] = [sql`m.status = 'atestada'`, sql`c.deleted_at is null`, v.where];
    if (contractId) where.push(sql`m.contract_id = ${contractId}`);
    if (id) where.push(sql`m.id = ${id}`);
    if (onlyAvailable) {
      where.push(
        sql`coalesce(v.valued, 0) + coalesce(rd.retroactive, 0) - coalesce(g.glosado, 0)
          - coalesce(a.allocated, 0) > 0`,
      );
    }
    if (onlyRetroactive) where.push(sql`coalesce(rd.retroactive, 0) <> 0`);
    const { rows } = await tx.execute<Row>(sql`
      ${SELECT}
      where ${sql.join(where, sql` and `)}
      order by m.year desc, m.number desc
      limit ${limit}`);
    return rows;
  }

  private async withItems(tx: Transaction, rows: Row[]): Promise<FinanceMeasurement[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const { rows: items } = await tx.execute<{
      id: string;
      measurement_id: string;
      description: string;
      unit: string | null;
      reported_quantity: string;
      accepted_quantity: string;
      rejected_quantity: string;
      unit_price: string | null;
      amount: string | null;
    }>(sql`
      select mi.id, mi.measurement_id, mi.description, mi.unit,
        mi.reported_quantity::text as reported_quantity,
        mi.accepted_quantity::text as accepted_quantity,
        mi.rejected_quantity::text as rejected_quantity,
        v.unit_price::text as unit_price, v.amount::text as amount
      from contracts.measurement_items mi
      left join contracts.measurement_valuations v on v.measurement_item_id = mi.id
      where mi.measurement_id in (${sql.join(
        ids.map((i) => sql`${i}::uuid`),
        sql`, `,
      )})
      order by mi.created_at, mi.id`);
    return rows.map((r) => ({
      id: r.id,
      number: r.number,
      year: r.year,
      contract: { id: r.contract_id, number: r.contract_number, supplierName: r.supplier_name },
      periodStart: r.period_start,
      periodEnd: r.period_end,
      decidedAt: iso(r.decided_at),
      decidedBy: r.decided_by_name,
      technicalOpinion: r.technical_opinion,
      decisionOpinion: r.decision_opinion,
      pendingIssues: r.pending_issues,
      valuedAmount: r.valued_amount,
      glosaAmount: r.glosa_amount,
      retroactiveAmount: r.retroactive_amount,
      allocatedAmount: r.allocated_amount,
      availableAmount: r.available_amount,
      unvaluedItems: r.unvalued_items,
      items: items
        .filter((i) => i.measurement_id === r.id)
        .map((i) => ({
          id: i.id,
          description: i.description,
          unit: i.unit,
          reportedQuantity: i.reported_quantity,
          acceptedQuantity: i.accepted_quantity,
          rejectedQuantity: i.rejected_quantity,
          unitPrice: i.unit_price,
          amount: i.amount,
        })),
    }));
  }
}
