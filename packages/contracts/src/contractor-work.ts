import { z } from 'zod';
import { isoDate, optionalText } from './common.js';

/**
 * Fase 13, entrega 4: obrigações do contrato, solicitações à contratada e documentos que ela
 * envia pelo portal. A contratada envia e informa; cumprir, atender e aprovar são decisões do
 * servidor autorizado.
 */

const keys = <T extends Record<string, string>>(o: T) => Object.keys(o) as [keyof T & string];
const reason = z.string().trim().max(500).optional().nullable();
const needsReason = (v: { reason?: string | null | undefined }) =>
  (v.reason ?? '').trim().length >= 10;
const REASON_MSG = 'informe o motivo (mínimo de 10 caracteres)';

// --- Obrigações ---------------------------------------------------------------------------

export const OBLIGATION_STATUS = {
  pendente: 'Pendente',
  em_andamento: 'Em andamento',
  aguardando_comprovacao: 'Aguardando comprovação',
  em_analise: 'Em análise',
  cumprida: 'Cumprida',
  cumprida_parcialmente: 'Cumprida parcialmente',
  nao_cumprida: 'Não cumprida',
  em_esclarecimento: 'Em esclarecimento',
} as const;
export type ObligationStatus = keyof typeof OBLIGATION_STATUS;
export const OBLIGATION_FINAL: ObligationStatus[] = [
  'cumprida',
  'cumprida_parcialmente',
  'nao_cumprida',
];

export const OBLIGATION_PERIODICITY = {
  unica: 'Única',
  mensal: 'Mensal',
  trimestral: 'Trimestral',
  anual: 'Anual',
} as const;
export type ObligationPeriodicity = keyof typeof OBLIGATION_PERIODICITY;

export const obligationInputSchema = z.object({
  title: z.string().trim().min(3, 'informe a obrigação').max(200),
  description: optionalText(2000),
  criterion: z.string().trim().min(3, 'informe como se comprova o cumprimento').max(1000),
  periodicity: z.enum(keys(OBLIGATION_PERIODICITY), { message: 'periodicidade inválida' }),
  dueOn: isoDate,
  contractItemId: z.uuid().nullable().optional(),
  stage: optionalText(200),
  evidenceRequired: optionalText(500),
});
export type ObligationInput = z.infer<typeof obligationInputSchema>;

/** Acompanhamento (sem decisão): quem cadastra move entre as situações intermediárias. */
export const OBLIGATION_TRACK_STATUSES = [
  'pendente',
  'em_andamento',
  'aguardando_comprovacao',
  'em_analise',
  'em_esclarecimento',
] as const;
export const obligationStatusSchema = z
  .object({ status: z.enum(OBLIGATION_TRACK_STATUSES, { message: 'situação inválida' }), reason })
  .refine((v) => v.status !== 'em_esclarecimento' || needsReason(v), {
    path: ['reason'],
    message: REASON_MSG,
  });

export const obligationValidateSchema = z
  .object({
    status: z.enum(['cumprida', 'cumprida_parcialmente', 'nao_cumprida'], {
      message: 'escolha o resultado',
    }),
    reason,
  })
  .refine((v) => v.status === 'cumprida' || needsReason(v), {
    path: ['reason'],
    message: REASON_MSG,
  });

export interface ObligationEvent {
  id: string;
  fromStatus: string | null;
  toStatus: string;
  reason: string | null;
  actor: string;
  external: boolean;
  at: string;
}

export interface ObligationSummary {
  id: string;
  code: string;
  title: string;
  description: string | null;
  criterion: string;
  periodicity: ObligationPeriodicity;
  dueOn: string;
  overdue: boolean;
  contractItem: { id: string; label: string } | null;
  stage: string | null;
  evidenceRequired: string | null;
  status: ObligationStatus;
  statusReason: string | null;
  validatedAt: string | null;
  validatedBy: string | null;
}

export interface ObligationDetail extends ObligationSummary {
  contractId: string;
  contractNumber: string;
  events: ObligationEvent[];
  documents: ContractorDocument[];
  can: { manage: boolean; validate: boolean };
}

export interface ContractObligations {
  items: ObligationSummary[];
  itemOptions: { id: string; label: string }[];
  can: { manage: boolean; validate: boolean };
}

// --- Solicitações à contratada ------------------------------------------------------------

export const REQUEST_KINDS = {
  documento: 'Envio de documento',
  esclarecimento: 'Esclarecimento',
  comprovacao_obrigacao: 'Comprovação de obrigação',
} as const;
export type RequestKind = keyof typeof REQUEST_KINDS;

export const REQUEST_STATUS = {
  aguardando_envio: 'Aguardando envio',
  respondida: 'Respondida',
  em_analise: 'Em análise',
  atendida: 'Atendida',
  complementacao: 'Complementação pedida',
  nao_atendida: 'Não atendida',
  cancelada: 'Cancelada',
} as const;
export type RequestStatus = keyof typeof REQUEST_STATUS;
/** Situações em que a contratada pode enviar. */
export const REQUEST_OPEN: RequestStatus[] = ['aguardando_envio', 'complementacao'];

export const contractorRequestInputSchema = z
  .object({
    kind: z.enum(keys(REQUEST_KINDS), { message: 'tipo inválido' }),
    title: z.string().trim().min(5, 'informe o assunto (mínimo de 5 caracteres)').max(200),
    description: z
      .string()
      .trim()
      .min(10, 'descreva o que é pedido (mínimo de 10 caracteres)')
      .max(4000),
    obligationId: z.uuid().nullable().optional(),
    dueOn: isoDate,
  })
  .refine((v) => v.kind !== 'comprovacao_obrigacao' || !!v.obligationId, {
    path: ['obligationId'],
    message: 'escolha a obrigação a comprovar',
  });
export type ContractorRequestInput = z.infer<typeof contractorRequestInputSchema>;

export const REQUEST_DECISIONS = {
  em_analise: 'Iniciar análise',
  atendida: 'Atendida',
  complementacao: 'Pedir complementação',
  nao_atendida: 'Não atendida',
  cancelada: 'Cancelar solicitação',
} as const;
export const contractorRequestDecisionSchema = z
  .object({
    decision: z.enum(keys(REQUEST_DECISIONS), { message: 'decisão inválida' }),
    reason,
    /** Novo prazo para a complementação. */
    dueOn: isoDate.nullable().optional(),
  })
  .refine(
    (v) => !['complementacao', 'nao_atendida', 'cancelada'].includes(v.decision) || needsReason(v),
    { path: ['reason'], message: REASON_MSG },
  );

export type RequestEvent = ObligationEvent;

export interface ContractorRequestSummary {
  id: string;
  code: string;
  kind: RequestKind;
  title: string;
  description: string;
  obligation: { id: string; code: string; title: string } | null;
  dueOn: string;
  overdue: boolean;
  status: RequestStatus;
  statusReason: string | null;
  responseText: string | null;
  respondedAt: string | null;
  respondedBy: string | null;
  createdAt: string;
  createdBy: string | null;
}

export interface ContractorRequestDetail extends ContractorRequestSummary {
  contractId: string;
  contractNumber: string;
  events: RequestEvent[];
  documents: ContractorDocument[];
  can: { decide: boolean; review: boolean };
}

// --- Documentos enviados pela contratada --------------------------------------------------

export const CONTRACTOR_REVIEW_STATUS = {
  pendente: 'Aguardando análise',
  em_analise: 'Em análise',
  aprovado: 'Aprovado',
  aprovado_ressalvas: 'Aprovado com ressalvas',
  rejeitado: 'Rejeitado',
  complementacao: 'Complementação pedida',
  nao_submetido: 'Não submetido',
} as const;

export const DOCUMENT_REVIEW_DECISIONS = {
  aprovado: 'Aprovar',
  rejeitado: 'Rejeitar',
  complementacao: 'Pedir complementação',
} as const;
export const documentReviewSchema = z
  .object({ decision: z.enum(keys(DOCUMENT_REVIEW_DECISIONS)), reason })
  .refine((v) => v.decision === 'aprovado' || needsReason(v), {
    path: ['reason'],
    message: REASON_MSG,
  });

export interface ContractorDocument {
  id: string;
  title: string;
  description: string | null;
  kind: string;
  version: number;
  current: boolean;
  reviewStatus: keyof typeof CONTRACTOR_REVIEW_STATUS;
  reviewReason: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  sentAt: string;
  sentBy: string | null;
  fileName: string;
  fileStatus: string;
  sizeBytes: number;
  request: { id: string; code: string } | null;
  obligation: { id: string; code: string } | null;
  measurement: { id: string; code: string } | null;
}

/** Aba do contrato: solicitações e documentos recebidos pelo portal. */
export interface ContractPortalWork {
  requests: ContractorRequestSummary[];
  documents: ContractorDocument[];
  obligations: { id: string; code: string; title: string }[];
  invoiceSubmissions: ContractInvoiceSubmission[];
  can: { manageRequests: boolean; review: boolean; linkInvoices: boolean };
}

// --- Portal (lado da contratada) ----------------------------------------------------------

export const PORTAL_DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;

export const portalRequestResponseSchema = z.object({
  responseText: z.string().trim().max(4000).optional().nullable(),
});
export const portalObligationProofSchema = z.object({
  note: z.string().trim().max(2000).optional().nullable(),
});
export const portalDocumentSchema = z.object({
  title: z.string().trim().min(3, 'informe o título do documento').max(200),
  description: optionalText(1000),
  /** Documento enviado antes que esta versão substitui (só os da própria empresa). */
  replacesId: z.uuid().nullable().optional(),
});

export interface PortalRequest {
  id: string;
  code: string;
  contractId: string;
  contractNumber: string;
  kind: RequestKind;
  title: string;
  description: string;
  obligation: { id: string; code: string; title: string } | null;
  dueOn: string;
  overdue: boolean;
  status: RequestStatus;
  statusReason: string | null;
  responseText: string | null;
  respondedAt: string | null;
  pending: boolean;
}
export interface PortalRequestDetail extends PortalRequest {
  documents: PortalSentDocument[];
  can: { respond: boolean };
}

export interface PortalObligation {
  id: string;
  code: string;
  contractId: string;
  contractNumber: string;
  title: string;
  description: string | null;
  criterion: string;
  periodicity: ObligationPeriodicity;
  dueOn: string;
  overdue: boolean;
  evidenceRequired: string | null;
  status: ObligationStatus;
  statusReason: string | null;
  pending: boolean;
}
export interface PortalObligationDetail extends PortalObligation {
  documents: PortalSentDocument[];
  can: { submit: boolean };
}

export interface PortalSentDocument {
  id: string;
  contractId: string;
  title: string;
  description: string | null;
  version: number;
  current: boolean;
  reviewStatus: keyof typeof CONTRACTOR_REVIEW_STATUS;
  reviewReason: string | null;
  sentAt: string;
  sentBy: string | null;
  fileName: string;
  fileStatus: string;
  request: { id: string; code: string } | null;
  obligation: { id: string; code: string } | null;
  measurement: { id: string; code: string } | null;
  canReplace: boolean;
}

export interface PortalPending {
  requests: PortalRequest[];
  obligations: PortalObligation[];
  /** Documentos devolvidos (rejeitados ou com complementação pedida) ainda sem nova versão. */
  returned: PortalSentDocument[];
}

// --- Medições e notas fiscais (entrega 5) -------------------------------------------------

const money = z
  .string()
  .trim()
  .regex(/^\d{1,16}(\.\d{1,2})?$/, 'valor inválido (use ponto para os centavos)')
  .refine((v) => Number(v) > 0, 'o valor deve ser maior que zero');

export const portalInvoiceSchema = z.object({
  number: z.string().trim().min(1, 'informe o número da nota').max(30),
  series: z.string().trim().max(10).optional().nullable(),
  issuedOn: isoDate,
  amount: money,
  measurementId: z.uuid().nullable().optional(),
});
export const invoiceLinkSchema = z.object({ invoiceId: z.uuid({ message: 'escolha a nota' }) });

export interface PortalInvoiceSubmission {
  id: string;
  documentId: string;
  number: string;
  series: string;
  issuedOn: string;
  declaredAmount: string;
  measurement: { id: string; code: string } | null;
  sentAt: string;
  sentBy: string | null;
  fileName: string;
  fileStatus: string;
  /** O órgão já registrou a nota no financeiro (não diz nada sobre pagamento). */
  registered: boolean;
}

export interface ContractInvoiceSubmission extends PortalInvoiceSubmission {
  invoice: { id: string; number: string } | null;
  linkedBy: string | null;
  linkedAt: string | null;
}

export interface PortalMeasurementDetail {
  id: string;
  code: string;
  contractId: string;
  contractNumber: string;
  periodStart: string;
  periodEnd: string;
  status: string;
  /** Motivo da devolução, quando o órgão devolveu a medição. */
  returnReason: string | null;
  documents: PortalSentDocument[];
  invoices: PortalInvoiceSubmission[];
  can: { send: boolean };
}
