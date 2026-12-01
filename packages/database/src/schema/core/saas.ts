import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  integer,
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
    isActive: boolean().notNull().default(true),
  },
  (t) => [unique('plans_code_key').on(t.code)],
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
    ...auditColumns,
  },
  (t) => [
    unique('subscriptions_tenant_id_id_key').on(t.tenantId, t.id),
    check(
      'subscriptions_status_check',
      sql`${t.status} in ('trial', 'active', 'past_due', 'cancelled')`,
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
