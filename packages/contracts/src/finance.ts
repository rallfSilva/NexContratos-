import { z } from 'zod';
import { isoDate, keys, optionalText, reasonSchema } from './common.js';
import type { RecordHistoryEntry } from './inspection.js';

/**
 * Acompanhamento financeiro (fase 06). O NexContratos registra o que foi feito no sistema
 * contábil oficial (empenho, liquidação, pagamento); não emite empenho, não liquida e não
 * transfere dinheiro. Todos os valores trafegam como texto decimal com ponto.
 */

export const FINANCE_DISCLAIMER =
  'Registro de acompanhamento. O empenho, a liquidação e o pagamento oficiais são feitos no sistema contábil do órgão.';

/** Finalidade do arquivo enviado pelas telas do financeiro (define a permissão exigida). */
export const FINANCE_FILE_PURPOSES = {
  nota_fiscal: 'Nota fiscal',
  liquidacao: 'Comprovante da liquidação',
  pagamento: 'Comprovante do pagamento',
} as const;
export type FinanceFilePurpose = keyof typeof FINANCE_FILE_PURPOSES;

export interface FinanceFileUpload {
  fileId: string;
  name: string;
  sha256: string;
}

export const COMMITMENT_KINDS = {
  ordinario: 'Ordinário',
  estimativo: 'Estimativo',
  global: 'Global',
} as const;
export type CommitmentKind = keyof typeof COMMITMENT_KINDS;

export const RP_STATUSES = {
  nao_inscrito: 'Não inscrito em restos a pagar',
  processado: 'Restos a pagar processados',
  nao_processado: 'Restos a pagar não processados',
} as const;
export type RpStatus = keyof typeof RP_STATUSES;

export const COMMITMENT_MOVEMENT_KINDS = {
  inicial: 'Empenho inicial',
  reforco: 'Reforço',
  anulacao_parcial: 'Anulação parcial',
  anulacao_total: 'Anulação total',
  estorno: 'Estorno de movimento',
} as const;
export type CommitmentMovementKind = keyof typeof COMMITMENT_MOVEMENT_KINDS;

export const COMMITMENT_BALANCE_STATUSES = {
  ativo: 'Com saldo',
  liquidado: 'Totalmente liquidado',
  anulado: 'Anulado',
} as const;
export type CommitmentBalanceStatus = keyof typeof COMMITMENT_BALANCE_STATUSES;

/** Valor monetário positivo (até 16 dígitos e 2 casas). */
export const moneySchema = z
  .string()
  .trim()
  .regex(/^\d{1,16}(\.\d{1,2})?$/, 'valor inválido (use ponto como separador decimal)')
  .refine((v) => Number(v) > 0, 'o valor precisa ser maior que zero');

const code = (max: number, message: string, pattern?: RegExp) => {
  const base = z.string().trim().max(max);
  return (pattern ? base.refine((v) => v === '' || pattern.test(v), message) : base)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();
};

/** Natureza da despesa: categoria.grupo.modalidade.elemento, com desdobramento opcional. */
export const expenseNatureSchema = code(
  20,
  'natureza da despesa no formato 3.3.90.39 (desdobramento opcional: 3.3.90.39.01)',
  /^\d\.\d\.\d{2}\.\d{2}(\.\d{2})?$/,
);

const commitmentFields = {
  organizationId: z.uuid('entidade inválida').optional(),
  managingUnitId: z.uuid('unidade gestora inválida').nullable().optional(),
  processNumber: optionalText(100),
  budgetUnit: optionalText(100),
  programWork: optionalText(200),
  expenseNature: expenseNatureSchema,
  fundingSource: optionalText(100),
  allocationCode: optionalText(100),
  description: optionalText(4000),
  documentId: z.uuid('documento inválido').nullable().optional(),
};

export const commitmentItemInputSchema = z.object({
  contractItemId: z.uuid('item inválido'),
  amount: moneySchema,
});

export const commitmentCreateSchema = z
  .object({
    number: z.string().trim().min(1, 'informe o número do empenho').max(50),
    issuedOn: isoDate,
    kind: z.enum(keys(COMMITMENT_KINDS), { message: 'espécie inválida' }),
    initialAmount: moneySchema,
    documentNumber: optionalText(100),
    items: z.array(commitmentItemInputSchema).max(500).default([]),
    ...commitmentFields,
  })
  .refine((v) => new Set(v.items.map((i) => i.contractItemId)).size === v.items.length, {
    message: 'o mesmo item aparece duas vezes',
    path: ['items'],
  });
export type CommitmentCreateInput = z.infer<typeof commitmentCreateSchema>;

export const commitmentUpdateSchema = z
  .object({
    number: z.string().trim().min(1).max(50).optional(),
    issuedOn: isoDate.optional(),
    kind: z.enum(keys(COMMITMENT_KINDS)).optional(),
    rpStatus: z.enum(keys(RP_STATUSES)).optional(),
    rpInscribedOn: isoDate.nullable().optional(),
    rpDocument: optionalText(200),
    reason: reasonSchema,
    ...commitmentFields,
  })
  .refine((v) => !v.rpStatus || v.rpStatus === 'nao_inscrito' || !!v.rpInscribedOn, {
    message: 'informe a data da inscrição em restos a pagar',
    path: ['rpInscribedOn'],
  });

export const commitmentMovementSchema = z
  .object({
    kind: z.enum(['reforco', 'anulacao_parcial', 'anulacao_total', 'estorno'], {
      message: 'tipo de movimento inválido',
    }),
    /** Valor positivo; o sinal é dado pelo tipo. Anulação total e estorno são calculados. */
    amount: moneySchema.optional(),
    movedOn: isoDate,
    documentNumber: optionalText(100),
    reversesMovementId: z.uuid('movimento inválido').optional(),
    justification: z
      .string()
      .trim()
      .min(10, 'justifique o movimento (mínimo de 10 caracteres)')
      .max(4000),
    documentId: z.uuid('documento inválido').nullable().optional(),
  })
  .refine((v) => !['reforco', 'anulacao_parcial'].includes(v.kind) || !!v.amount, {
    message: 'informe o valor',
    path: ['amount'],
  })
  .refine((v) => v.kind !== 'estorno' || !!v.reversesMovementId, {
    message: 'indique o movimento estornado',
    path: ['reversesMovementId'],
  });
export type CommitmentMovementInput = z.infer<typeof commitmentMovementSchema>;

export const commitmentListQuerySchema = z.object({
  contractId: z.uuid().optional(),
  supplierId: z.uuid().optional(),
  organizationId: z.uuid().optional(),
  year: z.coerce.number().int().min(2000).max(2200).optional(),
  status: z.enum(keys(COMMITMENT_BALANCE_STATUSES)).optional(),
  rpStatus: z.enum(keys(RP_STATUSES)).optional(),
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

export interface CommitmentBalance {
  initialAmount: string;
  reinforcements: string;
  annulments: string;
  reversals: string;
  committedAmount: string;
  liquidatedAmount: string;
  availableAmount: string;
  paidAmount: string;
  status: CommitmentBalanceStatus;
}

export interface CommitmentSummary {
  id: string;
  number: string;
  year: number;
  issuedOn: string;
  kind: CommitmentKind;
  contract: { id: string; number: string; supplierName: string };
  organization: { id: string; name: string };
  managingUnit: { id: string; name: string } | null;
  expenseNature: string | null;
  fundingSource: string | null;
  rpStatus: RpStatus;
  balance: CommitmentBalance;
}

export interface CommitmentMovement {
  id: string;
  kind: CommitmentMovementKind;
  documentNumber: string | null;
  movedOn: string;
  amount: string;
  reversesMovementId: string | null;
  reversedBy: string | null;
  justification: string | null;
  documentId: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface CommitmentDetail extends CommitmentSummary {
  processNumber: string | null;
  budgetUnit: string | null;
  programWork: string | null;
  allocationCode: string | null;
  description: string | null;
  documentId: string | null;
  rpInscribedOn: string | null;
  rpDocument: string | null;
  version: number;
  movements: CommitmentMovement[];
  items: { id: string; contractItemId: string; description: string; amount: string }[];
  history: RecordHistoryEntry[];
  disclaimer: string;
}

/** Resposta de gravação: avisos não bloqueiam (ex.: empenhado acima do valor do contrato). */
export interface FinanceWriteResult {
  id: string;
  warnings: string[];
}

// ---------------------------------------------------------------------------
// Notas fiscais e documentos de cobrança
// ---------------------------------------------------------------------------

export const INVOICE_KINDS = {
  nfe: 'NF-e (produtos)',
  nfse: 'NFS-e (serviços)',
  fatura: 'Fatura',
  recibo: 'Recibo',
  outro: 'Outro documento de cobrança',
} as const;
export type InvoiceKind = keyof typeof INVOICE_KINDS;

/** Situação da conferência (a única gravada). */
export const INVOICE_STATUSES = {
  recebida: 'Recebida',
  em_conferencia: 'Em conferência',
  aguardando_atesto: 'Aguardando atesto',
  aguardando_correcao: 'Aguardando correção',
  atestada: 'Atestada (apta à liquidação)',
  rejeitada: 'Rejeitada',
  cancelada: 'Cancelada',
} as const;
export type InvoiceStatus = keyof typeof INVOICE_STATUSES;

/** Situação financeira, calculada a partir das liquidações e dos pagamentos. */
export const INVOICE_FINANCIAL_STATUSES = {
  sem_liquidacao: 'Sem liquidação',
  parcialmente_liquidada: 'Parcialmente liquidada',
  liquidada: 'Liquidada',
  parcialmente_paga: 'Parcialmente paga',
  paga: 'Paga',
} as const;
export type InvoiceFinancialStatus = keyof typeof INVOICE_FINANCIAL_STATUSES;

export const INVOICE_REVIEW_KINDS = {
  conferencia: 'Conferência',
  inconsistencia: 'Inconsistência',
  correcao_solicitada: 'Correção solicitada',
  encaminhamento: 'Encaminhamento',
  atesto: 'Atesto',
  devolucao: 'Devolução',
  rejeicao: 'Rejeição',
  cancelamento: 'Cancelamento',
  observacao: 'Observação',
} as const;
export type InvoiceReviewKind = keyof typeof INVOICE_REVIEW_KINDS;

/** Valor monetário que aceita zero (descontos e retenções informadas). */
export const moneyOrZeroSchema = z
  .string()
  .trim()
  .regex(/^\d{1,16}(\.\d{1,2})?$/, 'valor inválido (use ponto como separador decimal)');

const quantitySchema = z
  .string()
  .trim()
  .regex(/^\d{1,14}(\.\d{1,4})?$/, 'quantidade inválida (use ponto como separador decimal)')
  .refine((v) => Number(v) > 0, 'a quantidade precisa ser maior que zero');

/** Só dígitos: chave de acesso, CNPJ ou CPF. */
const digits = (max: number) =>
  z
    .string()
    .trim()
    .transform((v) => v.replace(/\D/g, ''))
    .refine((v) => v.length <= max, 'número longo demais')
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

export const invoiceItemInputSchema = z.object({
  contractItemId: z.uuid('item inválido').nullable().optional(),
  description: z.string().trim().min(1, 'descreva o item').max(500),
  quantity: quantitySchema,
  unitPrice: moneyOrZeroSchema.or(
    z
      .string()
      .trim()
      .regex(/^\d{1,14}(\.\d{1,4})?$/, 'preço inválido'),
  ),
});

export const invoiceMeasurementInputSchema = z.object({
  measurementId: z.uuid('medição inválida'),
  amount: moneySchema,
});

const invoiceFields = {
  kind: z.enum(keys(INVOICE_KINDS), { message: 'tipo de documento inválido' }),
  number: z.string().trim().min(1, 'informe o número').max(50),
  series: z.string().trim().max(10).default(''),
  accessKey: digits(50),
  // CPF (11 dígitos) ou CNPJ, inclusive o alfanumérico (letras nas 12 primeiras posições).
  issuerTaxId: z
    .string()
    .trim()
    .transform((v) => v.replace(/[^0-9a-zA-Z]/g, '').toUpperCase())
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional(),
  issuerMismatchReason: optionalText(1000),
  issuedOn: isoDate,
  receivedOn: isoDate,
  competence: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}$/, 'competência no formato AAAA-MM')
    .nullable()
    .optional(),
  periodStart: isoDate.nullable().optional(),
  periodEnd: isoDate.nullable().optional(),
  grossAmount: moneySchema,
  discountAmount: moneyOrZeroSchema.default('0'),
  reportedWithholdingsAmount: moneyOrZeroSchema.default('0'),
  description: optionalText(4000),
  fileId: z.uuid('arquivo inválido').nullable().optional(),
  items: z.array(invoiceItemInputSchema).max(500).default([]),
  measurements: z.array(invoiceMeasurementInputSchema).max(100).default([]),
};

const invoiceRefinements = <
  T extends z.ZodType<{
    kind?: InvoiceKind;
    accessKey?: string | null;
    issuerTaxId?: string | null;
    issuedOn?: string;
    receivedOn?: string;
    periodStart?: string | null;
    periodEnd?: string | null;
  }>,
>(
  schema: T,
) =>
  schema
    .refine(
      (v) =>
        !v.accessKey ||
        (v.kind === 'nfe' && v.accessKey.length === 44) ||
        (v.kind === 'nfse' && v.accessKey.length === 50),
      {
        message: 'chave de acesso: 44 dígitos para NF-e, 50 para NFS-e (outros documentos não têm)',
        path: ['accessKey'],
      },
    )
    .refine((v) => !v.issuerTaxId || /^(\d{11}|[0-9A-Z]{12}\d{2})$/.test(v.issuerTaxId), {
      message: 'CNPJ (14 posições) ou CPF (11 dígitos)',
      path: ['issuerTaxId'],
    })
    .refine((v) => !v.issuedOn || !v.receivedOn || v.receivedOn >= v.issuedOn, {
      message: 'o recebimento não pode ser antes da emissão',
      path: ['receivedOn'],
    })
    .refine((v) => !v.periodStart || !v.periodEnd || v.periodEnd >= v.periodStart, {
      message: 'o fim do período não pode ser antes do início',
      path: ['periodEnd'],
    });

export const invoiceCreateSchema = invoiceRefinements(z.object(invoiceFields));
export type InvoiceCreateInput = z.infer<typeof invoiceCreateSchema>;

export const invoiceUpdateSchema = invoiceRefinements(
  z.object({
    kind: invoiceFields.kind.optional(),
    number: invoiceFields.number.optional(),
    series: z.string().trim().max(10).optional(),
    accessKey: invoiceFields.accessKey,
    issuerTaxId: invoiceFields.issuerTaxId,
    issuerMismatchReason: invoiceFields.issuerMismatchReason,
    issuedOn: isoDate.optional(),
    receivedOn: isoDate.optional(),
    competence: invoiceFields.competence,
    periodStart: invoiceFields.periodStart,
    periodEnd: invoiceFields.periodEnd,
    grossAmount: moneySchema.optional(),
    discountAmount: moneyOrZeroSchema.optional(),
    reportedWithholdingsAmount: moneyOrZeroSchema.optional(),
    description: invoiceFields.description,
    fileId: invoiceFields.fileId,
    items: z.array(invoiceItemInputSchema).max(500).optional(),
    measurements: z.array(invoiceMeasurementInputSchema).max(100).optional(),
  }),
);
export type InvoiceUpdateInput = z.infer<typeof invoiceUpdateSchema>;

/** Passos da conferência praticados pelo setor financeiro. */
export const INVOICE_ACTIONS = {
  iniciar_conferencia: 'Iniciar conferência',
  enviar_atesto: 'Encaminhar para atesto',
  solicitar_correcao: 'Solicitar correção ao fornecedor',
  retomar_conferencia: 'Retomar conferência (correção recebida)',
  rejeitar: 'Rejeitar',
  cancelar: 'Cancelar',
} as const;
export type InvoiceAction = keyof typeof INVOICE_ACTIONS;

export const invoiceActionSchema = z
  .object({
    action: z.enum(keys(INVOICE_ACTIONS), { message: 'ação inválida' }),
    notes: optionalText(4000),
  })
  .refine(
    (v) =>
      !['solicitar_correcao', 'rejeitar', 'cancelar'].includes(v.action) ||
      (v.notes?.length ?? 0) >= 10,
    { message: 'informe o motivo (mínimo de 10 caracteres)', path: ['notes'] },
  );

export const invoiceReviewSchema = z.object({
  kind: z.enum(['conferencia', 'inconsistencia', 'encaminhamento', 'observacao'], {
    message: 'tipo de registro inválido',
  }),
  notes: z.string().trim().min(3, 'descreva o registro').max(4000),
});

export const invoiceAttestSchema = z.object({
  decision: z.enum(['atestar', 'devolver'], { message: 'decisão inválida' }),
  opinion: z.string().trim().min(10, 'registre a manifestação (mínimo de 10 caracteres)').max(8000),
  /** Só para nota sem medição; com medição, o atestado é a soma alocada. */
  attestedAmount: moneyOrZeroSchema.optional(),
});

export const invoiceListQuerySchema = z.object({
  contractId: z.uuid().optional(),
  supplierId: z.uuid().optional(),
  status: z.enum(keys(INVOICE_STATUSES)).optional(),
  financialStatus: z.enum(keys(INVOICE_FINANCIAL_STATUSES)).optional(),
  receivedFrom: isoDate.optional(),
  receivedTo: isoDate.optional(),
  /** Pendentes: recebidas, em conferência, aguardando atesto ou correção. */
  pending: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

export interface InvoiceBalance {
  allocatedAmount: string;
  hasMeasurements: boolean;
  glosaAmount: string;
  liquidableAmount: string;
  liquidatedAmount: string;
  toLiquidateAmount: string;
  payableAmount: string;
  paidAmount: string;
  financialStatus: InvoiceFinancialStatus;
}

export interface InvoiceSummary {
  id: string;
  kind: InvoiceKind;
  number: string;
  series: string;
  issuedOn: string;
  receivedOn: string;
  competence: string | null;
  contract: { id: string; number: string; supplierName: string };
  grossAmount: string;
  netAmount: string;
  status: InvoiceStatus;
  balance: InvoiceBalance;
}

export interface InvoiceDetail extends InvoiceSummary {
  accessKey: string | null;
  issuerTaxId: string | null;
  issuerMismatchReason: string | null;
  supplierDocument: string;
  periodStart: string | null;
  periodEnd: string | null;
  discountAmount: string;
  reportedWithholdingsAmount: string;
  description: string | null;
  fileId: string | null;
  statusReason: string | null;
  attestedAmount: string | null;
  attestOpinion: string | null;
  attestedAt: string | null;
  attestedBy: string | null;
  createdBy: string | null;
  version: number;
  items: {
    id: string;
    contractItemId: string | null;
    contractItemDescription: string | null;
    description: string;
    quantity: string;
    unitPrice: string;
    amount: string;
  }[];
  measurements: {
    id: string;
    measurementId: string;
    number: number;
    year: number;
    periodStart: string;
    periodEnd: string;
    amount: string;
  }[];
  reviews: {
    id: string;
    kind: InvoiceReviewKind;
    notes: string;
    createdBy: string | null;
    createdAt: string;
  }[];
  myDesignationRoles: string[];
  history: RecordHistoryEntry[];
  disclaimer: string;
}

/** Medição atestada vista pelo financeiro: valorada, com o que já foi alocado em notas. */
export interface FinanceMeasurement {
  id: string;
  number: number;
  year: number;
  contract: { id: string; number: string; supplierName: string };
  periodStart: string;
  periodEnd: string;
  decidedAt: string | null;
  decidedBy: string | null;
  technicalOpinion: string | null;
  decisionOpinion: string | null;
  pendingIssues: string | null;
  valuedAmount: string;
  glosaAmount: string;
  /** Diferenças retroativas de reajuste, repactuação ou reequilíbrio sobre esta medição. */
  retroactiveAmount: string;
  allocatedAmount: string;
  availableAmount: string;
  unvaluedItems: number;
  items: {
    id: string;
    description: string;
    unit: string | null;
    reportedQuantity: string;
    acceptedQuantity: string;
    rejectedQuantity: string;
    unitPrice: string | null;
    amount: string | null;
  }[];
}

export const financeMeasurementQuerySchema = z.object({
  contractId: z.uuid().optional(),
  /** Só medições com valor ainda não alocado em notas. */
  available: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  /** Só medições com diferença retroativa (cobrança por nota complementar). */
  retroactive: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

/** Diferença retroativa por medição: o que a nota complementar cobra. */
export interface RetroactiveDifference {
  id: string;
  measurement: { id: string; number: number; year: number; periodStart: string; periodEnd: string };
  instrument: { id: string; label: string };
  itemDescription: string;
  quantity: string;
  previousUnitPrice: string;
  newUnitPrice: string;
  amount: string;
  effectiveOn: string;
}

export const retroactiveDifferenceQuerySchema = z.object({ contractId: z.uuid() });

// ---------------------------------------------------------------------------
// Liquidações e retenções
// ---------------------------------------------------------------------------

export const LIQUIDATION_STATUSES = {
  registrada: 'Registrada',
  estornada: 'Estornada',
} as const;
export type LiquidationStatus = keyof typeof LIQUIDATION_STATUSES;

export const WITHHOLDING_TAXES = {
  irrf: 'IRRF',
  csll_pis_cofins: 'CSLL, PIS/Pasep e Cofins',
  inss: 'INSS',
  iss: 'ISS',
  ibs: 'IBS',
  cbs: 'CBS',
  outro: 'Outra',
} as const;
export type WithholdingTax = keyof typeof WITHHOLDING_TAXES;

const rateSchema = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,4})?$/, 'alíquota inválida (percentual, ponto como separador)')
  .refine((v) => Number(v) <= 100, 'a alíquota não pode passar de 100%')
  .nullable()
  .optional();

export const withholdingInputSchema = z.object({
  withholdingTypeId: z.uuid('tipo de retenção inválido'),
  baseAmount: moneyOrZeroSchema,
  rate: rateSchema,
  amount: moneySchema,
  notes: optionalText(1000),
});

export const liquidationCreateSchema = z.object({
  commitmentId: z.uuid('empenho inválido'),
  documentNumber: z.string().trim().min(1, 'informe o número do documento de liquidação').max(50),
  liquidatedOn: isoDate,
  grossAmount: moneySchema,
  deductionsAmount: moneyOrZeroSchema.default('0'),
  notes: optionalText(4000),
  fileId: z.uuid('arquivo inválido').nullable().optional(),
  withholdings: z.array(withholdingInputSchema).max(20).default([]),
});
export type LiquidationCreateInput = z.infer<typeof liquidationCreateSchema>;

export const withholdingsAddSchema = z.object({
  withheldOn: isoDate,
  withholdings: z.array(withholdingInputSchema).min(1, 'informe ao menos uma retenção').max(20),
});

export const liquidationListQuerySchema = z.object({
  contractId: z.uuid().optional(),
  invoiceId: z.uuid().optional(),
  commitmentId: z.uuid().optional(),
  status: z.enum(keys(LIQUIDATION_STATUSES)).optional(),
  /** Só liquidações registradas com saldo a pagar. */
  toPay: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

export interface LiquidationSummary {
  id: string;
  documentNumber: string;
  liquidatedOn: string;
  status: LiquidationStatus;
  contract: { id: string; number: string; supplierName: string };
  invoice: { id: string; number: string; series: string; receivedOn: string };
  commitment: { id: string; number: string; year: number };
  grossAmount: string;
  deductionsAmount: string;
  withheldAmount: string;
  netAmount: string;
  payableAmount: string;
  paidAmount: string;
  toPayAmount: string;
}

export interface WithholdingEntry {
  id: string;
  type: { id: string; code: string; name: string; tax: WithholdingTax };
  baseAmount: string;
  rate: string | null;
  amount: string;
  withheldOn: string;
  notes: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface LiquidationDetail extends LiquidationSummary {
  notes: string | null;
  fileId: string | null;
  statusReason: string | null;
  reversedAt: string | null;
  reversedBy: string | null;
  createdBy: string | null;
  paidWithheldAmount: string;
  withholdings: WithholdingEntry[];
  payments: {
    id: string;
    documentNumber: string;
    paidOn: string;
    netAmount: string;
    withheldAmount: string;
    grossAmount: string;
    status: string;
  }[];
  history: RecordHistoryEntry[];
  disclaimer: string;
}

export interface WithholdingType {
  id: string;
  code: string;
  name: string;
  tax: WithholdingTax;
  description: string | null;
  active: boolean;
  isSystem: boolean;
}

export const withholdingTypeCreateSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[a-z0-9_]{2,40}$/, 'código: letras minúsculas, números e sublinhado (2 a 40)'),
  name: z.string().trim().min(2, 'informe o nome').max(200),
  tax: z.enum(keys(WITHHOLDING_TAXES), { message: 'tributo inválido' }),
  description: optionalText(2000),
});

export const withholdingTypeUpdateSchema = z.object({
  name: z.string().trim().min(2).max(200).optional(),
  description: optionalText(2000),
  active: z.boolean().optional(),
});

// ---------------------------------------------------------------------------
// Glosas
// ---------------------------------------------------------------------------

export const GLOSA_STATUSES = {
  proposta: 'Proposta',
  em_analise: 'Em análise',
  efetivada: 'Efetivada',
  indeferida: 'Indeferida',
  contestada: 'Contestada pela contratada',
  mantida: 'Mantida após contestação',
  revertida: 'Revertida',
  cancelada: 'Cancelada',
} as const;
export type GlosaStatus = keyof typeof GLOSA_STATUSES;

export const glosaCreateSchema = z
  .object({
    measurementId: z.uuid('medição inválida').nullable().optional(),
    invoiceId: z.uuid('nota inválida').nullable().optional(),
    contractItemId: z.uuid('item inválido').nullable().optional(),
    occurrenceId: z.uuid('ocorrência inválida').nullable().optional(),
    reason: z.string().trim().min(10, 'descreva o motivo (mínimo de 10 caracteres)').max(4000),
    legalBasis: optionalText(1000),
    amount: moneySchema,
    fileId: z.uuid('arquivo inválido').nullable().optional(),
  })
  .refine((v) => v.measurementId || v.invoiceId, {
    message: 'indique a medição ou a nota fiscal glosada',
    path: ['invoiceId'],
  });
export type GlosaCreateInput = z.infer<typeof glosaCreateSchema>;

export const GLOSA_ACTIONS = {
  analisar: 'Iniciar análise',
  efetivar: 'Efetivar',
  indeferir: 'Indeferir',
  contestar: 'Registrar contestação da contratada',
  manter: 'Manter após contestação',
  reverter: 'Reverter',
  cancelar: 'Cancelar proposta',
} as const;
export type GlosaAction = keyof typeof GLOSA_ACTIONS;

export const glosaActionSchema = z.object({
  action: z.enum(keys(GLOSA_ACTIONS), { message: 'ação inválida' }),
  notes: z.string().trim().min(10, 'registre a fundamentação (mínimo de 10 caracteres)').max(8000),
  /** Reversão: valor revertido (total, se omitido). */
  reversalAmount: moneySchema.optional(),
  /** Efetivação: comunicação à contratada já registrada na fiscalização. */
  communicationId: z.uuid('comunicação inválida').nullable().optional(),
});

export const glosaListQuerySchema = z.object({
  contractId: z.uuid().optional(),
  invoiceId: z.uuid().optional(),
  measurementId: z.uuid().optional(),
  status: z.enum(keys(GLOSA_STATUSES)).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

export interface GlosaSummary {
  id: string;
  number: number;
  year: number;
  status: GlosaStatus;
  contract: { id: string; number: string; supplierName: string };
  measurement: { id: string; number: number; year: number } | null;
  invoice: { id: string; number: string; series: string } | null;
  amount: string;
  reversalAmount: string | null;
  effectiveAmount: string;
  reason: string;
  createdAt: string;
}

export interface GlosaDetail extends GlosaSummary {
  contractItem: { id: string; description: string } | null;
  occurrenceId: string | null;
  communicationId: string | null;
  legalBasis: string | null;
  fileId: string | null;
  analysisNotes: string | null;
  analyzedAt: string | null;
  analyzedBy: string | null;
  decisionNotes: string | null;
  decidedAt: string | null;
  decidedBy: string | null;
  contestNotes: string | null;
  contestedAt: string | null;
  reversalReason: string | null;
  reversedAt: string | null;
  reversedBy: string | null;
  statusReason: string | null;
  createdBy: string | null;
  myDesignationRoles: string[];
  history: RecordHistoryEntry[];
  disclaimer: string;
}

// ---------------------------------------------------------------------------
// Pagamentos e ordem cronológica
// ---------------------------------------------------------------------------

export const PAYMENT_STATUSES = {
  registrado: 'Registrado',
  estornado: 'Estornado',
} as const;
export type PaymentStatus = keyof typeof PAYMENT_STATUSES;

export const paymentCreateSchema = z.object({
  documentNumber: z.string().trim().min(1, 'informe o número da ordem bancária').max(50),
  paidOn: isoDate,
  netAmount: moneyOrZeroSchema,
  withheldAmount: moneyOrZeroSchema.default('0'),
  bankAccountId: z.uuid('conta inválida').nullable().optional(),
  fundingSource: optionalText(200),
  /** Justificativa para pagar fora da ordem cronológica (art. 141 da Lei 14.133/2021). */
  outOfOrderReason: optionalText(2000),
  fileId: z.uuid('arquivo inválido').nullable().optional(),
});
export type PaymentCreateInput = z.infer<typeof paymentCreateSchema>;

export const paymentListQuerySchema = z.object({
  contractId: z.uuid().optional(),
  liquidationId: z.uuid().optional(),
  status: z.enum(keys(PAYMENT_STATUSES)).optional(),
  paidFrom: isoDate.optional(),
  paidTo: isoDate.optional(),
  outOfOrder: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

export interface PaymentSummary {
  id: string;
  documentNumber: string;
  paidOn: string;
  status: PaymentStatus;
  contract: { id: string; number: string; supplierName: string };
  liquidation: { id: string; documentNumber: string };
  invoice: { id: string; number: string };
  netAmount: string;
  withheldAmount: string;
  grossAmount: string;
  outOfOrder: boolean;
}

export interface PaymentDetail extends PaymentSummary {
  bankAccount: { id: string; bankCode: string; bankName: string | null; last4: string } | null;
  fundingSource: string | null;
  outOfOrderReason: string | null;
  fileId: string | null;
  statusReason: string | null;
  reversedAt: string | null;
  reversedBy: string | null;
  createdBy: string | null;
  history: RecordHistoryEntry[];
  disclaimer: string;
}

export const paymentQueueQuerySchema = z.object({
  organizationId: z.uuid().optional(),
  contractId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

/** Liquidação com saldo a pagar, na posição da fila da entidade e da fonte de recurso. */
export interface PaymentQueueEntry {
  position: number;
  organization: { id: string; name: string };
  fundingSource: string | null;
  liquidation: { id: string; documentNumber: string; liquidatedOn: string };
  contract: { id: string; number: string; supplierName: string };
  invoice: { id: string; number: string };
  commitment: { id: string; number: string; year: number };
  toPayAmount: string;
}

// ---------------------------------------------------------------------------
// Saldos do contrato e exercícios
// ---------------------------------------------------------------------------

export interface ContractFinancialBalance {
  originalValue: string;
  currentValue: string;
  committedAmount: string;
  reinforcements: string;
  annulments: string;
  attestedAmount: string;
  glosaAmount: string;
  invoicedAmount: string;
  liquidatedAmount: string;
  deductionsAmount: string;
  withheldAmount: string;
  paidAmount: string;
  toCommitAmount: string;
  commitmentBalance: string;
  toLiquidateAmount: string;
  toPayAmount: string;
  contractBalance: string;
}

export interface FiscalYearBalance {
  year: number;
  commitments: number;
  committedAmount: string;
  liquidatedAmount: string;
  paidAmount: string;
  availableAmount: string;
  /** Exercícios anteriores: liquidado e não pago. */
  rpProcessedAmount: string;
  /** Exercícios anteriores: empenhado e não liquidado. */
  rpUnprocessedAmount: string;
}

export interface ContractFinance {
  contract: { id: string; number: string; supplierName: string; status: string };
  balance: ContractFinancialBalance;
  years: FiscalYearBalance[];
  lastValueEntryOn: string | null;
  warnings: string[];
  disclaimer: string;
}

// ---------------------------------------------------------------------------
// Relatórios, painel e configurações (entrega 6)
// ---------------------------------------------------------------------------

export const FINANCE_REPORT_KINDS = {
  financeiro_contrato: 'Resumo financeiro do contrato',
  financeiro_empenhos: 'Empenhos e movimentações',
  financeiro_notas: 'Notas fiscais',
  financeiro_liquidacoes: 'Liquidações, retenções e glosas',
  financeiro_pagamentos: 'Pagamentos e fila em ordem cronológica',
  financeiro_execucao: 'Execução financeira consolidada',
} as const;
export type FinanceReportKind = keyof typeof FINANCE_REPORT_KINDS;

export const financeReportRequestSchema = z
  .object({
    kind: z.enum(keys(FINANCE_REPORT_KINDS), { message: 'relatório inválido' }),
    contractId: z.uuid('contrato inválido').nullable().optional(),
    organizationId: z.uuid('entidade inválida').nullable().optional(),
    year: z.coerce.number().int().min(2000).max(2200).nullable().optional(),
    periodStart: isoDate.nullable().optional(),
    periodEnd: isoDate.nullable().optional(),
  })
  .refine((v) => v.kind !== 'financeiro_contrato' || v.contractId, {
    message: 'escolha o contrato',
    path: ['contractId'],
  })
  .refine((v) => !v.periodStart || !v.periodEnd || v.periodEnd >= v.periodStart, {
    message: 'o fim do período não pode ser antes do início',
    path: ['periodEnd'],
  });
export type FinanceReportRequestInput = z.infer<typeof financeReportRequestSchema>;

export const financeReportListQuerySchema = z.object({
  kind: z.enum(keys(FINANCE_REPORT_KINDS)).optional(),
  contractId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export interface FinanceReportSummary {
  id: string;
  kind: FinanceReportKind;
  title: string;
  status: 'pendente' | 'emitido' | 'falhou';
  statusReason: string | null;
  contract: { id: string; number: string } | null;
  periodStart: string | null;
  periodEnd: string | null;
  filters: { organizationId: string | null; year: number | null };
  verificationCode: string;
  requestedBy: string | null;
  createdAt: string;
  issuedAt: string | null;
  sizeBytes: number | null;
}

export const FINANCE_SITUATIONS = {
  regular: 'Regular',
  empenho_insuficiente: 'Empenho insuficiente',
  nota_parada: 'Nota parada além do prazo',
  pagamento_vencido: 'Pagamento vencido',
} as const;
export type FinanceSituation = keyof typeof FINANCE_SITUATIONS;

export const financeDashboardQuerySchema = z.object({
  year: z.coerce.number().int().min(2000).max(2200).optional(),
  organizationId: z.uuid().optional(),
  unitId: z.uuid().optional(),
  supplierId: z.uuid().optional(),
  contractId: z.uuid().optional(),
  situation: z.enum(keys(FINANCE_SITUATIONS)).optional(),
});

export interface FinanceDashboardContract {
  id: string;
  number: string;
  supplierName: string;
  organizationName: string;
  unitName: string | null;
  situations: FinanceSituation[];
  lastValueEntryOn: string | null;
  balance: ContractFinancialBalance;
  /** Exercício filtrado (ou o atual): empenhado, liquidado, pago e saldo de empenho. */
  yearCommitted: string;
  yearLiquidated: string;
  yearPaid: string;
  yearAvailable: string;
}

export interface FinanceDashboard {
  year: number;
  totals: ContractFinancialBalance & {
    yearCommitted: string;
    yearLiquidated: string;
    yearPaid: string;
    yearAvailable: string;
  };
  situations: Record<FinanceSituation, number>;
  contracts: FinanceDashboardContract[];
  pendingInvoices: number;
  pendingGlosas: number;
  disclaimer: string;
}

/** Prazos e percentuais do órgão para o painel, a fila e os alertas. */
export interface FinanceSettings {
  /** Dias para a conferência da nota recebida. */
  invoiceReviewDays: number;
  /** Dias para o atesto depois do encaminhamento. */
  invoiceAttestDays: number;
  /** Dias para o pagamento depois da exigibilidade. */
  paymentDays: number;
  /** Aviso quando o saldo do empenho fica abaixo deste percentual. */
  commitmentLowBalancePct: number;
  /** Dias para analisar a glosa proposta. */
  glosaAnalysisDays: number;
  /** Data de exigibilidade da fila cronológica. */
  queueBasis: 'liquidacao' | 'atesto';
}

export const FINANCE_SETTINGS_DEFAULTS: FinanceSettings = {
  invoiceReviewDays: 5,
  invoiceAttestDays: 5,
  paymentDays: 30,
  commitmentLowBalancePct: 10,
  glosaAnalysisDays: 10,
  queueBasis: 'liquidacao',
};

export const financeSettingsSchema = z.object({
  invoiceReviewDays: z.number().int().min(1).max(180),
  invoiceAttestDays: z.number().int().min(1).max(180),
  paymentDays: z.number().int().min(1).max(365),
  commitmentLowBalancePct: z.number().int().min(1).max(90),
  glosaAnalysisDays: z.number().int().min(1).max(180),
  queueBasis: z.enum(['liquidacao', 'atesto']),
});
