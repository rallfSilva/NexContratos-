import 'server-only';
import { cache } from 'react';
import { api } from './api';

export interface PlatformUser {
  id: string;
  email: string;
  fullName: string;
  role: 'platform_superadmin' | 'platform_support' | 'platform_billing';
}

export const ROLE_LABEL: Record<PlatformUser['role'], string> = {
  platform_superadmin: 'Superadministrador',
  platform_support: 'Suporte',
  platform_billing: 'Financeiro',
};

export const getPlatformUser = cache(() => api<PlatformUser>('/v1/platform/me'));
