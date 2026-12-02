import 'server-only';
import { createWebAuth, optionsFromEnv } from '@nexmind/web-auth';

export const auth = createWebAuth(() =>
  optionsFromEnv('contratos', { clientId: 'contratos-web', port: 3000, tenantScoped: true }),
);
