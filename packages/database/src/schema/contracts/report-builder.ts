import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { auditColumns, pk, tstz } from '../core/_columns.js';
import { memberships, users } from '../core/identity.js';
import { files } from '../core/platform.js';
import { tenants } from '../core/tenancy.js';
import { contracts } from './index.js';

/**
 * Construtor e agendamento de relatórios (fase 10, §11.4 e §11.5).
 *
 * Um modelo guarda só a definição (chaves de campos, filtros e valores, ou um relatório da
 * central com seus filtros): compartilhar o modelo não compartilha dados, e cada pessoa que o
 * roda vê o que pode. O agendamento gera o arquivo **com o alcance de cada destinatário** a cada
 * execução, e quem perdeu a permissão sai da lista com registro.
 */

const tenantId = () =>
  uuid()
    .notNull()
    .references(() => tenants.id);

const oneOf = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

export const REPORT_TEMPLATE_KINDS = ['construtor', 'central'] as const;
export const REPORT_SCHEDULE_FREQUENCIES = [
  'diario',
  'semanal',
  'mensal',
  'personalizado',
] as const;
export const REPORT_SCHEDULE_FORMATS = ['pdf', 'xlsx', 'csv'] as const;
export const REPORT_RUN_STATUSES = [
  'executando',
  'concluida',
  'concluida_falhas',
  'falhou',
] as const;
export const REPORT_DELIVERY_STATUSES = [
  'pendente',
  'entregue',
  'falhou',
  'sem_permissao',
] as const;

export const reportTemplates = contracts.table(
  'report_templates',
  {
    id: pk(),
    tenantId: tenantId(),
    name: text().notNull(),
    description: text(),
    kind: text().notNull(),
    /** Definição do construtor (`BuilderDefinition`) ou pedido da central. */
    definition: jsonb().notNull(),
    /** Visível a quem tem a permissão da central no órgão (só a definição, nunca os dados). */
    shared: boolean().notNull().default(false),
    ownerUserId: uuid().notNull(),
    archivedAt: tstz(),
    ...auditColumns,
  },
  (t) => [
    unique('report_templates_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'report_templates_owner_fk',
      columns: [t.ownerUserId],
      foreignColumns: [users.id],
    }),
    check('report_templates_kind_check', sql`${t.kind} in (${oneOf(REPORT_TEMPLATE_KINDS)})`),
    check('report_templates_name_check', sql`length(trim(${t.name})) between 3 and 200`),
    index('report_templates_owner_idx').on(t.tenantId, t.ownerUserId),
  ],
);

export const reportSchedules = contracts.table(
  'report_schedules',
  {
    id: pk(),
    tenantId: tenantId(),
    templateId: uuid().notNull(),
    name: text().notNull(),
    frequency: text().notNull(),
    /** Semanal: 0 (domingo) a 6. */
    weekday: integer(),
    /** Mensal: 1 a 28. */
    monthDay: integer(),
    /** Personalizado: a cada N dias. */
    intervalDays: integer(),
    /** Hora local (fuso do órgão) da execução. */
    hour: integer().notNull().default(7),
    format: text().notNull().default('pdf'),
    /** Destinatários: vínculos (pessoas do órgão). */
    recipientMembershipIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    /** Envia e-mail com link (só com SMTP com TLS e autenticação configurado). */
    emailLink: boolean().notNull().default(false),
    active: boolean().notNull().default(true),
    responsibleUserId: uuid().notNull(),
    lastRunAt: tstz(),
    nextRunAt: tstz(),
    lastStatus: text(),
    lastError: text(),
    ...auditColumns,
  },
  (t) => [
    unique('report_schedules_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'report_schedules_template_fk',
      columns: [t.tenantId, t.templateId],
      foreignColumns: [reportTemplates.tenantId, reportTemplates.id],
    }),
    foreignKey({
      name: 'report_schedules_responsible_fk',
      columns: [t.responsibleUserId],
      foreignColumns: [users.id],
    }),
    check(
      'report_schedules_frequency_check',
      sql`${t.frequency} in (${oneOf(REPORT_SCHEDULE_FREQUENCIES)})
        and (${t.frequency} <> 'semanal' or ${t.weekday} between 0 and 6)
        and (${t.frequency} <> 'mensal' or ${t.monthDay} between 1 and 28)
        and (${t.frequency} <> 'personalizado' or ${t.intervalDays} between 1 and 366)`,
    ),
    check('report_schedules_hour_check', sql`${t.hour} between 0 and 23`),
    check('report_schedules_format_check', sql`${t.format} in (${oneOf(REPORT_SCHEDULE_FORMATS)})`),
    check('report_schedules_name_check', sql`length(trim(${t.name})) between 3 and 200`),
    check(
      'report_schedules_recipients_check',
      sql`cardinality(${t.recipientMembershipIds}) between 1 and 100`,
    ),
    index('report_schedules_due_idx').on(t.active, t.nextRunAt),
  ],
);

export const reportScheduleRuns = contracts.table(
  'report_schedule_runs',
  {
    id: pk(),
    tenantId: tenantId(),
    scheduleId: uuid().notNull(),
    startedAt: tstz().defaultNow().notNull(),
    finishedAt: tstz(),
    status: text().notNull().default('executando'),
    error: text(),
    delivered: integer().notNull().default(0),
    failed: integer().notNull().default(0),
    removed: integer().notNull().default(0),
  },
  (t) => [
    unique('report_schedule_runs_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'report_schedule_runs_schedule_fk',
      columns: [t.tenantId, t.scheduleId],
      foreignColumns: [reportSchedules.tenantId, reportSchedules.id],
    }),
    check('report_schedule_runs_status_check', sql`${t.status} in (${oneOf(REPORT_RUN_STATUSES)})`),
    index('report_schedule_runs_schedule_idx').on(t.tenantId, t.scheduleId, t.startedAt),
  ],
);

export const reportDeliveries = contracts.table(
  'report_deliveries',
  {
    id: pk(),
    tenantId: tenantId(),
    runId: uuid().notNull(),
    scheduleId: uuid().notNull(),
    membershipId: uuid().notNull(),
    userId: uuid().notNull(),
    status: text().notNull().default('pendente'),
    reason: text(),
    fileId: uuid(),
    rows: integer(),
    emailed: boolean().notNull().default(false),
    /** Código de verificação do PDF entregue (conferido na central, como as emissões). */
    verificationCode: text(),
    createdAt: tstz().defaultNow().notNull(),
    deliveredAt: tstz(),
  },
  (t) => [
    unique('report_deliveries_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'report_deliveries_run_fk',
      columns: [t.tenantId, t.runId],
      foreignColumns: [reportScheduleRuns.tenantId, reportScheduleRuns.id],
    }),
    foreignKey({
      name: 'report_deliveries_membership_fk',
      columns: [t.tenantId, t.membershipId],
      foreignColumns: [memberships.tenantId, memberships.id],
    }),
    foreignKey({
      name: 'report_deliveries_file_fk',
      columns: [t.tenantId, t.fileId],
      foreignColumns: [files.tenantId, files.id],
    }),
    check(
      'report_deliveries_status_check',
      sql`${t.status} in (${oneOf(REPORT_DELIVERY_STATUSES)})`,
    ),
    check(
      'report_deliveries_file_check',
      sql`(${t.status} = 'entregue') = (${t.fileId} is not null)`,
    ),
    unique('report_deliveries_verification_code_key').on(t.verificationCode),
    index('report_deliveries_user_idx').on(t.tenantId, t.userId, t.createdAt),
  ],
);
