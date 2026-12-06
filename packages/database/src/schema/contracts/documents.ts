import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  customType,
  date,
  foreignKey,
  index,
  integer,
  primaryKey,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { auditColumns, pk, softDelete, tstz } from '../core/_columns.js';
import { memberships, roles } from '../core/identity.js';
import { files } from '../core/platform.js';
import { organizationalUnits, organizations, tenants } from '../core/tenancy.js';
import { contractChanges } from './changes.js';
import {
  contractDocuments,
  contracts,
  contractRecords,
  supplierDocuments,
  suppliers,
} from './index.js';
import { inspectionEvidences, inspections } from './inspection.js';
import { priceRegistrationDocuments, priceRegistrations } from './price-registrations.js';

/**
 * Gestão documental (fase 10). Os cadastros de cada módulo continuam donos do arquivo e das regras
 * (`contract_documents`, `supplier_documents`, `price_registration_documents`,
 * `inspection_evidences`); `general_documents` recebe o que não tem casa. O índice documental
 * guarda uma linha por versão de qualquer desses cadastros, mantida por gatilho, com os dados
 * transversais (categoria, etiquetas, acesso, análise, ciclo de vida, texto pesquisável). As
 * versões de um mesmo documento lógico compartilham `chain_id` (o id da primeira versão), e os
 * dados transversais passam para a versão nova na substituição.
 */

const tenantId = () =>
  uuid()
    .notNull()
    .references(() => tenants.id);

/** Lista SQL de valores permitidos para um CHECK (literais fixos, nunca dados do usuário). */
const oneOf = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });

/** Cadastro de origem de cada linha do índice. */
export const DOCUMENT_SOURCES = ['contrato', 'fornecedor', 'ata', 'evidencia', 'avulso'] as const;
/** Situação no cadastro de origem (a evidência "ativa" vira `current`). */
export const DOCUMENT_ORIGIN_STATUSES = ['current', 'superseded', 'cancelled', 'removed'] as const;
/** Interno: todo o órgão com permissão de leitura. Restrito: só concessões. Sigiloso: LAI. */
export const DOCUMENT_ACCESS_LEVELS = ['interno', 'restrito', 'sigiloso'] as const;
export const DOCUMENT_REVIEW_STATUSES = [
  'nao_submetido',
  'pendente',
  'em_analise',
  'aprovado',
  'aprovado_ressalvas',
  'rejeitado',
  'complementacao',
] as const;
export const DOCUMENT_LIFECYCLE_STATUSES = [
  'ativo',
  'arquivado',
  'em_retencao',
  'destinacao_proposta',
] as const;
export const DOCUMENT_FINAL_DESTINATIONS = ['eliminacao', 'guarda_permanente'] as const;
export const GENERAL_DOCUMENT_KINDS = [
  'processo_administrativo',
  'oficio',
  'memorando',
  'despacho',
  'parecer_tecnico',
  'parecer_juridico',
  'autorizacao',
  'publicacao',
  'certidao',
  'garantia',
  'relatorio',
  'ata_reuniao',
  'notificacao',
  'normativo',
  'outro',
] as const;

/** Categorias documentais do órgão, com a temporalidade padrão de cada uma. */
export const documentCategories = contracts.table(
  'document_categories',
  {
    id: pk(),
    tenantId: tenantId(),
    code: text().notNull(),
    name: text().notNull(),
    description: text(),
    /** Código de classificação arquivística (CONARQ ou plano do órgão), opcional. */
    classificationCode: text(),
    /** Prazo de guarda na fase corrente e na intermediária, em anos. */
    currentRetentionYears: integer(),
    intermediateRetentionYears: integer(),
    finalDestination: text(),
    retentionBasis: text(),
    /** Antecedência do aviso de vencimento, em dias (nulo: sem aviso). */
    expiryAlertDays: integer(),
    isSystem: boolean().notNull().default(false),
    active: boolean().notNull().default(true),
    ...auditColumns,
  },
  (t) => [
    unique('document_categories_tenant_id_id_key').on(t.tenantId, t.id),
    unique('document_categories_tenant_code_key').on(t.tenantId, t.code),
    check('document_categories_code_check', sql`${t.code} ~ '^[a-z][a-z0-9_]{1,59}$'`),
    check('document_categories_name_check', sql`length(btrim(${t.name})) between 2 and 120`),
    check(
      'document_categories_retention_check',
      sql`(${t.currentRetentionYears} is null or ${t.currentRetentionYears} between 0 and 200)
        and (${t.intermediateRetentionYears} is null or ${t.intermediateRetentionYears} between 0 and 200)`,
    ),
    check(
      'document_categories_destination_check',
      sql`${t.finalDestination} is null or ${t.finalDestination} in (${oneOf(DOCUMENT_FINAL_DESTINATIONS)})`,
    ),
    check(
      'document_categories_alert_check',
      sql`${t.expiryAlertDays} is null or ${t.expiryAlertDays} between 1 and 365`,
    ),
  ],
);

/** Correspondência entre o tipo (`kind`) de cada cadastro de origem e a categoria do órgão. */
export const documentKindCategories = contracts.table(
  'document_kind_categories',
  {
    tenantId: tenantId(),
    source: text().notNull(),
    kind: text().notNull(),
    categoryId: uuid().notNull(),
    ...auditColumns,
  },
  (t) => [
    primaryKey({ name: 'document_kind_categories_pkey', columns: [t.tenantId, t.source, t.kind] }),
    foreignKey({
      name: 'document_kind_categories_category_fk',
      columns: [t.tenantId, t.categoryId],
      foreignColumns: [documentCategories.tenantId, documentCategories.id],
    }),
    check(
      'document_kind_categories_source_check',
      sql`${t.source} in (${oneOf(DOCUMENT_SOURCES)})`,
    ),
  ],
);

/** Numeração do protocolo documental por órgão e ano (DOC-AAAA-NNNNNN). */
export const documentSequences = contracts.table(
  'document_sequences',
  {
    tenantId: tenantId(),
    year: integer().notNull(),
    lastValue: integer().notNull(),
  },
  (t) => [
    primaryKey({ name: 'document_sequences_pkey', columns: [t.tenantId, t.year] }),
    check('document_sequences_year_check', sql`${t.year} between 1990 and 2200`),
  ],
);

/**
 * Documentos avulsos: o que não pertence a contrato, fornecedor, ata ou fiscalização (processo
 * administrativo, ofício, normativo da unidade). Mesmo comportamento de `contract_documents`:
 * versão, substituição e cancelamento com motivo; nada é apagado.
 */
export const generalDocuments = contracts.table(
  'general_documents',
  {
    id: pk(),
    tenantId: tenantId(),
    kind: text().notNull(),
    title: text().notNull(),
    description: text(),
    documentNumber: text(),
    /** Número do processo administrativo (texto livre, padrão do órgão). */
    processNumber: text(),
    documentDate: date({ mode: 'string' }),
    validUntil: date({ mode: 'string' }),
    organizationalUnitId: uuid(),
    fileId: uuid().notNull(),
    version: integer().notNull().default(1),
    supersedesId: uuid(),
    /** Justificativa da substituição (obrigatória a partir da segunda versão). */
    versionReason: text(),
    status: text().notNull().default('current'),
    statusReason: text(),
    ...auditColumns,
    ...softDelete,
  },
  (t) => [
    unique('general_documents_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'general_documents_file_fk',
      columns: [t.tenantId, t.fileId],
      foreignColumns: [files.tenantId, files.id],
    }),
    foreignKey({
      name: 'general_documents_unit_fk',
      columns: [t.tenantId, t.organizationalUnitId],
      foreignColumns: [organizationalUnits.tenantId, organizationalUnits.id],
    }),
    foreignKey({
      name: 'general_documents_supersedes_fk',
      columns: [t.tenantId, t.supersedesId],
      foreignColumns: [t.tenantId, t.id],
    }),
    check('general_documents_kind_check', sql`${t.kind} in (${oneOf(GENERAL_DOCUMENT_KINDS)})`),
    check('general_documents_title_check', sql`length(btrim(${t.title})) between 2 and 300`),
    check(
      'general_documents_status_check',
      sql`${t.status} in ('current', 'superseded', 'cancelled')`,
    ),
    check(
      'general_documents_cancel_reason_check',
      sql`${t.status} <> 'cancelled' or ${t.statusReason} is not null`,
    ),
    check('general_documents_version_check', sql`${t.version} > 0`),
    check(
      'general_documents_version_reason_check',
      sql`${t.supersedesId} is null or length(btrim(coalesce(${t.versionReason}, ''))) >= 3`,
    ),
    check(
      'general_documents_period_check',
      sql`${t.validUntil} is null or ${t.documentDate} is null or ${t.validUntil} >= ${t.documentDate}`,
    ),
    uniqueIndex('general_documents_supersedes_key')
      .on(t.supersedesId)
      .where(sql`${t.supersedesId} is not null`),
    index('general_documents_unit_idx').on(t.tenantId, t.organizationalUnitId),
  ],
);

/**
 * Índice documental: uma linha por versão de documento de qualquer cadastro, mantida pelos
 * gatilhos dos cadastros de origem. As colunas "de origem" (título, tipo, versão, situação,
 * arquivo, vínculos principais, datas e validade) só mudam pelos gatilhos; a aplicação altera só
 * os dados transversais.
 */
export const documentIndex = contracts.table(
  'document_index',
  {
    id: pk(),
    tenantId: tenantId(),
    source: text().notNull(),
    contractDocumentId: uuid(),
    supplierDocumentId: uuid(),
    priceRegistrationDocumentId: uuid(),
    inspectionEvidenceId: uuid(),
    generalDocumentId: uuid(),
    /** Id da linha da primeira versão do documento lógico. */
    chainId: uuid().notNull(),
    protocol: text().notNull(),
    // Dados de origem (gatilhos)
    kind: text().notNull(),
    title: text().notNull(),
    description: text(),
    documentNumber: text(),
    documentDate: date({ mode: 'string' }),
    validUntil: date({ mode: 'string' }),
    version: integer().notNull().default(1),
    originStatus: text().notNull(),
    isCurrent: boolean().notNull(),
    fileId: uuid(),
    contractId: uuid(),
    supplierId: uuid(),
    priceRegistrationId: uuid(),
    inspectionId: uuid(),
    organizationalUnitId: uuid(),
    // Dados transversais (aplicação)
    categoryId: uuid(),
    /** Competência (primeiro dia do mês). */
    competence: date({ mode: 'string' }),
    receivedOn: date({ mode: 'string' }),
    tags: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    accessLevel: text().notNull().default('interno'),
    accessBasis: text(),
    accessUntil: date({ mode: 'string' }),
    reviewStatus: text().notNull().default('nao_submetido'),
    reviewerMembershipId: uuid(),
    lifecycleStatus: text().notNull().default('ativo'),
    lifecycleReason: text(),
    extractedText: text(),
    /** Onde cada página começa em `extracted_text` (PDF); a página N começa em `[N]` (base 1). */
    pageOffsets: integer().array(),
    searchVector: tsvector(),
    ...auditColumns,
  },
  (t) => [
    unique('document_index_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'document_index_chain_fk',
      columns: [t.tenantId, t.chainId],
      foreignColumns: [t.tenantId, t.id],
    }),
    foreignKey({
      name: 'document_index_contract_document_fk',
      columns: [t.tenantId, t.contractDocumentId],
      foreignColumns: [contractDocuments.tenantId, contractDocuments.id],
    }),
    foreignKey({
      name: 'document_index_supplier_document_fk',
      columns: [t.tenantId, t.supplierDocumentId],
      foreignColumns: [supplierDocuments.tenantId, supplierDocuments.id],
    }),
    foreignKey({
      name: 'document_index_pr_document_fk',
      columns: [t.tenantId, t.priceRegistrationDocumentId],
      foreignColumns: [priceRegistrationDocuments.tenantId, priceRegistrationDocuments.id],
    }),
    foreignKey({
      name: 'document_index_evidence_fk',
      columns: [t.tenantId, t.inspectionEvidenceId],
      foreignColumns: [inspectionEvidences.tenantId, inspectionEvidences.id],
    }),
    foreignKey({
      name: 'document_index_general_document_fk',
      columns: [t.tenantId, t.generalDocumentId],
      foreignColumns: [generalDocuments.tenantId, generalDocuments.id],
    }),
    foreignKey({
      name: 'document_index_file_fk',
      columns: [t.tenantId, t.fileId],
      foreignColumns: [files.tenantId, files.id],
    }),
    foreignKey({
      name: 'document_index_contract_fk',
      columns: [t.tenantId, t.contractId],
      foreignColumns: [contractRecords.tenantId, contractRecords.id],
    }),
    foreignKey({
      name: 'document_index_supplier_fk',
      columns: [t.tenantId, t.supplierId],
      foreignColumns: [suppliers.tenantId, suppliers.id],
    }),
    foreignKey({
      name: 'document_index_price_registration_fk',
      columns: [t.tenantId, t.priceRegistrationId],
      foreignColumns: [priceRegistrations.tenantId, priceRegistrations.id],
    }),
    foreignKey({
      name: 'document_index_inspection_fk',
      columns: [t.tenantId, t.inspectionId],
      foreignColumns: [inspections.tenantId, inspections.id],
    }),
    foreignKey({
      name: 'document_index_unit_fk',
      columns: [t.tenantId, t.organizationalUnitId],
      foreignColumns: [organizationalUnits.tenantId, organizationalUnits.id],
    }),
    foreignKey({
      name: 'document_index_category_fk',
      columns: [t.tenantId, t.categoryId],
      foreignColumns: [documentCategories.tenantId, documentCategories.id],
    }),
    foreignKey({
      name: 'document_index_reviewer_fk',
      columns: [t.tenantId, t.reviewerMembershipId],
      foreignColumns: [memberships.tenantId, memberships.id],
    }),
    check('document_index_source_check', sql`${t.source} in (${oneOf(DOCUMENT_SOURCES)})`),
    check(
      'document_index_origin_check',
      sql`num_nonnulls(${t.contractDocumentId}, ${t.supplierDocumentId}, ${t.priceRegistrationDocumentId}, ${t.inspectionEvidenceId}, ${t.generalDocumentId}) = 1
        and (${t.source} <> 'contrato' or ${t.contractDocumentId} is not null)
        and (${t.source} <> 'fornecedor' or ${t.supplierDocumentId} is not null)
        and (${t.source} <> 'ata' or ${t.priceRegistrationDocumentId} is not null)
        and (${t.source} <> 'evidencia' or ${t.inspectionEvidenceId} is not null)
        and (${t.source} <> 'avulso' or ${t.generalDocumentId} is not null)`,
    ),
    check(
      'document_index_origin_status_check',
      sql`${t.originStatus} in (${oneOf(DOCUMENT_ORIGIN_STATUSES)})`,
    ),
    check(
      'document_index_access_check',
      sql`${t.accessLevel} in (${oneOf(DOCUMENT_ACCESS_LEVELS)})
        and (${t.accessLevel} <> 'sigiloso' or length(btrim(coalesce(${t.accessBasis}, ''))) >= 3)`,
    ),
    check(
      'document_index_review_check',
      sql`${t.reviewStatus} in (${oneOf(DOCUMENT_REVIEW_STATUSES)})`,
    ),
    check(
      'document_index_lifecycle_check',
      sql`${t.lifecycleStatus} in (${oneOf(DOCUMENT_LIFECYCLE_STATUSES)})`,
    ),
    check(
      'document_index_competence_check',
      sql`${t.competence} is null or extract(day from ${t.competence}) = 1`,
    ),
    check('document_index_protocol_format', sql`${t.protocol} ~ '^DOC-[0-9]{4}-[0-9]{6}$'`),
    uniqueIndex('document_index_contract_document_key')
      .on(t.contractDocumentId)
      .where(sql`${t.contractDocumentId} is not null`),
    uniqueIndex('document_index_supplier_document_key')
      .on(t.supplierDocumentId)
      .where(sql`${t.supplierDocumentId} is not null`),
    uniqueIndex('document_index_pr_document_key')
      .on(t.priceRegistrationDocumentId)
      .where(sql`${t.priceRegistrationDocumentId} is not null`),
    uniqueIndex('document_index_evidence_key')
      .on(t.inspectionEvidenceId)
      .where(sql`${t.inspectionEvidenceId} is not null`),
    uniqueIndex('document_index_general_document_key')
      .on(t.generalDocumentId)
      .where(sql`${t.generalDocumentId} is not null`),
    index('document_index_chain_idx').on(t.tenantId, t.chainId),
    index('document_index_current_idx').on(t.tenantId, t.isCurrent, t.categoryId),
    index('document_index_contract_idx').on(t.tenantId, t.contractId),
    index('document_index_supplier_idx').on(t.tenantId, t.supplierId),
    index('document_index_valid_until_idx').on(t.tenantId, t.validUntil),
    index('document_index_protocol_idx').on(t.tenantId, t.protocol),
    index('document_index_search_idx').using('gin', t.searchVector),
    index('document_index_tags_idx').using('gin', t.tags),
  ],
);

const chainFk = (name: string, t: { tenantId: AnyPgColumn; chainId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.tenantId, t.chainId],
    foreignColumns: [documentIndex.tenantId, documentIndex.id],
  });

/**
 * Vínculos adicionais de um documento lógico com outras entidades, sem copiar o arquivo (o
 * parecer jurídico do aditivo que também interessa ao processo da ata, por exemplo).
 */
export const documentLinks = contracts.table(
  'document_links',
  {
    id: pk(),
    tenantId: tenantId(),
    chainId: uuid().notNull(),
    contractId: uuid(),
    supplierId: uuid(),
    priceRegistrationId: uuid(),
    contractChangeId: uuid(),
    inspectionId: uuid(),
    note: text(),
    createdAt: tstz().defaultNow().notNull(),
    createdBy: uuid(),
  },
  (t) => [
    unique('document_links_tenant_id_id_key').on(t.tenantId, t.id),
    chainFk('document_links_chain_fk', t),
    foreignKey({
      name: 'document_links_contract_fk',
      columns: [t.tenantId, t.contractId],
      foreignColumns: [contractRecords.tenantId, contractRecords.id],
    }),
    foreignKey({
      name: 'document_links_supplier_fk',
      columns: [t.tenantId, t.supplierId],
      foreignColumns: [suppliers.tenantId, suppliers.id],
    }),
    foreignKey({
      name: 'document_links_price_registration_fk',
      columns: [t.tenantId, t.priceRegistrationId],
      foreignColumns: [priceRegistrations.tenantId, priceRegistrations.id],
    }),
    foreignKey({
      name: 'document_links_change_fk',
      columns: [t.tenantId, t.contractChangeId],
      foreignColumns: [contractChanges.tenantId, contractChanges.id],
    }),
    foreignKey({
      name: 'document_links_inspection_fk',
      columns: [t.tenantId, t.inspectionId],
      foreignColumns: [inspections.tenantId, inspections.id],
    }),
    check(
      'document_links_target_check',
      sql`num_nonnulls(${t.contractId}, ${t.supplierId}, ${t.priceRegistrationId}, ${t.contractChangeId}, ${t.inspectionId}) = 1`,
    ),
    uniqueIndex('document_links_contract_key')
      .on(t.chainId, t.contractId)
      .where(sql`${t.contractId} is not null`),
    uniqueIndex('document_links_supplier_key')
      .on(t.chainId, t.supplierId)
      .where(sql`${t.supplierId} is not null`),
    uniqueIndex('document_links_price_registration_key')
      .on(t.chainId, t.priceRegistrationId)
      .where(sql`${t.priceRegistrationId} is not null`),
    uniqueIndex('document_links_change_key')
      .on(t.chainId, t.contractChangeId)
      .where(sql`${t.contractChangeId} is not null`),
    uniqueIndex('document_links_inspection_key')
      .on(t.chainId, t.inspectionId)
      .where(sql`${t.inspectionId} is not null`),
    index('document_links_chain_idx').on(t.tenantId, t.chainId),
  ],
);

/** Quem pode ver um documento restrito: uma pessoa, um perfil ou uma unidade. */
export const documentAccessGrants = contracts.table(
  'document_access_grants',
  {
    id: pk(),
    tenantId: tenantId(),
    chainId: uuid().notNull(),
    membershipId: uuid(),
    roleId: uuid(),
    organizationalUnitId: uuid(),
    reason: text(),
    createdAt: tstz().defaultNow().notNull(),
    createdBy: uuid(),
  },
  (t) => [
    unique('document_access_grants_tenant_id_id_key').on(t.tenantId, t.id),
    chainFk('document_access_grants_chain_fk', t),
    foreignKey({
      name: 'document_access_grants_membership_fk',
      columns: [t.tenantId, t.membershipId],
      foreignColumns: [memberships.tenantId, memberships.id],
    }),
    foreignKey({
      name: 'document_access_grants_role_fk',
      columns: [t.tenantId, t.roleId],
      foreignColumns: [roles.tenantId, roles.id],
    }),
    foreignKey({
      name: 'document_access_grants_unit_fk',
      columns: [t.tenantId, t.organizationalUnitId],
      foreignColumns: [organizationalUnits.tenantId, organizationalUnits.id],
    }),
    check(
      'document_access_grants_target_check',
      sql`num_nonnulls(${t.membershipId}, ${t.roleId}, ${t.organizationalUnitId}) = 1`,
    ),
    uniqueIndex('document_access_grants_membership_key')
      .on(t.chainId, t.membershipId)
      .where(sql`${t.membershipId} is not null`),
    uniqueIndex('document_access_grants_role_key')
      .on(t.chainId, t.roleId)
      .where(sql`${t.roleId} is not null`),
    uniqueIndex('document_access_grants_unit_key')
      .on(t.chainId, t.organizationalUnitId)
      .where(sql`${t.organizationalUnitId} is not null`),
    index('document_access_grants_chain_idx').on(t.tenantId, t.chainId),
  ],
);

export const DOCUMENT_PROCESSING_STATUSES = [
  'aguardando',
  'processando',
  'concluido',
  'concluido_ressalvas',
  'falha',
  'cancelado',
] as const;
export const DOCUMENT_PROCESSING_METHODS = ['texto', 'ocr', 'sem_texto'] as const;
export const DOCUMENT_FIELD_TYPES = [
  'cnpj',
  'cpf',
  'data',
  'valor',
  'processo',
  'contrato',
] as const;
/** Como o campo foi achado: regra determinística no worker ou sugestão da IA (fase 12). */
export const DOCUMENT_FIELD_METHODS = ['regra', 'ia'] as const;
export const DOCUMENT_FIELD_CONFIDENCES = ['alta', 'media', 'baixa'] as const;
export const DOCUMENT_FIELD_STATUSES = [
  'automatico',
  'confirmado',
  'corrigido',
  'descartado',
] as const;

/**
 * Processamento de um arquivo do índice no worker (extração de texto, OCR opcional, campos por
 * regra e conferência de integridade). Uma linha por pedido; falha não trava a fila.
 */
export const documentProcessingRuns = contracts.table(
  'document_processing_runs',
  {
    id: pk(),
    tenantId: tenantId(),
    documentId: uuid().notNull(),
    fileId: uuid().notNull(),
    status: text().notNull().default('aguardando'),
    trigger: text().notNull().default('automatico'),
    method: text(),
    pages: integer(),
    chars: integer(),
    warnings: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    error: text(),
    attempts: integer().notNull().default(0),
    integrityOk: boolean(),
    requestedBy: uuid(),
    startedAt: tstz(),
    finishedAt: tstz(),
    createdAt: tstz().defaultNow().notNull(),
    updatedAt: tstz().defaultNow().notNull(),
  },
  (t) => [
    unique('document_processing_runs_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'document_processing_runs_document_fk',
      columns: [t.tenantId, t.documentId],
      foreignColumns: [documentIndex.tenantId, documentIndex.id],
    }),
    foreignKey({
      name: 'document_processing_runs_file_fk',
      columns: [t.tenantId, t.fileId],
      foreignColumns: [files.tenantId, files.id],
    }),
    check(
      'document_processing_runs_status_check',
      sql`${t.status} in (${oneOf(DOCUMENT_PROCESSING_STATUSES)})`,
    ),
    check(
      'document_processing_runs_method_check',
      sql`${t.method} is null or ${t.method} in (${oneOf(DOCUMENT_PROCESSING_METHODS)})`,
    ),
    check('document_processing_runs_trigger_check', sql`${t.trigger} in ('automatico', 'manual')`),
    /** Um pedido em aberto por documento. */
    uniqueIndex('document_processing_runs_open_key')
      .on(t.documentId)
      .where(sql`${t.status} in ('aguardando', 'processando')`),
    index('document_processing_runs_document_idx').on(t.tenantId, t.documentId, t.createdAt),
  ],
);

/**
 * Campo achado no texto por regra determinística. Fica como "extração automática" até alguém
 * autorizado confirmar, corrigir (o valor achado fica guardado) ou descartar.
 */
export const documentExtractedFields = contracts.table(
  'document_extracted_fields',
  {
    id: pk(),
    tenantId: tenantId(),
    documentId: uuid().notNull(),
    /** Pedido de processamento (campo por regra). */
    runId: uuid(),
    method: text().notNull().default('regra'),
    /** Análise de IA que sugeriu o campo (`contracts.ai_analyses`). */
    analysisId: uuid(),
    fieldType: text().notNull(),
    /** Sugestão da IA: o que o campo é no documento (ex.: "Data de assinatura"). */
    label: text(),
    /** Sugestão da IA: trecho do documento conferido pelo servidor, com a página. */
    excerpt: text(),
    page: integer(),
    confidence: text(),
    /** Como apareceu no texto. */
    rawValue: text().notNull(),
    /** Forma normalizada achada pela regra (dígitos, data ISO, valor com ponto). */
    value: text().notNull(),
    occurrences: integer().notNull().default(1),
    status: text().notNull().default('automatico'),
    /** Valor informado na correção. */
    correctedValue: text(),
    /** Usuário que confirmou, corrigiu ou descartou. */
    reviewedBy: uuid(),
    reviewedAt: tstz(),
    createdAt: tstz().defaultNow().notNull(),
  },
  (t) => [
    unique('document_extracted_fields_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'document_extracted_fields_document_fk',
      columns: [t.tenantId, t.documentId],
      foreignColumns: [documentIndex.tenantId, documentIndex.id],
    }),
    foreignKey({
      name: 'document_extracted_fields_run_fk',
      columns: [t.tenantId, t.runId],
      foreignColumns: [documentProcessingRuns.tenantId, documentProcessingRuns.id],
    }),
    check(
      'document_extracted_fields_type_check',
      sql`${t.fieldType} in (${oneOf(DOCUMENT_FIELD_TYPES)})`,
    ),
    check(
      'document_extracted_fields_status_check',
      sql`${t.status} in (${oneOf(DOCUMENT_FIELD_STATUSES)})`,
    ),
    check(
      'document_extracted_fields_correction_check',
      sql`(${t.status} = 'corrigido') = (${t.correctedValue} is not null)`,
    ),
    check(
      'document_extracted_fields_review_check',
      sql`(${t.status} = 'automatico') = (${t.reviewedAt} is null)`,
    ),
    check(
      'document_extracted_fields_method_check',
      sql`${t.method} in (${oneOf(DOCUMENT_FIELD_METHODS)})`,
    ),
    check(
      'document_extracted_fields_origin_check',
      sql`(${t.method} = 'regra' and ${t.runId} is not null and ${t.analysisId} is null) or (${t.method} = 'ia' and ${t.analysisId} is not null and ${t.runId} is null)`,
    ),
    check(
      'document_extracted_fields_confidence_check',
      sql`${t.confidence} is null or ${t.confidence} in (${oneOf(DOCUMENT_FIELD_CONFIDENCES)})`,
    ),
    unique('document_extracted_fields_value_key').on(t.runId, t.fieldType, t.value),
    uniqueIndex('document_extracted_fields_ai_value_key')
      .on(t.analysisId, t.fieldType, t.value)
      .where(sql`${t.analysisId} is not null`),
    index('document_extracted_fields_document_idx').on(t.tenantId, t.documentId),
  ],
);

export const RETENTION_LISTING_STATUSES = [
  'rascunho',
  'submetida',
  'aprovada',
  'rejeitada',
  'cancelada',
] as const;

/**
 * Prestação de contas do exercício. Documento de exercício sem prestação de contas julgada nunca
 * fica elegível à eliminação.
 */
export const fiscalYearAccounts = contracts.table(
  'fiscal_year_accounts',
  {
    id: pk(),
    tenantId: tenantId(),
    /** Sem entidade: vale para o órgão inteiro. */
    organizationId: uuid(),
    year: integer().notNull(),
    judgedOn: date({ mode: 'string' }).notNull(),
    /** Acórdão, parecer prévio ou decisão do tribunal de contas. */
    reference: text().notNull(),
    notes: text(),
    ...auditColumns,
  },
  (t) => [
    unique('fiscal_year_accounts_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'fiscal_year_accounts_organization_fk',
      columns: [t.tenantId, t.organizationId],
      foreignColumns: [organizations.tenantId, organizations.id],
    }),
    check('fiscal_year_accounts_year_check', sql`${t.year} between 1990 and 2200`),
    check('fiscal_year_accounts_reference_check', sql`length(btrim(${t.reference})) >= 3`),
    uniqueIndex('fiscal_year_accounts_key').on(
      t.tenantId,
      sql`coalesce(${t.organizationId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      t.year,
    ),
  ],
);

/**
 * Listagem de eliminação: proposta montada no sistema e aprovada fora dele (comissão de avaliação
 * e autoridade), com o registro da decisão e do termo. Nenhum arquivo é apagado nesta fase.
 */
export const retentionListings = contracts.table(
  'retention_listings',
  {
    id: pk(),
    tenantId: tenantId(),
    number: text().notNull(),
    description: text().notNull(),
    status: text().notNull().default('rascunho'),
    submittedAt: tstz(),
    submittedBy: uuid(),
    decidedOn: date({ mode: 'string' }),
    /** Termo, ata da comissão ou ato da autoridade. */
    decisionReference: text(),
    decisionNotes: text(),
    decisionFileId: uuid(),
    cancelReason: text(),
    ...auditColumns,
  },
  (t) => [
    unique('retention_listings_tenant_id_id_key').on(t.tenantId, t.id),
    unique('retention_listings_number_key').on(t.tenantId, t.number),
    foreignKey({
      name: 'retention_listings_decision_file_fk',
      columns: [t.tenantId, t.decisionFileId],
      foreignColumns: [files.tenantId, files.id],
    }),
    check(
      'retention_listings_status_check',
      sql`${t.status} in (${oneOf(RETENTION_LISTING_STATUSES)})`,
    ),
    check(
      'retention_listings_decision_check',
      sql`${t.status} not in ('aprovada', 'rejeitada')
        or (${t.decidedOn} is not null and length(btrim(coalesce(${t.decisionReference}, ''))) >= 3)`,
    ),
    check(
      'retention_listings_cancel_check',
      sql`${t.status} <> 'cancelada' or length(btrim(coalesce(${t.cancelReason}, ''))) >= 5`,
    ),
  ],
);

/** Documento lógico na listagem, com a elegibilidade calculada no momento da inclusão. */
export const retentionListingItems = contracts.table(
  'retention_listing_items',
  {
    id: pk(),
    tenantId: tenantId(),
    listingId: uuid().notNull(),
    documentId: uuid().notNull(),
    chainId: uuid().notNull(),
    categoryId: uuid(),
    baseDate: date({ mode: 'string' }).notNull(),
    eligibleOn: date({ mode: 'string' }).notNull(),
    /** Situação do documento antes da proposta (volta a ela se a listagem não for aprovada). */
    previousLifecycle: text().notNull(),
    createdAt: tstz().defaultNow().notNull(),
    createdBy: uuid(),
  },
  (t) => [
    unique('retention_listing_items_tenant_id_id_key').on(t.tenantId, t.id),
    unique('retention_listing_items_chain_key').on(t.listingId, t.chainId),
    foreignKey({
      name: 'retention_listing_items_listing_fk',
      columns: [t.tenantId, t.listingId],
      foreignColumns: [retentionListings.tenantId, retentionListings.id],
    }),
    foreignKey({
      name: 'retention_listing_items_document_fk',
      columns: [t.tenantId, t.documentId],
      foreignColumns: [documentIndex.tenantId, documentIndex.id],
    }),
    foreignKey({
      name: 'retention_listing_items_category_fk',
      columns: [t.tenantId, t.categoryId],
      foreignColumns: [documentCategories.tenantId, documentCategories.id],
    }),
    index('retention_listing_items_chain_idx').on(t.tenantId, t.chainId),
  ],
);
