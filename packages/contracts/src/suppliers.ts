import { z } from 'zod';
import { isoDate, keys, optionalEmail, optionalText, reasonSchema } from './common.js';

/** Cadastro completo do fornecedor (fase 03): contatos, dados bancários, documentos e certidões. */

export const CONTACT_KINDS = {
  representante_legal: 'Representante legal',
  procurador: 'Procurador',
  preposto: 'Preposto',
  comercial: 'Contato comercial',
  tecnico: 'Contato técnico',
  financeiro: 'Contato financeiro',
  outro: 'Outro',
} as const;

export const BANK_ACCOUNT_TYPES = {
  corrente: 'Conta corrente',
  poupanca: 'Conta poupança',
  pagamento: 'Conta de pagamento',
} as const;

export const SUPPLIER_DOCUMENT_KINDS = {
  cnd_federal: 'CND federal (Receita Federal e PGFN)',
  cnd_estadual: 'Certidão de regularidade estadual',
  cnd_municipal: 'Certidão de regularidade municipal',
  cndt: 'Certidão negativa de débitos trabalhistas (CNDT)',
  crf_fgts: 'Certificado de regularidade do FGTS (CRF)',
  contrato_social: 'Contrato social ou estatuto',
  procuracao: 'Procuração',
  representacao: 'Documento de representação',
  outro: 'Outro documento',
} as const;
export type SupplierDocumentKind = keyof typeof SUPPLIER_DOCUMENT_KINDS;

/** Tipos com validade, que entram nos alertas de vencimento. */
export const CERTIFICATE_KINDS: SupplierDocumentKind[] = [
  'cnd_federal',
  'cnd_estadual',
  'cnd_municipal',
  'cndt',
  'crf_fgts',
];

export const DOCUMENT_SITUATIONS = {
  valid: 'Vigente',
  expiring: 'A vencer',
  expired: 'Vencida',
  no_expiry: 'Sem validade',
  superseded: 'Substituído',
} as const;
export type DocumentSituation = keyof typeof DOCUMENT_SITUATIONS;

/** Arquivos aceitos e tamanho máximo do upload de documentos. */
export const DOCUMENT_MIME_TYPES = ['application/pdf', 'image/png', 'image/jpeg'] as const;
export const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;

export const supplierContactInputSchema = z.object({
  kind: z.enum(keys(CONTACT_KINDS)),
  name: z.string().trim().min(3, 'informe o nome').max(200),
  jobTitle: optionalText(120),
  email: optionalEmail,
  phone: optionalText(30),
  notes: optionalText(500),
});
export type SupplierContactInput = z.input<typeof supplierContactInputSchema>;
export const supplierContactUpdateSchema = supplierContactInputSchema.partial();

export interface SupplierContact {
  id: string;
  kind: keyof typeof CONTACT_KINDS;
  name: string;
  jobTitle: string | null;
  email: string | null;
  phone: string | null;
  notes: string | null;
}

const digits = (label: string, min: number, max: number) =>
  z
    .string()
    .trim()
    .transform((v) => v.replace(/[\s.]/g, ''))
    .refine((v) => new RegExp(`^[0-9Xx-]{${min},${max}}$`).test(v), `${label} inválida`);

export const supplierBankAccountInputSchema = z.object({
  bankCode: z
    .string()
    .trim()
    .regex(/^\d{3}$/, 'código do banco com 3 dígitos (ex.: 001)'),
  bankName: optionalText(120),
  accountType: z.enum(keys(BANK_ACCOUNT_TYPES)),
  branch: digits('agência', 1, 10),
  account: digits('conta', 2, 20),
  pixKey: optionalText(140),
  isPrimary: z.boolean().default(false),
  reason: reasonSchema,
});
export type SupplierBankAccountInput = z.input<typeof supplierBankAccountInputSchema>;

export interface SupplierBankAccount {
  id: string;
  bankCode: string;
  bankName: string | null;
  accountType: keyof typeof BANK_ACCOUNT_TYPES;
  /** Completos só com `contracts:supplier_bank:read`; para os demais, mascarados. */
  branch: string;
  account: string;
  pixKey: string | null;
  isPrimary: boolean;
  masked: boolean;
}

export const supplierDocumentInputSchema = z
  .object({
    kind: z.enum(keys(SUPPLIER_DOCUMENT_KINDS)),
    description: optionalText(200),
    number: optionalText(80),
    issuer: optionalText(120),
    issuedOn: isoDate.nullable().optional(),
    validUntil: isoDate.nullable().optional(),
    notes: optionalText(500),
  })
  .refine((d) => !d.issuedOn || !d.validUntil || d.validUntil >= d.issuedOn, {
    message: 'a validade não pode ser anterior à emissão',
    path: ['validUntil'],
  })
  .refine((d) => !CERTIFICATE_KINDS.includes(d.kind) || Boolean(d.validUntil), {
    message: 'informe a validade da certidão',
    path: ['validUntil'],
  });
export type SupplierDocumentInput = z.input<typeof supplierDocumentInputSchema>;

export interface SupplierDocument {
  id: string;
  kind: SupplierDocumentKind;
  description: string | null;
  number: string | null;
  issuer: string | null;
  issuedOn: string | null;
  validUntil: string | null;
  situation: DocumentSituation;
  daysToExpire: number | null;
  file: { id: string; name: string; mimeType: string; sizeBytes: number } | null;
  notes: string | null;
  createdAt: string;
}

export const supplierRemoveSchema = z.object({ reason: reasonSchema });

export interface SupplierHistoryItem {
  sequence: number;
  occurredAt: string;
  actor: string | null;
  action: string;
  entityType: string;
  before: unknown;
  after: unknown;
  reason: string | null;
}

/** Rótulos das ações de auditoria do cadastro de fornecedor (somados a AUDIT_ACTION_LABELS). */
export const SUPPLIER_AUDIT_LABELS: Record<string, string> = {
  'supplier_contact.created': 'Incluiu um contato de fornecedor',
  'supplier_contact.updated': 'Alterou um contato de fornecedor',
  'supplier_contact.removed': 'Excluiu um contato de fornecedor',
  'supplier_bank_account.created': 'Cadastrou dados bancários de fornecedor',
  'supplier_bank_account.removed': 'Excluiu dados bancários de fornecedor',
  'supplier_bank_account.primary_set': 'Definiu a conta principal do fornecedor',
  'supplier_bank_account.revealed': 'Consultou dados bancários completos',
  'supplier_document.created': 'Incluiu documento de fornecedor',
  'supplier_document.updated': 'Alterou documento de fornecedor',
  'supplier_document.removed': 'Excluiu documento de fornecedor',
};
