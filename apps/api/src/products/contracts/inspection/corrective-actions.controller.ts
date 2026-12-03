import { ApiTags } from '@nestjs/swagger';
import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import {
  correctiveActionCompleteSchema,
  correctiveActionCreateSchema,
  correctiveActionListQuerySchema,
  correctiveActionUpdateSchema,
  reasonBodySchema,
  type CorrectiveActionDetail,
  type CorrectiveActionSummary,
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
import {
  ACTION_SELECT,
  type ActionRow,
  listCorrectiveActions,
  toAction,
} from './corrective-actions.queries';
import { recordHistory, todayLocal } from './record-history';
import { assertActiveMembership, dbConstraint, guardRecord } from './shared';

const READ = 'contracts:inspection:read';
const MANAGE = 'contracts:corrective_action:manage';

/**
 * Providências (fase 05): o que deve ser feito, por quem e até quando, a partir de uma ocorrência
 * ou de uma inspeção. Prorrogar o prazo, concluir, cancelar e reabrir exigem justificativa (o
 * banco recusa sem ela). A descrição não muda depois de registrada.
 */
@ApiTags('Fiscalização')
@Controller({ version: '1' })
@RequireModule('contracts.inspection')
export class CorrectiveActionsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: ContractAccess,
    private readonly timeline: ContractTimeline,
  ) {}

  @Get('corrective-actions')
  @RequirePermission(READ)
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<{ items: CorrectiveActionSummary[] }> {
    const q = parseQuery(correctiveActionListQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const v = await this.access.visibility(tx, tenant);
      const where: SQL[] = [sql`c.deleted_at is null`, v.where];
      if (q.contractId) where.push(sql`a.contract_id = ${q.contractId}`);
      if (q.occurrenceId) where.push(sql`a.occurrence_id = ${q.occurrenceId}`);
      if (q.status) where.push(sql`a.status = ${q.status}`);
      if (q.overdue === 'true') {
        where.push(sql`a.status in ('pendente', 'em_andamento')
          and a.due_on < (now() at time zone 'America/Sao_Paulo')::date`);
      }
      if (q.mine === 'true') where.push(sql`a.responsible_membership_id = ${tenant.membershipId}`);
      return {
        items: await listCorrectiveActions(tx, sql.join(where, sql` and `), q.limit),
      };
    });
  }

  @Get('corrective-actions/:id')
  @RequirePermission(READ)
  detail(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CorrectiveActionDetail> {
    return this.tenantDb.run(tenant, async (tx) => {
      const r = await this.loadVisible(tx, tenant, id);
      return { ...toAction(r), history: await recordHistory(tx, [id]) };
    });
  }

  @Post('occurrences/:id/corrective-actions')
  @RequirePermission(MANAGE)
  createFromOccurrence(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) occurrenceId: string,
    @Body() raw: unknown,
  ) {
    return this.create(tenant, { occurrenceId }, raw);
  }

  @Post('inspections/:id/corrective-actions')
  @RequirePermission(MANAGE)
  createFromInspection(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) inspectionId: string,
    @Body() raw: unknown,
  ) {
    return this.create(tenant, { inspectionId }, raw);
  }

  /** Muda o que deve ser feito, o responsável, a prioridade ou o prazo (prorrogar exige motivo). */
  @Patch('corrective-actions/:id')
  @RequirePermission(MANAGE)
  update(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(correctiveActionUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const a = await this.loadForWrite(tx, tenant, id);
      if (!['pendente', 'em_andamento'].includes(a.status)) {
        throw new ProblemException('invalidState', 'Providência concluída ou cancelada não muda.');
      }
      if (body.dueOn && body.dueOn !== a.due_on && !body.reason) {
        fieldError('reason', 'justifique a mudança de prazo');
      }
      if (body.responsibleMembershipId) {
        await assertActiveMembership(tx, body.responsibleMembershipId, 'responsibleMembershipId');
      }
      const fields: [string, unknown][] = [
        ['required_action', body.requiredAction],
        ['responsible_membership_id', body.responsibleMembershipId],
        ['responsible_name', body.responsibleName],
        ['due_on', body.dueOn],
        ['priority', body.priority],
        ['status_reason', body.reason],
      ];
      const set = fields
        .filter(([, v]) => v !== undefined)
        .map(([c, v]) => sql`${sql.raw(c)} = ${v as string | null}`);
      await guardRecord(
        tx.execute(sql`
          update contracts.corrective_actions set ${sql.join(set, sql`, `)},
            updated_by = ${tenant.userId}
          where id = ${id}`),
      ).catch((error: unknown) => {
        if (dbConstraint(error) === 'corrective_actions_responsible_check') {
          fieldError('responsibleMembershipId', 'informe o responsável');
        }
        throw error;
      });
      await this.audit.record(tx, tenant, {
        action: 'corrective_action.updated',
        entityType: 'corrective_action',
        entityId: id,
        reason: body.reason,
        before: { dueOn: a.due_on },
        after: body,
      });
      return { id };
    });
  }

  @Post('corrective-actions/:id/start')
  @RequirePermission(MANAGE)
  start(@CurrentTenant() tenant: TenantRequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.tenantDb.run(tenant, async (tx) => {
      const a = await this.loadForWrite(tx, tenant, id);
      if (a.status !== 'pendente') {
        throw new ProblemException('invalidState', 'Só providência pendente é iniciada.');
      }
      await tx.execute(sql`
        update contracts.corrective_actions set status = 'em_andamento',
          updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'corrective_action.started',
        entityType: 'corrective_action',
        entityId: id,
      });
      return { id, status: 'em_andamento' };
    });
  }

  /** Conclui com a data em que foi feito e o que foi feito. */
  @Post('corrective-actions/:id/complete')
  @RequirePermission(MANAGE)
  complete(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(correctiveActionCompleteSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const a = await this.loadForWrite(tx, tenant, id);
      if (!['pendente', 'em_andamento'].includes(a.status)) {
        throw new ProblemException('invalidState', 'A providência já está concluída ou cancelada.');
      }
      if (body.completedOn > (await todayLocal(tx))) {
        fieldError('completedOn', 'a conclusão não pode ser no futuro');
      }
      await guardRecord(
        tx.execute(sql`
          update contracts.corrective_actions
          set status = 'concluida', completed_on = ${body.completedOn},
            status_reason = ${body.reason}, updated_by = ${tenant.userId}
          where id = ${id}`),
      );
      await this.audit.record(tx, tenant, {
        action: 'corrective_action.completed',
        entityType: 'corrective_action',
        entityId: id,
        reason: body.reason,
        after: { completedOn: body.completedOn },
      });
      return { id, status: 'concluida' };
    });
  }

  @Post('corrective-actions/:id/cancel')
  @RequirePermission(MANAGE)
  cancel(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(reasonBodySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const a = await this.loadForWrite(tx, tenant, id);
      if (!['pendente', 'em_andamento'].includes(a.status)) {
        throw new ProblemException('invalidState', 'A providência já está concluída ou cancelada.');
      }
      await guardRecord(
        tx.execute(sql`
          update contracts.corrective_actions
          set status = 'cancelada', status_reason = ${body.reason}, updated_by = ${tenant.userId}
          where id = ${id}`),
      );
      await this.audit.record(tx, tenant, {
        action: 'corrective_action.cancelled',
        entityType: 'corrective_action',
        entityId: id,
        reason: body.reason,
      });
      return { id, status: 'cancelada' };
    });
  }

  /** Reabre providência concluída (ex.: o problema voltou), com justificativa. */
  @Post('corrective-actions/:id/reopen')
  @RequirePermission(MANAGE)
  reopen(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ) {
    const body = parseBody(reasonBodySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const a = await this.loadForWrite(tx, tenant, id);
      if (a.status !== 'concluida') {
        throw new ProblemException('invalidState', 'Só providência concluída é reaberta.');
      }
      await guardRecord(
        tx.execute(sql`
          update contracts.corrective_actions
          set status = 'em_andamento', completed_on = null, status_reason = ${body.reason},
            updated_by = ${tenant.userId}
          where id = ${id}`),
      );
      await this.audit.record(tx, tenant, {
        action: 'corrective_action.reopened',
        entityType: 'corrective_action',
        entityId: id,
        reason: body.reason,
      });
      return { id, status: 'em_andamento' };
    });
  }

  // -----------------------------------------------------------------------------------------

  private create(
    tenant: TenantRequestContext,
    origin: { occurrenceId?: string; inspectionId?: string },
    raw: unknown,
  ) {
    const body = parseBody(correctiveActionCreateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const v = await this.access.visibility(tx, tenant);
      const { rows: found } = await tx.execute<{
        contract_id: string;
        status: string;
        label: string;
      }>(
        origin.occurrenceId
          ? sql`select o.contract_id, o.status, o.number || '/' || o.year as label
              from contracts.contract_occurrences o
              join contracts.contracts c on c.tenant_id = o.tenant_id and c.id = o.contract_id
              where o.id = ${origin.occurrenceId} and c.deleted_at is null and ${v.where}`
          : sql`select i.contract_id, i.status, i.number || '/' || i.year as label
              from contracts.inspections i
              join contracts.contracts c on c.tenant_id = i.tenant_id and c.id = i.contract_id
              where i.id = ${origin.inspectionId ?? null} and c.deleted_at is null and ${v.where}`,
      );
      const src = found[0];
      if (!src) {
        throw new ProblemException(
          'notFound',
          origin.occurrenceId ? 'Ocorrência não encontrada.' : 'Inspeção não encontrada.',
        );
      }
      await this.access.lockForInspection(tx, tenant, src.contract_id, MANAGE);
      if (['encerrada', 'cancelada'].includes(src.status) && origin.occurrenceId) {
        throw new ProblemException(
          'invalidState',
          'Ocorrência encerrada ou cancelada não recebe providências; reabra se for preciso.',
        );
      }
      if (origin.inspectionId && src.status === 'cancelada') {
        throw new ProblemException('invalidState', 'Inspeção cancelada não recebe providências.');
      }
      if (body.responsibleMembershipId) {
        await assertActiveMembership(tx, body.responsibleMembershipId, 'responsibleMembershipId');
      }
      const { rows } = await tx.execute<{ id: string }>(sql`
        insert into contracts.corrective_actions
          (tenant_id, contract_id, occurrence_id, inspection_id, description, required_action,
           responsible_membership_id, responsible_name, due_on, priority, created_by, updated_by)
        values (${tenant.tenantId}, ${src.contract_id}, ${origin.occurrenceId ?? null},
          ${origin.inspectionId ?? null}, ${body.description}, ${body.requiredAction},
          ${body.responsibleMembershipId ?? null}, ${body.responsibleName ?? null}, ${body.dueOn},
          ${body.priority}, ${tenant.userId}, ${tenant.userId})
        returning id`);
      const id = rows[0]!.id;
      if (origin.occurrenceId && src.status === 'aberta') {
        await tx.execute(sql`
          update contracts.contract_occurrences set status = 'em_tratamento',
            updated_by = ${tenant.userId}
          where id = ${origin.occurrenceId}`);
      }
      await this.audit.record(tx, tenant, {
        action: 'corrective_action.created',
        entityType: 'corrective_action',
        entityId: id,
        after: { ...origin, ...body },
      });
      await this.timeline.record(
        tx,
        tenant,
        src.contract_id,
        'corrective_action_registered',
        `Providência registrada (${origin.occurrenceId ? 'ocorrência' : 'inspeção'} ${src.label}), prazo ${body.dueOn.split('-').reverse().join('/')}: ${body.requiredAction}`,
        { correctiveActionId: id, ...origin, dueOn: body.dueOn },
      );
      return { id };
    });
  }

  private async loadVisible(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<ActionRow> {
    const v = await this.access.visibility(tx, tenant);
    const { rows } = await tx.execute<ActionRow>(sql`
      ${ACTION_SELECT}
      where a.id = ${id} and c.deleted_at is null and ${v.where}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Providência não encontrada.');
    return rows[0];
  }

  private async loadForWrite(tx: Transaction, tenant: TenantRequestContext, id: string) {
    const a = await this.loadVisible(tx, tenant, id);
    await this.access.lockForInspection(tx, tenant, a.contract_id, MANAGE);
    await tx.execute(sql`select 1 from contracts.corrective_actions where id = ${id} for update`);
    return this.loadVisible(tx, tenant, id);
  }
}
