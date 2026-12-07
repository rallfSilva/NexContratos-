import 'server-only';
import { cache } from 'react';
import { api } from './api';

export type PlatformRole =
  'platform_superadmin' | 'platform_operations' | 'platform_commercial' | 'platform_support';

export interface PlatformUser {
  id: string;
  email: string;
  fullName: string;
  role: PlatformRole;
  permissions: string[];
}

export const ROLE_LABEL: Record<PlatformRole, string> = {
  platform_superadmin: 'Superadministrador',
  platform_operations: 'Operação',
  platform_commercial: 'Comercial',
  platform_support: 'Suporte',
};

export const getPlatformUser = cache(() => api<PlatformUser>('/v1/platform/me'));

/** Espelho, só para a tela, das permissões conferidas pela API em cada rota. */
export function can(user: PlatformUser, permission: string): boolean {
  return user.permissions.includes(permission);
}
