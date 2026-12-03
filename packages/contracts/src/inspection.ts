import { z } from 'zod';
import { isoDate, keys, optionalText, reasonSchema } from './common.js';

/**
 * Fiscalização da execução contratual (fase 05): planos de fiscalização e modelos de checklist.
 * Os rótulos ficam aqui para a API e as telas usarem os mesmos textos.
 */

export const OBJECT_TYPES = {
  servico_continuo: 'Serviço contínuo',
  fornecimento_bens: 'Fornecimento de bens',
  obra: 'Obra',
  servico_engenharia: 'Serviço de engenharia',
  mao_obra_dedicada: 'Serviço com dedicação exclusiva de mão de obra',
  tecnologia_informacao: 'Tecnologia da informação',
  outro: 'Outro tipo de objeto',
} as const;
export type ObjectType = keyof typeof OBJECT_TYPES;

export const PERIODICITIES = {
  unica: 'Única',
  semanal: 'Semanal',
  quinzenal: 'Quinzenal',
  mensal: 'Mensal',
  bimestral: 'Bimestral',
  trimestral: 'Trimestral',
  semestral: 'Semestral',
  anual: 'Anual',
  sob_demanda: 'Sob demanda',
} as const;
export type Periodicity = keyof typeof PERIODICITIES;

export const PLAN_STATUS = {
  rascunho: 'Em elaboração',
  vigente: 'Vigente',
  encerrado: 'Encerrado',
} as const;
export type PlanStatus = keyof typeof PLAN_STATUS;

export const PLAN_VERSION_STATUS = {
  rascunho: 'Rascunho',
  aguardando_aprovacao: 'Aguardando aprovação',
  aprovada: 'Aprovada',
  reprovada: 'Reprovada',
  substituida: 'Substituída',
} as const;
export type PlanVersionStatus = keyof typeof PLAN_VERSION_STATUS;

export const INSPECTION_KINDS = {
  presencial: 'Presencial',
  documental: 'Documental',
  remota: 'Remota',
  tecnica: 'Técnica',
  administrativa: 'Administrativa',
  periodica: 'Periódica',
  extraordinaria: 'Extraordinária',
} as const;
export type InspectionKind = keyof typeof INSPECTION_KINDS;

export const CHECKLIST_RESPONSE_TYPES = {
  conformity: 'Conforme / não conforme / parcialmente / não aplicável',
  yes_no: 'Sim ou não',
  text: 'Texto livre',
  number: 'Numérico',
  date: 'Data',
} as const;
export type ChecklistResponseType = keyof typeof CHECKLIST_RESPONSE_TYPES;

export const CONFORMITY_VALUES = {
  conforme: 'Conforme',
  nao_conforme: 'Não conforme',
  parcialmente_conforme: 'Parcialmente conforme',
  nao_aplicavel: 'Não aplicável',
} as const;
export type ConformityValue = keyof typeof CONFORMITY_VALUES;

export const CHECKLIST_VERSION_STATUS = {
  rascunho: 'Rascunho',
  publicada: 'Publicada',
} as const;
export type ChecklistVersionStatus = keyof typeof CHECKLIST_VERSION_STATUS;

/** Chave de idempotência aceita no cabeçalho `Idempotency-Key`. */
export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{8,100}$/;

// ---------------------------------------------------------------------------
// Planos de fiscalização
// ---------------------------------------------------------------------------

const requiredText = (max: number, message = 'campo obrigatório') =>
  z.string().trim().min(1, message).max(max);

export const planResponsibleSchema = z.object({
  membershipId: z.uuid('servidor inválido'),
  responsibility: requiredText(200, 'informe a responsabilidade'),
});

const planVersionFields = {
  objectives: requiredText(4000, 'informe os objetivos'),
  scope: requiredText(4000, 'informe o escopo'),
  periodicity: z.enum(keys(PERIODICITIES), { message: 'periodicidade inválida' }),
  startsOn: isoDate,
  endsOn: isoDate.nullable().optional(),
  verificationCriteria: optionalText(4000),
  risks: optionalText(4000),
  notes: optionalText(4000),
  responsibles: z.array(planResponsibleSchema).max(30).default([]),
  documentIds: z.array(z.uuid('documento inválido')).max(50).default([]),
};

const periodOk = (v: { startsOn?: string; endsOn?: string | null | undefined }) =>
  !v.startsOn || !v.endsOn || v.endsOn >= v.startsOn;
const periodIssue = { message: 'o fim não pode ser antes do início', path: ['endsOn'] };
const uniqueResponsibles = (v: { responsibles?: { membershipId: string }[] }) =>
  new Set((v.responsibles ?? []).map((r) => r.membershipId)).size === (v.responsibles ?? []).length;
const duplicateIssue = { message: 'servidor repetido', path: ['responsibles'] };

export const planVersionInputSchema = z
  .object(planVersionFields)
  .refine(periodOk, periodIssue)
  .refine(uniqueResponsibles, duplicateIssue);
export type PlanVersionInput = z.infer<typeof planVersionInputSchema>;

export const planCreateSchema = z
  .object({
    title: requiredText(200, 'informe o título'),
    objectType: z.enum(keys(OBJECT_TYPES), { message: 'tipo de objeto inválido' }),
    ...planVersionFields,
  })
  .refine(periodOk, periodIssue)
  .refine(uniqueResponsibles, duplicateIssue);
export type PlanCreateInput = z.infer<typeof planCreateSchema>;

export const planUpdateSchema = z.object({
  title: requiredText(200, 'informe o título').optional(),
  objectType: z.enum(keys(OBJECT_TYPES), { message: 'tipo de objeto inválido' }).optional(),
});

/** Nova versão de um plano já aprovado: o motivo é obrigatório. */
export const planNewVersionSchema = z
  .object({ changeReason: reasonSchema, ...planVersionFields })
  .refine(periodOk, periodIssue)
  .refine(uniqueResponsibles, duplicateIssue);

/** Edição de uma versão em rascunho (todos os campos opcionais). */
export const planVersionUpdateSchema = z
  .object({
    objectives: planVersionFields.objectives.optional(),
    scope: planVersionFields.scope.optional(),
    periodicity: planVersionFields.periodicity.optional(),
    startsOn: isoDate.optional(),
    endsOn: isoDate.nullable().optional(),
    verificationCriteria: optionalText(4000),
    risks: optionalText(4000),
    notes: optionalText(4000),
    changeReason: reasonSchema.optional(),
    responsibles: z.array(planResponsibleSchema).max(30).optional(),
    documentIds: z.array(z.uuid('documento inválido')).max(50).optional(),
  })
  .refine(periodOk, periodIssue)
  .refine(uniqueResponsibles, duplicateIssue);

export const planDecisionSchema = z
  .object({
    decision: z.enum(['aprovar', 'reprovar'], { message: 'decisão inválida' }),
    reason: reasonSchema.optional(),
  })
  .refine((v) => v.decision === 'aprovar' || !!v.reason, {
    message: 'informe o motivo da reprovação',
    path: ['reason'],
  });

export interface PlanResponsible {
  membershipId: string;
  name: string;
  responsibility: string;
}

export interface PlanVersion {
  id: string;
  versionNumber: number;
  status: PlanVersionStatus;
  statusReason: string | null;
  objectives: string;
  scope: string;
  periodicity: Periodicity;
  startsOn: string;
  endsOn: string | null;
  verificationCriteria: string | null;
  risks: string | null;
  notes: string | null;
  changeReason: string | null;
  responsibles: PlanResponsible[];
  documents: { id: string; title: string; kind: string }[];
  submittedAt: string | null;
  submittedBy: string | null;
  decidedAt: string | null;
  decidedBy: string | null;
  createdAt: string;
}

export interface PlanSummary {
  id: string;
  contractId: string;
  contractNumber: string;
  title: string;
  objectType: ObjectType;
  status: PlanStatus;
  currentVersion: { id: string; versionNumber: number; periodicity: Periodicity } | null;
  openVersion: { id: string; versionNumber: number; status: PlanVersionStatus } | null;
  scheduledInspections: number;
  updatedAt: string;
}

export interface PlanDetail extends PlanSummary {
  statusReason: string | null;
  versions: PlanVersion[];
}

export interface RecordHistoryEntry {
  id: string;
  action: 'created' | 'updated';
  fromStatus: string | null;
  toStatus: string | null;
  changes: Record<string, { de: unknown; para: unknown }>;
  reason: string | null;
  actor: string | null;
  occurredAt: string;
}

// ---------------------------------------------------------------------------
// Modelos de checklist
// ---------------------------------------------------------------------------

export const checklistItemInputSchema = z
  .object({
    section: optionalText(120),
    question: requiredText(1000, 'informe a pergunta'),
    criterion: optionalText(2000),
    responseType: z.enum(keys(CHECKLIST_RESPONSE_TYPES), { message: 'tipo de resposta inválido' }),
    required: z.boolean().default(true),
    allowNotApplicable: z.boolean().default(true),
    evidenceOnNonConformity: z.boolean().default(false),
    numberUnit: optionalText(30),
  })
  .refine((v) => !v.numberUnit || v.responseType === 'number', {
    message: 'unidade só para resposta numérica',
    path: ['numberUnit'],
  });
export type ChecklistItemInput = z.infer<typeof checklistItemInputSchema>;

const objectTypesField = z
  .array(z.enum(keys(OBJECT_TYPES), { message: 'tipo de objeto inválido' }))
  .max(7)
  .default([])
  .transform((v) => [...new Set(v)]);

export const checklistTemplateCreateSchema = z.object({
  name: requiredText(200, 'informe o nome'),
  description: optionalText(2000),
  objectTypes: objectTypesField,
  items: z.array(checklistItemInputSchema).max(200).default([]),
});

export const checklistTemplateUpdateSchema = z.object({
  name: requiredText(200, 'informe o nome').optional(),
  description: optionalText(2000),
  objectTypes: objectTypesField.optional(),
  active: z.boolean().optional(),
});

export const checklistItemsReplaceSchema = z.object({
  items: z.array(checklistItemInputSchema).max(200),
});

export const checklistNewVersionSchema = z.object({ changeNotes: optionalText(2000) });

export const checklistDuplicateSchema = z.object({ name: requiredText(200, 'informe o nome') });

export const checklistListQuerySchema = z.object({
  objectType: z.enum(keys(OBJECT_TYPES)).optional(),
  active: z.enum(['true', 'false']).optional(),
});

export interface ChecklistItem {
  id: string;
  position: number;
  section: string | null;
  question: string;
  criterion: string | null;
  responseType: ChecklistResponseType;
  required: boolean;
  allowNotApplicable: boolean;
  evidenceOnNonConformity: boolean;
  numberUnit: string | null;
}

export interface ChecklistVersion {
  id: string;
  templateId: string;
  versionNumber: number;
  status: ChecklistVersionStatus;
  changeNotes: string | null;
  publishedAt: string | null;
  items: ChecklistItem[];
}

export interface ChecklistTemplateSummary {
  id: string;
  code: string | null;
  name: string;
  description: string | null;
  objectTypes: ObjectType[];
  isSystem: boolean;
  active: boolean;
  duplicatedFromId: string | null;
  publishedVersion: { id: string; versionNumber: number; items: number } | null;
  draftVersion: { id: string; versionNumber: number } | null;
}

export interface ChecklistTemplateDetail extends ChecklistTemplateSummary {
  versions: {
    id: string;
    versionNumber: number;
    status: ChecklistVersionStatus;
    publishedAt: string | null;
  }[];
}
