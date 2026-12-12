import { z } from 'zod';
import type { SupplierBankAccount, SupplierContact, SupplierDocument } from './suppliers.js';
import {
  addressFields,
  isoDate,
  keys,
  optionalEmail,
  optionalText,
  reasonSchema,
} from './common.js';

/**
 * Módulo de contratos: fornecedores, contratos, itens, valores, classificação, linha do tempo e
 * designações.
 * Valores monetários trafegam como texto decimal ("1250000.00") para não perder precisão.
 */

export const SUPPLIER_STATUS = { active: 'Ativo', inactive: 'Inativo' } as const;
export const PERSON_TYPES = { pj: 'Pessoa jurídica', pf: 'Pessoa física' } as const;

export const CONTRACT_STATUS = {
  draft: 'Rascunho',
  active: 'Vigente',
  suspended: 'Suspenso',
  closed: 'Encerrado',
  terminated: 'Rescindido',
  cancelled: 'Cancelado',
} as const;
export type ContractStatus = keyof typeof CONTRACT_STATUS;

/** Origem da contratação (Lei 14.133/2021, arts. 28, 72, 74, 75 e 86, e regimes anteriores). */
export const PROCUREMENT_ORIGINS = {
  licitacao: 'Licitação',
  dispensa: 'Dispensa de licitação',
  inexigibilidade: 'Inexigibilidade',
  adesao_ata: 'Adesão a ata de registro de preços',
  contratacao_direta: 'Contratação direta',
  outra: 'Outra hipótese legal',
} as const;
export type ProcurementOrigin = keyof typeof PROCUREMENT_ORIGINS;

/** Modalidades de licitação; tomada de preços e convite só existem nos regimes anteriores. */
export const BIDDING_MODALITIES = {
  pregao: 'Pregão',
  concorrencia: 'Concorrência',
  concurso: 'Concurso',
  leilao: 'Leilão',
  dialogo_competitivo: 'Diálogo competitivo',
  tomada_precos: 'Tomada de preços',
  convite: 'Convite',
  outra: 'Outra',
} as const;
export type BiddingModality = keyof typeof BIDDING_MODALITIES;

/** Regime jurídico do contrato: a plataforma não presume que todos seguem a Lei 14.133/2021. */
export const LEGAL_REGIMES = {
  lei_14133: 'Lei nº 14.133/2021',
  lei_8666: 'Lei nº 8.666/1993',
  lei_10520: 'Lei nº 10.520/2002 (pregão)',
  lei_13303: 'Lei nº 13.303/2016 (estatais)',
  lei_12462: 'Lei nº 12.462/2011 (RDC)',
  outro: 'Outro regime',
} as const;

export const INSTRUMENT_TYPES = {
  contrato: 'Contrato',
  carta_contrato: 'Carta-contrato',
  nota_empenho: 'Nota de empenho',
  autorizacao_compra: 'Autorização de compra',
  ordem_servico: 'Ordem de execução de serviço',
  ordem_fornecimento: 'Ordem de fornecimento',
  termo_compromisso: 'Termo de compromisso',
  outro: 'Outro instrumento',
} as const;

export const TERM_UNITS = { dias: 'dias', meses: 'meses', anos: 'anos' } as const;

export const VALIDITY_REGIMES = {
  prazo_determinado: 'Prazo determinado',
  servico_continuo: 'Serviço ou fornecimento contínuo',
  escopo: 'Por escopo',
  indeterminado: 'Prazo indeterminado (hipóteses legais)',
  outro: 'Outro',
} as const;

/**
 * Possibilidade de prorrogação. "A avaliar" é o padrão: depende do regime jurídico, da natureza
 * do objeto e das condições legais, e a plataforma não conclui isso sozinha.
 */
export const EXTENSION_POSSIBILITIES = {
  a_avaliar: 'A avaliar',
  permitida: 'Prevista no contrato',
  nao_permitida: 'Não prevista',
} as const;

export const VALUE_ENTRY_KINDS = {
  original: 'Valor original',
  acrescimo: 'Acréscimo',
  supressao: 'Supressão',
  reajuste: 'Reajuste',
  repactuacao: 'Repactuação',
  revisao: 'Revisão ou reequilíbrio',
  outro: 'Outro',
  estorno: 'Estorno de lançamento',
} as const;

export const CONTRACT_EVENT_TYPES = {
  created: 'Cadastro',
  updated: 'Alteração cadastral',
  approved: 'Aprovação',
  signed: 'Assinatura',
  published: 'Publicação',
  validity_started: 'Início da vigência',
  designation_added: 'Designação',
  designation_replaced: 'Substituição de responsável',
  designation_revoked: 'Revogação de designação',
  document_added: 'Inclusão de documento',
  document_replaced: 'Nova versão de documento',
  document_cancelled: 'Cancelamento de documento',
  item_changed: 'Alteração de itens',
  value_entry: 'Movimento de valor',
  classification_changed: 'Classificação',
  status_changed: 'Mudança de situação',
  suspended: 'Suspensão',
  resumed: 'Retomada',
  closed: 'Encerramento',
  terminated: 'Rescisão',
  cancelled: 'Cancelamento',
  note: 'Anotação',
  inspection_plan_approved: 'Plano de fiscalização aprovado',
  inspection_scheduled: 'Inspeção agendada',
  inspection_completed: 'Inspeção concluída',
  inspection_cancelled: 'Inspeção cancelada',
  occurrence_registered: 'Ocorrência registrada',
  occurrence_closed: 'Ocorrência encerrada',
  communication_sent: 'Comunicação enviada',
  corrective_action_registered: 'Providência registrada',
  measurement_registered: 'Medição registrada',
  measurement_attested: 'Medição atestada',
  inspection_report_issued: 'Relatório de fiscalização emitido',
  commitment_registered: 'Empenho registrado',
  commitment_moved: 'Movimento de empenho',
  invoice_registered: 'Nota fiscal recebida',
  invoice_attested: 'Nota fiscal atestada',
  invoice_rejected: 'Nota fiscal rejeitada',
  liquidation_registered: 'Liquidação registrada',
  liquidation_reversed: 'Liquidação estornada',
  payment_registered: 'Pagamento registrado',
  payment_reversed: 'Pagamento estornado',
  glosa_proposed: 'Glosa proposta',
  glosa_decided: 'Glosa decidida',
  glosa_reversed: 'Glosa revertida',
  change_requested: 'Pedido de alteração registrado',
  change_forwarded: 'Pedido de alteração encaminhado',
  change_returned: 'Pedido de alteração devolvido',
  change_opinion: 'Manifestação no pedido de alteração',
  change_decided: 'Pedido de alteração decidido',
  change_cancelled: 'Pedido de alteração cancelado',
  instrument_formalized: 'Instrumento formalizado',
  instrument_published: 'Publicação do instrumento',
  term_changed: 'Alteração de vigência',
  price_changed: 'Alteração de preço',
  ledger_corrected: 'Correção de lançamento',
} as const;
export type ContractEventType = keyof typeof CONTRACT_EVENT_TYPES;

export const DESIGNATION_ROLES = {
  manager: 'Gestor',
  technical_inspector: 'Fiscal técnico',
  administrative_inspector: 'Fiscal administrativo',
  sector_inspector: 'Fiscal setorial',
} as const;
export type DesignationRole = keyof typeof DESIGNATION_ROLES;

const money = z
  .string()
  .trim()
  .regex(/^\d{1,16}(\.\d{1,2})?$/, 'valor inválido (use ponto como separador decimal)');
const decimal4 = z
  .string()
  .trim()
  .regex(/^\d{1,14}(\.\d{1,4})?$/, 'número inválido');

// ---------------------------------------------------------------------------
// Fornecedores
// ---------------------------------------------------------------------------
export const supplierInputSchema = z.object({
  personType: z.enum(keys(PERSON_TYPES)),
  /** Só dígitos (CPF) ou dígitos e letras maiúsculas (CNPJ); pontuação é removida. */
  document: z
    .string()
    .trim()
    .transform((v) => v.replace(/[.\-/\s]/g, '').toUpperCase()),
  name: z.string().trim().min(3, 'informe a razão social ou o nome').max(200),
  tradeName: optionalText(200),
  stateRegistration: optionalText(30),
  municipalRegistration: optionalText(30),
  email: optionalEmail,
  phone: optionalText(30),
  ...addressFields,
  notes: optionalText(1000),
});
export type SupplierInput = z.input<typeof supplierInputSchema>;

export const supplierUpdateSchema = supplierInputSchema
  .omit({ personType: true, document: true })
  .partial()
  .extend({ status: z.enum(keys(SUPPLIER_STATUS)).optional() });

export const supplierListQuerySchema = z.object({
  busca: z.string().trim().max(100).optional(),
  situacao: z.enum(keys(SUPPLIER_STATUS)).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
  /** Fornecedores com certidão vigente vencida ou a vencer (janela do órgão). */
  certidoes: z.enum(['vencidas', 'a_vencer']).optional(),
  ordem: z.enum(['nome', 'documento', 'situacao', 'contratos', 'cidade']).default('nome'),
  direcao: z.enum(['asc', 'desc']).default('asc'),
});

export interface SupplierSummary {
  id: string;
  personType: keyof typeof PERSON_TYPES;
  /** CNPJ formatado, ou CPF mascarado para quem não edita fornecedores (LGPD). */
  document: string;
  name: string;
  tradeName: string | null;
  city: string | null;
  uf: string | null;
  status: keyof typeof SUPPLIER_STATUS;
  activeContracts: number;
}

export interface SupplierDetail extends SupplierSummary {
  stateRegistration: string | null;
  municipalRegistration: string | null;
  email: string | null;
  phone: string | null;
  street: string | null;
  streetNumber: string | null;
  complement: string | null;
  district: string | null;
  postalCode: string | null;
  ibgeCode: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  contracts: ContractSummary[];
  contacts: SupplierContact[];
  bankAccounts: SupplierBankAccount[];
  documents: SupplierDocument[];
  /** Documentos vencidos ou a vencer na janela de alerta. */
  documentAlerts: { expired: number; expiring: number };
}

export interface SupplierList {
  items: SupplierSummary[];
  total: number;
}

// ---------------------------------------------------------------------------
// Contratos
// ---------------------------------------------------------------------------
const optionalMoney = money
  .nullable()
  .optional()
  .or(z.literal('').transform(() => null));
const optionalDate = isoDate
  .nullable()
  .optional()
  .or(z.literal('').transform(() => null));
const optionalYear = z.coerce.number().int().min(1990).max(2200).nullable().optional();
/** Sequencial gerado pelo PNCP (inteiro positivo); vazio vira nulo. */
const optionalSequence = z
  .union([z.literal('').transform(() => null), z.coerce.number().int().min(1).max(999999)])
  .nullable()
  .optional();
const optionalUuid = z
  .uuid()
  .nullable()
  .optional()
  .or(z.literal('').transform(() => null));

const currencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, 'moeda inválida (código ISO, ex.: BRL)');

export const contractItemInputSchema = z.object({
  description: z.string().trim().min(2).max(500),
  unit: z.string().trim().min(1).max(30),
  quantity: decimal4.refine((v) => Number(v) > 0, 'a quantidade deve ser maior que zero'),
  unitPrice: decimal4,
  code: optionalText(60),
  specification: optionalText(4000),
  brandModel: optionalText(200),
  notes: optionalText(1000),
});
export type ContractItemInput = z.input<typeof contractItemInputSchema>;

/** Depois da aprovação o item só muda nos campos descritivos (quantidade e preço por aditivo). */
export const contractItemUpdateSchema = contractItemInputSchema.partial().extend({
  reason: reasonSchema.optional(),
});

const contractFields = {
  // Identificação
  organizationId: z.uuid('selecione a entidade contratante'),
  managingUnitId: optionalUuid,
  supplierId: z.uuid('selecione o fornecedor'),
  supplierRepresentativeId: optionalUuid,
  number: z.string().trim().min(1, 'informe o número').max(30),
  /** Exercício; quando omitido, o ano do início da vigência. */
  year: optionalYear,
  processNumber: optionalText(60),
  procurementNumber: optionalText(60),
  instrumentType: z.enum(keys(INSTRUMENT_TYPES)).default('contrato'),
  instrumentNumber: optionalText(60),
  object: z.string().trim().min(10, 'descreva o objeto (mínimo de 10 caracteres)').max(2000),
  objectDetails: optionalText(20000),
  categoryId: z.uuid('selecione a categoria'),
  characteristicIds: z.array(z.uuid()).max(30).default([]),
  notes: optionalText(2000),
  // Origem da contratação e regime jurídico
  procurementOrigin: z.enum(keys(PROCUREMENT_ORIGINS)),
  biddingModality: z
    .enum(keys(BIDDING_MODALITIES))
    .nullable()
    .optional()
    .or(z.literal('').transform(() => null)),
  biddingNumber: optionalText(30),
  biddingYear: optionalYear,
  legalRegime: z.enum(keys(LEGAL_REGIMES)).default('lei_14133'),
  legalBasis: optionalText(300),
  legalArticle: optionalText(30),
  legalItem: optionalText(30),
  pncpControlNumber: optionalText(60),
  // Contratação de origem no PNCP (cnpjCompra, anoCompra, sequencialCompra): sem ela o contrato
  // não pode ser publicado. Sequencial da ata só quando a contratação é por registro de preços.
  pncpPurchaseCnpj: z
    .string()
    .trim()
    .transform((v) => v.replace(/[^0-9a-zA-Z]/g, '').toUpperCase())
    .refine((v) => v === '' || /^[0-9A-Z]{12}\d{2}$/.test(v), 'CNPJ inválido (14 posições)')
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional(),
  pncpPurchaseYear: optionalYear,
  pncpPurchaseSequence: optionalSequence,
  pncpAtaSequence: optionalSequence,
  pncpUrl: z
    .url({ protocol: /^https$/, message: 'informe um endereço https' })
    .max(500)
    .nullable()
    .optional()
    .or(z.literal('').transform(() => null)),
  // Valores
  globalValue: money,
  estimatedValue: optionalMoney,
  currency: currencySchema.default('BRL'),
  baseDate: optionalDate,
  financialNotes: optionalText(2000),
  // Vigência e prazos
  signedOn: optionalDate,
  publishedOn: optionalDate,
  startsOn: isoDate,
  endsOn: isoDate,
  executionStartsOn: optionalDate,
  expectedEndOn: optionalDate,
  termQuantity: z.coerce.number().int().min(1).max(100000).nullable().optional(),
  termUnit: z
    .enum(keys(TERM_UNITS))
    .nullable()
    .optional()
    .or(z.literal('').transform(() => null)),
  validityRegime: z
    .enum(keys(VALIDITY_REGIMES))
    .nullable()
    .optional()
    .or(z.literal('').transform(() => null)),
  termNotes: optionalText(2000),
  extensionPossibility: z.enum(keys(EXTENSION_POSSIBILITIES)).default('a_avaliar'),
  items: z.array(contractItemInputSchema).max(500).default([]),
};

type ContractShape = {
  startsOn?: string | undefined;
  endsOn?: string | undefined;
  procurementOrigin?: string | undefined;
  biddingModality?: string | null | undefined;
  termQuantity?: number | null | undefined;
  termUnit?: string | null | undefined;
  expectedEndOn?: string | null | undefined;
  pncpPurchaseCnpj?: string | null | undefined;
  pncpPurchaseYear?: number | null | undefined;
  pncpPurchaseSequence?: number | null | undefined;
  pncpAtaSequence?: number | null | undefined;
};

/** Referência da contratação no PNCP: CNPJ, ano e sequencial juntos; ata só com contratação. */
function pncpPurchaseRule(v: ContractShape, ctx: z.RefinementCtx) {
  const cnpj = v.pncpPurchaseCnpj ?? null;
  const year = v.pncpPurchaseYear ?? null;
  const sequence = v.pncpPurchaseSequence ?? null;
  const filled = [cnpj, year, sequence].filter((x) => x !== null).length;
  if (filled !== 0 && filled !== 3) {
    const missing =
      cnpj === null
        ? 'pncpPurchaseCnpj'
        : year === null
          ? 'pncpPurchaseYear'
          : 'pncpPurchaseSequence';
    ctx.addIssue({
      code: 'custom',
      message: 'informe CNPJ, ano e sequencial da contratação no PNCP juntos',
      path: [missing],
    });
  }
  if (filled === 0 && v.pncpAtaSequence) {
    ctx.addIssue({
      code: 'custom',
      message: 'o sequencial da ata depende da contratação no PNCP',
      path: ['pncpAtaSequence'],
    });
  }
}

/** Regras entre campos, compartilhadas pelo cadastro e pela edição. */
function contractRules(v: ContractShape, ctx: z.RefinementCtx) {
  if (v.startsOn && v.endsOn && v.endsOn < v.startsOn) {
    ctx.addIssue({
      code: 'custom',
      message: 'o fim da vigência deve ser igual ou posterior ao início',
      path: ['endsOn'],
    });
  }
  if (v.startsOn && v.expectedEndOn && v.expectedEndOn < v.startsOn) {
    ctx.addIssue({
      code: 'custom',
      message: 'o encerramento previsto deve ser posterior ao início da vigência',
      path: ['expectedEndOn'],
    });
  }
  if (v.procurementOrigin === 'licitacao' && v.biddingModality === null) {
    ctx.addIssue({ code: 'custom', message: 'informe a modalidade', path: ['biddingModality'] });
  }
  if (
    v.procurementOrigin !== undefined &&
    v.procurementOrigin !== 'licitacao' &&
    v.biddingModality
  ) {
    ctx.addIssue({
      code: 'custom',
      message: 'modalidade só se aplica a contratação por licitação',
      path: ['biddingModality'],
    });
  }
  if (
    [v.pncpPurchaseCnpj, v.pncpPurchaseYear, v.pncpPurchaseSequence].every((x) => x !== undefined)
  ) {
    pncpPurchaseRule(v, ctx);
  }
  const hasQty = v.termQuantity !== undefined && v.termQuantity !== null;
  const hasUnit = v.termUnit !== undefined && v.termUnit !== null;
  if (v.termQuantity !== undefined && v.termUnit !== undefined && hasQty !== hasUnit) {
    ctx.addIssue({
      code: 'custom',
      message: 'informe o prazo e a unidade juntos',
      path: [hasQty ? 'termUnit' : 'termQuantity'],
    });
  }
}

export const contractInputSchema = z.object(contractFields).superRefine((v, ctx) => {
  contractRules(v, ctx);
  if (
    [v.pncpPurchaseCnpj, v.pncpPurchaseYear, v.pncpPurchaseSequence].some((x) => x === undefined)
  ) {
    pncpPurchaseRule(v, ctx);
  }
  if (v.procurementOrigin === 'licitacao' && v.biddingModality === undefined) {
    ctx.addIssue({ code: 'custom', message: 'informe a modalidade', path: ['biddingModality'] });
  }
  const hasQty = v.termQuantity !== undefined && v.termQuantity !== null;
  const hasUnit = v.termUnit !== undefined && v.termUnit !== null;
  if (hasQty !== hasUnit) {
    ctx.addIssue({
      code: 'custom',
      message: 'informe o prazo e a unidade juntos',
      path: [hasQty ? 'termUnit' : 'termQuantity'],
    });
  }
});
export type ContractInput = z.input<typeof contractInputSchema>;

/**
 * Edição: em rascunho tudo muda; depois da aprovação exige motivo e não troca partes, número,
 * objeto, vigência, valor nem itens. `version` é a versão lida (controle de concorrência).
 */
export const contractUpdateSchema = z
  .object(contractFields)
  .partial()
  .extend({
    instrumentType: z.enum(keys(INSTRUMENT_TYPES)).optional(),
    legalRegime: z.enum(keys(LEGAL_REGIMES)).optional(),
    currency: currencySchema.optional(),
    extensionPossibility: z.enum(keys(EXTENSION_POSSIBILITIES)).optional(),
    characteristicIds: z.array(z.uuid()).max(30).optional(),
    items: z.array(contractItemInputSchema).max(500).optional(),
    version: z.coerce.number().int().min(1, 'versão do contrato ausente'),
    reason: reasonSchema.optional(),
  })
  .superRefine(contractRules);

export const contractStatusActionSchema = z.object({
  action: z.enum(['suspend', 'resume', 'close']),
  reason: reasonSchema,
});
export const contractCancelSchema = z.object({ reason: reasonSchema });

/** Situação na listagem: as do contrato mais `vencido` (vigente ou suspenso com fim no passado). */
export const CONTRACT_LIST_STATUS = { ...CONTRACT_STATUS, expired: 'Vencido' } as const;

export const CONTRACT_SORTS = {
  numero: 'Número',
  ano: 'Ano',
  processo: 'Processo',
  fornecedor: 'Fornecedor',
  objeto: 'Objeto',
  unidade: 'Unidade',
  situacao: 'Situação',
  valor: 'Valor',
  inicio: 'Início',
  fim: 'Término',
} as const;

const optionalQueryUuid = z
  .uuid()
  .optional()
  .or(z.literal('').transform(() => undefined));
const optionalQueryMoney = money.optional().or(z.literal('').transform(() => undefined));
const optionalQueryDate = isoDate.optional().or(z.literal('').transform(() => undefined));

export const contractListQuerySchema = z.object({
  busca: z.string().trim().max(100).optional(),
  situacao: z
    .enum(keys(CONTRACT_LIST_STATUS))
    .optional()
    .or(z.literal('').transform(() => undefined)),
  exercicio: z.coerce.number().int().min(1990).max(2200).optional(),
  entidade: optionalQueryUuid,
  /** Secretaria ou qualquer unidade: inclui as subunidades. */
  secretaria: optionalQueryUuid,
  unidade: optionalQueryUuid,
  fornecedor: optionalQueryUuid,
  categoria: optionalQueryUuid,
  origem: z
    .enum(keys(PROCUREMENT_ORIGINS))
    .optional()
    .or(z.literal('').transform(() => undefined)),
  modalidade: z
    .enum(keys(BIDDING_MODALITIES))
    .optional()
    .or(z.literal('').transform(() => undefined)),
  /** Vigência que se sobrepõe ao período informado. */
  vigenciaDe: optionalQueryDate,
  vigenciaAte: optionalQueryDate,
  /** Faixa do valor vigente (só para quem consulta valores). */
  valorMin: optionalQueryMoney,
  valorMax: optionalQueryMoney,
  /** Contratos vigentes que terminam em até N dias. */
  vencendo: z.coerce.number().int().min(1).max(365).optional(),
  ordem: z.enum(keys(CONTRACT_SORTS)).optional(),
  direcao: z.enum(['asc', 'desc']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
export type ContractListQuery = z.input<typeof contractListQuerySchema>;

export interface Ref {
  id: string;
  name: string;
}

export interface ContractSummary {
  id: string;
  number: string;
  year: number;
  processNumber: string | null;
  object: string;
  status: ContractStatus;
  /** Vigente ou suspenso com o fim da vigência já passado. */
  isExpired: boolean;
  category: Ref;
  procurementOrigin: ProcurementOrigin;
  biddingModality: BiddingModality | null;
  supplier: Ref & { document: string };
  organization: Ref;
  managingUnit: Ref | null;
  /** Secretaria (ou unidade raiz) a que pertence a unidade gestora. */
  secretariat: Ref | null;
  startsOn: string;
  endsOn: string;
  /** `null` para quem não tem `contracts:contract:value_read`. */
  globalValue: string | null;
  currentValue: string | null;
  /** Dias até o fim da vigência (negativo se já terminou). */
  daysToEnd: number;
}

export interface ContractList {
  items: ContractSummary[];
  total: number;
  /** `assigned` quando o perfil só enxerga os contratos em que está designado. */
  scope: 'all' | 'scoped' | 'assigned';
  /** Se os valores aparecem para este perfil. */
  showValues: boolean;
}

export interface ContractItem {
  id: string;
  position: number;
  code: string | null;
  description: string;
  specification: string | null;
  brandModel: string | null;
  unit: string;
  quantity: string;
  executedQuantity: string;
  remainingQuantity: string;
  /** `null` para quem não consulta valores. */
  unitPrice: string | null;
  total: string | null;
  notes: string | null;
}

export interface ContractValues {
  original: string;
  additions: string;
  suppressions: string;
  readjustments: string;
  repactuations: string;
  revisions: string;
  current: string;
}

export interface ContractValueEntry {
  id: string;
  kind: keyof typeof VALUE_ENTRY_KINDS;
  amount: string;
  effectiveOn: string;
  description: string;
  createdAt: string;
  createdBy: string | null;
}

export interface ContractEvent {
  id: string;
  type: ContractEventType;
  description: string;
  occurredAt: string;
  actor: string | null;
  documentId: string | null;
  data: Record<string, unknown>;
}

export interface Designation {
  id: string;
  contractId: string;
  contractNumber: string;
  membershipId: string;
  person: string;
  role: DesignationRole;
  isSubstitute: boolean;
  actNumber: string | null;
  startsOn: string;
  endsOn: string | null;
  revokedAt: string | null;
  revokeReason: string | null;
  /** Unidade de lotação do servidor no exercício da função. */
  orgUnit: Ref | null;
  designatedOn: string | null;
  /** Portaria ou ato anexado aos documentos do contrato. */
  actDocumentId: string | null;
  /** Designação que esta substituiu (histórico de substituição). */
  replacesDesignationId: string | null;
  replacedByDesignationId: string | null;
  state: DesignationState;
}

export const DESIGNATION_STATES = {
  vigente: 'Vigente',
  futura: 'A iniciar',
  encerrada: 'Encerrada',
  revogada: 'Revogada',
} as const;
export type DesignationState = keyof typeof DESIGNATION_STATES;

export interface ContractDetail extends ContractSummary {
  version: number;
  procurementNumber: string | null;
  instrumentType: keyof typeof INSTRUMENT_TYPES;
  instrumentNumber: string | null;
  objectDetails: string | null;
  characteristics: Ref[];
  supplierRepresentative: (Ref & { email: string | null; phone: string | null }) | null;
  supplierContact: { email: string | null; phone: string | null };
  biddingNumber: string | null;
  biddingYear: number | null;
  legalRegime: keyof typeof LEGAL_REGIMES;
  legalBasis: string | null;
  legalArticle: string | null;
  legalItem: string | null;
  pncpControlNumber: string | null;
  pncpUrl: string | null;
  pncpPurchaseCnpj: string | null;
  pncpPurchaseYear: number | null;
  pncpPurchaseSequence: number | null;
  pncpAtaSequence: number | null;
  /** Número de controle da contratação no PNCP, montado a partir da referência. */
  pncpPurchaseControlNumber: string | null;
  estimatedValue: string | null;
  currency: string;
  baseDate: string | null;
  financialNotes: string | null;
  signedOn: string | null;
  publishedOn: string | null;
  executionStartsOn: string | null;
  expectedEndOn: string | null;
  termQuantity: number | null;
  termUnit: keyof typeof TERM_UNITS | null;
  validityRegime: keyof typeof VALIDITY_REGIMES | null;
  termNotes: string | null;
  extensionPossibility: keyof typeof EXTENSION_POSSIBILITIES;
  notes: string | null;
  statusReason: string | null;
  approvedAt: string | null;
  approvedBy: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  items: ContractItem[];
  /** `null` para quem não consulta valores. */
  itemsTotal: string | null;
  values: ContractValues | null;
  /** `null` quando o perfil não pode ver as designações. */
  designations: Designation[] | null;
  latestEvents: ContractEvent[];
  /** Ações que o usuário pode executar agora (o servidor valida de novo). */
  can: {
    edit: boolean;
    approve: boolean;
    changeStatus: boolean;
    cancel: boolean;
    designate: boolean;
    manageItems: boolean;
    viewValues: boolean;
    viewDocuments: boolean;
    manageDocuments: boolean;
  };
}

export interface ContractEventList {
  items: ContractEvent[];
  total: number;
}

export interface ContractValueLedger {
  values: ContractValues;
  entries: ContractValueEntry[];
}

export const contractEventsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

// ---------------------------------------------------------------------------
// Classificação (catálogos configuráveis)
// ---------------------------------------------------------------------------
export const CLASSIFICATION_TYPES = {
  categorias: 'Categorias',
  caracteristicas: 'Características',
} as const;
export type ClassificationType = keyof typeof CLASSIFICATION_TYPES;

export const classificationInputSchema = z.object({
  code: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9_]{2,40}$/, 'use de 2 a 40 letras minúsculas, números ou _'),
  name: z.string().trim().min(2).max(100),
  description: optionalText(500),
});

export const classificationUpdateSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  description: optionalText(500),
  active: z.boolean().optional(),
});

export interface ClassificationEntry {
  id: string;
  code: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  active: boolean;
}

export interface ContractClassifications {
  categories: ClassificationEntry[];
  characteristics: ClassificationEntry[];
}

// ---------------------------------------------------------------------------
// Designações
// ---------------------------------------------------------------------------
export const designationInputSchema = z
  .object({
    membershipId: z.uuid('selecione o servidor'),
    role: z.enum(keys(DESIGNATION_ROLES)),
    isSubstitute: z.boolean().default(false),
    actNumber: optionalText(100),
    startsOn: isoDate,
    endsOn: isoDate.nullable().optional(),
    orgUnitId: z.uuid().nullable().optional(),
    designatedOn: isoDate.nullable().optional(),
    actDocumentId: z.uuid().nullable().optional(),
    /**
     * Designação vigente que esta substitui: a anterior é encerrada na véspera do início desta
     * (sem apagar nada) e as duas ficam ligadas no histórico.
     */
    replacesDesignationId: z.uuid().nullable().optional(),
    reason: reasonSchema,
  })
  .refine((v) => !v.endsOn || v.endsOn >= v.startsOn, {
    message: 'o fim deve ser igual ou posterior ao início',
    path: ['endsOn'],
  })
  .refine((v) => !v.designatedOn || v.designatedOn <= v.startsOn, {
    message: 'a data do ato não pode ser posterior ao início',
    path: ['designatedOn'],
  });

export const designationRevokeSchema = z.object({ reason: reasonSchema });

export const designationListQuerySchema = z.object({
  funcao: z.enum(keys(DESIGNATION_ROLES)).optional(),
  ativas: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

export interface DesignationList {
  items: Designation[];
}

export interface DesignableMember {
  membershipId: string;
  name: string;
  jobTitle: string | null;
}

// ---------------------------------------------------------------------------
// Documentos do contrato (versionados; nada é apagado)
// ---------------------------------------------------------------------------
export const CONTRACT_DOCUMENT_KINDS = {
  contrato_assinado: 'Contrato assinado',
  edital: 'Edital',
  termo_referencia: 'Termo de referência',
  estudo_tecnico_preliminar: 'Estudo técnico preliminar',
  documento_formalizacao_demanda: 'Documento de formalização da demanda',
  proposta_comercial: 'Proposta comercial',
  planilha_custos: 'Planilha de custos',
  parecer_juridico: 'Parecer jurídico',
  nota_empenho: 'Nota de empenho',
  publicacao: 'Publicação',
  portaria_designacao: 'Portaria de designação',
  ordem_servico: 'Ordem de serviço',
  solicitacao_alteracao: 'Solicitação de alteração',
  justificativa: 'Justificativa',
  parecer_tecnico: 'Parecer técnico',
  manifestacao_financeira: 'Manifestação financeira e orçamentária',
  memoria_calculo: 'Memória de cálculo',
  autorizacao: 'Autorização',
  decisao: 'Decisão',
  termo_aditivo: 'Termo aditivo',
  apostila: 'Apostila',
  convencao_coletiva: 'Convenção ou acordo coletivo',
  documento_contratada: 'Documento enviado pela contratada',
  resposta_solicitacao: 'Resposta a solicitação',
  comprovacao_obrigacao: 'Comprovação de obrigação',
  documento_medicao: 'Documento de medição (contratada)',
  nota_fiscal: 'Nota fiscal enviada pela contratada',
  outro: 'Outro',
} as const;
export type ContractDocumentKind = keyof typeof CONTRACT_DOCUMENT_KINDS;

export const CONTRACT_DOCUMENT_STATUSES = {
  current: 'Vigente',
  superseded: 'Substituído',
  cancelled: 'Cancelado',
} as const;
export type ContractDocumentStatus = keyof typeof CONTRACT_DOCUMENT_STATUSES;

/** Estágio do documento: só "assinado" e "publicado" com o arquivo correspondente. */
export const CONTRACT_DOCUMENT_STAGES = {
  minuta: 'Minuta',
  em_analise: 'Em análise',
  aprovado: 'Aprovado',
  assinado: 'Assinado',
  publicado: 'Publicado',
} as const;
export type ContractDocumentStage = keyof typeof CONTRACT_DOCUMENT_STAGES;

/** Metadados do documento (campo `dados` do multipart; o arquivo vem em `arquivo`). */
export const contractDocumentInputSchema = z.object({
  kind: z.enum(keys(CONTRACT_DOCUMENT_KINDS)),
  title: z.string().trim().min(2, 'informe o título').max(200),
  description: optionalText(1000),
  documentDate: isoDate.nullable().optional(),
  /** Documento vigente que esta nova versão substitui (do mesmo contrato e do mesmo tipo). */
  supersedesId: z.uuid().nullable().optional(),
  reason: optionalText(500),
  stage: z.enum(keys(CONTRACT_DOCUMENT_STAGES)).nullable().optional(),
  /** Pedido de alteração a que o documento pertence (fase 07). */
  changeId: z.uuid().nullable().optional(),
});
export type ContractDocumentInput = z.input<typeof contractDocumentInputSchema>;

export const contractDocumentCancelSchema = z.object({ reason: reasonSchema });

export const contractDocumentListQuerySchema = z.object({
  todas: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});

export interface ContractDocument {
  id: string;
  contractId: string;
  kind: ContractDocumentKind;
  title: string;
  description: string | null;
  documentDate: string | null;
  version: number;
  supersedesId: string | null;
  status: ContractDocumentStatus;
  statusReason: string | null;
  stage: ContractDocumentStage | null;
  changeId: string | null;
  file: { id: string; name: string; mimeType: string; sizeBytes: number; sha256: string | null };
  createdAt: string;
  createdBy: string | null;
}

export interface ContractDocumentList {
  items: ContractDocument[];
}

/** Número de controle da contratação no PNCP (`CNPJ-1-sequencial/ano`, sequencial com 6 dígitos). */
export function pncpPurchaseControlNumber(
  cnpj: string | null,
  year: number | null,
  sequence: number | null,
): string | null {
  if (!cnpj || !year || !sequence) return null;
  return `${cnpj}-1-${String(sequence).padStart(6, '0')}/${year}`;
}
