import 'server-only';
import { cache } from 'react';
import { api } from './api';

export interface Me {
  user: { id: string; email: string | null; name: string | null };
  tenant: { slug: string; name: string; status?: string; readOnly?: boolean };
  /** Aviso de manutenção publicado pela NexMind para todos os órgãos. */
  maintenanceNotice?: { message: string; level: 'info' | 'warn' } | null;
  /** Presente quando quem acessa é o suporte NexMind, com aprovação do órgão (só leitura). */
  support?: { grantId: string; expiresAt: string } | null;
  permissions: string[];
  modules: string[];
}

/** Quem sou eu no órgão escolhido; uma consulta por requisição, compartilhada entre componentes. */
export const getMe = cache(() => api<Me>('/v1/me'));

export const can = (me: Me, permission: string) => me.permissions.includes(permission);
