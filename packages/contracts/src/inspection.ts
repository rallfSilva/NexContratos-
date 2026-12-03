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

// ---------------------------------------------------------------------------
// Inspeções
// ---------------------------------------------------------------------------

export const INSPECTION_STATUS = {
  agendada: 'Agendada',
  em_andamento: 'Em andamento',
  concluida: 'Concluída',
  cancelada: 'Cancelada',
} as const;
export type InspectionStatus = keyof typeof INSPECTION_STATUS;

export const INSPECTION_RESULTS = {
  conforme: 'Conforme',
  conforme_com_ressalvas: 'Conforme com ressalvas',
  nao_conforme: 'Não conforme',
} as const;
export type InspectionResult = keyof typeof INSPECTION_RESULTS;

const dateTime = z.iso.datetime({ offset: true, message: 'data e hora inválidas (ISO 8601)' });

export const inspectionParticipantSchema = z
  .object({
    membershipId: z.uuid('servidor inválido').nullable().optional(),
    name: optionalText(200),
    role: optionalText(200),
  })
  .refine((v) => !!v.membershipId || !!v.name, {
    message: 'informe o servidor ou o nome do participante',
    path: ['name'],
  });

export const inspectionCreateSchema = z
  .object({
    kind: z.enum(keys(INSPECTION_KINDS), { message: 'tipo de inspeção inválido' }),
    scheduledStart: dateTime,
    scheduledEnd: dateTime.nullable().optional(),
    location: optionalText(500),
    responsibleMembershipId: z.uuid('responsável inválido'),
    objective: requiredText(2000, 'informe o objetivo'),
    description: optionalText(4000),
    checklistVersionId: z.uuid('checklist inválido').nullable().optional(),
    participants: z.array(inspectionParticipantSchema).max(30).default([]),
  })
  .refine((v) => !v.scheduledEnd || v.scheduledEnd >= v.scheduledStart, {
    message: 'o fim não pode ser antes do início',
    path: ['scheduledEnd'],
  });
export type InspectionCreateInput = z.infer<typeof inspectionCreateSchema>;

export const inspectionUpdateSchema = z.object({
  scheduledEnd: dateTime.nullable().optional(),
  location: optionalText(500),
  responsibleMembershipId: z.uuid('responsável inválido').optional(),
  objective: requiredText(2000, 'informe o objetivo').optional(),
  description: optionalText(4000),
  checklistVersionId: z.uuid('checklist inválido').nullable().optional(),
  observations: optionalText(8000),
  pendingIssues: optionalText(8000),
  participants: z.array(inspectionParticipantSchema).max(30).optional(),
});

export const inspectionRescheduleSchema = z
  .object({
    scheduledStart: dateTime,
    scheduledEnd: dateTime.nullable().optional(),
    reason: reasonSchema,
  })
  .refine((v) => !v.scheduledEnd || v.scheduledEnd >= v.scheduledStart, {
    message: 'o fim não pode ser antes do início',
    path: ['scheduledEnd'],
  });

export const inspectionCompleteSchema = z.object({
  result: z.enum(keys(INSPECTION_RESULTS), { message: 'resultado inválido' }),
  observations: optionalText(8000),
  pendingIssues: optionalText(8000),
});

/** Resposta a uma pergunta: um único valor, conforme o tipo da pergunta, e observação. */
export const checklistAnswerSchema = z
  .object({
    conformity: z
      .enum(keys(CONFORMITY_VALUES), { message: 'resposta inválida' })
      .nullable()
      .optional(),
    booleanValue: z.boolean().nullable().optional(),
    textValue: optionalText(4000),
    numberValue: z
      .string()
      .trim()
      .regex(/^-?\d{1,14}(\.\d{1,4})?$/, 'número inválido')
      .nullable()
      .optional(),
    dateValue: isoDate.nullable().optional(),
    observation: optionalText(4000),
  })
  .refine(
    (v) =>
      [v.conformity, v.booleanValue, v.textValue, v.numberValue, v.dateValue].filter(
        (x) => x !== null && x !== undefined,
      ).length <= 1,
    { message: 'informe um único valor de resposta' },
  );
export type ChecklistAnswerInput = z.infer<typeof checklistAnswerSchema>;

export const inspectionListQuerySchema = z.object({
  contractId: z.uuid().optional(),
  status: z.enum(keys(INSPECTION_STATUS)).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  responsibleMembershipId: z.uuid().optional(),
  mine: z.enum(['true', 'false']).optional(),
  overdue: z.enum(['true', 'false']).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

export interface InspectionSummary {
  id: string;
  number: number;
  year: number;
  contract: { id: string; number: string; supplierName: string };
  planId: string | null;
  kind: InspectionKind;
  status: InspectionStatus;
  scheduledStart: string;
  scheduledEnd: string | null;
  location: string | null;
  objective: string;
  responsible: { membershipId: string; name: string };
  result: InspectionResult | null;
  /** Agendada com a data já passada (sem conclusão nem cancelamento). */
  overdue: boolean;
}

export interface InspectionChecklistItem extends ChecklistItem {
  response: {
    id: string;
    conformity: ConformityValue | null;
    booleanValue: boolean | null;
    textValue: string | null;
    numberValue: string | null;
    dateValue: string | null;
    observation: string | null;
    answeredBy: string | null;
    answeredAt: string;
  } | null;
}

export interface InspectionDetail extends InspectionSummary {
  planVersionId: string | null;
  description: string | null;
  observations: string | null;
  pendingIssues: string | null;
  statusReason: string | null;
  startedAt: string | null;
  completedAt: string | null;
  version: number;
  participants: { id: string; membershipId: string | null; name: string; role: string | null }[];
  checklist: {
    versionId: string;
    templateId: string;
    templateName: string;
    versionNumber: number;
    items: InspectionChecklistItem[];
  } | null;
  /** Papéis de designação de quem consulta, para a tela mostrar só as ações possíveis. */
  myDesignationRoles: string[];
  /** Evidências da inspeção e das respostas do checklist (canceladas incluídas). */
  evidences: EvidenceSummary[];
  history: RecordHistoryEntry[];
}

// ---------------------------------------------------------------------------------------------
// Evidências

/** Formatos aceitos como evidência (o tipo é reconhecido pelo conteúdo). */
export const EVIDENCE_FORMATS = 'PDF, PNG, JPEG, WebP, HEIC, DOCX, XLSX, ODT ou ODS';
export const EVIDENCE_MAX_BYTES = 25 * 1024 * 1024;

export const FILE_STATUS = {
  pending: 'Em verificação antivírus',
  stored: 'Disponível',
  rejected: 'Barrado pelo antivírus',
} as const;
export type EvidenceFileStatus = keyof typeof FILE_STATUS;

export const EVIDENCE_STATUS = { ativa: 'Ativa', cancelada: 'Cancelada' } as const;
export type EvidenceStatus = keyof typeof EVIDENCE_STATUS;

/**
 * Dados enviados junto com o arquivo. A localização só é guardada com o consentimento expresso de
 * quem envia; sem ele, a API retira a localização embutida na foto antes de guardar.
 */
export const evidenceCreateSchema = z
  .object({
    description: optionalText(2000),
    /** Pergunta do checklist a que a evidência se refere (a resposta precisa existir). */
    checklistItemId: z.uuid({ message: 'pergunta inválida' }).nullable().optional(),
    capturedAt: z.iso
      .datetime({ offset: true, message: 'data e hora inválidas' })
      .nullable()
      .optional(),
    locationConsent: z.boolean().default(false),
    latitude: z.number().min(-90).max(90).nullable().optional(),
    longitude: z.number().min(-180).max(180).nullable().optional(),
    accuracyM: z.number().min(0).max(100_000).nullable().optional(),
  })
  .refine(
    (v) =>
      (v.latitude === null || v.latitude === undefined) ===
      (v.longitude === null || v.longitude === undefined),
    {
      message: 'informe latitude e longitude juntas',
      path: ['latitude'],
    },
  )
  .refine((v) => v.latitude === null || v.latitude === undefined || v.locationConsent, {
    message: 'a localização só é registrada com o seu consentimento',
    path: ['locationConsent'],
  });
export type EvidenceCreateInput = z.infer<typeof evidenceCreateSchema>;

export interface EvidenceSummary {
  id: string;
  description: string | null;
  checklistItemId: string | null;
  file: {
    id: string;
    name: string;
    mimeType: string;
    sizeBytes: number;
    sha256: string;
    status: EvidenceFileStatus;
  };
  /** Hash do arquivo como foi recebido (difere do guardado quando a localização foi retirada). */
  receivedSha256: string;
  capturedAt: string | null;
  location: { latitude: number; longitude: number; accuracyM: number | null } | null;
  locationConsent: boolean;
  metadata: Record<string, unknown>;
  status: EvidenceStatus;
  statusReason: string | null;
  createdAt: string;
  createdBy: string;
}
