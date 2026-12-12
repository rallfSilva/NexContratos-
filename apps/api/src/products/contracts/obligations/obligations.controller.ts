import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  type ContractObligations,
  OBLIGATION_FINAL,
  OBLIGATION_STATUS,
  type ObligationDetail,
  type ObligationEvent,
  type ObligationStatus,
  type ObligationSummary,
  obligationInputSchema,
  obligationStatusSchema,
  obligationValidateSchema,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { mapConstraint } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody } from '../../../common/validation/zod';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { ContractAccess } from '../contract-access.service';
import { TODAY, contractorDocuments, toContractorDocument } from '../portal/contractor-docs';
import { PortalNotifier } from '../portal/portal-notify';

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);

export interface ObligationRow extends Record<string, unknown> {
  id: string;
  contract_id: string;
  contract_number: string;
  number: number;
  title: string;
  description: string | null;
  criterion: string;
  periodicity: ObligationSummary['periodicity'];
  due_on: string;
  overdue: boolean;
  contract_item_id: string | null;
  item_position: number | null;
  item_description: string | null;
  stage: string | null;
  evidence_required: string | null;
  status: ObligationStatus;
  status_reason: string | null;
  validated_at: Date | null;
  validated_by: string | null;
}

export const OBLIGATION_SELECT = sql`
  select o.id, o.contract_id, c.number as contract_number, o.number, o.title, o.description,
    o.criterion, o.periodicity, o.due_on::text as due_on,
    (o.due_on < ${TODAY} and o.status not in ('cumprida', 'cumprida_parcialmente', 'nao_cumprida', 'em_analise')) as overdue,
    o.contract_item_id, i.position as item_position, i.description as item_description, o.stage,
    o.evidence_required, o.status, o.status_reason, o.validated_at, vu.full_name as validated_by
  from contracts.contract_obligations o
  join contracts.contracts c on c.tenant_id = o.tenant_id and c.id = o.contract_id
  left join contracts.contract_items i on i.tenant_id = o.tenant_id and i.id = o.contract_item_id
  left join core.users vu on vu.id = o.validated_by`;

export const toObligation = (r: ObligationRow): ObligationSummary => ({
  id: r.id,
  code: `OBR-${r.number}`,
  title: r.title,
  description: r.description,
  criterion: r.criterion,
  periodicity: r.periodicity,
  dueOn: r.due_on,
  overdue: r.overdue,
  contractItem: r.contract_item_id
    ? { id: r.contract_item_id, label: `Item ${r.item_position}: ${r.item_description ?? ''}` }
    : null,
  stage: r.stage,
  evidenceRequired: r.evidence_required,
  status: r.status,
  statusReason: r.status_reason,
  validatedAt: iso(r.validated_at),
  validatedBy: r.validated_by,
});

/** Histórico de situação (servidor ou contratada). */
export async function eventsOf(
  tx: Transaction,
  table: 'contract_obligation_events' | 'contractor_request_events',
  column: 'obligation_id' | 'request_id',
  id: string,
): Promise<ObligationEvent[]> {
  const { rows } = await tx.execute<{
    id: string;
    from_status: string | null;
    to_status: string;
    reason: string | null;
    actor_type: string;
    user_name: string | null;
    account_name: string | null;
    created_at: Date;
  }>(sql`
    select e.id, e.from_status, e.to_status, e.reason, e.actor_type, u.full_name as user_name,
      pa.full_name as account_name, e.created_at
    from contracts.${sql.raw(table)} e
    left join core.users u on u.id = e.user_id
    left join contracts.portal_accounts pa on pa.tenant_id = e.tenant_id and pa.id = e.account_id
    where e.${sql.raw(column)} = ${id}
    order by e.created_at, e.id`);
  return rows.map((r) => ({
    id: r.id,
    fromStatus: r.from_status,
    toStatus: r.to_status,
    reason: r.reason,
    actor:
      r.actor_type === 'external'
        ? `${r.account_name ?? 'Contratada'} (contratada)`
        : (r.user_name ?? 'Servidor'),
    external: r.actor_type === 'external',
    at: iso(r.created_at)!,
  }));
}

const CONSTRAINTS = {
  contract_obligations_same_contract: {
    field: 'contractItemId',
    message: 'o item não é deste contrato',
  },
  contract_obligations_transition: { message: 'mudança de situação não permitida' },
  contract_obligations_reason_check: { field: 'reason', message: 'informe o motivo' },
};

const PERIOD_INTERVAL: Record<string, string> = {
  mensal: '1 month',
  trimestral: '3 months',
  anual: '1 year',
};

/**
 * Obrigações do contrato (fase 13, entrega 4): cadastro leve por gestor ou fiscal, acompanhamento
 * e decisão de cumprimento só por quem tem `contracts:obligation:validate`. A contratada vê e
 * envia comprovação pelo portal, mas no máximo leva a obrigação a "em análise".
 */
@ApiTags('Obrigações do contrato')
@Controller({ version: '1' })
@RequireModule('contracts.inspection')
export class ObligationsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: ContractAccess,
    private readonly notifier: PortalNotifier,
  ) {}

  @Get('contracts/:id/obligations')
  @RequirePermission('contracts:obligation:read')
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) contractId: string,
  ): Promise<ContractObligations> {
    return this.tenantDb.run(tenant, async (tx) => {
      await this.access.findVisible(tx, tenant, contractId);
      const { rows } = await tx.execute<ObligationRow>(sql`
        ${OBLIGATION_SELECT} where o.contract_id = ${contractId}
        order by o.due_on, o.number`);
      const { rows: items } = await tx.execute<{
        id: string;
        position: number;
        description: string;
      }>(
        sql`select id, position, description from contracts.contract_items
          where contract_id = ${contractId} order by position`,
      );
      const perms = await this.access.permissions(tx, tenant);
      return {
        items: rows.map(toObligation),
        itemOptions: items.map((i) => ({
          id: i.id,
          label: `Item ${i.position}: ${i.description}`,
        })),
        can: {
          manage: perms.has('contracts:obligation:manage'),
          validate: perms.has('contracts:obligation:validate'),
        },
      };
    });
  }

  @Post('contracts/:id/obligations')
  @RequirePermission('contracts:obligation:manage')
  create(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) contractId: string,
    @Body() raw: unknown,
  ): Promise<ObligationDetail> {
    const body = parseBody(obligationInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const contract = await this.access.lockForWrite(
        tx,
        tenant,
        contractId,
        'contracts:obligation:manage',
      );
      if (['draft', 'cancelled', 'closed'].includes(contract.status)) {
        throw new ProblemException(
          'invalidState',
          'Só contrato em execução recebe obrigações novas.',
        );
      }
      let id: string;
      try {
        const { rows } = await tx.execute<{ id: string }>(sql`
          insert into contracts.contract_obligations (tenant_id, contract_id, number, title,
            description, criterion, periodicity, due_on, contract_item_id, stage,
            evidence_required, created_by, updated_by)
          values (${tenant.tenantId}, ${contractId},
            (select coalesce(max(number), 0) + 1 from contracts.contract_obligations
              where contract_id = ${contractId}),
            ${body.title}, ${body.description ?? null}, ${body.criterion}, ${body.periodicity},
            ${body.dueOn}, ${body.contractItemId ?? null}, ${body.stage ?? null},
            ${body.evidenceRequired ?? null}, ${tenant.userId}, ${tenant.userId})
          returning id`);
        id = rows[0]!.id;
      } catch (error) {
        mapConstraint(error, CONSTRAINTS);
      }
      await this.event(tx, tenant, contractId, id, null, 'pendente', null);
      await this.audit.record(tx, tenant, {
        action: 'contract_obligation.created',
        entityType: 'contract_obligation',
        entityId: id,
        after: { contractId, ...body },
      });
      const detail = await this.detailOf(tx, tenant, id);
      await this.notifier.toContractor(tx, tenant, {
        contractId,
        category: 'obrigacao',
        title: `Nova obrigação ${detail.code} no contrato ${detail.contractNumber}`,
        href: `/obrigacoes/${id}`,
        key: `obrigacao:${id}`,
      });
      return detail;
    });
  }

  @Get('obligations/:id')
  @RequirePermission('contracts:obligation:read')
  detail(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ObligationDetail> {
    return this.tenantDb.run(tenant, (tx) => this.detailOf(tx, tenant, id));
  }

  @Put('obligations/:id')
  @RequirePermission('contracts:obligation:manage')
  update(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<ObligationDetail> {
    const body = parseBody(obligationInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const row = await this.lock(tx, tenant, id, 'contracts:obligation:manage');
      if (OBLIGATION_FINAL.includes(row.status)) {
        throw new ProblemException('invalidState', 'Obrigação com decisão final não é editada.');
      }
      try {
        await tx.execute(sql`
          update contracts.contract_obligations set title = ${body.title},
            description = ${body.description ?? null}, criterion = ${body.criterion},
            periodicity = ${body.periodicity}, due_on = ${body.dueOn},
            contract_item_id = ${body.contractItemId ?? null}, stage = ${body.stage ?? null},
            evidence_required = ${body.evidenceRequired ?? null}, updated_by = ${tenant.userId}
          where id = ${id}`);
      } catch (error) {
        mapConstraint(error, CONSTRAINTS);
      }
      await this.audit.record(tx, tenant, {
        action: 'contract_obligation.updated',
        entityType: 'contract_obligation',
        entityId: id,
        before: toObligation(row),
        after: body,
      });
      return this.detailOf(tx, tenant, id);
    });
  }

  /** Acompanhamento: move entre as situações intermediárias (sem declarar cumprimento). */
  @Post('obligations/:id/status')
  @RequirePermission('contracts:obligation:manage')
  status(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<ObligationDetail> {
    const body = parseBody(obligationStatusSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const row = await this.lock(tx, tenant, id, 'contracts:obligation:manage');
      if (OBLIGATION_FINAL.includes(row.status)) {
        throw new ProblemException(
          'invalidState',
          'Obrigação com decisão final só reabre para o próximo período.',
        );
      }
      if (row.status === body.status) {
        throw new ProblemException('invalidState', 'A obrigação já está nesta situação.');
      }
      await this.setStatus(tx, tenant, row, body.status, body.reason ?? null, false);
      return this.detailOf(tx, tenant, id);
    });
  }

  /** Decisão: cumprida, cumprida em parte ou não cumprida (motivo nas duas últimas). */
  @Post('obligations/:id/validate')
  @RequirePermission('contracts:obligation:validate')
  validate(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<ObligationDetail> {
    const body = parseBody(obligationValidateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const row = await this.lock(tx, tenant, id, 'contracts:obligation:validate');
      if (OBLIGATION_FINAL.includes(row.status)) {
        throw new ProblemException('invalidState', 'A obrigação já tem decisão final.');
      }
      await this.setStatus(tx, tenant, row, body.status, body.reason ?? null, true);
      return this.detailOf(tx, tenant, id);
    });
  }

  /** Obrigação periódica com decisão: abre o próximo período (prazo seguinte, "pendente"). */
  @Post('obligations/:id/next-period')
  @RequirePermission('contracts:obligation:manage')
  nextPeriod(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ObligationDetail> {
    return this.tenantDb.run(tenant, async (tx) => {
      const row = await this.lock(tx, tenant, id, 'contracts:obligation:manage');
      const interval = PERIOD_INTERVAL[row.periodicity];
      if (!interval || !OBLIGATION_FINAL.includes(row.status)) {
        throw new ProblemException(
          'invalidState',
          'Só obrigação periódica com decisão final abre novo período.',
        );
      }
      await tx.execute(sql`
        update contracts.contract_obligations
        set status = 'pendente', status_reason = null, validated_at = null, validated_by = null,
          due_on = (due_on + ${interval}::interval)::date, updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.event(tx, tenant, row.contract_id, id, row.status, 'pendente', 'Novo período');
      await this.audit.record(tx, tenant, {
        action: 'contract_obligation.next_period',
        entityType: 'contract_obligation',
        entityId: id,
        before: { status: row.status, dueOn: row.due_on },
      });
      return this.detailOf(tx, tenant, id);
    });
  }

  // -------------------------------------------------------------------------------------------

  private async setStatus(
    tx: Transaction,
    tenant: TenantRequestContext,
    row: ObligationRow,
    status: ObligationStatus,
    reason: string | null,
    final: boolean,
  ): Promise<void> {
    try {
      await tx.execute(sql`
        update contracts.contract_obligations
        set status = ${status}, status_reason = ${reason},
          validated_at = ${final ? sql`now()` : sql`null`},
          validated_by = ${final ? tenant.userId : null}, updated_by = ${tenant.userId}
        where id = ${row.id}`);
    } catch (error) {
      mapConstraint(error, CONSTRAINTS);
    }
    await this.event(tx, tenant, row.contract_id, row.id, row.status, status, reason);
    await this.audit.record(tx, tenant, {
      action: final ? 'contract_obligation.validated' : 'contract_obligation.status_changed',
      entityType: 'contract_obligation',
      entityId: row.id,
      before: { status: row.status },
      after: { status, label: OBLIGATION_STATUS[status] },
      reason: reason ?? undefined,
    });
  }

  private async event(
    tx: Transaction,
    tenant: TenantRequestContext,
    contractId: string,
    obligationId: string,
    from: string | null,
    to: string,
    reason: string | null,
  ): Promise<void> {
    await tx.execute(sql`
      insert into contracts.contract_obligation_events
        (tenant_id, contract_id, obligation_id, from_status, to_status, reason, actor_type, user_id)
      values (${tenant.tenantId}, ${contractId}, ${obligationId}, ${from}, ${to}, ${reason},
        'user', ${tenant.userId})`);
  }

  private async lock(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
    permission: string,
  ): Promise<ObligationRow> {
    const { rows: base } = await tx.execute<{ contract_id: string }>(sql`
      select contract_id from contracts.contract_obligations where id = ${id}`);
    if (!base[0]) throw new ProblemException('notFound', 'Obrigação não encontrada.');
    await this.access.lockForWrite(tx, tenant, base[0].contract_id, permission);
    await tx.execute(sql`select 1 from contracts.contract_obligations where id = ${id} for update`);
    const { rows } = await tx.execute<ObligationRow>(sql`${OBLIGATION_SELECT} where o.id = ${id}`);
    return rows[0]!;
  }

  private async detailOf(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<ObligationDetail> {
    const { rows } = await tx.execute<ObligationRow>(sql`${OBLIGATION_SELECT} where o.id = ${id}`);
    const row = rows[0];
    if (!row) throw new ProblemException('notFound', 'Obrigação não encontrada.');
    await this.access.findVisible(tx, tenant, row.contract_id);
    const perms = await this.access.permissions(tx, tenant);
    const docs = await contractorDocuments(tx, sql`d.obligation_id = ${id}`);
    return {
      ...toObligation(row),
      contractId: row.contract_id,
      contractNumber: row.contract_number,
      events: await eventsOf(tx, 'contract_obligation_events', 'obligation_id', id),
      documents: docs.map(toContractorDocument),
      can: {
        manage: perms.has('contracts:obligation:manage'),
        validate: perms.has('contracts:obligation:validate'),
      },
    };
  }
}
