import { sql } from 'drizzle-orm';
import { boolean, check, date, foreignKey, index, text, unique, uuid } from 'drizzle-orm/pg-core';
import { auditColumns, core, pk } from './_columns.js';
import { organizations, tenants } from './tenancy.js';

/**
 * Calendário institucional (fase 10). Os feriados nacionais fixos (Leis 662/1949, 6.802/1980 e
 * 14.759/2023) são calculados por `core.is_national_holiday`, sem linha no banco. Aqui o órgão
 * cadastra feriados estaduais e municipais, pontos facultativos (Carnaval, Corpus Christi, Sexta
 * da Paixão quando decretada) e dias sem expediente. `organization_id` restringe o dia a uma
 * entidade do cliente; nulo vale para todas.
 */
export const HOLIDAY_SCOPES = [
  'estadual',
  'municipal',
  'ponto_facultativo',
  'sem_expediente',
] as const;

export const holidays = core.table(
  'holidays',
  {
    id: pk(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    organizationId: uuid(),
    day: date({ mode: 'string' }).notNull(),
    name: text().notNull(),
    scope: text().notNull(),
    /** Ato que fixou o dia (lei, decreto, portaria). */
    legalBasis: text(),
    active: boolean().notNull().default(true),
    ...auditColumns,
  },
  (t) => [
    unique('holidays_tenant_id_id_key').on(t.tenantId, t.id),
    foreignKey({
      name: 'holidays_organization_fk',
      columns: [t.tenantId, t.organizationId],
      foreignColumns: [organizations.tenantId, organizations.id],
    }),
    check(
      'holidays_scope_check',
      sql`${t.scope} in (${sql.raw(HOLIDAY_SCOPES.map((s) => `'${s}'`).join(', '))})`,
    ),
    check('holidays_name_check', sql`length(btrim(${t.name})) between 2 and 120`),
    index('holidays_tenant_day_idx').on(t.tenantId, t.day),
  ],
);
