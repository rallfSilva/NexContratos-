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

// ---------------------------------------------------------------------------
// Entrega 2: planos e assinaturas (espelho da contratação pública).
// ---------------------------------------------------------------------------

const cents = z.number().int().min(0).max(1_000_000_000_000);
const optionalCents = cents.nullable().optional();

export const PLAN_BILLING_PERIOD_LABELS = {
  mensal: 'Mensal',
  anual: 'Anual',
  outra: 'Outra',
} as const;

export const platformPlanSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'use letras minúsculas, números e hífen')
      .max(60),
    name: z.string().trim().min(3).max(120),
    description: optionalShortText(2000),
    maxUsers: z.number().int().positive().max(1_000_000).nullable().optional(),
    maxStorageBytes: z.number().int().positive().nullable().optional(),
    priceCents: optionalCents,
    billingPeriod: z.enum(['mensal', 'anual', 'outra']).default('mensal'),
    trialDays: z.number().int().min(0).max(365).default(30),
    aiMonthlyLimitCents: optionalCents,
    isActive: z.boolean().default(true),
    modules: z.array(z.string().regex(/^[a-z]+\.[a-z_]+$/)).max(100),
    reason,
  })
  .strict();
export const platformPlanUpdateSchema = platformPlanSchema.omit({ code: true }).partial().extend({
  reason,
});

export const SUBSCRIPTION_STATUS_LABELS = {
  trial: 'Em avaliação',
  active: 'Ativa',
  irregular: 'Em regularização',
  suspended: 'Suspensa',
  cancelled: 'Cancelada',
  ended: 'Encerrada',
} as const;
export type SubscriptionStatusCode = keyof typeof SUBSCRIPTION_STATUS_LABELS;

/** A assinatura corrente muda de situação só por estes caminhos (sempre com motivo). */
export const SUBSCRIPTION_STATUS_TRANSITIONS: Record<
  SubscriptionStatusCode,
  SubscriptionStatusCode[]
> = {
  trial: ['active', 'irregular', 'cancelled', 'ended'],
  active: ['irregular', 'suspended', 'cancelled', 'ended'],
  irregular: ['active', 'suspended', 'cancelled', 'ended'],
  suspended: ['active', 'irregular', 'cancelled', 'ended'],
  cancelled: [],
  ended: [],
};

export const PROCUREMENT_MODALITY_LABELS = {
  pregao_eletronico: 'Pregão eletrônico',
  dispensa: 'Dispensa',
  inexigibilidade: 'Inexigibilidade',
  adesao_ata: 'Adesão a ata',
  outra: 'Outra',
} as const;

export const AMENDMENT_KIND_LABELS = {
  prorrogacao: 'Prorrogação',
  reajuste: 'Reajuste',
  acrescimo: 'Acréscimo',
  supressao: 'Supressão',
  outro: 'Outro',
} as const;

export const platformSubscriptionCreateSchema = z
  .object({
    planCode: z.string().trim().min(1).max(60),
    procurementModality: z.enum([
      'pregao_eletronico',
      'dispensa',
      'inexigibilidade',
      'adesao_ata',
      'outra',
    ]),
    processNumber: z.string().trim().min(1).max(100),
    contractNumber: z.string().trim().min(1).max(100),
    pncpUrl: z
      .union([z.url({ protocol: /^https$/ }).max(500), z.literal('')])
      .transform((v) => (v === '' ? null : v))
      .nullable()
      .optional(),
    signedOn: z.iso.date(),
    startsOn: z.iso.date(),
    endsOn: z.iso.date(),
    contractValueCents: cents,
    monthlyValueCents: optionalCents,
    paymentTermDays: z.number().int().min(1).max(180).default(30),
    notes: optionalShortText(4000),
    reason,
  })
  .strict()
  .refine((v) => v.endsOn >= v.startsOn, { path: ['endsOn'], message: 'fim antes do início' });

export const platformSubscriptionUpdateSchema = z
  .object({
    processNumber: z.string().trim().min(1).max(100).optional(),
    contractNumber: z.string().trim().min(1).max(100).optional(),
    pncpUrl: z
      .union([z.url({ protocol: /^https$/ }).max(500), z.literal('')])
      .transform((v) => (v === '' ? null : v))
      .nullable()
      .optional(),
    paymentTermDays: z.number().int().min(1).max(180).optional(),
    notes: optionalShortText(4000),
    reason,
  })
  .strict();

export const platformAmendmentSchema = z
  .object({
    amendmentKind: z.enum(['prorrogacao', 'reajuste', 'acrescimo', 'supressao', 'outro']),
    termNumber: z.string().trim().min(1).max(100),
    signedOn: z.iso.date(),
    endsOn: z.iso.date().nullable().optional(),
    contractValueCents: optionalCents,
    monthlyValueCents: optionalCents,
    reason,
  })
  .strict()
  .refine((v) => (v.endsOn ?? v.contractValueCents ?? v.monthlyValueCents ?? null) !== null, {
    message: 'Informe a nova vigência ou o novo valor.',
  });

export const platformPlanChangeSchema = z
  .object({ planCode: z.string().trim().min(1).max(60), reason })
  .strict();

export const platformSubscriptionStatusSchema = z
  .object({
    status: z.enum(['active', 'irregular', 'suspended', 'cancelled', 'ended']),
    reason,
  })
  .strict();

export const platformInvoiceSchema = z
  .object({
    invoiceNumber: z.string().trim().min(1).max(60),
    competence: z.iso.date(),
    amountCents: cents.positive(),
    issuedOn: z.iso.date(),
    commitmentNumber: optionalShortText(60),
    paidOn: z.iso.date().nullable().optional(),
    notes: optionalShortText(2000),
  })
  .strict();

export const platformInvoiceUpdateSchema = z
  .object({
    commitmentNumber: optionalShortText(60),
    paidOn: z.iso.date().nullable().optional(),
    notes: optionalShortText(2000),
    reason,
  })
  .strict();

export const platformAddonSchema = z
  .object({
    enabled: z.boolean(),
    validUntil: z.iso.date().nullable().optional(),
    reason,
  })
  .strict();

export const TENANT_LIMIT_CODES = ['users', 'storage_bytes', 'ai_monthly_cents'] as const;
export type TenantLimitCode = (typeof TENANT_LIMIT_CODES)[number];

export const platformLimitSchema = z
  .object({
    /** Nulo remove a exceção e volta a valer o limite do plano. */
    value: z.number().int().positive().nullable(),
    reason,
  })
  .strict();

// ---------------------------------------------------------------------------
// Entrega 4: configurações globais.
// ---------------------------------------------------------------------------

export const platformMaintenanceSchema = z
  .object({
    /** Nulo ou vazio tira o aviso. */
    message: z
      .string()
      .trim()
      .max(500)
      .transform((v) => (v === '' ? null : v))
      .nullable(),
    level: z.enum(['info', 'warn']).default('info'),
    reason,
  })
  .strict();

// ---------------------------------------------------------------------------
// Entrega 5: acesso excepcional de suporte.
// ---------------------------------------------------------------------------

export const platformSupportRequestSchema = z
  .object({
    tenantId: z.uuid(),
    reason,
    /** Até 4 horas, a contar da aprovação pelo administrador do órgão. */
    durationMinutes: z.number().int().min(15).max(240).default(60),
  })
  .strict();
