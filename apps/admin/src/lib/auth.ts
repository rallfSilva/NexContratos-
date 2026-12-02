import 'server-only';
import { createWebAuth, optionsFromEnv } from '@nexmind/web-auth';

export const auth = createWebAuth(() =>
  optionsFromEnv('admin', { clientId: 'admin', port: 3001, tenantScoped: false }),
);
