import { sql } from 'drizzle-orm';
import {
  check,
  boolean,
  date,
  foreignKey,
  index,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { auditColumns, pk, tstz } from '../core/_columns.js';
import { tenants } from '../core/tenancy.js';
import { files } from '../core/platform.js';
import { contractRecords, contracts, supplierContacts, suppliers } from './index.js';
import { occurrenceCommunications } from './inspection.js';

/**
 * Portal do Contratado (fase 13, entrega 1): identidade externa e concessões por contrato.
 *
 * A pessoa externa NUNCA é `core.users`/`core.memberships`. Cada conta é de um órgão e ligada a
 * um contato de fornecedor (`supplier_contacts`). O acesso a um contrato só existe por concessão
 * explícita (`portal_contract_grants`); ser representante do fornecedor não dá acesso a nada.
 */

const tenantId = () =>
  uuid()
    .notNull()
    .references(() => tenants.id);

const oneOf = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

export const PORTAL_ACCOUNT_STATUSES = ['invited', 'active', 'suspended', 'revoked'] as const;
export const PORTAL_GRANT_PROFILES = ['consulta', 'atuacao'] as const;

export const portalAccounts = contracts.table(
  'portal_accounts',
  {
    id: pk(),
    tenantId: tenantId(),
    supplierId: uuid().notNull(),
    contactId: uuid().notNull(),
    /** E-mail do convite (minúsculas). A conta do Keycloak é encontrada ou criada por ele. */
    email: text().notNull(),
    fullName: text().notNull(),
    /** `sub` do Keycloak, gravado no convite. */
    keycloakSubject: text().notNull(),
    status: text().notNull().default('invited'),
    statusReason: text(),
    invitedAt: tstz().defaultNow().notNull(),
    activatedAt: tstz(),
    suspendedAt: tstz(),
    revokedAt: tstz(),
    lastAccessAt: tstz(),
    ...auditColumns,
  },
  (t) => [
    unique('portal_accounts_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'portal_accounts_supplier_fk',
      columns: [t.tenantId, t.supplierId],
      foreignColumns: [suppliers.tenantId, suppliers.id],
    }),
    foreignKey({
      name: 'portal_accounts_contact_fk',
      columns: [t.tenantId, t.contactId],
      foreignColumns: [supplierContacts.tenantId, supplierContacts.id],
    }),
    // Uma conta viva por pessoa (sub) e por contato em cada órgão; a revogada fica no histórico.
    uniqueIndex('portal_accounts_subject_key')
      .on(t.tenantId, t.keycloakSubject)
      .where(sql`${t.status} <> 'revoked'`),
    uniqueIndex('portal_accounts_contact_key')
      .on(t.tenantId, t.contactId)
      .where(sql`${t.status} <> 'revoked'`),
    index('portal_accounts_subject_idx').on(t.keycloakSubject),
    index('portal_accounts_supplier_idx').on(t.tenantId, t.supplierId),
    check('portal_accounts_status_check', sql`${t.status} in (${oneOf(PORTAL_ACCOUNT_STATUSES)})`),
    check(
      'portal_accounts_email_check',
      sql`${t.email} = lower(${t.email}) and ${t.email} like '%@%'`,
    ),
    check(
      'portal_accounts_revoked_check',
      sql`(${t.status} = 'revoked') = (${t.revokedAt} is not null)`,
    ),
  ],
);

export const portalContractGrants = contracts.table(
  'portal_contract_grants',
  {
    id: pk(),
    tenantId: tenantId(),
    accountId: uuid().notNull(),
    contractId: uuid().notNull(),
    profile: text().notNull(),
    validFrom: date({ mode: 'string' })
      .notNull()
      .default(sql`current_date`),
    validUntil: date({ mode: 'string' }),
    reason: text().notNull(),
    grantedBy: uuid().notNull(),
    grantedAt: tstz().defaultNow().notNull(),
    revokedBy: uuid(),
    revokedAt: tstz(),
    revokeReason: text(),
    ...auditColumns,
  },
  (t) => [
    unique('portal_contract_grants_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'portal_contract_grants_account_fk',
      columns: [t.tenantId, t.accountId],
      foreignColumns: [portalAccounts.tenantId, portalAccounts.id],
    }),
    foreignKey({
      name: 'portal_contract_grants_contract_fk',
      columns: [t.tenantId, t.contractId],
      foreignColumns: [contractRecords.tenantId, contractRecords.id],
    }),
    uniqueIndex('portal_contract_grants_active_key')
      .on(t.tenantId, t.accountId, t.contractId)
      .where(sql`${t.revokedAt} is null`),
    index('portal_contract_grants_contract_idx').on(t.tenantId, t.contractId),
    check(
      'portal_contract_grants_profile_check',
      sql`${t.profile} in (${oneOf(PORTAL_GRANT_PROFILES)})`,
    ),
    check(
      'portal_contract_grants_period_check',
      sql`${t.validUntil} is null or ${t.validUntil} >= ${t.validFrom}`,
    ),
    check('portal_contract_grants_reason_check', sql`length(btrim(${t.reason})) >= 5`),
    check(
      'portal_contract_grants_revoked_check',
      sql`(${t.revokedAt} is null) = (${t.revokedBy} is null)
        and (${t.revokedAt} is null or length(btrim(coalesce(${t.revokeReason}, ''))) >= 5)`,
    ),
  ],
);

/** O que o servidor pode disponibilizar à contratada (fase 13, entrega 2). */
export const PORTAL_SHARE_RESOURCES = [
  'document',
  'occurrence',
  'measurement',
  'instrument',
] as const;

/**
 * "Disponibilizar à contratada": nada além dos dados básicos do contrato aparece no portal sem
 * esta marcação explícita (quem, quando). Desfazer guarda quem, quando e o motivo; o registro não
 * volta a valer, uma nova disponibilização cria outra linha.
 */
export const portalShares = contracts.table(
  'portal_shares',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    resourceType: text().notNull(),
    resourceId: uuid().notNull(),
    sharedBy: uuid().notNull(),
    sharedAt: tstz().defaultNow().notNull(),
    revokedBy: uuid(),
    revokedAt: tstz(),
    revokeReason: text(),
    ...auditColumns,
  },
  (t) => [
    unique('portal_shares_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'portal_shares_contract_fk',
      columns: [t.tenantId, t.contractId],
      foreignColumns: [contractRecords.tenantId, contractRecords.id],
    }),
    uniqueIndex('portal_shares_active_key')
      .on(t.tenantId, t.resourceType, t.resourceId)
      .where(sql`${t.revokedAt} is null`),
    index('portal_shares_contract_idx').on(t.tenantId, t.contractId, t.resourceType),
    check(
      'portal_shares_resource_check',
      sql`${t.resourceType} in (${oneOf(PORTAL_SHARE_RESOURCES)})`,
    ),
    check(
      'portal_shares_revoked_check',
      sql`(${t.revokedAt} is null) = (${t.revokedBy} is null)
        and (${t.revokedAt} is null or length(btrim(coalesce(${t.revokeReason}, ''))) >= 5)`,
    ),
  ],
);

/**
 * Anexos enviados pela contratada no portal (fase 13, entrega 3): resposta a uma comunicação ou
 * manifestação espontânea. Só inclusão; o arquivo passa pelo antivírus antes de ser liberado.
 */
export const portalCommunicationAttachments = contracts.table(
  'portal_communication_attachments',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    communicationId: uuid().notNull(),
    fileId: uuid().notNull(),
    accountId: uuid().notNull(),
    ...auditColumns,
  },
  (t) => [
    unique('portal_communication_attachments_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'portal_communication_attachments_contract_fk',
      columns: [t.tenantId, t.contractId],
      foreignColumns: [contractRecords.tenantId, contractRecords.id],
    }),
    foreignKey({
      name: 'portal_communication_attachments_communication_fk',
      columns: [t.tenantId, t.communicationId],
      foreignColumns: [occurrenceCommunications.tenantId, occurrenceCommunications.id],
    }),
    foreignKey({
      name: 'portal_communication_attachments_file_fk',
      columns: [t.tenantId, t.fileId],
      foreignColumns: [files.tenantId, files.id],
    }),
    foreignKey({
      name: 'portal_communication_attachments_account_fk',
      columns: [t.tenantId, t.accountId],
      foreignColumns: [portalAccounts.tenantId, portalAccounts.id],
    }),
    index('portal_communication_attachments_communication_idx').on(t.tenantId, t.communicationId),
  ],
);

/** Categorias dos avisos à contratada (fase 13, entrega 6). */
export const PORTAL_NOTIFICATION_CATEGORIES = [
  'comunicacao',
  'solicitacao',
  'prazo',
  'documento',
  'medicao',
  'obrigacao',
  'acesso',
] as const;

/**
 * Avisos à contratada no portal (fase 13, entrega 6). A pessoa externa não é `core.users`, por
 * isso a tabela é própria. `dedupe_key` evita aviso repetido do mesmo fato para a mesma conta.
 * O aviso leva só título e link; o conteúdo fica no portal.
 */
export const portalNotifications = contracts.table(
  'portal_notifications',
  {
    id: pk(),
    tenantId: tenantId(),
    accountId: uuid().notNull(),
    contractId: uuid(),
    category: text().notNull(),
    title: text().notNull(),
    href: text().notNull(),
    dedupeKey: text().notNull(),
    emailed: boolean().notNull().default(false),
    readAt: tstz(),
    createdAt: tstz().defaultNow().notNull(),
  },
  (t) => [
    foreignKey({
      name: 'portal_notifications_account_fk',
      columns: [t.tenantId, t.accountId],
      foreignColumns: [portalAccounts.tenantId, portalAccounts.id],
    }),
    foreignKey({
      name: 'portal_notifications_contract_fk',
      columns: [t.tenantId, t.contractId],
      foreignColumns: [contractRecords.tenantId, contractRecords.id],
    }),
    uniqueIndex('portal_notifications_once_key').on(t.tenantId, t.accountId, t.dedupeKey),
    index('portal_notifications_unread_idx').on(t.tenantId, t.accountId, t.readAt),
    check(
      'portal_notifications_category_check',
      sql`${t.category} in (${oneOf(PORTAL_NOTIFICATION_CATEGORIES)})`,
    ),
    check(
      'portal_notifications_href_check',
      sql`${t.href} like '/%' and ${t.href} not like '//%' and length(${t.href}) <= 300`,
    ),
    check('portal_notifications_title_check', sql`length(btrim(${t.title})) between 3 and 200`),
  ],
);
