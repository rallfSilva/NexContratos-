import { z } from 'zod';
import { isoDate, reasonSchema } from './common.js';

/**
 * Portal do Contratado (fase 13). A pessoa externa entra por um cliente próprio do Keycloak e só
 * vê contratos com concessão explícita. Ela envia, responde e informa; nunca aprova nem altera
 * registro oficial.
 */

export const PORTAL_ACCOUNT_STATUS_LABELS = {
  invited: 'Convidada',
  active: 'Ativa',
  suspended: 'Suspensa',
  revoked: 'Revogada',
} as const;
export type PortalAccountStatus = keyof typeof PORTAL_ACCOUNT_STATUS_LABELS;

export const PORTAL_PROFILE_LABELS = {
  consulta: 'Consulta',
  atuacao: 'Atuação',
} as const;
export type PortalProfile = keyof typeof PORTAL_PROFILE_LABELS;
const profileSchema = z.enum(['consulta', 'atuacao'], { message: 'perfil inválido' });

/** Situação calculada da concessão. */
export type PortalGrantState = 'vigente' | 'futura' | 'vencida' | 'revogada';

// --- Área interna: gestão dos acessos -------------------------------------------------------

export const portalInviteSchema = z.object({
  contactId: z.uuid({ message: 'contato inválido' }),
});
export type PortalInviteInput = z.infer<typeof portalInviteSchema>;

export const portalAccountActionSchema = z.object({ reason: reasonSchema });

export const portalAccountListQuerySchema = z.object({
  fornecedor: z.uuid().optional(),
  situacao: z.enum(['invited', 'active', 'suspended', 'revoked']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

export const portalGrantInputSchema = z
  .object({
    accountId: z.uuid({ message: 'conta inválida' }),
    profile: profileSchema,
    validFrom: isoDate.optional(),
    validUntil: isoDate.nullable().optional(),
    reason: reasonSchema,
  })
  .refine((v) => !v.validFrom || !v.validUntil || v.validUntil >= v.validFrom, {
    message: 'a validade não pode terminar antes do início',
    path: ['validUntil'],
  });
export type PortalGrantInput = z.infer<typeof portalGrantInputSchema>;

export const portalGrantUpdateSchema = z
  .object({
    profile: profileSchema.optional(),
    validUntil: isoDate.nullable().optional(),
    reason: reasonSchema,
  })
  .refine((v) => v.profile !== undefined || v.validUntil !== undefined, {
    message: 'informe o perfil ou a validade',
    path: ['profile'],
  });
export type PortalGrantUpdate = z.infer<typeof portalGrantUpdateSchema>;

export interface PortalGrant {
  id: string;
  accountId: string;
  accountName: string;
  accountEmail: string;
  accountStatus: PortalAccountStatus;
  contractId: string;
  contractNumber: string;
  profile: PortalProfile;
  validFrom: string;
  validUntil: string | null;
  reason: string;
  grantedBy: string | null;
  grantedAt: string;
  revokedAt: string | null;
  revokeReason: string | null;
  state: PortalGrantState;
}

export interface PortalAccount {
  id: string;
  supplierId: string;
  supplierName: string;
  contactId: string;
  contactKind: string;
  fullName: string;
  email: string;
  status: PortalAccountStatus;
  statusReason: string | null;
  invitedAt: string;
  activatedAt: string | null;
  lastAccessAt: string | null;
  activeGrants: number;
}

export interface PortalAccountActivity {
  at: string;
  event: 'login' | 'tenant_selected' | 'access_denied';
  /** Rota e recurso, nas tentativas negadas. */
  detail: string | null;
}

export interface PortalAccountDetail extends PortalAccount {
  grants: PortalGrant[];
  activity: PortalAccountActivity[];
}

export interface PortalAccountActionResult {
  account: PortalAccount;
  /** `false` quando a conta de serviço do Keycloak não está configurada (o bloqueio na API vale). */
  sessionsEnded: boolean;
}

// --- Disponibilizar à contratada ------------------------------------------------------------

export const PORTAL_SHARE_RESOURCE_LABELS = {
  document: 'Documento',
  occurrence: 'Ocorrência',
  measurement: 'Medição',
  instrument: 'Alteração',
} as const;
export type PortalShareResource = keyof typeof PORTAL_SHARE_RESOURCE_LABELS;

export const portalShareInputSchema = z.object({
  resourceType: z.enum(['document', 'occurrence', 'measurement', 'instrument'], {
    message: 'tipo de registro inválido',
  }),
  resourceId: z.uuid({ message: 'registro inválido' }),
});
export type PortalShareInput = z.infer<typeof portalShareInputSchema>;

/** Registro do contrato e se está disponibilizado à contratada. */
export interface PortalShareCandidate {
  resourceType: PortalShareResource;
  resourceId: string;
  title: string;
  detail: string | null;
  date: string | null;
  /** Fora de situação de ser mostrado (ex.: medição em rascunho, termo não formalizado). */
  blockedReason: string | null;
  share: {
    id: string;
    sharedBy: string | null;
    sharedAt: string;
  } | null;
}

export interface PortalShareHistoryItem {
  id: string;
  resourceType: PortalShareResource;
  resourceId: string;
  title: string;
  sharedBy: string | null;
  sharedAt: string;
  revokedBy: string | null;
  revokedAt: string | null;
  revokeReason: string | null;
}

export interface PortalContractSharing {
  candidates: PortalShareCandidate[];
  history: PortalShareHistoryItem[];
}

// --- Configuração do órgão --------------------------------------------------------------------

export interface PortalSettings {
  /** Mostra o valor global do contrato à contratada. */
  showValue: boolean;
  /** Mostra a unidade gestora. */
  showUnit: boolean;
  /** Mostra o nome do gestor designado. */
  showManager: boolean;
  /** Mostra o nome dos fiscais designados. */
  showInspectors: boolean;
  /** Dias de acesso depois do fim da vigência. */
  daysAfterEnd: number;
  /** Com quantos dias de antecedência o portal destaca um prazo. */
  warningDays: number;
}

export const DEFAULT_PORTAL_SETTINGS: PortalSettings = {
  showValue: false,
  showUnit: false,
  showManager: false,
  showInspectors: false,
  daysAfterEnd: 90,
  warningDays: 5,
};

export const portalSettingsUpdateSchema = z.object({
  settings: z.object({
    showValue: z.boolean(),
    showUnit: z.boolean(),
    showManager: z.boolean(),
    showInspectors: z.boolean(),
    daysAfterEnd: z.number().int().min(0, 'mínimo de 0 dias').max(730, 'máximo de 730 dias'),
    warningDays: z.number().int().min(1, 'mínimo de 1 dia').max(60, 'máximo de 60 dias'),
  }),
  reason: reasonSchema,
});
export type PortalSettingsUpdate = z.infer<typeof portalSettingsUpdateSchema>;

// --- Portal (pessoa externa) ----------------------------------------------------------------

export interface PortalMe {
  fullName: string;
  email: string;
  accounts: { tenantSlug: string; tenantName: string; status: PortalAccountStatus }[];
}

export const portalSessionSchema = z.object({
  event: z.enum(['login', 'tenant_selected']).default('login'),
});

export interface PortalContractSummary {
  id: string;
  number: string;
  object: string;
  status: string;
  startsOn: string;
  endsOn: string;
  organizationName: string;
  profile: PortalProfile;
  grantValidUntil: string | null;
}

export interface PortalSharedDocument {
  id: string;
  kind: string;
  title: string;
  documentDate: string | null;
  version: number;
  current: boolean;
  sharedAt: string;
}

export interface PortalSharedOccurrence {
  id: string;
  code: string;
  type: string;
  description: string;
  identifiedOn: string;
  dueOn: string | null;
  status: string;
  sharedAt: string;
}

export interface PortalSharedMeasurement {
  id: string;
  code: string;
  periodStart: string;
  periodEnd: string;
  status: string;
  returnReason: string | null;
  sharedAt: string;
}

export interface PortalSharedInstrument {
  id: string;
  kind: string;
  number: number;
  summary: string | null;
  signedOn: string | null;
  effectsStartOn: string;
  sharedAt: string;
}

export interface PortalContractDetail extends PortalContractSummary {
  processNumber: string | null;
  supplierName: string;
  tenantName: string;
  /** Só aparecem quando o órgão liga a opção; `undefined` quando desligada. */
  globalValue?: string;
  managingUnit?: string | null;
  manager?: string | null;
  inspectors?: string[];
  documents: PortalSharedDocument[];
  occurrences: PortalSharedOccurrence[];
  measurements: PortalSharedMeasurement[];
  instruments: PortalSharedInstrument[];
}

export interface PortalRecentShare {
  contractId: string;
  contractNumber: string;
  resourceType: PortalShareResource;
  title: string;
  sharedAt: string;
}

export interface PortalHome {
  contracts: PortalContractSummary[];
  recent: PortalRecentShare[];
  /** Contratos que terminam dentro dos dias de aviso configurados pelo órgão. */
  endingSoon: { id: string; number: string; endsOn: string }[];
  warningDays: number;
}

// --- Comunicações pelo portal (entrega 3) -------------------------------------------------------

/** Comunicação vista pela contratada (só as enviadas pelo portal e as manifestações dela). */
export interface PortalCommunication {
  id: string;
  code: string;
  contractId: string;
  contractNumber: string;
  origin: 'orgao' | 'contratada';
  kind: string;
  subject: string;
  status: string;
  occurrence: { id: string; code: string } | null;
  sentAt: string | null;
  responseDueOn: string | null;
  overdue: boolean;
  acknowledgedAt: string | null;
  /** Precisa de ciência ou resposta da contratada. */
  pending: boolean;
}

export interface PortalCommunicationDetail extends PortalCommunication {
  body: string;
  recipientName: string;
  acknowledgedBy: string | null;
  responseText: string | null;
  responseReceivedAt: string | null;
  responseBy: string | null;
  author: string | null;
  attachments: { id: string; name: string; sizeBytes: number; status: string; sentAt: string }[];
  /** O que a pessoa pode fazer agora (o servidor confere de novo). */
  can: { acknowledge: boolean; respond: boolean };
}

export const portalResponseSchema = z.object({
  responseText: z
    .string()
    .trim()
    .min(10, 'escreva a resposta (mínimo de 10 caracteres)')
    .max(20_000, 'no máximo 20.000 caracteres'),
});

export const portalManifestationSchema = z.object({
  subject: z.string().trim().min(5, 'informe o assunto').max(200, 'no máximo 200 caracteres'),
  body: z
    .string()
    .trim()
    .min(10, 'escreva a manifestação (mínimo de 10 caracteres)')
    .max(20_000, 'no máximo 20.000 caracteres'),
  occurrenceId: z.uuid('ocorrência inválida').nullable().optional(),
});
export type PortalManifestationInput = z.infer<typeof portalManifestationSchema>;

/** Anexos da contratada: até 5 arquivos de até 10 MB (PDF, imagens e planilhas/documentos). */
export const PORTAL_ATTACHMENT_MAX_FILES = 5;
export const PORTAL_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
