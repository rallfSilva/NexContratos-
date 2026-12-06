import { z } from 'zod';
import { isoDate, keys, optionalText } from './common.js';

/**
 * Gestão documental (fase 10). O índice documental reúne os documentos de todos os módulos; os
 * cadastros de origem continuam donos do arquivo. Ver docs/product/DOCUMENTS.md.
 */

export const DOCUMENT_SOURCES = {
  contrato: 'Contrato',
  fornecedor: 'Fornecedor',
  ata: 'Ata de registro de preços',
  evidencia: 'Fiscalização',
  avulso: 'Avulso',
} as const;
export type DocumentSource = keyof typeof DOCUMENT_SOURCES;

export const DOCUMENT_ACCESS_LEVELS = {
  interno: 'Interno',
  restrito: 'Restrito',
  sigiloso: 'Sigiloso',
} as const;
export type DocumentAccessLevel = keyof typeof DOCUMENT_ACCESS_LEVELS;

export const DOCUMENT_REVIEW_STATUSES = {
  nao_submetido: 'Não submetido',
  pendente: 'Pendente de análise',
  em_analise: 'Em análise',
  aprovado: 'Aprovado',
  aprovado_ressalvas: 'Aprovado com ressalvas',
  rejeitado: 'Rejeitado',
  complementacao: 'Complementação solicitada',
} as const;
export type DocumentReviewStatus = keyof typeof DOCUMENT_REVIEW_STATUSES;

export const DOCUMENT_LIFECYCLE_STATUSES = {
  ativo: 'Ativo',
  arquivado: 'Arquivado',
  em_retencao: 'Em retenção',
  destinacao_proposta: 'Destinação proposta',
} as const;
export type DocumentLifecycleStatus = keyof typeof DOCUMENT_LIFECYCLE_STATUSES;

/** Validade calculada pela data, nunca gravada. */
export const DOCUMENT_VALIDITY = {
  sem_validade: 'Sem validade',
  valido: 'Válido',
  a_vencer: 'A vencer',
  vencido: 'Vencido',
} as const;
export type DocumentValidity = keyof typeof DOCUMENT_VALIDITY;

export const DOCUMENT_ORIGIN_STATUSES = {
  current: 'Vigente',
  superseded: 'Substituído',
  cancelled: 'Cancelado',
  removed: 'Excluído',
} as const;
export type DocumentOriginStatus = keyof typeof DOCUMENT_ORIGIN_STATUSES;

export const DOCUMENT_FINAL_DESTINATIONS = {
  eliminacao: 'Eliminação',
  guarda_permanente: 'Guarda permanente',
} as const;
export type DocumentFinalDestination = keyof typeof DOCUMENT_FINAL_DESTINATIONS;

export const GENERAL_DOCUMENT_KINDS = {
  processo_administrativo: 'Processo administrativo',
  oficio: 'Ofício',
  memorando: 'Memorando',
  despacho: 'Despacho',
  parecer_tecnico: 'Parecer técnico',
  parecer_juridico: 'Parecer jurídico',
  autorizacao: 'Autorização',
  publicacao: 'Publicação',
  certidao: 'Certidão',
  garantia: 'Garantia',
  relatorio: 'Relatório',
  ata_reuniao: 'Ata de reunião',
  notificacao: 'Notificação',
  normativo: 'Normativo',
  outro: 'Outro',
} as const;
export type GeneralDocumentKind = keyof typeof GENERAL_DOCUMENT_KINDS;

export const HOLIDAY_SCOPES = {
  estadual: 'Feriado estadual',
  municipal: 'Feriado municipal',
  ponto_facultativo: 'Ponto facultativo',
  sem_expediente: 'Sem expediente',
} as const;
export type HolidayScope = keyof typeof HOLIDAY_SCOPES;

/** Antecedência padrão do "a vencer" quando a categoria não define a sua. */
export const DEFAULT_DOCUMENT_EXPIRY_DAYS = 30;

const competence = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'competência inválida (AAAA-MM)');

const tag = z
  .string()
  .trim()
  .toLowerCase()
  .min(2, 'etiqueta muito curta')
  .max(40, 'etiqueta muito longa')
  .regex(/^[\p{L}\p{N} _-]+$/u, 'use letras, números, espaço, hífen ou sublinhado');

const reason = z.string().trim().min(5, 'informe o motivo (mínimo de 5 caracteres)').max(1000);

export const documentListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  sort: z
    .enum(['received_on', 'title', 'valid_until', 'protocol', 'document_date'])
    .default('received_on'),
  dir: z.enum(['asc', 'desc']).default('desc'),
  q: z.string().trim().max(200).optional(),
  source: z.enum(keys(DOCUMENT_SOURCES)).optional(),
  categoryId: z.uuid().optional(),
  kind: z.string().trim().max(60).optional(),
  contractId: z.uuid().optional(),
  supplierId: z.uuid().optional(),
  priceRegistrationId: z.uuid().optional(),
  unitId: z.uuid().optional(),
  reviewStatus: z.enum(keys(DOCUMENT_REVIEW_STATUSES)).optional(),
  lifecycle: z.enum(keys(DOCUMENT_LIFECYCLE_STATUSES)).optional(),
  validity: z.enum(keys(DOCUMENT_VALIDITY)).optional(),
  accessLevel: z.enum(keys(DOCUMENT_ACCESS_LEVELS)).optional(),
  tag: tag.optional(),
  competence: competence.optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  /** `true` inclui versões substituídas, canceladas e excluídas. */
  versions: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});
export type DocumentListQuery = z.input<typeof documentListQuerySchema>;

/** Dados transversais editáveis pela aplicação (os de origem mudam pelo cadastro do módulo). */
export const documentMetadataSchema = z
  .object({
    categoryId: z.uuid().nullable().optional(),
    competence: competence.nullable().optional(),
    receivedOn: isoDate.optional(),
    tags: z.array(tag).max(20, 'no máximo 20 etiquetas').optional(),
    accessLevel: z.enum(keys(DOCUMENT_ACCESS_LEVELS)).optional(),
    accessBasis: optionalText(500),
    accessUntil: isoDate.nullable().optional(),
    reason: optionalText(1000),
  })
  .refine((v) => v.accessLevel !== 'sigiloso' || (v.accessBasis ?? '').length >= 3, {
    path: ['accessBasis'],
    message: 'informe a fundamentação legal do sigilo',
  });
export type DocumentMetadataInput = z.input<typeof documentMetadataSchema>;

export const documentReasonSchema = z.object({ reason });

export const DOCUMENT_LINK_TARGETS = {
  contract: 'Contrato',
  supplier: 'Fornecedor',
  priceRegistration: 'Ata',
  change: 'Alteração contratual',
  inspection: 'Inspeção',
} as const;
export type DocumentLinkTarget = keyof typeof DOCUMENT_LINK_TARGETS;

export const documentLinkInputSchema = z.object({
  target: z.enum(keys(DOCUMENT_LINK_TARGETS)),
  targetId: z.uuid(),
  note: optionalText(500),
});

export const DOCUMENT_GRANT_TARGETS = {
  membership: 'Pessoa',
  role: 'Perfil',
  unit: 'Unidade',
} as const;
export type DocumentGrantTarget = keyof typeof DOCUMENT_GRANT_TARGETS;

export const documentGrantInputSchema = z.object({
  target: z.enum(keys(DOCUMENT_GRANT_TARGETS)),
  targetId: z.uuid(),
  reason: optionalText(500),
});

export const generalDocumentInputSchema = z.object({
  kind: z.enum(keys(GENERAL_DOCUMENT_KINDS)),
  title: z.string().trim().min(2, 'informe o título').max(300),
  description: optionalText(2000),
  documentNumber: optionalText(100),
  processNumber: optionalText(100),
  documentDate: isoDate.nullable().optional(),
  validUntil: isoDate.nullable().optional(),
  organizationalUnitId: z.uuid().nullable().optional(),
  categoryId: z.uuid().nullable().optional(),
  tags: z.array(tag).max(20).optional(),
  accessLevel: z.enum(keys(DOCUMENT_ACCESS_LEVELS)).optional(),
  accessBasis: optionalText(500),
});
export type GeneralDocumentInput = z.input<typeof generalDocumentInputSchema>;

export const generalDocumentVersionSchema = z.object({
  title: z.string().trim().min(2).max(300).optional(),
  documentNumber: optionalText(100),
  documentDate: isoDate.nullable().optional(),
  validUntil: isoDate.nullable().optional(),
  reason,
});

export const documentCategoryInputSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9_]{1,59}$/, 'código em minúsculas, sem espaço (ex.: contratos_obras)'),
  name: z.string().trim().min(2).max(120),
  description: optionalText(500),
  classificationCode: optionalText(40),
  currentRetentionYears: z.number().int().min(0).max(200).nullable().optional(),
  intermediateRetentionYears: z.number().int().min(0).max(200).nullable().optional(),
  finalDestination: z.enum(keys(DOCUMENT_FINAL_DESTINATIONS)).nullable().optional(),
  retentionBasis: optionalText(500),
  expiryAlertDays: z.number().int().min(1).max(365).nullable().optional(),
});
export const documentCategoryUpdateSchema = documentCategoryInputSchema
  .omit({ code: true })
  .partial()
  .extend({ active: z.boolean().optional(), reason: optionalText(500) });

export const documentKindCategorySchema = z.object({
  source: z.enum(keys(DOCUMENT_SOURCES)),
  kind: z.string().trim().min(2).max(60),
  categoryId: z.uuid(),
});

export const holidayInputSchema = z.object({
  day: isoDate,
  name: z.string().trim().min(2).max(120),
  scope: z.enum(keys(HOLIDAY_SCOPES)),
  organizationId: z.uuid().nullable().optional(),
  legalBasis: optionalText(300),
});
export const holidayUpdateSchema = holidayInputSchema.partial().extend({
  active: z.boolean().optional(),
});
export const holidayListQuerySchema = z.object({
  year: z.coerce.number().int().min(1990).max(2200).optional(),
});

export interface DocumentFileInfo {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string | null;
  status: string;
}

export interface DocumentSummary {
  id: string;
  chainId: string;
  protocol: string;
  source: DocumentSource;
  kind: string;
  title: string;
  documentNumber: string | null;
  documentDate: string | null;
  validUntil: string | null;
  validity: DocumentValidity;
  version: number;
  originStatus: DocumentOriginStatus;
  isCurrent: boolean;
  category: { id: string; name: string } | null;
  competence: string | null;
  receivedOn: string | null;
  tags: string[];
  accessLevel: DocumentAccessLevel;
  reviewStatus: DocumentReviewStatus;
  lifecycleStatus: DocumentLifecycleStatus;
  contract: { id: string; number: string } | null;
  supplier: { id: string; name: string } | null;
  priceRegistration: { id: string; number: string } | null;
  unit: { id: string; name: string } | null;
  /** Rota da tela do módulo de origem. */
  originHref: string | null;
  /** Trecho do texto que casou com a pesquisa (CPF mascarado). */
  snippet: string | null;
}

export interface DocumentVersion {
  id: string;
  version: number;
  originStatus: DocumentOriginStatus;
  title: string;
  documentNumber: string | null;
  documentDate: string | null;
  validUntil: string | null;
  file: DocumentFileInfo | null;
  createdAt: string;
  createdBy: string | null;
}

export interface DocumentLink {
  id: string;
  target: DocumentLinkTarget;
  targetId: string;
  label: string;
  href: string;
  note: string | null;
  createdAt: string;
}

export interface DocumentGrant {
  id: string;
  target: DocumentGrantTarget;
  targetId: string;
  label: string;
  reason: string | null;
  createdAt: string;
}

export interface DocumentDetail extends DocumentSummary {
  description: string | null;
  accessBasis: string | null;
  accessUntil: string | null;
  lifecycleReason: string | null;
  reviewer: { id: string; name: string } | null;
  file: DocumentFileInfo | null;
  versions: DocumentVersion[];
  links: DocumentLink[];
  /** Só para quem pode gerenciar o acesso. */
  grants: DocumentGrant[] | null;
  hasExtractedText: boolean;
  createdAt: string;
  createdBy: string | null;
  can: {
    manage: boolean;
    archive: boolean;
    newVersion: boolean;
    restore: boolean;
  };
}

export interface DocumentOverview {
  total: number;
  active: number;
  pendingReview: number;
  inReview: number;
  expired: number;
  expiring: number;
  archived: number;
  byCategory: { categoryId: string | null; name: string; count: number }[];
  bySource: { source: DocumentSource; count: number }[];
  latest: DocumentSummary[];
}

export interface DocumentCategory {
  id: string;
  code: string;
  name: string;
  description: string | null;
  classificationCode: string | null;
  currentRetentionYears: number | null;
  intermediateRetentionYears: number | null;
  finalDestination: DocumentFinalDestination | null;
  retentionBasis: string | null;
  expiryAlertDays: number | null;
  isSystem: boolean;
  active: boolean;
  documents: number;
}

export interface DocumentKindCategory {
  source: DocumentSource;
  kind: string;
  categoryId: string;
}

export interface Holiday {
  id: string;
  day: string;
  name: string;
  scope: HolidayScope;
  organization: { id: string; name: string } | null;
  legalBasis: string | null;
  active: boolean;
}

// ------------------------------------------------------------ processamento (entrega 3)

export const DOCUMENT_PROCESSING_STATUSES = {
  aguardando: 'Aguardando',
  processando: 'Em processamento',
  concluido: 'Concluído',
  concluido_ressalvas: 'Concluído com ressalvas',
  falha: 'Falha',
  cancelado: 'Cancelado',
} as const;
export type DocumentProcessingStatus = keyof typeof DOCUMENT_PROCESSING_STATUSES;

export const DOCUMENT_PROCESSING_METHODS = {
  texto: 'Texto do arquivo',
  ocr: 'OCR',
  sem_texto: 'Sem texto',
} as const;

/** Ressalvas do processamento, como aparecem na tela. */
export const DOCUMENT_PROCESSING_WARNINGS: Record<string, string> = {
  ocr_desativado: 'OCR desativado neste ambiente: o arquivo é imagem ou digitalização',
  ocr_paginas_limitadas: 'Só as primeiras páginas passaram pelo OCR',
  paginas_excedidas: 'O arquivo passa do limite de páginas; o restante não foi lido',
  texto_truncado: 'Texto muito longo; só o início foi guardado',
  formato_sem_extracao: 'Formato sem extração de texto',
  sem_texto: 'Nenhum texto encontrado no arquivo',
  tamanho_excedido: 'Arquivo acima do tamanho máximo do processamento',
};

export const DOCUMENT_FIELD_TYPES = {
  cnpj: 'CNPJ',
  cpf: 'CPF',
  data: 'Data',
  valor: 'Valor (R$)',
  processo: 'Número do processo',
  contrato: 'Número do contrato',
} as const;
export type DocumentFieldType = keyof typeof DOCUMENT_FIELD_TYPES;

export const DOCUMENT_FIELD_STATUSES = {
  automatico: 'Extração automática',
  confirmado: 'Confirmado',
  corrigido: 'Corrigido',
  descartado: 'Descartado',
} as const;
export type DocumentFieldStatus = keyof typeof DOCUMENT_FIELD_STATUSES;

export const documentFieldReviewSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('confirmar') }),
  z.object({ action: z.literal('descartar'), reason: optionalText(500) }),
  z.object({
    action: z.literal('corrigir'),
    value: z.string().trim().min(1, 'informe o valor correto').max(200),
  }),
]);
export type DocumentFieldReviewInput = z.input<typeof documentFieldReviewSchema>;

export interface DocumentProcessingRun {
  id: string;
  status: DocumentProcessingStatus;
  trigger: 'automatico' | 'manual';
  method: keyof typeof DOCUMENT_PROCESSING_METHODS | null;
  pages: number | null;
  chars: number | null;
  warnings: string[];
  error: string | null;
  integrityOk: boolean | null;
  attempts: number;
  createdAt: string;
  finishedAt: string | null;
}

export interface DocumentExtractedField {
  id: string;
  fieldType: DocumentFieldType;
  rawValue: string;
  value: string;
  occurrences: number;
  status: DocumentFieldStatus;
  correctedValue: string | null;
  reviewedBy: { id: string; name: string } | null;
  reviewedAt: string | null;
  /** Regra do worker ou sugestão da IA (fase 12). */
  method: 'regra' | 'ia';
  /** Sugestão da IA: rótulo, trecho conferido, página e confiança informada pelo modelo. */
  label: string | null;
  excerpt: string | null;
  page: number | null;
  confidence: 'alta' | 'media' | 'baixa' | null;
}

export interface DocumentProcessing {
  /** Último pedido; null quando o documento ainda não foi processado. */
  current: DocumentProcessingRun | null;
  history: DocumentProcessingRun[];
  /** Campos do último pedido concluído. */
  fields: DocumentExtractedField[];
  /** Trecho inicial do texto extraído (CPF mascarado), para conferência. */
  textPreview: string | null;
  textChars: number;
}

// ------------------------------------------------------------ temporalidade (entrega 4)

/** Por que o documento ainda não pode ser eliminado (null: elegível). */
export const RETENTION_BLOCKERS = {
  sem_temporalidade: 'Categoria sem temporalidade definida',
  guarda_permanente: 'Guarda permanente',
  contrato_vigente: 'Contrato vigente ou em execução',
  ata_vigente: 'Ata de registro de preços em vigor',
  processo_aberto: 'Processo (alteração contratual) em aberto',
  contas_nao_julgadas: 'Exercício sem prestação de contas julgada',
  prazo_em_curso: 'Prazo de guarda em curso',
  em_listagem: 'Já incluído em listagem de eliminação',
} as const;
export type RetentionBlocker = keyof typeof RETENTION_BLOCKERS;

export const RETENTION_LISTING_STATUSES = {
  rascunho: 'Rascunho',
  submetida: 'Submetida à aprovação',
  aprovada: 'Eliminação aprovada',
  rejeitada: 'Não aprovada',
  cancelada: 'Cancelada',
} as const;
export type RetentionListingStatus = keyof typeof RETENTION_LISTING_STATUSES;

export const documentRetentionQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  /** `elegivel` ou um dos motivos de bloqueio. */
  situation: z.enum(['elegivel', ...keys(RETENTION_BLOCKERS)]).optional(),
  categoryId: z.uuid().optional(),
});

export interface DocumentRetentionRow {
  document: DocumentSummary;
  finalDestination: 'eliminacao' | 'guarda_permanente' | null;
  baseDate: string;
  eligibleOn: string | null;
  blocker: RetentionBlocker | null;
}

export const fiscalYearAccountInputSchema = z.object({
  organizationId: z.uuid().nullable().optional(),
  year: z.number().int().min(1990).max(2200),
  judgedOn: isoDate,
  reference: z.string().trim().min(3, 'informe o acórdão ou a decisão').max(300),
  notes: optionalText(1000),
});
export const fiscalYearAccountUpdateSchema = fiscalYearAccountInputSchema
  .omit({ organizationId: true, year: true })
  .partial()
  .extend({ reason });

export interface FiscalYearAccount {
  id: string;
  organization: { id: string; name: string } | null;
  year: number;
  judgedOn: string;
  reference: string;
  notes: string | null;
}

const documentIds = z.array(z.uuid()).min(1, 'escolha ao menos um documento').max(500);
export const retentionListingInputSchema = z.object({
  description: z.string().trim().min(5, 'descreva a listagem').max(1000),
  documentIds,
});
export const retentionListingItemsSchema = z.object({ documentIds });
export const retentionDecisionSchema = z.object({
  decision: z.enum(['aprovada', 'rejeitada']),
  decidedOn: isoDate,
  reference: z.string().trim().min(3, 'informe o termo ou o ato da decisão').max(300),
  notes: optionalText(2000),
});

export interface RetentionListingSummary {
  id: string;
  number: string;
  description: string;
  status: RetentionListingStatus;
  items: number;
  createdAt: string;
  submittedAt: string | null;
  decidedOn: string | null;
  decisionReference: string | null;
}

export interface RetentionListingItem {
  id: string;
  document: DocumentSummary;
  baseDate: string;
  eligibleOn: string;
  /** Motivo de bloqueio surgido depois da inclusão (ex.: contrato reaberto). */
  blockerNow: RetentionBlocker | null;
}

export interface RetentionListingDetail extends RetentionListingSummary {
  decisionNotes: string | null;
  cancelReason: string | null;
  itemsList: RetentionListingItem[];
}
