import { sql } from 'drizzle-orm';
import {
  check,
  customType,
  date,
  foreignKey,
  halfvec,
  index,
  integer,
  jsonb,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { pk, tstz } from '../core/_columns.js';
import { memberships } from '../core/identity.js';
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

// ------------------------------------------------------------------- Assistente (entrega 3)

export const AI_CONVERSATION_CONTEXTS = ['contrato', 'ata', 'fornecedor', 'documento'] as const;

/**
 * Conversa do assistente: de uma pessoa só (o vínculo), apagada pela retenção do órgão. O
 * contexto (contrato, ata, fornecedor, documento) vem da tela onde a conversa começou.
 */
export const aiConversations = contracts.table(
  'ai_conversations',
  {
    id: pk(),
    tenantId: tenantId(),
    membershipId: uuid()
      .notNull()
      .references(() => memberships.id),
    userId: uuid().notNull(),
    title: text().notNull(),
    contextType: text(),
    contextId: uuid(),
    createdAt: tstz().defaultNow().notNull(),
    lastMessageAt: tstz().defaultNow().notNull(),
  },
  (t) => [
    unique('ai_conversations_tenant_id_id_key').on(t.tenantId, t.id),
    index('ai_conversations_owner_idx').on(t.tenantId, t.membershipId, t.lastMessageAt),
    check(
      'ai_conversations_context_check',
      sql`(${t.contextType} is null and ${t.contextId} is null) or (${t.contextType} in (${oneOf(AI_CONVERSATION_CONTEXTS)}) and ${t.contextId} is not null)`,
    ),
  ],
);

export const AI_MESSAGE_ROLES = ['pessoa', 'assistente'] as const;
export const AI_MESSAGE_STATUSES = ['ok', 'erro', 'bloqueado'] as const;

/**
 * Mensagem da conversa. Na resposta do assistente ficam as fontes conferidas (só o que o servidor
 * entregou ao modelo nesta volta), as ferramentas chamadas com os parâmetros e as marcas de
 * citação removida ou trecho sem fonte.
 */
export const aiMessages = contracts.table(
  'ai_messages',
  {
    id: pk(),
    tenantId: tenantId(),
    conversationId: uuid().notNull(),
    role: text().notNull(),
    content: text().notNull(),
    status: text().notNull().default('ok'),
    sources: jsonb()
      .notNull()
      .default(sql`'[]'::jsonb`),
    tools: jsonb()
      .notNull()
      .default(sql`'[]'::jsonb`),
    flags: jsonb()
      .notNull()
      .default(sql`'{}'::jsonb`),
    requestIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    feedback: text(),
    feedbackReason: text(),
    createdAt: tstz().defaultNow().notNull(),
  },
  (t) => [
    foreignKey({
      name: 'ai_messages_conversation_fk',
      columns: [t.tenantId, t.conversationId],
      foreignColumns: [aiConversations.tenantId, aiConversations.id],
    }).onDelete('cascade'),
    index('ai_messages_conversation_idx').on(t.conversationId, t.createdAt),
    check('ai_messages_role_check', sql`${t.role} in (${oneOf(AI_MESSAGE_ROLES)})`),
    check('ai_messages_status_check', sql`${t.status} in (${oneOf(AI_MESSAGE_STATUSES)})`),
    check(
      'ai_messages_feedback_check',
      sql`${t.feedback} is null or ${t.feedback} in ('ajudou', 'nao_ajudou')`,
    ),
  ],
);

export const AI_ANALYSIS_KINDS = [
  'resumo',
  'clausulas',
  'comparacao',
  'extracao',
  'pontos_atencao',
] as const;
export const AI_ANALYSIS_ENTITIES = ['contrato', 'documento'] as const;
export const AI_ANALYSIS_STATUSES = ['concluida', 'falha'] as const;

/**
 * Análise de contrato ou documento com apoio de IA (fase 12, entrega 4): resumo, cláusulas por
 * tema, comparação entre versões e sugestão de campos. Guarda a saída estruturada já conferida,
 * as fontes entregues ao modelo e os documentos usados (para só mostrar a quem ainda os vê). A
 * mesma entrada (hash) com a mesma versão de instrução é reaproveitada, salvo pedido de refazer.
 */
export const aiAnalyses = contracts.table(
  'ai_analyses',
  {
    id: pk(),
    tenantId: tenantId(),
    kind: text().notNull(),
    entityType: text().notNull(),
    entityId: uuid().notNull(),
    /** Comparação: o outro documento (versão anterior ou escolhido pela pessoa). */
    otherDocumentId: uuid(),
    /** Documentos cujo texto foi ao modelo. */
    documentIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    inputHash: text().notNull(),
    promptVersion: text().notNull(),
    status: text().notNull(),
    output: jsonb()
      .notNull()
      .default(sql`'{}'::jsonb`),
    sources: jsonb()
      .notNull()
      .default(sql`'[]'::jsonb`),
    flags: jsonb()
      .notNull()
      .default(sql`'{}'::jsonb`),
    model: text(),
    requestIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    /** Aviso à pessoa (texto parcial, documento não enviado, sem diferenças). */
    notice: text(),
    error: text(),
    membershipId: uuid()
      .notNull()
      .references(() => memberships.id),
    userId: uuid().notNull(),
    createdAt: tstz().defaultNow().notNull(),
  },
  (t) => [
    unique('ai_analyses_tenant_id_id_key').on(t.tenantId, t.id),
    index('ai_analyses_entity_idx').on(t.tenantId, t.entityType, t.entityId, t.kind, t.createdAt),
    index('ai_analyses_hash_idx').on(t.tenantId, t.inputHash, t.promptVersion),
    check('ai_analyses_kind_check', sql`${t.kind} in (${oneOf(AI_ANALYSIS_KINDS)})`),
    check('ai_analyses_entity_check', sql`${t.entityType} in (${oneOf(AI_ANALYSIS_ENTITIES)})`),
    check('ai_analyses_status_check', sql`${t.status} in (${oneOf(AI_ANALYSIS_STATUSES)})`),
  ],
);

export const AI_DRAFT_KINDS = [
  'comunicacao_contratada',
  'pedido_esclarecimento',
  'resumo_alteracoes',
  'relatorio_acompanhamento',
] as const;

/**
 * Minuta elaborada com apoio de IA (fase 12, entrega 6). Fica sempre em estágio de minuta: o
 * texto gerado é guardado como veio (`generated_body`), a pessoa edita `body`, e a exportação
 * sai pela central de relatórios em PDF com a marca "MINUTA" e "elaborado com apoio de IA".
 * Nada é assinado, enviado, protocolado ou publicado pelo sistema.
 */
export const aiDrafts = contracts.table(
  'ai_drafts',
  {
    id: pk(),
    tenantId: tenantId(),
    kind: text().notNull(),
    title: text().notNull(),
    contractIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    periodStart: date({ mode: 'string' }),
    periodEnd: date({ mode: 'string' }),
    /** O que a pessoa pediu (orientação para a redação). */
    guidance: text(),
    generatedBody: text().notNull(),
    body: text().notNull(),
    /** Registros usados na redação (fontes conferidas). */
    sources: jsonb()
      .notNull()
      .default(sql`'[]'::jsonb`),
    flags: jsonb()
      .notNull()
      .default(sql`'{}'::jsonb`),
    model: text(),
    promptVersion: text().notNull(),
    requestIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    version: integer().notNull().default(1),
    membershipId: uuid()
      .notNull()
      .references(() => memberships.id),
    createdBy: uuid().notNull(),
    updatedBy: uuid(),
    createdAt: tstz().defaultNow().notNull(),
    updatedAt: tstz().defaultNow().notNull(),
  },
  (t) => [
    unique('ai_drafts_tenant_id_id_key').on(t.tenantId, t.id),
    index('ai_drafts_created_idx').on(t.tenantId, t.createdAt),
    check('ai_drafts_kind_check', sql`${t.kind} in (${oneOf(AI_DRAFT_KINDS)})`),
    check('ai_drafts_title_check', sql`length(btrim(${t.title})) between 3 and 200`),
    check('ai_drafts_body_check', sql`length(${t.body}) <= 100000`),
    check(
      'ai_drafts_period_check',
      sql`${t.periodStart} is null or ${t.periodEnd} is null or ${t.periodEnd} >= ${t.periodStart}`,
    ),
  ],
);
