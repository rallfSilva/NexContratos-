import { z } from 'zod';
import { isoDate, keys, optionalText } from './common.js';

/** Fluxo de trabalho genérico (fase 10): análise de documento e processo administrativo avulso. */

export const WORKFLOW_SUBJECTS = {
  documento: 'Análise de documento',
  processo: 'Processo administrativo',
} as const;
export type WorkflowSubject = keyof typeof WORKFLOW_SUBJECTS;

export const WORKFLOW_STAGE_TYPES = {
  inicio: 'Início',
  analise_tecnica: 'Análise técnica',
  analise_administrativa: 'Análise administrativa',
  analise_financeira: 'Análise financeira',
  analise_juridica: 'Análise jurídica',
  conferencia_documental: 'Conferência documental',
  aprovacao: 'Aprovação',
  autorizacao: 'Autorização',
  complementacao: 'Complementação',
  encerramento: 'Encerramento',
  personalizada: 'Personalizada',
} as const;
export type WorkflowStageType = keyof typeof WORKFLOW_STAGE_TYPES;
/** Etapas em que quem iniciou o processo não decide (segregação de funções). */
export const WORKFLOW_DECISION_STAGES: WorkflowStageType[] = ['aprovacao', 'autorizacao'];

export const WORKFLOW_ASSIGNEE_TYPES = {
  pessoa: 'Pessoa',
  perfil: 'Perfil',
  unidade: 'Unidade',
  iniciador: 'Quem iniciou',
} as const;
export type WorkflowAssigneeType = keyof typeof WORKFLOW_ASSIGNEE_TYPES;

export const WORKFLOW_CONDITION_TYPES = {
  valor_acima: 'Valor acima de',
  categoria: 'Categoria do documento',
  tipo_documento: 'Tipo do documento',
  unidade: 'Unidade',
} as const;
export type WorkflowConditionType = keyof typeof WORKFLOW_CONDITION_TYPES;

export const WORKFLOW_VERSION_STATUSES = {
  rascunho: 'Rascunho',
  publicada: 'Publicada',
  retirada: 'Retirada',
} as const;

export const WORKFLOW_INSTANCE_STATUSES = {
  em_andamento: 'Em andamento',
  aguardando_complementacao: 'Aguardando complementação',
  suspensa: 'Suspenso',
  aprovada: 'Concluído (aprovado)',
  rejeitada: 'Concluído (rejeitado)',
  cancelada: 'Cancelado',
} as const;
export type WorkflowInstanceStatus = keyof typeof WORKFLOW_INSTANCE_STATUSES;

export const WORKFLOW_TASK_STATUSES = {
  pendente: 'Pendente',
  em_andamento: 'Em andamento',
  aguardando_complementacao: 'Aguardando complementação',
  concluida: 'Concluída',
  devolvida: 'Devolvida',
  cancelada: 'Cancelada',
} as const;
export type WorkflowTaskStatus = keyof typeof WORKFLOW_TASK_STATUSES;

export const WORKFLOW_OUTCOMES = {
  aprovar: 'Aprovar',
  rejeitar: 'Rejeitar',
  devolver: 'Devolver à etapa anterior',
  complementar: 'Pedir complementação',
} as const;
export type WorkflowOutcome = keyof typeof WORKFLOW_OUTCOMES;

export const WORKFLOW_EVENT_TYPES = {
  criacao: 'Criação',
  inicio: 'Início',
  encaminhamento: 'Encaminhamento',
  recebimento: 'Recebimento',
  liberacao: 'Tarefa liberada',
  analise: 'Análise',
  aprovacao: 'Aprovação',
  rejeicao: 'Rejeição',
  devolucao: 'Devolução',
  complementacao_pedida: 'Complementação pedida',
  complementacao: 'Complementação',
  suspensao: 'Suspensão',
  retomada: 'Retomada',
  prorrogacao: 'Prorrogação',
  cancelamento: 'Cancelamento',
  encerramento: 'Encerramento',
  etapa_dispensada: 'Etapa dispensada',
  escalonamento: 'Escalonamento',
} as const;
export type WorkflowEventType = keyof typeof WORKFLOW_EVENT_TYPES;

const code = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9_]{1,59}$/, 'código em minúsculas, sem espaço (ex.: analise_juridica)');
const reason = z
  .string()
  .trim()
  .min(5, 'informe a justificativa (mínimo de 5 caracteres)')
  .max(2000);

export const workflowStageInputSchema = z
  .object({
    code,
    name: z.string().trim().min(2).max(120),
    stageType: z.enum(keys(WORKFLOW_STAGE_TYPES)),
    assigneeType: z.enum(keys(WORKFLOW_ASSIGNEE_TYPES)),
    assigneeId: z.uuid().nullable().optional(),
    dueDays: z.number().int().min(0).max(365).default(5),
    dueBusinessDays: z.boolean().default(true),
    escalateAfterDays: z.number().int().min(0).max(365).default(3),
    nextOnApprove: code.nullable().optional(),
    nextOnReturn: code.nullable().optional(),
    allowReject: z.boolean().default(true),
    allowComplement: z.boolean().default(true),
    conditionType: z.enum(keys(WORKFLOW_CONDITION_TYPES)).nullable().optional(),
    conditionValue: z.string().trim().max(100).nullable().optional(),
    instructions: optionalText(2000),
  })
  .refine((s) => s.assigneeType === 'iniciador' || !!s.assigneeId, {
    path: ['assigneeId'],
    message: 'escolha o responsável',
  })
  .refine((s) => !s.conditionType || !!s.conditionValue, {
    path: ['conditionValue'],
    message: 'informe o valor da condição',
  });
export type WorkflowStageInput = z.input<typeof workflowStageInputSchema>;

export const workflowStagesSchema = z.object({
  stages: z.array(workflowStageInputSchema).min(1, 'inclua ao menos uma etapa').max(30),
  notes: optionalText(1000),
});

export const workflowDefinitionInputSchema = z.object({
  code,
  name: z.string().trim().min(3).max(120),
  description: optionalText(1000),
  subject: z.enum(keys(WORKFLOW_SUBJECTS)),
});
export const workflowDefinitionUpdateSchema = z.object({
  name: z.string().trim().min(3).max(120).optional(),
  description: optionalText(1000),
  active: z.boolean().optional(),
});

export const workflowPreviewSchema = z.object({
  amount: z.number().min(0).nullable().optional(),
  categoryId: z.uuid().nullable().optional(),
  documentKind: z.string().trim().max(60).nullable().optional(),
  unitId: z.uuid().nullable().optional(),
});

export const workflowStartSchema = z.object({
  definitionId: z.uuid(),
  title: z.string().trim().min(3).max(300),
  documentId: z.uuid().nullable().optional(),
  processNumber: optionalText(100),
  unitId: z.uuid().nullable().optional(),
  amount: z.number().min(0).max(1e15).nullable().optional(),
  notes: optionalText(4000),
  documentIds: z.array(z.uuid()).max(50).optional(),
});
export type WorkflowStartInput = z.input<typeof workflowStartSchema>;

export const workflowDecisionSchema = z
  .object({
    outcome: z.enum(keys(WORKFLOW_OUTCOMES)),
    justification: optionalText(4000),
    documentIds: z.array(z.uuid()).max(50).optional(),
    /** Versão da tarefa lida na tela (trava otimista). */
    version: z.number().int().min(1).optional(),
  })
  .refine((d) => d.outcome === 'aprovar' || (d.justification ?? '').length >= 5, {
    path: ['justification'],
    message: 'informe a justificativa',
  });
export type WorkflowDecisionInput = z.input<typeof workflowDecisionSchema>;

export const workflowForwardSchema = z.object({
  assigneeType: z.enum(['pessoa', 'perfil', 'unidade']),
  assigneeId: z.uuid(),
  justification: reason,
});
export const workflowReasonSchema = z.object({ reason });
export const workflowExtendSchema = z.object({
  days: z.number().int().min(1).max(365),
  businessDays: z.boolean().default(true),
  reason,
});
export const workflowComplementSchema = z.object({
  note: z.string().trim().min(3).max(4000),
  documentIds: z.array(z.uuid()).max(50).optional(),
});

export const workflowInstanceListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(keys(WORKFLOW_INSTANCE_STATUSES)).optional(),
  definitionId: z.uuid().optional(),
  documentId: z.uuid().optional(),
  q: z.string().trim().max(200).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});

export interface WorkflowAssignee {
  type: 'pessoa' | 'perfil' | 'unidade';
  id: string;
  label: string;
}

export interface WorkflowStage {
  id: string;
  position: number;
  code: string;
  name: string;
  stageType: WorkflowStageType;
  assigneeType: WorkflowAssigneeType;
  assignee: { id: string; label: string } | null;
  dueDays: number;
  dueBusinessDays: boolean;
  escalateAfterDays: number;
  nextOnApprove: string | null;
  nextOnReturn: string | null;
  allowReject: boolean;
  allowComplement: boolean;
  conditionType: WorkflowConditionType | null;
  conditionValue: string | null;
  instructions: string | null;
}

export interface WorkflowVersion {
  id: string;
  version: number;
  status: keyof typeof WORKFLOW_VERSION_STATUSES;
  notes: string | null;
  publishedAt: string | null;
  stages: WorkflowStage[];
}

export interface WorkflowDefinitionSummary {
  id: string;
  code: string;
  name: string;
  description: string | null;
  subject: WorkflowSubject;
  isSystem: boolean;
  active: boolean;
  publishedVersion: number | null;
  hasDraft: boolean;
  openInstances: number;
}

export interface WorkflowDefinitionDetail extends WorkflowDefinitionSummary {
  versions: WorkflowVersion[];
}

export interface WorkflowPreviewStep {
  code: string;
  name: string;
  skipped: boolean;
}

export interface WorkflowTask {
  id: string;
  stage: { id: string; code: string; name: string; stageType: WorkflowStageType };
  status: WorkflowTaskStatus;
  assignee: WorkflowAssignee;
  claimedBy: { id: string; name: string } | null;
  dueOn: string | null;
  overdue: boolean;
  outcome: WorkflowOutcome | null;
  decidedBy: { id: string; name: string } | null;
  decidedAt: string | null;
  justification: string | null;
  version: number;
  createdAt: string;
  /** O usuário pode decidir esta tarefa (designado e, se de perfil ou unidade, assumida ou livre). */
  canDecide: boolean;
  canClaim: boolean;
}

export interface WorkflowEvent {
  id: string;
  type: WorkflowEventType;
  stageName: string | null;
  actor: { id: string; name: string } | null;
  fromAssignee: string | null;
  toAssignee: string | null;
  justification: string | null;
  documentIds: string[];
  createdAt: string;
}

export interface WorkflowInstanceSummary {
  id: string;
  number: string;
  title: string;
  subject: WorkflowSubject;
  definition: { id: string; name: string; version: number };
  status: WorkflowInstanceStatus;
  currentStage: { id: string; name: string } | null;
  document: { id: string; protocol: string; title: string } | null;
  processNumber: string | null;
  unit: { id: string; name: string } | null;
  startedBy: { id: string; name: string };
  startedAt: string;
  finishedAt: string | null;
  dueOn: string | null;
}

export interface WorkflowInstanceDetail extends WorkflowInstanceSummary {
  notes: string | null;
  amount: string | null;
  statusReason: string | null;
  version: number;
  tasks: WorkflowTask[];
  events: WorkflowEvent[];
  /** Etapas da versão em que o processo começou (com as dispensadas). */
  stages: { code: string; name: string; skipped: boolean; current: boolean }[];
}

/** Fluxos especializados das fases 07 e 08, que continuam nos próprios módulos (9.1). */
export interface SpecializedWorkflow {
  code: string;
  name: string;
  module: string;
  description: string;
  href: string;
  configHref: string | null;
}
