import { ApiTags } from '@nestjs/swagger';
import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import {
  FINANCE_DISCLAIMER,
  glosaActionSchema,
  glosaCreateSchema,
  glosaListQuerySchema,
  type FinanceWriteResult,
  type GlosaAction,
  type GlosaDetail,
  type GlosaStatus,
  type GlosaSummary,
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
import { iso, recordHistory } from '../inspection/record-history';
import { FINANCE_READ, brl, financeGuard } from './shared';

const PROPOSE = 'contracts:glosa:propose';
const DECIDE = 'contracts:glosa:decide';

/** Passo da glosa: situações de origem e destino. */
const STEPS: Record<GlosaAction, { from: GlosaStatus[]; to: GlosaStatus }> = {
  analisar: { from: ['proposta'], to: 'em_analise' },
  efetivar: { from: ['em_analise'], to: 'efetivada' },
  indeferir: { from: ['em_analise'], to: 'indeferida' },
  contestar: { from: ['efetivada'], to: 'contestada' },
  manter: { from: ['contestada'], to: 'mantida' },
  reverter: { from: ['efetivada', 'contestada', 'mantida'], to: 'revertida' },
  cancelar: { from: ['proposta', 'em_analise'], to: 'cancelada' },
};

interface GlosaRow extends Record<string, unknown> {
  id: string;
  number: number;
  year: number;
  status: GlosaStatus;
  contract_id: string;
  contract_number: string;
  supplier_name: string;
  measurement_id: string | null;
  measurement_number: number | null;
  measurement_year: number | null;
  invoice_id: string | null;
  invoice_number: string | null;
  invoice_series: string | null;
  amount: string;
  reversal_amount: string | null;
  effective_amount: string;
  reason: string;
  created_at: Date;
  created_by: string | null;
}

const SELECT = sql`
  select g.id, g.number, g.year, g.status, g.contract_id, c.number as contract_number,
    s.name as supplier_name, g.measurement_id, m.number as measurement_number,
    m.year as measurement_year, g.invoice_id, i.number as invoice_number,
    i.series as invoice_series, g.amount::text as amount,
    g.reversal_amount::text as reversal_amount, g.effective_amount::text as effective_amount,
    g.reason, g.created_at, g.created_by
  from contracts.glosas g
  join contracts.contracts c on c.tenant_id = g.tenant_id and c.id = g.contract_id
  join contracts.suppliers s on s.tenant_id = c.tenant_id and s.id = c.supplier_id
  left join contracts.contract_measurements m
    on m.tenant_id = g.tenant_id and m.id = g.measurement_id
  left join contracts.invoices i on i.tenant_id = g.tenant_id and i.id = g.invoice_id`;

const toSummary = (r: GlosaRow): GlosaSummary => ({
  id: r.id,
  number: r.number,
  year: r.year,
  status: r.status,
  contract: { id: r.contract_id, number: r.contract_number, supplierName: r.supplier_name },
  measurement:
    r.measurement_id && r.measurement_number !== null && r.measurement_year !== null
      ? { id: r.measurement_id, number: r.measurement_number, year: r.measurement_year }
      : null,
  invoice:
    r.invoice_id && r.invoice_number !== null
      ? { id: r.invoice_id, number: r.invoice_number, series: r.invoice_series ?? '' }
      : null,
  amount: r.amount,
  reversalAmount: r.reversal_amount,
  effectiveAmount: r.effective_amount,
  reason: r.reason,
  createdAt: iso(r.created_at)!,
});

/**
 * Glosas (fase 06, entrega 4). Gestor ou fiscal designado propõe; gestor designado ou autoridade
 * competente analisa e decide, com fundamentação. A glosa efetivada reduz o liquidável da nota ou
 * o alocável da medição (decisão D3); a contestação e a reversão ficam registradas.
 */
@ApiTags('Financeiro')
@Controller({ version: '1' })
@RequireModule('contracts.finance')
export class GlosasController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: ContractAccess,
    private readonly timeline: ContractTimeline,
    private readonly sod: SegregationOfDutiesService,
  ) {}

  @Get('glosas')
  @RequirePermission(FINANCE_READ)
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<{ items: GlosaSummary[] }> {
    const q = parseQuery(glosaListQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const v = await this.access.visibility(tx, tenant);
      const where: SQL[] = [sql`c.deleted_at is null`, v.where];
      if (q.contractId) where.push(sql`g.contract_id = ${q.contractId}`);
      if (q.invoiceId) where.push(sql`g.invoice_id = ${q.invoiceId}`);
      if (q.measurementId) where.push(sql`g.measurement_id = ${q.measurementId}`);
      if (q.status) where.push(sql`g.status = ${q.status}`);
      const { rows } = await tx.execute<GlosaRow>(sql`
        ${SELECT}
        where ${sql.join(where, sql` and `)}
        order by g.year desc, g.number desc
        limit ${q.limit}`);
      return { items: rows.map(toSummary) };
    });
  }

  @Get('glosas/:id')
  @RequirePermission(FINANCE_READ)
  detail(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<GlosaDetail> {
    return this.tenantDb.run(tenant, (tx) => this.loadDetail(tx, tenant, id));
  }

  @Post('contracts/:id/glosas')
  @RequirePermission(PROPOSE)
  propose(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) contractId: string,
    @Body() raw: unknown,
  ): Promise<FinanceWriteResult> {
    const body = parseBody(glosaCreateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      await this.access.lockForInspection(tx, tenant, contractId, PROPOSE);
      await this.assertReferences(tx, contractId, body);
      const { rows } = await financeGuard(
        tx.execute<{ id: string; number: number; year: number }>(sql`
          insert into contracts.glosas
            (tenant_id, contract_id, contract_item_id, measurement_id, invoice_id, occurrence_id,
             reason, legal_basis, amount, file_id, created_by, updated_by)
          values (${tenant.tenantId}, ${contractId}, ${body.contractItemId ?? null},
            ${body.measurementId ?? null}, ${body.invoiceId ?? null}, ${body.occurrenceId ?? null},
            ${body.reason}, ${body.legalBasis ?? null}, ${body.amount}, ${body.fileId ?? null},
            ${tenant.userId}, ${tenant.userId})
          returning id, number, year`),
      );
      const g = rows[0]!;
      await this.audit.record(tx, tenant, {
        action: 'glosa.proposed',
        entityType: 'glosa',
        entityId: g.id,
        after: { contractId, ...body },
      });
      await this.timeline.record(
        tx,
        tenant,
        contractId,
        'glosa_proposed',
        `Glosa ${g.number}/${g.year} proposta (${brl(body.amount)})`,
        { glosaId: g.id },
      );
      return { id: g.id, warnings: [] };
    });
  }

  /**
   * Análise, decisão, contestação, manutenção, reversão e cancelamento. Cancelar a própria
   * proposta exige só a permissão de propor; os demais passos, a de decidir. Quem propôs não
   * decide (segregação `request_vs_approve`).
   */
  @Post('glosas/:id/actions')
  @RequirePermission(FINANCE_READ)
  act(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<FinanceWriteResult> {
    const body = parseBody(glosaActionSchema, raw);
    const step = STEPS[body.action];
    return this.tenantDb.run(tenant, async (tx) => {
      const g = await this.loadVisible(tx, tenant, id);
      const ownProposal = g.created_by === tenant.userId;
      const permission = body.action === 'cancelar' && ownProposal ? PROPOSE : DECIDE;
      await this.lockToAct(tx, tenant, g.contract_id, permission);
      await tx.execute(sql`select 1 from contracts.glosas where id = ${id} for update`);
      const current = await this.loadVisible(tx, tenant, id);
      if (!step.from.includes(current.status)) {
        throw new ProblemException(
          'invalidState',
          `A glosa está "${current.status}" e não aceita este passo.`,
        );
      }
      if ((body.action === 'efetivar' || body.action === 'indeferir') && current.created_by) {
        await this.sod.assertDifferentUsers(
          tx,
          'request_vs_approve',
          tenant.userId,
          current.created_by,
        );
      }
      let set: SQL;
      let reversal: string | null = null;
      switch (body.action) {
        case 'analisar':
          set = sql`analysis_notes = ${body.notes}, analyzed_at = now(),
            analyzed_by = ${tenant.userId}`;
          break;
        case 'efetivar':
        case 'indeferir':
        case 'manter':
          if (body.action === 'efetivar' && body.communicationId) {
            await this.assertCommunication(tx, current.contract_id, body.communicationId);
          }
          set = sql`decision_notes = ${body.notes}, decided_at = now(),
            decided_by = ${tenant.userId}${
              body.action === 'efetivar' && body.communicationId
                ? sql`, communication_id = ${body.communicationId}`
                : sql``
            }`;
          break;
        case 'contestar':
          set = sql`contest_notes = ${body.notes}, contested_at = now()`;
          break;
        case 'reverter':
          reversal = body.reversalAmount ?? current.amount;
          set = sql`reversal_amount = ${reversal}, reversal_reason = ${body.notes},
            reversed_at = now(), reversed_by = ${tenant.userId}`;
          break;
        case 'cancelar':
          set = sql`status_reason = ${body.notes}`;
          break;
      }
      await financeGuard(
        tx.execute(sql`
          update contracts.glosas
          set status = ${step.to}, ${set}, updated_by = ${tenant.userId}
          where id = ${id}`),
      );
      await this.audit.record(tx, tenant, {
        action: `glosa.${body.action}`,
        entityType: 'glosa',
        entityId: id,
        before: { status: current.status },
        after: { status: step.to, ...(reversal ? { reversalAmount: reversal } : {}) },
        reason: body.notes,
      });
      const ref = `Glosa ${current.number}/${current.year}`;
      if (step.to === 'efetivada' || step.to === 'indeferida' || step.to === 'mantida') {
        const verb = { efetivada: 'efetivada', indeferida: 'indeferida', mantida: 'mantida' }[
          step.to
        ];
        await this.timeline.record(
          tx,
          tenant,
          current.contract_id,
          'glosa_decided',
          `${ref} ${verb} (${brl(current.amount)})`,
          { glosaId: id },
        );
      } else if (step.to === 'revertida') {
        await this.timeline.record(
          tx,
          tenant,
          current.contract_id,
          'glosa_reversed',
          `${ref} revertida (${brl(reversal!)})`,
          { glosaId: id },
        );
      }
      return { id, warnings: [] };
    });
  }

  // -----------------------------------------------------------------------------------------

  /**
   * Gestor designado decide pela designação (art. 117); a autoridade competente, pelo alcance do
   * perfil. Quem propôs cancela pela própria designação.
   */
  private async lockToAct(
    tx: Transaction,
    tenant: TenantRequestContext,
    contractId: string,
    permission: string,
  ) {
    const roles = await this.access.designationRoles(tx, tenant, contractId);
    const designated = permission === DECIDE ? roles.includes('manager') : roles.length > 0;
    if (designated) {
      return this.access.lockForInspection(tx, tenant, contractId, permission, {
        managerOnly: permission === DECIDE,
      });
    }
    return this.access.lockForWrite(tx, tenant, contractId, permission);
  }

  private async assertReferences(
    tx: Transaction,
    contractId: string,
    body: {
      measurementId?: string | null;
      invoiceId?: string | null;
      contractItemId?: string | null;
      occurrenceId?: string | null;
      fileId?: string | null;
    },
  ) {
    if (body.measurementId) {
      const { rows } = await tx.execute<{ status: string }>(sql`
        select status from contracts.contract_measurements
        where id = ${body.measurementId} and contract_id = ${contractId}`);
      if (!rows[0]) fieldError('measurementId', 'medição deste contrato não encontrada');
      if (rows[0].status !== 'atestada') {
        fieldError('measurementId', 'só medição atestada pode ser glosada');
      }
    }
    if (body.invoiceId) {
      const { rows } = await tx.execute<{ status: string }>(sql`
        select status from contracts.invoices
        where id = ${body.invoiceId} and contract_id = ${contractId}`);
      if (!rows[0]) fieldError('invoiceId', 'nota deste contrato não encontrada');
      if (['rejeitada', 'cancelada'].includes(rows[0].status)) {
        fieldError('invoiceId', 'a nota está rejeitada ou cancelada');
      }
    }
    if (body.contractItemId) {
      const { rows } = await tx.execute(sql`
        select 1 from contracts.contract_items
        where id = ${body.contractItemId} and contract_id = ${contractId}`);
      if (!rows[0]) fieldError('contractItemId', 'item deste contrato não encontrado');
    }
    if (body.occurrenceId) {
      const { rows } = await tx.execute(sql`
        select 1 from contracts.contract_occurrences
        where id = ${body.occurrenceId} and contract_id = ${contractId}`);
      if (!rows[0]) fieldError('occurrenceId', 'ocorrência deste contrato não encontrada');
    }
    if (body.fileId) {
      const { rows } = await tx.execute(sql`select 1 from core.files where id = ${body.fileId}`);
      if (!rows[0]) fieldError('fileId', 'arquivo não encontrado');
    }
  }

  private async assertCommunication(tx: Transaction, contractId: string, id: string) {
    const { rows } = await tx.execute(sql`
      select 1 from contracts.occurrence_communications
      where id = ${id} and contract_id = ${contractId}`);
    if (!rows[0]) fieldError('communicationId', 'comunicação deste contrato não encontrada');
  }

  private async loadVisible(tx: Transaction, tenant: TenantRequestContext, id: string) {
    const v = await this.access.visibility(tx, tenant);
    const { rows } = await tx.execute<GlosaRow>(sql`
      ${SELECT}
      where g.id = ${id} and c.deleted_at is null and ${v.where}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Glosa não encontrada.');
    return rows[0];
  }

  private async loadDetail(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<GlosaDetail> {
    const r = await this.loadVisible(tx, tenant, id);
    const { rows } = await tx.execute<{
      contract_item_id: string | null;
      contract_item_description: string | null;
      occurrence_id: string | null;
      communication_id: string | null;
      legal_basis: string | null;
      file_id: string | null;
      analysis_notes: string | null;
      analyzed_at: Date | null;
      analyzed_by_name: string | null;
      decision_notes: string | null;
      decided_at: Date | null;
      decided_by_name: string | null;
      contest_notes: string | null;
      contested_at: Date | null;
      reversal_reason: string | null;
      reversed_at: Date | null;
      reversed_by_name: string | null;
      status_reason: string | null;
      created_by_name: string | null;
    }>(sql`
      select g.contract_item_id, ci.description as contract_item_description, g.occurrence_id,
        g.communication_id, g.legal_basis, g.file_id, g.analysis_notes, g.analyzed_at,
        ua.full_name as analyzed_by_name, g.decision_notes, g.decided_at,
        ud.full_name as decided_by_name, g.contest_notes, g.contested_at, g.reversal_reason,
        g.reversed_at, ur.full_name as reversed_by_name, g.status_reason,
        uc.full_name as created_by_name
      from contracts.glosas g
      left join contracts.contract_items ci
        on ci.tenant_id = g.tenant_id and ci.id = g.contract_item_id
      left join core.users ua on ua.id = g.analyzed_by
      left join core.users ud on ud.id = g.decided_by
      left join core.users ur on ur.id = g.reversed_by
      left join core.users uc on uc.id = g.created_by
      where g.id = ${id}`);
    const d = rows[0]!;
    return {
      ...toSummary(r),
      contractItem:
        d.contract_item_id && d.contract_item_description
          ? { id: d.contract_item_id, description: d.contract_item_description }
          : null,
      occurrenceId: d.occurrence_id,
      communicationId: d.communication_id,
      legalBasis: d.legal_basis,
      fileId: d.file_id,
      analysisNotes: d.analysis_notes,
      analyzedAt: iso(d.analyzed_at),
      analyzedBy: d.analyzed_by_name,
      decisionNotes: d.decision_notes,
      decidedAt: iso(d.decided_at),
      decidedBy: d.decided_by_name,
      contestNotes: d.contest_notes,
      contestedAt: iso(d.contested_at),
      reversalReason: d.reversal_reason,
      reversedAt: iso(d.reversed_at),
      reversedBy: d.reversed_by_name,
      statusReason: d.status_reason,
      createdBy: d.created_by_name,
      myDesignationRoles: await this.access.designationRoles(tx, tenant, r.contract_id),
      history: await recordHistory(tx, [id]),
      disclaimer: FINANCE_DISCLAIMER,
    };
  }
}
