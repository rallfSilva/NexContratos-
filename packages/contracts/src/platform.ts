import { z } from 'zod';

/** Painel NexMind (fase 14): contratos de entrada das rotas da equipe. */

export const platformRoleSchema = z.enum([
  'platform_superadmin',
  'platform_operations',
  'platform_commercial',
  'platform_support',
]);
export type PlatformRoleCode = z.infer<typeof platformRoleSchema>;

export const PLATFORM_PERMISSION_CODES = [
  'platform:tenants:read',
  'platform:tenants:manage',
  'platform:tenants:suspend',
  'platform:plans:manage',
  'platform:subscriptions:manage',
  'platform:prices:read',
  'platform:usage:read',
  'platform:health:read',
  'platform:integrations:manage',
  'platform:ai:manage',
  'platform:support:request',
  'platform:team:manage',
  'platform:settings:manage',
  'platform:audit:read',
] as const;
export type PlatformPermissionCode = (typeof PLATFORM_PERMISSION_CODES)[number];

const reason = z.string().trim().min(10, 'Informe o motivo (mínimo de 10 caracteres).').max(1000);

export const platformTeamInviteSchema = z
  .object({
    email: z
      .email()
      .max(254)
      .transform((v) => v.toLowerCase()),
    fullName: z.string().trim().min(3).max(200),
    role: platformRoleSchema,
    reason,
  })
  .strict();

export const platformTeamRoleSchema = z.object({ role: platformRoleSchema, reason }).strict();
export const platformReasonSchema = z.object({ reason }).strict();

export const platformAuditQuerySchema = z
  .object({
    tenantId: z.uuid().optional(),
    action: z.string().max(100).optional(),
    before: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();
