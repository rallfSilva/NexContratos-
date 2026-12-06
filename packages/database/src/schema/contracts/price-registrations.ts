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
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { auditColumns, pk, softDelete, tstz } from '../core/_columns.js';
import { files } from '../core/platform.js';
import { organizationalUnits, organizations, tenants } from '../core/tenancy.js';
import { contractItems, contractRecords, contracts, suppliers } from './index.js';

/**
 * Atas de registro de preços (fase 08). O órgão cliente pode gerenciar a ata, participar da ata
 * de outro órgão ou aderir a ela (carona). Órgãos de fora do cliente entram como órgãos externos.
 *
 * Nenhuma quantidade ou preço é sobrescrito: a vigência, o preço de cada item e as quantidades
 * de cada parte saem de livros somente de inserção. Saldos são calculados por visão, e o banco
 * recusa o lançamento que deixaria saldo negativo (com o item travado). Correção é lançamento
 * novo, com motivo, que aponta o lançamento corrigido.
 */

const tenantId = () =>
  uuid()
    .notNull()
    .references(() => tenants.id);

/** Lista SQL de valores permitidos para um CHECK (literais fixos, nunca dados do usuário). */
const oneOf = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

const quantity = () => numeric({ precision: 18, scale: 4 });
const unitPrice = () => numeric({ precision: 18, scale: 4 });

export const AGENCY_SPHERES = ['federal', 'estadual', 'distrital', 'municipal'] as const;
/** Papel do órgão cliente na ata. */
export const PR_ROLES = ['gerenciador', 'participante', 'aderente'] as const;
export const PR_STATUSES = ['rascunho', 'vigente', 'suspensa', 'encerrada', 'cancelada'] as const;
/** Procedimento de origem: licitação ou contratação direta (art. 82, § 6º). */
export const PR_PROCUREMENT_ORIGINS = ['licitacao', 'contratacao_direta'] as const;
export const PR_DATA_ORIGINS = ['digitado', 'importado'] as const;
export const PR_TERM_ENTRY_KINDS = ['original', 'prorrogacao', 'correcao'] as const;
/** Parte da ata: gerenciador, participante (entrou na IRP) ou não participante (aderente). */
export const PR_PARTY_KINDS = ['gerenciador', 'participante', 'nao_participante'] as const;
export const PR_SUPPLIER_POSITIONS = ['titular', 'reserva'] as const;
/** Cadastro de reserva (Decreto 11.462/2023, art. 18). */
export const PR_RESERVE_KINDS = ['igualou_preco', 'manteve_proposta'] as const;
export const PR_SUPPLIER_STATUSES = ['ativo', 'suspenso', 'liberado', 'cancelado'] as const;
export const PR_ITEM_STATUSES = ['ativo', 'suspenso', 'cancelado'] as const;
export const PR_PRICE_ENTRY_KINDS = ['original', 'revisao', 'correcao'] as const;
/**
 * Livro de quantidades. Registro e remanejamento formam o distribuído de gerenciador e
 * participantes; reserva e liberação são só de não participantes (adesão autorizada); consumo
 * nasce na aprovação do contrato decorrente e o estorno no cancelamento dele.
 */
export const PR_QUANTITY_ENTRY_KINDS = [
  'registro',
  'remanejamento_entrada',
  'remanejamento_saida',
  'reserva',
  'liberacao',
  'consumo',
  'estorno',
  'cancelamento',
  'correcao',
] as const;
/** Procedimentos da ata. A adesão tem as duas direções: recebida (somos gerenciador) e solicitada. */
export const PR_REQUEST_TRACKS = [
  'adesao_recebida',
  'adesao_solicitada',
  'remanejamento',
  'revisao_preco',
  'cancelamento',
] as const;
export const PR_REQUEST_STATUSES = [
  'rascunho',
  'em_instrucao',
  'aguardando_gerenciador',
  'aguardando_fornecedor',
  'aguardando_decisao',
  'autorizada',
  'recusada',
  'contratada',
  'expirada',
  'cancelada',
  'encerrada',
] as const;
export const PR_REQUEST_OPEN_STATUSES = [
  'rascunho',
  'em_instrucao',
  'aguardando_gerenciador',
  'aguardando_fornecedor',
  'aguardando_decisao',
] as const;
/** Hipóteses de cancelamento (Decreto 11.462/2023, arts. 28 e 29). */
export const PR_CANCELLATION_REASONS = [
  'descumprimento_condicoes',
  'nao_retirada_nota',
  'preco_superior_mercado',
  'sancao',
  'caso_fortuito',
  'interesse_publico',
  'pedido_fornecedor',
  'outro',
] as const;
export const PR_STEP_ACTIONS = [
  'situacao',
  'encaminhamento',
  'manifestacao',
  'despacho',
  'devolucao',
  'decisao',
] as const;
export const PR_OPINION_KINDS = [
  'gerenciador',
  'fornecedor',
  'orgao_cedente',
  'tecnica',
  'juridica',
  'financeira',
] as const;
export const PR_DOCUMENT_KINDS = [
  'ata_assinada',
  'edital',
  'termo_referencia',
  'proposta',
  'publicacao',
  'intencao_registro_precos',
  'pedido_adesao',
  'aceite_gerenciador',
  'aceite_fornecedor',
  'concordancia_orgao',
  'pesquisa_precos',
  'planilha_custos',
  'parecer_juridico',
  'parecer_tecnico',
  'notificacao',
  'defesa',
  'decisao',
  'termo_prorrogacao',
  'outro',
] as const;

const prFk = (name: string, t: { tenantId: AnyPgColumn; priceRegistrationId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.tenantId, t.priceRegistrationId],
    foreignColumns: [priceRegistrations.tenantId, priceRegistrations.id],
  });

const fileFk = (name: string, t: { tenantId: AnyPgColumn }, column: AnyPgColumn) =>
  foreignKey({ name, columns: [t.tenantId, column], foreignColumns: [files.tenantId, files.id] });

/* ------------------------------------------------------------------------------------------ */
/* Órgãos externos e ata                                                                      */
/* ------------------------------------------------------------------------------------------ */

/** Órgão de fora do cliente: gerenciador de ata alheia, participante ou aderente externo. */
export const externalAgencies = contracts.table(
  'external_agencies',
  {
    id: pk(),
    tenantId: tenantId(),
    name: text().notNull(),
    cnpj: text().notNull(),
    sphere: text().notNull(),
    uf: text(),
    city: text(),
    ibgeCode: text(),
    /** Código da unidade (UASG/SIASG ou unidade do PNCP). */
    unitCode: text(),
    email: text(),
    phone: text(),
    notes: text(),
    active: boolean().notNull().default(true),
    ...auditColumns,
  },
  (t) => [
    unique('external_agencies_tenant_id_id_key').on(t.tenantId, t.id),
    unique('external_agencies_tenant_cnpj_key').on(t.tenantId, t.cnpj),
    check('external_agencies_cnpj_check', sql`${t.cnpj} ~ '^[0-9A-Z]{12}[0-9]{2}$'`),
    check('external_agencies_sphere_check', sql`${t.sphere} in (${oneOf(AGENCY_SPHERES)})`),
    check('external_agencies_uf_check', sql`${t.uf} is null or ${t.uf} ~ '^[A-Z]{2}$'`),
    check('external_agencies_location_check', sql`${t.sphere} = 'federal' or ${t.uf} is not null`),
  ],
);

/**
 * Ata de registro de preços. `starts_on` e `ends_on` são cópias mantidas pelo livro de vigência
 * depois que a ata entra em vigor; antes disso, editáveis no rascunho.
 */
export const priceRegistrations = contracts.table(
  'price_registrations',
  {
    id: pk(),
    tenantId: tenantId(),
    number: text().notNull(),
    year: integer().notNull(),
    role: text().notNull(),
    /** Entidade do cliente que gerencia, participa ou adere. */
    organizationId: uuid().notNull(),
    managingUnitId: uuid(),
    /** Gerenciador externo (obrigatório quando o cliente participa ou adere). */
    managerAgencyId: uuid(),
    processNumber: text(),
    object: text().notNull(),
    procurementOrigin: text().notNull().default('licitacao'),
    biddingModality: text(),
    biddingNumber: text(),
    biddingYear: integer(),
    judgmentCriterion: text(),
    legalRegime: text().notNull().default('lei_14133'),
    /** Regulamento aplicável (decreto do ente); escolhe a regra de limites vigente. */
    regulation: text(),
    /** Intenção de registro de preços: número e período (separa participante de aderente). */
    irpNumber: text(),
    irpStartsOn: date({ mode: 'string' }),
    irpEndsOn: date({ mode: 'string' }),
    signedOn: date({ mode: 'string' }),
    /** Divulgação no PNCP: a vigência conta do dia útil seguinte (Decreto 11.462, art. 22). */
    pncpPublishedOn: date({ mode: 'string' }),
    startsOn: date({ mode: 'string' }).notNull(),
    endsOn: date({ mode: 'string' }).notNull(),
    status: text().notNull().default('rascunho'),
    statusReason: text(),
    allowsAccession: boolean().notNull().default(true),
    pncpControlNumber: text(),
    pncpUrl: text(),
    /** Contratação de origem no PNCP (fase 11): a ata é publicada dentro dela. */
    pncpPurchaseCnpj: text(),
    pncpPurchaseYear: integer(),
    pncpPurchaseSequence: integer(),
    notes: text(),
    dataOrigin: text().notNull().default('digitado'),
    activatedAt: tstz(),
    activatedBy: uuid(),
    version: integer().notNull().default(1),
    ...auditColumns,
    ...softDelete,
  },
  (t) => [
    unique('price_registrations_tenant_id_id_key').on(t.tenantId, t.id),
    uniqueIndex('price_registrations_own_number_key')
      .on(t.tenantId, t.organizationId, t.number, t.year)
      .where(sql`${t.role} = 'gerenciador' and ${t.deletedAt} is null`),
    uniqueIndex('price_registrations_external_number_key')
      .on(t.tenantId, t.managerAgencyId, t.organizationId, t.number, t.year)
      .where(sql`${t.role} <> 'gerenciador' and ${t.deletedAt} is null`),
    foreignKey({
      name: 'price_registrations_organization_fk',
      columns: [t.tenantId, t.organizationId],
      foreignColumns: [organizations.tenantId, organizations.id],
    }),
    foreignKey({
      name: 'price_registrations_managing_unit_fk',
      columns: [t.tenantId, t.managingUnitId],
      foreignColumns: [organizationalUnits.tenantId, organizationalUnits.id],
    }),
    foreignKey({
      name: 'price_registrations_manager_agency_fk',
      columns: [t.tenantId, t.managerAgencyId],
      foreignColumns: [externalAgencies.tenantId, externalAgencies.id],
    }),
    check('price_registrations_role_check', sql`${t.role} in (${oneOf(PR_ROLES)})`),
    check(
      'price_registrations_manager_check',
      sql`(${t.role} = 'gerenciador') = (${t.managerAgencyId} is null)`,
    ),
    check('price_registrations_status_check', sql`${t.status} in (${oneOf(PR_STATUSES)})`),
    check(
      'price_registrations_origin_check',
      sql`${t.procurementOrigin} in (${oneOf(PR_PROCUREMENT_ORIGINS)})`,
    ),
    check(
      'price_registrations_data_origin_check',
      sql`${t.dataOrigin} in (${oneOf(PR_DATA_ORIGINS)})`,
    ),
    check('price_registrations_period_check', sql`${t.endsOn} >= ${t.startsOn}`),
    check(
      'price_registrations_irp_check',
      sql`${t.irpEndsOn} is null or ${t.irpStartsOn} is null or ${t.irpEndsOn} >= ${t.irpStartsOn}`,
    ),
    check('price_registrations_year_check', sql`${t.year} between 2000 and 2200`),
    check(
      'price_registrations_pncp_purchase_check',
      sql`(${t.pncpPurchaseCnpj} is null and ${t.pncpPurchaseYear} is null and ${t.pncpPurchaseSequence} is null)
        or (${t.pncpPurchaseCnpj} ~ '^[0-9A-Z]{12}[0-9]{2}$' and ${t.pncpPurchaseYear} between 1990 and 2200
          and ${t.pncpPurchaseSequence} > 0)`,
    ),
    check(
      'price_registrations_reason_check',
      sql`${t.status} not in ('suspensa', 'cancelada') or nullif(btrim(${t.statusReason}), '') is not null`,
    ),
    index('price_registrations_status_idx').on(t.tenantId, t.status, t.endsOn),
  ],
);

/** Livro de vigência da ata (somente inserção): original, prorrogação e correção. */
export const priceRegistrationTermEntries = contracts.table(
  'price_registration_term_entries',
  {
    id: pk(),
    tenantId: tenantId(),
    priceRegistrationId: uuid().notNull(),
    kind: text().notNull(),
    startsOn: date({ mode: 'string' }),
    endsOn: date({ mode: 'string' }).notNull(),
    effectiveOn: date({ mode: 'string' }).notNull(),
    /** Prorrogação: prova de que o preço continua vantajoso (art. 84 da Lei 14.133/2021). */
    justification: text(),
    documentId: uuid(),
    correctsEntryId: uuid(),
    reason: text(),
    createdAt: tstz().defaultNow().notNull(),
    createdBy: uuid(),
  },
  (t) => [
    unique('price_registration_term_entries_tenant_id_id_key').on(t.tenantId, t.id),
    prFk('price_registration_term_entries_registration_fk', t),
    foreignKey({
      name: 'price_registration_term_entries_corrects_fk',
      columns: [t.tenantId, t.correctsEntryId],
      foreignColumns: [t.tenantId, t.id],
    }),
    check(
      'price_registration_term_entries_kind_check',
      sql`${t.kind} in (${oneOf(PR_TERM_ENTRY_KINDS)})`,
    ),
    check(
      'price_registration_term_entries_original_check',
      sql`(${t.kind} = 'original') = (${t.startsOn} is not null)`,
    ),
    check(
      'price_registration_term_entries_source_check',
      sql`${t.kind} = 'original'
        or (${t.kind} = 'prorrogacao' and nullif(btrim(${t.justification}), '') is not null)
        or (${t.kind} = 'correcao' and ${t.correctsEntryId} is not null and nullif(btrim(${t.reason}), '') is not null)`,
    ),
    uniqueIndex('price_registration_term_entries_original_key')
      .on(t.priceRegistrationId)
      .where(sql`${t.kind} = 'original'`),
    index('price_registration_term_entries_registration_idx').on(
      t.tenantId,
      t.priceRegistrationId,
      t.createdAt,
    ),
  ],
);

/** Partes da ata: entidade do cliente ou órgão externo, com o papel de cada uma. */
export const priceRegistrationParties = contracts.table(
  'price_registration_parties',
  {
    id: pk(),
    tenantId: tenantId(),
    priceRegistrationId: uuid().notNull(),
    kind: text().notNull(),
    organizationId: uuid(),
    managingUnitId: uuid(),
    externalAgencyId: uuid(),
    joinedOn: date({ mode: 'string' }),
    documentId: uuid(),
    notes: text(),
    active: boolean().notNull().default(true),
    ...auditColumns,
  },
  (t) => [
    unique('price_registration_parties_tenant_id_id_key').on(t.tenantId, t.id),
    prFk('price_registration_parties_registration_fk', t),
    foreignKey({
      name: 'price_registration_parties_organization_fk',
      columns: [t.tenantId, t.organizationId],
      foreignColumns: [organizations.tenantId, organizations.id],
    }),
    foreignKey({
      name: 'price_registration_parties_unit_fk',
      columns: [t.tenantId, t.managingUnitId],
      foreignColumns: [organizationalUnits.tenantId, organizationalUnits.id],
    }),
    foreignKey({
      name: 'price_registration_parties_agency_fk',
      columns: [t.tenantId, t.externalAgencyId],
      foreignColumns: [externalAgencies.tenantId, externalAgencies.id],
    }),
    check('price_registration_parties_kind_check', sql`${t.kind} in (${oneOf(PR_PARTY_KINDS)})`),
    check(
      'price_registration_parties_who_check',
      sql`(${t.organizationId} is null) <> (${t.externalAgencyId} is null)`,
    ),
    uniqueIndex('price_registration_parties_manager_key')
      .on(t.priceRegistrationId)
      .where(sql`${t.kind} = 'gerenciador'`),
    uniqueIndex('price_registration_parties_organization_key')
      .on(t.priceRegistrationId, t.organizationId)
      .where(sql`${t.organizationId} is not null`),
    uniqueIndex('price_registration_parties_agency_key')
      .on(t.priceRegistrationId, t.externalAgencyId)
      .where(sql`${t.externalAgencyId} is not null`),
  ],
);

/** Fornecedores registrados: titular e cadastro de reserva, em ordem de classificação. */
export const priceRegistrationSuppliers = contracts.table(
  'price_registration_suppliers',
  {
    id: pk(),
    tenantId: tenantId(),
    priceRegistrationId: uuid().notNull(),
    supplierId: uuid().notNull(),
    position: text().notNull().default('titular'),
    classification: integer().notNull().default(1),
    reserveKind: text(),
    status: text().notNull().default('ativo'),
    statusReason: text(),
    signedOn: date({ mode: 'string' }),
    documentId: uuid(),
    notes: text(),
    ...auditColumns,
  },
  (t) => [
    unique('price_registration_suppliers_tenant_id_id_key').on(t.tenantId, t.id),
    unique('price_registration_suppliers_key').on(t.priceRegistrationId, t.supplierId),
    prFk('price_registration_suppliers_registration_fk', t),
    foreignKey({
      name: 'price_registration_suppliers_supplier_fk',
      columns: [t.tenantId, t.supplierId],
      foreignColumns: [suppliers.tenantId, suppliers.id],
    }),
    check(
      'price_registration_suppliers_position_check',
      sql`${t.position} in (${oneOf(PR_SUPPLIER_POSITIONS)})`,
    ),
    check(
      'price_registration_suppliers_reserve_check',
      sql`(${t.position} = 'reserva') = (${t.reserveKind} is not null)
        and (${t.reserveKind} is null or ${t.reserveKind} in (${oneOf(PR_RESERVE_KINDS)}))`,
    ),
    check(
      'price_registration_suppliers_status_check',
      sql`${t.status} in (${oneOf(PR_SUPPLIER_STATUSES)})`,
    ),
    check(
      'price_registration_suppliers_reason_check',
      sql`${t.status} = 'ativo' or nullif(btrim(${t.statusReason}), '') is not null`,
    ),
    check('price_registration_suppliers_classification_check', sql`${t.classification} > 0`),
  ],
);

/**
 * Item da ata. `registered_quantity` é a quantidade total registrada (base dos limites de adesão)
 * e fica fixa depois que a ata entra em vigor (Decreto 11.462, art. 23: sem acréscimo). O preço
 * vigente (`unit_price`) é cópia mantida pelo livro de preços.
 */
export const priceRegistrationItems = contracts.table(
  'price_registration_items',
  {
    id: pk(),
    tenantId: tenantId(),
    priceRegistrationId: uuid().notNull(),
    number: integer().notNull(),
    lot: text(),
    catalogCode: text(),
    description: text().notNull(),
    unit: text().notNull(),
    brand: text(),
    model: text(),
    specification: text(),
    /** Fornecedor titular do item (registro na ata). */
    registrationSupplierId: uuid().notNull(),
    region: text(),
    registeredQuantity: quantity().notNull(),
    unitPrice: unitPrice().notNull(),
    status: text().notNull().default('ativo'),
    statusReason: text(),
    notes: text(),
    dataOrigin: text().notNull().default('digitado'),
    ...auditColumns,
  },
  (t) => [
    unique('price_registration_items_tenant_id_id_key').on(t.tenantId, t.id),
    unique('price_registration_items_number_key').on(t.priceRegistrationId, t.number),
    prFk('price_registration_items_registration_fk', t),
    foreignKey({
      name: 'price_registration_items_supplier_fk',
      columns: [t.tenantId, t.registrationSupplierId],
      foreignColumns: [priceRegistrationSuppliers.tenantId, priceRegistrationSuppliers.id],
    }),
    check('price_registration_items_number_check', sql`${t.number} > 0`),
    check('price_registration_items_quantity_check', sql`${t.registeredQuantity} > 0`),
    check('price_registration_items_price_check', sql`${t.unitPrice} >= 0`),
    check(
      'price_registration_items_status_check',
      sql`${t.status} in (${oneOf(PR_ITEM_STATUSES)})`,
    ),
    check(
      'price_registration_items_reason_check',
      sql`${t.status} = 'ativo' or nullif(btrim(${t.statusReason}), '') is not null`,
    ),
    check(
      'price_registration_items_data_origin_check',
      sql`${t.dataOrigin} in (${oneOf(PR_DATA_ORIGINS)})`,
    ),
    index('price_registration_items_registration_idx').on(t.tenantId, t.priceRegistrationId),
  ],
);

/**
 * Distribuição planejada do item entre gerenciador e participantes, editável no rascunho. Na
 * entrada em vigor vira o lançamento de registro de cada parte no livro de quantidades.
 */
export const priceRegistrationItemAllocations = contracts.table(
  'price_registration_item_allocations',
  {
    id: pk(),
    tenantId: tenantId(),
    priceRegistrationId: uuid().notNull(),
    itemId: uuid().notNull(),
    partyId: uuid().notNull(),
    quantity: quantity().notNull(),
    ...auditColumns,
  },
  (t) => [
    unique('price_registration_item_allocations_tenant_id_id_key').on(t.tenantId, t.id),
    unique('price_registration_item_allocations_key').on(t.itemId, t.partyId),
    prFk('price_registration_item_allocations_registration_fk', t),
    foreignKey({
      name: 'price_registration_item_allocations_item_fk',
      columns: [t.tenantId, t.itemId],
      foreignColumns: [priceRegistrationItems.tenantId, priceRegistrationItems.id],
    }),
    foreignKey({
      name: 'price_registration_item_allocations_party_fk',
      columns: [t.tenantId, t.partyId],
      foreignColumns: [priceRegistrationParties.tenantId, priceRegistrationParties.id],
    }),
    check('price_registration_item_allocations_quantity_check', sql`${t.quantity} > 0`),
  ],
);

/* ------------------------------------------------------------------------------------------ */
/* Procedimentos: adesão, remanejamento, revisão de preço e cancelamento                       */
/* ------------------------------------------------------------------------------------------ */

export const priceRegistrationRequests = contracts.table(
  'price_registration_requests',
  {
    id: pk(),
    tenantId: tenantId(),
    priceRegistrationId: uuid().notNull(),
    track: text().notNull(),
    number: integer().notNull(),
    year: integer().notNull(),
    status: text().notNull().default('rascunho'),
    statusReason: text(),
    /** Parte que pede (aderente na adesão) ou parte afetada (cancelamento de participação). */
    partyId: uuid(),
    /** Fornecedor registrado (revisão de preço, cancelamento do registro, aceite da adesão). */
    registrationSupplierId: uuid(),
    description: text().notNull(),
    justification: text().notNull(),
    legalBasis: text(),
    requestedOn: date({ mode: 'string' }).notNull(),
    /** Adesão (art. 86, § 2º): vantagem da adesão e compatibilidade com o mercado. */
    advantageJustification: text(),
    marketCompatibility: text(),
    managerConsentOn: date({ mode: 'string' }),
    supplierConsentOn: date({ mode: 'string' }),
    workflowTemplateId: uuid(),
    currentStep: text(),
    stepDueOn: date({ mode: 'string' }),
    /** Impedimentos aparentes apurados na instrução (limites, quem pode aderir), com o cálculo. */
    impediments: jsonb().notNull().default([]),
    overrideReason: text(),
    decision: text(),
    decisionBasis: text(),
    decidedAt: tstz(),
    decidedBy: uuid(),
    authorizedOn: date({ mode: 'string' }),
    /** Prazo para contratar depois da autorização da adesão (Decreto 11.462, art. 31, § 2º). */
    expiresOn: date({ mode: 'string' }),
    /** Cancelamento: hipótese, notificação e defesa (contraditório). */
    cancellationReason: text(),
    noticeOn: date({ mode: 'string' }),
    defenseOn: date({ mode: 'string' }),
    /** Mantém o registro, sem novas contratações, enquanto durar a sanção (art. 28, § 1º). */
    keepWithoutNewContracts: boolean().notNull().default(false),
    version: integer().notNull().default(1),
    ...auditColumns,
  },
  (t) => [
    unique('price_registration_requests_tenant_id_id_key').on(t.tenantId, t.id),
    unique('price_registration_requests_number_key').on(
      t.priceRegistrationId,
      t.track,
      t.year,
      t.number,
    ),
    prFk('price_registration_requests_registration_fk', t),
    foreignKey({
      name: 'price_registration_requests_party_fk',
      columns: [t.tenantId, t.partyId],
      foreignColumns: [priceRegistrationParties.tenantId, priceRegistrationParties.id],
    }),
    foreignKey({
      name: 'price_registration_requests_supplier_fk',
      columns: [t.tenantId, t.registrationSupplierId],
      foreignColumns: [priceRegistrationSuppliers.tenantId, priceRegistrationSuppliers.id],
    }),
    check(
      'price_registration_requests_track_check',
      sql`${t.track} in (${oneOf(PR_REQUEST_TRACKS)})`,
    ),
    check(
      'price_registration_requests_status_check',
      sql`${t.status} in (${oneOf(PR_REQUEST_STATUSES)})`,
    ),
    check(
      'price_registration_requests_decision_check',
      sql`${t.decision} is null or ${t.decision} in ('autorizado', 'autorizado_parcialmente', 'recusado')`,
    ),
    check(
      'price_registration_requests_cancellation_check',
      sql`${t.cancellationReason} is null or ${t.cancellationReason} in (${oneOf(PR_CANCELLATION_REASONS)})`,
    ),
    check(
      'price_registration_requests_accession_check',
      sql`${t.track} not in ('adesao_recebida', 'adesao_solicitada') or ${t.partyId} is not null`,
    ),
    check(
      'price_registration_requests_authorized_check',
      sql`${t.status} <> 'autorizada' or (${t.authorizedOn} is not null and ${t.decidedBy} is not null)`,
    ),
    check(
      'price_registration_requests_texts_check',
      sql`length(btrim(${t.description})) >= 10 and length(btrim(${t.justification})) >= 10`,
    ),
    check(
      'price_registration_requests_reason_check',
      sql`${t.status} not in ('cancelada', 'recusada') or nullif(btrim(coalesce(${t.statusReason}, ${t.decisionBasis})), '') is not null`,
    ),
    index('price_registration_requests_registration_idx').on(
      t.tenantId,
      t.priceRegistrationId,
      t.status,
    ),
    index('price_registration_requests_expiry_idx')
      .on(t.tenantId, t.expiresOn)
      .where(sql`${t.status} = 'autorizada'`),
  ],
);

/** Itens do procedimento: quantidade ou preço pedido, analisado e aprovado. */
export const priceRegistrationRequestLines = contracts.table(
  'price_registration_request_lines',
  {
    id: pk(),
    tenantId: tenantId(),
    priceRegistrationId: uuid().notNull(),
    requestId: uuid().notNull(),
    position: integer().notNull(),
    itemId: uuid().notNull(),
    /** Parte que recebe (adesão: aderente; remanejamento: destino). */
    partyId: uuid(),
    /** Remanejamento: parte que cede, com a concordância prévia (art. 30, § 4º). */
    fromPartyId: uuid(),
    fromPartyConsentOn: date({ mode: 'string' }),
    requestedQuantity: quantity(),
    approvedQuantity: quantity(),
    requestedUnitPrice: unitPrice(),
    marketUnitPrice: unitPrice(),
    approvedUnitPrice: unitPrice(),
    notes: text(),
    ...auditColumns,
  },
  (t) => [
    unique('price_registration_request_lines_tenant_id_id_key').on(t.tenantId, t.id),
    unique('price_registration_request_lines_position_key').on(t.requestId, t.position),
    prFk('price_registration_request_lines_registration_fk', t),
    foreignKey({
      name: 'price_registration_request_lines_request_fk',
      columns: [t.tenantId, t.requestId],
      foreignColumns: [priceRegistrationRequests.tenantId, priceRegistrationRequests.id],
    }),
    foreignKey({
      name: 'price_registration_request_lines_item_fk',
      columns: [t.tenantId, t.itemId],
      foreignColumns: [priceRegistrationItems.tenantId, priceRegistrationItems.id],
    }),
    foreignKey({
      name: 'price_registration_request_lines_party_fk',
      columns: [t.tenantId, t.partyId],
      foreignColumns: [priceRegistrationParties.tenantId, priceRegistrationParties.id],
    }),
    foreignKey({
      name: 'price_registration_request_lines_from_party_fk',
      columns: [t.tenantId, t.fromPartyId],
      foreignColumns: [priceRegistrationParties.tenantId, priceRegistrationParties.id],
    }),
    check('price_registration_request_lines_position_check', sql`${t.position} > 0`),
    check(
      'price_registration_request_lines_values_check',
      sql`(${t.requestedQuantity} is null or ${t.requestedQuantity} > 0)
        and (${t.approvedQuantity} is null or ${t.approvedQuantity} >= 0)
        and (${t.requestedUnitPrice} is null or ${t.requestedUnitPrice} >= 0)
        and (${t.marketUnitPrice} is null or ${t.marketUnitPrice} >= 0)
        and (${t.approvedUnitPrice} is null or ${t.approvedUnitPrice} >= 0)`,
    ),
    check(
      'price_registration_request_lines_parties_check',
      sql`${t.fromPartyId} is null or ${t.fromPartyId} is distinct from ${t.partyId}`,
    ),
    index('price_registration_request_lines_request_idx').on(t.tenantId, t.requestId),
    index('price_registration_request_lines_item_idx').on(t.tenantId, t.itemId),
  ],
);

/** Tramitação do procedimento (somente inserção). */
export const priceRegistrationRequestSteps = contracts.table(
  'price_registration_request_steps',
  {
    id: pk(),
    tenantId: tenantId(),
    priceRegistrationId: uuid().notNull(),
    requestId: uuid().notNull(),
    stepCode: text(),
    action: text().notNull(),
    opinionKind: text(),
    fromStatus: text(),
    toStatus: text(),
    assignedRoleCode: text(),
    dueOn: date({ mode: 'string' }),
    text: text().notNull(),
    documentId: uuid(),
    createdAt: tstz().defaultNow().notNull(),
    createdBy: uuid(),
  },
  (t) => [
    unique('price_registration_request_steps_tenant_id_id_key').on(t.tenantId, t.id),
    prFk('price_registration_request_steps_registration_fk', t),
    foreignKey({
      name: 'price_registration_request_steps_request_fk',
      columns: [t.tenantId, t.requestId],
      foreignColumns: [priceRegistrationRequests.tenantId, priceRegistrationRequests.id],
    }),
    check(
      'price_registration_request_steps_action_check',
      sql`${t.action} in (${oneOf(PR_STEP_ACTIONS)})`,
    ),
    check(
      'price_registration_request_steps_opinion_check',
      sql`(${t.action} = 'manifestacao') = (${t.opinionKind} is not null)
        and (${t.opinionKind} is null or ${t.opinionKind} in (${oneOf(PR_OPINION_KINDS)}))`,
    ),
    check('price_registration_request_steps_text_check', sql`length(btrim(${t.text})) >= 3`),
    index('price_registration_request_steps_request_idx').on(t.tenantId, t.requestId, t.createdAt),
  ],
);

/* ------------------------------------------------------------------------------------------ */
/* Livros de preço e de quantidades                                                           */
/* ------------------------------------------------------------------------------------------ */

/** Livro de preços do item (somente inserção), com data de efeito. */
export const priceRegistrationPriceEntries = contracts.table(
  'price_registration_price_entries',
  {
    id: pk(),
    tenantId: tenantId(),
    priceRegistrationId: uuid().notNull(),
    itemId: uuid().notNull(),
    kind: text().notNull(),
    unitPrice: unitPrice().notNull(),
    effectiveOn: date({ mode: 'string' }).notNull(),
    requestId: uuid(),
    correctsEntryId: uuid(),
    reason: text(),
    createdAt: tstz().defaultNow().notNull(),
    createdBy: uuid(),
  },
  (t) => [
    unique('price_registration_price_entries_tenant_id_id_key').on(t.tenantId, t.id),
    prFk('price_registration_price_entries_registration_fk', t),
    foreignKey({
      name: 'price_registration_price_entries_item_fk',
      columns: [t.tenantId, t.itemId],
      foreignColumns: [priceRegistrationItems.tenantId, priceRegistrationItems.id],
    }),
    foreignKey({
      name: 'price_registration_price_entries_request_fk',
      columns: [t.tenantId, t.requestId],
      foreignColumns: [priceRegistrationRequests.tenantId, priceRegistrationRequests.id],
    }),
    foreignKey({
      name: 'price_registration_price_entries_corrects_fk',
      columns: [t.tenantId, t.correctsEntryId],
      foreignColumns: [t.tenantId, t.id],
    }),
    check(
      'price_registration_price_entries_kind_check',
      sql`${t.kind} in (${oneOf(PR_PRICE_ENTRY_KINDS)})`,
    ),
    check('price_registration_price_entries_price_check', sql`${t.unitPrice} >= 0`),
    check(
      'price_registration_price_entries_source_check',
      sql`${t.kind} = 'original'
        or (${t.kind} = 'revisao' and ${t.requestId} is not null)
        or (${t.kind} = 'correcao' and ${t.correctsEntryId} is not null and nullif(btrim(${t.reason}), '') is not null)`,
    ),
    uniqueIndex('price_registration_price_entries_original_key')
      .on(t.itemId)
      .where(sql`${t.kind} = 'original'`),
    index('price_registration_price_entries_item_idx').on(t.tenantId, t.itemId, t.effectiveOn),
  ],
);

/**
 * Livro único de quantidades por item e por parte (somente inserção). `quantity` é sempre
 * positiva, e o tipo diz o efeito; na correção, tem sinal e soma ao mesmo saldo do lançamento
 * corrigido.
 */
export const priceRegistrationQuantityEntries = contracts.table(
  'price_registration_quantity_entries',
  {
    id: pk(),
    tenantId: tenantId(),
    priceRegistrationId: uuid().notNull(),
    itemId: uuid().notNull(),
    partyId: uuid().notNull(),
    kind: text().notNull(),
    quantity: quantity().notNull(),
    effectiveOn: date({ mode: 'string' }).notNull(),
    requestId: uuid(),
    requestLineId: uuid(),
    contractId: uuid(),
    contractItemId: uuid(),
    correctsEntryId: uuid(),
    reason: text(),
    documentId: uuid(),
    /** Chave de idempotência do lançamento (reenvio não duplica). */
    idempotencyKey: text(),
    createdAt: tstz().defaultNow().notNull(),
    createdBy: uuid(),
  },
  (t) => [
    unique('price_registration_quantity_entries_tenant_id_id_key').on(t.tenantId, t.id),
    prFk('price_registration_quantity_entries_registration_fk', t),
    foreignKey({
      name: 'price_registration_quantity_entries_item_fk',
      columns: [t.tenantId, t.itemId],
      foreignColumns: [priceRegistrationItems.tenantId, priceRegistrationItems.id],
    }),
    foreignKey({
      name: 'price_registration_quantity_entries_party_fk',
      columns: [t.tenantId, t.partyId],
      foreignColumns: [priceRegistrationParties.tenantId, priceRegistrationParties.id],
    }),
    foreignKey({
      name: 'price_registration_quantity_entries_request_fk',
      columns: [t.tenantId, t.requestId],
      foreignColumns: [priceRegistrationRequests.tenantId, priceRegistrationRequests.id],
    }),
    foreignKey({
      name: 'price_registration_quantity_entries_line_fk',
      columns: [t.tenantId, t.requestLineId],
      foreignColumns: [priceRegistrationRequestLines.tenantId, priceRegistrationRequestLines.id],
    }),
    foreignKey({
      name: 'price_registration_quantity_entries_contract_fk',
      columns: [t.tenantId, t.contractId],
      foreignColumns: [contractRecords.tenantId, contractRecords.id],
    }),
    foreignKey({
      name: 'price_registration_quantity_entries_contract_item_fk',
      columns: [t.tenantId, t.contractItemId],
      foreignColumns: [contractItems.tenantId, contractItems.id],
    }),
    foreignKey({
      name: 'price_registration_quantity_entries_corrects_fk',
      columns: [t.tenantId, t.correctsEntryId],
      foreignColumns: [t.tenantId, t.id],
    }),
    check(
      'price_registration_quantity_entries_kind_check',
      sql`${t.kind} in (${oneOf(PR_QUANTITY_ENTRY_KINDS)})`,
    ),
    check(
      'price_registration_quantity_entries_quantity_check',
      sql`(${t.kind} = 'correcao' and ${t.quantity} <> 0) or (${t.kind} <> 'correcao' and ${t.quantity} > 0)`,
    ),
    check(
      'price_registration_quantity_entries_source_check',
      sql`(${t.kind} <> 'correcao' or (${t.correctsEntryId} is not null and nullif(btrim(${t.reason}), '') is not null))
        and (${t.kind} not in ('consumo', 'estorno') or (${t.contractId} is not null and ${t.contractItemId} is not null))
        and (${t.kind} not in ('reserva', 'remanejamento_entrada', 'remanejamento_saida') or ${t.requestId} is not null)`,
    ),
    uniqueIndex('price_registration_quantity_entries_idempotency_key')
      .on(t.tenantId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} is not null`),
    index('price_registration_quantity_entries_item_idx').on(t.tenantId, t.itemId, t.partyId),
    index('price_registration_quantity_entries_contract_idx')
      .on(t.tenantId, t.contractId)
      .where(sql`${t.contractId} is not null`),
  ],
);

/* ------------------------------------------------------------------------------------------ */
/* Regras, documentos e histórico                                                             */
/* ------------------------------------------------------------------------------------------ */

/**
 * Limites e restrições de adesão por regulamento, com fundamento e vigência. Sem regra vigente
 * para o regulamento e a data, o sistema mostra "sem parâmetro configurado" e não calcula.
 */
export const priceRegistrationRules = contracts.table(
  'price_registration_rules',
  {
    id: pk(),
    tenantId: tenantId(),
    code: text().notNull(),
    name: text().notNull(),
    /** Regulamento a que a regra se aplica (nulo: regra geral da lei). */
    regulation: text(),
    legalBasis: text().notNull(),
    validFrom: date({ mode: 'string' }).notNull(),
    validTo: date({ mode: 'string' }),
    /** Limite por órgão aderente, em % da quantidade registrada (art. 86, § 4º). */
    perAgencyLimitPct: numeric({ precision: 7, scale: 4 }),
    /** Limite total das adesões, em múltiplos da quantidade registrada (art. 86, § 5º). */
    totalLimitMultiple: numeric({ precision: 7, scale: 4 }),
    /** Prazo para contratar depois da autorização da adesão (dias). */
    accessionContractDays: integer(),
    /** Prorrogação da ata renova os quantitativos? */
    renewsQuantitiesOnExtension: boolean().notNull().default(false),
    /** Órgão federal não adere a ata estadual, distrital ou municipal (art. 86, § 8º). */
    federalBlockedFromSubnational: boolean().notNull().default(true),
    /** Município só adere a ata municipal vinda de licitação (art. 86, § 3º, II). */
    municipalRequiresBidding: boolean().notNull().default(true),
    /** Aditivo de acréscimo em contrato decorrente consome saldo da ata? (D5) */
    additionsConsumeBalance: boolean().notNull().default(false),
    exceptions: text(),
    isSystem: boolean().notNull().default(false),
    active: boolean().notNull().default(true),
    ...auditColumns,
  },
  (t) => [
    unique('price_registration_rules_tenant_id_id_key').on(t.tenantId, t.id),
    unique('price_registration_rules_code_key').on(t.tenantId, t.code),
    check('price_registration_rules_code_format', sql`${t.code} ~ '^[a-z0-9_]{2,60}$'`),
    check(
      'price_registration_rules_period_check',
      sql`${t.validTo} is null or ${t.validTo} >= ${t.validFrom}`,
    ),
    check(
      'price_registration_rules_values_check',
      sql`(${t.perAgencyLimitPct} is null or ${t.perAgencyLimitPct} >= 0)
        and (${t.totalLimitMultiple} is null or ${t.totalLimitMultiple} >= 0)
        and (${t.accessionContractDays} is null or ${t.accessionContractDays} > 0)`,
    ),
  ],
);

/** Documentos da ata e dos procedimentos (mesmo comportamento dos documentos do contrato). */
export const priceRegistrationDocuments = contracts.table(
  'price_registration_documents',
  {
    id: pk(),
    tenantId: tenantId(),
    priceRegistrationId: uuid().notNull(),
    requestId: uuid(),
    kind: text().notNull(),
    title: text().notNull(),
    description: text(),
    documentDate: date({ mode: 'string' }),
    fileId: uuid().notNull(),
    version: integer().notNull().default(1),
    supersedesId: uuid(),
    status: text().notNull().default('current'),
    statusReason: text(),
    stage: text(),
    /** Publicação: veículo e referência informados (sem integração). */
    publicationVehicle: text(),
    publicationReference: text(),
    ...auditColumns,
    ...softDelete,
  },
  (t) => [
    unique('price_registration_documents_tenant_id_id_key').on(t.tenantId, t.id),
    prFk('price_registration_documents_registration_fk', t),
    foreignKey({
      name: 'price_registration_documents_request_fk',
      columns: [t.tenantId, t.requestId],
      foreignColumns: [priceRegistrationRequests.tenantId, priceRegistrationRequests.id],
    }),
    fileFk('price_registration_documents_file_fk', t, t.fileId),
    foreignKey({
      name: 'price_registration_documents_supersedes_fk',
      columns: [t.tenantId, t.supersedesId],
      foreignColumns: [t.tenantId, t.id],
    }),
    check(
      'price_registration_documents_kind_check',
      sql`${t.kind} in (${oneOf(PR_DOCUMENT_KINDS)})`,
    ),
    check(
      'price_registration_documents_stage_check',
      sql`${t.stage} is null or ${t.stage} in ('minuta', 'em_analise', 'aprovado', 'assinado', 'publicado')`,
    ),
    check(
      'price_registration_documents_status_check',
      sql`${t.status} in ('current', 'superseded', 'cancelled')`,
    ),
    uniqueIndex('price_registration_documents_supersedes_key')
      .on(t.supersedesId)
      .where(sql`${t.supersedesId} is not null`),
    index('price_registration_documents_registration_idx').on(t.tenantId, t.priceRegistrationId),
  ],
);

/** Histórico de todos os registros das atas, gravado pelos gatilhos (somente inserção). */
export const priceRegistrationHistory = contracts.table(
  'price_registration_history',
  {
    id: pk(),
    tenantId: tenantId(),
    priceRegistrationId: uuid(),
    recordType: text().notNull(),
    recordId: uuid().notNull(),
    action: text().notNull(),
    fromStatus: text(),
    toStatus: text(),
    changes: jsonb().notNull().default({}),
    reason: text(),
    actorUserId: uuid(),
    occurredAt: tstz().defaultNow().notNull(),
  },
  (t) => [
    check('price_registration_history_action_check', sql`${t.action} in ('created', 'updated')`),
    index('price_registration_history_registration_idx').on(
      t.tenantId,
      t.priceRegistrationId,
      t.occurredAt,
    ),
    index('price_registration_history_record_idx').on(t.tenantId, t.recordId, t.occurredAt),
  ],
);
