import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  primaryKey,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { auditColumns, pk, tstz } from '../core/_columns.js';
import { memberships } from '../core/identity.js';
import { files } from '../core/platform.js';
import { tenants } from '../core/tenancy.js';
import {
  contractDocuments,
  contractItems,
  contractRecords,
  contracts,
  suppliers,
} from './index.js';

/**
 * Fiscalização da execução contratual (fase 05): planos, checklists, inspeções, evidências,
 * ocorrências (registro próprio do art. 117 da Lei 14.133/2021), comunicações, providências,
 * medição preparatória e relatórios emitidos. Todas as tabelas têm `tenant_id`, RLS forçado e
 * chaves estrangeiras compostas `(tenant_id, id)`; o histórico de cada registro é gravado pelo
 * banco em `inspection_record_history` (somente inserção).
 */

const tenantId = () =>
  uuid()
    .notNull()
    .references(() => tenants.id);

/** Lista SQL de valores permitidos para um CHECK (literais fixos, nunca dados do usuário). */
const oneOf = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

export const OBJECT_TYPES = [
  'servico_continuo',
  'fornecimento_bens',
  'obra',
  'servico_engenharia',
  'mao_obra_dedicada',
  'tecnologia_informacao',
  'outro',
] as const;
export const PERIODICITIES = [
  'unica',
  'semanal',
  'quinzenal',
  'mensal',
  'bimestral',
  'trimestral',
  'semestral',
  'anual',
  'sob_demanda',
] as const;
export const INSPECTION_KINDS = [
  'presencial',
  'documental',
  'remota',
  'tecnica',
  'administrativa',
  'periodica',
  'extraordinaria',
] as const;
export const CHECKLIST_RESPONSE_TYPES = ['conformity', 'yes_no', 'text', 'number', 'date'] as const;
export const CONFORMITY_VALUES = [
  'conforme',
  'nao_conforme',
  'parcialmente_conforme',
  'nao_aplicavel',
] as const;
export const OCCURRENCE_TYPES = ['nao_conformidade', 'ocorrencia', 'registro'] as const;
export const OCCURRENCE_CATEGORIES = [
  'atraso_execucao',
  'entrega_incompleta',
  'qualidade_inadequada',
  'descumprimento_obrigacao',
  'falha_operacional',
  'problema_documental',
  'irregularidade',
  'problema_trabalhista',
  'problema_seguranca',
  'outro',
] as const;
export const OCCURRENCE_SEVERITIES = ['baixa', 'media', 'alta', 'critica'] as const;
export const OCCURRENCE_STATUSES = [
  'aberta',
  'em_analise',
  'aguardando_manifestacao',
  'em_tratamento',
  'resolvida',
  'encerrada',
  'cancelada',
  'reaberta',
] as const;
export const COMMUNICATION_KINDS = [
  'solicitacao_esclarecimento',
  'comunicacao_falha',
  'notificacao_providencias',
  'solicitacao_documentos',
  'manifestacao_fornecedor',
  'encaminhamento_autoridade',
] as const;
export const COMMUNICATION_STATUSES = [
  'rascunho',
  'aguardando_aprovacao',
  'aprovada',
  'enviada',
  'recebida',
  'respondida',
  'prazo_esgotado',
  'cancelada',
] as const;
export const SEND_CHANNELS = ['email_sistema', 'oficio', 'protocolo', 'outro', 'portal'] as const;
/** Quem originou a comunicação: o órgão ou a contratada pelo portal (fase 13). */
export const COMMUNICATION_ORIGINS = ['orgao', 'contratada'] as const;
export const ACTION_PRIORITIES = ['baixa', 'media', 'alta', 'urgente'] as const;
export const ACTION_STATUSES = ['pendente', 'em_andamento', 'concluida', 'cancelada'] as const;
export const MEASUREMENT_STATUSES = [
  'rascunho',
  'registrada',
  'atestada',
  'devolvida',
  'cancelada',
] as const;
export const REPORT_KINDS = [
  'inspecao',
  'ocorrencia',
  'providencias',
  'fotografico',
  'consolidado',
  // Fase 06: relatórios financeiros (mesma emissão, código de verificação e arquivo).
  'financeiro_contrato',
  'financeiro_empenhos',
  'financeiro_notas',
  'financeiro_liquidacoes',
  'financeiro_pagamentos',
  'financeiro_execucao',
  // Fase 07: relatórios das alterações e minutas dos documentos a partir dos modelos.
  'alteracoes_contrato',
  'alteracoes_consolidado',
  'minuta_documento',
  // Fase 12: minuta elaborada com apoio de IA (NexMind AI).
  'minuta_ia',
  // Fase 08: relatórios das atas de registro de preços.
  'atas_relacao',
  'atas_itens_saldos',
  'atas_consumo',
  'atas_adesoes',
  'atas_procedimentos',
  'atas_contratacoes',
  // Fase 10: central de relatórios (contratos, execução, documentos e tarefas).
  'contratos_relacao',
  'contratos_situacao',
  'contratos_fornecedor',
  'contratos_unidade',
  'contratos_modalidade',
  'contratos_a_vencer',
  'contratos_historico',
  'execucao_medicoes',
  'execucao_glosas',
  'execucao_retencoes',
  'documentos_categoria',
  'documentos_vencidos',
  'documentos_pendentes',
  'documentos_em_analise',
  'documentos_versoes',
  'documentos_contrato',
  'tarefas_andamento',
  'tarefas_vencidas',
  'tarefas_tempo_etapa',
  'tarefas_paradas',
  'tarefas_concluidas',
  'tarefas_decisoes',
] as const;

const contractFk = (name: string, t: { tenantId: AnyPgColumn; contractId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.tenantId, t.contractId],
    foreignColumns: [contractRecords.tenantId, contractRecords.id],
  });

const membershipFk = (name: string, tenant: AnyPgColumn, column: AnyPgColumn) =>
  foreignKey({
    name,
    columns: [tenant, column],
    foreignColumns: [memberships.tenantId, memberships.id],
  });

/**
 * Numeração sequencial por contrato, tipo de registro e ano (ex.: ocorrência 3/2026 do
 * contrato). Gravada pelos gatilhos de inserção; a aplicação nunca escolhe o número.
 */
export const recordSequences = contracts.table(
  'record_sequences',
  {
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    kind: text().notNull(),
    year: integer().notNull(),
    lastValue: integer().notNull(),
  },
  (t) => [
    primaryKey({ name: 'record_sequences_pkey', columns: [t.contractId, t.kind, t.year] }),
    contractFk('record_sequences_contract_fk', t),
    check(
      'record_sequences_kind_check',
      sql`${t.kind} in ('inspection', 'occurrence', 'communication', 'measurement', 'glosa', 'change', 'termo_aditivo', 'apostila', 'registro')`,
    ),
  ],
);

/* ------------------------------------------------------------------------------------------ */
/* Planos de fiscalização                                                                     */
/* ------------------------------------------------------------------------------------------ */

/** Plano de fiscalização do contrato. O conteúdo fica nas versões; o plano aponta a vigente. */
export const inspectionPlans = contracts.table(
  'inspection_plans',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    title: text().notNull(),
    objectType: text().notNull(),
    status: text().notNull().default('rascunho'),
    statusReason: text(),
    /**
     * Versão aprovada em vigor (nula até a primeira aprovação). A chave estrangeira composta
     * `inspection_plans_current_version_fk` fica na migração 0009 (referência circular).
     */
    currentVersionId: uuid(),
    version: integer().notNull().default(1),
    ...auditColumns,
  },
  (t) => [
    unique('inspection_plans_tenant_id_id_key').on(t.tenantId, t.id),
    contractFk('inspection_plans_contract_fk', t),
    check('inspection_plans_object_type_check', sql`${t.objectType} in (${oneOf(OBJECT_TYPES)})`),
    check(
      'inspection_plans_status_check',
      sql`${t.status} in ('rascunho', 'vigente', 'encerrado')`,
    ),
    check(
      'inspection_plans_status_reason_check',
      sql`${t.status} <> 'encerrado' or ${t.statusReason} is not null`,
    ),
    index('inspection_plans_contract_idx').on(t.tenantId, t.contractId),
  ],
);

/**
 * Versão do plano. Rascunho e "aguardando aprovação" podem mudar; aprovada, reprovada ou
 * substituída fica imutável (gatilho). Toda versão depois da primeira exige motivo.
 */
export const inspectionPlanVersions = contracts.table(
  'inspection_plan_versions',
  {
    id: pk(),
    tenantId: tenantId(),
    planId: uuid().notNull(),
    versionNumber: integer().notNull(),
    objectives: text().notNull(),
    scope: text().notNull(),
    periodicity: text().notNull(),
    startsOn: date({ mode: 'string' }).notNull(),
    endsOn: date({ mode: 'string' }),
    verificationCriteria: text(),
    risks: text(),
    notes: text(),
    changeReason: text(),
    status: text().notNull().default('rascunho'),
    statusReason: text(),
    submittedAt: tstz(),
    submittedBy: uuid(),
    decidedAt: tstz(),
    decidedBy: uuid(),
    ...auditColumns,
  },
  (t) => [
    unique('inspection_plan_versions_tenant_id_id_key').on(t.tenantId, t.id),
    unique('inspection_plan_versions_number_key').on(t.planId, t.versionNumber),
    foreignKey({
      name: 'inspection_plan_versions_plan_fk',
      columns: [t.tenantId, t.planId],
      foreignColumns: [inspectionPlans.tenantId, inspectionPlans.id],
    }),
    check(
      'inspection_plan_versions_status_check',
      sql`${t.status} in ('rascunho', 'aguardando_aprovacao', 'aprovada', 'reprovada', 'substituida')`,
    ),
    check(
      'inspection_plan_versions_periodicity_check',
      sql`${t.periodicity} in (${oneOf(PERIODICITIES)})`,
    ),
    check(
      'inspection_plan_versions_period_check',
      sql`${t.endsOn} is null or ${t.endsOn} >= ${t.startsOn}`,
    ),
    check(
      'inspection_plan_versions_reason_check',
      sql`${t.versionNumber} = 1 or ${t.changeReason} is not null`,
    ),
    check(
      'inspection_plan_versions_decision_check',
      sql`${t.status} not in ('aprovada', 'reprovada') or (${t.decidedAt} is not null and ${t.decidedBy} is not null)`,
    ),
    check(
      'inspection_plan_versions_reject_reason_check',
      sql`${t.status} <> 'reprovada' or ${t.statusReason} is not null`,
    ),
    uniqueIndex('inspection_plan_versions_open_key')
      .on(t.planId)
      .where(sql`${t.status} in ('rascunho', 'aguardando_aprovacao')`),
  ],
);

/** Responsáveis previstos no plano (servidores do órgão). */
export const inspectionPlanResponsibles = contracts.table(
  'inspection_plan_responsibles',
  {
    tenantId: tenantId(),
    planVersionId: uuid().notNull(),
    membershipId: uuid().notNull(),
    responsibility: text().notNull(),
  },
  (t) => [
    primaryKey({
      name: 'inspection_plan_responsibles_pkey',
      columns: [t.planVersionId, t.membershipId],
    }),
    foreignKey({
      name: 'inspection_plan_responsibles_version_fk',
      columns: [t.tenantId, t.planVersionId],
      foreignColumns: [inspectionPlanVersions.tenantId, inspectionPlanVersions.id],
    }),
    membershipFk('inspection_plan_responsibles_membership_fk', t.tenantId, t.membershipId),
  ],
);

/** Documentos do contrato usados como referência do plano. */
export const inspectionPlanDocuments = contracts.table(
  'inspection_plan_documents',
  {
    tenantId: tenantId(),
    planVersionId: uuid().notNull(),
    documentId: uuid().notNull(),
  },
  (t) => [
    primaryKey({
      name: 'inspection_plan_documents_pkey',
      columns: [t.planVersionId, t.documentId],
    }),
    foreignKey({
      name: 'inspection_plan_documents_version_fk',
      columns: [t.tenantId, t.planVersionId],
      foreignColumns: [inspectionPlanVersions.tenantId, inspectionPlanVersions.id],
    }),
    foreignKey({
      name: 'inspection_plan_documents_document_fk',
      columns: [t.tenantId, t.documentId],
      foreignColumns: [contractDocuments.tenantId, contractDocuments.id],
    }),
  ],
);

/* ------------------------------------------------------------------------------------------ */
/* Checklists                                                                                 */
/* ------------------------------------------------------------------------------------------ */

/** Modelo de checklist do órgão. Os modelos padrão (`is_system`) vêm do seed e são editáveis. */
export const checklistTemplates = contracts.table(
  'checklist_templates',
  {
    id: pk(),
    tenantId: tenantId(),
    code: text(),
    name: text().notNull(),
    description: text(),
    /** Tipos de objeto a que o modelo se aplica (vazio = qualquer). */
    objectTypes: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    isSystem: boolean().notNull().default(false),
    active: boolean().notNull().default(true),
    duplicatedFromId: uuid(),
    ...auditColumns,
  },
  (t) => [
    unique('checklist_templates_tenant_id_id_key').on(t.tenantId, t.id),
    uniqueIndex('checklist_templates_tenant_code_key')
      .on(t.tenantId, t.code)
      .where(sql`${t.code} is not null`),
    foreignKey({
      name: 'checklist_templates_duplicated_from_fk',
      columns: [t.tenantId, t.duplicatedFromId],
      foreignColumns: [t.tenantId, t.id],
    }),
    check(
      'checklist_templates_object_types_check',
      sql`${t.objectTypes} <@ array[${oneOf(OBJECT_TYPES)}]::text[]`,
    ),
    check(
      'checklist_templates_code_format',
      sql`${t.code} is null or ${t.code} ~ '^[a-z0-9_]{2,60}$'`,
    ),
  ],
);

/**
 * Versão do modelo. Publicada, fica imutável (gatilho), e é ela que a inspeção usa: alterar o
 * modelo depois não muda o que foi respondido.
 */
export const checklistTemplateVersions = contracts.table(
  'checklist_template_versions',
  {
    id: pk(),
    tenantId: tenantId(),
    templateId: uuid().notNull(),
    versionNumber: integer().notNull(),
    status: text().notNull().default('rascunho'),
    changeNotes: text(),
    publishedAt: tstz(),
    publishedBy: uuid(),
    ...auditColumns,
  },
  (t) => [
    unique('checklist_template_versions_tenant_id_id_key').on(t.tenantId, t.id),
    unique('checklist_template_versions_number_key').on(t.templateId, t.versionNumber),
    foreignKey({
      name: 'checklist_template_versions_template_fk',
      columns: [t.tenantId, t.templateId],
      foreignColumns: [checklistTemplates.tenantId, checklistTemplates.id],
    }),
    check(
      'checklist_template_versions_status_check',
      sql`${t.status} in ('rascunho', 'publicada')`,
    ),
    check(
      'checklist_template_versions_published_check',
      sql`(${t.status} = 'publicada') = (${t.publishedAt} is not null)`,
    ),
    uniqueIndex('checklist_template_versions_draft_key')
      .on(t.templateId)
      .where(sql`${t.status} = 'rascunho'`),
  ],
);

/** Pergunta do checklist, com critério de verificação e tipo de resposta. */
export const checklistTemplateItems = contracts.table(
  'checklist_template_items',
  {
    id: pk(),
    tenantId: tenantId(),
    templateVersionId: uuid().notNull(),
    position: integer().notNull(),
    section: text(),
    question: text().notNull(),
    criterion: text(),
    responseType: text().notNull(),
    required: boolean().notNull().default(true),
    allowNotApplicable: boolean().notNull().default(true),
    /** Pede evidência quando a resposta for "não conforme" ou "parcialmente conforme". */
    evidenceOnNonConformity: boolean().notNull().default(false),
    numberUnit: text(),
    ...auditColumns,
  },
  (t) => [
    unique('checklist_template_items_tenant_id_id_key').on(t.tenantId, t.id),
    unique('checklist_template_items_position_key').on(t.templateVersionId, t.position),
    foreignKey({
      name: 'checklist_template_items_version_fk',
      columns: [t.tenantId, t.templateVersionId],
      foreignColumns: [checklistTemplateVersions.tenantId, checklistTemplateVersions.id],
    }),
    check(
      'checklist_template_items_response_type_check',
      sql`${t.responseType} in (${oneOf(CHECKLIST_RESPONSE_TYPES)})`,
    ),
    check('checklist_template_items_position_check', sql`${t.position} > 0`),
    check(
      'checklist_template_items_unit_check',
      sql`${t.numberUnit} is null or ${t.responseType} = 'number'`,
    ),
  ],
);

/* ------------------------------------------------------------------------------------------ */
/* Inspeções                                                                                  */
/* ------------------------------------------------------------------------------------------ */

/** Inspeção ou visita técnica (agendada pelo plano ou avulsa). */
export const inspections = contracts.table(
  'inspections',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    /** Número sequencial por contrato e ano, atribuído pelo gatilho (ver `record_sequences`). */
    number: integer().notNull().default(0),
    year: integer().notNull().default(0),
    planId: uuid(),
    planVersionId: uuid(),
    kind: text().notNull(),
    scheduledStart: tstz().notNull(),
    scheduledEnd: tstz(),
    startedAt: tstz(),
    completedAt: tstz(),
    location: text(),
    responsibleMembershipId: uuid().notNull(),
    objective: text().notNull(),
    description: text(),
    checklistVersionId: uuid(),
    result: text(),
    observations: text(),
    pendingIssues: text(),
    status: text().notNull().default('agendada'),
    statusReason: text(),
    version: integer().notNull().default(1),
    ...auditColumns,
  },
  (t) => [
    unique('inspections_tenant_id_id_key').on(t.tenantId, t.id),
    unique('inspections_number_key').on(t.contractId, t.year, t.number),
    contractFk('inspections_contract_fk', t),
    foreignKey({
      name: 'inspections_plan_fk',
      columns: [t.tenantId, t.planId],
      foreignColumns: [inspectionPlans.tenantId, inspectionPlans.id],
    }),
    foreignKey({
      name: 'inspections_plan_version_fk',
      columns: [t.tenantId, t.planVersionId],
      foreignColumns: [inspectionPlanVersions.tenantId, inspectionPlanVersions.id],
    }),
    foreignKey({
      name: 'inspections_checklist_version_fk',
      columns: [t.tenantId, t.checklistVersionId],
      foreignColumns: [checklistTemplateVersions.tenantId, checklistTemplateVersions.id],
    }),
    membershipFk('inspections_responsible_fk', t.tenantId, t.responsibleMembershipId),
    check('inspections_kind_check', sql`${t.kind} in (${oneOf(INSPECTION_KINDS)})`),
    check(
      'inspections_status_check',
      sql`${t.status} in ('agendada', 'em_andamento', 'concluida', 'cancelada')`,
    ),
    check(
      'inspections_result_check',
      sql`${t.result} is null or ${t.result} in ('conforme', 'conforme_com_ressalvas', 'nao_conforme')`,
    ),
    check(
      'inspections_completed_check',
      sql`${t.status} <> 'concluida' or (${t.completedAt} is not null and ${t.result} is not null)`,
    ),
    check(
      'inspections_cancel_reason_check',
      sql`${t.status} <> 'cancelada' or ${t.statusReason} is not null`,
    ),
    check(
      'inspections_schedule_check',
      sql`${t.scheduledEnd} is null or ${t.scheduledEnd} >= ${t.scheduledStart}`,
    ),
    check(
      'inspections_plan_version_check',
      sql`${t.planVersionId} is null or ${t.planId} is not null`,
    ),
    index('inspections_contract_idx').on(t.tenantId, t.contractId, t.scheduledStart),
    index('inspections_schedule_idx').on(t.tenantId, t.status, t.scheduledStart),
    index('inspections_responsible_idx').on(t.tenantId, t.responsibleMembershipId),
  ],
);

/** Participantes da inspeção: servidores do órgão ou pessoas externas (pelo nome). */
export const inspectionParticipants = contracts.table(
  'inspection_participants',
  {
    id: pk(),
    tenantId: tenantId(),
    inspectionId: uuid().notNull(),
    membershipId: uuid(),
    name: text(),
    role: text(),
    createdAt: tstz().defaultNow().notNull(),
    createdBy: uuid(),
  },
  (t) => [
    foreignKey({
      name: 'inspection_participants_inspection_fk',
      columns: [t.tenantId, t.inspectionId],
      foreignColumns: [inspections.tenantId, inspections.id],
    }),
    membershipFk('inspection_participants_membership_fk', t.tenantId, t.membershipId),
    check(
      'inspection_participants_identity_check',
      sql`${t.membershipId} is not null or ${t.name} is not null`,
    ),
    index('inspection_participants_inspection_idx').on(t.tenantId, t.inspectionId),
  ],
);

/**
 * Resposta a uma pergunta do checklist aplicado. A pergunta precisa ser da versão usada pela
 * inspeção, e as respostas travam quando a inspeção é concluída ou cancelada (gatilhos).
 */
export const inspectionChecklistResponses = contracts.table(
  'inspection_checklist_responses',
  {
    id: pk(),
    tenantId: tenantId(),
    inspectionId: uuid().notNull(),
    templateItemId: uuid().notNull(),
    conformity: text(),
    booleanValue: boolean(),
    textValue: text(),
    numberValue: numeric({ precision: 18, scale: 4 }),
    dateValue: date({ mode: 'string' }),
    observation: text(),
    ...auditColumns,
  },
  (t) => [
    unique('inspection_checklist_responses_tenant_id_id_key').on(t.tenantId, t.id),
    unique('inspection_checklist_responses_item_key').on(t.inspectionId, t.templateItemId),
    foreignKey({
      name: 'inspection_checklist_responses_inspection_fk',
      columns: [t.tenantId, t.inspectionId],
      foreignColumns: [inspections.tenantId, inspections.id],
    }),
    foreignKey({
      name: 'inspection_checklist_responses_item_fk',
      columns: [t.tenantId, t.templateItemId],
      foreignColumns: [checklistTemplateItems.tenantId, checklistTemplateItems.id],
    }),
    check(
      'inspection_checklist_responses_conformity_check',
      sql`${t.conformity} is null or ${t.conformity} in (${oneOf(CONFORMITY_VALUES)})`,
    ),
    check(
      'inspection_checklist_responses_single_value_check',
      sql`num_nonnulls(${t.conformity}, ${t.booleanValue}, ${t.textValue}, ${t.numberValue}, ${t.dateValue}) <= 1`,
    ),
  ],
);

/* ------------------------------------------------------------------------------------------ */
/* Ocorrências, comunicações, providências e medições                                         */
/* ------------------------------------------------------------------------------------------ */

/**
 * Ocorrência da execução (registro próprio do art. 117). A descrição original não muda: uma
 * correção é uma nova ocorrência que aponta a anterior em `corrects_id`. Mudanças de situação,
 * gravidade e prazo ficam no histórico; encerrar e cancelar exigem justificativa e responsável.
 */
export const contractOccurrences = contracts.table(
  'contract_occurrences',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    number: integer().notNull().default(0),
    year: integer().notNull().default(0),
    contractItemId: uuid(),
    inspectionId: uuid(),
    checklistResponseId: uuid(),
    correctsId: uuid(),
    type: text().notNull(),
    category: text().notNull(),
    description: text().notNull(),
    identifiedOn: date({ mode: 'string' }).notNull(),
    location: text(),
    severity: text().notNull(),
    recommendedActions: text(),
    handlerMembershipId: uuid(),
    dueOn: date({ mode: 'string' }),
    status: text().notNull().default('aberta'),
    statusReason: text(),
    closedAt: tstz(),
    closedBy: uuid(),
    version: integer().notNull().default(1),
    ...auditColumns,
  },
  (t) => [
    unique('contract_occurrences_tenant_id_id_key').on(t.tenantId, t.id),
    unique('contract_occurrences_number_key').on(t.contractId, t.year, t.number),
    contractFk('contract_occurrences_contract_fk', t),
    foreignKey({
      name: 'contract_occurrences_item_fk',
      columns: [t.tenantId, t.contractItemId],
      foreignColumns: [contractItems.tenantId, contractItems.id],
    }),
    foreignKey({
      name: 'contract_occurrences_inspection_fk',
      columns: [t.tenantId, t.inspectionId],
      foreignColumns: [inspections.tenantId, inspections.id],
    }),
    foreignKey({
      name: 'contract_occurrences_response_fk',
      columns: [t.tenantId, t.checklistResponseId],
      foreignColumns: [inspectionChecklistResponses.tenantId, inspectionChecklistResponses.id],
    }),
    foreignKey({
      name: 'contract_occurrences_corrects_fk',
      columns: [t.tenantId, t.correctsId],
      foreignColumns: [t.tenantId, t.id],
    }),
    membershipFk('contract_occurrences_handler_fk', t.tenantId, t.handlerMembershipId),
    check('contract_occurrences_type_check', sql`${t.type} in (${oneOf(OCCURRENCE_TYPES)})`),
    check(
      'contract_occurrences_category_check',
      sql`${t.category} in (${oneOf(OCCURRENCE_CATEGORIES)})`,
    ),
    check(
      'contract_occurrences_severity_check',
      sql`${t.severity} in (${oneOf(OCCURRENCE_SEVERITIES)})`,
    ),
    check('contract_occurrences_status_check', sql`${t.status} in (${oneOf(OCCURRENCE_STATUSES)})`),
    check(
      'contract_occurrences_closed_check',
      sql`${t.status} not in ('encerrada', 'cancelada') or (${t.statusReason} is not null and ${t.closedAt} is not null and ${t.closedBy} is not null)`,
    ),
    check(
      'contract_occurrences_reopen_check',
      sql`${t.status} <> 'reaberta' or ${t.statusReason} is not null`,
    ),
    index('contract_occurrences_contract_idx').on(t.tenantId, t.contractId, t.identifiedOn),
    index('contract_occurrences_open_idx').on(t.tenantId, t.status, t.severity),
  ],
);

/**
 * Comunicação ligada à execução (normalmente a uma ocorrência). As etapas ficam separadas:
 * elaboração, aprovação, envio (com meio) e recebimento; gerar a minuta não é enviar.
 */
export const occurrenceCommunications = contracts.table(
  'occurrence_communications',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    number: integer().notNull().default(0),
    year: integer().notNull().default(0),
    occurrenceId: uuid(),
    kind: text().notNull(),
    supplierId: uuid(),
    recipientName: text().notNull(),
    recipientEmail: text(),
    subject: text().notNull(),
    body: text().notNull(),
    responseDays: integer(),
    /** Como o prazo é contado; nesta fase só dias corridos. */
    responseDayCount: text().notNull().default('corridos'),
    responseDueOn: date({ mode: 'string' }),
    status: text().notNull().default('rascunho'),
    statusReason: text(),
    submittedAt: tstz(),
    submittedBy: uuid(),
    approvedAt: tstz(),
    approvedBy: uuid(),
    sendChannel: text(),
    sentAt: tstz(),
    sentBy: uuid(),
    receivedAt: tstz(),
    responseText: text(),
    responseReceivedAt: tstz(),
    responseRegisteredBy: uuid(),
    /** Minuta em PDF gerada a partir do modelo (não comprova envio). */
    draftFileId: uuid(),
    /** Fase 13: manifestação espontânea da contratada pelo portal (sem aprovação nem envio). */
    origin: text().notNull().default('orgao'),
    /** Conta do portal que escreveu a manifestação (origem `contratada`). */
    portalAccountId: uuid(),
    /** Ciência dada pela contratada no portal (canal `portal`). */
    acknowledgedAt: tstz(),
    acknowledgedByAccount: uuid(),
    /** Conta do portal que respondeu (a resposta registrada pelo servidor fica sem conta). */
    responseByAccount: uuid(),
    version: integer().notNull().default(1),
    ...auditColumns,
  },
  (t) => [
    unique('occurrence_communications_tenant_id_id_key').on(t.tenantId, t.id),
    unique('occurrence_communications_number_key').on(t.contractId, t.year, t.number),
    contractFk('occurrence_communications_contract_fk', t),
    foreignKey({
      name: 'occurrence_communications_occurrence_fk',
      columns: [t.tenantId, t.occurrenceId],
      foreignColumns: [contractOccurrences.tenantId, contractOccurrences.id],
    }),
    foreignKey({
      name: 'occurrence_communications_supplier_fk',
      columns: [t.tenantId, t.supplierId],
      foreignColumns: [suppliers.tenantId, suppliers.id],
    }),
    foreignKey({
      name: 'occurrence_communications_draft_file_fk',
      columns: [t.tenantId, t.draftFileId],
      foreignColumns: [files.tenantId, files.id],
    }),
    check(
      'occurrence_communications_kind_check',
      sql`${t.kind} in (${oneOf(COMMUNICATION_KINDS)})`,
    ),
    check(
      'occurrence_communications_status_check',
      sql`${t.status} in (${oneOf(COMMUNICATION_STATUSES)})`,
    ),
    check(
      'occurrence_communications_channel_check',
      sql`${t.sendChannel} is null or ${t.sendChannel} in (${oneOf(SEND_CHANNELS)})`,
    ),
    check('occurrence_communications_day_count_check', sql`${t.responseDayCount} in ('corridos')`),
    check(
      'occurrence_communications_response_days_check',
      sql`${t.responseDays} is null or ${t.responseDays} > 0`,
    ),
    check(
      'occurrence_communications_approved_check',
      sql`${t.origin} = 'contratada' or ${t.status} in ('rascunho', 'aguardando_aprovacao', 'cancelada') or (${t.approvedAt} is not null and ${t.approvedBy} is not null)`,
    ),
    check(
      'occurrence_communications_sent_check',
      sql`${t.origin} = 'contratada' or ${t.status} in ('rascunho', 'aguardando_aprovacao', 'aprovada', 'cancelada') or (${t.sentAt} is not null and ${t.sentBy} is not null and ${t.sendChannel} is not null)`,
    ),
    check(
      'occurrence_communications_origin_check',
      sql`${t.origin} in (${oneOf(COMMUNICATION_ORIGINS)})`,
    ),
    check(
      'occurrence_communications_contractor_check',
      sql`${t.origin} <> 'contratada' or (${t.portalAccountId} is not null and ${t.kind} = 'manifestacao_fornecedor' and ${t.status} = 'recebida' and ${t.receivedAt} is not null)`,
    ),
    check(
      'occurrence_communications_ack_check',
      sql`(${t.acknowledgedAt} is null) = (${t.acknowledgedByAccount} is null)`,
    ),
    check(
      'occurrence_communications_received_check',
      sql`${t.status} not in ('recebida', 'respondida') or ${t.receivedAt} is not null`,
    ),
    check(
      'occurrence_communications_answered_check',
      sql`${t.status} <> 'respondida' or (${t.responseReceivedAt} is not null and ${t.responseRegisteredBy} is not null)`,
    ),
    check(
      'occurrence_communications_cancel_check',
      sql`${t.status} <> 'cancelada' or ${t.statusReason} is not null`,
    ),
    index('occurrence_communications_contract_idx').on(t.tenantId, t.contractId),
    index('occurrence_communications_due_idx').on(t.tenantId, t.status, t.responseDueOn),
  ],
);

/** Providência (plano de ação) com responsável, prazo e comprovação. */
export const correctiveActions = contracts.table(
  'corrective_actions',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    occurrenceId: uuid(),
    inspectionId: uuid(),
    description: text().notNull(),
    requiredAction: text().notNull(),
    responsibleMembershipId: uuid(),
    /** Responsável externo (ex.: preposto do fornecedor), quando não for servidor. */
    responsibleName: text(),
    dueOn: date({ mode: 'string' }).notNull(),
    priority: text().notNull().default('media'),
    status: text().notNull().default('pendente'),
    statusReason: text(),
    completedOn: date({ mode: 'string' }),
    version: integer().notNull().default(1),
    ...auditColumns,
  },
  (t) => [
    unique('corrective_actions_tenant_id_id_key').on(t.tenantId, t.id),
    contractFk('corrective_actions_contract_fk', t),
    foreignKey({
      name: 'corrective_actions_occurrence_fk',
      columns: [t.tenantId, t.occurrenceId],
      foreignColumns: [contractOccurrences.tenantId, contractOccurrences.id],
    }),
    foreignKey({
      name: 'corrective_actions_inspection_fk',
      columns: [t.tenantId, t.inspectionId],
      foreignColumns: [inspections.tenantId, inspections.id],
    }),
    membershipFk('corrective_actions_responsible_fk', t.tenantId, t.responsibleMembershipId),
    check(
      'corrective_actions_origin_check',
      sql`${t.occurrenceId} is not null or ${t.inspectionId} is not null`,
    ),
    check(
      'corrective_actions_responsible_check',
      sql`${t.responsibleMembershipId} is not null or ${t.responsibleName} is not null`,
    ),
    check('corrective_actions_priority_check', sql`${t.priority} in (${oneOf(ACTION_PRIORITIES)})`),
    check('corrective_actions_status_check', sql`${t.status} in (${oneOf(ACTION_STATUSES)})`),
    check(
      'corrective_actions_completed_check',
      sql`(${t.status} = 'concluida') = (${t.completedOn} is not null)`,
    ),
    check(
      'corrective_actions_reason_check',
      sql`${t.status} not in ('concluida', 'cancelada') or ${t.statusReason} is not null`,
    ),
    index('corrective_actions_contract_idx').on(t.tenantId, t.contractId),
    index('corrective_actions_due_idx').on(t.tenantId, t.status, t.dueOn),
  ],
);

/**
 * Medição preparatória (art. 140): o fiscal registra o que foi executado e aceito; o agente
 * competente atesta ou devolve com manifestação. Não gera liquidação nem mexe no saldo dos itens.
 */
export const contractMeasurements = contracts.table(
  'contract_measurements',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    number: integer().notNull().default(0),
    year: integer().notNull().default(0),
    inspectionId: uuid(),
    periodStart: date({ mode: 'string' }).notNull(),
    periodEnd: date({ mode: 'string' }).notNull(),
    notes: text(),
    pendingIssues: text(),
    /** Manifestação técnica do fiscal ao registrar. */
    technicalOpinion: text(),
    registeredAt: tstz(),
    registeredBy: uuid(),
    /** Manifestação de quem atesta ou devolve. */
    decisionOpinion: text(),
    decidedAt: tstz(),
    decidedBy: uuid(),
    status: text().notNull().default('rascunho'),
    statusReason: text(),
    version: integer().notNull().default(1),
    ...auditColumns,
  },
  (t) => [
    unique('contract_measurements_tenant_id_id_key').on(t.tenantId, t.id),
    unique('contract_measurements_number_key').on(t.contractId, t.year, t.number),
    contractFk('contract_measurements_contract_fk', t),
    foreignKey({
      name: 'contract_measurements_inspection_fk',
      columns: [t.tenantId, t.inspectionId],
      foreignColumns: [inspections.tenantId, inspections.id],
    }),
    check(
      'contract_measurements_status_check',
      sql`${t.status} in (${oneOf(MEASUREMENT_STATUSES)})`,
    ),
    check('contract_measurements_period_check', sql`${t.periodEnd} >= ${t.periodStart}`),
    check(
      'contract_measurements_registered_check',
      sql`${t.status} in ('rascunho', 'cancelada') or (${t.registeredAt} is not null and ${t.registeredBy} is not null and ${t.technicalOpinion} is not null)`,
    ),
    check(
      'contract_measurements_decided_check',
      sql`${t.status} not in ('atestada', 'devolvida') or (${t.decidedAt} is not null and ${t.decidedBy} is not null and ${t.decisionOpinion} is not null)`,
    ),
    check(
      'contract_measurements_cancel_check',
      sql`${t.status} <> 'cancelada' or ${t.statusReason} is not null`,
    ),
    index('contract_measurements_contract_idx').on(t.tenantId, t.contractId, t.periodStart),
  ],
);

/** Linha da medição: serviço ou item, quantidade informada, aceita e rejeitada. */
export const measurementItems = contracts.table(
  'measurement_items',
  {
    id: pk(),
    tenantId: tenantId(),
    measurementId: uuid().notNull(),
    contractItemId: uuid(),
    description: text().notNull(),
    unit: text(),
    reportedQuantity: numeric({ precision: 18, scale: 4 }).notNull(),
    acceptedQuantity: numeric({ precision: 18, scale: 4 }).notNull().default('0'),
    rejectedQuantity: numeric({ precision: 18, scale: 4 }).notNull().default('0'),
    notes: text(),
    ...auditColumns,
  },
  (t) => [
    unique('measurement_items_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'measurement_items_measurement_fk',
      columns: [t.tenantId, t.measurementId],
      foreignColumns: [contractMeasurements.tenantId, contractMeasurements.id],
    }),
    foreignKey({
      name: 'measurement_items_contract_item_fk',
      columns: [t.tenantId, t.contractItemId],
      foreignColumns: [contractItems.tenantId, contractItems.id],
    }),
    check(
      'measurement_items_quantities_check',
      sql`${t.reportedQuantity} >= 0 and ${t.acceptedQuantity} >= 0 and ${t.rejectedQuantity} >= 0
        and ${t.acceptedQuantity} + ${t.rejectedQuantity} <= ${t.reportedQuantity}`,
    ),
    index('measurement_items_measurement_idx').on(t.tenantId, t.measurementId),
  ],
);

/* ------------------------------------------------------------------------------------------ */
/* Evidências, relatórios, histórico e idempotência                                           */
/* ------------------------------------------------------------------------------------------ */

/**
 * Evidência sobre um arquivo do armazenamento de objetos, ligada a exatamente um registro.
 * `received_sha256` é o hash do arquivo como chegou; `core.files.sha256` é o do arquivo
 * guardado (diferentes quando a localização da foto foi removida). Localização só com
 * consentimento. Metadados não comprovam, por si só, autenticidade, data ou local.
 */
export const inspectionEvidences = contracts.table(
  'inspection_evidences',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    fileId: uuid().notNull(),
    receivedSha256: text().notNull(),
    description: text(),
    inspectionId: uuid(),
    checklistResponseId: uuid(),
    occurrenceId: uuid(),
    communicationId: uuid(),
    correctiveActionId: uuid(),
    measurementId: uuid(),
    /** Data e hora informadas pelo dispositivo ou pela pessoa (não verificadas). */
    capturedAt: tstz(),
    locationConsent: boolean().notNull().default(false),
    latitude: numeric({ precision: 9, scale: 6 }),
    longitude: numeric({ precision: 9, scale: 6 }),
    locationAccuracyM: numeric({ precision: 10, scale: 2 }),
    metadata: jsonb().notNull().default({}),
    status: text().notNull().default('ativa'),
    statusReason: text(),
    ...auditColumns,
  },
  (t) => [
    unique('inspection_evidences_tenant_id_id_key').on(t.tenantId, t.id),
    contractFk('inspection_evidences_contract_fk', t),
    foreignKey({
      name: 'inspection_evidences_file_fk',
      columns: [t.tenantId, t.fileId],
      foreignColumns: [files.tenantId, files.id],
    }),
    foreignKey({
      name: 'inspection_evidences_inspection_fk',
      columns: [t.tenantId, t.inspectionId],
      foreignColumns: [inspections.tenantId, inspections.id],
    }),
    foreignKey({
      name: 'inspection_evidences_response_fk',
      columns: [t.tenantId, t.checklistResponseId],
      foreignColumns: [inspectionChecklistResponses.tenantId, inspectionChecklistResponses.id],
    }),
    foreignKey({
      name: 'inspection_evidences_occurrence_fk',
      columns: [t.tenantId, t.occurrenceId],
      foreignColumns: [contractOccurrences.tenantId, contractOccurrences.id],
    }),
    foreignKey({
      name: 'inspection_evidences_communication_fk',
      columns: [t.tenantId, t.communicationId],
      foreignColumns: [occurrenceCommunications.tenantId, occurrenceCommunications.id],
    }),
    foreignKey({
      name: 'inspection_evidences_action_fk',
      columns: [t.tenantId, t.correctiveActionId],
      foreignColumns: [correctiveActions.tenantId, correctiveActions.id],
    }),
    foreignKey({
      name: 'inspection_evidences_measurement_fk',
      columns: [t.tenantId, t.measurementId],
      foreignColumns: [contractMeasurements.tenantId, contractMeasurements.id],
    }),
    check(
      'inspection_evidences_target_check',
      sql`num_nonnulls(${t.inspectionId}, ${t.checklistResponseId}, ${t.occurrenceId}, ${t.communicationId}, ${t.correctiveActionId}, ${t.measurementId}) = 1`,
    ),
    check('inspection_evidences_sha256_format', sql`${t.receivedSha256} ~ '^[0-9a-f]{64}$'`),
    check(
      'inspection_evidences_location_check',
      sql`(${t.latitude} is null) = (${t.longitude} is null)
        and (${t.latitude} is null or ${t.locationConsent})
        and (${t.latitude} is null or ${t.latitude} between -90 and 90)
        and (${t.longitude} is null or ${t.longitude} between -180 and 180)`,
    ),
    check('inspection_evidences_status_check', sql`${t.status} in ('ativa', 'cancelada')`),
    check(
      'inspection_evidences_cancel_check',
      sql`${t.status} <> 'cancelada' or ${t.statusReason} is not null`,
    ),
    index('inspection_evidences_contract_idx').on(t.tenantId, t.contractId),
    index('inspection_evidences_inspection_idx')
      .on(t.tenantId, t.inspectionId)
      .where(sql`${t.inspectionId} is not null`),
    index('inspection_evidences_occurrence_idx')
      .on(t.tenantId, t.occurrenceId)
      .where(sql`${t.occurrenceId} is not null`),
  ],
);

/**
 * Relatório de fiscalização emitido. O PDF é gerado de forma assíncrona e guardado com hash e
 * código de verificação; nova emissão é nova linha (`supersedes_id`), nada é apagado. O
 * relatório consolidado pode abranger vários contratos (por fiscal ou período): `contract_id`
 * é opcional e os filtros ficam em `filters`.
 */
/**
 * Emissões de relatórios (todas as áreas). Era `inspection_reports` até a fase 10 (decisão D7);
 * a visão `contracts.report_issuances` mantém o nome antigo para consultas externas.
 */
export const reportIssuances = contracts.table(
  'report_issuances',
  {
    id: pk(),
    tenantId: tenantId(),
    kind: text().notNull(),
    title: text().notNull(),
    contractId: uuid(),
    inspectionId: uuid(),
    occurrenceId: uuid(),
    periodStart: date({ mode: 'string' }),
    periodEnd: date({ mode: 'string' }),
    filters: jsonb().notNull().default({}),
    status: text().notNull().default('pendente'),
    statusReason: text(),
    fileId: uuid(),
    verificationCode: text().notNull(),
    supersedesId: uuid(),
    issuedAt: tstz(),
    ...auditColumns,
  },
  (t) => [
    unique('inspection_reports_tenant_id_id_key').on(t.tenantId, t.id),
    unique('inspection_reports_verification_code_key').on(t.verificationCode),
    contractFk('inspection_reports_contract_fk', t),
    foreignKey({
      name: 'inspection_reports_inspection_fk',
      columns: [t.tenantId, t.inspectionId],
      foreignColumns: [inspections.tenantId, inspections.id],
    }),
    foreignKey({
      name: 'inspection_reports_occurrence_fk',
      columns: [t.tenantId, t.occurrenceId],
      foreignColumns: [contractOccurrences.tenantId, contractOccurrences.id],
    }),
    foreignKey({
      name: 'inspection_reports_file_fk',
      columns: [t.tenantId, t.fileId],
      foreignColumns: [files.tenantId, files.id],
    }),
    foreignKey({
      name: 'inspection_reports_supersedes_fk',
      columns: [t.tenantId, t.supersedesId],
      foreignColumns: [t.tenantId, t.id],
    }),
    check('inspection_reports_kind_check', sql`${t.kind} in (${oneOf(REPORT_KINDS)})`),
    check('inspection_reports_status_check', sql`${t.status} in ('pendente', 'emitido', 'falhou')`),
    check(
      'inspection_reports_issued_check',
      sql`(${t.status} = 'emitido') = (${t.fileId} is not null and ${t.issuedAt} is not null)`,
    ),
    check(
      'inspection_reports_code_format',
      sql`${t.verificationCode} ~ '^[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$'`,
    ),
    check(
      'inspection_reports_period_check',
      sql`${t.periodEnd} is null or ${t.periodStart} is null or ${t.periodEnd} >= ${t.periodStart}`,
    ),
    check(
      'inspection_reports_target_check',
      sql`(${t.kind} <> 'inspecao' or ${t.inspectionId} is not null)
        and (${t.kind} <> 'ocorrencia' or ${t.occurrenceId} is not null)`,
    ),
    index('inspection_reports_contract_idx').on(t.tenantId, t.contractId),
  ],
);
/** Nome anterior, mantido para o código das fases 05 a 08. */
export const inspectionReports = reportIssuances;

/**
 * Histórico de todos os registros da fiscalização, gravado pelos gatilhos (somente inserção):
 * criação, mudança de situação e campos alterados, com motivo e autor.
 */
export const inspectionRecordHistory = contracts.table(
  'inspection_record_history',
  {
    id: pk(),
    tenantId: tenantId(),
    recordType: text().notNull(),
    recordId: uuid().notNull(),
    contractId: uuid(),
    action: text().notNull(),
    fromStatus: text(),
    toStatus: text(),
    changes: jsonb().notNull().default({}),
    reason: text(),
    actorUserId: uuid(),
    occurredAt: tstz().defaultNow().notNull(),
  },
  (t) => [
    check('inspection_record_history_action_check', sql`${t.action} in ('created', 'updated')`),
    index('inspection_record_history_record_idx').on(t.tenantId, t.recordId, t.occurredAt),
    index('inspection_record_history_contract_idx').on(t.tenantId, t.contractId, t.occurredAt),
  ],
);

/**
 * Respostas já dadas a requisições com `Idempotency-Key`: um reenvio (rede ruim no celular)
 * devolve a mesma resposta em vez de criar outro registro. Validade curta; a limpeza apaga.
 */
export const idempotencyKeys = contracts.table(
  'idempotency_keys',
  {
    tenantId: tenantId(),
    userId: uuid().notNull(),
    key: text().notNull(),
    requestHash: text().notNull(),
    responseStatus: integer(),
    responseBody: jsonb(),
    createdAt: tstz().defaultNow().notNull(),
    expiresAt: tstz().notNull(),
  },
  (t) => [
    primaryKey({ name: 'idempotency_keys_pkey', columns: [t.tenantId, t.userId, t.key] }),
    check('idempotency_keys_key_format', sql`${t.key} ~ '^[A-Za-z0-9_-]{8,100}$'`),
    index('idempotency_keys_expires_idx').on(t.expiresAt),
  ],
);
