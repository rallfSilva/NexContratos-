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
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { auditColumns, pk, tstz } from '../core/_columns.js';
import { files } from '../core/platform.js';
import { organizationalUnits, organizations, tenants } from '../core/tenancy.js';
import {
  contractDocuments,
  contractItems,
  contractRecords,
  contracts,
  supplierBankAccounts,
  suppliers,
} from './index.js';
import {
  contractMeasurements,
  contractOccurrences,
  measurementItems,
  occurrenceCommunications,
} from './inspection.js';

/**
 * Acompanhamento financeiro dos contratos (fase 06): empenhos e movimentações, notas fiscais,
 * vínculo com as medições atestadas, liquidações, retenções, pagamentos e glosas.
 *
 * O NexContratos registra o que aconteceu no sistema contábil oficial; não emite empenho, não
 * liquida e não paga. Nenhum saldo é gravado em coluna: os valores entram por linhas somente de
 * inserção (movimentos, valoração da medição, retenções) ou por documentos cuja saída é um
 * estorno, e os saldos são visões calculadas pelo banco (migração 0010). Os gatilhos conferem
 * os limites com a linha do empenho, da nota ou da liquidação travada, então duas operações
 * simultâneas não ultrapassam o saldo.
 */

const tenantId = () =>
  uuid()
    .notNull()
    .references(() => tenants.id);

/** Lista SQL de valores permitidos para um CHECK (literais fixos, nunca dados do usuário). */
const oneOf = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

const money = () => numeric({ precision: 18, scale: 2 });

const contractFk = (name: string, t: { tenantId: AnyPgColumn; contractId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.tenantId, t.contractId],
    foreignColumns: [contractRecords.tenantId, contractRecords.id],
  });

const fileFk = (name: string, t: { tenantId: AnyPgColumn; fileId: AnyPgColumn }) =>
  foreignKey({
    name,
    columns: [t.tenantId, t.fileId],
    foreignColumns: [files.tenantId, files.id],
  });

/** Espécies de empenho (art. 60 da Lei 4.320/1964). */
export const COMMITMENT_KINDS = ['ordinario', 'estimativo', 'global'] as const;
/** Inscrição em restos a pagar: sempre informada, nunca presumida. */
export const RP_STATUSES = ['nao_inscrito', 'processado', 'nao_processado'] as const;
export const COMMITMENT_MOVEMENT_KINDS = [
  'inicial',
  'reforco',
  'anulacao_parcial',
  'anulacao_total',
  'estorno',
] as const;
export const INVOICE_KINDS = ['nfe', 'nfse', 'fatura', 'recibo', 'outro'] as const;
/** Situação da conferência da nota. A situação financeira é calculada (visão invoice_balances). */
export const INVOICE_STATUSES = [
  'recebida',
  'em_conferencia',
  'aguardando_atesto',
  'aguardando_correcao',
  'atestada',
  'rejeitada',
  'cancelada',
] as const;
/** Situações em que a nota ainda pode ser corrigida e ter itens e medições alterados. */
export const INVOICE_OPEN_STATUSES = ['recebida', 'em_conferencia', 'aguardando_correcao'] as const;
export const INVOICE_REVIEW_KINDS = [
  'conferencia',
  'inconsistencia',
  'correcao_solicitada',
  'encaminhamento',
  'atesto',
  'devolucao',
  'rejeicao',
  'cancelamento',
  'observacao',
] as const;
export const LIQUIDATION_STATUSES = ['registrada', 'estornada'] as const;
export const PAYMENT_STATUSES = ['registrado', 'estornado'] as const;
export const WITHHOLDING_TAXES = [
  'irrf',
  'csll_pis_cofins',
  'inss',
  'iss',
  'ibs',
  'cbs',
  'outro',
] as const;
export const GLOSA_STATUSES = [
  'proposta',
  'em_analise',
  'efetivada',
  'indeferida',
  'contestada',
  'mantida',
  'revertida',
  'cancelada',
] as const;
/** Glosas que reduzem o valor a liquidar (a revertida conta só a parte não revertida). */
export const GLOSA_EFFECTIVE_STATUSES = ['efetivada', 'contestada', 'mantida'] as const;

/* ------------------------------------------------------------------------------------------ */
/* Valoração da medição atestada                                                              */
/* ------------------------------------------------------------------------------------------ */

/**
 * Valor de cada item de medição no momento do atesto: quantidade aceita × preço unitário do item
 * do contrato, congelados. Gravada só pelo gatilho do atesto (a aplicação não insere). Itens de
 * medição sem item do contrato não são valorados.
 */
export const measurementValuations = contracts.table(
  'measurement_valuations',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    measurementId: uuid().notNull(),
    measurementItemId: uuid().notNull(),
    contractItemId: uuid().notNull(),
    acceptedQuantity: numeric({ precision: 18, scale: 4 }).notNull(),
    unitPrice: numeric({ precision: 18, scale: 4 }).notNull(),
    amount: money().notNull(),
    createdAt: tstz().defaultNow().notNull(),
  },
  (t) => [
    unique('measurement_valuations_tenant_id_id_key').on(t.tenantId, t.id),
    unique('measurement_valuations_item_key').on(t.measurementItemId),
    contractFk('measurement_valuations_contract_fk', t),
    foreignKey({
      name: 'measurement_valuations_measurement_fk',
      columns: [t.tenantId, t.measurementId],
      foreignColumns: [contractMeasurements.tenantId, contractMeasurements.id],
    }),
    foreignKey({
      name: 'measurement_valuations_item_fk',
      columns: [t.tenantId, t.measurementItemId],
      foreignColumns: [measurementItems.tenantId, measurementItems.id],
    }),
    foreignKey({
      name: 'measurement_valuations_contract_item_fk',
      columns: [t.tenantId, t.contractItemId],
      foreignColumns: [contractItems.tenantId, contractItems.id],
    }),
    check(
      'measurement_valuations_values_check',
      sql`${t.acceptedQuantity} >= 0 and ${t.unitPrice} >= 0 and ${t.amount} >= 0`,
    ),
    index('measurement_valuations_measurement_idx').on(t.tenantId, t.measurementId),
    index('measurement_valuations_contract_item_idx').on(t.tenantId, t.contractItemId),
  ],
);

/* ------------------------------------------------------------------------------------------ */
/* Empenhos                                                                                   */
/* ------------------------------------------------------------------------------------------ */

/**
 * Nota de empenho emitida no sistema contábil e registrada aqui para acompanhamento. Valor
 * original, atual e saldo vêm dos movimentos (visão commitment_balances).
 */
export const commitments = contracts.table(
  'commitments',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    /** Entidade (CNPJ) que emitiu o empenho. */
    organizationId: uuid().notNull(),
    /** Unidade gestora (código SIAFI/UASG na unidade). */
    managingUnitId: uuid(),
    supplierId: uuid().notNull(),
    number: text().notNull(),
    year: integer().notNull(),
    issuedOn: date({ mode: 'string' }).notNull(),
    kind: text().notNull(),
    processNumber: text(),
    budgetUnit: text(),
    /** Funcional programática / programa de trabalho. */
    programWork: text(),
    /** Natureza da despesa no formato c.g.mm.ee com desdobramento opcional. */
    expenseNature: text(),
    fundingSource: text(),
    allocationCode: text(),
    description: text(),
    documentId: uuid(),
    rpStatus: text().notNull().default('nao_inscrito'),
    rpInscribedOn: date({ mode: 'string' }),
    rpDocument: text(),
    /** Motivo da última alteração cadastral (gravado no histórico). */
    statusReason: text(),
    version: integer().notNull().default(1),
    ...auditColumns,
  },
  (t) => [
    unique('commitments_tenant_id_id_key').on(t.tenantId, t.id),
    unique('commitments_number_key').on(t.tenantId, t.organizationId, t.year, t.number),
    contractFk('commitments_contract_fk', t),
    foreignKey({
      name: 'commitments_organization_fk',
      columns: [t.tenantId, t.organizationId],
      foreignColumns: [organizations.tenantId, organizations.id],
    }),
    foreignKey({
      name: 'commitments_managing_unit_fk',
      columns: [t.tenantId, t.managingUnitId],
      foreignColumns: [organizationalUnits.tenantId, organizationalUnits.id],
    }),
    foreignKey({
      name: 'commitments_supplier_fk',
      columns: [t.tenantId, t.supplierId],
      foreignColumns: [suppliers.tenantId, suppliers.id],
    }),
    foreignKey({
      name: 'commitments_document_fk',
      columns: [t.tenantId, t.documentId],
      foreignColumns: [contractDocuments.tenantId, contractDocuments.id],
    }),
    check('commitments_kind_check', sql`${t.kind} in (${oneOf(COMMITMENT_KINDS)})`),
    check('commitments_rp_status_check', sql`${t.rpStatus} in (${oneOf(RP_STATUSES)})`),
    check(
      'commitments_rp_check',
      sql`${t.rpStatus} = 'nao_inscrito' or ${t.rpInscribedOn} is not null`,
    ),
    check(
      'commitments_year_check',
      sql`${t.year} between 2000 and 2200 and ${t.year} = extract(year from ${t.issuedOn})::integer`,
    ),
    check('commitments_number_check', sql`length(trim(${t.number})) > 0`),
    check(
      'commitments_expense_nature_format',
      sql`${t.expenseNature} is null or ${t.expenseNature} ~ '^[0-9]\\.[0-9]\\.[0-9]{2}\\.[0-9]{2}(\\.[0-9]{2})?$'`,
    ),
    index('commitments_contract_idx').on(t.tenantId, t.contractId, t.year),
    index('commitments_year_idx').on(t.tenantId, t.year),
  ],
);

/**
 * Movimentos do empenho (somente inserção): inicial, reforço, anulação parcial ou total e estorno
 * de movimento lançado por engano. O valor tem sinal; o empenhado é a soma.
 */
export const commitmentMovements = contracts.table(
  'commitment_movements',
  {
    id: pk(),
    tenantId: tenantId(),
    commitmentId: uuid().notNull(),
    contractId: uuid().notNull(),
    kind: text().notNull(),
    documentNumber: text(),
    movedOn: date({ mode: 'string' }).notNull(),
    amount: money().notNull(),
    reversesMovementId: uuid(),
    justification: text(),
    documentId: uuid(),
    createdAt: tstz().defaultNow().notNull(),
    createdBy: uuid(),
  },
  (t) => [
    unique('commitment_movements_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'commitment_movements_commitment_fk',
      columns: [t.tenantId, t.commitmentId],
      foreignColumns: [commitments.tenantId, commitments.id],
    }),
    contractFk('commitment_movements_contract_fk', t),
    foreignKey({
      name: 'commitment_movements_reverses_fk',
      columns: [t.tenantId, t.reversesMovementId],
      foreignColumns: [t.tenantId, t.id],
    }),
    foreignKey({
      name: 'commitment_movements_document_fk',
      columns: [t.tenantId, t.documentId],
      foreignColumns: [contractDocuments.tenantId, contractDocuments.id],
    }),
    check(
      'commitment_movements_kind_check',
      sql`${t.kind} in (${oneOf(COMMITMENT_MOVEMENT_KINDS)})`,
    ),
    check(
      'commitment_movements_sign_check',
      sql`(${t.kind} in ('inicial', 'reforco') and ${t.amount} > 0)
        or (${t.kind} in ('anulacao_parcial', 'anulacao_total') and ${t.amount} < 0)
        or (${t.kind} = 'estorno' and ${t.amount} <> 0)`,
    ),
    check(
      'commitment_movements_reversal_check',
      sql`(${t.kind} = 'estorno') = (${t.reversesMovementId} is not null)`,
    ),
    check(
      'commitment_movements_justification_check',
      sql`${t.kind} = 'inicial' or length(trim(coalesce(${t.justification}, ''))) > 0`,
    ),
    uniqueIndex('commitment_movements_initial_key')
      .on(t.commitmentId)
      .where(sql`${t.kind} = 'inicial'`),
    uniqueIndex('commitment_movements_reversal_key')
      .on(t.reversesMovementId)
      .where(sql`${t.reversesMovementId} is not null`),
    index('commitment_movements_commitment_idx').on(t.tenantId, t.commitmentId, t.movedOn),
    index('commitment_movements_contract_idx').on(t.tenantId, t.contractId),
  ],
);

/** Vínculo opcional do empenho com itens do contrato (valor previsto por item). */
export const commitmentItems = contracts.table(
  'commitment_items',
  {
    id: pk(),
    tenantId: tenantId(),
    commitmentId: uuid().notNull(),
    contractItemId: uuid().notNull(),
    amount: money().notNull(),
    createdAt: tstz().defaultNow().notNull(),
    createdBy: uuid(),
  },
  (t) => [
    unique('commitment_items_tenant_id_id_key').on(t.tenantId, t.id),
    unique('commitment_items_item_key').on(t.commitmentId, t.contractItemId),
    foreignKey({
      name: 'commitment_items_commitment_fk',
      columns: [t.tenantId, t.commitmentId],
      foreignColumns: [commitments.tenantId, commitments.id],
    }),
    foreignKey({
      name: 'commitment_items_contract_item_fk',
      columns: [t.tenantId, t.contractItemId],
      foreignColumns: [contractItems.tenantId, contractItems.id],
    }),
    check('commitment_items_amount_check', sql`${t.amount} > 0`),
  ],
);

/* ------------------------------------------------------------------------------------------ */
/* Notas fiscais e documentos de cobrança                                                     */
/* ------------------------------------------------------------------------------------------ */

export const invoices = contracts.table(
  'invoices',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    supplierId: uuid().notNull(),
    kind: text().notNull(),
    number: text().notNull(),
    series: text().notNull().default(''),
    accessKey: text(),
    /** CNPJ ou CPF do emitente (só dígitos), conferido contra o fornecedor do contrato. */
    issuerTaxId: text(),
    /** Justificativa quando o emitente não é o fornecedor do contrato (ex.: filial). */
    issuerMismatchReason: text(),
    issuedOn: date({ mode: 'string' }).notNull(),
    receivedOn: date({ mode: 'string' }).notNull(),
    /** Competência: primeiro dia do mês. */
    competence: date({ mode: 'string' }),
    periodStart: date({ mode: 'string' }),
    periodEnd: date({ mode: 'string' }),
    grossAmount: money().notNull(),
    discountAmount: money().notNull().default('0'),
    /** Retenções informadas pelo fornecedor na nota (as apuradas ficam na liquidação). */
    reportedWithholdingsAmount: money().notNull().default('0'),
    netAmount: money()
      .notNull()
      .generatedAlwaysAs(sql`gross_amount - discount_amount - reported_withholdings_amount`),
    description: text(),
    fileId: uuid(),
    status: text().notNull().default('recebida'),
    statusReason: text(),
    /** Valor atestado (para nota sem medição; com medição vale a soma alocada). */
    attestedAmount: money(),
    attestOpinion: text(),
    attestedAt: tstz(),
    attestedBy: uuid(),
    version: integer().notNull().default(1),
    ...auditColumns,
  },
  (t) => [
    unique('invoices_tenant_id_id_key').on(t.tenantId, t.id),
    contractFk('invoices_contract_fk', t),
    foreignKey({
      name: 'invoices_supplier_fk',
      columns: [t.tenantId, t.supplierId],
      foreignColumns: [suppliers.tenantId, suppliers.id],
    }),
    fileFk('invoices_file_fk', t),
    check('invoices_kind_check', sql`${t.kind} in (${oneOf(INVOICE_KINDS)})`),
    check('invoices_status_check', sql`${t.status} in (${oneOf(INVOICE_STATUSES)})`),
    check('invoices_number_check', sql`length(trim(${t.number})) > 0`),
    check(
      'invoices_access_key_format',
      sql`${t.accessKey} is null
        or (${t.kind} = 'nfe' and ${t.accessKey} ~ '^[0-9]{44}$')
        or (${t.kind} = 'nfse' and ${t.accessKey} ~ '^[0-9]{50}$')`,
    ),
    check(
      'invoices_issuer_tax_id_format',
      sql`${t.issuerTaxId} is null or ${t.issuerTaxId} ~ '^([0-9]{11}|[0-9A-Z]{12}[0-9]{2})$'`,
    ),
    check(
      'invoices_amounts_check',
      sql`${t.grossAmount} > 0 and ${t.discountAmount} >= 0 and ${t.reportedWithholdingsAmount} >= 0
        and ${t.discountAmount} + ${t.reportedWithholdingsAmount} <= ${t.grossAmount}`,
    ),
    check('invoices_dates_check', sql`${t.receivedOn} >= ${t.issuedOn}`),
    check(
      'invoices_period_check',
      sql`${t.periodStart} is null or ${t.periodEnd} is null or ${t.periodEnd} >= ${t.periodStart}`,
    ),
    check(
      'invoices_competence_check',
      sql`${t.competence} is null or extract(day from ${t.competence}) = 1`,
    ),
    check(
      'invoices_attested_check',
      sql`${t.status} <> 'atestada' or (${t.attestedAt} is not null and ${t.attestedBy} is not null
        and ${t.attestOpinion} is not null and ${t.attestedAmount} is not null)`,
    ),
    check(
      'invoices_attested_amount_check',
      sql`${t.attestedAmount} is null or (${t.attestedAmount} >= 0 and ${t.attestedAmount} <= ${t.grossAmount} - ${t.discountAmount})`,
    ),
    check(
      'invoices_reason_check',
      sql`${t.status} not in ('rejeitada', 'cancelada', 'aguardando_correcao') or ${t.statusReason} is not null`,
    ),
    uniqueIndex('invoices_number_key')
      .on(t.tenantId, t.supplierId, t.kind, t.series, t.number)
      .where(sql`${t.status} not in ('rejeitada', 'cancelada')`),
    uniqueIndex('invoices_access_key_key')
      .on(t.tenantId, t.accessKey)
      .where(sql`${t.accessKey} is not null and ${t.status} not in ('rejeitada', 'cancelada')`),
    index('invoices_contract_idx').on(t.tenantId, t.contractId, t.receivedOn),
    index('invoices_status_idx').on(t.tenantId, t.status),
  ],
);

/** Itens da nota (opcionais): usados quando a nota é atestada sem medição (compras). */
export const invoiceItems = contracts.table(
  'invoice_items',
  {
    id: pk(),
    tenantId: tenantId(),
    invoiceId: uuid().notNull(),
    contractItemId: uuid(),
    description: text().notNull(),
    quantity: numeric({ precision: 18, scale: 4 }).notNull(),
    unitPrice: numeric({ precision: 18, scale: 4 }).notNull(),
    amount: money()
      .notNull()
      .generatedAlwaysAs(sql`round(quantity * unit_price, 2)`),
    ...auditColumns,
  },
  (t) => [
    unique('invoice_items_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'invoice_items_invoice_fk',
      columns: [t.tenantId, t.invoiceId],
      foreignColumns: [invoices.tenantId, invoices.id],
    }),
    foreignKey({
      name: 'invoice_items_contract_item_fk',
      columns: [t.tenantId, t.contractItemId],
      foreignColumns: [contractItems.tenantId, contractItems.id],
    }),
    check('invoice_items_values_check', sql`${t.quantity} > 0 and ${t.unitPrice} >= 0`),
    index('invoice_items_invoice_idx').on(t.tenantId, t.invoiceId),
  ],
);

/** Conferência, inconsistências, encaminhamentos e decisões sobre a nota (somente inserção). */
export const invoiceReviews = contracts.table(
  'invoice_reviews',
  {
    id: pk(),
    tenantId: tenantId(),
    invoiceId: uuid().notNull(),
    contractId: uuid().notNull(),
    kind: text().notNull(),
    notes: text().notNull(),
    createdAt: tstz().defaultNow().notNull(),
    createdBy: uuid(),
  },
  (t) => [
    unique('invoice_reviews_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'invoice_reviews_invoice_fk',
      columns: [t.tenantId, t.invoiceId],
      foreignColumns: [invoices.tenantId, invoices.id],
    }),
    contractFk('invoice_reviews_contract_fk', t),
    check('invoice_reviews_kind_check', sql`${t.kind} in (${oneOf(INVOICE_REVIEW_KINDS)})`),
    check('invoice_reviews_notes_check', sql`length(trim(${t.notes})) > 0`),
    index('invoice_reviews_invoice_idx').on(t.tenantId, t.invoiceId, t.createdAt),
  ],
);

/** Nota x medição atestada, com o valor alocado (N:N). */
export const invoiceMeasurements = contracts.table(
  'invoice_measurements',
  {
    id: pk(),
    tenantId: tenantId(),
    invoiceId: uuid().notNull(),
    measurementId: uuid().notNull(),
    contractId: uuid().notNull(),
    amount: money().notNull(),
    createdAt: tstz().defaultNow().notNull(),
    createdBy: uuid(),
  },
  (t) => [
    unique('invoice_measurements_tenant_id_id_key').on(t.tenantId, t.id),
    unique('invoice_measurements_pair_key').on(t.invoiceId, t.measurementId),
    foreignKey({
      name: 'invoice_measurements_invoice_fk',
      columns: [t.tenantId, t.invoiceId],
      foreignColumns: [invoices.tenantId, invoices.id],
    }),
    foreignKey({
      name: 'invoice_measurements_measurement_fk',
      columns: [t.tenantId, t.measurementId],
      foreignColumns: [contractMeasurements.tenantId, contractMeasurements.id],
    }),
    contractFk('invoice_measurements_contract_fk', t),
    check('invoice_measurements_amount_check', sql`${t.amount} > 0`),
    index('invoice_measurements_measurement_idx').on(t.tenantId, t.measurementId),
  ],
);

/* ------------------------------------------------------------------------------------------ */
/* Liquidação, retenções e pagamentos                                                         */
/* ------------------------------------------------------------------------------------------ */

/** Registro da liquidação feita no sistema contábil: uma nota atestada contra um empenho. */
export const liquidations = contracts.table(
  'liquidations',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    invoiceId: uuid().notNull(),
    commitmentId: uuid().notNull(),
    documentNumber: text().notNull(),
    liquidatedOn: date({ mode: 'string' }).notNull(),
    grossAmount: money().notNull(),
    /** Deduções que não serão pagas (descontos, compensações); retenções ficam em withholdings. */
    deductionsAmount: money().notNull().default('0'),
    notes: text(),
    fileId: uuid(),
    status: text().notNull().default('registrada'),
    statusReason: text(),
    reversedAt: tstz(),
    reversedBy: uuid(),
    version: integer().notNull().default(1),
    ...auditColumns,
  },
  (t) => [
    unique('liquidations_tenant_id_id_key').on(t.tenantId, t.id),
    contractFk('liquidations_contract_fk', t),
    foreignKey({
      name: 'liquidations_invoice_fk',
      columns: [t.tenantId, t.invoiceId],
      foreignColumns: [invoices.tenantId, invoices.id],
    }),
    foreignKey({
      name: 'liquidations_commitment_fk',
      columns: [t.tenantId, t.commitmentId],
      foreignColumns: [commitments.tenantId, commitments.id],
    }),
    fileFk('liquidations_file_fk', t),
    check('liquidations_status_check', sql`${t.status} in (${oneOf(LIQUIDATION_STATUSES)})`),
    check(
      'liquidations_amounts_check',
      sql`${t.grossAmount} > 0 and ${t.deductionsAmount} >= 0 and ${t.deductionsAmount} <= ${t.grossAmount}`,
    ),
    check('liquidations_document_check', sql`length(trim(${t.documentNumber})) > 0`),
    check(
      'liquidations_reversal_check',
      sql`${t.status} <> 'estornada' or (${t.statusReason} is not null and ${t.reversedAt} is not null and ${t.reversedBy} is not null)`,
    ),
    index('liquidations_contract_idx').on(t.tenantId, t.contractId, t.liquidatedOn),
    index('liquidations_invoice_idx').on(t.tenantId, t.invoiceId),
    index('liquidations_commitment_idx').on(t.tenantId, t.commitmentId),
  ],
);

/** Tipos de retenção do órgão. Sem alíquota fixa: quem registra informa base, alíquota e valor. */
export const withholdingTypes = contracts.table(
  'withholding_types',
  {
    id: pk(),
    tenantId: tenantId(),
    code: text().notNull(),
    name: text().notNull(),
    tax: text().notNull(),
    description: text(),
    active: boolean().notNull().default(true),
    isSystem: boolean().notNull().default(false),
    ...auditColumns,
  },
  (t) => [
    unique('withholding_types_tenant_id_id_key').on(t.tenantId, t.id),
    unique('withholding_types_code_key').on(t.tenantId, t.code),
    check('withholding_types_tax_check', sql`${t.tax} in (${oneOf(WITHHOLDING_TAXES)})`),
    check('withholding_types_code_format', sql`${t.code} ~ '^[a-z0-9_]{2,40}$'`),
  ],
);

/** Retenções apuradas na liquidação (somente inserção; correção é estornar a liquidação). */
export const withholdings = contracts.table(
  'withholdings',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    liquidationId: uuid().notNull(),
    withholdingTypeId: uuid().notNull(),
    baseAmount: money().notNull(),
    /** Alíquota informada, em percentual. */
    rate: numeric({ precision: 9, scale: 4 }),
    amount: money().notNull(),
    withheldOn: date({ mode: 'string' }).notNull(),
    notes: text(),
    createdAt: tstz().defaultNow().notNull(),
    createdBy: uuid(),
  },
  (t) => [
    unique('withholdings_tenant_id_id_key').on(t.tenantId, t.id),
    contractFk('withholdings_contract_fk', t),
    foreignKey({
      name: 'withholdings_liquidation_fk',
      columns: [t.tenantId, t.liquidationId],
      foreignColumns: [liquidations.tenantId, liquidations.id],
    }),
    foreignKey({
      name: 'withholdings_type_fk',
      columns: [t.tenantId, t.withholdingTypeId],
      foreignColumns: [withholdingTypes.tenantId, withholdingTypes.id],
    }),
    check(
      'withholdings_values_check',
      sql`${t.baseAmount} >= 0 and ${t.amount} > 0 and (${t.rate} is null or (${t.rate} >= 0 and ${t.rate} <= 100))`,
    ),
    index('withholdings_liquidation_idx').on(t.tenantId, t.liquidationId),
  ],
);

/**
 * Registro do pagamento (ordem bancária ou equivalente) feito pelo órgão. Não é uma transferência:
 * o NexContratos não movimenta dinheiro. Bruto = líquido ao fornecedor + retenções quitadas.
 */
export const payments = contracts.table(
  'payments',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    liquidationId: uuid().notNull(),
    documentNumber: text().notNull(),
    paidOn: date({ mode: 'string' }).notNull(),
    netAmount: money().notNull(),
    withheldAmount: money().notNull().default('0'),
    grossAmount: money()
      .notNull()
      .generatedAlwaysAs(sql`net_amount + withheld_amount`),
    bankAccountId: uuid(),
    fundingSource: text(),
    /** Justificativa de pagamento fora da ordem cronológica (art. 141 da Lei 14.133/2021). */
    outOfOrderReason: text(),
    fileId: uuid(),
    status: text().notNull().default('registrado'),
    statusReason: text(),
    reversedAt: tstz(),
    reversedBy: uuid(),
    version: integer().notNull().default(1),
    ...auditColumns,
  },
  (t) => [
    unique('payments_tenant_id_id_key').on(t.tenantId, t.id),
    contractFk('payments_contract_fk', t),
    foreignKey({
      name: 'payments_liquidation_fk',
      columns: [t.tenantId, t.liquidationId],
      foreignColumns: [liquidations.tenantId, liquidations.id],
    }),
    foreignKey({
      name: 'payments_bank_account_fk',
      columns: [t.tenantId, t.bankAccountId],
      foreignColumns: [supplierBankAccounts.tenantId, supplierBankAccounts.id],
    }),
    fileFk('payments_file_fk', t),
    check('payments_status_check', sql`${t.status} in (${oneOf(PAYMENT_STATUSES)})`),
    check(
      'payments_amounts_check',
      sql`${t.netAmount} >= 0 and ${t.withheldAmount} >= 0 and ${t.netAmount} + ${t.withheldAmount} > 0`,
    ),
    check('payments_document_check', sql`length(trim(${t.documentNumber})) > 0`),
    check(
      'payments_reversal_check',
      sql`${t.status} <> 'estornado' or (${t.statusReason} is not null and ${t.reversedAt} is not null and ${t.reversedBy} is not null)`,
    ),
    index('payments_contract_idx').on(t.tenantId, t.contractId, t.paidOn),
    index('payments_liquidation_idx').on(t.tenantId, t.liquidationId),
  ],
);

/* ------------------------------------------------------------------------------------------ */
/* Glosas                                                                                     */
/* ------------------------------------------------------------------------------------------ */

/**
 * Glosa por execução inadequada: proposta, análise, decisão, contestação e reversão, cada passo
 * com responsável. Nunca nasce sozinha de uma ocorrência.
 */
export const glosas = contracts.table(
  'glosas',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    number: integer().notNull().default(0),
    year: integer().notNull().default(0),
    contractItemId: uuid(),
    measurementId: uuid(),
    invoiceId: uuid(),
    occurrenceId: uuid(),
    communicationId: uuid(),
    reason: text().notNull(),
    legalBasis: text(),
    amount: money().notNull(),
    reversalAmount: money(),
    /** Valor que reduz o liquidável: efetivada, contestada ou mantida; revertida só o restante. */
    effectiveAmount: money()
      .notNull()
      .generatedAlwaysAs(
        sql`case when status in ('efetivada', 'contestada', 'mantida') then amount when status = 'revertida' then amount - coalesce(reversal_amount, 0) else 0 end`,
      ),
    analysisNotes: text(),
    analyzedAt: tstz(),
    analyzedBy: uuid(),
    decisionNotes: text(),
    decidedAt: tstz(),
    decidedBy: uuid(),
    contestNotes: text(),
    contestedAt: tstz(),
    reversalReason: text(),
    reversedAt: tstz(),
    reversedBy: uuid(),
    fileId: uuid(),
    status: text().notNull().default('proposta'),
    statusReason: text(),
    version: integer().notNull().default(1),
    ...auditColumns,
  },
  (t) => [
    unique('glosas_tenant_id_id_key').on(t.tenantId, t.id),
    unique('glosas_number_key').on(t.contractId, t.year, t.number),
    contractFk('glosas_contract_fk', t),
    foreignKey({
      name: 'glosas_contract_item_fk',
      columns: [t.tenantId, t.contractItemId],
      foreignColumns: [contractItems.tenantId, contractItems.id],
    }),
    foreignKey({
      name: 'glosas_measurement_fk',
      columns: [t.tenantId, t.measurementId],
      foreignColumns: [contractMeasurements.tenantId, contractMeasurements.id],
    }),
    foreignKey({
      name: 'glosas_invoice_fk',
      columns: [t.tenantId, t.invoiceId],
      foreignColumns: [invoices.tenantId, invoices.id],
    }),
    foreignKey({
      name: 'glosas_occurrence_fk',
      columns: [t.tenantId, t.occurrenceId],
      foreignColumns: [contractOccurrences.tenantId, contractOccurrences.id],
    }),
    foreignKey({
      name: 'glosas_communication_fk',
      columns: [t.tenantId, t.communicationId],
      foreignColumns: [occurrenceCommunications.tenantId, occurrenceCommunications.id],
    }),
    fileFk('glosas_file_fk', t),
    check('glosas_status_check', sql`${t.status} in (${oneOf(GLOSA_STATUSES)})`),
    check('glosas_amount_check', sql`${t.amount} > 0`),
    check('glosas_reason_text_check', sql`length(trim(${t.reason})) > 0`),
    check(
      'glosas_analysis_check',
      sql`${t.status} in ('proposta', 'cancelada') or (${t.analyzedAt} is not null and ${t.analyzedBy} is not null)`,
    ),
    check(
      'glosas_decided_check',
      sql`${t.status} in ('proposta', 'em_analise', 'cancelada')
        or (${t.decidedAt} is not null and ${t.decidedBy} is not null and ${t.decisionNotes} is not null)`,
    ),
    check(
      'glosas_contest_check',
      sql`${t.status} not in ('contestada', 'mantida') or (${t.contestNotes} is not null and ${t.contestedAt} is not null)`,
    ),
    check(
      'glosas_reversal_check',
      sql`${t.status} <> 'revertida' or (${t.reversalAmount} is not null and ${t.reversalAmount} > 0
        and ${t.reversalAmount} <= ${t.amount} and ${t.reversalReason} is not null
        and ${t.reversedAt} is not null and ${t.reversedBy} is not null)`,
    ),
    check('glosas_cancel_check', sql`${t.status} <> 'cancelada' or ${t.statusReason} is not null`),
    index('glosas_contract_idx').on(t.tenantId, t.contractId, t.status),
    index('glosas_invoice_idx').on(t.tenantId, t.invoiceId),
    index('glosas_measurement_idx').on(t.tenantId, t.measurementId),
  ],
);
