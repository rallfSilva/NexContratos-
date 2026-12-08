import 'server-only';
import { createWebAuth, optionsFromEnv } from '@nexmind/web-auth';

/**
 * Sessão do portal: cliente próprio no Keycloak (`portal-contratado`), cookies próprios
 * (`nx_portal_*`) e duração absoluta menor que a dos apps internos. As variáveis PORTAL_* têm
 * precedência porque o .env da raiz do monorepo é compartilhado com os outros apps.
 */
export const auth = createWebAuth(() => {
  const base = optionsFromEnv('portal', {
    clientId: 'portal-contratado',
    port: 3002,
    tenantScoped: true,
  });
  return {
    ...base,
    clientId: process.env.PORTAL_CLIENT_ID ?? 'portal-contratado',
    appUrl: process.env.PORTAL_APP_URL ?? 'http://localhost:3002',
    sessionTtlSeconds: Number(process.env.PORTAL_SESSION_TTL_SECONDS ?? 4 * 3600),
  };
});
