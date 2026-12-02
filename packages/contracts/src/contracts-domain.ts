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
 * Módulo de contratos (fase 02B): fornecedores, contratos, itens e designações.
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

export const CONTRACT_KINDS = {
  compra: 'Compra',
  servico: 'Serviço',
  servico_continuo: 'Serviço contínuo',
  servico_engenharia: 'Serviço de engenharia',
  obra: 'Obra',
  locacao: 'Locação',
  outro: 'Outro',
} as const;

export const CONTRACT_MODALITIES = {
  pregao: 'Pregão',
  concorrencia: 'Concorrência',
  concurso: 'Concurso',
  leilao: 'Leilão',
  dialogo_competitivo: 'Diálogo competitivo',
  dispensa: 'Dispensa',
  inexigibilidade: 'Inexigibilidade',
  adesao_ata: 'Adesão a ata de registro de preços',
  outro: 'Outro',
} as const;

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
export const contractItemInputSchema = z.object({
  description: z.string().trim().min(2).max(500),
  unit: z.string().trim().min(1).max(30),
  quantity: decimal4.refine((v) => Number(v) > 0, 'a quantidade deve ser maior que zero'),
  unitPrice: decimal4,
});

const contractFields = {
  organizationId: z.uuid('selecione a entidade contratante'),
  managingUnitId: z.uuid().nullable().optional(),
  supplierId: z.uuid('selecione o fornecedor'),
  number: z.string().trim().min(1, 'informe o número').max(30),
  processNumber: optionalText(60),
  object: z.string().trim().min(10, 'descreva o objeto (mínimo de 10 caracteres)').max(2000),
  kind: z.enum(keys(CONTRACT_KINDS)),
  modality: z.enum(keys(CONTRACT_MODALITIES)),
  signedOn: isoDate.nullable().optional(),
  startsOn: isoDate,
  endsOn: isoDate,
  globalValue: money,
  notes: optionalText(2000),
  items: z.array(contractItemInputSchema).max(500).default([]),
};

const periodOk = (v: { startsOn?: string | undefined; endsOn?: string | undefined }) =>
  !v.startsOn || !v.endsOn || v.endsOn >= v.startsOn;
const periodIssue = {
  message: 'o fim da vigência deve ser igual ou posterior ao início',
  path: ['endsOn'],
};

export const contractInputSchema = z.object(contractFields).refine(periodOk, periodIssue);
export type ContractInput = z.input<typeof contractInputSchema>;

/** Edição: em rascunho tudo muda; depois da aprovação exige motivo e não troca partes nem número. */
export const contractUpdateSchema = z
  .object(contractFields)
  .partial()
  .extend({
    items: z.array(contractItemInputSchema).max(500).optional(),
    reason: reasonSchema.optional(),
  })
  .refine(periodOk, periodIssue);

export const contractStatusActionSchema = z.object({
  action: z.enum(['suspend', 'resume', 'close']),
  reason: reasonSchema,
});
export const contractCancelSchema = z.object({ reason: reasonSchema });

export const contractListQuerySchema = z.object({
  busca: z.string().trim().max(100).optional(),
  situacao: z.enum(keys(CONTRACT_STATUS)).optional(),
  fornecedor: z.uuid().optional(),
  /** Contratos vigentes que terminam em até N dias. */
  vencendo: z.coerce.number().int().min(1).max(365).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export interface ContractSummary {
  id: string;
  number: string;
  object: string;
  status: ContractStatus;
  kind: keyof typeof CONTRACT_KINDS;
  modality: keyof typeof CONTRACT_MODALITIES;
  supplier: { id: string; name: string };
  organization: { id: string; name: string };
  managingUnit: { id: string; name: string } | null;
  startsOn: string;
  endsOn: string;
  globalValue: string;
  /** Dias até o fim da vigência (negativo se já terminou). */
  daysToEnd: number;
}

export interface ContractList {
  items: ContractSummary[];
  total: number;
  /** `assigned` quando o perfil só enxerga os contratos em que está designado. */
  scope: 'all' | 'scoped' | 'assigned';
}

export interface ContractItem {
  id: string;
  position: number;
  description: string;
  unit: string;
  quantity: string;
  unitPrice: string;
  total: string;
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
}

export interface ContractDetail extends ContractSummary {
  processNumber: string | null;
  signedOn: string | null;
  notes: string | null;
  statusReason: string | null;
  approvedAt: string | null;
  approvedBy: string | null;
  createdAt: string;
  updatedAt: string;
  items: ContractItem[];
  itemsTotal: string;
  /** `null` quando o perfil não pode ver as designações. */
  designations: Designation[] | null;
  /** Ações que o usuário pode executar agora (o servidor valida de novo). */
  can: {
    edit: boolean;
    approve: boolean;
    changeStatus: boolean;
    cancel: boolean;
    designate: boolean;
  };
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
    reason: reasonSchema,
  })
  .refine((v) => !v.endsOn || v.endsOn >= v.startsOn, {
    message: 'o fim deve ser igual ou posterior ao início',
    path: ['endsOn'],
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
