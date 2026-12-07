import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  integer,
  jsonb,
  primaryKey,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { auditColumns, core, pk, tstz } from './_columns.js';
import { tenants } from './tenancy.js';

// ---------------------------------------------------------------------------
// Catálogos globais (sem tenant_id): escrita só pelo papel de plataforma.
// ---------------------------------------------------------------------------

/** Produtos da suíte: contracts, planning, bidding, warehouse. */
export const products = core.table(
  'products',
  {
    id: pk(),
    code: text().notNull(),
    name: text().notNull(),
    isActive: boolean().notNull().default(true),
  },
  (t) => [unique('products_code_key').on(t.code)],
);

/** Módulos vendáveis de cada produto (ex.: contracts.inspection). */
export const productModules = core.table(
  'product_modules',
  {
    id: pk(),
    productId: uuid()
      .notNull()
      .references(() => products.id),
    code: text().notNull(),
    name: text().notNull(),
    isPremium: boolean().notNull().default(false),
  },
  (t) => [
    unique('product_modules_code_key').on(t.code),
    check('product_modules_code_format', sql`${t.code} ~ '^[a-z]+\\.[a-z_]+$'`),
  ],
);

export const plans = core.table(
  'plans',
  {
    id: pk(),
    code: text().notNull(),
    name: text().notNull(),
    description: text(),
    maxUsers: integer(),
    maxStorageBytes: bigint({ mode: 'number' }),
    /** Preço de referência em centavos (visível só com platform:prices:read). */
    priceCents: bigint({ mode: 'number' }),
    billingPeriod: text().notNull().default('mensal'),
    trialDays: integer().notNull().default(30),
    /** Teto mensal de gasto com o NexMind AI, em centavos. Nulo: sem teto pelo plano. */
    aiMonthlyLimitCents: bigint({ mode: 'number' }),
    isActive: boolean().notNull().default(true),
    updatedAt: tstz().defaultNow().notNull(),
  },
  (t) => [
    unique('plans_code_key').on(t.code),
    check('plans_billing_period_check', sql`${t.billingPeriod} in ('mensal', 'anual', 'outra')`),
    check(
      'plans_values_check',
      sql`(${t.priceCents} is null or ${t.priceCents} >= 0) and ${t.trialDays} between 0 and 365
        and (${t.aiMonthlyLimitCents} is null or ${t.aiMonthlyLimitCents} >= 0)
        and (${t.maxUsers} is null or ${t.maxUsers} > 0)
        and (${t.maxStorageBytes} is null or ${t.maxStorageBytes} > 0)`,
    ),
  ],
);

export const planModules = core.table(
  'plan_modules',
  {
    planId: uuid()
      .notNull()
      .references(() => plans.id),
    productModuleId: uuid()
      .notNull()
      .references(() => productModules.id),
  },
  (t) => [primaryKey({ columns: [t.planId, t.productModuleId] })],
);

// ---------------------------------------------------------------------------
// Dados SaaS por cliente (com tenant_id e RLS).
// ---------------------------------------------------------------------------

/**
 * Assinatura: espelho, no painel, do contrato que o órgão firmou com a NexMind (pregão,
 * dispensa, inexigibilidade ou adesão a ata). Não há cobrança automática.
 */
export const subscriptions = core.table(
  'subscriptions',
  {
    id: pk(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    planId: uuid()
      .notNull()
      .references(() => plans.id),
    status: text().notNull().default('active'),
    startsOn: date({ mode: 'string' }).notNull(),
    endsOn: date({ mode: 'string' }),
    statusReason: text(),
    procurementModality: text(),
    processNumber: text(),
    contractNumber: text(),
    pncpUrl: text(),
    signedOn: date({ mode: 'string' }),
    contractValueCents: bigint({ mode: 'number' }),
    monthlyValueCents: bigint({ mode: 'number' }),
    paymentTermDays: integer().notNull().default(30),
    notes: text(),
    /** Retrato dos termos do plano na contratação (limites e módulos). */
    terms: jsonb()
      .notNull()
      .default(sql`'{}'::jsonb`),
    ...auditColumns,
  },
  (t) => [
    unique('subscriptions_tenant_id_id_key').on(t.tenantId, t.id),
    check(
      'subscriptions_status_check',
      sql`${t.status} in ('trial', 'active', 'irregular', 'suspended', 'cancelled', 'ended')`,
    ),
    check(
      'subscriptions_modality_check',
      sql`${t.procurementModality} is null or ${t.procurementModality} in
        ('pregao_eletronico', 'dispensa', 'inexigibilidade', 'adesao_ata', 'outra')`,
    ),
    check(
      'subscriptions_values_check',
      sql`(${t.contractValueCents} is null or ${t.contractValueCents} >= 0)
        and (${t.monthlyValueCents} is null or ${t.monthlyValueCents} >= 0)
        and ${t.paymentTermDays} between 1 and 180
        and (${t.endsOn} is null or ${t.endsOn} >= ${t.startsOn})`,
    ),
  ],
);

/** Histórico da assinatura (criação, aditivos, troca de plano, situação). Só inserção. */
export const subscriptionEvents = core.table(
  'subscription_events',
  {
    id: pk(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    subscriptionId: uuid()
      .notNull()
      .references(() => subscriptions.id),
    kind: text().notNull(),
    termNumber: text(),
    amendmentKind: text(),
    effectiveOn: date({ mode: 'string' }),
    endsOn: date({ mode: 'string' }),
    contractValueCents: bigint({ mode: 'number' }),
    monthlyValueCents: bigint({ mode: 'number' }),
    details: jsonb()
      .notNull()
      .default(sql`'{}'::jsonb`),
    reason: text(),
    /** Nulo quando o evento é da rotina automática. */
    platformUserId: uuid(),
    createdAt: tstz().defaultNow().notNull(),
  },
  (t) => [
    check(
      'subscription_events_kind_check',
      sql`${t.kind} in ('created', 'amendment', 'plan_changed', 'terms_applied', 'status_changed')`,
    ),
    check(
      'subscription_events_amendment_check',
      sql`(${t.kind} = 'amendment') = (${t.amendmentKind} is not null)
        and (${t.amendmentKind} is null or ${t.amendmentKind} in
          ('prorrogacao', 'reajuste', 'acrescimo', 'supressao', 'outro'))`,
    ),
  ],
);

/**
 * Notas fiscais emitidas pela NexMind e pagamentos informados pela equipe (registro manual).
 * Situação calculada: paga (paid_on), em atraso (due_on vencido) ou emitida.
 */
export const subscriptionInvoices = core.table(
  'subscription_invoices',
  {
    id: pk(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    subscriptionId: uuid()
      .notNull()
      .references(() => subscriptions.id),
    invoiceNumber: text().notNull(),
    competence: date({ mode: 'string' }).notNull(),
    amountCents: bigint({ mode: 'number' }).notNull(),
    issuedOn: date({ mode: 'string' }).notNull(),
    dueOn: date({ mode: 'string' }).notNull(),
    commitmentNumber: text(),
    paidOn: date({ mode: 'string' }),
    notes: text(),
    ...auditColumns,
  },
  (t) => [
    unique('subscription_invoices_number_key').on(t.subscriptionId, t.invoiceNumber),
    check(
      'subscription_invoices_values_check',
      sql`${t.amountCents} > 0 and ${t.dueOn} >= ${t.issuedOn}
        and (${t.paidOn} is null or ${t.paidOn} >= ${t.issuedOn})`,
    ),
  ],
);

export const tenantProducts = core.table(
  'tenant_products',
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    productId: uuid()
      .notNull()
      .references(() => products.id),
    status: text().notNull().default('active'),
    ...auditColumns,
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.productId] }),
    check('tenant_products_status_check', sql`${t.status} in ('active', 'suspended')`),
  ],
);

/** Módulos ativos por cliente: origem no plano, contratação avulsa ou teste. */
export const tenantModules = core.table(
  'tenant_modules',
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    productModuleId: uuid()
      .notNull()
      .references(() => productModules.id),
    source: text().notNull().default('plan'),
    enabled: boolean().notNull().default(true),
    validUntil: date({ mode: 'string' }),
    ...auditColumns,
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.productModuleId] }),
    check('tenant_modules_source_check', sql`${t.source} in ('plan', 'addon', 'trial')`),
  ],
);

export const tenantLimits = core.table(
  'tenant_limits',
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    limitCode: text().notNull(),
    limitValue: bigint({ mode: 'number' }).notNull(),
    ...auditColumns,
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.limitCode] })],
);

export const usageCounters = core.table(
  'usage_counters',
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    counterCode: text().notNull(),
    period: date({ mode: 'string' }).notNull(),
    value: bigint({ mode: 'number' }).notNull().default(0),
    updatedAt: tstz().defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.counterCode, t.period] })],
);
