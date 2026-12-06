import { Injectable } from '@nestjs/common';
import {
  WORKFLOW_DECISION_STAGES,
  type WorkflowConditionType,
  type WorkflowEventType,
  type WorkflowOutcome,
  type WorkflowStageType,
} from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';
import { ProblemException } from '../../../common/problem/problem.exception';
import { AccessService } from '../../../core/access/access.service';
import { SegregationOfDutiesService } from '../../../core/access/sod.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { TODAY } from '../documents/document-query';

export const WORKFLOW_READ = 'contracts:workflow:read';
export const WORKFLOW_DESIGN = 'contracts:workflow:design';
export const WORKFLOW_START = 'contracts:workflow:start';
export const WORKFLOW_ASSIGN = 'contracts:workflow:assign';
export const WORKFLOW_CANCEL = 'contracts:workflow:cancel';

export interface StageRow extends Record<string, unknown> {
  id: string;
  position: number;
  code: string;
  name: string;
  stage_type: WorkflowStageType;
  assignee_type: 'pessoa' | 'perfil' | 'unidade' | 'iniciador';
  assignee_membership_id: string | null;
  assignee_role_id: string | null;
  assignee_unit_id: string | null;
  due_days: number;
  due_business_days: boolean;
  escalate_after_days: number;
  next_on_approve: string | null;
  next_on_return: string | null;
  allow_reject: boolean;
  allow_complement: boolean;
  condition_type: WorkflowConditionType | null;
  condition_value: string | null;
  instructions: string | null;
}

export interface InstanceRow extends Record<string, unknown> {
  id: string;
  definition_id: string;
  version_id: string;
  number: string;
  subject: 'documento' | 'processo';
  document_id: string | null;
  organizational_unit_id: string | null;
  amount: string | null;
  category_id: string | null;
  document_kind: string | null;
  status: string;
  current_stage_id: string | null;
  started_by: string;
  started_by_membership_id: string;
  lock_version: number;
}

export interface TaskRow extends Record<string, unknown> {
  id: string;
  instance_id: string;
  stage_id: string;
  status: string;
  assignee_type: 'pessoa' | 'perfil' | 'unidade';
  assignee_membership_id: string | null;
  assignee_role_id: string | null;
  assignee_unit_id: string | null;
  claimed_by_membership_id: string | null;
  due_on: string | null;
  lock_version: number;
}

/** Dados gravados no início, usados nas condições das etapas. */
export interface WorkflowContext {
  amount: number | null;
  categoryId: string | null;
  documentKind: string | null;
  unitId: string | null;
}

/** Condição de lista fechada; sem condição, a etapa acontece sempre. */
export function conditionHolds(
  stage: Pick<StageRow, 'condition_type' | 'condition_value'>,
  ctx: WorkflowContext,
): boolean {
  const v = stage.condition_value;
  switch (stage.condition_type) {
    case null:
      return true;
    case 'valor_acima':
      return ctx.amount !== null && ctx.amount > Number(v);
    case 'categoria':
      return ctx.categoryId === v;
    case 'tipo_documento':
      return ctx.documentKind === v;
    case 'unidade':
      return ctx.unitId === v;
    default:
      return false;
  }
}

/** Primeira etapa que acontece a partir de `from` (inclusive), andando na direção dada. */
function firstApplicable(
  stages: StageRow[],
  from: number,
  ctx: WorkflowContext,
  step: 1 | -1,
  skipped: StageRow[],
): StageRow | null {
  for (let i = from; i >= 0 && i < stages.length; i += step) {
    if (conditionHolds(stages[i]!, ctx)) return stages[i]!;
    skipped.push(stages[i]!);
  }
  return null;
}

/** Etapa seguinte na aprovação (null: fim do processo). */
export function nextOnApprove(
  stages: StageRow[],
  current: StageRow | null,
  ctx: WorkflowContext,
  skipped: StageRow[] = [],
): StageRow | null {
  if (!current) return firstApplicable(stages, 0, ctx, 1, skipped);
  if (current.next_on_approve) {
    const i = stages.findIndex((s) => s.code === current.next_on_approve);
    return i < 0 ? null : firstApplicable(stages, i, ctx, 1, skipped);
  }
  const i = stages.findIndex((s) => s.id === current.id);
  return firstApplicable(stages, i + 1, ctx, 1, skipped);
}

/** Etapa para onde volta na devolução (null: não há etapa anterior). */
export function nextOnReturn(
  stages: StageRow[],
  current: StageRow,
  ctx: WorkflowContext,
): StageRow | null {
  if (current.next_on_return) {
    const i = stages.findIndex((s) => s.code === current.next_on_return);
    return i < 0 ? null : firstApplicable(stages, i, ctx, -1, []);
  }
  const i = stages.findIndex((s) => s.id === current.id);
  return firstApplicable(stages, i - 1, ctx, -1, []);
}

/**
 * Problemas do conjunto de etapas antes de publicar: código repetido, destino inexistente,
 * etapa sem saída e ciclo sem fim no caminho de aprovação.
 */
export function validateStages(
  stages: Pick<StageRow, 'code' | 'next_on_approve' | 'next_on_return' | 'position'>[],
): string[] {
  const problems: string[] = [];
  const codes = stages.map((s) => s.code);
  const dup = codes.filter((c, i) => codes.indexOf(c) !== i);
  if (dup.length) problems.push(`código de etapa repetido: ${[...new Set(dup)].join(', ')}`);
  for (const s of stages) {
    if (s.next_on_approve && !codes.includes(s.next_on_approve)) {
      problems.push(`a etapa ${s.code} aponta para ${s.next_on_approve}, que não existe`);
    }
    if (s.next_on_return && !codes.includes(s.next_on_return)) {
      problems.push(`a etapa ${s.code} volta para ${s.next_on_return}, que não existe`);
    }
    if (s.next_on_approve === s.code) problems.push(`a etapa ${s.code} aprova para ela mesma`);
  }
  if (problems.length) return problems;
  // caminho de aprovação: de cada etapa, seguir até o fim sem repetir
  const ordered = [...stages].sort((a, b) => a.position - b.position);
  for (const start of ordered) {
    const seen = new Set<string>();
    let cur: (typeof ordered)[number] | undefined = start;
    while (cur) {
      if (seen.has(cur.code)) {
        problems.push(`ciclo sem fim no caminho de aprovação a partir da etapa ${start.code}`);
        break;
      }
      seen.add(cur.code);
      const nextCode: string | null = cur.next_on_approve;
      if (nextCode) cur = ordered.find((s) => s.code === nextCode);
      else cur = ordered[ordered.indexOf(cur) + 1];
    }
    if (problems.length) break;
  }
  return problems;
}

/**
 * Motor do fluxo genérico: abre e encerra tarefas, calcula prazos no calendário do órgão, grava o
 * histórico (só de inserção) e mantém a situação da análise no índice documental.
 */
@Injectable()
export class WorkflowEngine {
  constructor(
    private readonly access: AccessService,
    private readonly sod: SegregationOfDutiesService,
  ) {}

  async stages(tx: Transaction, versionId: string): Promise<StageRow[]> {
    const { rows } = await tx.execute<StageRow>(sql`
      select id, position, code, name, stage_type, assignee_type, assignee_membership_id,
        assignee_role_id, assignee_unit_id, due_days, due_business_days, escalate_after_days,
        next_on_approve, next_on_return, allow_reject, allow_complement, condition_type,
        condition_value, instructions
      from contracts.workflow_stages where version_id = ${versionId}
      order by position`);
    return rows;
  }

  context(i: InstanceRow): WorkflowContext {
    return {
      amount: i.amount === null ? null : Number(i.amount),
      categoryId: i.category_id,
      documentKind: i.document_kind,
      unitId: i.organizational_unit_id,
    };
  }

  async event(
    tx: Transaction,
    tenant: TenantRequestContext,
    e: {
      instanceId: string;
      type: WorkflowEventType;
      taskId?: string | null;
      stageId?: string | null;
      from?: string | null;
      to?: string | null;
      justification?: string | null;
      documentIds?: string[];
      system?: boolean;
    },
  ): Promise<void> {
    await tx.execute(sql`
      insert into contracts.workflow_events (tenant_id, instance_id, task_id, stage_id, event_type,
        actor_user_id, from_assignee, to_assignee, justification, document_ids)
      values (${tenant.tenantId}, ${e.instanceId}, ${e.taskId ?? null}, ${e.stageId ?? null},
        ${e.type}, ${e.system ? null : tenant.userId}, ${e.from ?? null}, ${e.to ?? null},
        ${e.justification ?? null}, ${`{${(e.documentIds ?? []).join(',')}}`}::uuid[])`);
  }

  /** Rótulo do responsável para o histórico ("Perfil: Setor de contratos"). */
  async assigneeLabel(
    tx: Transaction,
    a: {
      assignee_type: string;
      assignee_membership_id: string | null;
      assignee_role_id: string | null;
      assignee_unit_id: string | null;
    },
  ): Promise<string> {
    const { rows } = await tx.execute<{ label: string }>(sql`
      select case ${a.assignee_type}
        when 'pessoa' then (select 'Pessoa: ' || u.full_name from core.memberships m
                            join core.users u on u.id = m.user_id where m.id = ${a.assignee_membership_id})
        when 'perfil' then (select 'Perfil: ' || name from core.roles where id = ${a.assignee_role_id})
        when 'unidade' then (select 'Unidade: ' || name from core.organizational_units
                             where id = ${a.assignee_unit_id})
      end as label`);
    return rows[0]?.label ?? a.assignee_type;
  }

  /** Abre a tarefa da etapa, com o prazo contado no calendário do órgão. */
  async openTask(
    tx: Transaction,
    tenant: TenantRequestContext,
    instance: InstanceRow,
    stage: StageRow,
  ): Promise<string> {
    const assignee =
      stage.assignee_type === 'iniciador'
        ? {
            assignee_type: 'pessoa' as const,
            assignee_membership_id: instance.started_by_membership_id,
            assignee_role_id: null,
            assignee_unit_id: null,
          }
        : {
            assignee_type: stage.assignee_type,
            assignee_membership_id: stage.assignee_membership_id,
            assignee_role_id: stage.assignee_role_id,
            assignee_unit_id: stage.assignee_unit_id,
          };
    const { rows } = await tx.execute<{ id: string }>(sql`
      insert into contracts.workflow_tasks (tenant_id, instance_id, stage_id, assignee_type,
        assignee_membership_id, assignee_role_id, assignee_unit_id, due_on)
      values (${tenant.tenantId}, ${instance.id}, ${stage.id}, ${assignee.assignee_type},
        ${assignee.assignee_membership_id}, ${assignee.assignee_role_id},
        ${assignee.assignee_unit_id},
        core.deadline_on(${TODAY}, ${stage.due_days}, ${stage.due_business_days},
          (select organization_id from core.organizational_units
           where id = ${instance.organizational_unit_id})))
      returning id`);
    await tx.execute(sql`
      update contracts.workflow_instances
      set current_stage_id = ${stage.id}, lock_version = lock_version + 1,
        updated_by = ${tenant.userId}
      where id = ${instance.id}`);
    await this.event(tx, tenant, {
      instanceId: instance.id,
      type: 'encaminhamento',
      taskId: rows[0]!.id,
      stageId: stage.id,
      to: await this.assigneeLabel(tx, assignee),
    });
    return rows[0]!.id;
  }

  /** Vai para a etapa seguinte (ou encerra), registrando as etapas dispensadas pela condição. */
  async advance(
    tx: Transaction,
    tenant: TenantRequestContext,
    instance: InstanceRow,
    current: StageRow | null,
  ): Promise<void> {
    const stages = await this.stages(tx, instance.version_id);
    const skipped: StageRow[] = [];
    const next = nextOnApprove(stages, current, this.context(instance), skipped);
    for (const s of skipped) {
      await this.event(tx, tenant, {
        instanceId: instance.id,
        type: 'etapa_dispensada',
        stageId: s.id,
        justification: 'condição da etapa não atendida pelos dados do início',
        system: true,
      });
    }
    if (next) {
      await this.openTask(tx, tenant, instance, next);
      return;
    }
    await this.finish(tx, tenant, instance, 'aprovada', null);
  }

  async finish(
    tx: Transaction,
    tenant: TenantRequestContext,
    instance: InstanceRow,
    status: 'aprovada' | 'rejeitada' | 'cancelada',
    reason: string | null,
  ): Promise<void> {
    await tx.execute(sql`
      update contracts.workflow_tasks set status = 'cancelada'
      where instance_id = ${instance.id}
        and status in ('pendente', 'em_andamento', 'aguardando_complementacao')`);
    await tx.execute(sql`
      update contracts.workflow_instances
      set status = ${status}, finished_at = now(), current_stage_id = null,
        status_reason = ${reason}, lock_version = lock_version + 1, updated_by = ${tenant.userId}
      where id = ${instance.id}`);
    await this.event(tx, tenant, {
      instanceId: instance.id,
      type: status === 'cancelada' ? 'cancelamento' : 'encerramento',
      justification: reason,
    });
    if (instance.document_id) {
      await this.setReview(
        tx,
        tenant,
        instance.document_id,
        status === 'aprovada' ? 'aprovado' : status === 'rejeitada' ? 'rejeitado' : 'nao_submetido',
        undefined,
      );
    }
  }

  /** Situação da análise no índice (vale para todas as versões do documento). */
  async setReview(
    tx: Transaction,
    tenant: TenantRequestContext,
    documentId: string,
    status: string,
    reviewerMembershipId: string | null | undefined,
  ): Promise<void> {
    await tx.execute(sql`
      update contracts.document_index
      set review_status = ${status},
        reviewer_membership_id = ${
          reviewerMembershipId === undefined
            ? sql`reviewer_membership_id`
            : sql`${reviewerMembershipId}::uuid`
        },
        updated_by = ${tenant.userId}
      where chain_id = (select chain_id from contracts.document_index where id = ${documentId})`);
  }

  /** Predicado SQL: a tarefa (alias `t`) está designada para o vínculo atual. */
  designated(tenant: TenantRequestContext): SQL {
    return sql`(
      t.assignee_membership_id = ${tenant.membershipId}
      or t.assignee_role_id in (
        select ur.role_id from core.user_roles ur
        where ur.membership_id = ${tenant.membershipId}
          and (ur.valid_from is null or ur.valid_from <= current_date)
          and (ur.valid_until is null or ur.valid_until >= current_date))
      or t.assignee_unit_id = (
        select m.organizational_unit_id from core.memberships m where m.id = ${tenant.membershipId}))`;
  }

  async isDesignated(tx: Transaction, tenant: TenantRequestContext, taskId: string) {
    const { rows } = await tx.execute<{ ok: boolean }>(sql`
      select ${this.designated(tenant)} as ok from contracts.workflow_tasks t where t.id = ${taskId}`);
    return rows[0]?.ok === true;
  }

  /** Quem iniciou não decide etapa de aprovação ou autorização (regra do órgão em sod_rules). */
  async assertSegregation(
    tx: Transaction,
    tenant: TenantRequestContext,
    instance: InstanceRow,
    stage: StageRow,
    outcome: WorkflowOutcome,
  ): Promise<void> {
    if (!WORKFLOW_DECISION_STAGES.includes(stage.stage_type)) return;
    if (outcome !== 'aprovar' && outcome !== 'rejeitar') return;
    await this.sod.assertDifferentUsers(
      tx,
      'workflow_start_vs_decide',
      tenant.userId,
      instance.started_by,
    );
  }

  async lockInstance(tx: Transaction, id: string): Promise<InstanceRow> {
    const { rows } = await tx.execute<InstanceRow>(sql`
      select id, definition_id, version_id, number, subject, document_id, organizational_unit_id,
        amount::text as amount, category_id, document_kind, status, current_stage_id, started_by,
        started_by_membership_id, lock_version
      from contracts.workflow_instances where id = ${id} for update`);
    if (!rows[0]) throw new ProblemException('notFound', 'Processo não encontrado.');
    return rows[0];
  }

  async lockTask(tx: Transaction, id: string): Promise<TaskRow> {
    const { rows } = await tx.execute<TaskRow>(sql`
      select id, instance_id, stage_id, status, assignee_type, assignee_membership_id,
        assignee_role_id, assignee_unit_id, claimed_by_membership_id, due_on::text as due_on,
        lock_version
      from contracts.workflow_tasks where id = ${id} for update`);
    if (!rows[0]) throw new ProblemException('notFound', 'Tarefa não encontrada.');
    return rows[0];
  }

  async hasPermission(tx: Transaction, tenant: TenantRequestContext, code: string) {
    return (await this.access.scopeFor(tx, tenant.membershipId, code)) !== null;
  }

  /**
   * Processos visíveis (alias `w`): alcance de leitura do fluxo, com o documento analisado
   * visível, ou participação (iniciou, está designado, assumiu ou decidiu).
   */
  async instanceVisibility(
    tx: Transaction,
    tenant: TenantRequestContext,
    docVisible: SQL,
  ): Promise<SQL> {
    const me = tenant.membershipId;
    const participant = sql`(w.started_by_membership_id = ${me} or exists (
      select 1 from contracts.workflow_tasks t where t.instance_id = w.id and (
        ${this.designated(tenant)} or t.claimed_by_membership_id = ${me}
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
    return sql`((${byScope} and (w.document_id is null or exists (
        select 1 from contracts.document_index i where i.id = w.document_id and ${docVisible})))
      or ${participant})`;
  }
}
