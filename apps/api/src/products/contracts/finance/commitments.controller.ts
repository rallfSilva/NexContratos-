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
  commitmentCreateSchema,
  commitmentListQuerySchema,
  commitmentMovementSchema,
  commitmentUpdateSchema,
  type CommitmentBalanceStatus,
  type CommitmentDetail,
  type CommitmentKind,
  type CommitmentMovementKind,
  type CommitmentSummary,
  type FinanceWriteResult,
  type RpStatus,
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
import { ContractAccess, type LockedContract } from '../contract-access.service';
import { ContractTimeline } from '../contract-timeline.service';
import { IdempotencyService } from '../inspection/idempotency.service';
import { iso, recordHistory } from '../inspection/record-history';
import { FINANCE_READ, br, brl, financeGuard } from './shared';

const CREATE = 'contracts:commitment:create';
const MOVE = 'contracts:commitment:move';

/** Contratos que recebem empenho: em execução, suspensos ou encerrados (restos a pagar). */
const COMMITTABLE = ['active', 'suspended', 'closed'];

interface CommitmentRow extends Record<string, unknown> {
  id: string;
  number: string;
  year: number;
  issued_on: string;
  kind: CommitmentKind;
  contract_id: string;
  contract_number: string;
  supplier_name: string;
  organization_id: string;
  organization_name: string;
  managing_unit_id: string | null;
  managing_unit_name: string | null;
  expense_nature: string | null;
  funding_source: string | null;
  rp_status: RpStatus;
  initial_amount: string;
  reinforcements: string;
  annulments: string;
  reversals: string;
  committed_amount: string;
  liquidated_amount: string;
  available_amount: string;
  paid_amount: string;
  balance_status: CommitmentBalanceStatus;
}

const SELECT = sql`
  select e.id, e.number, e.year, e.issued_on::text as issued_on, e.kind, e.contract_id,
    c.number as contract_number, s.name as supplier_name, e.organization_id,
    o.name as organization_name, e.managing_unit_id, u.name as managing_unit_name,
    e.expense_nature, e.funding_source, e.rp_status,
    b.initial_amount::text as initial_amount, b.reinforcements::text as reinforcements,
    b.annulments::text as annulments, b.reversals::text as reversals,
    b.committed_amount::text as committed_amount, b.liquidated_amount::text as liquidated_amount,
    b.available_amount::text as available_amount, b.paid_amount::text as paid_amount,
    b.balance_status
  from contracts.commitments e
  join contracts.commitment_balances b on b.commitment_id = e.id
  join contracts.contracts c on c.tenant_id = e.tenant_id and c.id = e.contract_id
  join contracts.suppliers s on s.tenant_id = e.tenant_id and s.id = e.supplier_id
  join core.organizations o on o.tenant_id = e.tenant_id and o.id = e.organization_id
  left join core.organizational_units u on u.tenant_id = e.tenant_id and u.id = e.managing_unit_id`;

const toSummary = (r: CommitmentRow): CommitmentSummary => ({
  id: r.id,
  number: r.number,
  year: r.year,
  issuedOn: r.issued_on,
  kind: r.kind,
  contract: { id: r.contract_id, number: r.contract_number, supplierName: r.supplier_name },
  organization: { id: r.organization_id, name: r.organization_name },
  managingUnit:
    r.managing_unit_id && r.managing_unit_name
      ? { id: r.managing_unit_id, name: r.managing_unit_name }
      : null,
  expenseNature: r.expense_nature,
  fundingSource: r.funding_source,
  rpStatus: r.rp_status,
  balance: {
    initialAmount: r.initial_amount,
    reinforcements: r.reinforcements,
    annulments: r.annulments,
    reversals: r.reversals,
    committedAmount: r.committed_amount,
    liquidatedAmount: r.liquidated_amount,
    availableAmount: r.available_amount,
    paidAmount: r.paid_amount,
    status: r.balance_status,
  },
});

const yearOf = (date: string) => Number(date.slice(0, 4));

/**
 * Empenhos e movimentos (fase 06, entrega 2). O setor financeiro registra a nota de empenho
 * emitida no sistema contábil e os reforços, anulações e estornos. O valor original, o atual e o
 * saldo vêm dos movimentos (visão `commitment_balances`); nada é apagado.
 */
@ApiTags('Financeiro')
@Controller({ version: '1' })
@RequireModule('contracts.finance')
export class CommitmentsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: ContractAccess,
    private readonly timeline: ContractTimeline,
    private readonly idempotency: IdempotencyService,
  ) {}

  @Get('commitments')
  @RequirePermission(FINANCE_READ)
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<{ items: CommitmentSummary[] }> {
    const q = parseQuery(commitmentListQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const v = await this.access.visibility(tx, tenant);
      const where: SQL[] = [sql`c.deleted_at is null`, v.where];
      if (q.contractId) where.push(sql`e.contract_id = ${q.contractId}`);
      if (q.supplierId) where.push(sql`e.supplier_id = ${q.supplierId}`);
      if (q.organizationId) where.push(sql`e.organization_id = ${q.organizationId}`);
      if (q.year) where.push(sql`e.year = ${q.year}`);
      if (q.status) where.push(sql`b.balance_status = ${q.status}`);
      if (q.rpStatus) where.push(sql`e.rp_status = ${q.rpStatus}`);
      if (q.q) {
        const like = `%${q.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
        where.push(sql`(e.number ilike ${like} or c.number ilike ${like} or s.name ilike ${like})`);
      }
      const { rows } = await tx.execute<CommitmentRow>(sql`
        ${SELECT}
        where ${sql.join(where, sql` and `)}
        order by e.year desc, e.issued_on desc, e.number desc
        limit ${q.limit}`);
      return { items: rows.map(toSummary) };
    });
  }

  @Get('commitments/:id')
  @RequirePermission(FINANCE_READ)
  detail(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CommitmentDetail> {
    return this.tenantDb.run(tenant, (tx) => this.loadDetail(tx, tenant, id));
  }

  /** Registra a nota de empenho com o valor inicial (primeiro movimento). */
  @Post('contracts/:id/commitments')
  @RequirePermission(CREATE)
  create(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) contractId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() raw: unknown,
  ): Promise<FinanceWriteResult> {
    const body = parseBody(commitmentCreateSchema, raw);
    return this.tenantDb.run(tenant, (tx) =>
      this.idempotency.run(tx, tenant, key, `commitment:${contractId}`, body, async () => {
        const contract = await this.access.lockForWrite(tx, tenant, contractId, CREATE);
        if (!COMMITTABLE.includes(contract.status)) {
          throw new ProblemException(
            'invalidState',
            'Empenho é registrado em contrato em execução, suspenso ou encerrado.',
          );
        }
        const organizationId = body.organizationId ?? contract.organization_id;
        await this.assertReferences(tx, contractId, {
          organizationId,
          managingUnitId: body.managingUnitId,
          documentId: body.documentId,
        });
        if (body.items.length) await this.assertItems(tx, contractId, body.items);
        const warnings = await this.checkContractValue(tx, contract, body.initialAmount);
        const id = await financeGuard(
          (async () => {
            const { rows } = await tx.execute<{ id: string }>(sql`
              insert into contracts.commitments
                (tenant_id, contract_id, organization_id, managing_unit_id, supplier_id, number,
                 year, issued_on, kind, process_number, budget_unit, program_work, expense_nature,
                 funding_source, allocation_code, description, document_id, created_by, updated_by)
              select ${tenant.tenantId}, c.id, ${organizationId}, ${body.managingUnitId ?? null},
                c.supplier_id, ${body.number}, ${yearOf(body.issuedOn)}, ${body.issuedOn},
                ${body.kind}, ${body.processNumber ?? null}, ${body.budgetUnit ?? null},
                ${body.programWork ?? null}, ${body.expenseNature ?? null},
                ${body.fundingSource ?? null}, ${body.allocationCode ?? null},
                ${body.description ?? null}, ${body.documentId ?? null}, ${tenant.userId},
                ${tenant.userId}
              from contracts.contracts c where c.id = ${contractId}
              returning id`);
            const newId = rows[0]!.id;
            await tx.execute(sql`
              insert into contracts.commitment_movements
                (tenant_id, commitment_id, contract_id, kind, document_number, moved_on, amount,
                 document_id, created_by)
              values (${tenant.tenantId}, ${newId}, ${contractId}, 'inicial',
                ${body.documentNumber ?? body.number}, ${body.issuedOn}, ${body.initialAmount},
                ${body.documentId ?? null}, ${tenant.userId})`);
            for (const item of body.items) {
              await tx.execute(sql`
                insert into contracts.commitment_items
                  (tenant_id, commitment_id, contract_item_id, amount, created_by)
                values (${tenant.tenantId}, ${newId}, ${item.contractItemId}, ${item.amount},
                  ${tenant.userId})`);
            }
            return newId;
          })(),
        );
        await this.audit.record(tx, tenant, {
          action: 'commitment.created',
          entityType: 'commitment',
          entityId: id,
          after: { contractId, ...body },
        });
        await this.timeline.record(
          tx,
          tenant,
          contractId,
          'commitment_registered',
          `Empenho ${body.number}/${yearOf(body.issuedOn)} registrado (${brl(body.initialAmount)}, emitido em ${br(body.issuedOn)})`,
          { commitmentId: id },
        );
        return { id, warnings };
      }),
    );
  }

  /** Corrige dados cadastrais e restos a pagar, sempre com motivo (o valor muda só por movimento). */
  @Patch('commitments/:id')
  @RequirePermission(CREATE)
  update(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<FinanceWriteResult> {
    const body = parseBody(commitmentUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const current = await this.loadForWrite(tx, tenant, id, CREATE);
      await this.assertReferences(tx, current.contract_id, {
        organizationId: body.organizationId,
        managingUnitId: body.managingUnitId,
        documentId: body.documentId,
      });
      const fields: [string, unknown][] = [
        ['number', body.number],
        ['issued_on', body.issuedOn],
        ['year', body.issuedOn ? yearOf(body.issuedOn) : undefined],
        ['kind', body.kind],
        ['organization_id', body.organizationId],
        ['managing_unit_id', body.managingUnitId],
        ['process_number', body.processNumber],
        ['budget_unit', body.budgetUnit],
        ['program_work', body.programWork],
        ['expense_nature', body.expenseNature],
        ['funding_source', body.fundingSource],
        ['allocation_code', body.allocationCode],
        ['description', body.description],
        ['document_id', body.documentId],
        ['rp_status', body.rpStatus],
        ['rp_inscribed_on', body.rpStatus === 'nao_inscrito' ? null : body.rpInscribedOn],
        ['rp_document', body.rpStatus === 'nao_inscrito' ? null : body.rpDocument],
      ];
      const set = fields
        .filter(([, v]) => v !== undefined)
        .map(([c, v]) => sql`${sql.raw(c)} = ${v as string | number | null}`);
      if (set.length === 0) fieldError('number', 'nenhuma alteração informada');
      await financeGuard(
        tx.execute(sql`
          update contracts.commitments set ${sql.join(set, sql`, `)},
            status_reason = ${body.reason}, updated_by = ${tenant.userId}
          where id = ${id}`),
      );
      await this.audit.record(tx, tenant, {
        action: 'commitment.updated',
        entityType: 'commitment',
        entityId: id,
        after: body,
        reason: body.reason,
      });
      return { id, warnings: [] };
    });
  }

  /** Reforço, anulação parcial ou total e estorno de movimento lançado por engano. */
  @Post('commitments/:id/movements')
  @RequirePermission(MOVE)
  move(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() raw: unknown,
  ): Promise<FinanceWriteResult> {
    const body = parseBody(commitmentMovementSchema, raw);
    return this.tenantDb.run(tenant, (tx) =>
      this.idempotency.run(tx, tenant, key, `commitment-movement:${id}`, body, async () => {
        const c = await this.loadForWrite(tx, tenant, id, MOVE);
        if (body.documentId) {
          await this.assertReferences(tx, c.contract_id, { documentId: body.documentId });
        }
        let amount: string;
        if (body.kind === 'reforco') {
          amount = body.amount!;
        } else if (body.kind === 'anulacao_parcial') {
          amount = `-${body.amount!}`;
        } else if (body.kind === 'anulacao_total') {
          if (c.available_amount === '0.00') {
            throw new ProblemException('invalidState', 'O empenho não tem saldo para anular.');
          }
          amount = `-${c.available_amount}`;
        } else {
          const { rows } = await tx.execute<{ amount: string; kind: CommitmentMovementKind }>(sql`
            select amount::text as amount, kind from contracts.commitment_movements
            where id = ${body.reversesMovementId!} and commitment_id = ${id}`);
          const reversed = rows[0];
          if (!reversed) fieldError('reversesMovementId', 'movimento deste empenho não encontrado');
          if (!['reforco', 'anulacao_parcial', 'anulacao_total'].includes(reversed.kind)) {
            fieldError('reversesMovementId', 'só reforço ou anulação podem ser estornados');
          }
          amount = reversed.amount.startsWith('-')
            ? reversed.amount.slice(1)
            : `-${reversed.amount}`;
        }
        const warnings = amount.startsWith('-')
          ? []
          : await this.checkContractValue(
              tx,
              await this.contractOf(tx, tenant, c.contract_id),
              amount,
            );
        const { rows } = await financeGuard(
          tx.execute<{ id: string }>(sql`
            insert into contracts.commitment_movements
              (tenant_id, commitment_id, contract_id, kind, document_number, moved_on, amount,
               reverses_movement_id, justification, document_id, created_by)
            values (${tenant.tenantId}, ${id}, ${c.contract_id}, ${body.kind},
              ${body.documentNumber ?? null}, ${body.movedOn}, ${amount},
              ${body.reversesMovementId ?? null}, ${body.justification},
              ${body.documentId ?? null}, ${tenant.userId})
            returning id`),
        );
        const movementId = rows[0]!.id;
        await this.audit.record(tx, tenant, {
          action: 'commitment.moved',
          entityType: 'commitment',
          entityId: id,
          after: { movementId, kind: body.kind, amount, movedOn: body.movedOn },
          reason: body.justification,
        });
        const kindLabel: Record<string, string> = {
          reforco: 'Reforço',
          anulacao_parcial: 'Anulação parcial',
          anulacao_total: 'Anulação total',
          estorno: 'Estorno de movimento',
        };
        await this.timeline.record(
          tx,
          tenant,
          c.contract_id,
          'commitment_moved',
          `${kindLabel[body.kind]} do empenho ${c.number}/${c.year}: ${brl(amount)}`,
          { commitmentId: id, movementId },
        );
        return { id: movementId, warnings };
      }),
    );
  }

  // -----------------------------------------------------------------------------------------

  /**
   * Empenhado acima do valor atualizado do contrato. Quando a nota de empenho é o próprio
   * instrumento (art. 95 da Lei 14.133/2021), recusa; nos demais, avisa (o valor atualizado pode
   * depender de aditivo ainda não lançado).
   */
  private async checkContractValue(
    tx: Transaction,
    contract: LockedContract,
    adding: string,
  ): Promise<string[]> {
    const { rows } = await tx.execute<{
      instrument_type: string;
      exceeds: boolean;
      to_commit: string;
    }>(sql`
      select c.instrument_type, b.to_commit_amount::text as to_commit,
        b.committed_amount + ${adding}::numeric > b.current_value as exceeds
      from contracts.contracts c
      join contracts.contract_financial_balances b on b.contract_id = c.id
      where c.id = ${contract.id}`);
    const r = rows[0];
    if (!r?.exceeds) return [];
    if (r.instrument_type === 'nota_empenho') {
      fieldError(
        'amount',
        `a nota de empenho é o instrumento do contrato: o empenhado não pode passar do valor do contrato (saldo a empenhar ${brl(r.to_commit)})`,
      );
    }
    return [
      `O empenhado passa do valor atualizado do contrato (saldo a empenhar ${brl(r.to_commit)}). Confira se há aditivo ou reajuste a lançar.`,
    ];
  }

  private async contractOf(tx: Transaction, tenant: TenantRequestContext, contractId: string) {
    return this.access.findVisible(tx, tenant, contractId);
  }

  private async assertReferences(
    tx: Transaction,
    contractId: string,
    refs: { organizationId?: string; managingUnitId?: string | null; documentId?: string | null },
  ) {
    if (refs.organizationId) {
      const { rows } = await tx.execute(sql`
        select 1 from core.organizations where id = ${refs.organizationId}`);
      if (!rows[0]) fieldError('organizationId', 'entidade não encontrada');
    }
    if (refs.managingUnitId) {
      const { rows } = await tx.execute(sql`
        select 1 from core.organizational_units where id = ${refs.managingUnitId}`);
      if (!rows[0]) fieldError('managingUnitId', 'unidade gestora não encontrada');
    }
    if (refs.documentId) {
      const { rows } = await tx.execute(sql`
        select 1 from contracts.contract_documents
        where id = ${refs.documentId} and contract_id = ${contractId}`);
      if (!rows[0]) fieldError('documentId', 'documento deste contrato não encontrado');
    }
  }

  private async assertItems(
    tx: Transaction,
    contractId: string,
    items: { contractItemId: string }[],
  ) {
    const { rows } = await tx.execute<{ id: string }>(sql`
      select id from contracts.contract_items where contract_id = ${contractId}`);
    const found = new Set(rows.map((r) => r.id));
    items.forEach((item, i) => {
      if (!found.has(item.contractItemId)) {
        fieldError(`items.${i}.contractItemId`, 'item deste contrato não encontrado');
      }
    });
  }

  private async loadVisible(tx: Transaction, tenant: TenantRequestContext, id: string) {
    const v = await this.access.visibility(tx, tenant);
    const { rows } = await tx.execute<CommitmentRow>(sql`
      ${SELECT}
      where e.id = ${id} and c.deleted_at is null and ${v.where}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Empenho não encontrado.');
    return rows[0];
  }

  /** Trava contrato e empenho para escrita (alcance da permissão) e relê os saldos. */
  private async loadForWrite(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
    permission: string,
  ) {
    const e = await this.loadVisible(tx, tenant, id);
    await this.access.lockForWrite(tx, tenant, e.contract_id, permission);
    await tx.execute(sql`select 1 from contracts.commitments where id = ${id} for update`);
    return this.loadVisible(tx, tenant, id);
  }

  private async loadDetail(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<CommitmentDetail> {
    const r = await this.loadVisible(tx, tenant, id);
    const { rows } = await tx.execute<{
      process_number: string | null;
      budget_unit: string | null;
      program_work: string | null;
      allocation_code: string | null;
      description: string | null;
      document_id: string | null;
      rp_inscribed_on: string | null;
      rp_document: string | null;
      version: number;
    }>(sql`
      select process_number, budget_unit, program_work, allocation_code, description, document_id,
        rp_inscribed_on::text as rp_inscribed_on, rp_document, version
      from contracts.commitments where id = ${id}`);
    const d = rows[0]!;
    const { rows: movements } = await tx.execute<{
      id: string;
      kind: CommitmentMovementKind;
      document_number: string | null;
      moved_on: string;
      amount: string;
      reverses_movement_id: string | null;
      reversed_by: string | null;
      justification: string | null;
      document_id: string | null;
      created_by_name: string | null;
      created_at: Date;
    }>(sql`
      select m.id, m.kind, m.document_number, m.moved_on::text as moved_on,
        m.amount::text as amount, m.reverses_movement_id,
        (select r.id from contracts.commitment_movements r where r.reverses_movement_id = m.id)
          as reversed_by,
        m.justification, m.document_id, us.full_name as created_by_name, m.created_at
      from contracts.commitment_movements m
      left join core.users us on us.id = m.created_by
      where m.commitment_id = ${id}
      order by m.moved_on, m.created_at, m.id`);
    const { rows: items } = await tx.execute<{
      id: string;
      contract_item_id: string;
      description: string;
      amount: string;
    }>(sql`
      select ci.id, ci.contract_item_id, i.description, ci.amount::text as amount
      from contracts.commitment_items ci
      join contracts.contract_items i on i.tenant_id = ci.tenant_id and i.id = ci.contract_item_id
      where ci.commitment_id = ${id}
      order by i.position`);
    return {
      ...toSummary(r),
      processNumber: d.process_number,
      budgetUnit: d.budget_unit,
      programWork: d.program_work,
      allocationCode: d.allocation_code,
      description: d.description,
      documentId: d.document_id,
      rpInscribedOn: d.rp_inscribed_on,
      rpDocument: d.rp_document,
      version: d.version,
      movements: movements.map((m) => ({
        id: m.id,
        kind: m.kind,
        documentNumber: m.document_number,
        movedOn: m.moved_on,
        amount: m.amount,
        reversesMovementId: m.reverses_movement_id,
        reversedBy: m.reversed_by,
        justification: m.justification,
        documentId: m.document_id,
        createdBy: m.created_by_name,
        createdAt: iso(m.created_at)!,
      })),
      items: items.map((i) => ({
        id: i.id,
        contractItemId: i.contract_item_id,
        description: i.description,
        amount: i.amount,
      })),
      history: await recordHistory(tx, [id]),
      disclaimer: FINANCE_DISCLAIMER,
    };
  }
}
