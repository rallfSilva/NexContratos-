import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  primaryKey,
  text,
  uuid,
} from 'drizzle-orm/pg-core';
import { auditColumns, core, pk, tstz } from './_columns.js';
import { tenants } from './tenancy.js';

/**
 * NexMind AI (fase 12): núcleo de uso e custo.
 *
 * A chave do provedor é da plataforma (variável de ambiente da API e do worker); o banco guarda
 * preço, câmbio, a configuração de cada órgão e uma linha por chamada ao provedor, sem o texto.
 */

export const AI_FEATURES = ['assistente', 'documentos', 'analise', 'minutas', 'sugestoes'] as const;

/** Preço de cada modelo por milhão de tokens (tabela da plataforma, sem órgão). */
export const aiModelPrices = core.table(
  'ai_model_prices',
  {
    id: pk(),
    provider: text().notNull(),
    model: text().notNull(),
    currency: text().notNull().default('USD'),
    inputPerMtok: numeric({ precision: 12, scale: 6 }).notNull(),
    outputPerMtok: numeric({ precision: 12, scale: 6 }).notNull(),
    cacheReadPerMtok: numeric({ precision: 12, scale: 6 }).notNull().default('0'),
    cacheWritePerMtok: numeric({ precision: 12, scale: 6 }).notNull().default('0'),
    validFrom: date({ mode: 'string' }).notNull(),
    notes: text(),
    createdAt: tstz().defaultNow().notNull(),
    createdBy: text(),
  },
  (t) => [
    index('ai_model_prices_lookup_idx').on(t.provider, t.model, t.validFrom),
    check('ai_model_prices_currency_check', sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check(
      'ai_model_prices_values_check',
      sql`${t.inputPerMtok} >= 0 and ${t.outputPerMtok} >= 0 and ${t.cacheReadPerMtok} >= 0
        and ${t.cacheWritePerMtok} >= 0`,
    ),
  ],
);

/** Câmbio para reais por data (o orçamento do órgão é em reais). */
export const aiExchangeRates = core.table(
  'ai_exchange_rates',
  {
    currency: text().notNull(),
    validFrom: date({ mode: 'string' }).notNull(),
    rateBrl: numeric({ precision: 12, scale: 6 }).notNull(),
    createdAt: tstz().defaultNow().notNull(),
    createdBy: text(),
  },
  (t) => [
    primaryKey({ columns: [t.currency, t.validFrom] }),
    check('ai_exchange_rates_rate_check', sql`${t.rateBrl} > 0`),
  ],
);

/**
 * Configuração do NexMind AI no órgão. O aceite do termo é obrigatório antes do primeiro envio.
 * `platform_blocked_*` só muda pelo papel da plataforma (desligamento de emergência).
 */
export const aiTenantSettings = core.table(
  'ai_tenant_settings',
  {
    tenantId: uuid()
      .primaryKey()
      .references(() => tenants.id),
    features: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    monthlyBudgetBrl: numeric({ precision: 12, scale: 2 }).notNull().default('0'),
    perUserMonthlyBrl: numeric({ precision: 12, scale: 2 }),
    perUserPerMinute: integer().notNull().default(10),
    allowRestricted: boolean().notNull().default(false),
    conversationRetentionDays: integer().notNull().default(90),
    termsVersion: text(),
    termsAcceptedBy: uuid(),
    termsAcceptedAt: tstz(),
    platformBlockedAt: tstz(),
    platformBlockedReason: text(),
    ...auditColumns,
  },
  (t) => [
    check(
      'ai_tenant_settings_features_check',
      sql`${t.features} <@ array[${sql.raw(AI_FEATURES.map((f) => `'${f}'`).join(', '))}]::text[]`,
    ),
    check(
      'ai_tenant_settings_limits_check',
      sql`${t.monthlyBudgetBrl} >= 0 and (${t.perUserMonthlyBrl} is null or ${t.perUserMonthlyBrl} >= 0)
        and ${t.perUserPerMinute} between 1 and 120`,
    ),
    check(
      'ai_tenant_settings_retention_check',
      sql`${t.conversationRetentionDays} between 0 and 365`,
    ),
    check(
      'ai_tenant_settings_terms_check',
      sql`(${t.termsAcceptedAt} is null) = (${t.termsVersion} is null)`,
    ),
  ],
);

export const AI_REQUEST_STATUSES = ['ok', 'erro', 'bloqueado'] as const;

/**
 * Uma linha por chamada ao provedor (ou por bloqueio antes dela), só inserção. Sem o texto da
 * pergunta nem da resposta: só o necessário para custo, cota e auditoria.
 */
export const aiRequests = core.table(
  'ai_requests',
  {
    id: pk(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    /** Pessoa que pediu; nulo para trabalho do worker (indexação). */
    userId: uuid(),
    feature: text().notNull(),
    operation: text().notNull(),
    provider: text(),
    model: text(),
    inputTokens: integer().notNull().default(0),
    outputTokens: integer().notNull().default(0),
    cacheReadTokens: integer().notNull().default(0),
    cacheWriteTokens: integer().notNull().default(0),
    costBrl: numeric({ precision: 14, scale: 6 }).notNull().default('0'),
    /** Sem preço cadastrado para o modelo: custo zero, marcado para revisão. */
    priceMissing: boolean().notNull().default(false),
    durationMs: integer(),
    status: text().notNull(),
    errorKind: text(),
    error: text(),
    /** Ids dos registros e fragmentos usados (rastreabilidade, sem conteúdo). */
    sources: jsonb()
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: tstz().defaultNow().notNull(),
  },
  (t) => [
    index('ai_requests_tenant_created_idx').on(t.tenantId, t.createdAt),
    index('ai_requests_user_created_idx').on(t.tenantId, t.userId, t.createdAt),
    check(
      'ai_requests_status_check',
      sql`${t.status} in (${sql.raw(AI_REQUEST_STATUSES.map((s) => `'${s}'`).join(', '))})`,
    ),
    check(
      'ai_requests_feature_check',
      sql`${t.feature} in (${sql.raw(AI_FEATURES.map((f) => `'${f}'`).join(', '))})`,
    ),
  ],
);
