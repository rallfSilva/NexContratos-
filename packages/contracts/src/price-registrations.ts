import { z } from 'zod';
import { isoDate, keys, optionalText, optionalUf } from './common.js';
import { CONTRACT_DOCUMENT_STAGES, LEGAL_REGIMES } from './contracts-domain.js';
import type { RecordHistoryEntry } from './inspection.js';

/**
 * Atas de registro de preços (fase 08). O órgão gerencia a ata, participa da ata de outro órgão
 * ou adere a ela. Vigência, preço e quantidades saem de livros somente de inserção; os saldos são
 * calculados pelo banco e nunca ficam negativos.
 */

// ---------------------------------------------------------------------------
// Rótulos
// ---------------------------------------------------------------------------

export const AGENCY_SPHERES = {
  federal: 'Federal',
  estadual: 'Estadual',
  distrital: 'Distrital',
  municipal: 'Municipal',
} as const;
export type AgencySphere = keyof typeof AGENCY_SPHERES;

export const PR_ROLES = {
  gerenciador: 'Órgão gerenciador',
  participante: 'Órgão participante',
  aderente: 'Órgão aderente (não participante)',
} as const;
export type PrRole = keyof typeof PR_ROLES;

export const PR_STATUSES = {
  rascunho: 'Rascunho',
  vigente: 'Vigente',
  suspensa: 'Suspensa',
  encerrada: 'Encerrada',
  cancelada: 'Cancelada',
} as const;
export type PrStatus = keyof typeof PR_STATUSES;

/** Mudanças de situação permitidas (o banco confere de novo). */
export const PR_STATUS_TRANSITIONS: Record<PrStatus, PrStatus[]> = {
  rascunho: ['vigente', 'cancelada'],
  vigente: ['suspensa', 'encerrada', 'cancelada'],
  suspensa: ['vigente', 'encerrada', 'cancelada'],
  encerrada: [],
  cancelada: [],
};

export const PR_PROCUREMENT_ORIGINS = {
  licitacao: 'Licitação',
  contratacao_direta: 'Contratação direta',
} as const;
export type PrProcurementOrigin = keyof typeof PR_PROCUREMENT_ORIGINS;

export const PR_PARTY_KINDS = {
  gerenciador: 'Gerenciador',
  participante: 'Participante',
  nao_participante: 'Não participante (aderente)',
} as const;
export type PrPartyKind = keyof typeof PR_PARTY_KINDS;

export const PR_SUPPLIER_POSITIONS = {
  titular: 'Titular',
  reserva: 'Cadastro de reserva',
} as const;
export type PrSupplierPosition = keyof typeof PR_SUPPLIER_POSITIONS;

export const PR_RESERVE_KINDS = {
  igualou_preco: 'Aceitou o preço do primeiro colocado',
  manteve_proposta: 'Manteve a própria proposta',
} as const;
export type PrReserveKind = keyof typeof PR_RESERVE_KINDS;

export const PR_SUPPLIER_STATUSES = {
  ativo: 'Ativo',
  suspenso: 'Suspenso',
  liberado: 'Liberado do compromisso',
  cancelado: 'Registro cancelado',
} as const;
export type PrSupplierStatus = keyof typeof PR_SUPPLIER_STATUSES;

export const PR_ITEM_STATUSES = {
  ativo: 'Ativo',
  suspenso: 'Suspenso',
  cancelado: 'Cancelado',
} as const;
export type PrItemStatus = keyof typeof PR_ITEM_STATUSES;

export const PR_QUANTITY_ENTRY_KINDS = {
  registro: 'Registro',
  remanejamento_entrada: 'Remanejamento recebido',
  remanejamento_saida: 'Remanejamento cedido',
  reserva: 'Reserva de adesão',
  liberacao: 'Liberação de reserva',
  consumo: 'Contratação',
  estorno: 'Estorno de contratação',
  cancelamento: 'Cancelamento',
  correcao: 'Correção',
} as const;
export type PrQuantityEntryKind = keyof typeof PR_QUANTITY_ENTRY_KINDS;

export const PR_TERM_ENTRY_KINDS = {
  original: 'Vigência original',
  prorrogacao: 'Prorrogação',
  correcao: 'Correção',
} as const;
export type PrTermEntryKind = keyof typeof PR_TERM_ENTRY_KINDS;

export const PR_PRICE_ENTRY_KINDS = {
  original: 'Preço registrado',
  revisao: 'Revisão',
  correcao: 'Correção',
} as const;
export type PrPriceEntryKind = keyof typeof PR_PRICE_ENTRY_KINDS;

export const PR_REQUEST_TRACKS = {
  adesao_recebida: 'Adesão recebida',
  adesao_solicitada: 'Adesão solicitada',
  remanejamento: 'Remanejamento',
  revisao_preco: 'Revisão de preço',
  cancelamento: 'Cancelamento de registro',
} as const;
export type PrRequestTrack = keyof typeof PR_REQUEST_TRACKS;

/** Etapas possíveis dos procedimentos das atas (mesma lista fixa dos fluxos da fase 07). */
export const PR_WORKFLOW_STEPS = {
  registro: 'Registro do pedido',
  analise_documental: 'Análise documental',
  consulta_gerenciador: 'Consulta ao órgão gerenciador',
  aceite_fornecedor: 'Aceite do fornecedor',
  concordancia_orgao: 'Concordância do órgão que cede',
  negociacao: 'Negociação com o fornecedor',
  notificacao_defesa: 'Notificação e defesa do fornecedor',
  analise_gestor: 'Análise do gestor',
  manifestacao_tecnica: 'Manifestação técnica',
  analise_financeira: 'Análise financeira e orçamentária',
  analise_juridica: 'Análise jurídica',
  decisao: 'Decisão da autoridade competente',
  publicacao: 'Publicação',
  encerramento: 'Encerramento',
} as const;
export type PrWorkflowStep = keyof typeof PR_WORKFLOW_STEPS;

// ---------------------------------------------------------------------------
// Entradas
// ---------------------------------------------------------------------------

const quantity = z
  .string()
  .trim()
  .regex(/^\d{1,14}(\.\d{1,4})?$/, 'quantidade inválida (use ponto como separador decimal)')
  .refine((v) => Number(v) > 0, 'a quantidade deve ser maior que zero');
const unitPrice = z
  .string()
  .trim()
  .regex(/^\d{1,14}(\.\d{1,4})?$/, 'preço inválido (use ponto como separador decimal)');
const percent = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,4})?$/, 'percentual inválido');
const multiple = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,4})?$/, 'múltiplo inválido');
const optionalDate = isoDate.nullable().optional();
const optionalUuid = z.uuid().nullable().optional();
const reason = z.string().trim().min(10, 'informe o motivo (mínimo de 10 caracteres)').max(4000);

const cnpj = z
  .string()
  .trim()
  .transform((v) => v.replace(/[^0-9a-zA-Z]/g, '').toUpperCase())
  // Aceita o CNPJ alfanumérico (IN RFB 2.229/2024): 12 posições com letras e 2 dígitos.
  .refine((v) => /^[0-9A-Z]{12}\d{2}$/.test(v), 'CNPJ inválido (14 posições)');

export const externalAgencyInputSchema = z
  .object({
    name: z.string().trim().min(3, 'informe o nome do órgão').max(300),
    cnpj,
    sphere: z.enum(keys(AGENCY_SPHERES), { message: 'esfera inválida' }),
    uf: optionalUf,
    city: optionalText(100),
    ibgeCode: optionalText(7),
    unitCode: optionalText(30),
    email: optionalText(200),
    phone: optionalText(30),
    notes: optionalText(2000),
  })
  .refine((v) => v.sphere === 'federal' || !!v.uf, {
    message: 'informe a UF do órgão estadual, distrital ou municipal',
    path: ['uf'],
  });
export type ExternalAgencyInput = z.infer<typeof externalAgencyInputSchema>;

export const externalAgencyUpdateSchema = z.object({
  name: z.string().trim().min(3).max(300).optional(),
  uf: optionalUf,
  city: optionalText(100),
  ibgeCode: optionalText(7),
  unitCode: optionalText(30),
  email: optionalText(200),
  phone: optionalText(30),
  notes: optionalText(2000),
  active: z.boolean().optional(),
});
export type ExternalAgencyUpdate = z.infer<typeof externalAgencyUpdateSchema>;

/** Dados gerais da ata (etapa 1 do cadastro). */
const registrationFields = {
  number: z.string().trim().min(1, 'informe o número da ata').max(40),
  year: z.coerce.number().int().min(2000).max(2200),
  organizationId: z.uuid('entidade inválida'),
  managingUnitId: optionalUuid,
  managerAgencyId: optionalUuid,
  processNumber: optionalText(60),
  object: z.string().trim().min(10, 'descreva o objeto (mínimo de 10 caracteres)').max(4000),
  procurementOrigin: z.enum(keys(PR_PROCUREMENT_ORIGINS)).default('licitacao'),
  biddingModality: optionalText(60),
  biddingNumber: optionalText(40),
  biddingYear: z.coerce.number().int().min(2000).max(2200).nullable().optional(),
  judgmentCriterion: optionalText(60),
  legalRegime: z
    .enum(keys(LEGAL_REGIMES), { message: 'regime jurídico inválido' })
    .default('lei_14133'),
  regulation: optionalText(200),
  irpNumber: optionalText(40),
  irpStartsOn: optionalDate,
  irpEndsOn: optionalDate,
  signedOn: optionalDate,
  pncpPublishedOn: optionalDate,
  startsOn: isoDate,
  endsOn: isoDate,
  allowsAccession: z.boolean().default(true),
  pncpControlNumber: optionalText(60),
  pncpUrl: optionalText(500),
  // Contratação de origem no PNCP (cnpjCompra, anoCompra, sequencialCompra): exigida para
  // publicar a ata pelo NexContratos.
  pncpPurchaseCnpj: z
    .string()
    .trim()
    .transform((v) => v.replace(/[^0-9a-zA-Z]/g, '').toUpperCase())
    .refine((v) => v === '' || /^[0-9A-Z]{12}\d{2}$/.test(v), 'CNPJ inválido (14 posições)')
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional(),
  pncpPurchaseYear: z.coerce.number().int().min(1990).max(2200).nullable().optional(),
  pncpPurchaseSequence: z.coerce.number().int().min(1).max(999999).nullable().optional(),
  notes: optionalText(4000),
};

export const priceRegistrationCreateSchema = z
  .object({ role: z.enum(keys(PR_ROLES), { message: 'papel inválido' }), ...registrationFields })
  .refine((v) => v.endsOn >= v.startsOn, {
    message: 'o fim da vigência deve ser posterior ao início',
    path: ['endsOn'],
  })
  .refine((v) => (v.role === 'gerenciador') === !v.managerAgencyId, {
    message: 'informe o órgão gerenciador externo quando o órgão participa ou adere',
    path: ['managerAgencyId'],
  });
export type PriceRegistrationCreateInput = z.infer<typeof priceRegistrationCreateSchema>;

/**
 * Edição da ata. No rascunho, tudo; depois da entrada em vigor, a vigência só muda por
 * prorrogação e o papel não muda (o banco confere).
 */
export const priceRegistrationUpdateSchema = z.object({
  ...Object.fromEntries(
    Object.entries(registrationFields).map(([k, v]) => [
      k,
      // sem os valores padrão do cadastro: campo ausente na edição não muda
      (v instanceof z.ZodDefault ? (v.unwrap() as z.ZodType) : (v as z.ZodType)).optional(),
    ]),
  ),
  reason: optionalText(4000),
}) as unknown as z.ZodType<
  Partial<Omit<PriceRegistrationCreateInput, 'role'>> & { reason?: string | null }
>;
export type PriceRegistrationUpdateInput = z.infer<typeof priceRegistrationUpdateSchema>;

export const priceRegistrationStatusSchema = z.object({
  status: z.enum(keys(PR_STATUSES), { message: 'situação inválida' }),
  reason,
});
export type PriceRegistrationStatusInput = z.infer<typeof priceRegistrationStatusSchema>;

/** Prorrogação (art. 84): só estende, com prova de que o preço segue vantajoso. */
export const priceRegistrationExtensionSchema = z.object({
  endsOn: isoDate,
  effectiveOn: isoDate,
  justification: z
    .string()
    .trim()
    .min(20, 'demonstre que o preço continua vantajoso (mínimo de 20 caracteres)')
    .max(8000),
});
export type PriceRegistrationExtensionInput = z.infer<typeof priceRegistrationExtensionSchema>;

export const prPartyInputSchema = z
  .object({
    kind: z.enum(keys(PR_PARTY_KINDS), { message: 'tipo de parte inválido' }),
    organizationId: optionalUuid,
    managingUnitId: optionalUuid,
    externalAgencyId: optionalUuid,
    joinedOn: optionalDate,
    notes: optionalText(2000),
  })
  .refine((v) => !!v.organizationId !== !!v.externalAgencyId, {
    message: 'informe a entidade do órgão ou um órgão externo (um dos dois)',
    path: ['organizationId'],
  });
export type PrPartyInput = z.infer<typeof prPartyInputSchema>;

export const prPartyUpdateSchema = z.object({
  managingUnitId: optionalUuid,
  joinedOn: optionalDate,
  notes: optionalText(2000),
  active: z.boolean().optional(),
});
export type PrPartyUpdate = z.infer<typeof prPartyUpdateSchema>;

export const prSupplierInputSchema = z
  .object({
    supplierId: z.uuid('fornecedor inválido'),
    position: z.enum(keys(PR_SUPPLIER_POSITIONS)).default('titular'),
    classification: z.coerce.number().int().min(1).max(999).default(1),
    reserveKind: z.enum(keys(PR_RESERVE_KINDS)).nullable().optional(),
    signedOn: optionalDate,
    notes: optionalText(2000),
  })
  .refine((v) => (v.position === 'reserva') === !!v.reserveKind, {
    message: 'o cadastro de reserva informa se aceitou o preço do primeiro ou manteve a proposta',
    path: ['reserveKind'],
  });
export type PrSupplierInput = z.infer<typeof prSupplierInputSchema>;

export const prSupplierUpdateSchema = z
  .object({
    classification: z.coerce.number().int().min(1).max(999).optional(),
    signedOn: optionalDate,
    notes: optionalText(2000),
    status: z.enum(keys(PR_SUPPLIER_STATUSES)).optional(),
    statusReason: optionalText(4000),
  })
  .refine((v) => !v.status || v.status === 'ativo' || !!v.statusReason, {
    message: 'informe o motivo da mudança de situação',
    path: ['statusReason'],
  });
export type PrSupplierUpdate = z.infer<typeof prSupplierUpdateSchema>;

const allocationInput = z.object({ partyId: z.uuid('parte inválida'), quantity });

const itemFields = {
  number: z.coerce.number().int().min(1, 'número do item inválido').max(99999),
  lot: optionalText(40),
  catalogCode: optionalText(40),
  description: z.string().trim().min(3, 'descreva o item').max(4000),
  unit: z.string().trim().min(1, 'informe a unidade').max(40),
  brand: optionalText(120),
  model: optionalText(120),
  specification: optionalText(8000),
  registrationSupplierId: z.uuid('fornecedor registrado inválido'),
  region: optionalText(120),
  registeredQuantity: quantity,
  unitPrice,
  notes: optionalText(2000),
};

export const prItemInputSchema = z.object({
  ...itemFields,
  /** Distribuição entre gerenciador e participantes (substitui a atual quando enviada). */
  allocations: z.array(allocationInput).max(500).optional(),
});
export type PrItemInput = z.infer<typeof prItemInputSchema>;

/**
 * Edição do item. No rascunho, tudo; depois da entrada em vigor, só descrição, marca e
 * observações, e a situação (com motivo). Quantidade e preço mudam pelos livros.
 */
export const prItemUpdateSchema = z
  .object({
    ...Object.fromEntries(
      Object.entries(itemFields).map(([k, v]) => [k, (v as z.ZodType).optional()]),
    ),
    allocations: z.array(allocationInput).max(500).optional(),
    status: z.enum(keys(PR_ITEM_STATUSES)).optional(),
    statusReason: optionalText(4000),
  })
  .refine(
    (v) =>
      !(v as { status?: string }).status ||
      (v as { status?: string }).status === 'ativo' ||
      !!(v as { statusReason?: string | null }).statusReason,
    { message: 'informe o motivo da mudança de situação', path: ['statusReason'] },
  ) as unknown as z.ZodType<
  Partial<PrItemInput> & { status?: PrItemStatus; statusReason?: string | null }
>;
export type PrItemUpdate = z.infer<typeof prItemUpdateSchema>;

/** Importação de itens: CSV (texto) ou XLSX (base64), com prévia antes de gravar. */
export const prItemImportSchema = z
  .object({
    format: z.enum(['csv', 'xlsx']),
    content: z.string().min(1, 'envie o arquivo').max(8_000_000, 'arquivo grande demais'),
    /** `true` só valida e devolve a prévia; `false` grava tudo ou nada. */
    dryRun: z.boolean().default(true),
  })
  .strict();
export type PrItemImportInput = z.infer<typeof prItemImportSchema>;

export const PR_IMPORT_COLUMNS = [
  'numero',
  'lote',
  'codigo_catalogo',
  'descricao',
  'unidade',
  'marca',
  'modelo',
  'especificacao',
  'cnpj_fornecedor',
  'regiao',
  'quantidade',
  'preco_unitario',
] as const;

const optionalQueryUuid = z
  .uuid()
  .optional()
  .or(z.literal('').transform(() => undefined));

export const priceRegistrationListQuerySchema = z.object({
  organizationId: optionalQueryUuid,
  supplierId: optionalQueryUuid,
  role: z
    .enum(keys(PR_ROLES))
    .optional()
    .or(z.literal('').transform(() => undefined)),
  status: z
    .enum(keys(PR_STATUSES))
    .optional()
    .or(z.literal('').transform(() => undefined)),
  /** Atas vigentes que terminam nos próximos N dias. */
  expiringInDays: z.coerce.number().int().min(1).max(365).optional(),
  year: z.coerce.number().int().min(2000).max(2200).optional(),
  q: z.string().trim().max(200).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type PriceRegistrationListQuery = z.infer<typeof priceRegistrationListQuerySchema>;

export const prRuleInputSchema = z
  .object({
    code: z
      .string()
      .trim()
      .regex(/^[a-z0-9_]{2,60}$/, 'código inválido (letras minúsculas, números e _)'),
    name: z.string().trim().min(3).max(200),
    regulation: optionalText(200),
    legalBasis: z.string().trim().min(5, 'informe o fundamento normativo').max(2000),
    validFrom: isoDate,
    validTo: optionalDate,
    perAgencyLimitPct: percent.nullable().optional(),
    totalLimitMultiple: multiple.nullable().optional(),
    accessionContractDays: z.coerce.number().int().min(1).max(3650).nullable().optional(),
    renewsQuantitiesOnExtension: z.boolean().default(false),
    federalBlockedFromSubnational: z.boolean().default(true),
    municipalRequiresBidding: z.boolean().default(true),
    additionsConsumeBalance: z.boolean().default(false),
    exceptions: optionalText(4000),
  })
  .refine((v) => !v.validTo || v.validTo >= v.validFrom, {
    message: 'o fim da vigência da regra deve ser posterior ao início',
    path: ['validTo'],
  });
export type PrRuleInput = z.infer<typeof prRuleInputSchema>;

export const prRuleUpdateSchema = z.object({
  name: z.string().trim().min(3).max(200).optional(),
  legalBasis: z.string().trim().min(5).max(2000).optional(),
  validTo: optionalDate,
  perAgencyLimitPct: percent.nullable().optional(),
  totalLimitMultiple: multiple.nullable().optional(),
  accessionContractDays: z.coerce.number().int().min(1).max(3650).nullable().optional(),
  renewsQuantitiesOnExtension: z.boolean().optional(),
  federalBlockedFromSubnational: z.boolean().optional(),
  municipalRequiresBidding: z.boolean().optional(),
  additionsConsumeBalance: z.boolean().optional(),
  exceptions: optionalText(4000),
  active: z.boolean().optional(),
  reason,
});
export type PrRuleUpdate = z.infer<typeof prRuleUpdateSchema>;

export const prWorkflowStepsUpdateSchema = z.object({
  steps: z
    .array(
      z.object({
        stepCode: z.enum(keys(PR_WORKFLOW_STEPS), { message: 'etapa inválida' }),
        roleCode: optionalText(60),
        dueDays: z.coerce.number().int().min(1).max(365).nullable().optional(),
        required: z.boolean().default(true),
      }),
    )
    .min(2, 'o fluxo precisa de ao menos duas etapas')
    .max(20),
  reason,
});
export type PrWorkflowStepsUpdate = z.infer<typeof prWorkflowStepsUpdateSchema>;

// ---------------------------------------------------------------------------
// Saídas
// ---------------------------------------------------------------------------

export interface ExternalAgency {
  id: string;
  name: string;
  cnpj: string;
  sphere: AgencySphere;
  uf: string | null;
  city: string | null;
  ibgeCode: string | null;
  unitCode: string | null;
  email: string | null;
  phone: string | null;
  notes: string | null;
  active: boolean;
}

export interface PriceRegistrationSummary {
  id: string;
  number: string;
  year: number;
  role: PrRole;
  status: PrStatus;
  object: string;
  organization: { id: string; name: string };
  managerName: string;
  startsOn: string;
  endsOn: string;
  daysToEnd: number | null;
  itemCount: number;
  supplierNames: string[];
  /** Valores só para quem tem `contracts:price_registration:value_read`. */
  registeredValue: string | null;
  availableValue: string | null;
  consumedValue: string | null;
  allowsAccession: boolean;
}

export interface PriceRegistrationListResult {
  items: PriceRegistrationSummary[];
  total: number;
  page: number;
  pageSize: number;
}

export interface PriceRegistrationOverview {
  byStatus: { status: PrStatus; total: number }[];
  byRole: { role: PrRole; total: number }[];
  expiring: { in30: number; in60: number; in90: number };
  values: { registered: string; consumed: string; available: string } | null;
  openRequests: number;
}

export interface PrParty {
  id: string;
  kind: PrPartyKind;
  name: string;
  organizationId: string | null;
  externalAgencyId: string | null;
  managingUnitId: string | null;
  sphere: AgencySphere | null;
  uf: string | null;
  joinedOn: string | null;
  notes: string | null;
  active: boolean;
}

export interface PrSupplier {
  id: string;
  supplierId: string;
  name: string;
  document: string;
  position: PrSupplierPosition;
  classification: number;
  reserveKind: PrReserveKind | null;
  status: PrSupplierStatus;
  statusReason: string | null;
  signedOn: string | null;
  notes: string | null;
}

export interface PrItemBalance {
  distributed: string;
  accessionUsed: string;
  reserved: string;
  consumed: string;
  cancelled: string;
  available: string;
}

export interface PrItem {
  id: string;
  number: number;
  lot: string | null;
  catalogCode: string | null;
  description: string;
  unit: string;
  brand: string | null;
  model: string | null;
  specification: string | null;
  registrationSupplierId: string;
  supplierName: string;
  region: string | null;
  registeredQuantity: string;
  unitPrice: string | null;
  status: PrItemStatus;
  statusReason: string | null;
  notes: string | null;
  dataOrigin: 'digitado' | 'importado';
  allocations: { partyId: string; quantity: string }[];
  balance: PrItemBalance;
}

export interface PrPartyBalance {
  itemId: string;
  partyId: string;
  distributed: string;
  reserved: string;
  consumed: string;
  cancelled: string;
  available: string;
}

export interface PrTermEntry {
  id: string;
  kind: PrTermEntryKind;
  startsOn: string | null;
  endsOn: string;
  effectiveOn: string;
  justification: string | null;
  reason: string | null;
  createdAt: string;
}

export interface PrQuantityEntry {
  id: string;
  itemId: string;
  itemNumber: number;
  partyId: string;
  partyName: string;
  kind: PrQuantityEntryKind;
  quantity: string;
  effectiveOn: string;
  requestId: string | null;
  contractId: string | null;
  contractNumber: string | null;
  reason: string | null;
  createdAt: string;
}

export interface PrPriceEntry {
  id: string;
  itemId: string;
  itemNumber: number;
  kind: PrPriceEntryKind;
  unitPrice: string;
  effectiveOn: string;
  requestId: string | null;
  reason: string | null;
  createdAt: string;
}

export interface PriceRegistrationDetail {
  id: string;
  number: string;
  year: number;
  role: PrRole;
  status: PrStatus;
  statusReason: string | null;
  organization: { id: string; name: string };
  managingUnitId: string | null;
  managerAgency: { id: string; name: string; sphere: AgencySphere; uf: string | null } | null;
  processNumber: string | null;
  object: string;
  procurementOrigin: PrProcurementOrigin;
  biddingModality: string | null;
  biddingNumber: string | null;
  biddingYear: number | null;
  judgmentCriterion: string | null;
  legalRegime: string;
  regulation: string | null;
  irpNumber: string | null;
  irpStartsOn: string | null;
  irpEndsOn: string | null;
  signedOn: string | null;
  pncpPublishedOn: string | null;
  startsOn: string;
  endsOn: string;
  allowsAccession: boolean;
  pncpControlNumber: string | null;
  pncpUrl: string | null;
  pncpPurchaseCnpj: string | null;
  pncpPurchaseYear: number | null;
  pncpPurchaseSequence: number | null;
  notes: string | null;
  activatedAt: string | null;
  /** Fim máximo da vigência com a prorrogação (art. 84), quando a Lei 14.133 se aplica. */
  maxEndsOn: string | null;
  showValues: boolean;
  parties: PrParty[];
  suppliers: PrSupplier[];
  items: PrItem[];
  terms: PrTermEntry[];
  history: RecordHistoryEntry[];
  /** Pendências para entrar em vigor (vazio quando pode). */
  activationIssues: string[];
  permissions: {
    update: boolean;
    manageItems: boolean;
    manageParties: boolean;
  };
}

export interface PrItemImportRow {
  line: number;
  number: number | null;
  description: string | null;
  unit: string | null;
  supplierDocument: string | null;
  registeredQuantity: string | null;
  unitPrice: string | null;
  errors: string[];
}

export interface PrItemImportResult {
  dryRun: boolean;
  total: number;
  valid: number;
  invalid: number;
  rows: PrItemImportRow[];
  /** Quantos itens foram gravados (0 na prévia ou quando houve erro). */
  imported: number;
}

export interface PrRule {
  id: string;
  code: string;
  name: string;
  regulation: string | null;
  legalBasis: string;
  validFrom: string;
  validTo: string | null;
  perAgencyLimitPct: string | null;
  totalLimitMultiple: string | null;
  accessionContractDays: number | null;
  renewsQuantitiesOnExtension: boolean;
  federalBlockedFromSubnational: boolean;
  municipalRequiresBidding: boolean;
  additionsConsumeBalance: boolean;
  exceptions: string | null;
  isSystem: boolean;
  active: boolean;
}

export interface PrWorkflowTemplate {
  id: string;
  track: PrRequestTrack;
  name: string;
  isDefault: boolean;
  active: boolean;
  steps: {
    position: number;
    stepCode: PrWorkflowStep;
    roleCode: string | null;
    dueDays: number | null;
    required: boolean;
  }[];
}

export interface PrWriteResult {
  id: string;
  warnings: string[];
}

// ---------------------------------------------------------------------------
// Procedimentos das atas (fase 08, entrega 3): adesões
// ---------------------------------------------------------------------------

export const PR_REQUEST_STATUSES = {
  rascunho: 'Rascunho',
  em_instrucao: 'Em instrução',
  aguardando_gerenciador: 'Aguardando o gerenciador',
  aguardando_fornecedor: 'Aguardando o fornecedor',
  aguardando_decisao: 'Aguardando decisão',
  autorizada: 'Autorizada',
  recusada: 'Recusada',
  contratada: 'Contratada',
  expirada: 'Expirada',
  cancelada: 'Cancelada',
  encerrada: 'Encerrada',
} as const;
export type PrRequestStatus = keyof typeof PR_REQUEST_STATUSES;
export const PR_REQUEST_OPEN: PrRequestStatus[] = [
  'rascunho',
  'em_instrucao',
  'aguardando_gerenciador',
  'aguardando_fornecedor',
  'aguardando_decisao',
];

export const PR_OPINION_KINDS = {
  gerenciador: 'Manifestação do gerenciador',
  fornecedor: 'Manifestação do fornecedor',
  orgao_cedente: 'Concordância do órgão que cede',
  tecnica: 'Manifestação técnica',
  juridica: 'Parecer jurídico',
  financeira: 'Manifestação financeira e orçamentária',
} as const;
export type PrOpinionKind = keyof typeof PR_OPINION_KINDS;

export const PR_DECISIONS = {
  autorizado: 'Autorizado',
  autorizado_parcialmente: 'Autorizado parcialmente',
  recusado: 'Recusado',
} as const;
export type PrDecision = keyof typeof PR_DECISIONS;

export const PR_REQUEST_ACTIONS = {
  encaminhar: 'Encaminhar para etapa',
  manifestar: 'Registrar manifestação',
  registrar_aceite: 'Registrar aceite',
  enviar_decisao: 'Enviar para decisão',
  decidir: 'Decidir',
  prorrogar_prazo: 'Prorrogar prazo para contratar',
  registrar_notificacao: 'Registrar notificação do fornecedor',
  registrar_defesa: 'Registrar defesa do fornecedor',
  cancelar: 'Cancelar',
  encerrar: 'Encerrar',
} as const;
export type PrRequestAction = keyof typeof PR_REQUEST_ACTIONS;

const longText = (min: number, message: string) => z.string().trim().min(min, message).max(8000);

const accessionLine = z.object({
  itemId: z.uuid('item inválido'),
  requestedQuantity: quantity,
  notes: optionalText(2000),
});

const accessionFields = {
  description: longText(10, 'descreva o pedido (mínimo de 10 caracteres)'),
  justification: longText(10, 'justifique a necessidade (mínimo de 10 caracteres)'),
  legalBasis: optionalText(500),
  requestedOn: isoDate,
  /** Art. 86, § 2º, I: vantagem da adesão, inclusive em desabastecimento ou descontinuidade. */
  advantageJustification: longText(20, 'demonstre a vantagem da adesão (mínimo de 20 caracteres)'),
  /** Art. 86, § 2º, II: preços compatíveis com o mercado (pesquisa do art. 23). */
  marketCompatibility: longText(
    20,
    'demonstre a compatibilidade dos preços com o mercado (mínimo de 20 caracteres)',
  ),
  lines: z
    .array(accessionLine)
    .min(1, 'informe ao menos um item')
    .max(500)
    .refine((l) => new Set(l.map((x) => x.itemId)).size === l.length, 'item repetido no pedido'),
};

/**
 * Pedido de adesão. Na ata gerenciada pelo órgão (adesão recebida), informe quem adere: um órgão
 * externo ou outra entidade do próprio cliente. Na ata de outro órgão (adesão solicitada), quem
 * adere é o próprio órgão e os campos de quem adere ficam vazios.
 */
export const accessionCreateSchema = z
  .object({
    externalAgencyId: optionalUuid,
    organizationId: optionalUuid,
    ...accessionFields,
  })
  .refine((v) => !(v.externalAgencyId && v.organizationId), {
    message: 'informe um órgão externo ou uma entidade, não os dois',
    path: ['externalAgencyId'],
  });
export type AccessionCreateInput = z.infer<typeof accessionCreateSchema>;

export const prRequestUpdateSchema = z.object({
  description: accessionFields.description.optional(),
  justification: accessionFields.justification.optional(),
  legalBasis: optionalText(500),
  requestedOn: isoDate.optional(),
  advantageJustification: accessionFields.advantageJustification.optional(),
  marketCompatibility: accessionFields.marketCompatibility.optional(),
  lines: accessionFields.lines.optional(),
});
export type PrRequestUpdateInput = z.infer<typeof prRequestUpdateSchema>;

const actionText = longText(10, 'registre o despacho (mínimo de 10 caracteres)');

export const prRequestActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('encaminhar'),
    stepCode: z.enum(keys(PR_WORKFLOW_STEPS), { message: 'etapa inválida' }),
    text: actionText,
  }),
  z.object({
    action: z.literal('manifestar'),
    opinionKind: z.enum(keys(PR_OPINION_KINDS), { message: 'tipo de manifestação inválido' }),
    text: actionText,
  }),
  /** Aceite prévio do gerenciador ou do fornecedor (art. 86, § 2º, III). */
  z.object({
    action: z.literal('registrar_aceite'),
    /** `orgao_cedente`: concordância prévia de quem cede no remanejamento (art. 30, § 4º). */
    party: z.enum(['gerenciador', 'fornecedor', 'orgao_cedente']),
    /** Parte que concorda (remanejamento com mais de um órgão cedente). */
    partyId: optionalUuid,
    on: isoDate,
    text: actionText,
  }),
  /** Cancelamento do registro: notificação e defesa do fornecedor (contraditório). */
  z.object({ action: z.literal('registrar_notificacao'), on: isoDate, text: actionText }),
  z.object({ action: z.literal('registrar_defesa'), on: isoDate, text: actionText }),
  z.object({ action: z.literal('enviar_decisao'), text: actionText }),
  z.object({
    action: z.literal('decidir'),
    decision: z.enum(keys(PR_DECISIONS), { message: 'decisão inválida' }),
    text: actionText,
    /** Quantidade autorizada por linha (obrigatória na autorização parcial). */
    lines: z
      .array(
        z.object({
          lineId: z.uuid(),
          approvedQuantity: z
            .string()
            .trim()
            .regex(/^\d{1,14}(\.\d{1,4})?$/)
            .optional(),
          /** Revisão de preço: preço aprovado do item. */
          approvedUnitPrice: unitPrice.optional(),
        }),
      )
      .max(500)
      .optional(),
    /** Revisão de preço: a partir de quando o preço novo vale (contratações futuras). */
    effectiveOn: isoDate.optional(),
    /** Fundamentação para autorizar apesar de impedimento aparente (limite ou quem pode aderir). */
    overrideReason: z.string().trim().min(20).max(8000).optional(),
  }),
  /** Prorrogação excepcional do prazo para contratar (Decreto 11.462/2023, art. 31, § 3º). */
  z.object({ action: z.literal('prorrogar_prazo'), expiresOn: isoDate, text: actionText }),
  z.object({ action: z.literal('cancelar'), text: actionText }),
  z.object({ action: z.literal('encerrar'), text: actionText }),
]);
export type PrRequestActionInput = z.infer<typeof prRequestActionSchema>;

export const prRequestListQuerySchema = z.object({
  priceRegistrationId: optionalQueryUuid,
  track: z
    .enum(keys(PR_REQUEST_TRACKS))
    .optional()
    .or(z.literal('').transform(() => undefined)),
  status: z
    .enum(keys(PR_REQUEST_STATUSES))
    .optional()
    .or(z.literal('').transform(() => undefined)),
  group: z
    .enum(['abertos', 'aguardando_decisao', 'autorizadas', 'a_vencer', 'concluidos'])
    .optional()
    .or(z.literal('').transform(() => undefined)),
  q: z.string().trim().max(200).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type PrRequestListQuery = z.infer<typeof prRequestListQuerySchema>;

export interface PrImpediment {
  code:
    'sem_regra' | 'limite_orgao' | 'limite_total' | 'esfera_federal' | 'municipal_sem_licitacao';
  message: string;
  itemNumber?: number;
}

export interface PrRequestSummary {
  id: string;
  number: number;
  year: number;
  track: PrRequestTrack;
  status: PrRequestStatus;
  priceRegistration: { id: string; number: string; year: number; object: string };
  partyName: string | null;
  description: string;
  requestedOn: string;
  currentStep: PrWorkflowStep | null;
  stepDueOn: string | null;
  overdue: boolean;
  expiresOn: string | null;
  impediments: number;
  createdAt: string;
}

export interface PrRequestListResult {
  items: PrRequestSummary[];
  total: number;
  page: number;
  pageSize: number;
}

export interface PrRequestLine {
  id: string;
  position: number;
  item: { id: string; number: number; description: string; unit: string };
  requestedQuantity: string | null;
  approvedQuantity: string | null;
  /** Reserva ainda não usada por contrato (adesão autorizada). */
  openReserve: string | null;
  limits: {
    registeredQuantity: string;
    perAgencyLimit: string | null;
    perAgencyUsed: string;
    totalLimit: string | null;
    totalUsed: string;
  };
  notes: string | null;
  /** Remanejamento: quem cede e quando concordou. */
  fromParty: { id: string; name: string; kind: PrPartyKind } | null;
  fromPartyConsentOn: string | null;
  /** Destino da linha (remanejamento). */
  toParty: { id: string; name: string; kind: PrPartyKind } | null;
  /** Revisão de preço: preço vigente, pedido, de mercado e aprovado. */
  currentUnitPrice: string | null;
  requestedUnitPrice: string | null;
  marketUnitPrice: string | null;
  approvedUnitPrice: string | null;
}

export interface PrRequestStep {
  id: string;
  stepCode: PrWorkflowStep | null;
  action: string;
  opinionKind: PrOpinionKind | null;
  fromStatus: PrRequestStatus | null;
  toStatus: PrRequestStatus | null;
  text: string;
  actor: string | null;
  createdAt: string;
}

export interface PrRequestDetail extends PrRequestSummary {
  statusReason: string | null;
  party: { id: string; name: string; kind: PrPartyKind; sphere: string | null } | null;
  justification: string;
  legalBasis: string | null;
  advantageJustification: string | null;
  marketCompatibility: string | null;
  managerConsentOn: string | null;
  supplierConsentOn: string | null;
  impedimentList: PrImpediment[];
  overrideReason: string | null;
  decision: PrDecision | null;
  decisionBasis: string | null;
  decidedAt: string | null;
  authorizedOn: string | null;
  rule: { code: string; name: string; accessionContractDays: number | null } | null;
  /** Revisão de preço e cancelamento: fornecedor alcançado. */
  registrationSupplier: { id: string; name: string; status: string } | null;
  cancellationReason: PrCancellationReason | null;
  noticeOn: string | null;
  defenseOn: string | null;
  keepWithoutNewContracts: boolean;
  workflow: { stepCode: PrWorkflowStep; roleCode: string | null; required: boolean }[];
  lines: PrRequestLine[];
  steps: PrRequestStep[];
  availableActions: PrRequestAction[];
}

export interface PrAccessionLimit {
  itemId: string;
  number: number;
  description: string;
  registeredQuantity: string;
  accessionUsed: string;
  perAgencyLimit: string | null;
  totalLimit: string | null;
  totalAvailable: string | null;
}

// ---------------------------------------------------------------------------
// Remanejamento, revisão de preço, cancelamento e contratação decorrente (entrega 4)
// ---------------------------------------------------------------------------

export const PR_CANCELLATION_REASONS = {
  descumprimento_condicoes: 'Descumprimento das condições da ata',
  nao_retirada_nota: 'Não retirada da nota de empenho ou instrumento',
  preco_superior_mercado: 'Preço superior ao de mercado sem redução',
  sancao: 'Sanção que impede licitar ou contratar',
  caso_fortuito: 'Caso fortuito ou força maior',
  interesse_publico: 'Razões de interesse público',
  pedido_fornecedor: 'Pedido do fornecedor (fato superveniente)',
  outro: 'Outro motivo',
} as const;
export type PrCancellationReason = keyof typeof PR_CANCELLATION_REASONS;

const requestTexts = {
  description: longText(10, 'descreva o pedido (mínimo de 10 caracteres)'),
  justification: longText(10, 'justifique o pedido (mínimo de 10 caracteres)'),
  legalBasis: optionalText(500),
  requestedOn: isoDate,
};

/** Remanejamento entre gerenciador e participantes, ou para não participante (art. 30). */
export const reallocationCreateSchema = z.object({
  ...requestTexts,
  lines: z
    .array(
      z
        .object({
          itemId: z.uuid('item inválido'),
          fromPartyId: z.uuid('órgão que cede inválido'),
          partyId: z.uuid('órgão que recebe inválido'),
          requestedQuantity: quantity,
          notes: optionalText(2000),
        })
        .refine((l) => l.fromPartyId !== l.partyId, {
          message: 'quem cede e quem recebe precisam ser órgãos diferentes',
          path: ['partyId'],
        }),
    )
    .min(1, 'informe ao menos um item')
    .max(500),
});
export type ReallocationCreateInput = z.infer<typeof reallocationCreateSchema>;

/**
 * Revisão de preço (Decreto 11.462/2023, arts. 25 a 27): redução quando o preço registrado
 * fica acima do mercado (exige o aceite do fornecedor), ou aumento a pedido do fornecedor por
 * fato superveniente, com planilha de custos. A direção sai do preço pedido contra o atual.
 */
export const priceRevisionCreateSchema = z.object({
  ...requestTexts,
  registrationSupplierId: z.uuid('fornecedor registrado inválido'),
  lines: z
    .array(
      z.object({
        itemId: z.uuid('item inválido'),
        requestedUnitPrice: unitPrice,
        marketUnitPrice: unitPrice.nullable().optional(),
        notes: optionalText(2000),
      }),
    )
    .min(1, 'informe ao menos um item')
    .max(500)
    .refine((l) => new Set(l.map((x) => x.itemId)).size === l.length, 'item repetido no pedido'),
});
export type PriceRevisionCreateInput = z.infer<typeof priceRevisionCreateSchema>;

/**
 * Cancelamento do registro do fornecedor (arts. 28 e 29), com contraditório. Sem itens, alcança
 * todos os itens do fornecedor. `keepWithoutNewContracts` mantém o registro sem novas
 * contratações enquanto durar a sanção (art. 28, § 1º).
 */
export const cancellationCreateSchema = z.object({
  ...requestTexts,
  registrationSupplierId: z.uuid('fornecedor registrado inválido'),
  cancellationReason: z.enum(keys(PR_CANCELLATION_REASONS), { message: 'hipótese inválida' }),
  keepWithoutNewContracts: z.boolean().default(false),
  itemIds: z.array(z.uuid()).max(500).default([]),
});
export type CancellationCreateInput = z.infer<typeof cancellationCreateSchema>;

/** Vínculo do contrato (em rascunho) com a ata e os itens dela. */
export const contractPriceRegistrationSchema = z.object({
  priceRegistrationId: z.uuid('ata inválida').nullable(),
  /** Adesão autorizada que dá origem ao contrato (obrigatória para não participante). */
  requestId: optionalUuid,
  items: z
    .array(z.object({ contractItemId: z.uuid(), priceRegistrationItemId: z.uuid() }))
    .max(500)
    .default([]),
});
export type ContractPriceRegistrationInput = z.infer<typeof contractPriceRegistrationSchema>;

export interface ContractPriceRegistrationResult {
  contractId: string;
  warnings: string[];
}

/** Vínculo atual do contrato com a ata (tela de contratação decorrente). */
export interface ContractPriceRegistrationLink {
  priceRegistration: { id: string; number: string; year: number; status: PrStatus } | null;
  requestId: string | null;
  items: { contractItemId: string; priceRegistrationItemId: string }[];
}

export interface PrDerivedContract {
  id: string;
  number: string;
  status: string;
  organizationName: string;
  supplierName: string;
  signedOn: string | null;
  startsOn: string;
  requestId: string | null;
  partyName: string | null;
  contractedValue: string | null;
  committedValue: string | null;
  liquidatedValue: string | null;
  paidValue: string | null;
  warnings: string[];
}

// ---------------------------------------------------------------------------
// Documentos da ata e dos procedimentos (entrega 5)
// ---------------------------------------------------------------------------

export const PR_DOCUMENT_KINDS = {
  ata_assinada: 'Ata assinada',
  edital: 'Edital',
  termo_referencia: 'Termo de referência',
  proposta: 'Proposta do fornecedor',
  publicacao: 'Publicação',
  intencao_registro_precos: 'Intenção de registro de preços',
  pedido_adesao: 'Pedido de adesão',
  aceite_gerenciador: 'Anuência do gerenciador',
  aceite_fornecedor: 'Aceite do fornecedor',
  concordancia_orgao: 'Concordância do órgão cedente',
  pesquisa_precos: 'Pesquisa de preços',
  planilha_custos: 'Planilha de custos',
  parecer_juridico: 'Parecer jurídico',
  parecer_tecnico: 'Parecer técnico',
  notificacao: 'Notificação do fornecedor',
  defesa: 'Defesa do fornecedor',
  decisao: 'Decisão',
  termo_prorrogacao: 'Termo de prorrogação',
  outro: 'Outro',
} as const;
export type PrDocumentKind = keyof typeof PR_DOCUMENT_KINDS;

/**
 * Metadados do documento (multipart, campo `dados`). `requestId` liga o documento a um
 * procedimento da ata; publicação informa veículo e referência (sem integração com o PNCP).
 */
export const prDocumentInputSchema = z.object({
  kind: z.enum(keys(PR_DOCUMENT_KINDS)),
  title: z.string().trim().min(2, 'informe o título').max(200),
  description: optionalText(1000),
  documentDate: isoDate.nullable().optional(),
  supersedesId: z.uuid().nullable().optional(),
  reason: optionalText(500),
  stage: z.enum(keys(CONTRACT_DOCUMENT_STAGES)).nullable().optional(),
  requestId: z.uuid().nullable().optional(),
  publicationVehicle: optionalText(200),
  publicationReference: optionalText(500),
});
export type PrDocumentInput = z.input<typeof prDocumentInputSchema>;

export const prDocumentCancelSchema = z.object({
  reason: z.string().trim().min(5, 'informe o motivo (mínimo de 5 caracteres)').max(1000),
});

export const prDocumentListQuerySchema = z.object({
  todas: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  requestId: z.uuid().optional(),
});

export interface PrDocument {
  id: string;
  priceRegistrationId: string;
  requestId: string | null;
  kind: PrDocumentKind;
  title: string;
  description: string | null;
  documentDate: string | null;
  version: number;
  supersedesId: string | null;
  status: 'current' | 'superseded' | 'cancelled';
  statusReason: string | null;
  stage: keyof typeof CONTRACT_DOCUMENT_STAGES | null;
  publicationVehicle: string | null;
  publicationReference: string | null;
  file: { id: string; name: string; mimeType: string; sizeBytes: number; sha256: string | null };
  createdAt: string;
  createdBy: string | null;
}

// ---------------------------------------------------------------------------
// Relatórios das atas (entrega 5): PDF pelo worker, com código de verificação, e XLSX na hora
// ---------------------------------------------------------------------------

export const PR_REPORT_KINDS = {
  atas_relacao: 'Relação de atas de registro de preços',
  atas_itens_saldos: 'Itens e saldos das atas',
  atas_consumo: 'Consumo por item e órgão',
  atas_adesoes: 'Adesões às atas',
  atas_procedimentos: 'Remanejamentos, revisões de preço e cancelamentos',
  atas_contratacoes: 'Contratações decorrentes das atas',
} as const;
export type PrReportKind = keyof typeof PR_REPORT_KINDS;

export const prReportRequestSchema = z
  .object({
    kind: z.enum(keys(PR_REPORT_KINDS), { message: 'relatório inválido' }),
    priceRegistrationId: z.uuid('ata inválida').nullable().optional(),
    organizationId: z.uuid('entidade inválida').nullable().optional(),
    status: z
      .enum(['rascunho', 'vigente', 'suspensa', 'encerrada', 'cancelada'])
      .nullable()
      .optional(),
    periodStart: isoDate.nullable().optional(),
    periodEnd: isoDate.nullable().optional(),
  })
  .refine((v) => !v.periodStart || !v.periodEnd || v.periodEnd >= v.periodStart, {
    message: 'o fim do período não pode ser antes do início',
    path: ['periodEnd'],
  });
export type PrReportRequestInput = z.infer<typeof prReportRequestSchema>;

export const prReportListQuerySchema = z.object({
  kind: z.enum(keys(PR_REPORT_KINDS)).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export interface PrReportSummary {
  id: string;
  kind: PrReportKind;
  title: string;
  status: 'pendente' | 'emitido' | 'falhou';
  statusReason: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  filters: {
    priceRegistrationId: string | null;
    organizationId: string | null;
    status: string | null;
    includeValues: boolean;
  };
  verificationCode: string;
  requestedBy: string | null;
  createdAt: string;
  issuedAt: string | null;
  sizeBytes: number | null;
}
