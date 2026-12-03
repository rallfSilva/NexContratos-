import { ApiTags } from '@nestjs/swagger';
import { Body, Controller, Get, Headers, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import {
  FINANCE_DISCLAIMER,
  paymentCreateSchema,
  paymentListQuerySchema,
  paymentQueueQuerySchema,
  reasonBodySchema,
  type FinanceWriteResult,
  type PaymentDetail,
  type PaymentQueueEntry,
  type PaymentStatus,
  type PaymentSummary,
  type FinanceSettings,
} from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';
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
import { FINANCE_READ, br, brl, exigibility, financeGuard, readFinanceSettings } from './shared';

const PAY = 'contracts:payment:create';
const OUT_OF_ORDER = 'contracts:payment:out_of_order';

/**
 * Fila de pagamento (art. 141 da Lei 14.133/2021): liquidações registradas com saldo a pagar,
 * por entidade e fonte de recurso, na ordem da data da liquidação (exigibilidade). Calculada sem
 * o filtro de visibilidade do usuário, para que a posição seja a mesma para todos.
 */
const queueSql = (basis: FinanceSettings['queueBasis']) => sql`
  select l.id as liquidation_id, l.document_number, l.liquidated_on::text as liquidated_on,
    (${exigibility(basis)})::text as due_basis_on,
    c.organization_id, e.funding_source, l.contract_id, l.invoice_id, l.commitment_id,
    b.to_pay_amount,
    row_number() over (
      partition by c.organization_id, coalesce(e.funding_source, '')
      order by ${exigibility(basis)}, l.created_at, l.id
    )::int as position
  from contracts.liquidations l
  join contracts.liquidation_balances b on b.liquidation_id = l.id
  join contracts.invoices i on i.tenant_id = l.tenant_id and i.id = l.invoice_id
  join contracts.commitments e on e.tenant_id = l.tenant_id and e.id = l.commitment_id
  join contracts.contracts c on c.tenant_id = l.tenant_id and c.id = l.contract_id
  where l.status = 'registrada' and b.to_pay_amount > 0 and c.deleted_at is null`;

interface PaymentRow extends Record<string, unknown> {
  id: string;
  document_number: string;
  paid_on: string;
  status: PaymentStatus;
  contract_id: string;
  contract_number: string;
  supplier_name: string;
  liquidation_id: string;
  liquidation_document: string;
  invoice_id: string;
  invoice_number: string;
  net_amount: string;
  withheld_amount: string;
  gross_amount: string;
  out_of_order_reason: string | null;
}

const SELECT = sql`
  select p.id, p.document_number, p.paid_on::text as paid_on, p.status, p.contract_id,
    c.number as contract_number, s.name as supplier_name, p.liquidation_id,
    l.document_number as liquidation_document, l.invoice_id, i.number as invoice_number,
    p.net_amount::text as net_amount, p.withheld_amount::text as withheld_amount,
    p.gross_amount::text as gross_amount, p.out_of_order_reason
  from contracts.payments p
  join contracts.liquidations l on l.tenant_id = p.tenant_id and l.id = p.liquidation_id
  join contracts.invoices i on i.tenant_id = l.tenant_id and i.id = l.invoice_id
  join contracts.contracts c on c.tenant_id = p.tenant_id and c.id = p.contract_id
  join contracts.suppliers s on s.tenant_id = c.tenant_id and s.id = c.supplier_id`;

const toSummary = (r: PaymentRow): PaymentSummary => ({
  id: r.id,
  documentNumber: r.document_number,
  paidOn: r.paid_on,
  status: r.status,
  contract: { id: r.contract_id, number: r.contract_number, supplierName: r.supplier_name },
  liquidation: { id: r.liquidation_id, documentNumber: r.liquidation_document },
  invoice: { id: r.invoice_id, number: r.invoice_number },
  netAmount: r.net_amount,
  withheldAmount: r.withheld_amount,
  grossAmount: r.gross_amount,
  outOfOrder: r.out_of_order_reason !== null,
});

/**
 * Pagamentos (fase 06, entrega 5). O NexContratos não movimenta dinheiro: o setor financeiro
 * registra a ordem bancária emitida pelo órgão. Pagar à frente de liquidação mais antiga da mesma
 * entidade e fonte exige justificativa e permissão própria (decisão D4).
 */
@ApiTags('Financeiro')
@Controller({ version: '1' })
@RequireModule('contracts.finance')
export class PaymentsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: ContractAccess,
    private readonly timeline: ContractTimeline,
    private readonly idempotency: IdempotencyService,
  ) {}

  @Get('payments')
  @RequirePermission(FINANCE_READ)
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<{ items: PaymentSummary[] }> {
    const q = parseQuery(paymentListQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const v = await this.access.visibility(tx, tenant);
      const where: SQL[] = [sql`c.deleted_at is null`, v.where];
      if (q.contractId) where.push(sql`p.contract_id = ${q.contractId}`);
      if (q.liquidationId) where.push(sql`p.liquidation_id = ${q.liquidationId}`);
      if (q.status) where.push(sql`p.status = ${q.status}`);
      if (q.paidFrom) where.push(sql`p.paid_on >= ${q.paidFrom}`);
      if (q.paidTo) where.push(sql`p.paid_on <= ${q.paidTo}`);
      if (q.outOfOrder === true) where.push(sql`p.out_of_order_reason is not null`);
      const { rows } = await tx.execute<PaymentRow>(sql`
        ${SELECT}
        where ${sql.join(where, sql` and `)}
        order by p.paid_on desc, p.created_at desc
        limit ${q.limit}`);
      return { items: rows.map(toSummary) };
    });
  }

  @Get('payments/:id')
  @RequirePermission(FINANCE_READ)
  detail(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PaymentDetail> {
    return this.tenantDb.run(tenant, (tx) => this.loadDetail(tx, tenant, id));
  }

  /** Fila de pagamento por entidade e fonte de recurso (ordem cronológica). */
  @Get('finance/payment-queue')
  @RequirePermission(FINANCE_READ)
  queue(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<{ items: PaymentQueueEntry[] }> {
    const q = parseQuery(paymentQueueQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const v = await this.access.visibility(tx, tenant);
      const where: SQL[] = [v.where];
      if (q.organizationId) where.push(sql`q.organization_id = ${q.organizationId}`);
      if (q.contractId) where.push(sql`q.contract_id = ${q.contractId}`);
      const { rows } = await tx.execute<{
        position: number;
        organization_id: string;
        organization_name: string;
        funding_source: string | null;
        liquidation_id: string;
        document_number: string;
        liquidated_on: string;
        contract_id: string;
        contract_number: string;
        supplier_name: string;
        invoice_id: string;
        invoice_number: string;
        commitment_id: string;
        commitment_number: string;
        commitment_year: number;
        to_pay_amount: string;
      }>(sql`
        with q as (${queueSql((await readFinanceSettings(tx)).queueBasis)})
        select q.position, q.organization_id, o.name as organization_name, q.funding_source,
          q.liquidation_id, q.document_number, q.liquidated_on, q.contract_id,
          c.number as contract_number, s.name as supplier_name, q.invoice_id,
          i.number as invoice_number, q.commitment_id, e.number as commitment_number,
          e.year as commitment_year, q.to_pay_amount::text as to_pay_amount
        from q
        join contracts.contracts c on c.id = q.contract_id
        join contracts.suppliers s on s.tenant_id = c.tenant_id and s.id = c.supplier_id
        join core.organizations o on o.id = q.organization_id
        join contracts.invoices i on i.id = q.invoice_id
        join contracts.commitments e on e.id = q.commitment_id
        where ${sql.join(where, sql` and `)}
        order by o.name, coalesce(q.funding_source, ''), q.position
        limit ${q.limit}`);
      return {
        items: rows.map((r) => ({
          position: r.position,
          organization: { id: r.organization_id, name: r.organization_name },
          fundingSource: r.funding_source,
          liquidation: {
            id: r.liquidation_id,
            documentNumber: r.document_number,
            liquidatedOn: r.liquidated_on,
          },
          contract: { id: r.contract_id, number: r.contract_number, supplierName: r.supplier_name },
          invoice: { id: r.invoice_id, number: r.invoice_number },
          commitment: { id: r.commitment_id, number: r.commitment_number, year: r.commitment_year },
          toPayAmount: r.to_pay_amount,
        })),
      };
    });
  }

  /** Registra o pagamento (ordem bancária) de uma liquidação. */
  @Post('liquidations/:id/payments')
  @RequirePermission(PAY)
  create(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) liquidationId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() raw: unknown,
  ): Promise<FinanceWriteResult> {
    const body = parseBody(paymentCreateSchema, raw);
    return this.tenantDb.run(tenant, (tx) =>
      this.idempotency.run(tx, tenant, key, `payment:${liquidationId}`, body, async () => {
        const l = await this.liquidationOf(tx, tenant, liquidationId);
        await this.access.lockForWrite(tx, tenant, l.contract_id, PAY);
        // Serializa os pagamentos da entidade: dois registros simultâneos não furam a ordem
        // cronológica sem ver um ao outro.
        await tx.execute(sql`
          select pg_advisory_xact_lock(hashtextextended('payment-queue:' || c.organization_id::text, 0))
          from contracts.contracts c where c.id = ${l.contract_id}`);
        await tx.execute(sql`
          select 1 from contracts.liquidations where id = ${liquidationId} for update`);
        if (l.status !== 'registrada') {
          throw new ProblemException('invalidState', 'A liquidação está estornada.');
        }
        const ahead = await this.ahead(tx, liquidationId);
        let outOfOrderReason: string | null = null;
        if (ahead.count > 0) {
          if (!body.outOfOrderReason || body.outOfOrderReason.length < 10) {
            fieldError(
              'outOfOrderReason',
              `há ${ahead.count} liquidação(ões) mais antiga(s) da mesma entidade e fonte aguardando pagamento (a primeira é ${ahead.first}); justifique a quebra da ordem cronológica (art. 141 da Lei 14.133/2021)`,
            );
          }
          const perms = await this.access.permissions(tx, tenant);
          if (!perms.has(OUT_OF_ORDER)) {
            throw new ProblemException('permissionDenied', undefined, {
              permission: OUT_OF_ORDER,
            });
          }
          outOfOrderReason = body.outOfOrderReason;
        }
        if (body.fileId) {
          const { rows } = await tx.execute(
            sql`select 1 from core.files where id = ${body.fileId}`,
          );
          if (!rows[0]) fieldError('fileId', 'arquivo não encontrado');
        }
        const { rows } = await financeGuard(
          tx.execute<{ id: string; gross: string }>(sql`
            insert into contracts.payments
              (tenant_id, contract_id, liquidation_id, document_number, paid_on, net_amount,
               withheld_amount, bank_account_id, funding_source, out_of_order_reason, file_id,
               created_by, updated_by)
            values (${tenant.tenantId}, ${l.contract_id}, ${liquidationId},
              ${body.documentNumber}, ${body.paidOn}, ${body.netAmount}, ${body.withheldAmount},
              ${body.bankAccountId ?? null}, ${body.fundingSource ?? l.funding_source ?? null},
              ${outOfOrderReason}, ${body.fileId ?? null}, ${tenant.userId}, ${tenant.userId})
            returning id, gross_amount::text as gross`),
        );
        const p = rows[0]!;
        await this.audit.record(tx, tenant, {
          action: outOfOrderReason ? 'payment.created_out_of_order' : 'payment.created',
          entityType: 'payment',
          entityId: p.id,
          after: { liquidationId, ...body },
          reason: outOfOrderReason ?? undefined,
        });
        await this.timeline.record(
          tx,
          tenant,
          l.contract_id,
          'payment_registered',
          `Pagamento ${body.documentNumber} da liquidação ${l.document_number} (${brl(p.gross)}, em ${br(body.paidOn)})${outOfOrderReason ? ', fora da ordem cronológica, com justificativa' : ''}`,
          { paymentId: p.id, liquidationId },
        );
        const warnings = outOfOrderReason
          ? [
              'Pagamento registrado fora da ordem cronológica; a justificativa fica no histórico e no relatório de pagamentos.',
            ]
          : [];
        return { id: p.id, warnings };
      }),
    );
  }

  /** Estorno do pagamento registrado por engano ou devolvido pelo banco. */
  @Post('payments/:id/reverse')
  @RequirePermission(PAY)
  reverse(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<FinanceWriteResult> {
    const body = parseBody(reasonBodySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const p = await this.loadVisible(tx, tenant, id);
      await this.access.lockForWrite(tx, tenant, p.contract_id, PAY);
      await tx.execute(sql`select 1 from contracts.payments where id = ${id} for update`);
      const current = await this.loadVisible(tx, tenant, id);
      if (current.status !== 'registrado') {
        throw new ProblemException('invalidState', 'O pagamento já está estornado.');
      }
      await financeGuard(
        tx.execute(sql`
          update contracts.payments
          set status = 'estornado', status_reason = ${body.reason}, reversed_at = now(),
            reversed_by = ${tenant.userId}, updated_by = ${tenant.userId}
          where id = ${id}`),
      );
      await this.audit.record(tx, tenant, {
        action: 'payment.reversed',
        entityType: 'payment',
        entityId: id,
        before: { status: 'registrado' },
        after: { status: 'estornado' },
        reason: body.reason,
      });
      await this.timeline.record(
        tx,
        tenant,
        current.contract_id,
        'payment_reversed',
        `Pagamento ${current.document_number} estornado (${brl(current.gross_amount)}): ${body.reason}`,
        { paymentId: id },
      );
      return { id, warnings: [] };
    });
  }

  // -----------------------------------------------------------------------------------------

  /** Liquidações à frente na fila da mesma entidade e fonte de recurso. */
  private async ahead(tx: Transaction, liquidationId: string) {
    const { rows } = await tx.execute<{ count: number; first: string | null }>(sql`
      with q as (${queueSql((await readFinanceSettings(tx)).queueBasis)}),
      me as (select * from q where liquidation_id = ${liquidationId})
      select count(q.*)::int as count,
        (array_agg(q.document_number order by q.position))[1] as first
      from q join me on me.organization_id = q.organization_id
        and coalesce(me.funding_source, '') = coalesce(q.funding_source, '')
      where q.position < me.position`);
    return { count: rows[0]?.count ?? 0, first: rows[0]?.first ?? null };
  }

  private async liquidationOf(tx: Transaction, tenant: TenantRequestContext, id: string) {
    const v = await this.access.visibility(tx, tenant);
    const { rows } = await tx.execute<{
      contract_id: string;
      status: string;
      document_number: string;
      funding_source: string | null;
    }>(sql`
      select l.contract_id, l.status, l.document_number, e.funding_source
      from contracts.liquidations l
      join contracts.commitments e on e.tenant_id = l.tenant_id and e.id = l.commitment_id
      join contracts.contracts c on c.tenant_id = l.tenant_id and c.id = l.contract_id
      where l.id = ${id} and c.deleted_at is null and ${v.where}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Liquidação não encontrada.');
    return rows[0];
  }

  private async loadVisible(tx: Transaction, tenant: TenantRequestContext, id: string) {
    const v = await this.access.visibility(tx, tenant);
    const { rows } = await tx.execute<PaymentRow>(sql`
      ${SELECT}
      where p.id = ${id} and c.deleted_at is null and ${v.where}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Pagamento não encontrado.');
    return rows[0];
  }

  private async loadDetail(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<PaymentDetail> {
    const r = await this.loadVisible(tx, tenant, id);
    const { rows } = await tx.execute<{
      bank_account_id: string | null;
      bank_code: string | null;
      bank_name: string | null;
      account_last4: string | null;
      funding_source: string | null;
      file_id: string | null;
      status_reason: string | null;
      reversed_at: Date | null;
      reversed_by_name: string | null;
      created_by_name: string | null;
    }>(sql`
      select p.bank_account_id, a.bank_code, a.bank_name, a.account_last4, p.funding_source,
        p.file_id, p.status_reason, p.reversed_at, ur.full_name as reversed_by_name,
        uc.full_name as created_by_name
      from contracts.payments p
      left join contracts.supplier_bank_accounts a
        on a.tenant_id = p.tenant_id and a.id = p.bank_account_id
      left join core.users ur on ur.id = p.reversed_by
      left join core.users uc on uc.id = p.created_by
      where p.id = ${id}`);
    const d = rows[0]!;
    return {
      ...toSummary(r),
      bankAccount:
        d.bank_account_id && d.bank_code && d.account_last4
          ? {
              id: d.bank_account_id,
              bankCode: d.bank_code,
              bankName: d.bank_name,
              last4: d.account_last4,
            }
          : null,
      fundingSource: d.funding_source,
      outOfOrderReason: r.out_of_order_reason,
      fileId: d.file_id,
      statusReason: d.status_reason,
      reversedAt: iso(d.reversed_at),
      reversedBy: d.reversed_by_name,
      createdBy: d.created_by_name,
      history: await recordHistory(tx, [id]),
      disclaimer: FINANCE_DISCLAIMER,
    };
  }
}
