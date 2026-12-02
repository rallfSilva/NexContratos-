import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  primaryKey,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { auditColumns, core, pk, tstz } from './_columns.js';
import { organizationalUnits, organizations, tenants } from './tenancy.js';

/**
 * Identidade global (vinculada ao `sub` do Keycloak). Não tem tenant_id: o vínculo
 * com cada cliente fica em `memberships`. Ver ADR-003.
 */
export const users = core.table(
  'users',
  {
    id: pk(),
    keycloakSubject: text(),
    email: text().notNull(),
    fullName: text().notNull(),
    cpfEncrypted: text(),
    cpfHash: text(),
    phone: text(),
    status: text().notNull().default('active'),
    createdAt: tstz().defaultNow().notNull(),
    updatedAt: tstz().defaultNow().notNull(),
  },
  (t) => [
    unique('users_keycloak_subject_key').on(t.keycloakSubject),
    unique('users_cpf_hash_key').on(t.cpfHash),
    uniqueIndex('users_email_lower_key').on(sql`lower(${t.email})`),
    check('users_status_check', sql`${t.status} in ('active', 'blocked')`),
  ],
);

/** Vínculo de um usuário com um cliente (tenant). */
export const memberships = core.table(
  'memberships',
  {
    id: pk(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    userId: uuid()
      .notNull()
      .references(() => users.id),
    jobTitle: text(),
    registrationNumber: text(),
    /** Unidade de lotação do servidor. */
    organizationalUnitId: uuid(),
    status: text().notNull().default('invited'),
    invitedAt: tstz(),
    activatedAt: tstz(),
    validFrom: date({ mode: 'string' }),
    validUntil: date({ mode: 'string' }),
    ...auditColumns,
  },
  (t) => [
    unique('memberships_tenant_id_id_key').on(t.tenantId, t.id),
    unique('memberships_tenant_user_key').on(t.tenantId, t.userId),
    foreignKey({
      name: 'memberships_unit_fk',
      columns: [t.tenantId, t.organizationalUnitId],
      foreignColumns: [organizationalUnits.tenantId, organizationalUnits.id],
    }),
    uniqueIndex('memberships_tenant_registration_key')
      .on(t.tenantId, t.registrationNumber)
      .where(sql`${t.registrationNumber} is not null`),
    check(
      'memberships_status_check',
      sql`${t.status} in ('invited', 'active', 'suspended', 'revoked')`,
    ),
    check(
      'memberships_validity_check',
      sql`${t.validUntil} is null or ${t.validFrom} is null or ${t.validUntil} >= ${t.validFrom}`,
    ),
    index('memberships_user_idx').on(t.userId),
  ],
);

/** Catálogo global de permissões no formato modulo:recurso:acao. */
export const permissions = core.table(
  'permissions',
  {
    id: pk(),
    code: text().notNull(),
    moduleCode: text().notNull(),
    description: text().notNull(),
    requiresReason: boolean().notNull().default(false),
  },
  (t) => [
    unique('permissions_code_key').on(t.code),
    check('permissions_code_format', sql`${t.code} ~ '^[a-z_]+:[a-z_]+:[a-z_]+$'`),
  ],
);

/** Perfis por cliente. Os perfis padrão são copiados para cada cliente novo. */
export const roles = core.table(
  'roles',
  {
    id: pk(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    code: text().notNull(),
    name: text().notNull(),
    description: text(),
    isSystem: boolean().notNull().default(false),
    archivedAt: tstz(),
    ...auditColumns,
  },
  (t) => [
    unique('roles_tenant_id_id_key').on(t.tenantId, t.id),
    unique('roles_tenant_code_key').on(t.tenantId, t.code),
    check('roles_code_format', sql`${t.code} ~ '^[a-z][a-z0-9_]*$'`),
  ],
);

export const rolePermissions = core.table(
  'role_permissions',
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    roleId: uuid().notNull(),
    permissionId: uuid()
      .notNull()
      .references(() => permissions.id),
    createdAt: tstz().defaultNow().notNull(),
    createdBy: uuid(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.roleId, t.permissionId] }),
    foreignKey({
      name: 'role_permissions_role_fk',
      columns: [t.tenantId, t.roleId],
      foreignColumns: [roles.tenantId, roles.id],
    }).onDelete('cascade'),
  ],
);

/** Atribuição de perfil, com escopo opcional por entidade (CNPJ) e por unidade. */
export const userRoles = core.table(
  'user_roles',
  {
    id: pk(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    membershipId: uuid().notNull(),
    roleId: uuid().notNull(),
    organizationId: uuid(),
    organizationalUnitId: uuid(),
    includeSubunits: boolean().notNull().default(true),
    validFrom: date({ mode: 'string' }),
    validUntil: date({ mode: 'string' }),
    ...auditColumns,
  },
  (t) => [
    unique('user_roles_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'user_roles_membership_fk',
      columns: [t.tenantId, t.membershipId],
      foreignColumns: [memberships.tenantId, memberships.id],
    }),
    foreignKey({
      name: 'user_roles_role_fk',
      columns: [t.tenantId, t.roleId],
      foreignColumns: [roles.tenantId, roles.id],
    }),
    foreignKey({
      name: 'user_roles_organization_fk',
      columns: [t.tenantId, t.organizationId],
      foreignColumns: [organizations.tenantId, organizations.id],
    }),
    foreignKey({
      name: 'user_roles_unit_fk',
      columns: [t.tenantId, t.organizationalUnitId],
      foreignColumns: [organizationalUnits.tenantId, organizationalUnits.id],
    }),
    index('user_roles_membership_idx').on(t.tenantId, t.membershipId),
  ],
);

/** Regras de segregação de funções, configuráveis por cliente. */
export const sodRules = core.table(
  'sod_rules',
  {
    id: pk(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    code: text().notNull(),
    firstPermission: text(),
    secondPermission: text().notNull(),
    mode: text().notNull().default('block'),
    enabled: boolean().notNull().default(true),
    ...auditColumns,
  },
  (t) => [
    unique('sod_rules_tenant_id_id_key').on(t.tenantId, t.id),
    unique('sod_rules_tenant_code_key').on(t.tenantId, t.code),
    check('sod_rules_mode_check', sql`${t.mode} in ('block', 'warn')`),
  ],
);
