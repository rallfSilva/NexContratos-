import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  customType,
  index,
  inet,
  integer,
  jsonb,
  primaryKey,
  uniqueIndex,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { auditColumns, core, pk, tstz } from './_columns.js';
import { users } from './identity.js';
import { tenants } from './tenancy.js';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => 'bytea',
});

export const notifications = core.table(
  'notifications',
  {
    id: pk(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    userId: uuid()
      .notNull()
      .references(() => users.id),
    type: text().notNull(),
    title: text().notNull(),
    body: text(),
    payload: jsonb().$type<Record<string, unknown>>(),
    channel: text().notNull().default('in_app'),
    readAt: tstz(),
    createdAt: tstz().defaultNow().notNull(),
  },
  (t) => [
    check('notifications_channel_check', sql`${t.channel} in ('in_app', 'email')`),
    index('notifications_user_unread_idx').on(t.tenantId, t.userId, t.readAt),
  ],
);

/**
 * Preferência de e-mail por pessoa e categoria (fase 13, entrega 6), para servidores
 * (`user_id`) e para a contratada (`portal_account_id`, chave estrangeira na migração). Sem
 * linha, o e-mail vale; a chave do órgão `contratos.alertas.email` desligada vence tudo.
 */
export const notificationPreferences = core.table(
  'notification_preferences',
  {
    id: pk(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    userId: uuid().references(() => users.id),
    portalAccountId: uuid(),
    category: text().notNull(),
    email: boolean().notNull(),
    updatedAt: tstz().defaultNow().notNull(),
  },
  (t) => [
    check(
      'notification_preferences_owner_check',
      sql`(${t.userId} is null) <> (${t.portalAccountId} is null)`,
    ),
    check('notification_preferences_category_check', sql`${t.category} ~ '^[a-z_]{2,40}$'`),
    uniqueIndex('notification_preferences_user_key')
      .on(t.tenantId, t.userId, t.category)
      .where(sql`${t.userId} is not null`),
    uniqueIndex('notification_preferences_account_key')
      .on(t.tenantId, t.portalAccountId, t.category)
      .where(sql`${t.portalAccountId} is not null`),
  ],
);

/** Metadados de objetos no S3. O conteúdo fica no bucket; aqui ficam hash e situação. */
export const files = core.table(
  'files',
  {
    id: pk(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    bucket: text().notNull(),
    objectKey: text().notNull(),
    originalName: text().notNull(),
    mimeType: text().notNull(),
    sizeBytes: bigint({ mode: 'number' }).notNull(),
    sha256: text(),
    status: text().notNull().default('pending'),
    ...auditColumns,
    deletedAt: tstz(),
  },
  (t) => [
    unique('files_tenant_id_id_key').on(t.tenantId, t.id),
    unique('files_object_key').on(t.bucket, t.objectKey),
    check('files_status_check', sql`${t.status} in ('pending', 'stored', 'rejected')`),
    check('files_sha256_format', sql`${t.sha256} is null or ${t.sha256} ~ '^[0-9a-f]{64}$'`),
    check('files_size_positive', sql`${t.sizeBytes} >= 0`),
  ],
);

/** Feature flags: globais (tenant_id nulo, catálogo de plataforma). */
export const featureFlags = core.table('feature_flags', {
  code: text().primaryKey(),
  description: text(),
  enabled: boolean().notNull().default(false),
  updatedAt: tstz().defaultNow().notNull(),
});

/** Sobreposição de feature flag por cliente. */
export const tenantFeatureFlags = core.table(
  'tenant_feature_flags',
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    flagCode: text()
      .notNull()
      .references(() => featureFlags.code),
    enabled: boolean().notNull(),
    ...auditColumns,
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.flagCode] })],
);

/** Parâmetros do cliente, inclusive regras legais que variam por ente (CONFLICTS.md J1). */
export const tenantSettings = core.table(
  'tenant_settings',
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    key: text().notNull(),
    value: jsonb().notNull(),
    requiresLocalValidation: boolean().notNull().default(false),
    ...auditColumns,
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.key] }),
    check('tenant_settings_key_format', sql`${t.key} ~ '^[a-z0-9_]+(\\.[a-z0-9_]+)*$'`),
  ],
);

/**
 * Trilha de auditoria: somente inserção (sem UPDATE/DELETE para a aplicação, por
 * permissão e por trigger). A cadeia de hashes é preenchida na Etapa D.
 */
export const auditLogs = core.table(
  'audit_logs',
  {
    id: pk(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    sequence: bigint({ mode: 'number' }).notNull(),
    occurredAt: tstz().defaultNow().notNull(),
    actorUserId: uuid(),
    actorType: text().notNull(),
    action: text().notNull(),
    entityType: text().notNull(),
    entityId: uuid(),
    beforeData: jsonb(),
    afterData: jsonb(),
    reason: text(),
    ip: inet(),
    userAgent: text(),
    correlationId: text(),
    prevHash: bytea(),
    hash: bytea(),
  },
  (t) => [
    unique('audit_logs_tenant_sequence_key').on(t.tenantId, t.sequence),
    check(
      'audit_logs_actor_type_check',
      sql`${t.actorType} in ('user', 'support', 'system', 'platform', 'external')`,
    ),
    index('audit_logs_entity_idx').on(t.tenantId, t.entityType, t.entityId),
    index('audit_logs_occurred_idx').on(t.tenantId, t.occurredAt),
  ],
);

/** Logs de acesso (login, logout, falhas, acesso de suporte). tenant_id pode ser nulo antes da escolha do cliente. */
export const accessLogs = core.table(
  'access_logs',
  {
    id: pk(),
    tenantId: uuid().references(() => tenants.id),
    userId: uuid(),
    /** Conta externa do Portal do Contratado (fase 13); `userId` fica nulo. */
    portalAccountId: uuid(),
    event: text().notNull(),
    ip: inet(),
    userAgent: text(),
    correlationId: text(),
    /** Rota e recurso de um acesso negado (sem conteúdo da requisição). */
    details: jsonb(),
    occurredAt: tstz().defaultNow().notNull(),
  },
  (t) => [
    check(
      'access_logs_event_check',
      sql`${t.event} in ('login', 'logout', 'login_failed', 'token_refresh', 'support_access', 'tenant_selected', 'access_denied')`,
    ),
    index('access_logs_tenant_occurred_idx').on(t.tenantId, t.occurredAt),
  ],
);

/** Eventos de integração gravados na mesma transação do fato de negócio (INTEGRATIONS.md). */
export const outboxEvents = core.table(
  'outbox_events',
  {
    id: pk(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    eventType: text().notNull(),
    eventVersion: integer().notNull().default(1),
    payload: jsonb().notNull(),
    correlationId: text(),
    actorUserId: uuid(),
    status: text().notNull().default('pending'),
    attempts: integer().notNull().default(0),
    lastError: text(),
    occurredAt: tstz().defaultNow().notNull(),
    publishedAt: tstz(),
  },
  (t) => [
    check('outbox_events_status_check', sql`${t.status} in ('pending', 'published', 'failed')`),
    check('outbox_events_type_format', sql`${t.eventType} ~ '^[a-z]+\\.[a-z_]+\\.[a-z_]+$'`),
    index('outbox_events_pending_idx').on(t.status, t.occurredAt),
  ],
);

/** Equipe NexMind (Painel de plataforma). Separada dos usuários dos clientes. */
export const platformUsers = core.table(
  'platform_users',
  {
    id: pk(),
    keycloakSubject: text().notNull(),
    email: text().notNull(),
    fullName: text().notNull(),
    role: text().notNull(),
    isActive: boolean().notNull().default(true),
    deactivatedAt: tstz(),
    createdAt: tstz().defaultNow().notNull(),
    updatedAt: tstz().defaultNow().notNull(),
    createdBy: uuid(),
    updatedBy: uuid(),
  },
  (t) => [
    unique('platform_users_keycloak_subject_key').on(t.keycloakSubject),
    unique('platform_users_email_key').on(t.email),
    check(
      'platform_users_role_check',
      sql`${t.role} in ('platform_superadmin', 'platform_operations', 'platform_commercial', 'platform_support')`,
    ),
  ],
);

/**
 * Trilha da equipe NexMind (fase 14): uma cadeia de hashes única para a plataforma, só de
 * inserção. Ações sobre um órgão também entram na trilha do órgão (`actor_type = 'platform'`).
 * Gravada só pela função `core.platform_audit_record`.
 */
export const platformAuditLogs = core.table(
  'platform_audit_logs',
  {
    id: pk(),
    sequence: bigint({ mode: 'number' }).notNull(),
    occurredAt: tstz().defaultNow().notNull(),
    platformUserId: uuid().references(() => platformUsers.id),
    tenantId: uuid().references(() => tenants.id),
    action: text().notNull(),
    entityType: text().notNull(),
    entityId: text(),
    beforeData: jsonb(),
    afterData: jsonb(),
    reason: text(),
    ip: inet(),
    userAgent: text(),
    correlationId: text(),
    prevHash: bytea(),
    hash: bytea(),
  },
  (t) => [
    unique('platform_audit_logs_sequence_key').on(t.sequence),
    index('platform_audit_logs_tenant_idx').on(t.tenantId, t.occurredAt),
    index('platform_audit_logs_entity_idx').on(t.entityType, t.entityId),
  ],
);

/** Acesso de suporte a um cliente: motivo, prazo e aprovação obrigatórios. */
/**
 * Acesso excepcional de suporte (fase 14, entrega 5): o suporte NexMind pede, o administrador do
 * órgão aprova ou recusa, e o acesso aprovado é só leitura, por até 4 horas, com registro em
 * `access_logs`. Revogável pelos dois lados.
 */
export const supportAccessGrants = core.table(
  'support_access_grants',
  {
    id: pk(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    platformUserId: uuid()
      .notNull()
      .references(() => platformUsers.id),
    reason: text().notNull(),
    status: text().notNull().default('pending'),
    durationMinutes: integer().notNull().default(60),
    /** Pedido: janela provisória; aprovado: começa na aprovação e dura `duration_minutes`. */
    startsAt: tstz().notNull(),
    expiresAt: tstz().notNull(),
    decidedBy: uuid().references(() => users.id),
    decidedAt: tstz(),
    decisionNote: text(),
    revokedAt: tstz(),
    revokedByKind: text(),
    revokedBy: uuid(),
    createdAt: tstz().defaultNow().notNull(),
  },
  (t) => [
    check('support_access_grants_window', sql`${t.expiresAt} > ${t.startsAt}`),
    check('support_access_grants_reason', sql`length(trim(${t.reason})) >= 10`),
    check(
      'support_access_grants_status_check',
      sql`${t.status} in ('pending', 'approved', 'denied', 'revoked')`,
    ),
    check('support_access_grants_duration_check', sql`${t.durationMinutes} between 15 and 240`),
    check(
      'support_access_grants_revoked_check',
      sql`(${t.status} = 'revoked') = (${t.revokedAt} is not null)
        and (${t.revokedByKind} is null or ${t.revokedByKind} in ('tenant', 'platform'))`,
    ),
    index('support_access_grants_tenant_idx').on(t.tenantId, t.createdAt),
  ],
);

/**
 * Configurações globais do Painel NexMind (fase 14). Por ora só o aviso de manutenção, que o app
 * do órgão mostra a todos. Segredos, SMTP e marca continuam em variáveis de ambiente.
 */
export const platformSettings = core.table(
  'platform_settings',
  {
    key: text().primaryKey(),
    value: jsonb().notNull(),
    updatedAt: tstz().defaultNow().notNull(),
    updatedBy: uuid(),
  },
  (t) => [check('platform_settings_key_check', sql`${t.key} in ('maintenance_notice')`)],
);
