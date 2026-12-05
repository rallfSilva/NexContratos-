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
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { auditColumns, pk, tstz } from '../core/_columns.js';
import { files } from '../core/platform.js';
import { memberships } from '../core/identity.js';
import { organizationalUnits, tenants } from '../core/tenancy.js';
import {
  contractDocuments,
  contractItems,
  contractRecords,
  contracts,
  suppliers,
} from './index.js';
import { contractMeasurements, measurementItems } from './inspection.js';
import { commitments, measurementValuations } from './finance.js';
import { PR_REQUEST_TRACKS } from './price-registrations.js';

/**
 * Alterações contratuais (fase 07): procedimentos de alteração (aditivo, apostilamento, reajuste,
 * repactuação, reequilíbrio e registros sem instrumento), as alterações identificadas em cada um,
 * a tramitação, o instrumento que os formaliza e os livros que guardam o efeito.
 *
 * Nada é sobrescrito: a vigência, as quantidades e os preços dos itens e o valor do contrato só
 * mudam por lançamentos somente de inserção (`contract_term_entries`, `contract_item_entries` e o
 * livro de valores da fase 04), gravados numa única função do banco chamada na formalização
 * (`contracts.formalize_instrument`). As colunas `contracts.ends_on`, `contract_items.quantity` e
 * `contract_items.unit_price` passam a ser cópias mantidas por esses livros. Correção é um
 * lançamento novo, com motivo, que aponta o lançamento corrigido.
 */

const tenantId = () =>
  uuid()
    .notNull()
    .references(() => tenants.id);

/** Lista SQL de valores permitidos para um CHECK (literais fixos, nunca dados do usuário). */
const oneOf = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

const money = () => numeric({ precision: 18, scale: 2 });
const quantity = () => numeric({ precision: 18, scale: 4 });
const unitPrice = () => numeric({ precision: 18, scale: 4 });

const contractFk = (name: string, t: { tenantId: AnyPgColumn; contractId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.tenantId, t.contractId],
    foreignColumns: [contractRecords.tenantId, contractRecords.id],
  });

const documentFk = (name: string, t: { tenantId: AnyPgColumn }, column: AnyPgColumn) =>
  foreignKey({
    name,
    columns: [t.tenantId, column],
    foreignColumns: [contractDocuments.tenantId, contractDocuments.id],
  });

/** Trilha do procedimento: define o módulo, o fluxo padrão e o lançamento no livro de valores. */
export const CHANGE_TRACKS = [
  'aditivo',
  'apostilamento',
  'reajuste',
  'repactuacao',
  'reequilibrio',
  'registro',
] as const;
/** Instrumento que formaliza: termo aditivo, apostila ou registro sem instrumento (art. 111). */
export const INSTRUMENT_KINDS = ['termo_aditivo', 'apostila', 'registro'] as const;
export const CHANGE_ORIGINS = ['unilateral', 'acordo'] as const;
export const CHANGE_INITIATIVES = ['administracao', 'contratada'] as const;
export const CHANGE_STATUSES = [
  'solicitada',
  'em_instrucao',
  'aguardando_documentos',
  'aguardando_decisao',
  'deferida',
  'deferida_parcialmente',
  'indeferida',
  'em_formalizacao',
  'formalizada',
  'encerrada',
  'cancelada',
] as const;
/** Situações em que o pedido e suas alterações ainda podem ser editados. */
export const CHANGE_OPEN_STATUSES = [
  'solicitada',
  'em_instrucao',
  'aguardando_documentos',
  'aguardando_decisao',
] as const;
export const CHANGE_DECISIONS = ['deferido', 'deferido_parcialmente', 'indeferido'] as const;
/** Base dos limites de acréscimo e supressão (art. 125 da Lei 14.133/2021). */
export const LIMIT_SCOPES = ['padrao', 'reforma_edificio_equipamento'] as const;
export const CHANGE_LINE_NATURES = [
  'quantitativa',
  'qualitativa',
  'prazo',
  'preco',
  'valor',
  'clausula',
  'cadastral',
] as const;
export const CHANGE_DIRECTIONS = ['acrescimo', 'supressao'] as const;
/** Dado cadastral alterado por apostila (art. 136 da Lei 14.133/2021). */
export const CADASTRAL_FIELDS = ['razao_social', 'nome_fantasia', 'empenho', 'outro'] as const;
/** Etapas possíveis do fluxo (lista fixa); o órgão escolhe quais valem para cada trilha. */
export const WORKFLOW_STEP_CODES = [
  'registro',
  'analise_documental',
  'analise_gestor',
  'manifestacao_tecnica',
  'analise_financeira',
  'analise_juridica',
  // Fase 08: etapas dos procedimentos das atas de registro de preços
  'consulta_gerenciador',
  'aceite_fornecedor',
  'concordancia_orgao',
  'negociacao',
  'notificacao_defesa',
  'decisao',
  'formalizacao',
  'assinatura',
  'publicacao',
  'atualizacao_contrato',
  'encerramento',
] as const;
export const CHANGE_STEP_ACTIONS = [
  'encaminhamento',
  'despacho',
  'devolucao',
  'pendencia',
  'manifestacao',
  'decisao',
  'anexo',
  'situacao',
] as const;
export const OPINION_KINDS = ['documental', 'gestor', 'tecnica', 'financeira', 'juridica'] as const;
export const INSTRUMENT_STATUSES = ['rascunho', 'formalizado', 'cancelado'] as const;
export const TERM_ENTRY_KINDS = [
  'original',
  'prorrogacao',
  'prorrogacao_automatica',
  'reducao',
  'correcao',
] as const;
export const ITEM_ENTRY_KINDS = [
  'original',
  'acrescimo',
  'supressao',
  'preco',
  'item_novo',
  'correcao',
] as const;
export const INDEX_VALUE_ORIGINS = ['manual', 'sgs'] as const;
export const ADJUSTMENT_METHODS = ['indice', 'planilha', 'manual'] as const;
export const COST_SHEET_VERSION_KINDS = ['original', 'proposta', 'analisada', 'aprovada'] as const;
export const COST_SHEET_VERSION_STATUSES = ['rascunho', 'fechada'] as const;
export const COST_COMPONENT_KINDS = [
  'salario',
  'beneficio',
  'encargo',
  'insumo',
  'custo_indireto',
  'lucro',
  'tributo',
  'outro',
] as const;

/* ------------------------------------------------------------------------------------------ */
/* Catálogos do órgão                                                                         */
/* ------------------------------------------------------------------------------------------ */

/**
 * Tipos de alteração exibidos ao usuário (configuráveis pelo órgão). Cada tipo aponta a trilha,
 * o instrumento sugerido e os regimes jurídicos em que se aplica (nulo: todos).
 */
export const contractChangeTypes = contracts.table(
  'contract_change_types',
  {
    id: pk(),
    tenantId: tenantId(),
    code: text().notNull(),
    name: text().notNull(),
    track: text().notNull(),
    defaultInstrument: text().notNull(),
    legalRegimes: text().array(),
    legalBasisHint: text(),
    description: text(),
    isSystem: boolean().notNull().default(false),
    active: boolean().notNull().default(true),
    ...auditColumns,
  },
  (t) => [
    unique('contract_change_types_tenant_id_id_key').on(t.tenantId, t.id),
    unique('contract_change_types_tenant_code_key').on(t.tenantId, t.code),
    check('contract_change_types_code_format', sql`${t.code} ~ '^[a-z0-9_]{2,60}$'`),
    check('contract_change_types_track_check', sql`${t.track} in (${oneOf(CHANGE_TRACKS)})`),
    check(
      'contract_change_types_instrument_check',
      sql`${t.defaultInstrument} in (${oneOf(INSTRUMENT_KINDS)})`,
    ),
  ],
);

/** Limites de acréscimo e supressão por regime jurídico e base, configuráveis pelo órgão. */
export const changeLimitRules = contracts.table(
  'change_limit_rules',
  {
    id: pk(),
    tenantId: tenantId(),
    legalRegime: text().notNull(),
    scope: text().notNull(),
    additionsPct: numeric({ precision: 7, scale: 4 }).notNull(),
    suppressionsPct: numeric({ precision: 7, scale: 4 }).notNull(),
    legalBasis: text(),
    ...auditColumns,
  },
  (t) => [
    unique('change_limit_rules_key').on(t.tenantId, t.legalRegime, t.scope),
    check('change_limit_rules_scope_check', sql`${t.scope} in (${oneOf(LIMIT_SCOPES)})`),
    check(
      'change_limit_rules_pct_check',
      sql`${t.additionsPct} >= 0 and ${t.suppressionsPct} >= 0`,
    ),
  ],
);

/** Modelo de fluxo por trilha: o órgão escolhe as etapas, a ordem, o perfil e o prazo. */
export const changeWorkflowTemplates = contracts.table(
  'change_workflow_templates',
  {
    id: pk(),
    tenantId: tenantId(),
    track: text().notNull(),
    name: text().notNull(),
    isDefault: boolean().notNull().default(false),
    active: boolean().notNull().default(true),
    ...auditColumns,
  },
  (t) => [
    unique('change_workflow_templates_tenant_id_id_key').on(t.tenantId, t.id),
    // Fase 08: os mesmos modelos de fluxo servem aos procedimentos das atas.
    check(
      'change_workflow_templates_track_check',
      sql`${t.track} in (${oneOf([...CHANGE_TRACKS, ...PR_REQUEST_TRACKS])})`,
    ),
    uniqueIndex('change_workflow_templates_default_key')
      .on(t.tenantId, t.track)
      .where(sql`${t.isDefault}`),
  ],
);

export const changeWorkflowSteps = contracts.table(
  'change_workflow_steps',
  {
    id: pk(),
    tenantId: tenantId(),
    templateId: uuid().notNull(),
    position: integer().notNull(),
    stepCode: text().notNull(),
    /** Perfil responsável pela etapa (código do perfil do órgão). */
    roleCode: text(),
    dueDays: integer(),
    required: boolean().notNull().default(true),
    ...auditColumns,
  },
  (t) => [
    unique('change_workflow_steps_tenant_id_id_key').on(t.tenantId, t.id),
    unique('change_workflow_steps_position_key').on(t.templateId, t.position),
    unique('change_workflow_steps_code_key').on(t.templateId, t.stepCode),
    foreignKey({
      name: 'change_workflow_steps_template_fk',
      columns: [t.tenantId, t.templateId],
      foreignColumns: [changeWorkflowTemplates.tenantId, changeWorkflowTemplates.id],
    }),
    check(
      'change_workflow_steps_code_check',
      sql`${t.stepCode} in (${oneOf(WORKFLOW_STEP_CODES)})`,
    ),
    check('change_workflow_steps_position_check', sql`${t.position} > 0`),
    check('change_workflow_steps_due_check', sql`${t.dueDays} is null or ${t.dueDays} > 0`),
  ],
);

/* ------------------------------------------------------------------------------------------ */
/* Procedimento, alterações, instrumento e tramitação                                         */
/* ------------------------------------------------------------------------------------------ */

/**
 * Instrumento que formaliza uma ou mais alterações: termo aditivo, apostila ou registro sem
 * instrumento (prorrogação automática do contrato por escopo, art. 111). Numerado por contrato e
 * tipo (1º termo aditivo, 2ª apostila). Formalizado, só a publicação ainda muda.
 */
export const contractInstruments = contracts.table(
  'contract_instruments',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    kind: text().notNull(),
    number: integer().notNull().default(0),
    summary: text(),
    legalBasis: text(),
    signedOn: date({ mode: 'string' }),
    effectsStartOn: date({ mode: 'string' }).notNull(),
    publicationRequired: boolean().notNull().default(true),
    publishedOn: date({ mode: 'string' }),
    publicationReference: text(),
    signedDocumentId: uuid(),
    publicationDocumentId: uuid(),
    status: text().notNull().default('rascunho'),
    statusReason: text(),
    formalizedAt: tstz(),
    formalizedBy: uuid(),
    version: integer().notNull().default(1),
    ...auditColumns,
  },
  (t) => [
    unique('contract_instruments_tenant_id_id_key').on(t.tenantId, t.id),
    unique('contract_instruments_number_key').on(t.contractId, t.kind, t.number),
    contractFk('contract_instruments_contract_fk', t),
    documentFk('contract_instruments_signed_document_fk', t, t.signedDocumentId),
    documentFk('contract_instruments_publication_document_fk', t, t.publicationDocumentId),
    check('contract_instruments_kind_check', sql`${t.kind} in (${oneOf(INSTRUMENT_KINDS)})`),
    check('contract_instruments_status_check', sql`${t.status} in (${oneOf(INSTRUMENT_STATUSES)})`),
    check(
      'contract_instruments_formalized_check',
      sql`${t.status} <> 'formalizado' or (${t.formalizedAt} is not null and ${t.formalizedBy} is not null
        and ${t.signedOn} is not null and (${t.kind} = 'registro' or ${t.signedDocumentId} is not null))`,
    ),
    check(
      'contract_instruments_published_check',
      sql`${t.publishedOn} is null or (${t.signedOn} is not null and ${t.publishedOn} >= ${t.signedOn})`,
    ),
    check(
      'contract_instruments_cancel_check',
      sql`${t.status} <> 'cancelado' or ${t.statusReason} is not null`,
    ),
    index('contract_instruments_contract_idx').on(t.tenantId, t.contractId),
  ],
);

/**
 * Procedimento de alteração: o pedido e sua instrução, até a decisão e a formalização. Os valores
 * solicitado, analisado e aprovado são os totais; o detalhe fica nas alterações (linhas).
 */
export const contractChanges = contracts.table(
  'contract_changes',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    number: integer().notNull().default(0),
    year: integer().notNull().default(0),
    changeTypeId: uuid().notNull(),
    /** Copiada do tipo na inserção (gatilho): não muda depois. */
    track: text().notNull(),
    origin: text(),
    initiative: text().notNull().default('administracao'),
    legalBasis: text(),
    description: text().notNull(),
    justification: text().notNull(),
    /** Reequilíbrio: fatos geradores e período dos eventos. */
    facts: text(),
    eventsStartOn: date({ mode: 'string' }),
    eventsEndOn: date({ mode: 'string' }),
    requestedOn: date({ mode: 'string' }).notNull(),
    analyzedOn: date({ mode: 'string' }),
    authorizedOn: date({ mode: 'string' }),
    effectsStartOn: date({ mode: 'string' }),
    orgUnitId: uuid(),
    plannedInstrument: text().notNull(),
    instrumentChoiceReason: text(),
    instrumentId: uuid(),
    limitScope: text().notNull().default('padrao'),
    limitOverrideReason: text(),
    limitOverrideBy: uuid(),
    workflowTemplateId: uuid(),
    currentStep: text(),
    stepDueOn: date({ mode: 'string' }),
    requestedAmount: money(),
    analyzedAmount: money(),
    approvedAmount: money(),
    decision: text(),
    decisionBasis: text(),
    decidedAt: tstz(),
    decidedBy: uuid(),
    status: text().notNull().default('solicitada'),
    statusReason: text(),
    version: integer().notNull().default(1),
    ...auditColumns,
  },
  (t) => [
    unique('contract_changes_tenant_id_id_key').on(t.tenantId, t.id),
    unique('contract_changes_number_key').on(t.contractId, t.year, t.number),
    contractFk('contract_changes_contract_fk', t),
    foreignKey({
      name: 'contract_changes_type_fk',
      columns: [t.tenantId, t.changeTypeId],
      foreignColumns: [contractChangeTypes.tenantId, contractChangeTypes.id],
    }),
    foreignKey({
      name: 'contract_changes_instrument_fk',
      columns: [t.tenantId, t.instrumentId],
      foreignColumns: [contractInstruments.tenantId, contractInstruments.id],
    }),
    foreignKey({
      name: 'contract_changes_org_unit_fk',
      columns: [t.tenantId, t.orgUnitId],
      foreignColumns: [organizationalUnits.tenantId, organizationalUnits.id],
    }),
    foreignKey({
      name: 'contract_changes_workflow_fk',
      columns: [t.tenantId, t.workflowTemplateId],
      foreignColumns: [changeWorkflowTemplates.tenantId, changeWorkflowTemplates.id],
    }),
    check('contract_changes_track_check', sql`${t.track} in (${oneOf(CHANGE_TRACKS)})`),
    check(
      'contract_changes_origin_check',
      sql`${t.origin} is null or ${t.origin} in (${oneOf(CHANGE_ORIGINS)})`,
    ),
    check(
      'contract_changes_initiative_check',
      sql`${t.initiative} in (${oneOf(CHANGE_INITIATIVES)})`,
    ),
    check('contract_changes_status_check', sql`${t.status} in (${oneOf(CHANGE_STATUSES)})`),
    check(
      'contract_changes_instrument_kind_check',
      sql`${t.plannedInstrument} in (${oneOf(INSTRUMENT_KINDS)})`,
    ),
    check('contract_changes_limit_scope_check', sql`${t.limitScope} in (${oneOf(LIMIT_SCOPES)})`),
    check(
      'contract_changes_step_check',
      sql`${t.currentStep} is null or ${t.currentStep} in (${oneOf(WORKFLOW_STEP_CODES)})`,
    ),
    check(
      'contract_changes_decision_check',
      sql`${t.decision} is null or ${t.decision} in (${oneOf(CHANGE_DECISIONS)})`,
    ),
    check(
      'contract_changes_decided_check',
      sql`${t.status} not in ('deferida', 'deferida_parcialmente', 'indeferida', 'em_formalizacao', 'formalizada')
        or (${t.decision} is not null and ${t.decidedAt} is not null and ${t.decidedBy} is not null
          and ${t.decisionBasis} is not null)`,
    ),
    check(
      'contract_changes_decision_status_check',
      sql`${t.decision} is null
        or (${t.decision} = 'indeferido' and ${t.status} in ('indeferida', 'encerrada'))
        or (${t.decision} <> 'indeferido' and ${t.status} in ('deferida', 'deferida_parcialmente', 'em_formalizacao', 'formalizada', 'encerrada', 'cancelada'))`,
    ),
    check(
      'contract_changes_override_check',
      sql`(${t.limitOverrideReason} is null) = (${t.limitOverrideBy} is null)`,
    ),
    check(
      'contract_changes_events_period_check',
      sql`${t.eventsEndOn} is null or ${t.eventsStartOn} is null or ${t.eventsEndOn} >= ${t.eventsStartOn}`,
    ),
    check(
      'contract_changes_cancel_check',
      sql`${t.status} <> 'cancelada' or ${t.statusReason} is not null`,
    ),
    check(
      'contract_changes_texts_check',
      sql`length(trim(${t.description})) > 0 and length(trim(${t.justification})) > 0`,
    ),
    index('contract_changes_contract_idx').on(t.tenantId, t.contractId),
    index('contract_changes_status_idx').on(t.tenantId, t.status),
    index('contract_changes_instrument_idx').on(t.tenantId, t.instrumentId),
  ],
);

/**
 * Cada alteração identificada no procedimento. Valores pedidos e aprovados ficam separados: a
 * formalização usa os aprovados (no deferimento integral, os pedidos valem quando o aprovado
 * não foi informado).
 */
export const contractChangeLines = contracts.table(
  'contract_change_lines',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    changeId: uuid().notNull(),
    position: integer().notNull(),
    nature: text().notNull(),
    direction: text(),
    contractItemId: uuid(),
    /** Item novo (acréscimo de item que o contrato não tinha). */
    newItemDescription: text(),
    newItemUnit: text(),
    quantityDelta: quantity(),
    unitPriceAfter: unitPrice(),
    /** Preço de referência e desconto original, para conferência (arts. 127 e 128). */
    referenceUnitPrice: unitPrice(),
    originalDiscountPct: numeric({ precision: 9, scale: 4 }),
    termEndsAfter: date({ mode: 'string' }),
    clauseReference: text(),
    textBefore: text(),
    textAfter: text(),
    description: text(),
    effectsOn: date({ mode: 'string' }),
    requestedAmount: money(),
    analyzedAmount: money(),
    approvedAmount: money(),
    approvedQuantityDelta: quantity(),
    approvedUnitPrice: unitPrice(),
    approvedTermEnds: date({ mode: 'string' }),
    /** Alteração cadastral: o dado que muda (razão social, nome fantasia, empenho ou outro). */
    cadastralField: text(),
    /** Empenho vinculado por apostila (alteração cadastral do tipo `empenho`). */
    commitmentId: uuid(),
    ...auditColumns,
  },
  (t) => [
    unique('contract_change_lines_tenant_id_id_key').on(t.tenantId, t.id),
    unique('contract_change_lines_position_key').on(t.changeId, t.position),
    contractFk('contract_change_lines_contract_fk', t),
    foreignKey({
      name: 'contract_change_lines_change_fk',
      columns: [t.tenantId, t.changeId],
      foreignColumns: [contractChanges.tenantId, contractChanges.id],
    }),
    foreignKey({
      name: 'contract_change_lines_item_fk',
      columns: [t.tenantId, t.contractItemId],
      foreignColumns: [contractItems.tenantId, contractItems.id],
    }),
    check('contract_change_lines_position_check', sql`${t.position} > 0`),
    check(
      'contract_change_lines_nature_check',
      sql`${t.nature} in (${oneOf(CHANGE_LINE_NATURES)})`,
    ),
    check(
      'contract_change_lines_direction_check',
      sql`${t.direction} is null or ${t.direction} in (${oneOf(CHANGE_DIRECTIONS)})`,
    ),
    check(
      'contract_change_lines_term_check',
      sql`${t.nature} <> 'prazo' or ${t.termEndsAfter} is not null`,
    ),
    check(
      'contract_change_lines_price_check',
      sql`${t.nature} <> 'preco' or (${t.contractItemId} is not null and ${t.unitPriceAfter} is not null and ${t.unitPriceAfter} >= 0)`,
    ),
    check(
      'contract_change_lines_quantity_check',
      sql`${t.nature} not in ('quantitativa', 'qualitativa')
        or ${t.quantityDelta} is null
        or (${t.contractItemId} is not null or (${t.newItemDescription} is not null and ${t.newItemUnit} is not null and ${t.unitPriceAfter} is not null))`,
    ),
    check(
      'contract_change_lines_sign_check',
      sql`(${t.direction} is null or ${t.quantityDelta} is null or (${t.direction} = 'acrescimo' and ${t.quantityDelta} > 0) or (${t.direction} = 'supressao' and ${t.quantityDelta} < 0))
        and (${t.direction} is null or ${t.approvedQuantityDelta} is null or (${t.direction} = 'acrescimo' and ${t.approvedQuantityDelta} > 0) or (${t.direction} = 'supressao' and ${t.approvedQuantityDelta} < 0))`,
    ),
    check(
      'contract_change_lines_value_check',
      sql`${t.nature} <> 'valor' or (${t.direction} is not null and ${t.requestedAmount} is not null)`,
    ),
    foreignKey({
      name: 'contract_change_lines_commitment_fk',
      columns: [t.tenantId, t.commitmentId],
      foreignColumns: [commitments.tenantId, commitments.id],
    }),
    check(
      'contract_change_lines_cadastral_field_check',
      sql`${t.cadastralField} is null or (${t.nature} = 'cadastral' and ${t.cadastralField} in (${oneOf(CADASTRAL_FIELDS)}))`,
    ),
    check(
      'contract_change_lines_cadastral_target_check',
      sql`(${t.cadastralField} is distinct from 'empenho' or ${t.commitmentId} is not null)
        and (${t.commitmentId} is null or ${t.cadastralField} = 'empenho')
        and (${t.cadastralField} not in ('razao_social', 'nome_fantasia') or nullif(btrim(${t.textAfter}), '') is not null)`,
    ),
    index('contract_change_lines_change_idx').on(t.tenantId, t.changeId),
    index('contract_change_lines_item_idx').on(t.tenantId, t.contractItemId),
  ],
);

/** Tramitação do procedimento (somente inserção): encaminhamentos, despachos, manifestações. */
export const contractChangeSteps = contracts.table(
  'contract_change_steps',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    changeId: uuid().notNull(),
    stepCode: text(),
    action: text().notNull(),
    opinionKind: text(),
    fromStatus: text(),
    toStatus: text(),
    assignedRoleCode: text(),
    assignedMembershipId: uuid(),
    dueOn: date({ mode: 'string' }),
    text: text().notNull(),
    documentId: uuid(),
    createdAt: tstz().defaultNow().notNull(),
    createdBy: uuid(),
  },
  (t) => [
    unique('contract_change_steps_tenant_id_id_key').on(t.tenantId, t.id),
    contractFk('contract_change_steps_contract_fk', t),
    foreignKey({
      name: 'contract_change_steps_change_fk',
      columns: [t.tenantId, t.changeId],
      foreignColumns: [contractChanges.tenantId, contractChanges.id],
    }),
    foreignKey({
      name: 'contract_change_steps_membership_fk',
      columns: [t.tenantId, t.assignedMembershipId],
      foreignColumns: [memberships.tenantId, memberships.id],
    }),
    documentFk('contract_change_steps_document_fk', t, t.documentId),
    check(
      'contract_change_steps_code_check',
      sql`${t.stepCode} is null or ${t.stepCode} in (${oneOf(WORKFLOW_STEP_CODES)})`,
    ),
    check(
      'contract_change_steps_action_check',
      sql`${t.action} in (${oneOf(CHANGE_STEP_ACTIONS)})`,
    ),
    check(
      'contract_change_steps_opinion_check',
      sql`(${t.action} = 'manifestacao') = (${t.opinionKind} is not null)
        and (${t.opinionKind} is null or ${t.opinionKind} in (${oneOf(OPINION_KINDS)}))`,
    ),
    check('contract_change_steps_text_check', sql`length(trim(${t.text})) >= 3`),
    index('contract_change_steps_change_idx').on(t.tenantId, t.changeId, t.createdAt),
  ],
);

/* ------------------------------------------------------------------------------------------ */
/* Livros de vigência e de itens                                                              */
/* ------------------------------------------------------------------------------------------ */

/**
 * Livro de vigência (somente inserção). O lançamento `original` é gravado na aprovação do
 * contrato; os demais vêm da formalização. `contracts.ends_on` é a cópia do último lançamento.
 */
export const contractTermEntries = contracts.table(
  'contract_term_entries',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    kind: text().notNull(),
    startsOn: date({ mode: 'string' }),
    endsOn: date({ mode: 'string' }).notNull(),
    effectiveOn: date({ mode: 'string' }).notNull(),
    instrumentId: uuid(),
    changeLineId: uuid(),
    correctsEntryId: uuid(),
    reason: text(),
    createdAt: tstz().defaultNow().notNull(),
    createdBy: uuid(),
  },
  (t) => [
    unique('contract_term_entries_tenant_id_id_key').on(t.tenantId, t.id),
    contractFk('contract_term_entries_contract_fk', t),
    foreignKey({
      name: 'contract_term_entries_instrument_fk',
      columns: [t.tenantId, t.instrumentId],
      foreignColumns: [contractInstruments.tenantId, contractInstruments.id],
    }),
    foreignKey({
      name: 'contract_term_entries_line_fk',
      columns: [t.tenantId, t.changeLineId],
      foreignColumns: [contractChangeLines.tenantId, contractChangeLines.id],
    }),
    foreignKey({
      name: 'contract_term_entries_corrects_fk',
      columns: [t.tenantId, t.correctsEntryId],
      foreignColumns: [t.tenantId, t.id],
    }),
    check('contract_term_entries_kind_check', sql`${t.kind} in (${oneOf(TERM_ENTRY_KINDS)})`),
    check(
      'contract_term_entries_original_check',
      sql`(${t.kind} = 'original') = (${t.startsOn} is not null)`,
    ),
    check(
      'contract_term_entries_source_check',
      sql`${t.kind} = 'original' or (${t.kind} = 'correcao' and ${t.correctsEntryId} is not null and ${t.reason} is not null)
        or (${t.kind} not in ('original', 'correcao') and ${t.instrumentId} is not null)`,
    ),
    uniqueIndex('contract_term_entries_original_key')
      .on(t.contractId)
      .where(sql`${t.kind} = 'original'`),
    index('contract_term_entries_contract_idx').on(t.tenantId, t.contractId, t.createdAt),
  ],
);

/**
 * Livro dos itens (somente inserção): quantidade (com sinal) e preço unitário com data de efeito.
 * `contract_items.quantity` é a soma e `unit_price` o preço do lançamento mais recente; o preço
 * vigente numa data sai de `contracts.item_price_on`.
 */
export const contractItemEntries = contracts.table(
  'contract_item_entries',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    contractItemId: uuid().notNull(),
    kind: text().notNull(),
    quantityDelta: quantity().notNull().default('0'),
    unitPrice: unitPrice(),
    effectiveOn: date({ mode: 'string' }).notNull(),
    instrumentId: uuid(),
    changeLineId: uuid(),
    correctsEntryId: uuid(),
    reason: text(),
    createdAt: tstz().defaultNow().notNull(),
    createdBy: uuid(),
  },
  (t) => [
    unique('contract_item_entries_tenant_id_id_key').on(t.tenantId, t.id),
    contractFk('contract_item_entries_contract_fk', t),
    foreignKey({
      name: 'contract_item_entries_item_fk',
      columns: [t.tenantId, t.contractItemId],
      foreignColumns: [contractItems.tenantId, contractItems.id],
    }),
    foreignKey({
      name: 'contract_item_entries_instrument_fk',
      columns: [t.tenantId, t.instrumentId],
      foreignColumns: [contractInstruments.tenantId, contractInstruments.id],
    }),
    foreignKey({
      name: 'contract_item_entries_line_fk',
      columns: [t.tenantId, t.changeLineId],
      foreignColumns: [contractChangeLines.tenantId, contractChangeLines.id],
    }),
    foreignKey({
      name: 'contract_item_entries_corrects_fk',
      columns: [t.tenantId, t.correctsEntryId],
      foreignColumns: [t.tenantId, t.id],
    }),
    check('contract_item_entries_kind_check', sql`${t.kind} in (${oneOf(ITEM_ENTRY_KINDS)})`),
    check(
      'contract_item_entries_values_check',
      sql`(${t.kind} in ('original', 'item_novo') and ${t.unitPrice} is not null and ${t.quantityDelta} >= 0)
        or (${t.kind} = 'acrescimo' and ${t.quantityDelta} > 0)
        or (${t.kind} = 'supressao' and ${t.quantityDelta} < 0)
        or (${t.kind} = 'preco' and ${t.unitPrice} is not null and ${t.quantityDelta} = 0)
        or (${t.kind} = 'correcao' and ${t.correctsEntryId} is not null and ${t.reason} is not null)`,
    ),
    check('contract_item_entries_price_check', sql`${t.unitPrice} is null or ${t.unitPrice} >= 0`),
    uniqueIndex('contract_item_entries_original_key')
      .on(t.contractItemId)
      .where(sql`${t.kind} in ('original', 'item_novo')`),
    index('contract_item_entries_item_idx').on(t.tenantId, t.contractItemId, t.effectiveOn),
    index('contract_item_entries_contract_idx').on(t.tenantId, t.contractId),
  ],
);

/**
 * Diferença de preço sobre medições já valoradas quando os efeitos de um reajuste, repactuação
 * ou reequilíbrio são anteriores à formalização (somente inserção). A medição atestada não é
 * reescrita; o financeiro cobra a diferença à parte.
 */
export const retroactiveDifferences = contracts.table(
  'retroactive_differences',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    instrumentId: uuid().notNull(),
    changeLineId: uuid().notNull(),
    measurementValuationId: uuid().notNull(),
    measurementId: uuid().notNull(),
    measurementItemId: uuid().notNull(),
    contractItemId: uuid().notNull(),
    quantity: quantity().notNull(),
    previousUnitPrice: unitPrice().notNull(),
    newUnitPrice: unitPrice().notNull(),
    amount: money().notNull(),
    effectiveOn: date({ mode: 'string' }).notNull(),
    createdAt: tstz().defaultNow().notNull(),
    createdBy: uuid(),
  },
  (t) => [
    unique('retroactive_differences_tenant_id_id_key').on(t.tenantId, t.id),
    unique('retroactive_differences_key').on(
      t.instrumentId,
      t.changeLineId,
      t.measurementValuationId,
    ),
    contractFk('retroactive_differences_contract_fk', t),
    foreignKey({
      name: 'retroactive_differences_instrument_fk',
      columns: [t.tenantId, t.instrumentId],
      foreignColumns: [contractInstruments.tenantId, contractInstruments.id],
    }),
    foreignKey({
      name: 'retroactive_differences_line_fk',
      columns: [t.tenantId, t.changeLineId],
      foreignColumns: [contractChangeLines.tenantId, contractChangeLines.id],
    }),
    foreignKey({
      name: 'retroactive_differences_valuation_fk',
      columns: [t.tenantId, t.measurementValuationId],
      foreignColumns: [measurementValuations.tenantId, measurementValuations.id],
    }),
    foreignKey({
      name: 'retroactive_differences_measurement_fk',
      columns: [t.tenantId, t.measurementId],
      foreignColumns: [contractMeasurements.tenantId, contractMeasurements.id],
    }),
    foreignKey({
      name: 'retroactive_differences_measurement_item_fk',
      columns: [t.tenantId, t.measurementItemId],
      foreignColumns: [measurementItems.tenantId, measurementItems.id],
    }),
    foreignKey({
      name: 'retroactive_differences_item_fk',
      columns: [t.tenantId, t.contractItemId],
      foreignColumns: [contractItems.tenantId, contractItems.id],
    }),
    index('retroactive_differences_contract_idx').on(t.tenantId, t.contractId),
  ],
);

/**
 * Histórico dos nomes do fornecedor (somente inserção): razão social e nome fantasia alterados
 * por apostila. `suppliers.name` e `suppliers.trade_name` guardam o valor vigente.
 */
export const supplierNameEntries = contracts.table(
  'supplier_name_entries',
  {
    id: pk(),
    tenantId: tenantId(),
    supplierId: uuid().notNull(),
    contractId: uuid().notNull(),
    field: text().notNull(),
    valueBefore: text(),
    valueAfter: text().notNull(),
    effectiveOn: date({ mode: 'string' }).notNull(),
    instrumentId: uuid().notNull(),
    changeLineId: uuid().notNull(),
    createdAt: tstz().defaultNow().notNull(),
    createdBy: uuid(),
  },
  (t) => [
    unique('supplier_name_entries_tenant_id_id_key').on(t.tenantId, t.id),
    unique('supplier_name_entries_line_key').on(t.changeLineId),
    contractFk('supplier_name_entries_contract_fk', t),
    foreignKey({
      name: 'supplier_name_entries_supplier_fk',
      columns: [t.tenantId, t.supplierId],
      foreignColumns: [suppliers.tenantId, suppliers.id],
    }),
    foreignKey({
      name: 'supplier_name_entries_instrument_fk',
      columns: [t.tenantId, t.instrumentId],
      foreignColumns: [contractInstruments.tenantId, contractInstruments.id],
    }),
    foreignKey({
      name: 'supplier_name_entries_line_fk',
      columns: [t.tenantId, t.changeLineId],
      foreignColumns: [contractChangeLines.tenantId, contractChangeLines.id],
    }),
    check(
      'supplier_name_entries_field_check',
      sql`${t.field} in ('razao_social', 'nome_fantasia')`,
    ),
    index('supplier_name_entries_supplier_idx').on(t.tenantId, t.supplierId, t.createdAt),
  ],
);

/* ------------------------------------------------------------------------------------------ */
/* Índices, reajustes e planilhas de custo                                                    */
/* ------------------------------------------------------------------------------------------ */

/** Índices de preço usados pelo órgão (IPCA, INPC, IGP-M e outros). Nenhum é fixo. */
export const adjustmentIndices = contracts.table(
  'adjustment_indices',
  {
    id: pk(),
    tenantId: tenantId(),
    code: text().notNull(),
    name: text().notNull(),
    /** Instituição responsável (IBGE, FGV...). */
    source: text().notNull(),
    sourceUrl: text(),
    /** Série no SGS do Banco Central, quando houver (importação futura). */
    sgsSeries: integer(),
    description: text(),
    isSystem: boolean().notNull().default(false),
    active: boolean().notNull().default(true),
    ...auditColumns,
  },
  (t) => [
    unique('adjustment_indices_tenant_id_id_key').on(t.tenantId, t.id),
    unique('adjustment_indices_tenant_code_key').on(t.tenantId, t.code),
    check('adjustment_indices_code_format', sql`${t.code} ~ '^[a-z0-9_]{2,40}$'`),
    check(
      'adjustment_indices_source_url_format',
      sql`${t.sourceUrl} is null or ${t.sourceUrl} ~ '^https://'`,
    ),
  ],
);

/**
 * Valores mensais do índice (somente inserção), sempre com a fonte. Correção é um valor novo que
 * aponta o substituído; a visão `adjustment_index_current` mostra só os vigentes.
 */
export const adjustmentIndexValues = contracts.table(
  'adjustment_index_values',
  {
    id: pk(),
    tenantId: tenantId(),
    indexId: uuid().notNull(),
    /** Primeiro dia do mês de referência. */
    referenceMonth: date({ mode: 'string' }).notNull(),
    /** Variação no mês, em %. */
    monthlyRate: numeric({ precision: 12, scale: 6 }),
    /** Número-índice do mês. */
    indexNumber: numeric({ precision: 18, scale: 8 }),
    origin: text().notNull().default('manual'),
    sourceReference: text().notNull(),
    retrievedAt: tstz(),
    fileId: uuid(),
    supersedesId: uuid(),
    reason: text(),
    createdAt: tstz().defaultNow().notNull(),
    createdBy: uuid(),
  },
  (t) => [
    unique('adjustment_index_values_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'adjustment_index_values_index_fk',
      columns: [t.tenantId, t.indexId],
      foreignColumns: [adjustmentIndices.tenantId, adjustmentIndices.id],
    }),
    foreignKey({
      name: 'adjustment_index_values_file_fk',
      columns: [t.tenantId, t.fileId],
      foreignColumns: [files.tenantId, files.id],
    }),
    foreignKey({
      name: 'adjustment_index_values_supersedes_fk',
      columns: [t.tenantId, t.supersedesId],
      foreignColumns: [t.tenantId, t.id],
    }),
    check('adjustment_index_values_month_check', sql`extract(day from ${t.referenceMonth}) = 1`),
    check(
      'adjustment_index_values_value_check',
      sql`${t.monthlyRate} is not null or ${t.indexNumber} is not null`,
    ),
    check(
      'adjustment_index_values_number_check',
      sql`${t.indexNumber} is null or ${t.indexNumber} > 0`,
    ),
    check(
      'adjustment_index_values_rate_check',
      sql`${t.monthlyRate} is null or ${t.monthlyRate} > -100`,
    ),
    check(
      'adjustment_index_values_origin_check',
      sql`${t.origin} in (${oneOf(INDEX_VALUE_ORIGINS)})`,
    ),
    check(
      'adjustment_index_values_origin_date_check',
      sql`${t.origin} = 'manual' or ${t.retrievedAt} is not null`,
    ),
    check(
      'adjustment_index_values_supersedes_check',
      sql`${t.supersedesId} is null or ${t.reason} is not null`,
    ),
    check('adjustment_index_values_source_check', sql`length(trim(${t.sourceReference})) >= 3`),
    uniqueIndex('adjustment_index_values_supersedes_key')
      .on(t.supersedesId)
      .where(sql`${t.supersedesId} is not null`),
    index('adjustment_index_values_month_idx').on(t.tenantId, t.indexId, t.referenceMonth),
  ],
);

/**
 * Cálculo do reajuste ou da repactuação de um procedimento, com a memória gravada. Pode ser
 * recalculado enquanto o procedimento está aberto (o histórico guarda cada versão).
 */
export const priceAdjustments = contracts.table(
  'price_adjustments',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    changeId: uuid().notNull(),
    method: text().notNull(),
    indexId: uuid(),
    baseDate: date({ mode: 'string' }),
    periodStartMonth: date({ mode: 'string' }),
    periodEndMonth: date({ mode: 'string' }),
    rightAcquiredOn: date({ mode: 'string' }),
    factor: numeric({ precision: 18, scale: 8 }),
    percentage: numeric({ precision: 12, scale: 6 }),
    baseAmount: money(),
    adjustmentAmount: money(),
    previousValue: money(),
    updatedValue: money(),
    effectsOn: date({ mode: 'string' }),
    memory: jsonb().notNull().default({}),
    memoryDocumentId: uuid(),
    calculatedAt: tstz(),
    version: integer().notNull().default(1),
    ...auditColumns,
  },
  (t) => [
    unique('price_adjustments_tenant_id_id_key').on(t.tenantId, t.id),
    unique('price_adjustments_change_key').on(t.changeId),
    contractFk('price_adjustments_contract_fk', t),
    foreignKey({
      name: 'price_adjustments_change_fk',
      columns: [t.tenantId, t.changeId],
      foreignColumns: [contractChanges.tenantId, contractChanges.id],
    }),
    foreignKey({
      name: 'price_adjustments_index_fk',
      columns: [t.tenantId, t.indexId],
      foreignColumns: [adjustmentIndices.tenantId, adjustmentIndices.id],
    }),
    documentFk('price_adjustments_memory_document_fk', t, t.memoryDocumentId),
    check('price_adjustments_method_check', sql`${t.method} in (${oneOf(ADJUSTMENT_METHODS)})`),
    check(
      'price_adjustments_index_check',
      sql`${t.method} <> 'indice' or ${t.indexId} is not null`,
    ),
    check(
      'price_adjustments_period_check',
      sql`${t.periodEndMonth} is null or ${t.periodStartMonth} is null or ${t.periodEndMonth} >= ${t.periodStartMonth}`,
    ),
    check('price_adjustments_factor_check', sql`${t.factor} is null or ${t.factor} > 0`),
  ],
);

/** Planilha de custos de uma categoria profissional do contrato (repactuação e reequilíbrio). */
export const costSheets = contracts.table(
  'cost_sheets',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    category: text().notNull(),
    cboCode: text(),
    positions: numeric({ precision: 10, scale: 2 }).notNull(),
    workload: text(),
    collectiveAgreement: text(),
    agreementRegistration: text(),
    /** Mês da data-base da categoria (1 a 12). */
    baseMonth: integer(),
    contractItemId: uuid(),
    active: boolean().notNull().default(true),
    ...auditColumns,
  },
  (t) => [
    unique('cost_sheets_tenant_id_id_key').on(t.tenantId, t.id),
    contractFk('cost_sheets_contract_fk', t),
    foreignKey({
      name: 'cost_sheets_item_fk',
      columns: [t.tenantId, t.contractItemId],
      foreignColumns: [contractItems.tenantId, contractItems.id],
    }),
    check('cost_sheets_positions_check', sql`${t.positions} > 0`),
    check(
      'cost_sheets_base_month_check',
      sql`${t.baseMonth} is null or ${t.baseMonth} between 1 and 12`,
    ),
    index('cost_sheets_contract_idx').on(t.tenantId, t.contractId),
  ],
);

/** Versão da planilha (original, proposta da contratada, analisada, aprovada). Fechada não muda. */
export const costSheetVersions = contracts.table(
  'cost_sheet_versions',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    sheetId: uuid().notNull(),
    version: integer().notNull(),
    kind: text().notNull(),
    changeId: uuid(),
    referenceDate: date({ mode: 'string' }).notNull(),
    agreementValidFrom: date({ mode: 'string' }),
    agreementValidTo: date({ mode: 'string' }),
    notes: text(),
    fileId: uuid(),
    status: text().notNull().default('rascunho'),
    statusReason: text(),
    ...auditColumns,
  },
  (t) => [
    unique('cost_sheet_versions_tenant_id_id_key').on(t.tenantId, t.id),
    unique('cost_sheet_versions_number_key').on(t.sheetId, t.version),
    contractFk('cost_sheet_versions_contract_fk', t),
    foreignKey({
      name: 'cost_sheet_versions_sheet_fk',
      columns: [t.tenantId, t.sheetId],
      foreignColumns: [costSheets.tenantId, costSheets.id],
    }),
    foreignKey({
      name: 'cost_sheet_versions_change_fk',
      columns: [t.tenantId, t.changeId],
      foreignColumns: [contractChanges.tenantId, contractChanges.id],
    }),
    foreignKey({
      name: 'cost_sheet_versions_file_fk',
      columns: [t.tenantId, t.fileId],
      foreignColumns: [files.tenantId, files.id],
    }),
    check('cost_sheet_versions_kind_check', sql`${t.kind} in (${oneOf(COST_SHEET_VERSION_KINDS)})`),
    check(
      'cost_sheet_versions_status_check',
      sql`${t.status} in (${oneOf(COST_SHEET_VERSION_STATUSES)})`,
    ),
    check('cost_sheet_versions_version_check', sql`${t.version} > 0`),
    check(
      'cost_sheet_versions_agreement_check',
      sql`${t.agreementValidTo} is null or ${t.agreementValidFrom} is null or ${t.agreementValidTo} >= ${t.agreementValidFrom}`,
    ),
    check(
      'cost_sheet_versions_change_check',
      sql`${t.kind} = 'original' or ${t.changeId} is not null`,
    ),
    index('cost_sheet_versions_sheet_idx').on(t.tenantId, t.sheetId),
  ],
);

/** Componente de custo estruturado (módulo, rubrica, valor mensal por posto e percentual). */
export const costSheetLines = contracts.table(
  'cost_sheet_lines',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    versionId: uuid().notNull(),
    position: integer().notNull(),
    module: text().notNull(),
    component: text().notNull(),
    kind: text().notNull(),
    amount: money().notNull(),
    percentage: numeric({ precision: 9, scale: 4 }),
    baseNote: text(),
    ...auditColumns,
  },
  (t) => [
    unique('cost_sheet_lines_tenant_id_id_key').on(t.tenantId, t.id),
    unique('cost_sheet_lines_position_key').on(t.versionId, t.position),
    contractFk('cost_sheet_lines_contract_fk', t),
    foreignKey({
      name: 'cost_sheet_lines_version_fk',
      columns: [t.tenantId, t.versionId],
      foreignColumns: [costSheetVersions.tenantId, costSheetVersions.id],
    }),
    check('cost_sheet_lines_kind_check', sql`${t.kind} in (${oneOf(COST_COMPONENT_KINDS)})`),
    check('cost_sheet_lines_position_check', sql`${t.position} > 0`),
    check('cost_sheet_lines_amount_check', sql`${t.amount} >= 0`),
    index('cost_sheet_lines_version_idx').on(t.tenantId, t.versionId),
  ],
);

/** Tipos de documento que têm modelo (mesmos códigos de `contract_documents.kind`). */
export const CHANGE_TEMPLATE_KINDS = [
  'termo_aditivo',
  'apostila',
  'solicitacao_alteracao',
  'justificativa',
  'parecer_tecnico',
  'manifestacao_financeira',
  'parecer_juridico',
  'autorizacao',
  'decisao',
] as const;

/**
 * Modelos HTML dos documentos das alterações, editáveis por órgão (fase 07, entrega 6b). Os
 * campos `{{grupo.campo}}` são preenchidos com dados do contrato, do procedimento e do
 * instrumento; o worker gera a minuta em PDF com a marca "MINUTA". Editar cria nova versão do
 * mesmo registro (coluna `version`); modelos não são apagados, só desativados.
 */
export const changeDocumentTemplates = contracts.table(
  'change_document_templates',
  {
    id: pk(),
    tenantId: tenantId(),
    kind: text().notNull(),
    name: text().notNull(),
    description: text(),
    bodyHtml: text().notNull(),
    isSystem: boolean().notNull().default(false),
    isDefault: boolean().notNull().default(false),
    active: boolean().notNull().default(true),
    version: integer().notNull().default(1),
    ...auditColumns,
  },
  (t) => [
    unique('change_document_templates_tenant_id_id_key').on(t.tenantId, t.id),
    check(
      'change_document_templates_kind_check',
      sql`${t.kind} in (${oneOf(CHANGE_TEMPLATE_KINDS)})`,
    ),
    check('change_document_templates_name_check', sql`length(${t.name}) between 2 and 200`),
    check('change_document_templates_body_check', sql`length(${t.bodyHtml}) between 10 and 200000`),
    uniqueIndex('change_document_templates_default_key')
      .on(t.tenantId, t.kind)
      .where(sql`${t.isDefault}`),
  ],
);
