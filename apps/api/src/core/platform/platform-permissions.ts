import { PLATFORM_PERMISSION_CODES, type PlatformPermissionCode } from '@nexmind/contracts';

/**
 * Papéis e permissões da equipe NexMind (fase 14). Mapa fixo no código, sem tabelas de RBAC:
 * a equipe é pequena e cada mudança aqui passa por revisão de código.
 */
export const PLATFORM_ROLES = [
  'platform_superadmin',
  'platform_operations',
  'platform_commercial',
  'platform_support',
] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export const PLATFORM_PERMISSIONS = PLATFORM_PERMISSION_CODES;
export type PlatformPermission = PlatformPermissionCode;

const READ_BASE: PlatformPermission[] = [
  'platform:tenants:read',
  'platform:usage:read',
  'platform:health:read',
  'platform:audit:read',
];

export const PLATFORM_ROLE_PERMISSIONS: Record<PlatformRole, readonly PlatformPermission[]> = {
  platform_superadmin: PLATFORM_PERMISSIONS,
  platform_operations: [
    ...READ_BASE,
    'platform:tenants:manage',
    'platform:tenants:suspend',
    'platform:plans:manage',
    'platform:subscriptions:manage',
    'platform:prices:read',
    'platform:integrations:manage',
    'platform:ai:manage',
  ],
  platform_commercial: [
    ...READ_BASE,
    'platform:plans:manage',
    'platform:subscriptions:manage',
    'platform:prices:read',
  ],
  platform_support: [...READ_BASE, 'platform:integrations:manage', 'platform:support:request'],
};

export const PLATFORM_ROLE_LABEL: Record<PlatformRole, string> = {
  platform_superadmin: 'Superadministrador',
  platform_operations: 'Operação',
  platform_commercial: 'Comercial',
  platform_support: 'Suporte',
};

export function platformCan(role: PlatformRole, permission: PlatformPermission): boolean {
  return PLATFORM_ROLE_PERMISSIONS[role].includes(permission);
}
