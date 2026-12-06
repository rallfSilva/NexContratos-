import { sql } from 'drizzle-orm';
import {
  check,
  customType,
  foreignKey,
  halfvec,
  index,
  integer,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { pk, tstz } from '../core/_columns.js';
import { tenants } from '../core/tenancy.js';
import { documentIndex } from './documents.js';
import { contracts } from './index.js';

/**
 * NexMind AI (fase 12, entrega 2): fragmentos dos documentos para a busca por sentido.
 *
 * O fragmento NÃO guarda permissão: nível de acesso, versão vigente e situação vêm do
 * `document_index` por junção na hora da busca. Documento que ficou sigiloso, foi substituído ou
 * removido sai da busca na mesma hora, sem reindexar.
 */

const tenantId = () =>
  uuid()
    .notNull()
    .references(() => tenants.id);

const oneOf = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));
const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });

/** Dimensão fixa da coluna de embedding (Gemini com saída reduzida; ver `@nexmind/shared/ai`). */
export const AI_EMBEDDING_COLUMN_DIMENSIONS = 1536;

export const aiDocumentChunks = contracts.table(
  'ai_document_chunks',
  {
    id: pk(),
    tenantId: tenantId(),
    documentId: uuid().notNull(),
    /** Arquivo de onde o texto saiu: trocou o arquivo do documento, o fragmento deixa de valer. */
    fileId: uuid().notNull(),
    ordinal: integer().notNull(),
    pageStart: integer(),
    pageEnd: integer(),
    content: text().notNull(),
    /** Preenchido por gatilho (mesmo dicionário do repositório). */
    searchVector: tsvector(),
    embedding: halfvec({ dimensions: AI_EMBEDDING_COLUMN_DIMENSIONS }),
    embeddingModel: text(),
    contentHash: text().notNull(),
    createdAt: tstz().defaultNow().notNull(),
    embeddedAt: tstz(),
  },
  (t) => [
    unique('ai_document_chunks_document_file_ordinal_key').on(t.documentId, t.fileId, t.ordinal),
    foreignKey({
      name: 'ai_document_chunks_document_fk',
      columns: [t.tenantId, t.documentId],
      foreignColumns: [documentIndex.tenantId, documentIndex.id],
    }).onDelete('cascade'),
    index('ai_document_chunks_document_idx').on(t.tenantId, t.documentId),
    index('ai_document_chunks_search_idx').using('gin', t.searchVector),
    index('ai_document_chunks_embedding_idx').using('hnsw', t.embedding.op('halfvec_cosine_ops')),
  ],
);

export const AI_INDEX_STATUSES = [
  'pendente',
  'indexado',
  'somente_texto',
  'sem_texto',
  'falha',
] as const;

/** Situação da indexação de cada documento (o que a tela de acompanhamento mostra). */
export const aiDocumentIndexState = contracts.table(
  'ai_document_index_state',
  {
    documentId: uuid().primaryKey(),
    tenantId: tenantId(),
    fileId: uuid(),
    status: text().notNull().default('pendente'),
    /** Motivo de pendência ou falha, em português, sem detalhe do provedor. */
    detail: text(),
    chunks: integer().notNull().default(0),
    embeddedChunks: integer().notNull().default(0),
    embeddingModel: text(),
    textHash: text(),
    attempts: integer().notNull().default(0),
    requestedAt: tstz().defaultNow().notNull(),
    indexedAt: tstz(),
    updatedAt: tstz().defaultNow().notNull(),
  },
  (t) => [
    foreignKey({
      name: 'ai_document_index_state_document_fk',
      columns: [t.tenantId, t.documentId],
      foreignColumns: [documentIndex.tenantId, documentIndex.id],
    }).onDelete('cascade'),
    index('ai_document_index_state_status_idx').on(t.tenantId, t.status),
    check(
      'ai_document_index_state_status_check',
      sql`${t.status} in (${oneOf(AI_INDEX_STATUSES)})`,
    ),
  ],
);
