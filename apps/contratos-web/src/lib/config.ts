import 'server-only';

function required(name: string, value: string | undefined): string {
  if (!value) throw new Error(`Variável de ambiente ausente: ${name}`);
  return value;
}

/** Configuração do frontend (somente servidor). Nenhum segredo vai para o navegador. */
export function config() {
  const issuer = required('OIDC_ISSUER_URL', process.env.OIDC_ISSUER_URL);
  return {
    appUrl: process.env.APP_URL ?? 'http://localhost:3000',
    apiUrl: process.env.API_INTERNAL_URL ?? 'http://localhost:3333',
    redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
    clientId: process.env.OIDC_CLIENT_ID ?? 'contratos-web',
    /** Endereço do Keycloak que o NAVEGADOR enxerga (também é o `iss` dos tokens). */
    issuer,
    /** Endereço do Keycloak para o servidor do Next (pode diferir dentro do Docker). */
    internalIssuer: process.env.OIDC_INTERNAL_URL ?? issuer,
    sessionTtlSeconds: Number(process.env.SESSION_TTL_SECONDS ?? 8 * 3600),
  };
}
