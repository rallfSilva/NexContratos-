/** Configuração de um frontend. Tudo lido do ambiente do servidor; nada vai ao navegador. */
export interface WebAuthOptions {
  /** Identifica o app nas chaves do Redis e nos cookies (ex.: contratos, admin). */
  app: string;
  clientId: string;
  appUrl: string;
  apiUrl: string;
  redisUrl: string;
  /** Endereço do Keycloak que o navegador enxerga (também é o `iss` dos tokens). */
  issuer: string;
  /** Endereço do Keycloak para o servidor do Next (pode diferir dentro do Docker). */
  internalIssuer: string;
  sessionTtlSeconds: number;
  /** Envia o cabeçalho X-Tenant com o órgão escolhido (apps dos clientes). */
  tenantScoped: boolean;
}

export function optionsFromEnv(
  app: string,
  defaults: { clientId: string; port: number; tenantScoped: boolean },
): WebAuthOptions {
  const issuer = process.env.OIDC_ISSUER_URL;
  if (!issuer) throw new Error('Variável de ambiente ausente: OIDC_ISSUER_URL');
  return {
    app,
    clientId: process.env.OIDC_CLIENT_ID ?? defaults.clientId,
    appUrl: process.env.APP_URL ?? `http://localhost:${defaults.port}`,
    apiUrl: process.env.API_INTERNAL_URL ?? 'http://localhost:3333',
    redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
    issuer,
    internalIssuer: process.env.OIDC_INTERNAL_URL ?? issuer,
    sessionTtlSeconds: Number(process.env.SESSION_TTL_SECONDS ?? 8 * 3600),
    tenantScoped: defaults.tenantScoped,
  };
}
