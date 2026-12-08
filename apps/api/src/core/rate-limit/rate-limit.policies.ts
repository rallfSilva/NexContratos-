import type { Env } from '../../config/env';

/**
 * Políticas de limite de requisições, aplicadas com `@RateLimit(...)`. Cada política conta por
 * IP e, quando há pessoa autenticada, por conta (o `sub` do token). Janela fixa no Redis.
 */
export type RateLimitPolicy = 'portal' | 'portal-upload';

export interface RateLimitRule {
  /** O que é contado: IP da conexão ou conta autenticada. */
  by: 'ip' | 'account';
  limit: number;
  windowSeconds: number;
}

type PolicyEnv = Pick<
  Env,
  | 'PORTAL_RATE_LIMIT_PER_MINUTE'
  | 'PORTAL_RATE_LIMIT_IP_PER_MINUTE'
  | 'PORTAL_UPLOAD_LIMIT_PER_HOUR'
  | 'PORTAL_UPLOAD_IP_LIMIT_PER_HOUR'
>;

export function rateLimitRules(env: PolicyEnv): Record<RateLimitPolicy, RateLimitRule[]> {
  return {
    // Rotas /v1/portal/*: consulta e ações da contratada.
    portal: [
      { by: 'ip', limit: env.PORTAL_RATE_LIMIT_IP_PER_MINUTE, windowSeconds: 60 },
      { by: 'account', limit: env.PORTAL_RATE_LIMIT_PER_MINUTE, windowSeconds: 60 },
    ],
    // Envio de arquivo pela contratada (soma-se à política "portal").
    'portal-upload': [
      { by: 'ip', limit: env.PORTAL_UPLOAD_IP_LIMIT_PER_HOUR, windowSeconds: 3600 },
      { by: 'account', limit: env.PORTAL_UPLOAD_LIMIT_PER_HOUR, windowSeconds: 3600 },
    ],
  };
}
