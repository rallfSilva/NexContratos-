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
