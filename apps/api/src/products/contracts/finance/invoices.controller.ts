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
  invoiceActionSchema,
  invoiceAttestSchema,
  invoiceCreateSchema,
  invoiceListQuerySchema,
  invoiceReviewSchema,
  invoiceUpdateSchema,
  type FinanceWriteResult,
  type InvoiceAction,
  type InvoiceDetail,
  type InvoiceFinancialStatus,
  type InvoiceKind,
  type InvoiceReviewKind,
  type InvoiceStatus,
  type InvoiceSummary,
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

const CREATE = 'contracts:invoice:create';
const ATTEST = 'contracts:invoice:attest';

/** Contratos que recebem nota: em execução, suspensos ou encerrados (cobrança de saldo). */
const BILLABLE = ['active', 'suspended', 'closed'];
const OPEN: InvoiceStatus[] = ['recebida', 'em_conferencia', 'aguardando_correcao'];
const PENDING: InvoiceStatus[] = [...OPEN, 'aguardando_atesto'];

/** Passo da conferência: situações de origem, destino e tipo do registro gravado. */
const ACTIONS: Record<
  InvoiceAction,
  { from: InvoiceStatus[]; to: InvoiceStatus; review: InvoiceReviewKind; label: string }
> = {
  iniciar_conferencia: {
    from: ['recebida'],
    to: 'em_conferencia',
    review: 'conferencia',
    label: 'Conferência iniciada.',
  },
  enviar_atesto: {
    from: ['em_conferencia'],
    to: 'aguardando_atesto',
    review: 'encaminhamento',
    label: 'Encaminhada para atesto do gestor ou fiscal.',
  },
  solicitar_correcao: {
    from: ['em_conferencia', 'aguardando_atesto'],
    to: 'aguardando_correcao',
    review: 'correcao_solicitada',
    label: 'Correção solicitada ao fornecedor.',
  },
  retomar_conferencia: {
    from: ['aguardando_correcao'],
    to: 'em_conferencia',
    review: 'conferencia',
    label: 'Conferência retomada.',
  },
  rejeitar: {
    from: ['recebida', 'em_conferencia', 'aguardando_correcao', 'aguardando_atesto'],
    to: 'rejeitada',
    review: 'rejeicao',
    label: 'Nota rejeitada.',
  },
  cancelar: {
    from: ['recebida', 'em_conferencia', 'aguardando_correcao', 'atestada'],
    to: 'cancelada',
    review: 'cancelamento',
    label: 'Nota cancelada.',
  },
};

interface InvoiceRow extends Record<string, unknown> {
  id: string;
  kind: InvoiceKind;
  number: string;
  series: string;
  issued_on: string;
  received_on: string;
  competence: string | null;
  contract_id: string;
  contract_number: string;
  supplier_name: string;
  gross_amount: string;
  net_amount: string;
  status: InvoiceStatus;
  allocated_amount: string;
  has_measurements: boolean;
  glosa_amount: string;
  liquidable_amount: string;
  liquidated_amount: string;
  to_liquidate_amount: string;
  payable_amount: string;
  paid_amount: string;
  financial_status: InvoiceFinancialStatus;
}

const SELECT = sql`
  select i.id, i.kind, i.number, i.series, i.issued_on::text as issued_on,
    i.received_on::text as received_on, to_char(i.competence, 'YYYY-MM') as competence,
    i.contract_id, c.number as contract_number, s.name as supplier_name,
    i.gross_amount::text as gross_amount, i.net_amount::text as net_amount, i.status,
    b.allocated_amount::text as allocated_amount, b.has_measurements,
    b.glosa_amount::text as glosa_amount, b.liquidable_amount::text as liquidable_amount,
    b.liquidated_amount::text as liquidated_amount,
    b.to_liquidate_amount::text as to_liquidate_amount,
    b.payable_amount::text as payable_amount, b.paid_amount::text as paid_amount,
    b.financial_status
  from contracts.invoices i
  join contracts.invoice_balances b on b.invoice_id = i.id
  join contracts.contracts c on c.tenant_id = i.tenant_id and c.id = i.contract_id
  join contracts.suppliers s on s.tenant_id = i.tenant_id and s.id = i.supplier_id`;

const toSummary = (r: InvoiceRow): InvoiceSummary => ({
  id: r.id,
  kind: r.kind,
  number: r.number,
  series: r.series,
  issuedOn: r.issued_on,
  receivedOn: r.received_on,
  competence: r.competence,
  contract: { id: r.contract_id, number: r.contract_number, supplierName: r.supplier_name },
  grossAmount: r.gross_amount,
  netAmount: r.net_amount,
  status: r.status,
  balance: {
    allocatedAmount: r.allocated_amount,
    hasMeasurements: r.has_measurements,
    glosaAmount: r.glosa_amount,
    liquidableAmount: r.liquidable_amount,
    liquidatedAmount: r.liquidated_amount,
    toLiquidateAmount: r.to_liquidate_amount,
    payableAmount: r.payable_amount,
    paidAmount: r.paid_amount,
    financialStatus: r.financial_status,
  },
});

const competenceDate = (c: string | null | undefined) =>
  c === undefined ? undefined : c === null ? null : `${c}-01`;

const label = (r: { number: string; series: string }) =>
  r.series ? `${r.number}/${r.series}` : r.number;

/**
 * Notas fiscais e documentos de cobrança (fase 06, entrega 3). O setor financeiro registra e
 * confere; o gestor ou fiscal designado atesta (art. 117 da Lei 14.133/2021). A nota pode ser
 * vinculada a medições atestadas (N:N, com valor alocado); o banco impede alocar mais do que a
 * medição atestou ou do que a nota cobra.
 */
@ApiTags('Financeiro')
@Controller({ version: '1' })
@RequireModule('contracts.finance')
export class InvoicesController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: ContractAccess,
    private readonly timeline: ContractTimeline,
    private readonly idempotency: IdempotencyService,
    private readonly sod: SegregationOfDutiesService,
  ) {}

  @Get('invoices')
  @RequirePermission(FINANCE_READ)
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<{ items: InvoiceSummary[] }> {
    const q = parseQuery(invoiceListQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const v = await this.access.visibility(tx, tenant);
      const where: SQL[] = [sql`c.deleted_at is null`, v.where];
      if (q.contractId) where.push(sql`i.contract_id = ${q.contractId}`);
      if (q.supplierId) where.push(sql`i.supplier_id = ${q.supplierId}`);
      if (q.status) where.push(sql`i.status = ${q.status}`);
      if (q.financialStatus) where.push(sql`b.financial_status = ${q.financialStatus}`);
      if (q.receivedFrom) where.push(sql`i.received_on >= ${q.receivedFrom}`);
      if (q.receivedTo) where.push(sql`i.received_on <= ${q.receivedTo}`);
      if (q.pending === true) {
        where.push(
          sql`i.status in (${sql.join(
            PENDING.map((s) => sql`${s}`),
            sql`, `,
          )})`,
        );
      }
      if (q.q) {
        const like = `%${q.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
        where.push(
          sql`(i.number ilike ${like} or i.access_key ilike ${like} or c.number ilike ${like} or s.name ilike ${like})`,
        );
      }
      const { rows } = await tx.execute<InvoiceRow>(sql`
        ${SELECT}
        where ${sql.join(where, sql` and `)}
        order by i.received_on desc, i.created_at desc
        limit ${q.limit}`);
      return { items: rows.map(toSummary) };
    });
  }

  @Get('invoices/:id')
  @RequirePermission(FINANCE_READ)
  detail(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<InvoiceDetail> {
    return this.tenantDb.run(tenant, (tx) => this.loadDetail(tx, tenant, id));
  }

  /** Registra a nota recebida, com itens e medições vinculadas (opcionais). */
  @Post('contracts/:id/invoices')
  @RequirePermission(CREATE)
  create(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) contractId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() raw: unknown,
  ): Promise<FinanceWriteResult> {
    const body = parseBody(invoiceCreateSchema, raw);
    return this.tenantDb.run(tenant, (tx) =>
      this.idempotency.run(tx, tenant, key, `invoice:${contractId}`, body, async () => {
        const contract = await this.access.lockForWrite(tx, tenant, contractId, CREATE);
        if (!BILLABLE.includes(contract.status)) {
          throw new ProblemException(
            'invalidState',
            'Nota fiscal é registrada em contrato em execução, suspenso ou encerrado.',
          );
        }
        await this.assertIssuer(tx, contractId, body.issuerTaxId, body.issuerMismatchReason);
        await this.assertFile(tx, body.fileId);
        const id = await financeGuard(
          (async () => {
            const { rows } = await tx.execute<{ id: string }>(sql`
              insert into contracts.invoices
                (tenant_id, contract_id, supplier_id, kind, number, series, access_key,
                 issuer_tax_id, issuer_mismatch_reason, issued_on, received_on, competence,
                 period_start, period_end, gross_amount, discount_amount,
                 reported_withholdings_amount, description, file_id, created_by, updated_by)
              select ${tenant.tenantId}, c.id, c.supplier_id, ${body.kind}, ${body.number},
                ${body.series}, ${body.accessKey ?? null}, ${body.issuerTaxId ?? null},
                ${body.issuerMismatchReason ?? null}, ${body.issuedOn}, ${body.receivedOn},
                ${competenceDate(body.competence) ?? null}, ${body.periodStart ?? null},
                ${body.periodEnd ?? null}, ${body.grossAmount}, ${body.discountAmount},
                ${body.reportedWithholdingsAmount}, ${body.description ?? null},
                ${body.fileId ?? null}, ${tenant.userId}, ${tenant.userId}
              from contracts.contracts c where c.id = ${contractId}
              returning id`);
            const newId = rows[0]!.id;
            await this.insertChildren(tx, tenant, newId, contractId, body);
            return newId;
          })(),
        );
        await this.audit.record(tx, tenant, {
          action: 'invoice.created',
          entityType: 'invoice',
          entityId: id,
          after: { contractId, ...body },
        });
        await this.timeline.record(
          tx,
          tenant,
          contractId,
          'invoice_registered',
          `Nota ${label(body)} recebida em ${br(body.receivedOn)} (${brl(body.grossAmount)})`,
          { invoiceId: id },
        );
        return { id, warnings: await this.warnings(tx, id) };
      }),
    );
  }

  /** Corrige a nota enquanto em conferência; itens e medições, quando informados, são trocados. */
  @Patch('invoices/:id')
  @RequirePermission(CREATE)
  update(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<FinanceWriteResult> {
    const body = parseBody(invoiceUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const current = await this.loadForWrite(tx, tenant, id, CREATE);
      if (!OPEN.includes(current.status)) {
        throw new ProblemException(
          'invalidState',
          'A nota só pode ser corrigida enquanto recebida, em conferência ou aguardando correção.',
        );
      }
      if (body.issuerTaxId !== undefined || body.issuerMismatchReason !== undefined) {
        const { rows } = await tx.execute<{ t: string | null; r: string | null }>(sql`
          select issuer_tax_id as t, issuer_mismatch_reason as r
          from contracts.invoices where id = ${id}`);
        await this.assertIssuer(
          tx,
          current.contract_id,
          body.issuerTaxId === undefined ? rows[0]!.t : body.issuerTaxId,
          body.issuerMismatchReason === undefined ? rows[0]!.r : body.issuerMismatchReason,
        );
      }
      await this.assertFile(tx, body.fileId);
      const fields: [string, unknown][] = [
        ['kind', body.kind],
        ['number', body.number],
        ['series', body.series],
        ['access_key', body.accessKey],
        ['issuer_tax_id', body.issuerTaxId],
        ['issuer_mismatch_reason', body.issuerMismatchReason],
        ['issued_on', body.issuedOn],
        ['received_on', body.receivedOn],
        ['competence', competenceDate(body.competence)],
        ['period_start', body.periodStart],
        ['period_end', body.periodEnd],
        ['gross_amount', body.grossAmount],
        ['discount_amount', body.discountAmount],
        ['reported_withholdings_amount', body.reportedWithholdingsAmount],
        ['description', body.description],
        ['file_id', body.fileId],
      ];
      const set = fields
        .filter(([, v]) => v !== undefined)
        .map(([c, v]) => sql`${sql.raw(c)} = ${v as string | null}`);
      if (set.length === 0 && !body.items && !body.measurements) {
        fieldError('number', 'nenhuma alteração informada');
      }
      await financeGuard(
        (async () => {
          if (set.length) {
            await tx.execute(sql`
              update contracts.invoices set ${sql.join(set, sql`, `)},
                updated_by = ${tenant.userId}
              where id = ${id}`);
          }
          if (body.items) {
            await tx.execute(sql`delete from contracts.invoice_items where invoice_id = ${id}`);
          }
          if (body.measurements) {
            await tx.execute(
              sql`delete from contracts.invoice_measurements where invoice_id = ${id}`,
            );
          }
          await this.insertChildren(tx, tenant, id, current.contract_id, {
            items: body.items ?? [],
            measurements: body.measurements ?? [],
          });
          if (!set.length) {
            // Só filhos mudaram: registra a versão nova da nota mesmo assim.
            await tx.execute(sql`
              update contracts.invoices set updated_by = ${tenant.userId} where id = ${id}`);
          }
        })(),
      );
      await this.audit.record(tx, tenant, {
        action: 'invoice.updated',
        entityType: 'invoice',
        entityId: id,
        after: body,
      });
      return { id, warnings: await this.warnings(tx, id) };
    });
  }

  /** Registro livre da conferência (inconsistência, encaminhamento, observação). */
  @Post('invoices/:id/reviews')
  @RequirePermission(CREATE)
  review(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<FinanceWriteResult> {
    const body = parseBody(invoiceReviewSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const current = await this.loadForWrite(tx, tenant, id, CREATE);
      const reviewId = await this.insertReview(
        tx,
        tenant,
        id,
        current.contract_id,
        body.kind,
        body.notes,
      );
      return { id: reviewId, warnings: [] };
    });
  }

  /** Passos da conferência praticados pelo setor financeiro. */
  @Post('invoices/:id/actions')
  @RequirePermission(CREATE)
  act(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<FinanceWriteResult> {
    const body = parseBody(invoiceActionSchema, raw);
    const step = ACTIONS[body.action];
    return this.tenantDb.run(tenant, async (tx) => {
      const current = await this.loadForWrite(tx, tenant, id, CREATE);
      if (!step.from.includes(current.status)) {
        throw new ProblemException(
          'invalidState',
          `A nota está "${current.status}" e não aceita este passo.`,
        );
      }
      const warnings = body.action === 'enviar_atesto' ? await this.warnings(tx, id) : [];
      const reason = body.notes ?? null;
      await financeGuard(
        tx.execute(sql`
          update contracts.invoices
          set status = ${step.to},
            status_reason = ${['rejeitada', 'cancelada', 'aguardando_correcao'].includes(step.to) ? reason : null},
            updated_by = ${tenant.userId}
          where id = ${id}`),
      );
      await this.insertReview(
        tx,
        tenant,
        id,
        current.contract_id,
        step.review,
        reason ? `${step.label} ${reason}` : step.label,
      );
      await this.audit.record(tx, tenant, {
        action: `invoice.${body.action}`,
        entityType: 'invoice',
        entityId: id,
        before: { status: current.status },
        after: { status: step.to },
        reason: reason ?? undefined,
      });
      if (step.to === 'rejeitada' || step.to === 'cancelada') {
        await this.timeline.record(
          tx,
          tenant,
          current.contract_id,
          'invoice_rejected',
          `Nota ${label(current)} ${step.to === 'rejeitada' ? 'rejeitada' : 'cancelada'}: ${reason}`,
          { invoiceId: id },
        );
      }
      return { id, warnings };
    });
  }

  /**
   * Atesto pelo gestor ou fiscal designado. Com medições, o valor atestado é a soma alocada; sem
   * medição, o informado (ou bruto menos descontos). Quem registrou a nota não atesta.
   */
  @Post('invoices/:id/attest')
  @RequirePermission(ATTEST)
  attest(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<FinanceWriteResult> {
    const body = parseBody(invoiceAttestSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const current = await this.loadVisible(tx, tenant, id);
      await this.access.lockForInspection(tx, tenant, current.contract_id, ATTEST);
      await tx.execute(sql`select 1 from contracts.invoices where id = ${id} for update`);
      const { rows } = await tx.execute<{
        status: InvoiceStatus;
        created_by: string | null;
        cap: string;
        allocated: string;
        links: number;
      }>(sql`
        select i.status, i.created_by, (i.gross_amount - i.discount_amount)::text as cap,
          coalesce(sum(l.amount), 0)::numeric(18, 2)::text as allocated,
          count(l.id)::int as links
        from contracts.invoices i
        left join contracts.invoice_measurements l on l.invoice_id = i.id
        where i.id = ${id}
        group by i.id`);
      const r = rows[0]!;
      if (r.status !== 'aguardando_atesto') {
        throw new ProblemException('invalidState', 'A nota não está aguardando atesto.');
      }
      if (r.created_by) {
        await this.sod.assertDifferentUsers(tx, 'request_vs_approve', tenant.userId, r.created_by);
      }

      if (body.decision === 'devolver') {
        await financeGuard(
          tx.execute(sql`
            update contracts.invoices
            set status = 'aguardando_correcao', status_reason = ${body.opinion},
              updated_by = ${tenant.userId}
            where id = ${id}`),
        );
        await this.insertReview(tx, tenant, id, current.contract_id, 'devolucao', body.opinion);
        await this.audit.record(tx, tenant, {
          action: 'invoice.returned',
          entityType: 'invoice',
          entityId: id,
          before: { status: r.status },
          after: { status: 'aguardando_correcao' },
          reason: body.opinion,
        });
        return { id, warnings: [] };
      }

      if (
        r.links > 0 &&
        body.attestedAmount &&
        !(await this.sameAmount(tx, body.attestedAmount, r.allocated))
      ) {
        fieldError(
          'attestedAmount',
          `nota com medições: o valor atestado é a soma alocada (${brl(r.allocated)})`,
        );
      }
      const amount = r.links > 0 ? r.allocated : (body.attestedAmount ?? r.cap);
      await financeGuard(
        tx.execute(sql`
          update contracts.invoices
          set status = 'atestada', attested_amount = ${amount}, attest_opinion = ${body.opinion},
            attested_at = now(), attested_by = ${tenant.userId}, updated_by = ${tenant.userId}
          where id = ${id}`),
      );
      await this.insertReview(tx, tenant, id, current.contract_id, 'atesto', body.opinion);
      await this.audit.record(tx, tenant, {
        action: 'invoice.attested',
        entityType: 'invoice',
        entityId: id,
        before: { status: r.status },
        after: { status: 'atestada', attestedAmount: amount },
        reason: body.opinion,
      });
      await this.timeline.record(
        tx,
        tenant,
        current.contract_id,
        'invoice_attested',
        `Nota ${label(current)} atestada (${brl(amount)})`,
        { invoiceId: id },
      );
      const warnings = (await this.sameAmount(tx, amount, r.cap))
        ? []
        : [`O valor atestado (${brl(amount)}) é menor que o cobrado (${brl(r.cap)}).`];
      return { id, warnings };
    });
  }

  // -----------------------------------------------------------------------------------------

  private async insertChildren(
    tx: Transaction,
    tenant: TenantRequestContext,
    invoiceId: string,
    contractId: string,
    body: {
      items: {
        contractItemId?: string | null;
        description: string;
        quantity: string;
        unitPrice: string;
      }[];
      measurements: { measurementId: string; amount: string }[];
    },
  ) {
    if (body.items.some((i) => i.contractItemId)) {
      const { rows } = await tx.execute<{ id: string }>(sql`
        select id from contracts.contract_items where contract_id = ${contractId}`);
      const found = new Set(rows.map((r) => r.id));
      body.items.forEach((item, i) => {
        if (item.contractItemId && !found.has(item.contractItemId)) {
          fieldError(`items.${i}.contractItemId`, 'item deste contrato não encontrado');
        }
      });
    }
    if (body.measurements.length) {
      const ids = body.measurements.map((m) => m.measurementId);
      if (new Set(ids).size !== ids.length) {
        fieldError('measurements', 'a mesma medição foi informada mais de uma vez');
      }
      const { rows } = await tx.execute<{ id: string; status: string }>(sql`
        select id, status from contracts.contract_measurements where contract_id = ${contractId}`);
      const status = new Map(rows.map((r) => [r.id, r.status]));
      body.measurements.forEach((m, i) => {
        const s = status.get(m.measurementId);
        if (!s)
          fieldError(`measurements.${i}.measurementId`, 'medição deste contrato não encontrada');
        if (s !== 'atestada') {
          fieldError(`measurements.${i}.measurementId`, 'só medição atestada pode ser vinculada');
        }
      });
    }
    for (const item of body.items) {
      await tx.execute(sql`
        insert into contracts.invoice_items
          (tenant_id, invoice_id, contract_item_id, description, quantity, unit_price,
           created_by, updated_by)
        values (${tenant.tenantId}, ${invoiceId}, ${item.contractItemId ?? null},
          ${item.description}, ${item.quantity}, ${item.unitPrice}, ${tenant.userId},
          ${tenant.userId})`);
    }
    for (const m of body.measurements) {
      await tx.execute(sql`
        insert into contracts.invoice_measurements
          (tenant_id, invoice_id, measurement_id, contract_id, amount, created_by)
        values (${tenant.tenantId}, ${invoiceId}, ${m.measurementId}, ${contractId}, ${m.amount},
          ${tenant.userId})`);
    }
  }

  private async insertReview(
    tx: Transaction,
    tenant: TenantRequestContext,
    invoiceId: string,
    contractId: string,
    kind: InvoiceReviewKind,
    notes: string,
  ): Promise<string> {
    const { rows } = await tx.execute<{ id: string }>(sql`
      insert into contracts.invoice_reviews (tenant_id, invoice_id, contract_id, kind, notes, created_by)
      values (${tenant.tenantId}, ${invoiceId}, ${contractId}, ${kind}, ${notes}, ${tenant.userId})
      returning id`);
    return rows[0]!.id;
  }

  /** Emitente diferente do fornecedor do contrato exige justificativa (ex.: filial). */
  private async assertIssuer(
    tx: Transaction,
    contractId: string,
    issuerTaxId: string | null | undefined,
    reason: string | null | undefined,
  ) {
    if (!issuerTaxId) return;
    const { rows } = await tx.execute<{ document: string }>(sql`
      select s.document from contracts.contracts c
      join contracts.suppliers s on s.tenant_id = c.tenant_id and s.id = c.supplier_id
      where c.id = ${contractId}`);
    const supplierDoc = (rows[0]?.document ?? '').replace(/\D/g, '');
    if (supplierDoc !== issuerTaxId && !reason) {
      fieldError(
        'issuerMismatchReason',
        'o emitente não é o fornecedor do contrato: justifique (ex.: nota emitida por filial)',
      );
    }
  }

  private async assertFile(tx: Transaction, fileId: string | null | undefined) {
    if (!fileId) return;
    const { rows } = await tx.execute(sql`select 1 from core.files where id = ${fileId}`);
    if (!rows[0]) fieldError('fileId', 'arquivo não encontrado');
  }

  /** Avisos de conferência: medição não alocada por inteiro e itens que não fecham com o bruto. */
  private async warnings(tx: Transaction, id: string): Promise<string[]> {
    const { rows } = await tx.execute<{
      cap: string;
      allocated: string;
      links: number;
      items_total: string | null;
      gross: string;
      allocation_differs: boolean;
      items_differ: boolean;
    }>(sql`
      select (i.gross_amount - i.discount_amount)::text as cap, i.gross_amount::text as gross,
        (select coalesce(sum(amount), 0)::text from contracts.invoice_measurements
          where invoice_id = i.id) as allocated,
        (select count(*)::int from contracts.invoice_measurements where invoice_id = i.id) as links,
        (select sum(amount)::text from contracts.invoice_items where invoice_id = i.id) as items_total,
        (select coalesce(sum(amount), 0) from contracts.invoice_measurements
          where invoice_id = i.id) <> i.gross_amount - i.discount_amount as allocation_differs,
        coalesce((select sum(amount) from contracts.invoice_items where invoice_id = i.id)
          <> i.gross_amount, false) as items_differ
      from contracts.invoices i where i.id = ${id}`);
    const r = rows[0]!;
    const out: string[] = [];
    if (r.links > 0 && r.allocation_differs) {
      out.push(
        `A soma alocada às medições (${brl(r.allocated)}) difere do valor da nota menos descontos (${brl(r.cap)}); o atesto valerá a soma alocada.`,
      );
    }
    if (r.items_total !== null && r.items_differ) {
      out.push(`A soma dos itens (${brl(r.items_total)}) difere do valor bruto (${brl(r.gross)}).`);
    }
    return out;
  }

  /** Compara valores decimais no banco (sem passar dinheiro por Number). */
  private async sameAmount(tx: Transaction, a: string, b: string): Promise<boolean> {
    const { rows } = await tx.execute<{ same: boolean }>(
      sql`select ${a}::numeric = ${b}::numeric as same`,
    );
    return rows[0]!.same;
  }

  private async loadVisible(tx: Transaction, tenant: TenantRequestContext, id: string) {
    const v = await this.access.visibility(tx, tenant);
    const { rows } = await tx.execute<InvoiceRow>(sql`
      ${SELECT}
      where i.id = ${id} and c.deleted_at is null and ${v.where}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Nota fiscal não encontrada.');
    return rows[0];
  }

  private async loadForWrite(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
    permission: string,
  ) {
    const r = await this.loadVisible(tx, tenant, id);
    await this.access.lockForWrite(tx, tenant, r.contract_id, permission);
    await tx.execute(sql`select 1 from contracts.invoices where id = ${id} for update`);
    return this.loadVisible(tx, tenant, id);
  }

  private async loadDetail(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<InvoiceDetail> {
    const r = await this.loadVisible(tx, tenant, id);
    const { rows } = await tx.execute<{
      access_key: string | null;
      issuer_tax_id: string | null;
      issuer_mismatch_reason: string | null;
      supplier_document: string;
      period_start: string | null;
      period_end: string | null;
      discount_amount: string;
      reported_withholdings_amount: string;
      description: string | null;
      file_id: string | null;
      status_reason: string | null;
      attested_amount: string | null;
      attest_opinion: string | null;
      attested_at: Date | null;
      attested_by_name: string | null;
      created_by_name: string | null;
      version: number;
    }>(sql`
      select i.access_key, i.issuer_tax_id, i.issuer_mismatch_reason,
        s.document as supplier_document, i.period_start::text as period_start,
        i.period_end::text as period_end, i.discount_amount::text as discount_amount,
        i.reported_withholdings_amount::text as reported_withholdings_amount, i.description,
        i.file_id, i.status_reason, i.attested_amount::text as attested_amount, i.attest_opinion,
        i.attested_at, ua.full_name as attested_by_name, uc.full_name as created_by_name,
        i.version
      from contracts.invoices i
      join contracts.suppliers s on s.tenant_id = i.tenant_id and s.id = i.supplier_id
      left join core.users ua on ua.id = i.attested_by
      left join core.users uc on uc.id = i.created_by
      where i.id = ${id}`);
    const d = rows[0]!;
    const { rows: items } = await tx.execute<{
      id: string;
      contract_item_id: string | null;
      contract_item_description: string | null;
      description: string;
      quantity: string;
      unit_price: string;
      amount: string;
    }>(sql`
      select ii.id, ii.contract_item_id, ci.description as contract_item_description,
        ii.description, ii.quantity::text as quantity, ii.unit_price::text as unit_price,
        ii.amount::text as amount
      from contracts.invoice_items ii
      left join contracts.contract_items ci
        on ci.tenant_id = ii.tenant_id and ci.id = ii.contract_item_id
      where ii.invoice_id = ${id}
      order by ii.created_at, ii.id`);
    const { rows: measurements } = await tx.execute<{
      id: string;
      measurement_id: string;
      number: number;
      year: number;
      period_start: string;
      period_end: string;
      amount: string;
    }>(sql`
      select l.id, l.measurement_id, m.number, m.year, m.period_start::text as period_start,
        m.period_end::text as period_end, l.amount::text as amount
      from contracts.invoice_measurements l
      join contracts.contract_measurements m
        on m.tenant_id = l.tenant_id and m.id = l.measurement_id
      where l.invoice_id = ${id}
      order by m.year, m.number`);
    const { rows: reviews } = await tx.execute<{
      id: string;
      kind: InvoiceReviewKind;
      notes: string;
      created_by_name: string | null;
      created_at: Date;
    }>(sql`
      select rv.id, rv.kind, rv.notes, us.full_name as created_by_name, rv.created_at
      from contracts.invoice_reviews rv
      left join core.users us on us.id = rv.created_by
      where rv.invoice_id = ${id}
      order by rv.created_at, rv.id`);
    return {
      ...toSummary(r),
      accessKey: d.access_key,
      issuerTaxId: d.issuer_tax_id,
      issuerMismatchReason: d.issuer_mismatch_reason,
      supplierDocument: d.supplier_document,
      periodStart: d.period_start,
      periodEnd: d.period_end,
      discountAmount: d.discount_amount,
      reportedWithholdingsAmount: d.reported_withholdings_amount,
      description: d.description,
      fileId: d.file_id,
      statusReason: d.status_reason,
      attestedAmount: d.attested_amount,
      attestOpinion: d.attest_opinion,
      attestedAt: iso(d.attested_at),
      attestedBy: d.attested_by_name,
      createdBy: d.created_by_name,
      version: d.version,
      items: items.map((i) => ({
        id: i.id,
        contractItemId: i.contract_item_id,
        contractItemDescription: i.contract_item_description,
        description: i.description,
        quantity: i.quantity,
        unitPrice: i.unit_price,
        amount: i.amount,
      })),
      measurements: measurements.map((m) => ({
        id: m.id,
        measurementId: m.measurement_id,
        number: m.number,
        year: m.year,
        periodStart: m.period_start,
        periodEnd: m.period_end,
        amount: m.amount,
      })),
      reviews: reviews.map((rv) => ({
        id: rv.id,
        kind: rv.kind,
        notes: rv.notes,
        createdBy: rv.created_by_name,
        createdAt: iso(rv.created_at)!,
      })),
      myDesignationRoles: await this.access.designationRoles(tx, tenant, r.contract_id),
      history: await recordHistory(tx, [id]),
      disclaimer: FINANCE_DISCLAIMER,
    };
  }
}
