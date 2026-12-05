import { z } from 'zod';
import { isoDate, keys, optionalText } from './common.js';
import type { RecordHistoryEntry } from './inspection.js';

/**
 * Alterações contratuais (fase 07): procedimento (pedido e instrução), alterações identificadas
 * (linhas), tramitação e decisão. O instrumento que formaliza (termo aditivo, apostila, registro)
 * e os livros de vigência, itens e valores ficam nas entregas seguintes.
 */

export const CHANGE_TRACKS = {
  aditivo: 'Termo aditivo',
  apostilamento: 'Apostilamento',
  reajuste: 'Reajuste',
  repactuacao: 'Repactuação',
  reequilibrio: 'Reequilíbrio econômico-financeiro',
  registro: 'Registro sem instrumento',
} as const;
export type ChangeTrack = keyof typeof CHANGE_TRACKS;

export const INSTRUMENT_KINDS = {
  termo_aditivo: 'Termo aditivo',
  apostila: 'Apostila',
  registro: 'Registro (sem instrumento)',
} as const;
export type InstrumentKind = keyof typeof INSTRUMENT_KINDS;

export const CHANGE_ORIGINS = {
  unilateral: 'Unilateral pela Administração (art. 124, I)',
  acordo: 'Por acordo entre as partes (art. 124, II)',
} as const;
export type ChangeOrigin = keyof typeof CHANGE_ORIGINS;

export const CHANGE_INITIATIVES = {
  administracao: 'Administração',
  contratada: 'Contratada',
} as const;
export type ChangeInitiative = keyof typeof CHANGE_INITIATIVES;

export const CHANGE_STATUSES = {
  solicitada: 'Solicitada',
  em_instrucao: 'Em instrução',
  aguardando_documentos: 'Aguardando documentos',
  aguardando_decisao: 'Aguardando decisão',
  deferida: 'Deferida',
  deferida_parcialmente: 'Deferida parcialmente',
  indeferida: 'Indeferida',
  em_formalizacao: 'Em formalização',
  formalizada: 'Formalizada',
  encerrada: 'Encerrada',
  cancelada: 'Cancelada',
} as const;
export type ChangeStatus = keyof typeof CHANGE_STATUSES;
/** Situações em que o pedido e suas alterações ainda podem ser editados. */
export const CHANGE_OPEN_STATUSES: ChangeStatus[] = [
  'solicitada',
  'em_instrucao',
  'aguardando_documentos',
  'aguardando_decisao',
];
/** Deferidas e ainda sem instrumento formalizado. */
export const CHANGE_AWAITING_FORMALIZATION: ChangeStatus[] = [
  'deferida',
  'deferida_parcialmente',
  'em_formalizacao',
];

export const CHANGE_DECISIONS = {
  deferido: 'Deferido',
  deferido_parcialmente: 'Deferido parcialmente',
  indeferido: 'Indeferido',
} as const;
export type ChangeDecision = keyof typeof CHANGE_DECISIONS;

export const LIMIT_SCOPES = {
  padrao: 'Regra geral',
  reforma_edificio_equipamento: 'Reforma de edifício ou de equipamento',
} as const;
export type LimitScope = keyof typeof LIMIT_SCOPES;

export const CHANGE_LINE_NATURES = {
  quantitativa: 'Quantitativa (item)',
  qualitativa: 'Qualitativa (projeto ou especificação)',
  prazo: 'Prazo de vigência',
  preco: 'Preço unitário',
  valor: 'Valor global',
  clausula: 'Cláusula contratual',
  cadastral: 'Dado cadastral',
} as const;
export type ChangeLineNature = keyof typeof CHANGE_LINE_NATURES;

/** Dado cadastral alterado por apostila (art. 136 da Lei 14.133/2021). */
export const CADASTRAL_FIELDS = {
  razao_social: 'Razão social do contratado',
  nome_fantasia: 'Nome fantasia do contratado',
  empenho: 'Empenho vinculado ao contrato',
  outro: 'Outro dado cadastral',
} as const;
export type CadastralField = keyof typeof CADASTRAL_FIELDS;

export const CHANGE_DIRECTIONS = { acrescimo: 'Acréscimo', supressao: 'Supressão' } as const;
export type ChangeDirection = keyof typeof CHANGE_DIRECTIONS;

/** Etapas possíveis do fluxo (lista fixa); o órgão escolhe quais valem para cada trilha. */
export const WORKFLOW_STEPS = {
  registro: 'Registro do pedido',
  analise_documental: 'Análise documental',
  analise_gestor: 'Análise do gestor',
  manifestacao_tecnica: 'Manifestação técnica',
  analise_financeira: 'Análise financeira e orçamentária',
  analise_juridica: 'Análise jurídica',
  decisao: 'Decisão da autoridade competente',
  formalizacao: 'Formalização do instrumento',
  assinatura: 'Assinatura',
  publicacao: 'Publicação',
  atualizacao_contrato: 'Atualização do contrato',
  encerramento: 'Encerramento',
} as const;
export type WorkflowStep = keyof typeof WORKFLOW_STEPS;

export const OPINION_KINDS = {
  documental: 'Análise documental',
  gestor: 'Manifestação do gestor',
  tecnica: 'Manifestação técnica',
  financeira: 'Manifestação financeira e orçamentária',
  juridica: 'Parecer jurídico',
} as const;
export type OpinionKind = keyof typeof OPINION_KINDS;

/** Etapa do fluxo cumprida por cada tipo de manifestação. */
export const OPINION_STEP: Record<OpinionKind, WorkflowStep> = {
  documental: 'analise_documental',
  gestor: 'analise_gestor',
  tecnica: 'manifestacao_tecnica',
  financeira: 'analise_financeira',
  juridica: 'analise_juridica',
};

export const CHANGE_STEP_ACTIONS = {
  encaminhamento: 'Encaminhamento',
  despacho: 'Despacho',
  devolucao: 'Devolução',
  pendencia: 'Pendência de documentos',
  manifestacao: 'Manifestação',
  decisao: 'Decisão',
  anexo: 'Anexo',
  situacao: 'Mudança de situação',
} as const;
export type ChangeStepAction = keyof typeof CHANGE_STEP_ACTIONS;

// ---------------------------------------------------------------------------
// Entradas
// ---------------------------------------------------------------------------

const signedQuantity = z
  .string()
  .trim()
  .regex(/^-?\d{1,14}(\.\d{1,4})?$/, 'quantidade inválida (use ponto como separador decimal)')
  .refine((v) => Number(v) !== 0, 'a quantidade não pode ser zero');
const unitPrice = z
  .string()
  .trim()
  .regex(/^\d{1,14}(\.\d{1,4})?$/, 'preço inválido (use ponto como separador decimal)');
const amount = z
  .string()
  .trim()
  .regex(/^\d{1,16}(\.\d{1,2})?$/, 'valor inválido (use ponto como separador decimal)');
const percent = z
  .string()
  .trim()
  .regex(/^\d{1,5}(\.\d{1,4})?$/, 'percentual inválido');
const optionalDate = isoDate.nullable().optional();

/** Uma alteração identificada no pedido. As regras por natureza também valem no banco. */
export const changeLineInputSchema = z
  .object({
    nature: z.enum(keys(CHANGE_LINE_NATURES), { message: 'natureza inválida' }),
    direction: z.enum(keys(CHANGE_DIRECTIONS)).nullable().optional(),
    contractItemId: z.uuid('item inválido').nullable().optional(),
    newItemDescription: optionalText(2000),
    newItemUnit: optionalText(40),
    quantityDelta: signedQuantity.nullable().optional(),
    unitPriceAfter: unitPrice.nullable().optional(),
    referenceUnitPrice: unitPrice.nullable().optional(),
    originalDiscountPct: percent.nullable().optional(),
    termEndsAfter: optionalDate,
    clauseReference: optionalText(200),
    textBefore: optionalText(8000),
    textAfter: optionalText(8000),
    description: optionalText(2000),
    effectsOn: optionalDate,
    requestedAmount: amount.nullable().optional(),
    cadastralField: z.enum(keys(CADASTRAL_FIELDS)).nullable().optional(),
    commitmentId: z.uuid('empenho inválido').nullable().optional(),
  })
  .superRefine((l, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    if (l.nature === 'prazo' && !l.termEndsAfter) issue('termEndsAfter', 'informe o novo fim');
    if (l.nature === 'preco') {
      if (!l.contractItemId) issue('contractItemId', 'escolha o item');
      if (!l.unitPriceAfter) issue('unitPriceAfter', 'informe o novo preço unitário');
    }
    if (l.nature === 'quantitativa' || l.nature === 'qualitativa') {
      if (l.quantityDelta && !l.contractItemId) {
        if (!l.newItemDescription) issue('newItemDescription', 'descreva o item novo');
        if (!l.newItemUnit) issue('newItemUnit', 'informe a unidade do item novo');
        if (!l.unitPriceAfter) issue('unitPriceAfter', 'informe o preço do item novo');
        if (Number(l.quantityDelta) < 0) issue('quantityDelta', 'item novo não tem supressão');
      }
      if (l.quantityDelta && l.direction) {
        const positive = Number(l.quantityDelta) > 0;
        if (positive !== (l.direction === 'acrescimo')) {
          issue('quantityDelta', 'o sinal da quantidade não confere com o sentido');
        }
      }
    }
    if (l.nature === 'valor') {
      if (!l.direction) issue('direction', 'informe se é acréscimo ou supressão');
      if (!l.requestedAmount) issue('requestedAmount', 'informe o valor pedido');
    }
    if (l.nature === 'clausula' && !l.textAfter) issue('textAfter', 'informe a nova redação');
    if (l.nature === 'cadastral') {
      if (!l.cadastralField) issue('cadastralField', 'escolha o dado cadastral');
      if (
        (l.cadastralField === 'razao_social' || l.cadastralField === 'nome_fantasia') &&
        !l.textAfter
      ) {
        issue('textAfter', 'informe o novo nome');
      }
      if (l.cadastralField === 'empenho' && !l.commitmentId)
        issue('commitmentId', 'escolha o empenho');
    } else if (l.cadastralField) {
      issue('cadastralField', 'só a alteração cadastral informa o dado cadastral');
    }
    if (l.commitmentId && l.cadastralField !== 'empenho') {
      issue('commitmentId', 'o empenho só se informa na apostila de empenho');
    }
  });
export type ChangeLineInput = z.infer<typeof changeLineInputSchema>;

const changeFields = {
  origin: z.enum(keys(CHANGE_ORIGINS)).nullable().optional(),
  initiative: z.enum(keys(CHANGE_INITIATIVES)).optional(),
  legalBasis: optionalText(1000),
  description: z
    .string()
    .trim()
    .min(10, 'descreva a alteração (mínimo de 10 caracteres)')
    .max(4000),
  justification: z
    .string()
    .trim()
    .min(10, 'registre a justificativa (mínimo de 10 caracteres)')
    .max(8000),
  facts: optionalText(8000),
  eventsStartOn: optionalDate,
  eventsEndOn: optionalDate,
  requestedOn: isoDate,
  orgUnitId: z.uuid('unidade inválida').nullable().optional(),
  plannedInstrument: z.enum(keys(INSTRUMENT_KINDS)).optional(),
  instrumentChoiceReason: optionalText(2000),
  limitScope: z.enum(keys(LIMIT_SCOPES)).optional(),
  requestedAmount: amount.nullable().optional(),
};

export const changeCreateSchema = z
  .object({
    changeTypeId: z.uuid('tipo de alteração inválido'),
    ...changeFields,
    lines: z.array(changeLineInputSchema).max(200).default([]),
  })
  .refine((v) => !v.eventsEndOn || !v.eventsStartOn || v.eventsEndOn >= v.eventsStartOn, {
    message: 'o fim do período dos fatos deve ser posterior ao início',
    path: ['eventsEndOn'],
  });
export type ChangeCreateInput = z.infer<typeof changeCreateSchema>;

/** Edição enquanto o pedido está aberto; `lines`, quando enviado, substitui todas as linhas. */
export const changeUpdateSchema = z.object({
  ...Object.fromEntries(
    Object.entries(changeFields).map(([k, v]) => [k, (v as z.ZodType).optional()]),
  ),
  lines: z.array(changeLineInputSchema).max(200).optional(),
}) as unknown as z.ZodType<
  Partial<Omit<ChangeCreateInput, 'changeTypeId' | 'lines'>> & { lines?: ChangeLineInput[] }
>;
export type ChangeUpdateInput = z.infer<typeof changeUpdateSchema>;

/** Valores analisados e aprovados de uma linha, registrados na decisão. */
export const changeLineDecisionSchema = z.object({
  id: z.uuid('alteração inválida'),
  analyzedAmount: amount.nullable().optional(),
  approvedAmount: amount.nullable().optional(),
  approvedQuantityDelta: signedQuantity.nullable().optional(),
  approvedUnitPrice: unitPrice.nullable().optional(),
  approvedTermEnds: optionalDate,
});

const actionText = z
  .string()
  .trim()
  .min(10, 'registre o despacho (mínimo de 10 caracteres)')
  .max(8000);

export const CHANGE_ACTIONS = {
  instruir: 'Iniciar instrução',
  encaminhar: 'Encaminhar para etapa',
  devolver: 'Devolver para etapa anterior',
  solicitar_documentos: 'Pedir documentos',
  manifestar: 'Registrar manifestação',
  enviar_decisao: 'Enviar para decisão',
  decidir: 'Decidir',
  cancelar: 'Cancelar pedido',
  encerrar: 'Encerrar',
} as const;
export type ChangeAction = keyof typeof CHANGE_ACTIONS;

export const changeActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('instruir'), text: actionText }),
  z.object({
    action: z.literal('encaminhar'),
    stepCode: z.enum(keys(WORKFLOW_STEPS), { message: 'etapa inválida' }),
    text: actionText,
    assignedMembershipId: z.uuid('responsável inválido').nullable().optional(),
    dueOn: optionalDate,
  }),
  z.object({
    action: z.literal('devolver'),
    stepCode: z.enum(keys(WORKFLOW_STEPS), { message: 'etapa inválida' }),
    text: actionText,
  }),
  z.object({ action: z.literal('solicitar_documentos'), text: actionText, dueOn: optionalDate }),
  z.object({
    action: z.literal('manifestar'),
    opinionKind: z.enum(keys(OPINION_KINDS), { message: 'tipo de manifestação inválido' }),
    text: actionText,
    documentId: z.uuid('documento inválido').nullable().optional(),
  }),
  z.object({ action: z.literal('enviar_decisao'), text: actionText }),
  z.object({
    action: z.literal('decidir'),
    decision: z.enum(keys(CHANGE_DECISIONS), { message: 'decisão inválida' }),
    text: actionText,
    authorizedOn: optionalDate,
    analyzedAmount: amount.nullable().optional(),
    approvedAmount: amount.nullable().optional(),
    lines: z.array(changeLineDecisionSchema).max(200).default([]),
  }),
  z.object({ action: z.literal('cancelar'), text: actionText }),
  z.object({ action: z.literal('encerrar'), text: actionText }),
]);
export type ChangeActionInput = z.infer<typeof changeActionSchema>;

const optionalQueryDate = isoDate.optional().or(z.literal('').transform(() => undefined));
const optionalQueryUuid = z
  .uuid()
  .optional()
  .or(z.literal('').transform(() => undefined));

export const changeListQuerySchema = z.object({
  contractId: optionalQueryUuid,
  organizationId: optionalQueryUuid,
  supplierId: optionalQueryUuid,
  changeTypeId: optionalQueryUuid,
  track: z
    .enum(keys(CHANGE_TRACKS))
    .optional()
    .or(z.literal('').transform(() => undefined)),
  status: z
    .enum(keys(CHANGE_STATUSES))
    .optional()
    .or(z.literal('').transform(() => undefined)),
  /** Grupo de situações da central. */
  group: z
    .enum(['abertos', 'aguardando_decisao', 'aguardando_formalizacao', 'atrasados', 'concluidos'])
    .optional()
    .or(z.literal('').transform(() => undefined)),
  year: z.coerce.number().int().min(2000).max(2200).optional(),
  requestedFrom: optionalQueryDate,
  requestedTo: optionalQueryDate,
  q: z.string().trim().max(200).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type ChangeListQuery = z.infer<typeof changeListQuerySchema>;

// ---------------------------------------------------------------------------
// Saídas
// ---------------------------------------------------------------------------

export interface ChangeType {
  id: string;
  code: string;
  name: string;
  track: ChangeTrack;
  defaultInstrument: InstrumentKind;
  legalBasis: string | null;
  legalRegimes: string[] | null;
  isSystem: boolean;
  active: boolean;
}

export interface WorkflowTemplateStep {
  position: number;
  stepCode: WorkflowStep;
  roleCode: string | null;
  dueDays: number | null;
  required: boolean;
}

export interface WorkflowTemplate {
  id: string;
  track: ChangeTrack;
  name: string;
  isDefault: boolean;
  active: boolean;
  steps: WorkflowTemplateStep[];
}

export interface ChangeSummary {
  id: string;
  number: number;
  year: number;
  status: ChangeStatus;
  track: ChangeTrack;
  type: { id: string; code: string; name: string };
  contract: { id: string; number: string; supplierName: string; organizationName: string };
  description: string;
  requestedOn: string;
  plannedInstrument: InstrumentKind;
  currentStep: WorkflowStep | null;
  stepDueOn: string | null;
  overdue: boolean;
  requestedAmount: string | null;
  approvedAmount: string | null;
  decision: ChangeDecision | null;
  instrumentId: string | null;
  createdAt: string;
}

export interface ChangeLine {
  id: string;
  position: number;
  nature: ChangeLineNature;
  direction: ChangeDirection | null;
  contractItem: {
    id: string;
    position: number;
    description: string;
    unit: string;
    quantity: string;
    unitPrice: string;
  } | null;
  newItemDescription: string | null;
  newItemUnit: string | null;
  quantityDelta: string | null;
  unitPriceAfter: string | null;
  referenceUnitPrice: string | null;
  originalDiscountPct: string | null;
  termEndsAfter: string | null;
  clauseReference: string | null;
  textBefore: string | null;
  textAfter: string | null;
  description: string | null;
  effectsOn: string | null;
  requestedAmount: string | null;
  analyzedAmount: string | null;
  approvedAmount: string | null;
  approvedQuantityDelta: string | null;
  approvedUnitPrice: string | null;
  approvedTermEnds: string | null;
  cadastralField: CadastralField | null;
  commitment: { id: string; number: string; year: number } | null;
  /** Valor estimado da linha pelo preço vigente (quantidade × preço; item novo × preço novo). */
  estimatedAmount: string | null;
}

export interface ChangeStepRecord {
  id: string;
  stepCode: WorkflowStep | null;
  action: ChangeStepAction;
  opinionKind: OpinionKind | null;
  fromStatus: ChangeStatus | null;
  toStatus: ChangeStatus | null;
  assignedTo: string | null;
  dueOn: string | null;
  text: string;
  documentId: string | null;
  createdAt: string;
  createdBy: string | null;
}

/** Etapa do fluxo do procedimento, com o que já foi cumprido. */
export interface ChangeWorkflowProgress {
  stepCode: WorkflowStep;
  required: boolean;
  roleCode: string | null;
  dueDays: number | null;
  done: boolean;
  current: boolean;
}

export interface ChangeDetail extends ChangeSummary {
  origin: ChangeOrigin | null;
  initiative: ChangeInitiative;
  legalBasis: string | null;
  justification: string;
  facts: string | null;
  eventsStartOn: string | null;
  eventsEndOn: string | null;
  analyzedOn: string | null;
  authorizedOn: string | null;
  effectsStartOn: string | null;
  orgUnit: { id: string; name: string } | null;
  instrumentChoiceReason: string | null;
  limitScope: LimitScope;
  limitOverrideReason: string | null;
  analyzedAmount: string | null;
  decisionBasis: string | null;
  decidedAt: string | null;
  decidedBy: string | null;
  statusReason: string | null;
  createdBy: string | null;
  lines: ChangeLine[];
  steps: ChangeStepRecord[];
  workflow: ChangeWorkflowProgress[];
  /** Ações que o usuário pode praticar agora (a API confere de novo). */
  allowedActions: ChangeAction[];
  canEdit: boolean;
  history: RecordHistoryEntry[];
}

export interface ChangeListResult {
  items: ChangeSummary[];
  total: number;
  page: number;
  pageSize: number;
}

/** Indicadores da central, contados por situação (sem sobreposição entre os grupos). */
export interface ChangeOverview {
  open: number;
  awaitingDecision: number;
  awaitingFormalization: number;
  overdue: number;
  formalizedInYear: number;
  byTrack: { track: ChangeTrack; open: number; total: number }[];
  /**
   * Soma dos lançamentos do livro de valores com origem em instrumento, no exercício. Nulo para
   * quem não consulta valores de contratos.
   */
  financialImpact: {
    additions: string;
    suppressions: string;
    readjustments: string;
    repactuations: string;
    revisions: string;
    net: string;
  } | null;
  year: number;
}

export interface ChangeWriteResult {
  id: string;
  warnings: string[];
}

// ---------------------------------------------------------------------------
// Instrumentos (termo aditivo, apostila, registro) e formalização
// ---------------------------------------------------------------------------

export const INSTRUMENT_STATUSES = {
  rascunho: 'Em preparação',
  formalizado: 'Formalizado',
  cancelado: 'Cancelado',
} as const;
export type InstrumentStatus = keyof typeof INSTRUMENT_STATUSES;

export const instrumentCreateSchema = z.object({
  kind: z.enum(keys(INSTRUMENT_KINDS), { message: 'tipo de instrumento inválido' }),
  summary: optionalText(4000),
  legalBasis: optionalText(1000),
  effectsStartOn: isoDate,
  publicationRequired: z.boolean().default(true),
  changeIds: z
    .array(z.uuid('pedido inválido'))
    .min(1, 'escolha ao menos um pedido deferido')
    .max(50),
});
export type InstrumentCreateInput = z.infer<typeof instrumentCreateSchema>;

export const instrumentUpdateSchema = z.object({
  summary: optionalText(4000),
  legalBasis: optionalText(1000),
  signedOn: optionalDate,
  effectsStartOn: isoDate.optional(),
  publicationRequired: z.boolean().optional(),
  signedDocumentId: z.uuid('documento inválido').nullable().optional(),
  /** Substitui os pedidos ligados ao instrumento. */
  changeIds: z.array(z.uuid('pedido inválido')).min(1).max(50).optional(),
});
export type InstrumentUpdateInput = z.infer<typeof instrumentUpdateSchema>;

export const instrumentFormalizeSchema = z.object({
  /** Análise fundamentada exigida quando a alteração passa do limite configurado (art. 125). */
  limitOverrideReason: z
    .string()
    .trim()
    .min(20, 'fundamente a alteração acima do limite (mínimo de 20 caracteres)')
    .max(8000)
    .optional(),
});

export const instrumentPublicationSchema = z.object({
  publishedOn: isoDate,
  publicationReference: z
    .string()
    .trim()
    .min(3, 'informe o veículo, a edição ou o link (PNCP, diário oficial)')
    .max(500),
  publicationDocumentId: z.uuid('documento inválido').nullable().optional(),
});

export const instrumentCancelSchema = z.object({
  reason: z.string().trim().min(10, 'informe o motivo (mínimo de 10 caracteres)').max(4000),
});

/** Correção do último lançamento de vigência (erro de registro), com motivo. */
export const termCorrectionSchema = z.object({
  endsOn: isoDate,
  reason: z
    .string()
    .trim()
    .min(10, 'informe o motivo da correção (mínimo de 10 caracteres)')
    .max(4000),
});

/** Estorno de lançamento do livro de valores feito por engano, com motivo. */
export const valueReversalSchema = z.object({
  entryId: z.uuid('lançamento inválido'),
  reason: z
    .string()
    .trim()
    .min(10, 'informe o motivo do estorno (mínimo de 10 caracteres)')
    .max(4000),
});

export const contractAsOfQuerySchema = z.object({ date: isoDate });

export interface InstrumentSummary {
  id: string;
  contractId: string;
  contractNumber: string;
  kind: InstrumentKind;
  number: number;
  /** "1º termo aditivo", "2ª apostila". */
  label: string;
  status: InstrumentStatus;
  summary: string | null;
  effectsStartOn: string;
  signedOn: string | null;
  publicationRequired: boolean;
  publishedOn: string | null;
  publicationReference: string | null;
  /** Formalizado com publicação exigida e ainda não registrada (art. 94). */
  awaitingPublication: boolean;
  formalizedAt: string | null;
  changeCount: number;
}

export interface LimitState {
  initialUpdatedValue: string;
  additions: string;
  suppressions: string;
  additionsPct: string | null;
  suppressionsPct: string | null;
}

export interface InstrumentPreview {
  ok: boolean;
  /** Recusa do banco na simulação (ex.: supressão abaixo do executado). */
  error: string | null;
  before: { endsOn: string; currentValue: string; limits: LimitState };
  after: { endsOn: string; currentValue: string; limits: LimitState } | null;
  termEntries: { kind: string; endsOn: string; effectiveOn: string }[];
  itemEntries: {
    kind: string;
    itemDescription: string;
    quantityDelta: string;
    unitPrice: string | null;
    effectiveOn: string;
  }[];
  valueEntries: { kind: string; amount: string; effectiveOn: string; description: string }[];
  retroactiveAmount: string;
  /** Alterações cadastrais (razão social, nome fantasia e empenhos vinculados). */
  cadastralEntries: { field: CadastralField; before: string | null; after: string }[];
  /** Limites aplicáveis ao regime e à natureza do pedido (nulo: não configurado). */
  additionsLimit: string | null;
  suppressionsLimit: string | null;
  limitExceeded: boolean;
  messages: string[];
}

export interface InstrumentDetail extends InstrumentSummary {
  legalBasis: string | null;
  signedDocumentId: string | null;
  publicationDocumentId: string | null;
  statusReason: string | null;
  formalizedBy: string | null;
  changes: ChangeSummary[];
  /** Simulação dos efeitos, só enquanto em preparação. */
  preview: InstrumentPreview | null;
  canManage: boolean;
  canFormalize: boolean;
  history: RecordHistoryEntry[];
}

export interface TermEntry {
  id: string;
  kind: 'original' | 'prorrogacao' | 'prorrogacao_automatica' | 'reducao' | 'correcao';
  startsOn: string | null;
  endsOn: string;
  effectiveOn: string;
  instrument: { id: string; label: string } | null;
  reason: string | null;
  createdAt: string;
  createdBy: string | null;
}

export interface ContractTermHistory {
  originalStartsOn: string;
  originalEndsOn: string;
  currentEndsOn: string;
  changes: number;
  entries: TermEntry[];
  /** Alerta do limite de vigência de serviços e fornecimentos contínuos (art. 107). */
  warnings: string[];
}

export interface ContractChangeLimits extends LimitState {
  legalRegime: string;
  standardAdditionsLimit: string | null;
  standardSuppressionsLimit: string | null;
  renovationAdditionsLimit: string | null;
  renovationSuppressionsLimit: string | null;
}

export interface ContractAsOf {
  date: string;
  endsOn: string | null;
  currentValue: string;
  items: { id: string; description: string; unit: string; quantity: string; unitPrice: string }[];
}

// ---------------------------------------------------------------------------
// Índices de reajuste e cálculo do reajuste (memória de cálculo)
// ---------------------------------------------------------------------------

/** Mês de referência: aceita AAAA-MM ou AAAA-MM-01 e grava o primeiro dia do mês. */
export const referenceMonthSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-(0[1-9]|1[0-2])(-01)?$/, 'mês inválido (AAAA-MM)')
  .transform((v) => (v.length === 7 ? `${v}-01` : v));

export const adjustmentIndexInputSchema = z.object({
  code: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9_]{2,40}$/, 'código com letras minúsculas, números e _'),
  name: z.string().trim().min(2, 'informe o nome').max(200),
  source: z.string().trim().min(2, 'informe a instituição responsável').max(200),
  sourceUrl: z
    .string()
    .trim()
    .regex(/^https:\/\//, 'o endereço deve começar com https://')
    .max(500)
    .nullable()
    .optional()
    .or(z.literal('').transform(() => null)),
  sgsSeries: z.number().int().positive().nullable().optional(),
  description: optionalText(2000),
});
export type AdjustmentIndexInput = z.infer<typeof adjustmentIndexInputSchema>;

export const adjustmentIndexUpdateSchema = adjustmentIndexInputSchema
  .omit({ code: true })
  .partial()
  .extend({ active: z.boolean().optional() });

const signedRate = z
  .string()
  .trim()
  .regex(/^-?\d{1,5}(\.\d{1,6})?$/, 'variação inválida (em %, ponto como separador)');
const indexNumber = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,8})?$/, 'número-índice inválido');

export const indexValueInputSchema = z
  .object({
    referenceMonth: referenceMonthSchema,
    monthlyRate: signedRate.nullable().optional(),
    indexNumber: indexNumber.nullable().optional(),
    /** Fonte consultada: publicação, tabela ou endereço oficial. Obrigatória. */
    sourceReference: z
      .string()
      .trim()
      .min(3, 'informe a fonte consultada (publicação, tabela ou endereço)')
      .max(1000),
    fileId: z.uuid('arquivo inválido').nullable().optional(),
    /** Valor vigente que este corrige (exige motivo). */
    supersedesId: z.uuid().nullable().optional(),
    reason: optionalText(2000),
  })
  .refine((v) => v.monthlyRate || v.indexNumber, {
    message: 'informe a variação do mês ou o número-índice',
    path: ['monthlyRate'],
  })
  .refine((v) => !v.supersedesId || v.reason, {
    message: 'informe o motivo da correção',
    path: ['reason'],
  });
export type IndexValueInput = z.infer<typeof indexValueInputSchema>;

export const ADJUSTMENT_METHODS = {
  indice: 'Índice de preços',
  planilha: 'Planilha de custos',
  manual: 'Percentual informado (com justificativa)',
} as const;
export type AdjustmentMethod = keyof typeof ADJUSTMENT_METHODS;

export const priceAdjustmentInputSchema = z
  .object({
    method: z.enum(['indice', 'manual'], { message: 'método inválido' }),
    indexId: z.uuid('índice inválido').nullable().optional(),
    /** Data-base do contrato ou do último reajuste (padrão: a do contrato ou do último reajuste). */
    baseDate: optionalDate,
    periodStartMonth: referenceMonthSchema,
    periodEndMonth: referenceMonthSchema,
    effectsOn: isoDate,
    /** Método manual: percentual com sinal, em %. */
    manualPercentage: signedRate.nullable().optional(),
    /** Contrato sem itens: valor sobre o qual o reajuste incide. */
    baseAmount: amount.nullable().optional(),
    justification: optionalText(4000),
  })
  .refine((v) => v.periodEndMonth >= v.periodStartMonth, {
    message: 'o mês final deve ser igual ou posterior ao inicial',
    path: ['periodEndMonth'],
  })
  .refine((v) => v.method !== 'indice' || v.indexId, {
    message: 'escolha o índice',
    path: ['indexId'],
  })
  .refine((v) => v.method !== 'manual' || (v.manualPercentage && v.justification), {
    message: 'informe o percentual e a justificativa',
    path: ['manualPercentage'],
  });
export type PriceAdjustmentInput = z.infer<typeof priceAdjustmentInputSchema>;

export interface AdjustmentIndex {
  id: string;
  code: string;
  name: string;
  source: string;
  sourceUrl: string | null;
  sgsSeries: number | null;
  description: string | null;
  isSystem: boolean;
  active: boolean;
  valueCount: number;
  firstMonth: string | null;
  lastMonth: string | null;
}

export interface IndexValue {
  id: string;
  referenceMonth: string;
  monthlyRate: string | null;
  indexNumber: string | null;
  origin: 'manual' | 'sgs';
  sourceReference: string;
  fileId: string | null;
  supersedesId: string | null;
  reason: string | null;
  createdAt: string;
  createdBy: string | null;
}

export interface PriceAdjustmentItem {
  itemId: string;
  description: string;
  unit: string;
  quantity: string;
  executedBefore: string;
  remaining: string;
  priceBefore: string;
  priceAfter: string;
  amount: string;
}

/** Resultado do cálculo, que é também a memória de cálculo gravada. */
export interface PriceAdjustmentResult {
  method: 'indice' | 'manual' | 'planilha';
  index: { id: string; code: string; name: string; source: string } | null;
  baseDate: string | null;
  rightAcquiredOn: string | null;
  periodStartMonth: string;
  periodEndMonth: string;
  effectsOn: string;
  months: {
    month: string;
    monthlyRate: string | null;
    indexNumber: string | null;
    sourceReference: string;
  }[];
  formula: string;
  factor: string;
  percentage: string;
  items: PriceAdjustmentItem[];
  baseAmount: string | null;
  adjustmentAmount: string;
  /** Diferença estimada sobre medições já valoradas a partir dos efeitos (exata na formalização). */
  retroactiveEstimate: string;
  justification: string | null;
  warnings: string[];
  saved: boolean;
  calculatedAt: string | null;
}

// ---------------------------------------------------------------------------------------------
// Planilhas de custo: repactuação e reequilíbrio (fase 07, entrega 5)
// ---------------------------------------------------------------------------------------------

export const COST_LINE_KINDS = {
  salario: 'Salário',
  beneficio: 'Benefício',
  encargo: 'Encargo social e trabalhista',
  insumo: 'Insumo (material, uniforme, equipamento)',
  custo_indireto: 'Custo indireto',
  lucro: 'Lucro',
  tributo: 'Tributo',
  outro: 'Outro',
} as const;
export type CostLineKind = keyof typeof COST_LINE_KINDS;

/** Rubricas de mão de obra, repactuadas pela convenção coletiva (art. 135, I). */
export const LABOR_COST_KINDS: CostLineKind[] = ['salario', 'beneficio', 'encargo'];

export const COST_SHEET_VERSION_KINDS = {
  original: 'Original (proposta vencedora)',
  proposta: 'Proposta da contratada',
  analisada: 'Analisada pela Administração',
  aprovada: 'Aprovada',
} as const;
export type CostSheetVersionKind = keyof typeof COST_SHEET_VERSION_KINDS;

export const COST_SHEET_VERSION_STATUSES = { rascunho: 'Rascunho', fechada: 'Fechada' } as const;
export type CostSheetVersionStatus = keyof typeof COST_SHEET_VERSION_STATUSES;

const positions = z
  .string()
  .trim()
  .regex(/^\d{1,8}(\.\d{1,2})?$/, 'quantidade de postos inválida')
  .refine((v) => Number(v) > 0, 'informe ao menos um posto');

export const costSheetInputSchema = z.object({
  /** Categoria profissional (ex.: servente de limpeza). */
  category: z.string().trim().min(2, 'informe a categoria profissional').max(200),
  cboCode: z
    .string()
    .trim()
    .regex(/^\d{4}-?\d{2}$/, 'CBO inválido (ex.: 5143-20)')
    .nullable()
    .optional()
    .or(z.literal('').transform(() => null)),
  positions,
  workload: optionalText(100),
  collectiveAgreement: optionalText(300),
  agreementRegistration: optionalText(100),
  /** Mês da data-base da categoria (1 a 12). */
  baseMonth: z.number().int().min(1).max(12).nullable().optional(),
  contractItemId: z.uuid('item inválido').nullable().optional(),
});
export type CostSheetInput = z.infer<typeof costSheetInputSchema>;

export const costSheetUpdateSchema = costSheetInputSchema
  .partial()
  .extend({ active: z.boolean().optional() });

export const costSheetLineInputSchema = z.object({
  module: z.string().trim().min(1, 'informe o módulo').max(120),
  component: z.string().trim().min(2, 'informe a rubrica').max(200),
  kind: z.enum(keys(COST_LINE_KINDS), { message: 'tipo de rubrica inválido' }),
  amount,
  percentage: percent.nullable().optional(),
  baseNote: optionalText(1000),
});
export type CostSheetLineInput = z.infer<typeof costSheetLineInputSchema>;

export const costSheetVersionInputSchema = z
  .object({
    kind: z.enum(keys(COST_SHEET_VERSION_KINDS), { message: 'tipo de versão inválido' }),
    /** Pedido de repactuação ou reequilíbrio (obrigatório fora da versão original). */
    changeId: z.uuid('pedido inválido').nullable().optional(),
    referenceDate: isoDate,
    agreementValidFrom: optionalDate,
    agreementValidTo: optionalDate,
    notes: optionalText(4000),
    fileId: z.uuid('arquivo inválido').nullable().optional(),
    /** Copia as rubricas de outra versão da mesma planilha (as linhas enviadas têm precedência). */
    copyFromVersionId: z.uuid().nullable().optional(),
    lines: z.array(costSheetLineInputSchema).max(300).optional(),
  })
  .refine((v) => v.kind === 'original' || v.changeId, {
    message: 'ligue a versão ao pedido de repactuação ou reequilíbrio',
    path: ['changeId'],
  })
  .refine(
    (v) =>
      !v.agreementValidFrom || !v.agreementValidTo || v.agreementValidTo >= v.agreementValidFrom,
    {
      message: 'o fim da vigência da convenção deve ser posterior ao início',
      path: ['agreementValidTo'],
    },
  );
export type CostSheetVersionInput = z.infer<typeof costSheetVersionInputSchema>;

export const costSheetVersionUpdateSchema = z.object({
  referenceDate: isoDate.optional(),
  agreementValidFrom: optionalDate,
  agreementValidTo: optionalDate,
  notes: optionalText(4000),
  fileId: z.uuid('arquivo inválido').nullable().optional(),
  /** Quando enviado, substitui todas as rubricas. */
  lines: z.array(costSheetLineInputSchema).max(300).optional(),
});
export type CostSheetVersionUpdateInput = z.infer<typeof costSheetVersionUpdateSchema>;

export const costSheetCompareQuerySchema = z.object({
  from: z.uuid('versão inválida'),
  to: z.uuid('versão inválida'),
});

export const repactuationInputSchema = z.object({
  /** Início dos efeitos financeiros (em geral, a data-base da nova convenção). */
  effectsOn: isoDate,
  justification: optionalText(4000),
});
export type RepactuationInput = z.infer<typeof repactuationInputSchema>;

export interface CostSheetLine {
  id: string;
  position: number;
  module: string;
  component: string;
  kind: CostLineKind;
  amount: string;
  percentage: string | null;
  baseNote: string | null;
}

export interface CostSheetVersionSummary {
  id: string;
  version: number;
  kind: CostSheetVersionKind;
  status: CostSheetVersionStatus;
  changeId: string | null;
  changeNumber: string | null;
  referenceDate: string;
  agreementValidFrom: string | null;
  agreementValidTo: string | null;
  monthlyPerPosition: string;
  monthlyTotal: string;
  laborPerPosition: string;
  suppliesPerPosition: string;
  createdAt: string;
}

export interface CostSheetVersionDetail extends CostSheetVersionSummary {
  sheetId: string;
  contractId: string;
  category: string;
  positions: string;
  notes: string | null;
  fileId: string | null;
  lines: CostSheetLine[];
}

export interface CostSheet {
  id: string;
  contractId: string;
  category: string;
  cboCode: string | null;
  positions: string;
  workload: string | null;
  collectiveAgreement: string | null;
  agreementRegistration: string | null;
  baseMonth: number | null;
  contractItem: { id: string; description: string; unit: string; unitPrice: string } | null;
  active: boolean;
  versions: CostSheetVersionSummary[];
}

export interface CostSheetComparisonLine {
  module: string;
  component: string;
  kind: CostLineKind;
  from: string | null;
  to: string | null;
  difference: string;
  /** Variação em % sobre a versão de partida (nula quando a rubrica é nova). */
  variation: string | null;
}

export interface CostSheetComparison {
  sheetId: string;
  category: string;
  positions: string;
  from: CostSheetVersionSummary;
  to: CostSheetVersionSummary;
  lines: CostSheetComparisonLine[];
  laborDifference: string;
  suppliesDifference: string;
  otherDifference: string;
  monthlyPerPositionDifference: string;
  monthlyTotalDifference: string;
}

export interface RepactuationCategory {
  sheetId: string;
  category: string;
  positions: string;
  contractItemId: string | null;
  base: CostSheetVersionSummary;
  proposed: CostSheetVersionSummary | null;
  analyzed: CostSheetVersionSummary | null;
  approved: CostSheetVersionSummary | null;
  /** Diferença mensal por posto da versão mais avançada (aprovada, analisada ou proposta). */
  monthlyPerPositionDifference: string;
  remainingMonths: string;
  requestedAmount: string;
  analyzedAmount: string | null;
  approvedAmount: string | null;
  unitPriceBefore: string | null;
  unitPriceAfter: string | null;
}

export interface RepactuationResult {
  changeId: string;
  track: 'repactuacao' | 'reequilibrio';
  effectsOn: string;
  contractEndsOn: string;
  categories: RepactuationCategory[];
  requestedAmount: string;
  analyzedAmount: string | null;
  approvedAmount: string | null;
  warnings: string[];
}

// ---------------------------------------------------------------------------------------------
// Modelos de documento, minutas e relatórios das alterações (fase 07, entrega 6b)
// ---------------------------------------------------------------------------------------------

export const CHANGE_TEMPLATE_KINDS = {
  termo_aditivo: 'Termo aditivo',
  apostila: 'Apostila',
  solicitacao_alteracao: 'Solicitação de alteração',
  justificativa: 'Justificativa',
  parecer_tecnico: 'Manifestação técnica',
  manifestacao_financeira: 'Manifestação financeira',
  parecer_juridico: 'Parecer jurídico',
  autorizacao: 'Autorização',
  decisao: 'Decisão',
} as const;
export type ChangeTemplateKind = keyof typeof CHANGE_TEMPLATE_KINDS;

const templateBody = z
  .string()
  .min(10, 'escreva o texto do modelo')
  .max(200_000, 'o modelo passou do tamanho máximo');

export const changeTemplateInputSchema = z.object({
  kind: z.enum(keys(CHANGE_TEMPLATE_KINDS), { message: 'tipo de modelo inválido' }),
  name: z.string().trim().min(2, 'informe o nome').max(200),
  description: optionalText(1000),
  bodyHtml: templateBody,
  isDefault: z.boolean().optional(),
});
export type ChangeTemplateInput = z.infer<typeof changeTemplateInputSchema>;

export const changeTemplateUpdateSchema = changeTemplateInputSchema
  .omit({ kind: true })
  .partial()
  .extend({ active: z.boolean().optional() });

export const documentDraftSchema = z.object({
  /** Modelo a usar; sem ele, o padrão do tipo. */
  templateId: z.uuid('modelo inválido').nullable().optional(),
  /** Tipo do documento, para pedidos (o instrumento já define o seu). */
  kind: z.enum(keys(CHANGE_TEMPLATE_KINDS)).nullable().optional(),
});
export type DocumentDraftInput = z.infer<typeof documentDraftSchema>;

export interface ChangeDocumentTemplate {
  id: string;
  kind: ChangeTemplateKind;
  name: string;
  description: string | null;
  bodyHtml: string;
  isSystem: boolean;
  isDefault: boolean;
  active: boolean;
  version: number;
  updatedAt: string;
  updatedBy: string | null;
}

export interface DocumentDraftPreview {
  template: { id: string; name: string; version: number };
  /** HTML preenchido (mostre num quadro isolado, sem scripts). */
  html: string;
  /** Campos sem valor ou desconhecidos no texto. */
  missing: string[];
}

export const CHANGE_REPORT_KINDS = {
  alteracoes_contrato: 'Histórico de alterações do contrato',
  alteracoes_consolidado: 'Alterações contratuais consolidadas',
} as const;
export type ChangeReportKind = keyof typeof CHANGE_REPORT_KINDS;
export const CHANGE_DOCUMENT_REPORT_KINDS = {
  ...CHANGE_REPORT_KINDS,
  minuta_documento: 'Minuta de documento',
} as const;
export type ChangeDocumentReportKind = keyof typeof CHANGE_DOCUMENT_REPORT_KINDS;

export const changeReportRequestSchema = z
  .object({
    kind: z.enum(keys(CHANGE_REPORT_KINDS), { message: 'relatório inválido' }),
    contractId: z.uuid('contrato inválido').nullable().optional(),
    organizationId: z.uuid('entidade inválida').nullable().optional(),
    periodStart: isoDate.nullable().optional(),
    periodEnd: isoDate.nullable().optional(),
  })
  .refine((v) => v.kind !== 'alteracoes_contrato' || v.contractId, {
    message: 'escolha o contrato',
    path: ['contractId'],
  })
  .refine((v) => !v.periodStart || !v.periodEnd || v.periodEnd >= v.periodStart, {
    message: 'o fim do período não pode ser antes do início',
    path: ['periodEnd'],
  });
export type ChangeReportRequestInput = z.infer<typeof changeReportRequestSchema>;

export const changeReportListQuerySchema = z.object({
  kind: z.enum(keys(CHANGE_DOCUMENT_REPORT_KINDS)).optional(),
  contractId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export interface ChangeReportSummary {
  id: string;
  kind: ChangeDocumentReportKind;
  title: string;
  status: 'pendente' | 'emitido' | 'falhou';
  statusReason: string | null;
  contract: { id: string; number: string } | null;
  periodStart: string | null;
  periodEnd: string | null;
  verificationCode: string;
  requestedBy: string | null;
  createdAt: string;
  issuedAt: string | null;
  sizeBytes: number | null;
}

/* ------------------------------------------------------------------------------------------ */
/* Configurações editáveis (tipos, limites e fluxos)                                          */
/* ------------------------------------------------------------------------------------------ */

const settingsReason = z
  .string()
  .trim()
  .min(10, 'registre o motivo da mudança (mínimo de 10 caracteres)')
  .max(2000);

export interface ChangeLimitRule {
  id: string;
  legalRegime: string;
  scope: LimitScope;
  additionsPct: string;
  suppressionsPct: string;
  legalBasis: string | null;
}

export const changeTypeUpdateSchema = z.object({
  name: z.string().trim().min(3, 'informe o nome').max(200).optional(),
  defaultInstrument: z.enum(keys(INSTRUMENT_KINDS)).optional(),
  legalBasis: optionalText(1000),
  active: z.boolean().optional(),
  reason: settingsReason,
});
export type ChangeTypeUpdateInput = z.infer<typeof changeTypeUpdateSchema>;

export const changeLimitRuleUpdateSchema = z.object({
  additionsPct: percent,
  suppressionsPct: percent,
  legalBasis: optionalText(1000),
  reason: settingsReason,
});
export type ChangeLimitRuleUpdateInput = z.infer<typeof changeLimitRuleUpdateSchema>;

/** Etapas finais do fluxo, sempre na ordem canônica (o órgão pode omitir as opcionais). */
export const WORKFLOW_CLOSING_STEPS = [
  'formalizacao',
  'assinatura',
  'publicacao',
  'atualizacao_contrato',
  'encerramento',
] as const satisfies readonly WorkflowStep[];

const workflowStepInput = z.object({
  stepCode: z.enum(keys(WORKFLOW_STEPS), { message: 'etapa inválida' }),
  roleCode: z
    .string()
    .trim()
    .regex(/^[a-z0-9_.:-]{2,80}$/, 'perfil inválido')
    .nullable()
    .optional(),
  dueDays: z.coerce.number().int().min(1).max(365).nullable().optional(),
  required: z.boolean().default(true),
});

export const workflowStepsUpdateSchema = z
  .object({ steps: z.array(workflowStepInput).min(2).max(20), reason: settingsReason })
  .superRefine((v, ctx) => {
    const issue = (message: string) => ctx.addIssue({ code: 'custom', path: ['steps'], message });
    const codes = v.steps.map((s) => s.stepCode);
    if (new Set(codes).size !== codes.length) issue('cada etapa aparece uma vez só');
    if (codes[0] !== 'registro') issue('o fluxo começa pelo registro do pedido');
    const decision = v.steps.find((s) => s.stepCode === 'decisao');
    if (!decision) issue('a decisão da autoridade competente é obrigatória');
    else if (!decision.required) issue('a decisão da autoridade competente não pode ser opcional');
    const closing = WORKFLOW_CLOSING_STEPS as readonly string[];
    const decisionAt = codes.indexOf('decisao');
    codes.forEach((c, i) => {
      if (closing.includes(c) && decisionAt >= 0 && i < decisionAt) {
        issue(`"${WORKFLOW_STEPS[c]}" vem depois da decisão`);
      }
      if (
        !closing.includes(c) &&
        c !== 'registro' &&
        c !== 'decisao' &&
        decisionAt >= 0 &&
        i > decisionAt
      ) {
        issue(`"${WORKFLOW_STEPS[c]}" é de instrução e vem antes da decisão`);
      }
    });
    const closingOrder = codes.filter((c) => closing.includes(c)).map((c) => closing.indexOf(c));
    if (closingOrder.some((n, i) => i > 0 && n < closingOrder[i - 1]!)) {
      issue(
        'as etapas finais seguem a ordem formalização, assinatura, publicação, atualização e encerramento',
      );
    }
  });
export type WorkflowStepsUpdateInput = z.infer<typeof workflowStepsUpdateSchema>;
