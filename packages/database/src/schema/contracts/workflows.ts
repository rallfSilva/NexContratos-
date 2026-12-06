import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { auditColumns, pk, tstz } from '../core/_columns.js';
import { memberships, roles } from '../core/identity.js';
import { organizationalUnits, tenants } from '../core/tenancy.js';
import { documentCategories, documentIndex } from './documents.js';
import { contracts } from './index.js';

/**
 * Fluxo de trabalho genérico (fase 10, decisões D2, D3, D8 e D9): só para o que não tem fluxo
 * próprio (análise de documento e processo administrativo avulso). Alterações contratuais e atas
 * continuam com os fluxos especializados das fases 07 e 08.
 *
 * Modelo versionado: a versão publicada não muda, e a instância segue a versão em que começou.
 * Etapas em lista ordenada, com próxima etapa por resultado e condição de lista fechada avaliada
 * sobre os dados gravados no início. Sem expressão livre e sem grafo desenhado.
 */

const tenantId = () =>
  uuid()
    .notNull()
    .references(() => tenants.id);

const oneOf = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

export const WORKFLOW_SUBJECTS = ['documento', 'processo'] as const;
export const WORKFLOW_VERSION_STATUSES = ['rascunho', 'publicada', 'retirada'] as const;
export const WORKFLOW_STAGE_TYPES = [
  'inicio',
  'analise_tecnica',
  'analise_administrativa',
  'analise_financeira',
  'analise_juridica',
  'conferencia_documental',
  'aprovacao',
  'autorizacao',
  'complementacao',
  'encerramento',
  'personalizada',
] as const;
export const WORKFLOW_ASSIGNEE_TYPES = ['pessoa', 'perfil', 'unidade', 'iniciador'] as const;
export const WORKFLOW_CONDITION_TYPES = [
  'valor_acima',
  'categoria',
  'tipo_documento',
  'unidade',
] as const;
export const WORKFLOW_INSTANCE_STATUSES = [
  'em_andamento',
  'aguardando_complementacao',
  'suspensa',
  'aprovada',
  'rejeitada',
  'cancelada',
] as const;
export const WORKFLOW_TASK_STATUSES = [
  'pendente',
  'em_andamento',
  'aguardando_complementacao',
  'concluida',
  'devolvida',
  'cancelada',
] as const;
export const WORKFLOW_OUTCOMES = ['aprovar', 'rejeitar', 'devolver', 'complementar'] as const;
export const WORKFLOW_EVENT_TYPES = [
  'criacao',
  'inicio',
  'encaminhamento',
  'recebimento',
  'liberacao',
  'analise',
  'aprovacao',
  'rejeicao',
  'devolucao',
  'complementacao_pedida',
  'complementacao',
  'suspensao',
  'retomada',
  'prorrogacao',
  'cancelamento',
  'encerramento',
  'etapa_dispensada',
  'escalonamento',
] as const;

export const workflowDefinitions = contracts.table(
  'workflow_definitions',
  {
    id: pk(),
    tenantId: tenantId(),
    code: text().notNull(),
    name: text().notNull(),
    description: text(),
    subject: text().notNull(),
    isSystem: boolean().notNull().default(false),
    active: boolean().notNull().default(true),
    ...auditColumns,
  },
  (t) => [
    unique('workflow_definitions_tenant_id_id_key').on(t.tenantId, t.id),
    unique('workflow_definitions_code_key').on(t.tenantId, t.code),
    check('workflow_definitions_subject_check', sql`${t.subject} in (${oneOf(WORKFLOW_SUBJECTS)})`),
    check('workflow_definitions_code_check', sql`${t.code} ~ '^[a-z][a-z0-9_]{1,59}$'`),
    check('workflow_definitions_name_check', sql`length(btrim(${t.name})) between 3 and 120`),
  ],
);

export const workflowDefinitionVersions = contracts.table(
  'workflow_definition_versions',
  {
    id: pk(),
    tenantId: tenantId(),
    definitionId: uuid().notNull(),
    version: integer().notNull(),
    status: text().notNull().default('rascunho'),
    notes: text(),
    publishedAt: tstz(),
    publishedBy: uuid(),
    ...auditColumns,
  },
  (t) => [
    unique('workflow_definition_versions_tenant_id_id_key').on(t.tenantId, t.id),
    unique('workflow_definition_versions_number_key').on(t.definitionId, t.version),
    foreignKey({
      name: 'workflow_definition_versions_definition_fk',
      columns: [t.tenantId, t.definitionId],
      foreignColumns: [workflowDefinitions.tenantId, workflowDefinitions.id],
    }),
    check(
      'workflow_definition_versions_status_check',
      sql`${t.status} in (${oneOf(WORKFLOW_VERSION_STATUSES)})`,
    ),
    /** Uma versão publicada (a vigente) e um rascunho por modelo. */
    uniqueIndex('workflow_definition_versions_published_key')
      .on(t.definitionId)
      .where(sql`${t.status} = 'publicada'`),
    uniqueIndex('workflow_definition_versions_draft_key')
      .on(t.definitionId)
      .where(sql`${t.status} = 'rascunho'`),
  ],
);

export const workflowStages = contracts.table(
  'workflow_stages',
  {
    id: pk(),
    tenantId: tenantId(),
    versionId: uuid().notNull(),
    position: integer().notNull(),
    code: text().notNull(),
    name: text().notNull(),
    stageType: text().notNull(),
    assigneeType: text().notNull(),
    assigneeMembershipId: uuid(),
    assigneeRoleId: uuid(),
    assigneeUnitId: uuid(),
    dueDays: integer().notNull().default(5),
    dueBusinessDays: boolean().notNull().default(true),
    /** Dias depois do vencimento para avisar quem distribui tarefas na unidade. */
    escalateAfterDays: integer().notNull().default(3),
    /** Código da etapa seguinte quando aprovada; vazio, a próxima da lista (ou o fim). */
    nextOnApprove: text(),
    /** Código da etapa para onde volta quando devolvida; vazio, a anterior. */
    nextOnReturn: text(),
    allowReject: boolean().notNull().default(true),
    allowComplement: boolean().notNull().default(true),
    /** Condição para a etapa acontecer; falsa, a etapa é dispensada. */
    conditionType: text(),
    conditionValue: text(),
    instructions: text(),
    createdAt: tstz().defaultNow().notNull(),
  },
  (t) => [
    unique('workflow_stages_tenant_id_id_key').on(t.tenantId, t.id),
    unique('workflow_stages_code_key').on(t.versionId, t.code),
    unique('workflow_stages_position_key').on(t.versionId, t.position),
    foreignKey({
      name: 'workflow_stages_version_fk',
      columns: [t.tenantId, t.versionId],
      foreignColumns: [workflowDefinitionVersions.tenantId, workflowDefinitionVersions.id],
    }),
    foreignKey({
      name: 'workflow_stages_membership_fk',
      columns: [t.tenantId, t.assigneeMembershipId],
      foreignColumns: [memberships.tenantId, memberships.id],
    }),
    foreignKey({
      name: 'workflow_stages_role_fk',
      columns: [t.tenantId, t.assigneeRoleId],
      foreignColumns: [roles.tenantId, roles.id],
    }),
    foreignKey({
      name: 'workflow_stages_unit_fk',
      columns: [t.tenantId, t.assigneeUnitId],
      foreignColumns: [organizationalUnits.tenantId, organizationalUnits.id],
    }),
    check('workflow_stages_type_check', sql`${t.stageType} in (${oneOf(WORKFLOW_STAGE_TYPES)})`),
    check(
      'workflow_stages_assignee_check',
      sql`${t.assigneeType} in (${oneOf(WORKFLOW_ASSIGNEE_TYPES)}) and (
        (${t.assigneeType} = 'pessoa') = (${t.assigneeMembershipId} is not null)
        and (${t.assigneeType} = 'perfil') = (${t.assigneeRoleId} is not null)
        and (${t.assigneeType} = 'unidade') = (${t.assigneeUnitId} is not null))`,
    ),
    check(
      'workflow_stages_condition_check',
      sql`(${t.conditionType} is null and ${t.conditionValue} is null)
        or (${t.conditionType} in (${oneOf(WORKFLOW_CONDITION_TYPES)}) and ${t.conditionValue} is not null)`,
    ),
    check(
      'workflow_stages_days_check',
      sql`${t.dueDays} between 0 and 365 and ${t.escalateAfterDays} between 0 and 365`,
    ),
    check('workflow_stages_code_check', sql`${t.code} ~ '^[a-z][a-z0-9_]{1,59}$'`),
    check('workflow_stages_name_check', sql`length(btrim(${t.name})) between 2 and 120`),
  ],
);

export const workflowInstances = contracts.table(
  'workflow_instances',
  {
    id: pk(),
    tenantId: tenantId(),
    definitionId: uuid().notNull(),
    versionId: uuid().notNull(),
    number: text().notNull(),
    title: text().notNull(),
    subject: text().notNull(),
    /** Documento analisado (linha do índice, versão vigente no início). */
    documentId: uuid(),
    processNumber: text(),
    organizationalUnitId: uuid(),
    /** Dados gravados no início para as condições das etapas. */
    amount: numeric({ precision: 18, scale: 2 }),
    categoryId: uuid(),
    documentKind: text(),
    notes: text(),
    status: text().notNull().default('em_andamento'),
    currentStageId: uuid(),
    startedBy: uuid().notNull(),
    startedByMembershipId: uuid().notNull(),
    finishedAt: tstz(),
    statusReason: text(),
    /** Versão otimista. */
    lockVersion: integer().notNull().default(1),
    context: jsonb()
      .notNull()
      .default(sql`'{}'::jsonb`),
    ...auditColumns,
  },
  (t) => [
    unique('workflow_instances_tenant_id_id_key').on(t.tenantId, t.id),
    unique('workflow_instances_number_key').on(t.tenantId, t.number),
    foreignKey({
      name: 'workflow_instances_definition_fk',
      columns: [t.tenantId, t.definitionId],
      foreignColumns: [workflowDefinitions.tenantId, workflowDefinitions.id],
    }),
    foreignKey({
      name: 'workflow_instances_version_fk',
      columns: [t.tenantId, t.versionId],
      foreignColumns: [workflowDefinitionVersions.tenantId, workflowDefinitionVersions.id],
    }),
    foreignKey({
      name: 'workflow_instances_document_fk',
      columns: [t.tenantId, t.documentId],
      foreignColumns: [documentIndex.tenantId, documentIndex.id],
    }),
    foreignKey({
      name: 'workflow_instances_unit_fk',
      columns: [t.tenantId, t.organizationalUnitId],
      foreignColumns: [organizationalUnits.tenantId, organizationalUnits.id],
    }),
    foreignKey({
      name: 'workflow_instances_category_fk',
      columns: [t.tenantId, t.categoryId],
      foreignColumns: [documentCategories.tenantId, documentCategories.id],
    }),
    foreignKey({
      name: 'workflow_instances_stage_fk',
      columns: [t.tenantId, t.currentStageId],
      foreignColumns: [workflowStages.tenantId, workflowStages.id],
    }),
    foreignKey({
      name: 'workflow_instances_starter_fk',
      columns: [t.tenantId, t.startedByMembershipId],
      foreignColumns: [memberships.tenantId, memberships.id],
    }),
    check(
      'workflow_instances_status_check',
      sql`${t.status} in (${oneOf(WORKFLOW_INSTANCE_STATUSES)})`,
    ),
    check('workflow_instances_subject_check', sql`${t.subject} in (${oneOf(WORKFLOW_SUBJECTS)})`),
    check(
      'workflow_instances_document_check',
      sql`(${t.subject} = 'documento') = (${t.documentId} is not null)`,
    ),
    check('workflow_instances_title_check', sql`length(btrim(${t.title})) between 3 and 300`),
    /** Um documento tem no máximo uma análise em curso. */
    uniqueIndex('workflow_instances_open_document_key')
      .on(t.documentId)
      .where(
        sql`${t.documentId} is not null and ${t.status} in ('em_andamento', 'aguardando_complementacao', 'suspensa')`,
      ),
    index('workflow_instances_status_idx').on(t.tenantId, t.status),
  ],
);

export const workflowTasks = contracts.table(
  'workflow_tasks',
  {
    id: pk(),
    tenantId: tenantId(),
    instanceId: uuid().notNull(),
    stageId: uuid().notNull(),
    status: text().notNull().default('pendente'),
    assigneeType: text().notNull(),
    assigneeMembershipId: uuid(),
    assigneeRoleId: uuid(),
    assigneeUnitId: uuid(),
    /** Quem assumiu a tarefa de perfil ou unidade. */
    claimedByMembershipId: uuid(),
    claimedAt: tstz(),
    dueOn: date({ mode: 'string' }),
    outcome: text(),
    decidedBy: uuid(),
    decidedByMembershipId: uuid(),
    decidedAt: tstz(),
    justification: text(),
    escalatedAt: tstz(),
    lockVersion: integer().notNull().default(1),
    createdAt: tstz().defaultNow().notNull(),
    updatedAt: tstz().defaultNow().notNull(),
  },
  (t) => [
    unique('workflow_tasks_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'workflow_tasks_instance_fk',
      columns: [t.tenantId, t.instanceId],
      foreignColumns: [workflowInstances.tenantId, workflowInstances.id],
    }),
    foreignKey({
      name: 'workflow_tasks_stage_fk',
      columns: [t.tenantId, t.stageId],
      foreignColumns: [workflowStages.tenantId, workflowStages.id],
    }),
    foreignKey({
      name: 'workflow_tasks_membership_fk',
      columns: [t.tenantId, t.assigneeMembershipId],
      foreignColumns: [memberships.tenantId, memberships.id],
    }),
    foreignKey({
      name: 'workflow_tasks_role_fk',
      columns: [t.tenantId, t.assigneeRoleId],
      foreignColumns: [roles.tenantId, roles.id],
    }),
    foreignKey({
      name: 'workflow_tasks_unit_fk',
      columns: [t.tenantId, t.assigneeUnitId],
      foreignColumns: [organizationalUnits.tenantId, organizationalUnits.id],
    }),
    foreignKey({
      name: 'workflow_tasks_claimed_fk',
      columns: [t.tenantId, t.claimedByMembershipId],
      foreignColumns: [memberships.tenantId, memberships.id],
    }),
    check('workflow_tasks_status_check', sql`${t.status} in (${oneOf(WORKFLOW_TASK_STATUSES)})`),
    check(
      'workflow_tasks_assignee_check',
      sql`${t.assigneeType} in ('pessoa', 'perfil', 'unidade') and (
        (${t.assigneeType} = 'pessoa') = (${t.assigneeMembershipId} is not null)
        and (${t.assigneeType} = 'perfil') = (${t.assigneeRoleId} is not null)
        and (${t.assigneeType} = 'unidade') = (${t.assigneeUnitId} is not null))`,
    ),
    check(
      'workflow_tasks_outcome_check',
      sql`${t.outcome} is null or ${t.outcome} in (${oneOf(WORKFLOW_OUTCOMES)})`,
    ),
    /** Uma tarefa aberta por instância. */
    uniqueIndex('workflow_tasks_open_key')
      .on(t.instanceId)
      .where(sql`${t.status} in ('pendente', 'em_andamento', 'aguardando_complementacao')`),
    index('workflow_tasks_assignee_idx').on(t.tenantId, t.status),
  ],
);

/** Histórico só de inserção. */
export const workflowEvents = contracts.table(
  'workflow_events',
  {
    id: pk(),
    tenantId: tenantId(),
    instanceId: uuid().notNull(),
    taskId: uuid(),
    stageId: uuid(),
    eventType: text().notNull(),
    actorUserId: uuid(),
    fromAssignee: text(),
    toAssignee: text(),
    justification: text(),
    documentIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    createdAt: tstz().defaultNow().notNull(),
  },
  (t) => [
    unique('workflow_events_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'workflow_events_instance_fk',
      columns: [t.tenantId, t.instanceId],
      foreignColumns: [workflowInstances.tenantId, workflowInstances.id],
    }),
    foreignKey({
      name: 'workflow_events_task_fk',
      columns: [t.tenantId, t.taskId],
      foreignColumns: [workflowTasks.tenantId, workflowTasks.id],
    }),
    check('workflow_events_type_check', sql`${t.eventType} in (${oneOf(WORKFLOW_EVENT_TYPES)})`),
    index('workflow_events_instance_idx').on(t.tenantId, t.instanceId, t.createdAt),
  ],
);

/**
 * Minhas tarefas (fase 10, §10): "assumir" uma pendência de perfil, unidade ou designação dos
 * módulos que não têm tarefa própria (alterações, pedidos da ata, notas, comunicações,
 * providências e inspeções). Uma linha por pendência; `step_key` identifica a etapa em que foi
 * assumida, e a trava deixa de valer quando a pendência muda de etapa. As tarefas do fluxo
 * genérico usam `workflow_tasks.claimed_by_membership_id`.
 */
export const TASK_CLAIM_SOURCES = [
  'alteracao',
  'pedido_ata',
  'nota_fiscal',
  'comunicacao',
  'providencia',
  'inspecao',
] as const;

export const taskClaims = contracts.table(
  'task_claims',
  {
    id: pk(),
    tenantId: tenantId(),
    source: text().notNull(),
    entityId: uuid().notNull(),
    stepKey: text().notNull(),
    membershipId: uuid().notNull(),
    claimedAt: tstz().defaultNow().notNull(),
  },
  (t) => [
    unique('task_claims_tenant_id_id_key').on(t.tenantId, t.id),
    unique('task_claims_entity_key').on(t.tenantId, t.source, t.entityId),
    foreignKey({
      name: 'task_claims_membership_fk',
      columns: [t.tenantId, t.membershipId],
      foreignColumns: [memberships.tenantId, memberships.id],
    }),
    check('task_claims_source_check', sql`${t.source} in (${oneOf(TASK_CLAIM_SOURCES)})`),
    index('task_claims_membership_idx').on(t.tenantId, t.membershipId),
  ],
);
