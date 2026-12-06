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
