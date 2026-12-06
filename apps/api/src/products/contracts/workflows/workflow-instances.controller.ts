import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  type Page,
  type WorkflowEvent,
  type WorkflowInstanceDetail,
  type WorkflowInstanceSummary,
  type WorkflowTask,
  workflowComplementSchema,
  workflowDecisionSchema,
  workflowExtendSchema,
  workflowForwardSchema,
  workflowInstanceListQuerySchema,
  workflowReasonSchema,
  workflowStartSchema,
} from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';
import { ZodBody } from '../../../common/openapi/openapi';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { fieldError, isUniqueViolation } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody, parseQuery } from '../../../common/validation/zod';
import { AccessService } from '../../../core/access/access.service';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import { DocumentAccess } from '../documents/document-access.service';
import { TODAY } from '../documents/document-query';
import {
  type StageRow,
  type TaskRow,
  WORKFLOW_ASSIGN,
  WORKFLOW_CANCEL,
  WORKFLOW_READ,
  WORKFLOW_START,
  WorkflowEngine,
  nextOnApprove,
  nextOnReturn,
} from './workflow-engine.service';

const SUMMARY_COLUMNS = sql`
  w.id, w.number, w.title, w.subject, w.status, w.process_number, w.notes, w.amount::text as amount,
  w.status_reason, w.lock_version, w.created_at, w.finished_at, w.version_id,
  d.id as definition_id, d.name as definition_name, v.version as definition_version,
  st.id as stage_id, st.name as stage_name,
  i.id as document_id, i.protocol as document_protocol, i.title as document_title,
  ou.id as unit_id, ou.name as unit_name,
  u.id as starter_id, u.full_name as starter_name,
  (select t.due_on::text from contracts.workflow_tasks t where t.instance_id = w.id
     and t.status in ('pendente', 'em_andamento', 'aguardando_complementacao') limit 1) as due_on`;
const SUMMARY_JOINS = sql`
  join contracts.workflow_definitions d on d.id = w.definition_id
  join contracts.workflow_definition_versions v on v.id = w.version_id
  left join contracts.workflow_stages st on st.id = w.current_stage_id
  left join contracts.document_index i on i.id = w.document_id
  left join core.organizational_units ou on ou.id = w.organizational_unit_id
  join core.users u on u.id = w.started_by`;

interface SummaryRow extends Record<string, unknown> {
  id: string;
  number: string;
  title: string;
  subject: WorkflowInstanceSummary['subject'];
  status: WorkflowInstanceSummary['status'];
  process_number: string | null;
  notes: string | null;
  amount: string | null;
  status_reason: string | null;
  lock_version: number;
  created_at: string;
  finished_at: string | null;
  version_id: string;
  definition_id: string;
  definition_name: string;
  definition_version: number;
  stage_id: string | null;
  stage_name: string | null;
  document_id: string | null;
  document_protocol: string | null;
  document_title: string | null;
  unit_id: string | null;
  unit_name: string | null;
  starter_id: string;
  starter_name: string;
  due_on: string | null;
}

const toSummary = (r: SummaryRow): WorkflowInstanceSummary => ({
  id: r.id,
  number: r.number,
  title: r.title,
  subject: r.subject,
  definition: { id: r.definition_id, name: r.definition_name, version: r.definition_version },
  status: r.status,
  currentStage: r.stage_id ? { id: r.stage_id, name: r.stage_name ?? '' } : null,
  document: r.document_id
    ? { id: r.document_id, protocol: r.document_protocol ?? '', title: r.document_title ?? '' }
    : null,
  processNumber: r.process_number,
  unit: r.unit_id ? { id: r.unit_id, name: r.unit_name ?? '' } : null,
  startedBy: { id: r.starter_id, name: r.starter_name },
  startedAt: new Date(r.created_at).toISOString(),
  finishedAt: r.finished_at ? new Date(r.finished_at).toISOString() : null,
  dueOn: r.due_on,
});

/**
 * Processos do fluxo genérico: início, recebimento (assumir), decisão, devolução, complementação,
 * encaminhamento, suspensão, retomada, prorrogação e cancelamento. Decidir exige estar designado
 * na tarefa; distribuir e prorrogar exigem `contracts:workflow:assign`.
 */
@ApiTags('fluxos')
@Controller({ version: '1' })
@RequireModule('contracts.workflows')
export class WorkflowInstancesController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly access: AccessService,
    private readonly documents: DocumentAccess,
    private readonly engine: WorkflowEngine,
  ) {}

  @Get('workflow-instances')
  @RequirePermission(WORKFLOW_READ)
  list(
    @CurrentTenant() tenant: TenantRequestContext,
    @Query() raw: unknown,
  ): Promise<Page<WorkflowInstanceSummary>> {
    const q = parseQuery(workflowInstanceListQuerySchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const filters: SQL[] = [await this.visibility(tx, tenant)];
      if (q.status) filters.push(sql`w.status = ${q.status}`);
      if (q.definitionId) filters.push(sql`w.definition_id = ${q.definitionId}`);
      if (q.documentId) {
        filters.push(sql`w.document_id in (select x.id from contracts.document_index x
          where x.chain_id = (select chain_id from contracts.document_index where id = ${q.documentId}))`);
      }
      if (q.q) {
        const like = `%${q.q.replace(/[%_\\]/g, '\\$&')}%`;
        filters.push(sql`(w.number ilike ${like} or w.title ilike ${like}
          or w.process_number ilike ${like})`);
      }
      if (q.from) filters.push(sql`w.created_at::date >= ${q.from}::date`);
      if (q.to) filters.push(sql`w.created_at::date <= ${q.to}::date`);
      const where = sql.join(filters, sql` and `);
      const { rows } = await tx.execute<SummaryRow>(sql`
        select ${SUMMARY_COLUMNS} from contracts.workflow_instances w ${SUMMARY_JOINS}
        where ${where}
        order by w.created_at desc, w.id desc
        limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`);
      const { rows: count } = await tx.execute<{ total: number }>(sql`
        select count(*)::int as total from contracts.workflow_instances w where ${where}`);
      return {
        items: rows.map(toSummary),
        total: count[0]!.total,
        page: q.page,
        pageSize: q.pageSize,
      };
    });
  }

  @Get('workflow-instances/:id')
  @RequirePermission(WORKFLOW_READ)
  detail(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<WorkflowInstanceDetail> {
    return this.tenantDb.run(tenant, (tx) => this.load(tx, tenant, id));
  }

  /** Inicia análise de documento ou processo avulso na versão publicada do modelo. */
  @Post('workflow-instances')
  @RequirePermission(WORKFLOW_START)
  @ZodBody(workflowStartSchema)
  start(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<WorkflowInstanceDetail> {
    const body = parseBody(workflowStartSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows: defs } = await tx.execute<{
        id: string;
        subject: 'documento' | 'processo';
        active: boolean;
        version_id: string | null;
      }>(sql`
        select d.id, d.subject, d.active,
          (select v.id from contracts.workflow_definition_versions v
           where v.definition_id = d.id and v.status = 'publicada') as version_id
        from contracts.workflow_definitions d where d.id = ${body.definitionId}`);
      const def = defs[0];
      if (!def) fieldError('definitionId', 'modelo não encontrado');
      if (!def.active || !def.version_id) {
        throw new ProblemException(
          'invalidState',
          'O modelo não está ativo ou não tem versão publicada.',
        );
      }
      let unitId = body.unitId ?? null;
      let categoryId: string | null = null;
      let documentKind: string | null = null;
      if (def.subject === 'documento') {
        if (!body.documentId) fieldError('documentId', 'escolha o documento a analisar');
        const doc = await this.documents.findVisible(tx, tenant, body.documentId);
        if (!doc.is_current) {
          throw new ProblemException(
            'invalidState',
            'Só a versão vigente do documento é analisada.',
          );
        }
        const { rows } = await tx.execute<{ category_id: string | null; kind: string }>(sql`
          select category_id, kind from contracts.document_index where id = ${doc.id}`);
        categoryId = rows[0]!.category_id;
        documentKind = rows[0]!.kind;
        unitId = unitId ?? doc.organizational_unit_id;
      } else if (body.documentId) {
        fieldError('documentId', 'o processo avulso junta documentos pelo campo de anexos');
      }
      if (!unitId) {
        const { rows } = await tx.execute<{ unit: string | null }>(sql`
          select organizational_unit_id as unit from core.memberships where id = ${tenant.membershipId}`);
        unitId = rows[0]?.unit ?? null;
      }
      for (const d of body.documentIds ?? []) await this.documents.findVisible(tx, tenant, d);

      const { rows } = await tx
        .execute<{ id: string }>(
          sql`
          insert into contracts.workflow_instances (tenant_id, definition_id, version_id, number,
            title, subject, document_id, process_number, organizational_unit_id, amount,
            category_id, document_kind, notes, started_by, started_by_membership_id, context,
            created_by, updated_by)
          values (${tenant.tenantId}, ${def.id}, ${def.version_id},
            contracts.next_workflow_number(${tenant.tenantId}, ${TODAY}), ${body.title},
            ${def.subject}, ${body.documentId ?? null}, ${body.processNumber ?? null}, ${unitId},
            ${body.amount ?? null}, ${categoryId}, ${documentKind}, ${body.notes ?? null},
            ${tenant.userId}, ${tenant.membershipId},
            ${JSON.stringify({ amount: body.amount ?? null, categoryId, documentKind, unitId })}::jsonb,
            ${tenant.userId}, ${tenant.userId})
          returning id`,
        )
        .catch((e: unknown) => {
          if (isUniqueViolation(e)) {
            throw new ProblemException(
              'conflict',
              'Este documento já tem uma análise em andamento.',
            );
          }
          throw e;
        });
      const instance = await this.engine.lockInstance(tx, rows[0]!.id);
      await this.engine.event(tx, tenant, {
        instanceId: instance.id,
        type: 'criacao',
        justification: body.notes ?? null,
        documentIds: [...(body.documentId ? [body.documentId] : []), ...(body.documentIds ?? [])],
      });
      await this.engine.event(tx, tenant, { instanceId: instance.id, type: 'inicio' });
      if (instance.document_id) {
        await this.engine.setReview(tx, tenant, instance.document_id, 'pendente', null);
      }
      await this.engine.advance(tx, tenant, instance, null);
      await this.audit.record(tx, tenant, {
        action: 'workflow_instance.started',
        entityType: 'workflow_instance',
        entityId: instance.id,
        after: { number: instance.number, ...body },
      });
      return this.load(tx, tenant, instance.id);
    });
  }

  /** Assume tarefa de perfil ou unidade (trava contra dois usuários ao mesmo tempo). */
  @Post('workflow-tasks/:taskId/claim')
  @RequirePermission(WORKFLOW_READ)
  claim(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('taskId', ParseUUIDPipe) taskId: string,
  ): Promise<WorkflowInstanceDetail> {
    return this.tenantDb.run(tenant, async (tx) => {
      const task = await this.openTaskFor(tx, taskId);
      if (task.assignee_type === 'pessoa') {
        throw new ProblemException('invalidState', 'Tarefa de pessoa não precisa ser assumida.');
      }
      if (!(await this.engine.isDesignated(tx, tenant, taskId))) {
        throw new ProblemException('forbidden', 'A tarefa não está designada para você.');
      }
      if (task.claimed_by_membership_id && task.claimed_by_membership_id !== tenant.membershipId) {
        throw new ProblemException('conflict', 'Outra pessoa já assumiu esta tarefa.');
      }
      await this.claimTask(tx, tenant, task);
      return this.load(tx, tenant, task.instance_id);
    });
  }

  @Post('workflow-tasks/:taskId/release')
  @RequirePermission(WORKFLOW_READ)
  release(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('taskId', ParseUUIDPipe) taskId: string,
  ): Promise<WorkflowInstanceDetail> {
    return this.tenantDb.run(tenant, async (tx) => {
      const task = await this.openTaskFor(tx, taskId);
      const mine = task.claimed_by_membership_id === tenant.membershipId;
      if (!mine && !(await this.engine.hasPermission(tx, tenant, WORKFLOW_ASSIGN))) {
        throw new ProblemException(
          'forbidden',
          'Só quem assumiu ou quem distribui libera a tarefa.',
        );
      }
      await tx.execute(sql`
        update contracts.workflow_tasks
        set claimed_by_membership_id = null, claimed_at = null, status = 'pendente',
          lock_version = lock_version + 1
        where id = ${taskId}`);
      await this.engine.event(tx, tenant, {
        instanceId: task.instance_id,
        type: 'liberacao',
        taskId,
        stageId: task.stage_id,
      });
      return this.load(tx, tenant, task.instance_id);
    });
  }

  /** Decide a etapa: aprovar, rejeitar, devolver ou pedir complementação. */
  @Post('workflow-tasks/:taskId/decide')
  @RequirePermission(WORKFLOW_READ)
  @ZodBody(workflowDecisionSchema)
  decide(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('taskId', ParseUUIDPipe) taskId: string,
    @Body() raw: unknown,
  ): Promise<WorkflowInstanceDetail> {
    const body = parseBody(workflowDecisionSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const task = await this.openTaskFor(tx, taskId);
      const instance = await this.engine.lockInstance(tx, task.instance_id);
      if (instance.status !== 'em_andamento' || task.status === 'aguardando_complementacao') {
        throw new ProblemException(
          'invalidState',
          'O processo está suspenso ou aguardando complementação.',
        );
      }
      if (body.version !== undefined && body.version !== task.lock_version) {
        throw new ProblemException(
          'conflict',
          'A tarefa mudou desde que você abriu. Atualize a tela e confira antes de decidir.',
        );
      }
      if (!(await this.engine.isDesignated(tx, tenant, taskId))) {
        throw new ProblemException('forbidden', 'A tarefa não está designada para você.');
      }
      if (task.assignee_type !== 'pessoa') {
        if (
          task.claimed_by_membership_id &&
          task.claimed_by_membership_id !== tenant.membershipId
        ) {
          throw new ProblemException('conflict', 'Outra pessoa assumiu esta tarefa.');
        }
        if (!task.claimed_by_membership_id) await this.claimTask(tx, tenant, task);
      }
      const stages = await this.engine.stages(tx, instance.version_id);
      const stage = stages.find((s) => s.id === task.stage_id)!;
      if (body.outcome === 'rejeitar' && !stage.allow_reject) {
        throw new ProblemException('invalidState', 'Esta etapa não admite rejeição.');
      }
      if (body.outcome === 'complementar' && !stage.allow_complement) {
        throw new ProblemException(
          'invalidState',
          'Esta etapa não admite pedido de complementação.',
        );
      }
      for (const d of body.documentIds ?? []) await this.documents.findVisible(tx, tenant, d);
      await this.engine.assertSegregation(tx, tenant, instance, stage, body.outcome);

      const closeTask = (status: string) =>
        tx.execute(sql`
          update contracts.workflow_tasks
          set status = ${status}, outcome = ${body.outcome}, decided_by = ${tenant.userId},
            decided_by_membership_id = ${tenant.membershipId}, decided_at = now(),
            justification = ${body.justification ?? null}, lock_version = lock_version + 1
          where id = ${taskId}`);
      const ev = {
        instanceId: instance.id,
        taskId,
        stageId: stage.id,
        justification: body.justification ?? null,
        documentIds: body.documentIds ?? [],
      };

      switch (body.outcome) {
        case 'aprovar':
          await closeTask('concluida');
          await this.engine.event(tx, tenant, { ...ev, type: 'aprovacao' });
          await this.engine.advance(tx, tenant, instance, stage);
          break;
        case 'rejeitar':
          await closeTask('concluida');
          await this.engine.event(tx, tenant, { ...ev, type: 'rejeicao' });
          await this.engine.finish(tx, tenant, instance, 'rejeitada', body.justification ?? null);
          break;
        case 'devolver': {
          const back = nextOnReturn(stages, stage, this.engine.context(instance));
          if (!back) {
            throw new ProblemException(
              'invalidState',
              'Não há etapa anterior: peça complementação a quem iniciou.',
            );
          }
          await closeTask('devolvida');
          await this.engine.event(tx, tenant, { ...ev, type: 'devolucao' });
          await this.engine.openTask(tx, tenant, instance, back);
          break;
        }
        case 'complementar':
          await tx.execute(sql`
            update contracts.workflow_tasks
            set status = 'aguardando_complementacao', justification = ${body.justification ?? null},
              lock_version = lock_version + 1
            where id = ${taskId}`);
          await tx.execute(sql`
            update contracts.workflow_instances
            set status = 'aguardando_complementacao', lock_version = lock_version + 1,
              updated_by = ${tenant.userId}
            where id = ${instance.id}`);
          await this.engine.event(tx, tenant, { ...ev, type: 'complementacao_pedida' });
          if (instance.document_id) {
            await this.engine.setReview(
              tx,
              tenant,
              instance.document_id,
              'complementacao',
              undefined,
            );
          }
          break;
      }
      await this.audit.record(tx, tenant, {
        action: `workflow_task.${body.outcome}`,
        entityType: 'workflow_instance',
        entityId: instance.id,
        after: { taskId, stage: stage.code, ...body },
      });
      return this.load(tx, tenant, instance.id);
    });
  }

  /** Quem iniciou (ou quem distribui) atende o pedido de complementação. */
  @Post('workflow-instances/:id/complement')
  @RequirePermission(WORKFLOW_READ)
  @ZodBody(workflowComplementSchema)
  complement(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<WorkflowInstanceDetail> {
    const body = parseBody(workflowComplementSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const instance = await this.engine.lockInstance(tx, id);
      await this.load(tx, tenant, id);
      if (instance.status !== 'aguardando_complementacao') {
        throw new ProblemException(
          'invalidState',
          'O processo não está aguardando complementação.',
        );
      }
      if (
        instance.started_by_membership_id !== tenant.membershipId &&
        !(await this.engine.hasPermission(tx, tenant, WORKFLOW_ASSIGN))
      ) {
        throw new ProblemException(
          'forbidden',
          'Só quem iniciou o processo atende a complementação.',
        );
      }
      for (const d of body.documentIds ?? []) await this.documents.findVisible(tx, tenant, d);
      const { rows } = await tx.execute<{ id: string; stage_id: string }>(sql`
        update contracts.workflow_tasks
        set status = case when claimed_by_membership_id is null then 'pendente' else 'em_andamento' end,
          lock_version = lock_version + 1
        where instance_id = ${id} and status = 'aguardando_complementacao'
        returning id, stage_id`);
      await tx.execute(sql`
        update contracts.workflow_instances set status = 'em_andamento',
          lock_version = lock_version + 1, updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.engine.event(tx, tenant, {
        instanceId: id,
        type: 'complementacao',
        taskId: rows[0]?.id ?? null,
        stageId: rows[0]?.stage_id ?? null,
        justification: body.note,
        documentIds: body.documentIds ?? [],
      });
      if (instance.document_id) {
        await this.engine.setReview(tx, tenant, instance.document_id, 'em_analise', undefined);
      }
      return this.load(tx, tenant, id);
    });
  }

  /** Encaminha a tarefa para outra pessoa, perfil ou unidade, com justificativa. */
  @Post('workflow-tasks/:taskId/forward')
  @RequirePermission(WORKFLOW_READ)
  @ZodBody(workflowForwardSchema)
  forward(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('taskId', ParseUUIDPipe) taskId: string,
    @Body() raw: unknown,
  ): Promise<WorkflowInstanceDetail> {
    const body = parseBody(workflowForwardSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const task = await this.openTaskFor(tx, taskId);
      const holder =
        task.assignee_membership_id === tenant.membershipId ||
        task.claimed_by_membership_id === tenant.membershipId;
      if (!holder && !(await this.engine.hasPermission(tx, tenant, WORKFLOW_ASSIGN))) {
        throw new ProblemException(
          'forbidden',
          'Só quem está com a tarefa ou quem distribui tarefas pode encaminhar.',
        );
      }
      const exists =
        body.assigneeType === 'pessoa'
          ? sql`select 1 from core.memberships where id = ${body.assigneeId} and status = 'active'`
          : body.assigneeType === 'perfil'
            ? sql`select 1 from core.roles where id = ${body.assigneeId}`
            : sql`select 1 from core.organizational_units where id = ${body.assigneeId} and deleted_at is null`;
      if (!(await tx.execute(exists)).rows.length)
        fieldError('assigneeId', 'responsável não encontrado');
      const from = await this.engine.assigneeLabel(tx, task);
      const next = {
        assignee_type: body.assigneeType,
        assignee_membership_id: body.assigneeType === 'pessoa' ? body.assigneeId : null,
        assignee_role_id: body.assigneeType === 'perfil' ? body.assigneeId : null,
        assignee_unit_id: body.assigneeType === 'unidade' ? body.assigneeId : null,
      };
      await tx.execute(sql`
        update contracts.workflow_tasks
        set assignee_type = ${next.assignee_type},
          assignee_membership_id = ${next.assignee_membership_id},
          assignee_role_id = ${next.assignee_role_id}, assignee_unit_id = ${next.assignee_unit_id},
          claimed_by_membership_id = null, claimed_at = null,
          status = case when status = 'em_andamento' then 'pendente' else status end,
          lock_version = lock_version + 1
        where id = ${taskId}`);
      await this.engine.event(tx, tenant, {
        instanceId: task.instance_id,
        type: 'encaminhamento',
        taskId,
        stageId: task.stage_id,
        from,
        to: await this.engine.assigneeLabel(tx, next),
        justification: body.justification,
      });
      return this.load(tx, tenant, task.instance_id);
    });
  }

  @Post('workflow-tasks/:taskId/extend')
  @RequirePermission(WORKFLOW_ASSIGN)
  @ZodBody(workflowExtendSchema)
  extend(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('taskId', ParseUUIDPipe) taskId: string,
    @Body() raw: unknown,
  ): Promise<WorkflowInstanceDetail> {
    const body = parseBody(workflowExtendSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const task = await this.openTaskFor(tx, taskId);
      await this.load(tx, tenant, task.instance_id);
      const { rows } = await tx.execute<{ due_on: string }>(sql`
        update contracts.workflow_tasks t
        set due_on = core.deadline_on(greatest(coalesce(t.due_on, ${TODAY}), ${TODAY}), ${body.days},
          ${body.businessDays}, (select ou.organization_id from contracts.workflow_instances w
            join core.organizational_units ou on ou.id = w.organizational_unit_id
            where w.id = t.instance_id)),
          escalated_at = null, lock_version = lock_version + 1
        where t.id = ${taskId}
        returning due_on::text`);
      await this.engine.event(tx, tenant, {
        instanceId: task.instance_id,
        type: 'prorrogacao',
        taskId,
        stageId: task.stage_id,
        justification: `${body.reason} (novo prazo: ${rows[0]!.due_on.split('-').reverse().join('/')})`,
      });
      return this.load(tx, tenant, task.instance_id);
    });
  }

  @Post('workflow-instances/:id/suspend')
  @RequirePermission(WORKFLOW_ASSIGN)
  @ZodBody(workflowReasonSchema)
  suspend(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<WorkflowInstanceDetail> {
    const { reason } = parseBody(workflowReasonSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const instance = await this.engine.lockInstance(tx, id);
      await this.load(tx, tenant, id);
      if (instance.status !== 'em_andamento') {
        throw new ProblemException('invalidState', 'Só processo em andamento pode ser suspenso.');
      }
      await tx.execute(sql`
        update contracts.workflow_instances set status = 'suspensa', status_reason = ${reason},
          lock_version = lock_version + 1, updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.engine.event(tx, tenant, {
        instanceId: id,
        type: 'suspensao',
        justification: reason,
      });
      return this.load(tx, tenant, id);
    });
  }

  /** Retoma o processo; o prazo da tarefa aberta anda os dias corridos da suspensão. */
  @Post('workflow-instances/:id/resume')
  @RequirePermission(WORKFLOW_ASSIGN)
  @ZodBody(workflowReasonSchema)
  resume(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<WorkflowInstanceDetail> {
    const { reason } = parseBody(workflowReasonSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const instance = await this.engine.lockInstance(tx, id);
      await this.load(tx, tenant, id);
      if (instance.status !== 'suspensa') {
        throw new ProblemException('invalidState', 'O processo não está suspenso.');
      }
      await tx.execute(sql`
        update contracts.workflow_tasks t
        set due_on = t.due_on + (${TODAY} - (
          select (e.created_at at time zone 'America/Sao_Paulo')::date
          from contracts.workflow_events e
          where e.instance_id = t.instance_id and e.event_type = 'suspensao'
          order by e.created_at desc limit 1)),
          lock_version = lock_version + 1
        where t.instance_id = ${id} and t.due_on is not null
          and t.status in ('pendente', 'em_andamento')`);
      await tx.execute(sql`
        update contracts.workflow_instances set status = 'em_andamento', status_reason = null,
          lock_version = lock_version + 1, updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.engine.event(tx, tenant, {
        instanceId: id,
        type: 'retomada',
        justification: reason,
      });
      return this.load(tx, tenant, id);
    });
  }

  @Post('workflow-instances/:id/cancel')
  @RequirePermission(WORKFLOW_CANCEL)
  @ZodBody(workflowReasonSchema)
  cancel(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<WorkflowInstanceDetail> {
    const { reason } = parseBody(workflowReasonSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const instance = await this.engine.lockInstance(tx, id);
      await this.load(tx, tenant, id);
      if (!['em_andamento', 'aguardando_complementacao', 'suspensa'].includes(instance.status)) {
        throw new ProblemException('invalidState', 'O processo já terminou.');
      }
      await this.engine.finish(tx, tenant, instance, 'cancelada', reason);
      await this.audit.record(tx, tenant, {
        action: 'workflow_instance.cancelled',
        entityType: 'workflow_instance',
        entityId: id,
        reason,
      });
      return this.load(tx, tenant, id);
    });
  }

  // ------------------------------------------------------------ apoio

  private async claimTask(tx: Transaction, tenant: TenantRequestContext, task: TaskRow) {
    await tx.execute(sql`
      update contracts.workflow_tasks
      set claimed_by_membership_id = ${tenant.membershipId}, claimed_at = now(),
        status = case when status = 'pendente' then 'em_andamento' else status end,
        lock_version = lock_version + 1
      where id = ${task.id}`);
    await this.engine.event(tx, tenant, {
      instanceId: task.instance_id,
      type: 'recebimento',
      taskId: task.id,
      stageId: task.stage_id,
    });
    const { rows } = await tx.execute<{ document_id: string | null }>(sql`
      select document_id from contracts.workflow_instances where id = ${task.instance_id}`);
    if (rows[0]?.document_id) {
      await this.engine.setReview(
        tx,
        tenant,
        rows[0].document_id,
        'em_analise',
        tenant.membershipId,
      );
    }
  }

  private async openTaskFor(tx: Transaction, taskId: string): Promise<TaskRow> {
    const task = await this.engine.lockTask(tx, taskId);
    if (!['pendente', 'em_andamento', 'aguardando_complementacao'].includes(task.status)) {
      throw new ProblemException('invalidState', 'A tarefa já foi encerrada.');
    }
    return task;
  }

  /**
   * Processos visíveis (alias `w`): alcance de `contracts:workflow:read` pela unidade, ou
   * participação (iniciou, está ou esteve com uma tarefa). Análise de documento exige ver o
   * documento, salvo para quem participa.
   */
  private async visibility(tx: Transaction, tenant: TenantRequestContext): Promise<SQL> {
    const me = tenant.membershipId;
    const participant = sql`(w.started_by_membership_id = ${me} or exists (
      select 1 from contracts.workflow_tasks t where t.instance_id = w.id and (
        ${this.engine.designated(tenant)} or t.claimed_by_membership_id = ${me}
        or t.decided_by_membership_id = ${me})))`;
    const scope = await this.access.scopeFor(tx, me, WORKFLOW_READ);
    let byScope: SQL = sql`false`;
    if (scope?.unrestricted) byScope = sql`true`;
    else if (scope) {
      const units = `{${scope.unitIds.join(',')}}`;
      const orgs = `{${scope.organizationIds.join(',')}}`;
      byScope = sql`(w.organizational_unit_id = any(${units}::uuid[])
        or (select ou.organization_id from core.organizational_units ou
            where ou.id = w.organizational_unit_id) = any(${orgs}::uuid[]))`;
    }
    const docVisible = await this.documents.visibility(tx, tenant);
    return sql`((${byScope} and (w.document_id is null or exists (
        select 1 from contracts.document_index i where i.id = w.document_id and ${docVisible})))
      or ${participant})`;
  }

  private async load(
    tx: Transaction,
    tenant: TenantRequestContext,
    id: string,
  ): Promise<WorkflowInstanceDetail> {
    const where = await this.visibility(tx, tenant);
    const { rows } = await tx.execute<SummaryRow>(sql`
      select ${SUMMARY_COLUMNS} from contracts.workflow_instances w ${SUMMARY_JOINS}
      where w.id = ${id} and ${where}`);
    const r = rows[0];
    if (!r) throw new ProblemException('notFound', 'Processo não encontrado.');
    const { rows: tasks } = await tx.execute<
      TaskRow & {
        stage_code: string;
        stage_name: string;
        stage_type: WorkflowTask['stage']['stageType'];
        claimed_name: string | null;
        decided_name: string | null;
        decided_by: string | null;
        decided_at: string | null;
        outcome: WorkflowTask['outcome'];
        justification: string | null;
        created_at: string;
        overdue: boolean;
        designated: boolean;
        assignee_label: string | null;
      }
    >(sql`
      select t.id, t.instance_id, t.stage_id, t.status, t.assignee_type, t.assignee_membership_id,
        t.assignee_role_id, t.assignee_unit_id, t.claimed_by_membership_id, t.due_on::text as due_on,
        t.lock_version, s.code as stage_code, s.name as stage_name, s.stage_type,
        cu.full_name as claimed_name, du.full_name as decided_name, t.decided_by, t.decided_at,
        t.outcome, t.justification, t.created_at,
        (t.due_on < ${TODAY} and t.status in ('pendente', 'em_andamento')) as overdue,
        ${this.engine.designated(tenant)} as designated,
        coalesce(au.full_name, r.name, ou.name) as assignee_label
      from contracts.workflow_tasks t
      join contracts.workflow_stages s on s.id = t.stage_id
      left join core.memberships cm on cm.id = t.claimed_by_membership_id
      left join core.users cu on cu.id = cm.user_id
      left join core.users du on du.id = t.decided_by
      left join core.memberships am on am.id = t.assignee_membership_id
      left join core.users au on au.id = am.user_id
      left join core.roles r on r.id = t.assignee_role_id
      left join core.organizational_units ou on ou.id = t.assignee_unit_id
      where t.instance_id = ${id}
      order by t.created_at, t.id`);
    const { rows: events } = await tx.execute<{
      id: string;
      event_type: WorkflowEvent['type'];
      stage_name: string | null;
      actor_user_id: string | null;
      actor_name: string | null;
      from_assignee: string | null;
      to_assignee: string | null;
      justification: string | null;
      document_ids: string[];
      created_at: string;
    }>(sql`
      select e.id, e.event_type, s.name as stage_name, e.actor_user_id, u.full_name as actor_name,
        e.from_assignee, e.to_assignee, e.justification, e.document_ids, e.created_at
      from contracts.workflow_events e
      left join contracts.workflow_stages s on s.id = e.stage_id
      left join core.users u on u.id = e.actor_user_id
      where e.instance_id = ${id}
      order by e.created_at, e.id`);
    const stages: StageRow[] = await this.engine.stages(tx, r.version_id);
    const ctx = {
      amount: r.amount === null ? null : Number(r.amount),
      categoryId: null as string | null,
      documentKind: null as string | null,
      unitId: r.unit_id,
    };
    const { rows: c } = await tx.execute<{
      category_id: string | null;
      document_kind: string | null;
    }>(sql`select category_id, document_kind from contracts.workflow_instances where id = ${id}`);
    ctx.categoryId = c[0]!.category_id;
    ctx.documentKind = c[0]!.document_kind;
    const skippedCodes = new Set<string>();
    {
      let cur: StageRow | null = null;
      for (let guard = 0; guard <= stages.length; guard++) {
        const skipped: StageRow[] = [];
        cur = nextOnApprove(stages, cur, ctx, skipped);
        for (const s of skipped) skippedCodes.add(s.code);
        if (!cur) break;
      }
    }
    const open = ['em_andamento', 'aguardando_complementacao', 'suspensa'].includes(r.status);
    return {
      ...toSummary(r),
      notes: r.notes,
      amount: r.amount,
      statusReason: r.status_reason,
      version: r.lock_version,
      tasks: tasks.map((t) => {
        const isOpen =
          ['pendente', 'em_andamento'].includes(t.status) && r.status === 'em_andamento';
        const free =
          !t.claimed_by_membership_id || t.claimed_by_membership_id === tenant.membershipId;
        return {
          id: t.id,
          stage: {
            id: t.stage_id,
            code: t.stage_code,
            name: t.stage_name,
            stageType: t.stage_type,
          },
          status: t.status as WorkflowTask['status'],
          assignee: {
            type: t.assignee_type,
            id: (t.assignee_membership_id ?? t.assignee_role_id ?? t.assignee_unit_id)!,
            label: t.assignee_label ?? '',
          },
          claimedBy: t.claimed_by_membership_id
            ? { id: t.claimed_by_membership_id, name: t.claimed_name ?? '' }
            : null,
          dueOn: t.due_on,
          overdue: t.overdue,
          outcome: t.outcome,
          decidedBy: t.decided_by ? { id: t.decided_by, name: t.decided_name ?? '' } : null,
          decidedAt: t.decided_at ? new Date(t.decided_at).toISOString() : null,
          justification: t.justification,
          version: t.lock_version,
          createdAt: new Date(t.created_at).toISOString(),
          canDecide: isOpen && t.designated && free,
          canClaim:
            isOpen && t.designated && t.assignee_type !== 'pessoa' && !t.claimed_by_membership_id,
        };
      }),
      events: events.map((e) => ({
        id: e.id,
        type: e.event_type,
        stageName: e.stage_name,
        actor: e.actor_user_id ? { id: e.actor_user_id, name: e.actor_name ?? '' } : null,
        fromAssignee: e.from_assignee,
        toAssignee: e.to_assignee,
        justification: e.justification,
        documentIds: e.document_ids,
        createdAt: new Date(e.created_at).toISOString(),
      })),
      stages: stages.map((s) => ({
        code: s.code,
        name: s.name,
        skipped: skippedCodes.has(s.code),
        current: open && s.id === r.stage_id,
      })),
    };
  }
}
