import type { PlatformPermission, PlatformRole } from '../platform/platform-permissions';

/** Identidade autenticada, extraída do token validado. */
export interface AuthIdentity {
  subject: string;
  email: string | undefined;
  /** O provedor confirmou o e-mail (claim `email_verified`). */
  emailVerified: boolean;
  name: string | undefined;
  clientId: string | undefined;
  /** Métodos de autenticação da sessão (claim `amr`, ex.: `pwd`, `otp`). */
  amr: string[];
}

/** Órgão (cliente) escolhido na requisição, a partir de um vínculo ativo validado no banco. */
export interface TenantRequestContext {
  userId: string;
  tenantId: string;
  tenantSlug: string;
  tenantName: string;
  membershipId: string;
  /** Situação do órgão na requisição (`suspended`: somente leitura). */
  tenantStatus?: string | undefined;
  /**
   * Acesso excepcional de suporte da NexMind (fase 14): só leitura, sem vínculo no órgão. O
   * `userId` é o do membro da equipe e o `membershipId` é `SUPPORT_MEMBERSHIP_ID`.
   */
  support?: { grantId: string; fullName: string; email: string; expiresAt: string } | undefined;
  /**
   * Pessoa externa do Portal do Contratado (fase 13). O `userId` é o id da conta externa e o
   * `membershipId` é `PORTAL_MEMBERSHIP_ID`: nenhuma permissão interna vale para ela.
   */
  external?: { accountId: string; supplierId: string } | undefined;
  correlationId: string | undefined;
  ip: string | undefined;
  userAgent: string | undefined;
}

/** Conta externa do portal escolhida na requisição (uma por órgão). */
export interface PortalIdentity {
  accountId: string;
  accountStatus: string;
  supplierId: string;
  fullName: string;
  email: string;
  tenantId: string;
  tenantSlug: string;
  tenantName: string;
  tenantStatus: string;
}

/** Alcance de uma permissão: sem restrição, ou limitado a entidades (CNPJ) e unidades. */
export interface PermissionScope {
  unrestricted: boolean;
  organizationIds: string[];
  unitIds: string[];
}

export interface PlatformIdentity {
  id: string;
  email: string;
  fullName: string;
  role: PlatformRole;
  permissions: readonly PlatformPermission[];
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthIdentity;
      tenant?: TenantRequestContext;
      scopes?: Record<string, PermissionScope>;
      platformUser?: PlatformIdentity;
      /** Conta externa do portal na rota `@Portal()` com órgão escolhido. */
      portal?: PortalIdentity;
      /** Todas as contas externas da pessoa (rota `@Portal({ tenant: false })`). */
      portalAccounts?: PortalIdentity[];
    }
  }
}
