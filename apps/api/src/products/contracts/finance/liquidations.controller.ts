import { ApiTags } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  FINANCE_DISCLAIMER,
  liquidationCreateSchema,
  liquidationListQuerySchema,
  reasonBodySchema,
  withholdingTypeCreateSchema,
  withholdingTypeUpdateSchema,
  withholdingsAddSchema,
  type FinanceWriteResult,
  type LiquidationDetail,
  type LiquidationStatus,
  type LiquidationSummary,
  type WithholdingTax,
  type WithholdingType,
} from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';
import { SegregationOfDutiesService } from '../../../core/access/sod.service';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { fieldError } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../../common/validation/zod';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { ContractAccess } from '../contract-access.service';
import { ContractTimeline } from '../contract-timeline.service';
import { IdempotencyService } from '../inspection/idempotency.service';
import { iso, recordHistory } from '../inspection/record-history';
import { FINANCE_READ, br, brl, financeGuard } from './shared';

const SETTLE = 'contracts:settlement:create';
const TYPES = 'contracts:withholding_type:manage';

interface LiquidationRow extends Record<string, unknown> {
  id: string;
  document_number: string;
  liquidated_on: string;
  status: LiquidationStatus;
  contract_id: string;
  contract_number: string;
  supplier_name: string;
  invoice_id: string;
  invoice_number: string;
  invoice_series: string;
  invoice_received_on: string;
  commitment_id: string;
  commitment_number: string;
  commitment_year: number;
  gross_amount: string;
  deductions_amount: string;
  withheld_amount: string;
  net_amount: string;
  payable_amount: string;
  paid_amount: string;
  paid_withheld_amount: string;
  to_pay_amount: string;
}

const SELECT = sql`
  select l.id, l.document_number, l.liquidated_on::text as liquidated_on, l.status,
    l.contract_id, c.number as contract_number, s.name as supplier_name,
    l.invoice_id, i.number as invoice_number, i.series as invoice_series,
    i.received_on::text as invoice_received_on,
    l.commitment_id, e.number as commitment_number, e.year as commitment_year,
    b.gross_amount::text as gross_amount, b.deductions_amount::text as deductions_amount,
    b.withheld_amount::text as withheld_amount, b.net_amount::text as net_amount,
    b.payable_amount::text as payable_amount, b.paid_amount::text as paid_amount,
    b.paid_withheld_amount::text as paid_withheld_amount, b.to_pay_amount::text as to_pay_amount
  from contracts.liquidations l
  join contracts.liquidation_balances b on b.liquidation_id = l.id
  join contracts.contracts c on c.tenant_id = l.tenant_id and c.id = l.contract_id
  join contracts.suppliers s on s.tenant_id = c.tenant_id and s.id = c.supplier_id
  join contracts.invoices i on i.tenant_id = l.tenant_id and i.id = l.invoice_id
  join contracts.commitments e on e.tenant_id = l.tenant_id and e.id = l.commitment_id`;

const toSummary = (r: LiquidationRow): LiquidationSummary => ({
  id: r.id,
  documentNumber: r.document_number,
  liquidatedOn: r.liquidated_on,
  status: r.status,
  contract: { id: r.contract_id, number: r.contract_number, supplierName: r.supplier_name },
  invoice: {
    id: r.invoice_id,
    number: r.invoice_number,
    series: r.invoice_series,
    receivedOn: r.invoice_received_on,
  },
  commitment: { id: r.commitment_id, number: r.commitment_number, year: r.commitment_year },
  grossAmount: r.gross_amount,
  deductionsAmount: r.deductions_amount,
  withheldAmount: r.withheld_amount,
  netAmount: r.net_amount,
  payableAmount: r.payable_amount,
  paidAmount: r.paid_amount,
  toPayAmount: r.to_pay_amount,
});

interface WithholdingInput {
  withholdingTypeId: string;
  baseAmount: string;
  rate?: string | null;
  amount: string;
  notes?: string | null;
}

/**
 * Liquidações e retenções (fase 06, entrega 4). A liquidação é feita no sistema contábil; aqui o
 * setor financeiro registra o documento, a nota atestada e o empenho que ela consome. Retenções
 * são apuradas na liquidação (decisão D2). Correção é estorno, nunca edição.
 */
@ApiTags('Financeiro')
@Controller({ version: '1' })
@RequireModule('contracts.finance')
export class LiquidationsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: ContractAccess,
    private readonly timeline: ContractTimeline,
    private readonly idempotency: IdempotencyService,
    private readonly sod: SegregationOfDutiesService,
  ) {}

  @Get('liquidations')
  @RequirePermission(FINANCE_READ)
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<{ items: LiquidationSummary[] }> {
    const q = parseQuery(liquidationListQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const v = await this.access.visibility(tx, tenant);
      const where: SQL[] = [sql`c.deleted_at is null`, v.where];
      if (q.contractId) where.push(sql`l.contract_id = ${q.contractId}`);
      if (q.invoiceId) where.push(sql`l.invoice_id = ${q.invoiceId}`);
      if (q.commitmentId) where.push(sql`l.commitment_id = ${q.commitmentId}`);
      if (q.status) where.push(sql`l.status = ${q.status}`);
      if (q.toPay === true) where.push(sql`b.to_pay_amount > 0`);
      const { rows } = await tx.execute<LiquidationRow>(sql`
        ${SELECT}
        where ${sql.join(where, sql` and `)}
        order by l.liquidated_on desc, l.created_at desc
        limit ${q.limit}`);
      return { items: rows.map(toSummary) };
    });
  }

  @Get('liquidations/:id')
  @RequirePermission(FINANCE_READ)
  detail(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<LiquidationDetail> {
    return this.tenantDb.run(tenant, (tx) => this.loadDetail(tx, tenant, id));
  }

  /** Registra a liquidação de uma nota atestada contra um empenho, com as retenções apuradas. */
  @Post('invoices/:id/liquidations')
  @RequirePermission(SETTLE)
  create(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) invoiceId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() raw: unknown,
  ): Promise<FinanceWriteResult> {
    const body = parseBody(liquidationCreateSchema, raw);
    return this.tenantDb.run(tenant, (tx) =>
      this.idempotency.run(tx, tenant, key, `liquidation:${invoiceId}`, body, async () => {
        const inv = await this.invoiceOf(tx, tenant, invoiceId);
        await this.access.lockForWrite(tx, tenant, inv.contract_id, SETTLE);
        if (inv.status !== 'atestada') {
          throw new ProblemException('invalidState', 'Só nota atestada pode ser liquidada.');
        }
        if (inv.created_by) {
          await this.sod.assertDifferentUsers(
            tx,
            'invoice_register_vs_settle',
            tenant.userId,
            inv.created_by,
          );
        }
        const commitment = await this.commitmentOf(tx, inv.contract_id, body.commitmentId);
        await this.assertTypes(tx, body.withholdings, 'withholdings');
        if (body.fileId) await this.assertFile(tx, body.fileId);
        const warnings: string[] = await this.checkRates(tx, body.withholdings);
        if (
          commitment.year < Number(body.liquidatedOn.slice(0, 4)) &&
          commitment.rp_status === 'nao_inscrito'
        ) {
          warnings.push(
            `O empenho ${commitment.number}/${commitment.year} é de exercício anterior e não consta inscrito em restos a pagar. Confira a inscrição no sistema contábil.`,
          );
        }
        const id = await financeGuard(
          (async () => {
            const { rows } = await tx.execute<{ id: string }>(sql`
              insert into contracts.liquidations
                (tenant_id, contract_id, invoice_id, commitment_id, document_number,
                 liquidated_on, gross_amount, deductions_amount, notes, file_id, created_by,
                 updated_by)
              values (${tenant.tenantId}, ${inv.contract_id}, ${invoiceId}, ${body.commitmentId},
                ${body.documentNumber}, ${body.liquidatedOn}, ${body.grossAmount},
                ${body.deductionsAmount}, ${body.notes ?? null}, ${body.fileId ?? null},
                ${tenant.userId}, ${tenant.userId})
              returning id`);
            const newId = rows[0]!.id;
            await this.insertWithholdings(
              tx,
              tenant,
              newId,
              inv.contract_id,
              body.liquidatedOn,
              body.withholdings,
            );
            return newId;
          })(),
        );
        await this.audit.record(tx, tenant, {
          action: 'liquidation.created',
          entityType: 'liquidation',
          entityId: id,
          after: { invoiceId, ...body },
        });
        await this.timeline.record(
          tx,
          tenant,
          inv.contract_id,
          'liquidation_registered',
          `Liquidação ${body.documentNumber} da nota ${inv.number} (${brl(body.grossAmount)}, empenho ${commitment.number}/${commitment.year}, em ${br(body.liquidatedOn)})`,
          { liquidationId: id, invoiceId, commitmentId: body.commitmentId },
        );
        return { id, warnings };
      }),
    );
  }

  /** Retenções apuradas depois do registro da liquidação (somente inserção). */
  @Post('liquidations/:id/withholdings')
  @RequirePermission(SETTLE)
  addWithholdings(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<FinanceWriteResult> {
    const body = parseBody(withholdingsAddSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const l = await this.loadForWrite(tx, tenant, id);
      if (l.status !== 'registrada') {
        throw new ProblemException('invalidState', 'A liquidação está estornada.');
      }
      await this.assertTypes(tx, body.withholdings, 'withholdings');
      await financeGuard(
        this.insertWithholdings(tx, tenant, id, l.contract_id, body.withheldOn, body.withholdings),
      );
      const warnings = await this.checkRates(tx, body.withholdings);
      await this.audit.record(tx, tenant, {
        action: 'liquidation.withholdings_added',
        entityType: 'liquidation',
        entityId: id,
        after: body,
      });
      return { id, warnings };
    });
  }

  /** Estorno da liquidação (só sem pagamento registrado). Devolve o saldo ao empenho e à nota. */
  @Post('liquidations/:id/reverse')
  @RequirePermission(SETTLE)
  reverse(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<FinanceWriteResult> {
    const body = parseBody(reasonBodySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const l = await this.loadForWrite(tx, tenant, id);
      if (l.status !== 'registrada') {
        throw new ProblemException('invalidState', 'A liquidação já está estornada.');
      }
      await financeGuard(
        tx.execute(sql`
          update contracts.liquidations
          set status = 'estornada', status_reason = ${body.reason}, reversed_at = now(),
            reversed_by = ${tenant.userId}, updated_by = ${tenant.userId}
          where id = ${id}`),
      );
      await this.audit.record(tx, tenant, {
        action: 'liquidation.reversed',
        entityType: 'liquidation',
        entityId: id,
        before: { status: 'registrada' },
        after: { status: 'estornada' },
        reason: body.reason,
      });
      await this.timeline.record(
        tx,
        tenant,
        l.contract_id,
        'liquidation_reversed',
        `Liquidação ${l.document_number} estornada (${brl(l.gross_amount)}): ${body.reason}`,
        { liquidationId: id },
      );
      return { id, warnings: [] };
    });
  }

  // ---- Tipos de retenção --------------------------------------------------------------------

  @Get('finance/withholding-types')
  @RequirePermission(FINANCE_READ)
  types(@CurrentTenant() tenant: TenantRequestContext): Promise<{ items: WithholdingType[] }> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{
        id: string;
        code: string;
        name: string;
        tax: WithholdingTax;
        description: string | null;
        active: boolean;
        is_system: boolean;
      }>(sql`
        select id, code, name, tax, description, active, is_system
        from contracts.withholding_types order by is_system desc, name`);
      return {
        items: rows.map((r) => ({
          id: r.id,
          code: r.code,
          name: r.name,
          tax: r.tax,
          description: r.description,
          active: r.active,
          isSystem: r.is_system,
        })),
      };
    });
  }

  @Post('finance/withholding-types')
  @RequirePermission(TYPES)
  createType(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<FinanceWriteResult> {
    const body = parseBody(withholdingTypeCreateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<{ id: string }>(sql`
        insert into contracts.withholding_types
          (tenant_id, code, name, tax, description, created_by, updated_by)
        values (${tenant.tenantId}, ${body.code}, ${body.name}, ${body.tax},
          ${body.description ?? null}, ${tenant.userId}, ${tenant.userId})
        on conflict (tenant_id, code) do nothing
        returning id`);
      if (!rows[0]) throw new ProblemException('conflict', 'Já existe tipo com este código.');
      await this.audit.record(tx, tenant, {
        action: 'withholding_type.created',
        entityType: 'withholding_type',
        entityId: rows[0].id,
        after: body,
      });
      return { id: rows[0].id, warnings: [] };
    });
  }

  @Patch('finance/withholding-types/:id')
  @RequirePermission(TYPES)
  updateType(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<FinanceWriteResult> {
    const body = parseBody(withholdingTypeUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const set: SQL[] = [];
      if (body.name !== undefined) set.push(sql`name = ${body.name}`);
      if (body.description !== undefined) set.push(sql`description = ${body.description}`);
      if (body.active !== undefined) set.push(sql`active = ${body.active}`);
      if (set.length === 0) fieldError('name', 'nenhuma alteração informada');
      const { rows } = await tx.execute<{ id: string }>(sql`
        update contracts.withholding_types set ${sql.join(set, sql`, `)},
          updated_by = ${tenant.userId}
        where id = ${id} returning id`);
      if (!rows[0]) throw new ProblemException('notFound', 'Tipo de retenção não encontrado.');
      await this.audit.record(tx, tenant, {
        action: 'withholding_type.updated',
        entityType: 'withholding_type',
        entityId: id,
        after: body,
      });
      return { id, warnings: [] };
    });
  }

  // -----------------------------------------------------------------------------------------

  private async insertWithholdings(
    tx: Transaction,
    tenant: TenantRequestContext,
    liquidationId: string,
    contractId: string,
    withheldOn: string,
    items: WithholdingInput[],
  ) {
    for (const w of items) {
      await tx.execute(sql`
        insert into contracts.withholdings
          (tenant_id, contract_id, liquidation_id, withholding_type_id, base_amount, rate,
           amount, withheld_on, notes, created_by)
        values (${tenant.tenantId}, ${contractId}, ${liquidationId}, ${w.withholdingTypeId},
          ${w.baseAmount}, ${w.rate ?? null}, ${w.amount}, ${withheldOn}, ${w.notes ?? null},
          ${tenant.userId})`);
    }
  }

  /** Confere base × alíquota ≈ valor (tolerância de 5 centavos); só avisa. */
  private async checkRates(tx: Transaction, items: WithholdingInput[]): Promise<string[]> {
    const out: string[] = [];
    for (const [i, w] of items.entries()) {
      if (!w.rate) continue;
      const { rows } = await tx.execute<{ expected: string; off: boolean }>(sql`
        select round(${w.baseAmount}::numeric * ${w.rate}::numeric / 100, 2)::text as expected,
          abs(round(${w.baseAmount}::numeric * ${w.rate}::numeric / 100, 2) - ${w.amount}::numeric) > 0.05 as off`);
      if (rows[0]?.off) {
        out.push(
          `Retenção ${i + 1}: base × alíquota dá ${brl(rows[0].expected)}, mas o valor informado é ${brl(w.amount)}. Confira antes de seguir.`,
        );
      }
    }
    return out;
  }

  private async assertTypes(tx: Transaction, items: WithholdingInput[], field: string) {
    if (items.length === 0) return;
    const { rows } = await tx.execute<{ id: string }>(sql`
      select id from contracts.withholding_types where active`);
    const active = new Set(rows.map((r) => r.id));
    items.forEach((w, i) => {
      if (!active.has(w.withholdingTypeId)) {
        fieldError(`${field}.${i}.withholdingTypeId`, 'tipo de retenção inexistente ou inativo');
      }
    });
  }

  private async assertFile(tx: Transaction, fileId: string) {
    const { rows } = await tx.execute(sql`select 1 from core.files where id = ${fileId}`);
    if (!rows[0]) fieldError('fileId', 'arquivo não encontrado');
  }

  private async invoiceOf(tx: Transaction, tenant: TenantRequestContext, id: string) {
    const v = await this.access.visibility(tx, tenant);
    const { rows } = await tx.execute<{
      contract_id: string;
      status: string;
      number: string;
      created_by: string | null;
    }>(sql`
      select i.contract_id, i.status, i.number, i.created_by
      from contracts.invoices i
      join contracts.contracts c on c.tenant_id = i.tenant_id and c.id = i.contract_id
      where i.id = ${id} and c.deleted_at is null and ${v.where}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Nota fiscal não encontrada.');
    return rows[0];
  }

  private async commitmentOf(tx: Transaction, contractId: string, id: string) {
    const { rows } = await tx.execute<{
      number: string;
      year: number;
      rp_status: string;
      balance_status: string;
    }>(sql`
      select e.number, e.year, e.rp_status, b.balance_status
      from contracts.commitments e
      join contracts.commitment_balances b on b.commitment_id = e.id
      where e.id = ${id} and e.contract_id = ${contractId}`);
    const c = rows[0];
    if (!c) fieldError('commitmentId', 'empenho deste contrato não encontrado');
    return c;
  }

  private async loadVisible(tx: Transaction, tenant: TenantRequestContext, id: string) {
    const v = await this.access.visibility(tx, tenant);
    const { rows } = await tx.execute<LiquidationRow>(sql`
      ${SELECT}
      where l.id = ${id} and c.deleted_at is null and ${v.where}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Liquidação não encontrada.');
    return rows[0];
  }

  private async loadForWrite(tx: Transaction, tenant: TenantRequestContext, id: string) {
    const r = await this.loadVisible(tx, tenant, id);
    await this.access.lockForWrite(tx, tenant, r.contract_id, SETTLE);
    await tx.execute(sql`select 1 from contracts.liquidations where id = ${id} for update`);
    return this.loadVisible(tx, tenant, id);
  }

  private async loadDetail(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<LiquidationDetail> {
    const r = await this.loadVisible(tx, tenant, id);
    const { rows } = await tx.execute<{
      notes: string | null;
      file_id: string | null;
      status_reason: string | null;
      reversed_at: Date | null;
      reversed_by_name: string | null;
      created_by_name: string | null;
    }>(sql`
      select l.notes, l.file_id, l.status_reason, l.reversed_at,
        ur.full_name as reversed_by_name, uc.full_name as created_by_name
      from contracts.liquidations l
      left join core.users ur on ur.id = l.reversed_by
      left join core.users uc on uc.id = l.created_by
      where l.id = ${id}`);
    const d = rows[0]!;
    const { rows: withholdings } = await tx.execute<{
      id: string;
      type_id: string;
      code: string;
      name: string;
      tax: WithholdingTax;
      base_amount: string;
      rate: string | null;
      amount: string;
      withheld_on: string;
      notes: string | null;
      created_by_name: string | null;
      created_at: Date;
    }>(sql`
      select w.id, t.id as type_id, t.code, t.name, t.tax, w.base_amount::text as base_amount,
        w.rate::text as rate, w.amount::text as amount, w.withheld_on::text as withheld_on,
        w.notes, us.full_name as created_by_name, w.created_at
      from contracts.withholdings w
      join contracts.withholding_types t
        on t.tenant_id = w.tenant_id and t.id = w.withholding_type_id
      left join core.users us on us.id = w.created_by
      where w.liquidation_id = ${id}
      order by w.created_at, w.id`);
    const { rows: payments } = await tx.execute<{
      id: string;
      document_number: string;
      paid_on: string;
      net_amount: string;
      withheld_amount: string;
      gross_amount: string;
      status: string;
    }>(sql`
      select id, document_number, paid_on::text as paid_on, net_amount::text as net_amount,
        withheld_amount::text as withheld_amount, gross_amount::text as gross_amount, status
      from contracts.payments where liquidation_id = ${id}
      order by paid_on, created_at`);
    return {
      ...toSummary(r),
      notes: d.notes,
      fileId: d.file_id,
      statusReason: d.status_reason,
      reversedAt: iso(d.reversed_at),
      reversedBy: d.reversed_by_name,
      createdBy: d.created_by_name,
      paidWithheldAmount: r.paid_withheld_amount,
      withholdings: withholdings.map((w) => ({
        id: w.id,
        type: { id: w.type_id, code: w.code, name: w.name, tax: w.tax },
        baseAmount: w.base_amount,
        rate: w.rate,
        amount: w.amount,
        withheldOn: w.withheld_on,
        notes: w.notes,
        createdBy: w.created_by_name,
        createdAt: iso(w.created_at)!,
      })),
      payments: payments.map((p) => ({
        id: p.id,
        documentNumber: p.document_number,
        paidOn: p.paid_on,
        netAmount: p.net_amount,
        withheldAmount: p.withheld_amount,
        grossAmount: p.gross_amount,
        status: p.status,
      })),
      history: await recordHistory(tx, [id]),
      disclaimer: FINANCE_DISCLAIMER,
    };
  }
}
