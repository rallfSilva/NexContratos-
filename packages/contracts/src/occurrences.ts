import { z } from 'zod';
import { isoDate, keys, optionalEmail, optionalText, reasonSchema } from './common.js';
import type { EvidenceSummary, RecordHistoryEntry } from './inspection.js';

/**
 * Ocorrências, providências e comunicações da fiscalização (fase 05). Os rótulos ficam aqui
 * para a API, as telas e os relatórios usarem os mesmos textos.
 */

const requiredText = (max: number, message = 'campo obrigatório') =>
  z.string().trim().min(1, message).max(max);

// ---------------------------------------------------------------------------------------------
// Ocorrências

export const OCCURRENCE_TYPES = {
  nao_conformidade: 'Não conformidade',
  ocorrencia: 'Ocorrência',
  registro: 'Registro',
} as const;
export type OccurrenceType = keyof typeof OCCURRENCE_TYPES;

export const OCCURRENCE_CATEGORIES = {
  atraso_execucao: 'Atraso na execução',
  entrega_incompleta: 'Entrega incompleta',
  qualidade_inadequada: 'Qualidade inadequada',
  descumprimento_obrigacao: 'Descumprimento de obrigação',
  falha_operacional: 'Falha operacional',
  problema_documental: 'Problema documental',
  irregularidade: 'Irregularidade',
  problema_trabalhista: 'Problema trabalhista ou previdenciário',
  problema_seguranca: 'Problema de segurança',
  outro: 'Outro',
} as const;
export type OccurrenceCategory = keyof typeof OCCURRENCE_CATEGORIES;

export const OCCURRENCE_SEVERITIES = {
  baixa: 'Baixa',
  media: 'Média',
  alta: 'Alta',
  critica: 'Crítica',
} as const;
export type OccurrenceSeverity = keyof typeof OCCURRENCE_SEVERITIES;

export const OCCURRENCE_STATUS = {
  aberta: 'Aberta',
  em_analise: 'Em análise',
  aguardando_manifestacao: 'Aguardando manifestação',
  em_tratamento: 'Em tratamento',
  resolvida: 'Resolvida',
  encerrada: 'Encerrada',
  cancelada: 'Cancelada',
  reaberta: 'Reaberta',
} as const;
export type OccurrenceStatus = keyof typeof OCCURRENCE_STATUS;

/** Situações que o fiscal move no dia a dia (encerrar, cancelar e reabrir são do gestor). */
export const OCCURRENCE_WORK_STATUS = [
  'em_analise',
  'aguardando_manifestacao',
  'em_tratamento',
  'resolvida',
] as const;

export const occurrenceCreateSchema = z
  .object({
    type: z.enum(keys(OCCURRENCE_TYPES), { message: 'tipo inválido' }),
    category: z.enum(keys(OCCURRENCE_CATEGORIES), { message: 'categoria inválida' }),
    description: requiredText(8000, 'descreva a ocorrência'),
    identifiedOn: isoDate,
    location: optionalText(300),
    severity: z.enum(keys(OCCURRENCE_SEVERITIES), { message: 'gravidade inválida' }),
    recommendedActions: optionalText(4000),
    handlerMembershipId: z.uuid('servidor inválido').nullable().optional(),
    dueOn: isoDate.nullable().optional(),
    contractItemId: z.uuid('item inválido').nullable().optional(),
    inspectionId: z.uuid('inspeção inválida').nullable().optional(),
    /** Pergunta do checklist da inspeção que originou a ocorrência. */
    checklistItemId: z.uuid('pergunta inválida').nullable().optional(),
    /** Ocorrência que esta corrige (o texto original nunca muda). */
    correctsId: z.uuid('ocorrência inválida').nullable().optional(),
  })
  .refine((v) => !v.checklistItemId || v.inspectionId, {
    message: 'informe a inspeção da pergunta',
    path: ['inspectionId'],
  });
export type OccurrenceCreateInput = z.infer<typeof occurrenceCreateSchema>;

/** Campos que mudam depois do registro; mudar a gravidade exige justificativa. */
export const occurrenceUpdateSchema = z
  .object({
    category: z.enum(keys(OCCURRENCE_CATEGORIES)).optional(),
    severity: z.enum(keys(OCCURRENCE_SEVERITIES)).optional(),
    location: optionalText(300),
    recommendedActions: optionalText(4000),
    handlerMembershipId: z.uuid('servidor inválido').nullable().optional(),
    dueOn: isoDate.nullable().optional(),
    contractItemId: z.uuid('item inválido').nullable().optional(),
    reason: reasonSchema.optional(),
  })
  .refine((v) => Object.keys(v).some((k) => k !== 'reason'), {
    message: 'nada para alterar',
  });

export const occurrenceStatusSchema = z.object({
  status: z.enum(OCCURRENCE_WORK_STATUS, { message: 'situação inválida' }),
  reason: optionalText(500),
});

export const occurrenceListQuerySchema = z.object({
  contractId: z.uuid().optional(),
  inspectionId: z.uuid().optional(),
  status: z.enum(keys(OCCURRENCE_STATUS)).optional(),
  severity: z.enum(keys(OCCURRENCE_SEVERITIES)).optional(),
  /** Só as que ainda pedem tratamento (não resolvidas, encerradas ou canceladas). */
  open: z.enum(['true', 'false']).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

export interface OccurrenceSummary {
  id: string;
  number: number;
  year: number;
  contract: { id: string; number: string; supplierName: string };
  type: OccurrenceType;
  category: OccurrenceCategory;
  severity: OccurrenceSeverity;
  status: OccurrenceStatus;
  description: string;
  identifiedOn: string;
  dueOn: string | null;
  overdue: boolean;
  handler: { membershipId: string; name: string } | null;
  inspection: { id: string; number: number; year: number } | null;
}

export interface OccurrenceDetail extends OccurrenceSummary {
  location: string | null;
  recommendedActions: string | null;
  contractItem: { id: string; description: string } | null;
  checklistItemId: string | null;
  corrects: { id: string; number: number; year: number } | null;
  correctedBy: { id: string; number: number; year: number }[];
  statusReason: string | null;
  closedAt: string | null;
  closedBy: string | null;
  createdAt: string;
  createdBy: string;
  version: number;
  correctiveActions: CorrectiveActionSummary[];
  communications: CommunicationSummary[];
  evidences: EvidenceSummary[];
  myDesignationRoles: string[];
  history: RecordHistoryEntry[];
}

// ---------------------------------------------------------------------------------------------
// Providências

export const ACTION_PRIORITIES = {
  baixa: 'Baixa',
  media: 'Média',
  alta: 'Alta',
  urgente: 'Urgente',
} as const;
export type ActionPriority = keyof typeof ACTION_PRIORITIES;

export const ACTION_STATUS = {
  pendente: 'Pendente',
  em_andamento: 'Em andamento',
  concluida: 'Concluída',
  cancelada: 'Cancelada',
} as const;
export type ActionStatus = keyof typeof ACTION_STATUS;

const responsibleFields = {
  responsibleMembershipId: z.uuid('servidor inválido').nullable().optional(),
  /** Responsável externo (ex.: preposto do fornecedor). */
  responsibleName: optionalText(200),
};

export const correctiveActionCreateSchema = z
  .object({
    description: requiredText(4000, 'descreva a providência'),
    requiredAction: requiredText(4000, 'informe o que deve ser feito'),
    ...responsibleFields,
    dueOn: isoDate,
    priority: z.enum(keys(ACTION_PRIORITIES)).default('media'),
  })
  .refine((v) => v.responsibleMembershipId || v.responsibleName, {
    message: 'informe o responsável',
    path: ['responsibleMembershipId'],
  });

/** Prorrogar o prazo exige justificativa. */
export const correctiveActionUpdateSchema = z
  .object({
    requiredAction: requiredText(4000).optional(),
    ...responsibleFields,
    dueOn: isoDate.optional(),
    priority: z.enum(keys(ACTION_PRIORITIES)).optional(),
    reason: reasonSchema.optional(),
  })
  .refine((v) => Object.keys(v).some((k) => k !== 'reason'), { message: 'nada para alterar' });

export const correctiveActionCompleteSchema = z.object({
  completedOn: isoDate,
  /** O que foi feito (fica como justificativa da conclusão). */
  reason: reasonSchema,
});

export const correctiveActionListQuerySchema = z.object({
  contractId: z.uuid().optional(),
  occurrenceId: z.uuid().optional(),
  status: z.enum(keys(ACTION_STATUS)).optional(),
  overdue: z.enum(['true', 'false']).optional(),
  mine: z.enum(['true', 'false']).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

export interface CorrectiveActionSummary {
  id: string;
  contract: { id: string; number: string };
  occurrence: { id: string; number: number; year: number } | null;
  inspectionId: string | null;
  description: string;
  requiredAction: string;
  responsible: { membershipId: string | null; name: string };
  dueOn: string;
  priority: ActionPriority;
  status: ActionStatus;
  statusReason: string | null;
  completedOn: string | null;
  overdue: boolean;
  version: number;
}

export interface CorrectiveActionDetail extends CorrectiveActionSummary {
  history: RecordHistoryEntry[];
}

// ---------------------------------------------------------------------------------------------
// Comunicações

export const COMMUNICATION_KINDS = {
  solicitacao_esclarecimento: 'Solicitação de esclarecimento',
  comunicacao_falha: 'Comunicação de falha',
  notificacao_providencias: 'Notificação para providências',
  solicitacao_documentos: 'Solicitação de documentos',
  manifestacao_fornecedor: 'Pedido de manifestação do fornecedor',
  encaminhamento_autoridade: 'Encaminhamento à autoridade competente',
} as const;
export type CommunicationKind = keyof typeof COMMUNICATION_KINDS;

export const COMMUNICATION_STATUS = {
  rascunho: 'Rascunho',
  aguardando_aprovacao: 'Aguardando aprovação',
  aprovada: 'Aprovada',
  enviada: 'Enviada',
  recebida: 'Recebida',
  respondida: 'Respondida',
  prazo_esgotado: 'Prazo esgotado',
  cancelada: 'Cancelada',
} as const;
export type CommunicationStatus = keyof typeof COMMUNICATION_STATUS;

export const SEND_CHANNELS = {
  email_sistema: 'E-mail pelo sistema',
  oficio: 'Ofício',
  protocolo: 'Protocolo',
  outro: 'Outro meio',
  portal: 'Portal do Contratado',
} as const;
export type SendChannel = keyof typeof SEND_CHANNELS;

export const communicationCreateSchema = z.object({
  kind: z.enum(keys(COMMUNICATION_KINDS), { message: 'tipo inválido' }),
  occurrenceId: z.uuid('ocorrência inválida').nullable().optional(),
  recipientName: requiredText(200, 'informe o destinatário'),
  recipientEmail: optionalEmail,
  subject: requiredText(200, 'informe o assunto'),
  body: requiredText(20_000, 'escreva o texto'),
  /** Prazo de resposta em dias corridos, contados do envio. */
  responseDays: z.number().int().min(1).max(365).nullable().optional(),
});
export type CommunicationCreateInput = z.infer<typeof communicationCreateSchema>;

export const communicationUpdateSchema = z.object({
  kind: z.enum(keys(COMMUNICATION_KINDS)).optional(),
  recipientName: requiredText(200).optional(),
  recipientEmail: optionalEmail,
  subject: requiredText(200).optional(),
  body: requiredText(20_000).optional(),
  responseDays: z.number().int().min(1).max(365).nullable().optional(),
});

export const communicationDecisionSchema = z
  .object({
    decision: z.enum(['aprovar', 'devolver'], { message: 'decisão inválida' }),
    reason: optionalText(500),
  })
  .refine((v) => v.decision === 'aprovar' || (v.reason && v.reason.length >= 10), {
    message: 'informe o motivo da devolução (mínimo de 10 caracteres)',
    path: ['reason'],
  });

export const communicationSendSchema = z.object({
  channel: z.enum(keys(SEND_CHANNELS), { message: 'meio de envio inválido' }),
  /** Data e hora do envio fora do sistema (ofício, protocolo); padrão: agora. */
  sentAt: z.iso.datetime({ offset: true }).optional(),
  /** Número do ofício ou do protocolo, quando houver. */
  reference: optionalText(200),
});

export const communicationReceiptSchema = z.object({
  receivedAt: z.iso.datetime({ offset: true, message: 'data e hora inválidas' }),
});

export const communicationResponseSchema = z.object({
  responseText: requiredText(20_000, 'registre a manifestação recebida'),
  responseReceivedAt: z.iso.datetime({ offset: true, message: 'data e hora inválidas' }),
});

export const communicationListQuerySchema = z.object({
  contractId: z.uuid().optional(),
  occurrenceId: z.uuid().optional(),
  status: z.enum(keys(COMMUNICATION_STATUS)).optional(),
  /** Aguardando resposta com prazo vencido. */
  overdue: z.enum(['true', 'false']).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

export interface CommunicationSummary {
  id: string;
  number: number;
  year: number;
  contract: { id: string; number: string; supplierName: string };
  occurrence: { id: string; number: number; year: number } | null;
  kind: CommunicationKind;
  status: CommunicationStatus;
  recipientName: string;
  subject: string;
  responseDueOn: string | null;
  overdue: boolean;
  sentAt: string | null;
  /** `contratada`: manifestação espontânea enviada pelo Portal do Contratado. */
  origin: 'orgao' | 'contratada';
}

/** Anexo enviado pela contratada no portal. */
export interface PortalAttachment {
  id: string;
  name: string;
  sizeBytes: number;
  /** `pending` enquanto o antivírus não libera; `rejected` não é entregue. */
  status: string;
  sentAt: string;
  sentBy: string;
}

export interface CommunicationDetail extends CommunicationSummary {
  recipientEmail: string | null;
  body: string;
  responseDays: number | null;
  statusReason: string | null;
  submittedAt: string | null;
  submittedBy: string | null;
  approvedAt: string | null;
  approvedBy: string | null;
  sendChannel: SendChannel | null;
  sentBy: string | null;
  receivedAt: string | null;
  responseText: string | null;
  responseReceivedAt: string | null;
  /** Ciência dada pela contratada no portal. */
  acknowledgedAt: string | null;
  acknowledgedBy: string | null;
  /** Quem da contratada respondeu pelo portal (nulo quando o servidor registrou). */
  responseBy: string | null;
  /** Autor da manifestação espontânea (origem `contratada`). */
  portalAuthor: string | null;
  portalAttachments: PortalAttachment[];
  version: number;
  myDesignationRoles: string[];
  history: RecordHistoryEntry[];
}
