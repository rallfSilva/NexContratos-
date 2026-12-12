import { sql } from 'drizzle-orm';
import { check, date, foreignKey, index, integer, text, unique, uuid } from 'drizzle-orm/pg-core';
import { auditColumns, pk, tstz } from '../core/_columns.js';
import { numeric } from 'drizzle-orm/pg-core';
import { tenants } from '../core/tenancy.js';
import { contractDocuments, contractItems, contractRecords, contracts } from './index.js';
import { invoices } from './finance.js';
import { contractMeasurements } from './inspection.js';
import { portalAccounts } from './portal.js';

/**
 * Fase 13, entrega 4: obrigações do contrato, solicitações à contratada e análise dos documentos
 * que ela envia pelo portal. A contratada envia, responde e informa; quem decide é o servidor.
 */

const tenantId = () =>
  uuid()
    .notNull()
    .references(() => tenants.id);

const oneOf = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));
const filled = (col: unknown, min = 5) =>
  sql`length(btrim(coalesce(${col}, ''))) >= ${sql.raw(String(min))}`;

export const OBLIGATION_PERIODICITIES = ['unica', 'mensal', 'trimestral', 'anual'] as const;
export const OBLIGATION_STATUSES = [
  'pendente',
  'em_andamento',
  'aguardando_comprovacao',
  'em_analise',
  'cumprida',
  'cumprida_parcialmente',
  'nao_cumprida',
  'em_esclarecimento',
] as const;
/** Situações que só servidor com `contracts:obligation:validate` grava. */
export const OBLIGATION_FINAL_STATUSES = [
  'cumprida',
  'cumprida_parcialmente',
  'nao_cumprida',
] as const;

export const REQUEST_KINDS = ['documento', 'esclarecimento', 'comprovacao_obrigacao'] as const;
export const REQUEST_STATUSES = [
  'aguardando_envio',
  'respondida',
  'em_analise',
  'atendida',
  'complementacao',
  'nao_atendida',
  'cancelada',
] as const;

export const ACTOR_TYPES = ['user', 'external'] as const;
export const DOCUMENT_REVIEW_DECISIONS = ['aprovado', 'rejeitado', 'complementacao'] as const;

/** Obrigação do contrato (registro leve): o que cumprir, como se comprova e até quando. */
export const contractObligations = contracts.table(
  'contract_obligations',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    number: integer().notNull(),
    title: text().notNull(),
    description: text(),
    criterion: text().notNull(),
    periodicity: text().notNull().default('unica'),
    dueOn: date({ mode: 'string' }).notNull(),
    contractItemId: uuid(),
    stage: text(),
    evidenceRequired: text(),
    status: text().notNull().default('pendente'),
    statusReason: text(),
    validatedAt: tstz(),
    validatedBy: uuid(),
    ...auditColumns,
  },
  (t) => [
    unique('contract_obligations_tenant_id_id_key').on(t.tenantId, t.id),
    unique('contract_obligations_number_key').on(t.tenantId, t.contractId, t.number),
    foreignKey({
      name: 'contract_obligations_contract_fk',
      columns: [t.tenantId, t.contractId],
      foreignColumns: [contractRecords.tenantId, contractRecords.id],
    }),
    foreignKey({
      name: 'contract_obligations_item_fk',
      columns: [t.tenantId, t.contractItemId],
      foreignColumns: [contractItems.tenantId, contractItems.id],
    }),
    check('contract_obligations_number_check', sql`${t.number} > 0`),
    check('contract_obligations_title_check', filled(t.title, 3)),
    check('contract_obligations_criterion_check', filled(t.criterion, 3)),
    check(
      'contract_obligations_periodicity_check',
      sql`${t.periodicity} in (${oneOf(OBLIGATION_PERIODICITIES)})`,
    ),
    check('contract_obligations_status_check', sql`${t.status} in (${oneOf(OBLIGATION_STATUSES)})`),
    check(
      'contract_obligations_reason_check',
      sql`${t.status} not in ('cumprida_parcialmente', 'nao_cumprida', 'em_esclarecimento') or ${filled(t.statusReason)}`,
    ),
    check(
      'contract_obligations_validated_check',
      sql`(${t.status} in (${oneOf(OBLIGATION_FINAL_STATUSES)}))
        = (${t.validatedAt} is not null and ${t.validatedBy} is not null)`,
    ),
    index('contract_obligations_contract_idx').on(t.tenantId, t.contractId, t.status),
  ],
);

/** Histórico das mudanças de situação da obrigação (só inclusão). */
export const contractObligationEvents = contracts.table(
  'contract_obligation_events',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    obligationId: uuid().notNull(),
    fromStatus: text(),
    toStatus: text().notNull(),
    reason: text(),
    actorType: text().notNull(),
    userId: uuid(),
    accountId: uuid(),
    createdAt: tstz().defaultNow().notNull(),
  },
  (t) => [
    foreignKey({
      name: 'contract_obligation_events_obligation_fk',
      columns: [t.tenantId, t.obligationId],
      foreignColumns: [contractObligations.tenantId, contractObligations.id],
    }),
    foreignKey({
      name: 'contract_obligation_events_account_fk',
      columns: [t.tenantId, t.accountId],
      foreignColumns: [portalAccounts.tenantId, portalAccounts.id],
    }),
    check('contract_obligation_events_actor_check', sql`${t.actorType} in (${oneOf(ACTOR_TYPES)})`),
    // A contratada só leva a obrigação até "em análise".
    check(
      'contract_obligation_events_external_check',
      sql`${t.actorType} <> 'external' or (${t.accountId} is not null and ${t.toStatus} = 'em_analise')`,
    ),
    check(
      'contract_obligation_events_user_check',
      sql`${t.actorType} <> 'user' or ${t.userId} is not null`,
    ),
    index('contract_obligation_events_obligation_idx').on(t.tenantId, t.obligationId),
  ],
);

/** Solicitação à contratada: documento, esclarecimento ou comprovação de obrigação. */
export const contractorRequests = contracts.table(
  'contractor_requests',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    number: integer().notNull(),
    kind: text().notNull(),
    title: text().notNull(),
    description: text().notNull(),
    obligationId: uuid(),
    dueOn: date({ mode: 'string' }).notNull(),
    status: text().notNull().default('aguardando_envio'),
    statusReason: text(),
    responseText: text(),
    respondedAt: tstz(),
    respondedByAccount: uuid(),
    ...auditColumns,
  },
  (t) => [
    unique('contractor_requests_tenant_id_id_key').on(t.tenantId, t.id),
    unique('contractor_requests_number_key').on(t.tenantId, t.contractId, t.number),
    foreignKey({
      name: 'contractor_requests_contract_fk',
      columns: [t.tenantId, t.contractId],
      foreignColumns: [contractRecords.tenantId, contractRecords.id],
    }),
    foreignKey({
      name: 'contractor_requests_obligation_fk',
      columns: [t.tenantId, t.obligationId],
      foreignColumns: [contractObligations.tenantId, contractObligations.id],
    }),
    foreignKey({
      name: 'contractor_requests_account_fk',
      columns: [t.tenantId, t.respondedByAccount],
      foreignColumns: [portalAccounts.tenantId, portalAccounts.id],
    }),
    check('contractor_requests_number_check', sql`${t.number} > 0`),
    check('contractor_requests_kind_check', sql`${t.kind} in (${oneOf(REQUEST_KINDS)})`),
    check('contractor_requests_status_check', sql`${t.status} in (${oneOf(REQUEST_STATUSES)})`),
    check('contractor_requests_title_check', filled(t.title, 5)),
    check('contractor_requests_description_check', filled(t.description, 10)),
    check(
      'contractor_requests_obligation_check',
      sql`${t.kind} <> 'comprovacao_obrigacao' or ${t.obligationId} is not null`,
    ),
    check(
      'contractor_requests_reason_check',
      sql`${t.status} not in ('complementacao', 'nao_atendida', 'cancelada') or ${filled(t.statusReason)}`,
    ),
    check(
      'contractor_requests_responded_check',
      sql`(${t.respondedAt} is null) = (${t.respondedByAccount} is null)
        and (${t.status} not in ('respondida', 'em_analise', 'atendida') or ${t.respondedAt} is not null)`,
    ),
    index('contractor_requests_contract_idx').on(t.tenantId, t.contractId, t.status),
  ],
);

/** Histórico da solicitação (só inclusão): cada envio, análise e decisão. */
export const contractorRequestEvents = contracts.table(
  'contractor_request_events',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    requestId: uuid().notNull(),
    fromStatus: text(),
    toStatus: text().notNull(),
    reason: text(),
    actorType: text().notNull(),
    userId: uuid(),
    accountId: uuid(),
    createdAt: tstz().defaultNow().notNull(),
  },
  (t) => [
    foreignKey({
      name: 'contractor_request_events_request_fk',
      columns: [t.tenantId, t.requestId],
      foreignColumns: [contractorRequests.tenantId, contractorRequests.id],
    }),
    foreignKey({
      name: 'contractor_request_events_account_fk',
      columns: [t.tenantId, t.accountId],
      foreignColumns: [portalAccounts.tenantId, portalAccounts.id],
    }),
    check('contractor_request_events_actor_check', sql`${t.actorType} in (${oneOf(ACTOR_TYPES)})`),
    // A contratada só responde; análise e decisão são do órgão.
    check(
      'contractor_request_events_external_check',
      sql`${t.actorType} <> 'external' or (${t.accountId} is not null and ${t.toStatus} = 'respondida')`,
    ),
    check(
      'contractor_request_events_user_check',
      sql`${t.actorType} <> 'user' or ${t.userId} is not null`,
    ),
    index('contractor_request_events_request_idx').on(t.tenantId, t.requestId),
  ],
);

/** Análises dos documentos enviados pela contratada (só inclusão; motivo para devolver). */
export const portalDocumentReviews = contracts.table(
  'portal_document_reviews',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    documentId: uuid().notNull(),
    decision: text().notNull(),
    reason: text(),
    reviewedBy: uuid().notNull(),
    createdAt: tstz().defaultNow().notNull(),
  },
  (t) => [
    unique('portal_document_reviews_document_key').on(t.tenantId, t.documentId),
    foreignKey({
      name: 'portal_document_reviews_document_fk',
      columns: [t.tenantId, t.documentId],
      foreignColumns: [contractDocuments.tenantId, contractDocuments.id],
    }),
    check(
      'portal_document_reviews_decision_check',
      sql`${t.decision} in (${oneOf(DOCUMENT_REVIEW_DECISIONS)})`,
    ),
    check(
      'portal_document_reviews_reason_check',
      sql`${t.decision} = 'aprovado' or ${filled(t.reason)}`,
    ),
  ],
);

/**
 * Nota fiscal enviada pela contratada (entrega 5): o arquivo e os dados que ela declarou. Não é
 * registro financeiro: o servidor registra a nota em `invoices` e só então liga as duas.
 */
export const portalInvoiceSubmissions = contracts.table(
  'portal_invoice_submissions',
  {
    id: pk(),
    tenantId: tenantId(),
    contractId: uuid().notNull(),
    documentId: uuid().notNull(),
    measurementId: uuid(),
    accountId: uuid().notNull(),
    number: text().notNull(),
    series: text().notNull().default(''),
    issuedOn: date({ mode: 'string' }).notNull(),
    declaredAmount: numeric({ precision: 18, scale: 2 }).notNull(),
    invoiceId: uuid(),
    linkedAt: tstz(),
    linkedBy: uuid(),
    ...auditColumns,
  },
  (t) => [
    unique('portal_invoice_submissions_tenant_id_id_key').on(t.tenantId, t.id),
    unique('portal_invoice_submissions_document_key').on(t.tenantId, t.documentId),
    foreignKey({
      name: 'portal_invoice_submissions_contract_fk',
      columns: [t.tenantId, t.contractId],
      foreignColumns: [contractRecords.tenantId, contractRecords.id],
    }),
    foreignKey({
      name: 'portal_invoice_submissions_document_fk',
      columns: [t.tenantId, t.documentId],
      foreignColumns: [contractDocuments.tenantId, contractDocuments.id],
    }),
    foreignKey({
      name: 'portal_invoice_submissions_measurement_fk',
      columns: [t.tenantId, t.measurementId],
      foreignColumns: [contractMeasurements.tenantId, contractMeasurements.id],
    }),
    foreignKey({
      name: 'portal_invoice_submissions_account_fk',
      columns: [t.tenantId, t.accountId],
      foreignColumns: [portalAccounts.tenantId, portalAccounts.id],
    }),
    foreignKey({
      name: 'portal_invoice_submissions_invoice_fk',
      columns: [t.tenantId, t.invoiceId],
      foreignColumns: [invoices.tenantId, invoices.id],
    }),
    check('portal_invoice_submissions_number_check', filled(t.number, 1)),
    check('portal_invoice_submissions_amount_check', sql`${t.declaredAmount} > 0`),
    check(
      'portal_invoice_submissions_linked_check',
      sql`(${t.invoiceId} is null) = (${t.linkedAt} is null) and (${t.invoiceId} is null) = (${t.linkedBy} is null)`,
    ),
    index('portal_invoice_submissions_contract_idx').on(t.tenantId, t.contractId),
  ],
);
