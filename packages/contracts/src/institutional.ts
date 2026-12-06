import { z } from 'zod';
import {
  addressFields,
  addressSchema,
  isoDate,
  keys,
  optionalEmail,
  optionalText,
  pageQuery,
  reasonSchema,
} from './common.js';

/**
 * Cadastros institucionais (fase 03): entidades (CNPJ) do órgão, estrutura organizacional,
 * usuários e vínculos, perfis e permissões.
 */

export const ORGANIZATION_KINDS = {
  administracao_direta: 'Administração direta',
  fundo: 'Fundo',
  autarquia: 'Autarquia',
  fundacao: 'Fundação',
  estatal: 'Empresa estatal',
  camara: 'Câmara / Poder Legislativo',
  consorcio: 'Consórcio público',
} as const;

export const POWERS = {
  executivo: 'Executivo',
  legislativo: 'Legislativo',
  judiciario: 'Judiciário',
  ministerio_publico: 'Ministério Público',
  defensoria: 'Defensoria Pública',
  tribunal_contas: 'Tribunal de Contas',
} as const;

export const SPHERES = {
  municipal: 'Municipal',
  estadual: 'Estadual',
  federal: 'Federal',
  estatal: 'Estatal',
  consorcio: 'Consórcio',
} as const;

export const REGISTRY_STATUS = { active: 'Ativa', inactive: 'Inativa' } as const;

export const UNIT_KINDS = {
  secretaria: 'Secretaria',
  departamento: 'Departamento',
  coordenadoria: 'Coordenadoria',
  divisao: 'Divisão',
  setor: 'Setor',
  unidade_administrativa: 'Unidade administrativa',
} as const;
export const UNIT_STATUS = { active: 'Ativa', archived: 'Arquivada' } as const;

export const MEMBERSHIP_STATUS = {
  invited: 'Convidado',
  active: 'Ativo',
  suspended: 'Suspenso',
  revoked: 'Desligado',
} as const;

const cnpj = z
  .string()
  .trim()
  .transform((v) => v.replace(/[.\-/\s]/g, '').toUpperCase());

// ---------------------------------------------------------------------------
// Entidades (instituições contratantes)
// ---------------------------------------------------------------------------
export const organizationInputSchema = z.object({
  name: z.string().trim().min(3, 'informe o nome da instituição').max(200),
  legalName: z.string().trim().min(3, 'informe a razão social').max(200),
  cnpj,
  kind: z.enum(keys(ORGANIZATION_KINDS)),
  power: z.enum(keys(POWERS)).nullable().optional(),
  parentOrganizationId: z.uuid().nullable().optional(),
  pncpUnitCode: optionalText(30),
  ...addressFields,
  phone: optionalText(30),
  email: optionalEmail,
  legalRepresentative: optionalText(200),
  legalRepresentativeTitle: optionalText(100),
});
export type OrganizationInput = z.input<typeof organizationInputSchema>;

export const organizationUpdateSchema = organizationInputSchema
  .omit({ cnpj: true })
  .partial()
  .extend({ reason: reasonSchema });

export const organizationStatusSchema = z.object({
  status: z.enum(keys(REGISTRY_STATUS)),
  reason: reasonSchema,
});

export const organizationSchema = addressSchema.extend({
  id: z.string(),
  name: z.string(),
  legalName: z.string(),
  cnpj: z.string(),
  kind: z.string(),
  power: z.string().nullable(),
  sphere: z.string(),
  parentOrganizationId: z.string().nullable(),
  pncpUnitCode: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  legalRepresentative: z.string().nullable(),
  legalRepresentativeTitle: z.string().nullable(),
  status: z.string(),
  isPrimary: z.boolean(),
  unitCount: z.number(),
  updatedAt: z.string(),
});
export type Organization = z.infer<typeof organizationSchema>;

// ---------------------------------------------------------------------------
// Estrutura organizacional
// ---------------------------------------------------------------------------
export const unitInputSchema = z.object({
  organizationId: z.uuid('selecione a entidade'),
  parentId: z.uuid().nullable().optional(),
  kind: z.enum(keys(UNIT_KINDS)),
  name: z.string().trim().min(3, 'informe o nome da unidade').max(200),
  acronym: optionalText(20),
  isManagingUnit: z.boolean().default(false),
  uasgCode: optionalText(20),
  siafiCode: optionalText(20),
  pncpUnitCode: optionalText(20),
  phone: optionalText(30),
  email: optionalEmail,
});
export type UnitInput = z.input<typeof unitInputSchema>;

export const unitUpdateSchema = unitInputSchema.omit({ organizationId: true }).partial();

export const unitListQuerySchema = z.object({
  organizationId: z.uuid().optional(),
  status: z.enum(keys(UNIT_STATUS)).optional(),
});

export const unitSchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  organization: z.string(),
  parentId: z.string().nullable(),
  kind: z.string(),
  name: z.string(),
  acronym: z.string().nullable(),
  isManagingUnit: z.boolean(),
  uasgCode: z.string().nullable(),
  siafiCode: z.string().nullable(),
  pncpUnitCode: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  status: z.string(),
  memberCount: z.number(),
});
export type OrgUnit = z.infer<typeof unitSchema>;

// ---------------------------------------------------------------------------
// Usuários e vínculos
// ---------------------------------------------------------------------------
const cpf = z
  .string()
  .trim()
  .transform((v) => v.replace(/\D/g, ''))
  .transform((v) => (v === '' ? null : v))
  .nullable()
  .optional();

export const roleGrantInputSchema = z
  .object({
    roleId: z.uuid('selecione o perfil'),
    organizationId: z.uuid().nullable().optional(),
    organizationalUnitId: z.uuid().nullable().optional(),
    includeSubunits: z.boolean().default(true),
    validFrom: isoDate.nullable().optional(),
    validUntil: isoDate.nullable().optional(),
  })
  .refine((g) => !g.validFrom || !g.validUntil || g.validUntil >= g.validFrom, {
    message: 'o fim da validade não pode ser anterior ao início',
    path: ['validUntil'],
  });
export type RoleGrantInput = z.input<typeof roleGrantInputSchema>;

export const inviteInputSchema = z.object({
  email: z.email('e-mail inválido').max(200).toLowerCase(),
  fullName: z.string().trim().min(5, 'informe o nome completo').max(200),
  cpf,
  phone: optionalText(30),
  jobTitle: optionalText(120),
  registrationNumber: optionalText(40),
  organizationalUnitId: z.uuid().nullable().optional(),
  validUntil: isoDate.nullable().optional(),
  roles: z.array(roleGrantInputSchema).min(1, 'atribua ao menos um perfil').max(20),
});
export type InviteInput = z.input<typeof inviteInputSchema>;

export const membershipUpdateSchema = z.object({
  fullName: z.string().trim().min(5).max(200).optional(),
  phone: optionalText(30),
  jobTitle: optionalText(120),
  registrationNumber: optionalText(40),
  organizationalUnitId: z.uuid().nullable().optional(),
  validUntil: isoDate.nullable().optional(),
  cpf,
});

export const membershipStatusSchema = z.object({
  status: z.enum(['active', 'suspended', 'revoked']),
  reason: reasonSchema,
});

export const roleGrantCreateSchema = z.object({
  grant: roleGrantInputSchema,
  reason: reasonSchema,
});

export const userListQuerySchema = pageQuery(['name', 'email', 'status', 'unit'], 'name').extend({
  status: z.enum(keys(MEMBERSHIP_STATUS)).optional(),
  search: z.string().trim().max(100).optional(),
  roleId: z.uuid().optional(),
  unitId: z.uuid().optional(),
});

export const roleGrantSchema = z.object({
  id: z.string(),
  roleId: z.string(),
  roleCode: z.string(),
  roleName: z.string(),
  organizationId: z.string().nullable(),
  organization: z.string().nullable(),
  organizationalUnitId: z.string().nullable(),
  unit: z.string().nullable(),
  includeSubunits: z.boolean(),
  validFrom: z.string().nullable(),
  validUntil: z.string().nullable(),
});
export type RoleGrant = z.infer<typeof roleGrantSchema>;

export const userSummarySchema = z.object({
  membershipId: z.string(),
  userId: z.string(),
  fullName: z.string(),
  email: z.string(),
  jobTitle: z.string().nullable(),
  unit: z.string().nullable(),
  status: z.string(),
  /** Perfis com o alcance (entidade ou unidade; ambos nulos = órgão inteiro). */
  roles: z.array(
    z.object({
      code: z.string(),
      name: z.string(),
      organization: z.string().nullable(),
      unit: z.string().nullable(),
    }),
  ),
});
export type UserSummary = z.infer<typeof userSummarySchema>;

export const userDetailSchema = userSummarySchema.extend({
  phone: z.string().nullable(),
  /** Mascarado, salvo com `core:user:read_sensitive`. */
  cpf: z.string().nullable(),
  registrationNumber: z.string().nullable(),
  organizationalUnitId: z.string().nullable(),
  validFrom: z.string().nullable(),
  validUntil: z.string().nullable(),
  invitedAt: z.string().nullable(),
  activatedAt: z.string().nullable(),
  linkedToIdentityProvider: z.boolean(),
  grants: z.array(roleGrantSchema),
});
export type UserDetail = z.infer<typeof userDetailSchema>;

export const inviteResultSchema = z.object({
  membershipId: z.string(),
  /** `sent`: e-mail de ativação enviado pelo Keycloak; `existing`: a pessoa já tinha conta. */
  delivery: z.enum(['sent', 'existing', 'not_configured']),
});
export type InviteResult = z.infer<typeof inviteResultSchema>;

// ---------------------------------------------------------------------------
// Perfis e permissões
// ---------------------------------------------------------------------------
/** Permissões que o administrador do órgão nunca perde (evita trancar o órgão). */
export const ADMIN_LOCKED_PERMISSIONS = [
  'core:role:manage',
  'core:role:assign',
  'core:role:read',
  'core:user:read',
] as const;

export const roleInputSchema = z.object({
  name: z.string().trim().min(3, 'informe o nome do perfil').max(100),
  description: optionalText(500),
  permissions: z.array(z.string().regex(/^[a-z_]+:[a-z_]+:[a-z_]+$/)).max(300),
  reason: reasonSchema,
});
export type RoleInput = z.input<typeof roleInputSchema>;

export const roleUpdateSchema = roleInputSchema.partial().extend({ reason: reasonSchema });

export const roleSummarySchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  isSystem: z.boolean(),
  archived: z.boolean(),
  permissionCount: z.number(),
  memberCount: z.number(),
});
export type RoleSummary = z.infer<typeof roleSummarySchema>;

export const permissionSchema = z.object({
  code: z.string(),
  moduleCode: z.string(),
  moduleName: z.string(),
  /** O módulo está contratado pelo órgão. */
  moduleEnabled: z.boolean(),
  description: z.string(),
  requiresReason: z.boolean(),
});
export type Permission = z.infer<typeof permissionSchema>;

export const roleDetailSchema = roleSummarySchema.extend({
  permissions: z.array(z.string()),
  members: z.array(
    z.object({ membershipId: z.string(), fullName: z.string(), scope: z.string().nullable() }),
  ),
});
export type RoleDetail = z.infer<typeof roleDetailSchema>;

export const accessHistoryItemSchema = z.object({
  sequence: z.number(),
  occurredAt: z.string(),
  actor: z.string().nullable(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string().nullable(),
  summary: z.string(),
  reason: z.string().nullable(),
});
export type AccessHistoryItem = z.infer<typeof accessHistoryItemSchema>;

/** Rótulos das ações de auditoria da fase 03 (somados a AUDIT_ACTION_LABELS). */
export const INSTITUTIONAL_AUDIT_LABELS: Record<string, string> = {
  'organization.created': 'Cadastrou uma entidade',
  'organization.updated': 'Alterou uma entidade',
  'organization.status_changed': 'Mudou a situação de uma entidade',
  'org_unit.created': 'Cadastrou uma unidade',
  'org_unit.updated': 'Alterou uma unidade',
  'org_unit.archived': 'Arquivou uma unidade',
  'org_unit.restored': 'Reativou uma unidade',
  'user.invited': 'Convidou um usuário',
  'user.invite_resent': 'Reenviou um convite',
  'membership.updated': 'Alterou dados de um usuário',
  'membership.status_changed': 'Mudou a situação de um usuário',
  'role.created': 'Criou um perfil',
  'role.updated': 'Alterou um perfil',
  'role.archived': 'Arquivou um perfil',
  'user_role.granted': 'Atribuiu um perfil',
  'user_role.revoked': 'Retirou um perfil',
};
