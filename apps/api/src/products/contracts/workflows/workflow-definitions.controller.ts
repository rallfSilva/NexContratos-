import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  type SpecializedWorkflow,
  type WorkflowDefinitionDetail,
  type WorkflowDefinitionSummary,
  type WorkflowPreviewStep,
  type WorkflowStage,
  type WorkflowVersion,
  workflowDefinitionInputSchema,
  workflowDefinitionUpdateSchema,
  workflowPreviewSchema,
  workflowStagesSchema,
} from '@nexmind/contracts';
import { type Transaction, sql } from '@nexmind/database';
import { ZodBody } from '../../../common/openapi/openapi';
import { RequireModule, RequirePermission } from '../../../common/policy/access-policy.decorators';
import { fieldError, isUniqueViolation } from '../../../common/problem/db-errors';
import { ProblemException } from '../../../common/problem/problem.exception';
import { parseBody } from '../../../common/validation/zod';
import { AuditService } from '../../../core/audit/audit.service';
import type { TenantRequestContext } from '../../../core/auth/auth.types';
import { CurrentTenant } from '../../../core/tenancy/current-tenant.decorator';
import { TenantDb } from '../../../core/tenancy/tenant-db.service';
import {
  type StageRow,
  WORKFLOW_DESIGN,
  WORKFLOW_READ,
  WorkflowEngine,
  nextOnApprove,
  validateStages,
} from './workflow-engine.service';

/** Fluxos das fases 07 e 08: continuam nos próprios módulos e só aparecem listados aqui (9.1). */
const SPECIALIZED: SpecializedWorkflow[] = [
  {
    code: 'alteracoes',
    name: 'Alterações contratuais',
    module: 'Aditivos e apostilamentos',
    description:
      'Pedido, instrução, análises, decisão e formalização de aditivos, apostilamentos, reajustes, repactuações e reequilíbrios.',
    href: '/contratos/alteracoes',
    configHref: '/contratos/alteracoes/configuracoes',
  },
  {
    code: 'pedidos_ata',
    name: 'Pedidos da ata de registro de preços',
    module: 'Atas de registro de preços',
    description:
      'Adesões, remanejamentos, revisões e cancelamentos de itens da ata, com análise e decisão.',
    href: '/atas/pedidos',
    configHref: '/atas/configuracoes',
  },
];

interface DefinitionRow extends Record<string, unknown> {
  id: string;
  code: string;
  name: string;
  description: string | null;
  subject: WorkflowDefinitionSummary['subject'];
  is_system: boolean;
  active: boolean;
  published_version: number | null;
  has_draft: boolean;
  open_instances: number;
}

const toDefinition = (r: DefinitionRow): WorkflowDefinitionSummary => ({
  id: r.id,
  code: r.code,
  name: r.name,
  description: r.description,
  subject: r.subject,
  isSystem: r.is_system,
  active: r.active,
  publishedVersion: r.published_version,
  hasDraft: r.has_draft,
  openInstances: r.open_instances,
});

const DEFINITION_COLUMNS = sql`
  d.id, d.code, d.name, d.description, d.subject, d.is_system, d.active,
  (select v.version from contracts.workflow_definition_versions v
   where v.definition_id = d.id and v.status = 'publicada') as published_version,
  exists (select 1 from contracts.workflow_definition_versions v
          where v.definition_id = d.id and v.status = 'rascunho') as has_draft,
  (select count(*)::int from contracts.workflow_instances w
   where w.definition_id = d.id
     and w.status in ('em_andamento', 'aguardando_complementacao', 'suspensa')) as open_instances`;

/**
 * Modelos do fluxo genérico (construtor estruturado, decisão D8): lista ordenada de etapas,
 * validação antes de publicar e pré-visualização do caminho. Versão publicada não muda; editar é
 * criar um rascunho novo a partir dela.
 */
@ApiTags('fluxos')
@Controller({ version: '1' })
@RequireModule('contracts.workflows')
export class WorkflowDefinitionsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly engine: WorkflowEngine,
  ) {}

  @Get('workflow-specialized')
  @RequirePermission(WORKFLOW_READ)
  specialized(): { items: SpecializedWorkflow[] } {
    return { items: SPECIALIZED };
  }

  @Get('workflow-definitions')
  @RequirePermission(WORKFLOW_READ)
  list(
    @CurrentTenant() tenant: TenantRequestContext,
  ): Promise<{ items: WorkflowDefinitionSummary[] }> {
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx.execute<DefinitionRow>(sql`
        select ${DEFINITION_COLUMNS} from contracts.workflow_definitions d
        order by d.active desc, d.name`);
      return { items: rows.map(toDefinition) };
    });
  }

  @Get('workflow-definitions/:id')
  @RequirePermission(WORKFLOW_READ)
  detail(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<WorkflowDefinitionDetail> {
    return this.tenantDb.run(tenant, (tx) => this.load(tx, id));
  }

  /** Modelo novo, com um rascunho vazio para as etapas. */
  @Post('workflow-definitions')
  @RequirePermission(WORKFLOW_DESIGN)
  @ZodBody(workflowDefinitionInputSchema)
  create(
    @CurrentTenant() tenant: TenantRequestContext,
    @Body() raw: unknown,
  ): Promise<WorkflowDefinitionDetail> {
    const body = parseBody(workflowDefinitionInputSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const { rows } = await tx
        .execute<{ id: string }>(
          sql`
          insert into contracts.workflow_definitions (tenant_id, code, name, description, subject,
            created_by, updated_by)
          values (${tenant.tenantId}, ${body.code}, ${body.name}, ${body.description ?? null},
            ${body.subject}, ${tenant.userId}, ${tenant.userId})
          returning id`,
        )
        .catch((e: unknown) => {
          if (isUniqueViolation(e)) fieldError('code', 'já existe modelo com este código');
          throw e;
        });
      const id = rows[0]!.id;
      await tx.execute(sql`
        insert into contracts.workflow_definition_versions (tenant_id, definition_id, version,
          created_by, updated_by)
        values (${tenant.tenantId}, ${id}, 1, ${tenant.userId}, ${tenant.userId})`);
      await this.audit.record(tx, tenant, {
        action: 'workflow_definition.created',
        entityType: 'workflow_definition',
        entityId: id,
        after: body,
      });
      return this.load(tx, id);
    });
  }

  @Patch('workflow-definitions/:id')
  @RequirePermission(WORKFLOW_DESIGN)
  @ZodBody(workflowDefinitionUpdateSchema)
  update(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() raw: unknown,
  ): Promise<WorkflowDefinitionDetail> {
    const body = parseBody(workflowDefinitionUpdateSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const before = await this.load(tx, id);
      await tx.execute(sql`
        update contracts.workflow_definitions set
          name = coalesce(${body.name ?? null}, name),
          description = case when ${body.description !== undefined}
            then ${body.description ?? null} else description end,
          active = coalesce(${body.active ?? null}::boolean, active),
          updated_by = ${tenant.userId}
        where id = ${id}`);
      await this.audit.record(tx, tenant, {
        action: 'workflow_definition.updated',
        entityType: 'workflow_definition',
        entityId: id,
        before: { name: before.name, description: before.description, active: before.active },
        after: body,
      });
      return this.load(tx, id);
    });
  }

  /** Rascunho novo copiando as etapas da versão publicada. */
  @Post('workflow-definitions/:id/drafts')
  @RequirePermission(WORKFLOW_DESIGN)
  draft(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<WorkflowDefinitionDetail> {
    return this.tenantDb.run(tenant, async (tx) => {
      const def = await this.load(tx, id);
      if (def.hasDraft) {
        throw new ProblemException('conflict', 'Este modelo já tem um rascunho em edição.');
      }
      const published = def.versions.find((v) => v.status === 'publicada');
      const next = Math.max(0, ...def.versions.map((v) => v.version)) + 1;
      const { rows } = await tx.execute<{ id: string }>(sql`
        insert into contracts.workflow_definition_versions (tenant_id, definition_id, version,
          created_by, updated_by)
        values (${tenant.tenantId}, ${id}, ${next}, ${tenant.userId}, ${tenant.userId})
        returning id`);
      if (published) {
        await tx.execute(sql`
          insert into contracts.workflow_stages (tenant_id, version_id, position, code, name,
            stage_type, assignee_type, assignee_membership_id, assignee_role_id, assignee_unit_id,
            due_days, due_business_days, escalate_after_days, next_on_approve, next_on_return,
            allow_reject, allow_complement, condition_type, condition_value, instructions)
          select tenant_id, ${rows[0]!.id}, position, code, name, stage_type, assignee_type,
            assignee_membership_id, assignee_role_id, assignee_unit_id, due_days,
            due_business_days, escalate_after_days, next_on_approve, next_on_return,
            allow_reject, allow_complement, condition_type, condition_value, instructions
          from contracts.workflow_stages where version_id = ${published.id}`);
      }
      await this.audit.record(tx, tenant, {
        action: 'workflow_definition.draft_created',
        entityType: 'workflow_definition',
        entityId: id,
        after: { version: next },
      });
      return this.load(tx, id);
    });
  }

  /** Substitui as etapas do rascunho (lista ordenada). */
  @Put('workflow-definition-versions/:versionId/stages')
  @RequirePermission(WORKFLOW_DESIGN)
  @ZodBody(workflowStagesSchema)
  saveStages(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('versionId', ParseUUIDPipe) versionId: string,
    @Body() raw: unknown,
  ): Promise<WorkflowDefinitionDetail> {
    const body = parseBody(workflowStagesSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const version = await this.lockDraft(tx, versionId);
      const problems = validateStages(
        body.stages.map((s, i) => ({
          code: s.code,
          next_on_approve: s.nextOnApprove ?? null,
          next_on_return: s.nextOnReturn ?? null,
          position: i + 1,
        })),
      );
      for (const [i, s] of body.stages.entries()) {
        problems.push(...(await this.assigneeProblems(tx, i, s)));
        if (s.conditionType === 'valor_acima' && !(Number(s.conditionValue) >= 0)) {
          problems.push(`etapa ${i + 1}: o valor da condição precisa ser um número`);
        }
      }
      if (problems.length) {
        throw new ProblemException('validation', 'Revise as etapas do modelo.', { problems });
      }
      await tx.execute(sql`delete from contracts.workflow_stages where version_id = ${versionId}`);
      for (const [i, s] of body.stages.entries()) {
        await tx.execute(sql`
          insert into contracts.workflow_stages (tenant_id, version_id, position, code, name,
            stage_type, assignee_type, assignee_membership_id, assignee_role_id, assignee_unit_id,
            due_days, due_business_days, escalate_after_days, next_on_approve, next_on_return,
            allow_reject, allow_complement, condition_type, condition_value, instructions)
          values (${tenant.tenantId}, ${versionId}, ${i + 1}, ${s.code}, ${s.name}, ${s.stageType},
            ${s.assigneeType}, ${s.assigneeType === 'pessoa' ? s.assigneeId! : null},
            ${s.assigneeType === 'perfil' ? s.assigneeId! : null},
            ${s.assigneeType === 'unidade' ? s.assigneeId! : null}, ${s.dueDays},
            ${s.dueBusinessDays}, ${s.escalateAfterDays}, ${s.nextOnApprove ?? null},
            ${s.nextOnReturn ?? null}, ${s.allowReject}, ${s.allowComplement},
            ${s.conditionType ?? null}, ${s.conditionType ? (s.conditionValue ?? null) : null},
            ${s.instructions ?? null})`);
      }
      await tx.execute(sql`
        update contracts.workflow_definition_versions
        set notes = ${body.notes ?? null}, updated_by = ${tenant.userId} where id = ${versionId}`);
      await this.audit.record(tx, tenant, {
        action: 'workflow_definition.stages_saved',
        entityType: 'workflow_definition',
        entityId: version.definition_id,
        after: { versionId, stages: body.stages },
      });
      return this.load(tx, version.definition_id);
    });
  }

  /** Publica o rascunho; a versão publicada anterior é retirada (processos em curso seguem nela). */
  @Post('workflow-definition-versions/:versionId/publish')
  @RequirePermission(WORKFLOW_DESIGN)
  publish(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('versionId', ParseUUIDPipe) versionId: string,
  ): Promise<WorkflowDefinitionDetail> {
    return this.tenantDb.run(tenant, async (tx) => {
      const version = await this.lockDraft(tx, versionId);
      const stages = await this.engine.stages(tx, versionId);
      if (!stages.length) {
        throw new ProblemException('invalidState', 'Inclua ao menos uma etapa antes de publicar.');
      }
      const problems = validateStages(stages);
      for (const s of stages) {
        problems.push(
          ...(await this.assigneeProblems(tx, s.position - 1, {
            assigneeType: s.assignee_type,
            assigneeId: s.assignee_membership_id ?? s.assignee_role_id ?? s.assignee_unit_id,
          })),
        );
      }
      if (problems.length) {
        throw new ProblemException('validation', 'Revise as etapas do modelo.', { problems });
      }
      await tx.execute(sql`
        update contracts.workflow_definition_versions set status = 'retirada',
          updated_by = ${tenant.userId}
        where definition_id = ${version.definition_id} and status = 'publicada'`);
      await tx.execute(sql`
        update contracts.workflow_definition_versions
        set status = 'publicada', published_at = now(), published_by = ${tenant.userId},
          updated_by = ${tenant.userId}
        where id = ${versionId}`);
      await this.audit.record(tx, tenant, {
        action: 'workflow_definition.published',
        entityType: 'workflow_definition',
        entityId: version.definition_id,
        after: { versionId, version: version.version },
      });
      return this.load(tx, version.definition_id);
    });
  }

  /** Caminho de aprovação para os dados informados (etapas dispensadas marcadas). */
  @Post('workflow-definition-versions/:versionId/preview')
  @RequirePermission(WORKFLOW_READ)
  @ZodBody(workflowPreviewSchema)
  preview(
    @CurrentTenant() tenant: TenantRequestContext,
    @Param('versionId', ParseUUIDPipe) versionId: string,
    @Body() raw: unknown,
  ): Promise<{ steps: WorkflowPreviewStep[]; problems: string[] }> {
    const body = parseBody(workflowPreviewSchema, raw);
    return this.tenantDb.run(tenant, async (tx) => {
      const stages = await this.engine.stages(tx, versionId);
      const problems = validateStages(stages);
      if (problems.length) return { steps: [], problems };
      const ctx = {
        amount: body.amount ?? null,
        categoryId: body.categoryId ?? null,
        documentKind: body.documentKind ?? null,
        unitId: body.unitId ?? null,
      };
      const steps: WorkflowPreviewStep[] = [];
      let cur: StageRow | null = null;
      for (let guard = 0; guard <= stages.length; guard++) {
        const skipped: StageRow[] = [];
        cur = nextOnApprove(stages, cur, ctx, skipped);
        for (const s of skipped) steps.push({ code: s.code, name: s.name, skipped: true });
        if (!cur) break;
        steps.push({ code: cur.code, name: cur.name, skipped: false });
      }
      return { steps, problems };
    });
  }

  private async assigneeProblems(
    tx: Transaction,
    index: number,
    s: { assigneeType: string; assigneeId?: string | null },
  ): Promise<string[]> {
    const id = s.assigneeId ?? null;
    if (s.assigneeType === 'iniciador') return [];
    const query =
      s.assigneeType === 'pessoa'
        ? sql`select 1 from core.memberships where id = ${id} and status = 'active'`
        : s.assigneeType === 'perfil'
          ? sql`select 1 from core.roles where id = ${id}`
          : sql`select 1 from core.organizational_units where id = ${id} and deleted_at is null`;
    const { rows } = await tx.execute(query);
    return rows.length ? [] : [`etapa ${index + 1}: responsável inexistente ou inativo`];
  }

  private async lockDraft(tx: Transaction, versionId: string) {
    const { rows } = await tx.execute<{ definition_id: string; status: string; version: number }>(
      sql`select definition_id, status, version from contracts.workflow_definition_versions
          where id = ${versionId} for update`,
    );
    const v = rows[0];
    if (!v) throw new ProblemException('notFound', 'Versão não encontrada.');
    if (v.status !== 'rascunho') {
      throw new ProblemException(
        'invalidState',
        'Versão publicada não muda: crie um rascunho a partir dela.',
      );
    }
    return v;
  }

  private async load(tx: Transaction, id: string): Promise<WorkflowDefinitionDetail> {
    const { rows } = await tx.execute<DefinitionRow>(sql`
      select ${DEFINITION_COLUMNS} from contracts.workflow_definitions d where d.id = ${id}`);
    if (!rows[0]) throw new ProblemException('notFound', 'Modelo não encontrado.');
    const { rows: versions } = await tx.execute<{
      id: string;
      version: number;
      status: WorkflowVersion['status'];
      notes: string | null;
      published_at: string | null;
    }>(sql`
      select id, version, status, notes, published_at
      from contracts.workflow_definition_versions where definition_id = ${id}
      order by version desc`);
    const out: WorkflowVersion[] = [];
    for (const v of versions) {
      const { rows: stages } = await tx.execute<StageRow & { assignee_label: string | null }>(sql`
        select s.*, coalesce(u.full_name, r.name, ou.name) as assignee_label
        from contracts.workflow_stages s
        left join core.memberships m on m.id = s.assignee_membership_id
        left join core.users u on u.id = m.user_id
        left join core.roles r on r.id = s.assignee_role_id
        left join core.organizational_units ou on ou.id = s.assignee_unit_id
        where s.version_id = ${v.id} order by s.position`);
      out.push({
        id: v.id,
        version: v.version,
        status: v.status,
        notes: v.notes,
        publishedAt: v.published_at ? new Date(v.published_at).toISOString() : null,
        stages: stages.map((s): WorkflowStage => ({
          id: s.id,
          position: s.position,
          code: s.code,
          name: s.name,
          stageType: s.stage_type,
          assigneeType: s.assignee_type,
          assignee:
            s.assignee_type === 'iniciador'
              ? null
              : {
                  id: (s.assignee_membership_id ?? s.assignee_role_id ?? s.assignee_unit_id)!,
                  label: s.assignee_label ?? '',
                },
          dueDays: s.due_days,
          dueBusinessDays: s.due_business_days,
          escalateAfterDays: s.escalate_after_days,
          nextOnApprove: s.next_on_approve,
          nextOnReturn: s.next_on_return,
          allowReject: s.allow_reject,
          allowComplement: s.allow_complement,
          conditionType: s.condition_type,
          conditionValue: s.condition_value,
          instructions: s.instructions,
        })),
      });
    }
    return { ...toDefinition(rows[0]), versions: out };
  }
}
