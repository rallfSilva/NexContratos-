import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgSchema,
  primaryKey,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { addressColumns, auditColumns, pk, softDelete, tstz } from '../core/_columns.js';
import { files } from '../core/platform.js';
import { memberships } from '../core/identity.js';
import { organizationalUnits, organizations, tenants } from '../core/tenancy.js';

/** Schema do NexContratos (fornecedores, contratos, itens, designações, documentos e linha do tempo). */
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
    /** Cadeia de versões (fase 10): a certidão nova aponta a que substituiu. */
    version: integer().notNull().default(1),
    supersedesId: uuid(),
    ...auditColumns,
    ...softDelete,
  },
  (t) => [
    unique('supplier_documents_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'supplier_documents_supersedes_fk',
      columns: [t.tenantId, t.supersedesId],
      foreignColumns: [t.tenantId, t.id],
    }),
    check('supplier_documents_version_check', sql`${t.version} > 0`),
    uniqueIndex('supplier_documents_supersedes_key')
      .on(t.supersedesId)
      .where(sql`${t.supersedesId} is not null`),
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

/**
 * Catálogo configurável de categorias contratuais (fase 04). Cada órgão recebe o conjunto padrão
 * (`contracts.seed_default_classifications`) e pode criar as próprias; nenhuma regra de negócio
 * depende do código da categoria.
 */
export const contractCategories = contracts.table(
  'contract_categories',
  {
    id: pk(),
    tenantId: tenantId(),
    code: text().notNull(),
    name: text().notNull(),
    description: text(),
    isSystem: boolean().notNull().default(false),
    active: boolean().notNull().default(true),
    ...auditColumns,
  },
  (t) => [
    unique('contract_categories_tenant_id_id_key').on(t.tenantId, t.id),
    unique('contract_categories_tenant_code_key').on(t.tenantId, t.code),
    check('contract_categories_code_format', sql`${t.code} ~ '^[a-z0-9_]{2,40}$'`),
  ],
);

/** Catálogo configurável de características (execução por demanda, com medição etc.). */
export const contractCharacteristics = contracts.table(
  'contract_characteristics',
  {
    id: pk(),
    tenantId: tenantId(),
    code: text().notNull(),
    name: text().notNull(),
    description: text(),
    isSystem: boolean().notNull().default(false),
    active: boolean().notNull().default(true),
    ...auditColumns,
  },
  (t) => [
    unique('contract_characteristics_tenant_id_id_key').on(t.tenantId, t.id),
    unique('contract_characteristics_tenant_code_key').on(t.tenantId, t.code),
    check('contract_characteristics_code_format', sql`${t.code} ~ '^[a-z0-9_]{2,40}$'`),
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
    status: text().notNull().default('draft'),
    signedOn: date({ mode: 'string' }),
    startsOn: date({ mode: 'string' }).notNull(),
    endsOn: date({ mode: 'string' }).notNull(),
    globalValue: numeric({ precision: 18, scale: 2 }).notNull(),
    notes: text(),
    statusReason: text(),
    approvedBy: uuid(),
    approvedAt: tstz(),
    // Fase 04: identificação
    year: integer().notNull(),
    procurementNumber: text(),
    instrumentType: text().notNull().default('contrato'),
    instrumentNumber: text(),
    objectDetails: text(),
    categoryId: uuid().notNull(),
    // Origem da contratação e regime jurídico
    procurementOrigin: text().notNull(),
    biddingModality: text(),
    biddingNumber: text(),
    biddingYear: integer(),
    legalRegime: text().notNull().default('lei_14133'),
    legalBasis: text(),
    legalArticle: text(),
    legalItem: text(),
    pncpControlNumber: text(),
    pncpUrl: text(),
    /** Contratação de origem no PNCP (cnpjCompra, anoCompra, sequencialCompra). */
    pncpPurchaseCnpj: text(),
    pncpPurchaseYear: integer(),
    pncpPurchaseSequence: integer(),
    /** Sequencial da ata no PNCP, só quando a contratação é por registro de preços. */
    pncpAtaSequence: integer(),
    supplierRepresentativeId: uuid(),
    // Valores (o valor vigente vem do livro `contract_value_entries`)
    estimatedValue: numeric({ precision: 18, scale: 2 }),
    currency: text().notNull().default('BRL'),
    baseDate: date({ mode: 'string' }),
    financialNotes: text(),
    // Vigência e prazos
    publishedOn: date({ mode: 'string' }),
    executionStartsOn: date({ mode: 'string' }),
    expectedEndOn: date({ mode: 'string' }),
    termQuantity: integer(),
    termUnit: text(),
    validityRegime: text(),
    termNotes: text(),
    extensionPossibility: text().notNull().default('a_avaliar'),
    /** Fase 08: ata de registro de preços de que o contrato decorre (FK na migração 0017). */
    priceRegistrationId: uuid(),
    /** Fase 08: adesão autorizada que originou o contrato (aderente). */
    priceRegistrationRequestId: uuid(),
    /** Controle de concorrência otimista: o gatilho incrementa a cada UPDATE. */
    version: integer().notNull().default(1),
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
      'contracts_status_check',
      sql`${t.status} in ('draft', 'active', 'suspended', 'closed', 'terminated', 'cancelled')`,
    ),
    check('contracts_period_check', sql`${t.endsOn} >= ${t.startsOn}`),
    check('contracts_global_value_check', sql`${t.globalValue} >= 0`),
    foreignKey({
      name: 'contracts_category_fk',
      columns: [t.tenantId, t.categoryId],
      foreignColumns: [contractCategories.tenantId, contractCategories.id],
    }),
    foreignKey({
      name: 'contracts_supplier_representative_fk',
      columns: [t.tenantId, t.supplierRepresentativeId],
      foreignColumns: [supplierContacts.tenantId, supplierContacts.id],
    }),
    check('contracts_year_check', sql`${t.year} between 1990 and 2200`),
    check(
      'contracts_instrument_type_check',
      sql`${t.instrumentType} in ('contrato', 'carta_contrato', 'nota_empenho', 'autorizacao_compra', 'ordem_servico', 'ordem_fornecimento', 'termo_compromisso', 'outro')`,
    ),
    check(
      'contracts_procurement_origin_check',
      sql`${t.procurementOrigin} in ('licitacao', 'dispensa', 'inexigibilidade', 'adesao_ata', 'contratacao_direta', 'outra')`,
    ),
    check(
      'contracts_bidding_modality_check',
      sql`${t.biddingModality} is null or ${t.biddingModality} in ('pregao', 'concorrencia', 'concurso', 'leilao', 'dialogo_competitivo', 'tomada_precos', 'convite', 'outra')`,
    ),
    check(
      'contracts_bidding_year_check',
      sql`${t.biddingYear} is null or ${t.biddingYear} between 1990 and 2200`,
    ),
    check(
      'contracts_legal_regime_check',
      sql`${t.legalRegime} in ('lei_14133', 'lei_8666', 'lei_10520', 'lei_13303', 'lei_12462', 'outro')`,
    ),
    check('contracts_pncp_url_format', sql`${t.pncpUrl} is null or ${t.pncpUrl} ~ '^https://'`),
    check(
      'contracts_pncp_purchase_check',
      sql`(${t.pncpPurchaseCnpj} is null and ${t.pncpPurchaseYear} is null and ${t.pncpPurchaseSequence} is null and ${t.pncpAtaSequence} is null)
        or (${t.pncpPurchaseCnpj} ~ '^[0-9A-Z]{12}[0-9]{2}$' and ${t.pncpPurchaseYear} between 1990 and 2200
          and ${t.pncpPurchaseSequence} > 0 and (${t.pncpAtaSequence} is null or ${t.pncpAtaSequence} > 0))`,
    ),
    check(
      'contracts_estimated_value_check',
      sql`${t.estimatedValue} is null or ${t.estimatedValue} >= 0`,
    ),
    check('contracts_currency_format', sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check(
      'contracts_term_check',
      sql`(${t.termQuantity} is null) = (${t.termUnit} is null) and (${t.termQuantity} is null or ${t.termQuantity} > 0)`,
    ),
    check(
      'contracts_term_unit_check',
      sql`${t.termUnit} is null or ${t.termUnit} in ('dias', 'meses', 'anos')`,
    ),
    check(
      'contracts_validity_regime_check',
      sql`${t.validityRegime} is null or ${t.validityRegime} in ('prazo_determinado', 'servico_continuo', 'escopo', 'indeterminado', 'outro')`,
    ),
    check(
      'contracts_extension_possibility_check',
      sql`${t.extensionPossibility} in ('permitida', 'nao_permitida', 'a_avaliar')`,
    ),
    check(
      'contracts_expected_end_check',
      sql`${t.expectedEndOn} is null or ${t.expectedEndOn} >= ${t.startsOn}`,
    ),
    index('contracts_tenant_status_idx').on(t.tenantId, t.status),
    index('contracts_tenant_year_idx').on(t.tenantId, t.year),
    index('contracts_tenant_unit_idx').on(t.tenantId, t.managingUnitId),
    index('contracts_tenant_category_idx').on(t.tenantId, t.categoryId),
    index('contracts_tenant_ends_on_idx').on(t.tenantId, t.endsOn),
    index('contracts_supplier_idx').on(t.tenantId, t.supplierId),
  ],
);

/**
 * Itens do contrato (quantidade × preço unitário). Depois da aprovação, quantidade e preço são
 * cópias do livro dos itens (fase 07); a execução vem da visão `contract_item_execution`.
 */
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
    // Fase 04
    code: text(),
    specification: text(),
    brandModel: text(),
    notes: text(),
    /** Fase 08: item da ata de registro de preços (FK na migração 0017). */
    priceRegistrationItemId: uuid(),
    /** Total do item, arredondado a centavos pelo próprio banco. */
    total: numeric({ precision: 18, scale: 2 })
      .notNull()
      .generatedAlwaysAs(sql`round(quantity * unit_price, 2)`),
    ...auditColumns,
  },
  (t) => [
    unique('contract_items_tenant_id_id_key').on(t.tenantId, t.id),
    unique('contract_items_contract_position_key').on(t.contractId, t.position),
    foreignKey({
      name: 'contract_items_contract_fk',
      columns: [t.tenantId, t.contractId],
      foreignColumns: [contractRecords.tenantId, contractRecords.id],
    }),
    // Supressão total (fase 07) deixa o item com quantidade zero; ele nunca é excluído.
    check('contract_items_quantity_check', sql`${t.quantity} >= 0`),
    check('contract_items_unit_price_check', sql`${t.unitPrice} >= 0`),
    check('contract_items_position_check', sql`${t.position} > 0`),
  ],
);

/**
 * Documentos do contrato (fase 04). O arquivo fica no armazenamento de objetos (`core.files`);
 * uma nova versão aponta para a anterior em `supersedes_id`, que passa a `superseded`.
 */
export const contractDocuments = contracts.table(
  'contract_documents',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    kind: text().notNull(),
    title: text().notNull(),
    description: text(),
    documentDate: date({ mode: 'string' }),
    fileId: uuid().notNull(),
    version: integer().notNull().default(1),
    supersedesId: uuid(),
    status: text().notNull().default('current'),
    statusReason: text(),
    /** Fase 07: estágio do documento (minuta, em análise, aprovado, assinado, publicado). */
    stage: text(),
    /** Fase 07: procedimento de alteração a que o documento pertence. */
    changeId: uuid(),
    /**
     * Fase 13: conta do portal que enviou (documento da contratada) e, quando houver, a
     * solicitação e a obrigação a que responde. As chaves estrangeiras ficam na migração 0048.
     */
    portalAccountId: uuid(),
    requestId: uuid(),
    obligationId: uuid(),
    /** Fase 13, entrega 5: medição a que o documento da contratada se refere. */
    measurementId: uuid(),
    ...auditColumns,
    ...softDelete,
  },
  (t) => [
    unique('contract_documents_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'contract_documents_contract_fk',
      columns: [t.tenantId, t.contractId],
      foreignColumns: [contractRecords.tenantId, contractRecords.id],
    }),
    foreignKey({
      name: 'contract_documents_file_fk',
      columns: [t.tenantId, t.fileId],
      foreignColumns: [files.tenantId, files.id],
    }),
    foreignKey({
      name: 'contract_documents_supersedes_fk',
      columns: [t.tenantId, t.supersedesId],
      foreignColumns: [t.tenantId, t.id],
    }),
    check(
      'contract_documents_kind_check',
      sql`${t.kind} in ('contrato_assinado', 'edital', 'termo_referencia', 'estudo_tecnico_preliminar', 'documento_formalizacao_demanda', 'proposta_comercial', 'planilha_custos', 'parecer_juridico', 'nota_empenho', 'publicacao', 'portaria_designacao', 'ordem_servico', 'solicitacao_alteracao', 'justificativa', 'parecer_tecnico', 'manifestacao_financeira', 'memoria_calculo', 'autorizacao', 'decisao', 'termo_aditivo', 'apostila', 'convencao_coletiva', 'documento_contratada', 'resposta_solicitacao', 'comprovacao_obrigacao', 'documento_medicao', 'nota_fiscal', 'outro')`,
    ),
    check(
      'contract_documents_stage_check',
      sql`${t.stage} is null or ${t.stage} in ('minuta', 'em_analise', 'aprovado', 'assinado', 'publicado')`,
    ),
    check(
      'contract_documents_status_check',
      sql`${t.status} in ('current', 'superseded', 'cancelled')`,
    ),
    check('contract_documents_version_check', sql`${t.version} > 0`),
    check(
      'contract_documents_cancel_reason_check',
      sql`${t.status} <> 'cancelled' or ${t.statusReason} is not null`,
    ),
    uniqueIndex('contract_documents_supersedes_key')
      .on(t.supersedesId)
      .where(sql`${t.supersedesId} is not null`),
    index('contract_documents_contract_idx').on(t.tenantId, t.contractId),
    index('contract_documents_portal_idx')
      .on(t.tenantId, t.contractId)
      .where(sql`${t.portalAccountId} is not null`),
    index('contract_documents_change_idx')
      .on(t.tenantId, t.changeId)
      .where(sql`${t.changeId} is not null`),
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
    // Fase 04
    orgUnitId: uuid(),
    designatedOn: date({ mode: 'string' }),
    actDocumentId: uuid(),
    replacesDesignationId: uuid(),
    ...auditColumns,
  },
  (t) => [
    unique('contract_designations_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'contract_designations_org_unit_fk',
      columns: [t.tenantId, t.orgUnitId],
      foreignColumns: [organizationalUnits.tenantId, organizationalUnits.id],
    }),
    foreignKey({
      name: 'contract_designations_act_document_fk',
      columns: [t.tenantId, t.actDocumentId],
      foreignColumns: [contractDocuments.tenantId, contractDocuments.id],
    }),
    foreignKey({
      name: 'contract_designations_replaces_fk',
      columns: [t.tenantId, t.replacesDesignationId],
      foreignColumns: [t.tenantId, t.id],
    }),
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

/** Características marcadas em cada contrato (conjunto; a linha do tempo guarda as mudanças). */
export const contractCharacteristicLinks = contracts.table(
  'contract_characteristic_links',
  {
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    characteristicId: uuid().notNull(),
    createdAt: tstz().defaultNow().notNull(),
    createdBy: uuid(),
  },
  (t) => [
    primaryKey({
      name: 'contract_characteristic_links_pkey',
      columns: [t.contractId, t.characteristicId],
    }),
    foreignKey({
      name: 'contract_characteristic_links_contract_fk',
      columns: [t.tenantId, t.contractId],
      foreignColumns: [contractRecords.tenantId, contractRecords.id],
    }),
    foreignKey({
      name: 'contract_characteristic_links_characteristic_fk',
      columns: [t.tenantId, t.characteristicId],
      foreignColumns: [contractCharacteristics.tenantId, contractCharacteristics.id],
    }),
  ],
);

/**
 * Livro de valores do contrato (somente inserção). A aprovação grava o lançamento `original`;
 * aditivos, apostilamentos e reequilíbrios (fases seguintes) gravam os demais, apontando a origem
 * em `source_type`/`source_id`. O valor vigente é a soma, nunca uma sobrescrita.
 */
export const contractValueEntries = contracts.table(
  'contract_value_entries',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    kind: text().notNull(),
    amount: numeric({ precision: 18, scale: 2 }).notNull(),
    effectiveOn: date({ mode: 'string' }).notNull(),
    description: text().notNull(),
    sourceType: text(),
    sourceId: uuid(),
    /** Fase 07: alteração (linha do procedimento) que gerou o lançamento. */
    changeLineId: uuid(),
    /** Fase 07: estorno de lançamento errado; o certo entra como lançamento novo. */
    reversesEntryId: uuid(),
    createdAt: tstz().defaultNow().notNull(),
    createdBy: uuid(),
  },
  (t) => [
    unique('contract_value_entries_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'contract_value_entries_reverses_fk',
      columns: [t.tenantId, t.reversesEntryId],
      foreignColumns: [t.tenantId, t.id],
    }),
    uniqueIndex('contract_value_entries_reverses_key')
      .on(t.reversesEntryId)
      .where(sql`${t.reversesEntryId} is not null`),
    foreignKey({
      name: 'contract_value_entries_contract_fk',
      columns: [t.tenantId, t.contractId],
      foreignColumns: [contractRecords.tenantId, contractRecords.id],
    }),
    check(
      'contract_value_entries_kind_check',
      sql`${t.kind} in ('original', 'acrescimo', 'supressao', 'reajuste', 'repactuacao', 'revisao', 'outro', 'estorno')`,
    ),
    check(
      'contract_value_entries_sign_check',
      sql`(${t.kind} = 'original' and ${t.amount} >= 0)
        or (${t.kind} = 'acrescimo' and ${t.amount} > 0)
        or (${t.kind} = 'supressao' and ${t.amount} < 0)
        or ${t.kind} in ('reajuste', 'repactuacao', 'revisao', 'outro')
        or (${t.kind} = 'estorno' and ${t.reversesEntryId} is not null)`,
    ),
    check(
      'contract_value_entries_source_check',
      sql`(${t.sourceType} is null) = (${t.sourceId} is null)`,
    ),
    uniqueIndex('contract_value_entries_original_key')
      .on(t.contractId)
      .where(sql`${t.kind} = 'original'`),
    index('contract_value_entries_contract_idx').on(t.tenantId, t.contractId),
  ],
);

/** Histórico de situação do contrato, gravado por gatilho a cada mudança (somente inserção). */
export const contractStatusHistory = contracts.table(
  'contract_status_history',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    fromStatus: text(),
    toStatus: text().notNull(),
    reason: text(),
    changedAt: tstz().defaultNow().notNull(),
    changedBy: uuid(),
  },
  (t) => [
    foreignKey({
      name: 'contract_status_history_contract_fk',
      columns: [t.tenantId, t.contractId],
      foreignColumns: [contractRecords.tenantId, contractRecords.id],
    }),
    index('contract_status_history_contract_idx').on(t.tenantId, t.contractId, t.changedAt),
  ],
);

/**
 * Linha do tempo do contrato (somente inserção: sem UPDATE nem DELETE para a aplicação).
 * A API grava um evento na mesma transação de cada ação sobre o contrato.
 */
export const contractEvents = contracts.table(
  'contract_events',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    occurredAt: tstz().defaultNow().notNull(),
    actorUserId: uuid(),
    type: text().notNull(),
    description: text().notNull(),
    data: jsonb().notNull().default({}),
    documentId: uuid(),
  },
  (t) => [
    unique('contract_events_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'contract_events_contract_fk',
      columns: [t.tenantId, t.contractId],
      foreignColumns: [contractRecords.tenantId, contractRecords.id],
    }),
    foreignKey({
      name: 'contract_events_document_fk',
      columns: [t.tenantId, t.documentId],
      foreignColumns: [contractDocuments.tenantId, contractDocuments.id],
    }),
    check(
      'contract_events_type_check',
      sql`${t.type} in ('created', 'updated', 'approved', 'signed', 'published', 'validity_started', 'designation_added', 'designation_replaced', 'designation_revoked', 'document_added', 'document_replaced', 'document_cancelled', 'item_changed', 'value_entry', 'classification_changed', 'status_changed', 'suspended', 'resumed', 'closed', 'terminated', 'cancelled', 'note', 'inspection_plan_approved', 'inspection_scheduled', 'inspection_completed', 'inspection_cancelled', 'occurrence_registered', 'occurrence_closed', 'communication_sent', 'corrective_action_registered', 'measurement_registered', 'measurement_attested', 'inspection_report_issued', 'commitment_registered', 'commitment_moved', 'invoice_registered', 'invoice_attested', 'invoice_rejected', 'liquidation_registered', 'liquidation_reversed', 'payment_registered', 'payment_reversed', 'glosa_proposed', 'glosa_decided', 'glosa_reversed', 'change_requested', 'change_forwarded', 'change_returned', 'change_opinion', 'change_decided', 'change_cancelled', 'instrument_formalized', 'instrument_published', 'term_changed', 'price_changed', 'ledger_corrected')`,
    ),
    index('contract_events_contract_idx').on(t.tenantId, t.contractId, t.occurredAt),
  ],
);

/**
 * Alertas já entregues pela rotina diária (vencimento de contratos e de certidões). Garante que
 * cada pessoa recebe cada aviso uma vez por marco (90, 30, 7 dias, vencido...), mesmo que a
 * rotina rode de novo.
 */
export const alertDeliveries = contracts.table(
  'alert_deliveries',
  {
    id: pk(),
    tenantId: tenantId(),
    alertKind: text().notNull(),
    entityId: uuid().notNull(),
    milestone: integer().notNull(),
    userId: uuid().notNull(),
    deliveredAt: tstz().defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('alert_deliveries_once_key').on(
      t.tenantId,
      t.alertKind,
      t.entityId,
      t.milestone,
      t.userId,
    ),
    check(
      'alert_deliveries_kind_check',
      sql`${t.alertKind} in ('contract_expiry', 'supplier_certificate', 'inspection_upcoming', 'inspection_overdue', 'corrective_action_due', 'communication_response_due', 'critical_occurrence', 'invoice_pending', 'commitment_low_balance', 'commitment_insufficient', 'payment_due', 'glosa_pending', 'change_step_overdue', 'change_returned', 'instrument_unsigned', 'instrument_publication', 'readjustment_due', 'repactuation_due', 'term_limit', 'rebalancing_before_end', 'unformalized_change', 'pr_expiry', 'pr_accession_deadline', 'pr_step_overdue', 'pr_accession_limit', 'pr_supplier_certificate', 'pr_contract_mismatch', 'document_expiry', 'workflow_task_overdue', 'workflow_escalation', 'plan_limit_users', 'plan_limit_storage_bytes', 'plan_limit_ai_monthly_cents', 'contractor_request_overdue')`,
    ),
  ],
);
