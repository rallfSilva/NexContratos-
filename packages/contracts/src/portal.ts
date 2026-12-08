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

export interface PortalAccountDetail extends PortalAccount {
  grants: PortalGrant[];
}

export interface PortalAccountActionResult {
  account: PortalAccount;
  /** `false` quando a conta de serviço do Keycloak não está configurada (o bloqueio na API vale). */
  sessionsEnded: boolean;
}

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

export interface PortalContractDetail extends PortalContractSummary {
  processNumber: string | null;
  supplierName: string;
  tenantName: string;
}
