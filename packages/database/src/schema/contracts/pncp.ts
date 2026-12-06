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
  primaryKey,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { auditColumns, pk, tstz } from '../core/_columns.js';
import { files } from '../core/platform.js';
import { organizations, tenants } from '../core/tenancy.js';
import { contractInstruments } from './changes.js';
import { invoices } from './finance.js';
import { contractDocuments, contractRecords, contracts } from './index.js';
import { priceRegistrations } from './price-registrations.js';

/**
 * Integração com o PNCP (fase 11). O NexContratos publica só o que é gestão de contratos:
 * contrato, termo (aditivo e apostilamento), documento do contrato e do termo, ata de registro
 * de preços (órgão gerenciador) e instrumento de cobrança (nota fiscal). Tudo depende da
 * contratação já estar no PNCP. A credencial é da plataforma e fica só no worker.
 */
export const PNCP_RECORD_TYPES = [
  'contrato',
  'termo',
  'documento_contrato',
  'documento_termo',
  'ata',
  'instrumento_cobranca',
] as const;
export const PNCP_OPERATION_KINDS = ['incluir', 'retificar', 'excluir'] as const;
/**
 * Situações da operação. `incerta`: tempo esgotado ou conexão perdida depois do envio; o worker
 * reconcilia por consulta antes de qualquer nova tentativa (o PNCP não aceita chave de
 * idempotência). `falha`: nada chegou ao PNCP. `rejeitada`: o PNCP recusou (400/422).
 */
export const PNCP_OPERATION_STATUSES = [
  'pendencias',
  'pronta',
  'aguardando_autorizacao',
  'autorizada',
  'enviando',
  'publicada',
  'rejeitada',
  'falha',
  'incerta',
  'cancelada',
] as const;
export const PNCP_OPEN_STATUSES = [
  'pendencias',
  'pronta',
  'aguardando_autorizacao',
  'autorizada',
  'enviando',
  'falha',
  'incerta',
] as const;
export const PNCP_AUTHORIZATION_BASES = [
  'clausula_contratual',
  'termo_autorizacao',
  'outro',
] as const;

const oneOf = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));
const tenantId = () =>
  uuid()
    .notNull()
    .references(() => tenants.id);

/** Colunas que apontam para o registro local publicado (uma por origem, com FK real). */
const entityColumns = {
  recordType: text().notNull(),
  /** Chave lógica do registro local (`tipo:id`), usada nas travas de unicidade. */
  entityKey: text().notNull(),
  organizationId: uuid().notNull(),
  contractId: uuid(),
  instrumentId: uuid(),
  contractDocumentId: uuid(),
  invoiceId: uuid(),
  priceRegistrationId: uuid(),
};

const entityChecks = (
  prefix: string,
  t: {
    tenantId: AnyPgColumn;
    recordType: AnyPgColumn;
    organizationId: AnyPgColumn;
    contractId: AnyPgColumn;
    instrumentId: AnyPgColumn;
    contractDocumentId: AnyPgColumn;
    invoiceId: AnyPgColumn;
    priceRegistrationId: AnyPgColumn;
  },
) => [
  check(`${prefix}_record_type_check`, sql`${t.recordType} in (${oneOf(PNCP_RECORD_TYPES)})`),
  check(
    `${prefix}_entity_check`,
    sql`case ${t.recordType}
      when 'contrato' then ${t.contractId} is not null and ${t.instrumentId} is null and ${t.contractDocumentId} is null and ${t.invoiceId} is null and ${t.priceRegistrationId} is null
      when 'termo' then ${t.contractId} is not null and ${t.instrumentId} is not null and ${t.contractDocumentId} is null and ${t.invoiceId} is null and ${t.priceRegistrationId} is null
      when 'documento_contrato' then ${t.contractId} is not null and ${t.instrumentId} is null and ${t.contractDocumentId} is not null and ${t.invoiceId} is null and ${t.priceRegistrationId} is null
      when 'documento_termo' then ${t.contractId} is not null and ${t.instrumentId} is not null and ${t.contractDocumentId} is not null and ${t.invoiceId} is null and ${t.priceRegistrationId} is null
      when 'instrumento_cobranca' then ${t.contractId} is not null and ${t.instrumentId} is null and ${t.contractDocumentId} is null and ${t.invoiceId} is not null and ${t.priceRegistrationId} is null
      when 'ata' then ${t.contractId} is null and ${t.instrumentId} is null and ${t.contractDocumentId} is null and ${t.invoiceId} is null and ${t.priceRegistrationId} is not null
      else false end`,
  ),
  foreignKey({
    name: `${prefix}_organization_fk`,
    columns: [t.tenantId, t.organizationId],
    foreignColumns: [organizations.tenantId, organizations.id],
  }),
  foreignKey({
    name: `${prefix}_contract_fk`,
    columns: [t.tenantId, t.contractId],
    foreignColumns: [contractRecords.tenantId, contractRecords.id],
  }),
  foreignKey({
    name: `${prefix}_instrument_fk`,
    columns: [t.tenantId, t.instrumentId],
    foreignColumns: [contractInstruments.tenantId, contractInstruments.id],
  }),
  foreignKey({
    name: `${prefix}_document_fk`,
    columns: [t.tenantId, t.contractDocumentId],
    foreignColumns: [contractDocuments.tenantId, contractDocuments.id],
  }),
  foreignKey({
    name: `${prefix}_invoice_fk`,
    columns: [t.tenantId, t.invoiceId],
    foreignColumns: [invoices.tenantId, invoices.id],
  }),
  foreignKey({
    name: `${prefix}_price_registration_fk`,
    columns: [t.tenantId, t.priceRegistrationId],
    foreignColumns: [priceRegistrations.tenantId, priceRegistrations.id],
  }),
];

/**
 * Autorização do órgão para a NexMind publicar em nome de cada entidade (CNPJ). O manual diz que
 * o PNCP confia na plataforma, que responde pelos erros: sem este registro não há publicação.
 * A conferência no PNCP (CNPJ entre os entes autorizados do usuário) é gravada pelo teste de
 * conexão, por ambiente.
 */
export const pncpAuthorizations = contracts.table(
  'pncp_authorizations',
  {
    id: pk(),
    tenantId: tenantId(),
    organizationId: uuid().notNull(),
    basis: text().notNull(),
    basisDescription: text().notNull(),
    fileId: uuid(),
    responsibleName: text().notNull(),
    authorizedOn: date({ mode: 'string' }).notNull(),
    verifiedTreinamentoAt: tstz(),
    verifiedProducaoAt: tstz(),
    revokedAt: tstz(),
    revokedReason: text(),
    ...auditColumns,
  },
  (t) => [
    unique('pncp_authorizations_tenant_id_id_key').on(t.tenantId, t.id),
    uniqueIndex('pncp_authorizations_active_key')
      .on(t.tenantId, t.organizationId)
      .where(sql`${t.revokedAt} is null`),
    foreignKey({
      name: 'pncp_authorizations_organization_fk',
      columns: [t.tenantId, t.organizationId],
      foreignColumns: [organizations.tenantId, organizations.id],
    }),
    foreignKey({
      name: 'pncp_authorizations_file_fk',
      columns: [t.tenantId, t.fileId],
      foreignColumns: [files.tenantId, files.id],
    }),
    check(
      'pncp_authorizations_basis_check',
      sql`${t.basis} in (${oneOf(PNCP_AUTHORIZATION_BASES)})`,
    ),
    check(
      'pncp_authorizations_revoked_check',
      sql`(${t.revokedAt} is null) = (${t.revokedReason} is null)`,
    ),
    check(
      'pncp_authorizations_text_check',
      sql`length(trim(${t.basisDescription})) >= 5 and length(trim(${t.responsibleName})) >= 3`,
    ),
  ],
);

/**
 * Tabelas de domínio do PNCP por ambiente (sem tenant: são públicas e iguais para todos). As que
 * têm serviço de consulta são atualizadas pelo worker; as do manual sem serviço (categoria do
 * processo, tipo de termo, tipo de parte da ata) entram pela migração.
 */
export const pncpDomainValues = contracts.table(
  'pncp_domain_values',
  {
    environment: text().notNull(),
    domain: text().notNull(),
    code: text().notNull(),
    name: text().notNull(),
    active: boolean().notNull().default(true),
    source: text().notNull().default('api'),
    fetchedAt: tstz().defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ name: 'pncp_domain_values_pkey', columns: [t.environment, t.domain, t.code] }),
    check(
      'pncp_domain_values_environment_check',
      sql`${t.environment} in ('treinamento', 'producao')`,
    ),
    check('pncp_domain_values_source_check', sql`${t.source} in ('api', 'manual')`),
  ],
);

/**
 * Correspondência entre um valor local (tipo de instrumento, categoria, tipo de documento...) e
 * o código do PNCP, definida pelo órgão. Sem correspondência, a validação acusa erro impeditivo:
 * nada é convertido em silêncio.
 */
export const pncpDomainMappings = contracts.table(
  'pncp_domain_mappings',
  {
    id: pk(),
    tenantId: tenantId(),
    domain: text().notNull(),
    localValue: text().notNull(),
    pncpCode: text().notNull(),
    ...auditColumns,
  },
  (t) => [
    unique('pncp_domain_mappings_tenant_id_id_key').on(t.tenantId, t.id),
    unique('pncp_domain_mappings_key').on(t.tenantId, t.domain, t.localValue),
    check('pncp_domain_mappings_code_check', sql`length(${t.pncpCode}) between 1 and 20`),
  ],
);

/** Registro publicado no PNCP e seu vínculo com o registro local, por ambiente. */
export const pncpRecords = contracts.table(
  'pncp_records',
  {
    id: pk(),
    tenantId: tenantId(),
    environment: text().notNull(),
    ...entityColumns,
    /** Registro pai no PNCP (contrato do termo, do documento e do instrumento; termo do documento). */
    parentRecordId: uuid(),
    cnpj: text().notNull(),
    year: integer().notNull(),
    /** Sequencial do contrato (ou da contratação, no caso da ata). */
    sequence: integer().notNull(),
    /** Sequencial do termo, do documento, da ata ou do instrumento de cobrança. */
    childSequence: integer(),
    controlNumber: text(),
    url: text(),
    status: text().notNull().default('ativo'),
    publishedAt: tstz().notNull(),
    /** Veio da importação (publicado por outro sistema) e não de um envio do NexContratos. */
    imported: boolean().notNull().default(false),
    lastCheckedAt: tstz(),
    divergent: boolean().notNull().default(false),
    divergence: jsonb().$type<{ field: string; local: unknown; pncp: unknown }[]>(),
    removedAt: tstz(),
    removedReason: text(),
    ...auditColumns,
  },
  (t) => [
    unique('pncp_records_tenant_id_id_key').on(t.tenantId, t.id),
    uniqueIndex('pncp_records_active_key')
      .on(t.tenantId, t.environment, t.entityKey)
      .where(sql`${t.status} = 'ativo'`),
    ...entityChecks('pncp_records', t),
    foreignKey({
      name: 'pncp_records_parent_fk',
      columns: [t.tenantId, t.parentRecordId],
      foreignColumns: [t.tenantId, t.id],
    }),
    check('pncp_records_environment_check', sql`${t.environment} in ('treinamento', 'producao')`),
    check('pncp_records_status_check', sql`${t.status} in ('ativo', 'excluido')`),
    check(
      'pncp_records_removed_check',
      sql`(${t.status} = 'excluido') = (${t.removedAt} is not null)`,
    ),
    check('pncp_records_url_check', sql`${t.url} is null or ${t.url} ~ '^https://'`),
    check(
      'pncp_records_parent_check',
      sql`(${t.recordType} in ('contrato', 'ata')) = (${t.parentRecordId} is null)`,
    ),
    index('pncp_records_contract_idx').on(t.tenantId, t.contractId),
  ],
);

/** Pedido de inclusão, retificação ou exclusão no PNCP, do preparo ao resultado. */
export const pncpOperations = contracts.table(
  'pncp_operations',
  {
    id: pk(),
    tenantId: tenantId(),
    environment: text().notNull(),
    kind: text().notNull(),
    ...entityColumns,
    /** Registro no PNCP (retificação e exclusão; na inclusão, preenchido ao publicar). */
    recordId: uuid(),
    status: text().notNull().default('pendencias'),
    /** Conteúdo exato que será enviado (sem arquivo) e seu hash; a autorização vale para ele. */
    payload: jsonb().$type<Record<string, unknown>>(),
    payloadHash: text(),
    /** Arquivo anexo (contrato, termo, ata e documentos exigem arquivo no PNCP). */
    fileId: uuid(),
    validation: jsonb()
      .$type<unknown[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** Marca do registro local no preparo (versão e atualização); se mudar, a autorização cai. */
    sourceStamp: text().notNull(),
    justification: text(),
    preparedBy: uuid().notNull(),
    preparedAt: tstz().defaultNow().notNull(),
    requestedBy: uuid(),
    requestedAt: tstz(),
    authorizedBy: uuid(),
    authorizedAt: tstz(),
    sentAt: tstz(),
    finishedAt: tstz(),
    httpStatus: integer(),
    resultMessage: text(),
    response: jsonb(),
    attempts: integer().notNull().default(0),
    version: integer().notNull().default(1),
    ...auditColumns,
  },
  (t) => [
    unique('pncp_operations_tenant_id_id_key').on(t.tenantId, t.id),
    uniqueIndex('pncp_operations_open_key')
      .on(t.tenantId, t.environment, t.entityKey)
      .where(sql`${t.status} in (${oneOf(PNCP_OPEN_STATUSES)})`),
    ...entityChecks('pncp_operations', t),
    foreignKey({
      name: 'pncp_operations_record_fk',
      columns: [t.tenantId, t.recordId],
      foreignColumns: [pncpRecords.tenantId, pncpRecords.id],
    }),
    foreignKey({
      name: 'pncp_operations_file_fk',
      columns: [t.tenantId, t.fileId],
      foreignColumns: [files.tenantId, files.id],
    }),
    check(
      'pncp_operations_environment_check',
      sql`${t.environment} in ('treinamento', 'producao')`,
    ),
    check('pncp_operations_kind_check', sql`${t.kind} in (${oneOf(PNCP_OPERATION_KINDS)})`),
    check('pncp_operations_status_check', sql`${t.status} in (${oneOf(PNCP_OPERATION_STATUSES)})`),
    check('pncp_operations_record_check', sql`${t.kind} = 'incluir' or ${t.recordId} is not null`),
    check(
      'pncp_operations_justification_check',
      sql`${t.kind} = 'incluir' or ${t.justification} is not null and length(trim(${t.justification})) between 10 and 255`,
    ),
    check(
      'pncp_operations_authorized_check',
      sql`${t.status} not in ('autorizada', 'enviando', 'publicada', 'incerta') or (${t.authorizedBy} is not null and ${t.authorizedAt} is not null and ${t.payloadHash} is not null)`,
    ),
    check(
      'pncp_operations_published_check',
      sql`${t.status} <> 'publicada' or ${t.recordId} is not null`,
    ),
    index('pncp_operations_status_idx').on(t.tenantId, t.status, t.updatedAt),
    index('pncp_operations_contract_idx').on(t.tenantId, t.contractId),
  ],
);

/** Cada tentativa de envio, com requisição e resposta resumidas. Só de inserção. */
export const pncpOperationAttempts = contracts.table(
  'pncp_operation_attempts',
  {
    id: pk(),
    tenantId: tenantId(),
    operationId: uuid().notNull(),
    step: text().notNull(),
    outcome: text().notNull(),
    httpStatus: integer(),
    durationMs: integer(),
    request: jsonb(),
    response: jsonb(),
    error: text(),
    startedAt: tstz().notNull(),
    finishedAt: tstz().defaultNow().notNull(),
  },
  (t) => [
    unique('pncp_operation_attempts_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'pncp_operation_attempts_operation_fk',
      columns: [t.tenantId, t.operationId],
      foreignColumns: [pncpOperations.tenantId, pncpOperations.id],
    }),
    check(
      'pncp_operation_attempts_step_check',
      sql`${t.step} in ('envio', 'arquivo', 'confirmacao', 'reconciliacao')`,
    ),
    check(
      'pncp_operation_attempts_outcome_check',
      sql`${t.outcome} in ('sucesso', 'rejeitada', 'falha', 'incerta', 'encontrado', 'nao_encontrado')`,
    ),
    index('pncp_operation_attempts_operation_idx').on(t.tenantId, t.operationId, t.startedAt),
  ],
);
