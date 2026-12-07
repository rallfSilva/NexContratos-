import { z } from 'zod';
import { organizationInputSchema } from './institutional.js';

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

// ------------------------------------------------------------------ Clientes (entrega 1)

export const TENANT_STATUS_LABELS = {
  implementation: 'Em implantação',
  trial: 'Em avaliação',
  active: 'Ativo',
  suspended: 'Suspenso (somente leitura)',
  terminated: 'Encerrado',
} as const;
export type TenantStatusCode = keyof typeof TENANT_STATUS_LABELS;

/** Transições permitidas da situação do cliente. Encerrado é definitivo. */
export const TENANT_STATUS_TRANSITIONS: Record<TenantStatusCode, TenantStatusCode[]> = {
  implementation: ['trial', 'active', 'terminated'],
  trial: ['active', 'suspended', 'terminated'],
  active: ['suspended', 'terminated'],
  suspended: ['active', 'terminated'],
  terminated: [],
};

export const TENANT_SPHERE_LABELS = {
  municipal: 'Municipal',
  estadual: 'Estadual',
  federal: 'Federal',
  estatal: 'Estatal',
  consorcio: 'Consórcio',
} as const;

const optionalShortText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();
const optionalDate = z
  .union([z.iso.date(), z.literal('')])
  .transform((v) => (v === '' ? null : v))
  .nullable()
  .optional();

export const platformTenantCreateSchema = z
  .object({
    name: z.string().trim().min(3).max(200),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'use letras minúsculas, números e hífen')
      .max(60),
    sphere: z.enum(['municipal', 'estadual', 'federal', 'estatal', 'consorcio']),
    timezone: z.string().trim().min(3).max(60).default('America/Sao_Paulo'),
    organization: organizationInputSchema.pick({
      name: true,
      legalName: true,
      cnpj: true,
      kind: true,
      power: true,
      city: true,
      uf: true,
      email: true,
      phone: true,
    }),
    planCode: z.string().trim().min(1).max(60),
    admin: z.object({
      email: z
        .email()
        .max(254)
        .transform((v) => v.toLowerCase()),
      fullName: z.string().trim().min(3).max(200),
    }),
    contactName: optionalShortText(200),
    contactEmail: z
      .union([z.email().max(254), z.literal('')])
      .transform((v) => (v === '' ? null : v.toLowerCase()))
      .nullable()
      .optional(),
    contactPhone: optionalShortText(30),
    contractedOn: optionalDate,
    implementationOwnerId: z.uuid().nullable().optional(),
    notes: optionalShortText(4000),
  })
  .strict();
export type PlatformTenantCreateInput = z.input<typeof platformTenantCreateSchema>;

export const platformTenantUpdateSchema = z
  .object({
    name: z.string().trim().min(3).max(200).optional(),
    timezone: z.string().trim().min(3).max(60).optional(),
    contactName: optionalShortText(200),
    contactEmail: z
      .union([z.email().max(254), z.literal('')])
      .transform((v) => (v === '' ? null : v.toLowerCase()))
      .nullable()
      .optional(),
    contactPhone: optionalShortText(30),
    contractedOn: optionalDate,
    usageStartedOn: optionalDate,
    implementationOwnerId: z.uuid().nullable().optional(),
    notes: optionalShortText(4000),
    reason,
  })
  .strict();

export const platformTenantStatusSchema = z
  .object({
    status: z.enum(['implementation', 'trial', 'active', 'suspended', 'terminated']),
    reason,
  })
  .strict();
