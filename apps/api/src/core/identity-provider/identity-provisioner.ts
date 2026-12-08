/** Provedor de identidade (Keycloak) visto pela API: criar a conta e mandar o e-mail de ativação. */
export interface IdentityProvisioner {
  /** `false` quando a conta de serviço não está configurada neste ambiente. */
  readonly configured: boolean;
  /** Procura a conta pelo e-mail; devolve o `sub` ou `null`. */
  findByEmail(email: string): Promise<string | null>;
  /** Cria a conta (sem senha) e devolve o `sub`. */
  create(input: { email: string; fullName: string }): Promise<string>;
  /**
   * Envia o e-mail para confirmar o endereço e definir a senha. `platform` leva ao Painel NexMind
   * (cliente `admin`); o padrão leva ao app dos órgãos.
   */
  sendActivation(subject: string, target?: 'tenant' | 'platform' | 'portal'): Promise<void>;
  /** Exige segundo fator da conta (papel de realm `mfa-required`). */
  requireMfa?(subject: string): Promise<void>;
  /** Acrescenta papéis de realm à conta (ex.: `external` e `mfa-required` do portal). */
  addRealmRoles?(subject: string, roles: string[]): Promise<void>;
  /** Encerra todas as sessões da conta no provedor (suspensão e revogação do acesso externo). */
  endSessions?(subject: string): Promise<void>;
}

export const IDENTITY_PROVISIONER = Symbol('IDENTITY_PROVISIONER');
