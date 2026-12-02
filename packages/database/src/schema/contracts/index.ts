import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  numeric,
  pgSchema,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { addressColumns, auditColumns, pk, softDelete, tstz } from '../core/_columns.js';
import { files } from '../core/platform.js';
import { memberships } from '../core/identity.js';
import { organizationalUnits, organizations, tenants } from '../core/tenancy.js';

/** Schema do NexContratos (fase 02B: fornecedores, contratos, itens e designações). */
export const contracts = pgSchema('contracts');

const tenantId = () =>
  uuid()
    .notNull()
    .references(() => tenants.id);

/** Fornecedor (pessoa jurídica ou física) cadastrado pelo órgão. */
export const suppliers = contracts.table(
  'suppliers',
  {
    id: pk(),
    tenantId: tenantId(),
    personType: text().notNull(),
    document: text().notNull(),
    name: text().notNull(),
    tradeName: text(),
    stateRegistration: text(),
    municipalRegistration: text(),
    email: text(),
    phone: text(),
    ...addressColumns,
    city: text(),
    ibgeCode: text(),
    uf: text(),
    status: text().notNull().default('active'),
    notes: text(),
    ...auditColumns,
    ...softDelete,
  },
  (t) => [
    unique('suppliers_tenant_id_id_key').on(t.tenantId, t.id),
    uniqueIndex('suppliers_tenant_document_key')
      .on(t.tenantId, t.document)
      .where(sql`${t.deletedAt} is null`),
    check('suppliers_person_type_check', sql`${t.personType} in ('pj', 'pf')`),
    check(
      'suppliers_document_format',
      sql`(${t.personType} = 'pj' and ${t.document} ~ '^[0-9A-Z]{12}[0-9]{2}$')
        or (${t.personType} = 'pf' and ${t.document} ~ '^[0-9]{11}$')`,
    ),
    check('suppliers_status_check', sql`${t.status} in ('active', 'inactive')`),
    check('suppliers_uf_format', sql`${t.uf} is null or ${t.uf} ~ '^[A-Z]{2}$'`),
    check(
      'suppliers_postal_code_format',
      sql`${t.postalCode} is null or ${t.postalCode} ~ '^[0-9]{8}$'`,
    ),
    check('suppliers_ibge_format', sql`${t.ibgeCode} is null or ${t.ibgeCode} ~ '^[0-9]{7}$'`),
    index('suppliers_tenant_idx').on(t.tenantId),
  ],
);

const supplierFk = (name: string, t: { tenantId: AnyPgColumn; supplierId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.tenantId, t.supplierId],
    foreignColumns: [suppliers.tenantId, suppliers.id],
  });

/** Representantes e contatos do fornecedor. */
export const supplierContacts = contracts.table(
  'supplier_contacts',
  {
    id: pk(),
    tenantId: tenantId(),
    supplierId: uuid().notNull(),
    kind: text().notNull(),
    name: text().notNull(),
    jobTitle: text(),
    email: text(),
    phone: text(),
    notes: text(),
    ...auditColumns,
    ...softDelete,
  },
  (t) => [
    unique('supplier_contacts_tenant_id_id_key').on(t.tenantId, t.id),
    supplierFk('supplier_contacts_supplier_fk', t),
    check(
      'supplier_contacts_kind_check',
      sql`${t.kind} in ('representante_legal', 'procurador', 'preposto', 'comercial', 'tecnico', 'financeiro', 'outro')`,
    ),
    index('supplier_contacts_supplier_idx').on(t.tenantId, t.supplierId),
  ],
);

/**
 * Dados bancários do fornecedor. Agência e conta ficam cifradas pela API (AES-256-GCM);
 * no banco só fica o texto cifrado e os 4 últimos dígitos, para exibição mascarada.
 */
export const supplierBankAccounts = contracts.table(
  'supplier_bank_accounts',
  {
    id: pk(),
    tenantId: tenantId(),
    supplierId: uuid().notNull(),
    bankCode: text().notNull(),
    bankName: text(),
    accountType: text().notNull(),
    branchEncrypted: text().notNull(),
    accountEncrypted: text().notNull(),
    accountLast4: text().notNull(),
    pixKeyEncrypted: text(),
    isPrimary: boolean().notNull().default(false),
    ...auditColumns,
    ...softDelete,
  },
  (t) => [
    unique('supplier_bank_accounts_tenant_id_id_key').on(t.tenantId, t.id),
    supplierFk('supplier_bank_accounts_supplier_fk', t),
    check('supplier_bank_accounts_bank_code_format', sql`${t.bankCode} ~ '^[0-9]{3}$'`),
    check(
      'supplier_bank_accounts_type_check',
      sql`${t.accountType} in ('corrente', 'poupanca', 'pagamento')`,
    ),
    check('supplier_bank_accounts_last4_format', sql`${t.accountLast4} ~ '^[0-9A-Za-z]{1,4}$'`),
    uniqueIndex('supplier_bank_accounts_primary_key')
      .on(t.tenantId, t.supplierId)
      .where(sql`${t.isPrimary} and ${t.deletedAt} is null`),
  ],
);

/**
 * Documentos e certidões do fornecedor. A situação (vigente, a vencer, vencida) é calculada
 * pela validade na consulta; `status` só marca se o documento foi substituído por outro.
 */
export const supplierDocuments = contracts.table(
  'supplier_documents',
  {
    id: pk(),
    tenantId: tenantId(),
    supplierId: uuid().notNull(),
    kind: text().notNull(),
    description: text(),
    number: text(),
    issuer: text(),
    issuedOn: date({ mode: 'string' }),
    validUntil: date({ mode: 'string' }),
    fileId: uuid(),
    status: text().notNull().default('current'),
    notes: text(),
    ...auditColumns,
    ...softDelete,
  },
  (t) => [
    unique('supplier_documents_tenant_id_id_key').on(t.tenantId, t.id),
    supplierFk('supplier_documents_supplier_fk', t),
    foreignKey({
      name: 'supplier_documents_file_fk',
      columns: [t.tenantId, t.fileId],
      foreignColumns: [files.tenantId, files.id],
    }),
    check(
      'supplier_documents_kind_check',
      sql`${t.kind} in ('cnd_federal', 'cnd_estadual', 'cnd_municipal', 'cndt', 'crf_fgts', 'contrato_social', 'procuracao', 'representacao', 'outro')`,
    ),
    check('supplier_documents_status_check', sql`${t.status} in ('current', 'superseded')`),
    check(
      'supplier_documents_period_check',
      sql`${t.validUntil} is null or ${t.issuedOn} is null or ${t.validUntil} >= ${t.issuedOn}`,
    ),
    index('supplier_documents_supplier_idx').on(t.tenantId, t.supplierId),
    index('supplier_documents_valid_until_idx').on(t.tenantId, t.validUntil),
  ],
);

/** Contrato administrativo (Lei 14.133/2021 ou 13.303/2016), da entidade contratante (CNPJ). */
export const contractRecords = contracts.table(
  'contracts',
  {
    id: pk(),
    tenantId: tenantId(),
    organizationId: uuid().notNull(),
    managingUnitId: uuid(),
    supplierId: uuid().notNull(),
    number: text().notNull(),
    processNumber: text(),
    object: text().notNull(),
    kind: text().notNull(),
    modality: text().notNull(),
    status: text().notNull().default('draft'),
    signedOn: date({ mode: 'string' }),
    startsOn: date({ mode: 'string' }).notNull(),
    endsOn: date({ mode: 'string' }).notNull(),
    globalValue: numeric({ precision: 18, scale: 2 }).notNull(),
    notes: text(),
    statusReason: text(),
    approvedBy: uuid(),
    approvedAt: tstz(),
    ...auditColumns,
    ...softDelete,
  },
  (t) => [
    unique('contracts_tenant_id_id_key').on(t.tenantId, t.id),
    uniqueIndex('contracts_tenant_org_number_key')
      .on(t.tenantId, t.organizationId, t.number)
      .where(sql`${t.deletedAt} is null`),
    foreignKey({
      name: 'contracts_organization_fk',
      columns: [t.tenantId, t.organizationId],
      foreignColumns: [organizations.tenantId, organizations.id],
    }),
    foreignKey({
      name: 'contracts_managing_unit_fk',
      columns: [t.tenantId, t.managingUnitId],
      foreignColumns: [organizationalUnits.tenantId, organizationalUnits.id],
    }),
    foreignKey({
      name: 'contracts_supplier_fk',
      columns: [t.tenantId, t.supplierId],
      foreignColumns: [suppliers.tenantId, suppliers.id],
    }),
    check(
      'contracts_kind_check',
      sql`${t.kind} in ('compra', 'servico', 'servico_continuo', 'servico_engenharia', 'obra', 'locacao', 'outro')`,
    ),
    check(
      'contracts_modality_check',
      sql`${t.modality} in ('pregao', 'concorrencia', 'concurso', 'leilao', 'dialogo_competitivo', 'dispensa', 'inexigibilidade', 'adesao_ata', 'outro')`,
    ),
    check(
      'contracts_status_check',
      sql`${t.status} in ('draft', 'active', 'suspended', 'closed', 'terminated', 'cancelled')`,
    ),
    check('contracts_period_check', sql`${t.endsOn} >= ${t.startsOn}`),
    check('contracts_global_value_check', sql`${t.globalValue} >= 0`),
    index('contracts_tenant_status_idx').on(t.tenantId, t.status),
    index('contracts_tenant_ends_on_idx').on(t.tenantId, t.endsOn),
    index('contracts_supplier_idx').on(t.tenantId, t.supplierId),
  ],
);

/** Itens do contrato (quantidade × preço unitário). */
export const contractItems = contracts.table(
  'contract_items',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    position: integer().notNull(),
    description: text().notNull(),
    unit: text().notNull(),
    quantity: numeric({ precision: 18, scale: 4 }).notNull(),
    unitPrice: numeric({ precision: 18, scale: 4 }).notNull(),
    ...auditColumns,
  },
  (t) => [
    unique('contract_items_tenant_id_id_key').on(t.tenantId, t.id),
    unique('contract_items_contract_position_key').on(t.contractId, t.position),
    foreignKey({
      name: 'contract_items_contract_fk',
      columns: [t.tenantId, t.contractId],
      foreignColumns: [contractRecords.tenantId, contractRecords.id],
    }).onDelete('cascade'),
    check('contract_items_quantity_check', sql`${t.quantity} > 0`),
    check('contract_items_unit_price_check', sql`${t.unitPrice} >= 0`),
    check('contract_items_position_check', sql`${t.position} > 0`),
  ],
);

/** Designação de gestor e fiscais do contrato (art. 117 da Lei 14.133/2021). */
export const contractDesignations = contracts.table(
  'contract_designations',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    membershipId: uuid().notNull(),
    role: text().notNull(),
    isSubstitute: boolean().notNull().default(false),
    actNumber: text(),
    startsOn: date({ mode: 'string' }).notNull(),
    endsOn: date({ mode: 'string' }),
    revokedAt: tstz(),
    revokeReason: text(),
    ...auditColumns,
  },
  (t) => [
    unique('contract_designations_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'contract_designations_contract_fk',
      columns: [t.tenantId, t.contractId],
      foreignColumns: [contractRecords.tenantId, contractRecords.id],
    }),
    foreignKey({
      name: 'contract_designations_membership_fk',
      columns: [t.tenantId, t.membershipId],
      foreignColumns: [memberships.tenantId, memberships.id],
    }),
    check(
      'contract_designations_role_check',
      sql`${t.role} in ('manager', 'technical_inspector', 'administrative_inspector', 'sector_inspector')`,
    ),
    check(
      'contract_designations_period_check',
      sql`${t.endsOn} is null or ${t.endsOn} >= ${t.startsOn}`,
    ),
    check(
      'contract_designations_revoke_check',
      sql`(${t.revokedAt} is null) = (${t.revokeReason} is null)`,
    ),
    uniqueIndex('contract_designations_active_key')
      .on(t.contractId, t.membershipId, t.role)
      .where(sql`${t.revokedAt} is null`),
    index('contract_designations_membership_idx').on(t.tenantId, t.membershipId),
  ],
);
