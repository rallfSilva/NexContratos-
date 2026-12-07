import { sql } from 'drizzle-orm';
import { boolean, check, date, foreignKey, index, text, unique, uuid } from 'drizzle-orm/pg-core';
import { addressColumns, auditColumns, core, pk, softDelete, tstz } from './_columns.js';

/**
 * Cliente da NexMind (ex.: a Prefeitura). Isolamento por RLS em todas as tabelas
 * institucionais (ADR-002). Cada CNPJ contratante do cliente é uma `organization`.
 */
export const tenants = core.table(
  'tenants',
  {
    id: pk(),
    slug: text().notNull(),
    name: text().notNull(),
    billingCnpj: text(),
    sphere: text().notNull(),
    status: text().notNull().default('trial'),
    timezone: text().notNull().default('America/Sao_Paulo'),
    // Fase 14: dados comerciais e operacionais do cliente (os institucionais ficam em organizations).
    statusReason: text(),
    statusChangedAt: tstz(),
    contactName: text(),
    contactEmail: text(),
    contactPhone: text(),
    contractedOn: date({ mode: 'string' }),
    usageStartedOn: date({ mode: 'string' }),
    endedOn: date({ mode: 'string' }),
    implementationOwnerId: uuid(),
    notes: text(),
    /** Estrutura inicial do órgão (papéis, catálogos, admin convidado) criada pelo provisionamento. */
    bootstrappedAt: tstz(),
    ...auditColumns,
    terminatedAt: tstz(),
  },
  (t) => [
    unique('tenants_slug_key').on(t.slug),
    check('tenants_slug_format', sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    check(
      'tenants_sphere_check',
      sql`${t.sphere} in ('municipal', 'estadual', 'federal', 'estatal', 'consorcio')`,
    ),
    check(
      'tenants_status_check',
      sql`${t.status} in ('implementation', 'trial', 'active', 'suspended', 'terminated')`,
    ),
  ],
);

/** Entidade contratante com CNPJ próprio dentro do cliente (prefeitura, fundo, autarquia...). */
export const organizations = core.table(
  'organizations',
  {
    id: pk(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    parentOrganizationId: uuid(),
    name: text().notNull(),
    legalName: text().notNull(),
    cnpj: text().notNull(),
    kind: text().notNull(),
    legalRegime: text().notNull().default('lei_14133'),
    pncpUnitCode: text(),
    power: text(),
    ...addressColumns,
    city: text(),
    ibgeCode: text(),
    uf: text(),
    phone: text(),
    email: text(),
    legalRepresentative: text(),
    legalRepresentativeTitle: text(),
    status: text().notNull().default('active'),
    isPrimary: boolean().notNull().default(false),
    ...auditColumns,
    ...softDelete,
  },
  (t) => [
    unique('organizations_tenant_id_id_key').on(t.tenantId, t.id),
    unique('organizations_tenant_cnpj_key').on(t.tenantId, t.cnpj),
    foreignKey({
      name: 'organizations_parent_fk',
      columns: [t.tenantId, t.parentOrganizationId],
      foreignColumns: [t.tenantId, t.id],
    }),
    check('organizations_cnpj_format', sql`${t.cnpj} ~ '^[0-9A-Z]{12}[0-9]{2}$'`),
    check(
      'organizations_kind_check',
      sql`${t.kind} in ('administracao_direta', 'fundo', 'autarquia', 'fundacao', 'estatal', 'camara', 'consorcio')`,
    ),
    check('organizations_legal_regime_check', sql`${t.legalRegime} in ('lei_14133', 'lei_13303')`),
    check('organizations_uf_format', sql`${t.uf} is null or ${t.uf} ~ '^[A-Z]{2}$'`),
    check(
      'organizations_power_check',
      sql`${t.power} is null or ${t.power} in ('executivo', 'legislativo', 'judiciario', 'ministerio_publico', 'defensoria', 'tribunal_contas')`,
    ),
    check('organizations_status_check', sql`${t.status} in ('active', 'inactive')`),
    check(
      'organizations_postal_code_format',
      sql`${t.postalCode} is null or ${t.postalCode} ~ '^[0-9]{8}$'`,
    ),
    check('organizations_ibge_format', sql`${t.ibgeCode} is null or ${t.ibgeCode} ~ '^[0-9]{7}$'`),
    index('organizations_tenant_idx').on(t.tenantId),
  ],
);

/**
 * Unidades organizacionais (secretaria, departamento, coordenadoria, divisão, setor, unidade
 * administrativa), hierárquicas dentro da mesma entidade. Ciclos são barrados por trigger.
 */
export const organizationalUnits = core.table(
  'organizational_units',
  {
    id: pk(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    organizationId: uuid().notNull(),
    parentId: uuid(),
    kind: text().notNull().default('unidade_administrativa'),
    name: text().notNull(),
    acronym: text(),
    phone: text(),
    email: text(),
    status: text().notNull().default('active'),
    isManagingUnit: boolean().notNull().default(false),
    uasgCode: text(),
    siafiCode: text(),
    /** Código da unidade no PNCP (`codigoUnidade`); sem ele, vale o da entidade. */
    pncpUnitCode: text(),
    ...auditColumns,
    ...softDelete,
  },
  (t) => [
    unique('organizational_units_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'organizational_units_organization_fk',
      columns: [t.tenantId, t.organizationId],
      foreignColumns: [organizations.tenantId, organizations.id],
    }),
    foreignKey({
      name: 'organizational_units_parent_fk',
      columns: [t.tenantId, t.parentId],
      foreignColumns: [t.tenantId, t.id],
    }),
    check(
      'organizational_units_not_self_parent',
      sql`${t.parentId} is null or ${t.parentId} <> ${t.id}`,
    ),
    check(
      'organizational_units_kind_check',
      sql`${t.kind} in ('secretaria', 'departamento', 'coordenadoria', 'divisao', 'setor', 'unidade_administrativa')`,
    ),
    check('organizational_units_status_check', sql`${t.status} in ('active', 'archived')`),
    index('organizational_units_tenant_org_idx').on(t.tenantId, t.organizationId),
    index('organizational_units_tenant_parent_idx').on(t.tenantId, t.parentId),
  ],
);
