import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  index,
  jsonb,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { pk, tstz } from '../core/_columns.js';
import { memberships } from '../core/identity.js';
import { tenants } from '../core/tenancy.js';
import { contractRecords, contracts, suppliers } from './index.js';

/**
 * Pontos de atenção (fase 12, entrega 5, módulo `contracts.risks`): o que as regras de alerta,
 * as projeções por conta e as sugestões aceitas da IA apontam, com situação, responsável, prazo e
 * histórico. A parte por regra não depende do NexMind AI.
 *
 * Um ponto aberto por regra e assunto (`subject_key`): a rotina diária abre, atualiza o nível e
 * encerra automaticamente, com registro, quando a condição deixa de existir.
 */

const tenantId = () =>
  uuid()
    .notNull()
    .references(() => tenants.id);

const oneOf = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

export const ATTENTION_ORIGINS = ['regra', 'projecao', 'ia'] as const;
export const ATTENTION_CATEGORIES = [
  'prazo',
  'financeiro',
  'execucao',
  'documental',
  'governanca',
] as const;
export const ATTENTION_LEVELS = ['informativo', 'baixo', 'moderado', 'alto', 'critico'] as const;
export const ATTENTION_STATUSES = [
  'aberto',
  'em_tratamento',
  'resolvido',
  'descartado',
  'encerrado_automaticamente',
] as const;
export const ATTENTION_OPEN_STATUSES = ['aberto', 'em_tratamento'] as const;
export const ATTENTION_EVENT_KINDS = [
  'aberto',
  'atualizado',
  'assumido',
  'responsavel',
  'prazo',
  'comentario',
  'resolvido',
  'descartado',
  'reaberto',
  'encerrado_automaticamente',
] as const;

export const attentionPoints = contracts.table(
  'attention_points',
  {
    id: pk(),
    tenantId: tenantId(),
    origin: text().notNull(),
    /** Regra ou projeção (código fixo no worker) ou `ia_sugestao`. */
    ruleCode: text().notNull(),
    /** Assunto do ponto (ex.: `contrato:<id>`, `vencimentos:2027-03`): chave da deduplicação. */
    subjectKey: text().notNull(),
    entityType: text().notNull(),
    entityId: uuid(),
    contractId: uuid(),
    supplierId: uuid(),
    category: text().notNull(),
    level: text().notNull(),
    status: text().notNull().default('aberto'),
    title: text().notNull(),
    /** Critério da regra, em português (o que foi verificado). */
    criterion: text().notNull(),
    /** Ids e valores que sustentam o ponto (e, na projeção, período, fórmula e limitação). */
    evidence: jsonb()
      .notNull()
      .default(sql`'{}'::jsonb`),
    suggestion: text(),
    /** Sugestão da IA: confiança informada e trechos citados. */
    confidence: text(),
    sources: jsonb()
      .notNull()
      .default(sql`'[]'::jsonb`),
    analysisId: uuid(),
    responsibleMembershipId: uuid().references(() => memberships.id),
    dueOn: date({ mode: 'string' }),
    openedAt: tstz().defaultNow().notNull(),
    /** Último dia em que a rotina viu a condição. */
    lastSeenOn: date({ mode: 'string' }),
    closedAt: tstz(),
    createdBy: uuid(),
    updatedAt: tstz().defaultNow().notNull(),
  },
  (t) => [
    unique('attention_points_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'attention_points_contract_fk',
      columns: [t.tenantId, t.contractId],
      foreignColumns: [contractRecords.tenantId, contractRecords.id],
    }),
    foreignKey({
      name: 'attention_points_supplier_fk',
      columns: [t.tenantId, t.supplierId],
      foreignColumns: [suppliers.tenantId, suppliers.id],
    }),
    /** Um ponto aberto por regra e assunto. */
    uniqueIndex('attention_points_open_key')
      .on(t.tenantId, t.ruleCode, t.subjectKey)
      .where(sql`${t.status} in ('aberto', 'em_tratamento')`),
    index('attention_points_status_idx').on(t.tenantId, t.status, t.category, t.level),
    index('attention_points_contract_idx').on(t.tenantId, t.contractId),
    index('attention_points_subject_idx').on(t.tenantId, t.ruleCode, t.subjectKey, t.openedAt),
    check('attention_points_origin_check', sql`${t.origin} in (${oneOf(ATTENTION_ORIGINS)})`),
    check(
      'attention_points_category_check',
      sql`${t.category} in (${oneOf(ATTENTION_CATEGORIES)})`,
    ),
    check('attention_points_level_check', sql`${t.level} in (${oneOf(ATTENTION_LEVELS)})`),
    check('attention_points_status_check', sql`${t.status} in (${oneOf(ATTENTION_STATUSES)})`),
    check(
      'attention_points_closed_check',
      sql`(${t.status} in ('aberto', 'em_tratamento')) = (${t.closedAt} is null)`,
    ),
    check(
      'attention_points_confidence_check',
      sql`${t.confidence} is null or ${t.confidence} in ('alta', 'media', 'baixa')`,
    ),
    check('attention_points_ai_check', sql`(${t.origin} = 'ia') = (${t.analysisId} is not null)`),
  ],
);

/** Histórico do ponto (somente inserção). */
export const attentionPointEvents = contracts.table(
  'attention_point_events',
  {
    id: pk(),
    tenantId: tenantId(),
    pointId: uuid().notNull(),
    kind: text().notNull(),
    note: text(),
    data: jsonb()
      .notNull()
      .default(sql`'{}'::jsonb`),
    /** Nulo quando é a rotina diária. */
    userId: uuid(),
    createdAt: tstz().defaultNow().notNull(),
  },
  (t) => [
    foreignKey({
      name: 'attention_point_events_point_fk',
      columns: [t.tenantId, t.pointId],
      foreignColumns: [attentionPoints.tenantId, attentionPoints.id],
    }),
    index('attention_point_events_point_idx').on(t.pointId, t.createdAt),
    check('attention_point_events_kind_check', sql`${t.kind} in (${oneOf(ATTENTION_EVENT_KINDS)})`),
  ],
);
