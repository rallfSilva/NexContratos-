import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, jsonb, text, unique, uuid } from 'drizzle-orm/pg-core';
import { auditColumns, core, pk, tstz } from './_columns.js';
import { tenants } from './tenancy.js';

/**
 * Núcleo de integrações (fase 11). Um conector é código (interface em `@nexmind/shared`); aqui
 * ficam a conexão de cada cliente com cada conector e o resultado dos testes de conexão. Hoje só
 * existe o conector PNCP; outros sistemas só entram quando houver API documentada, ambiente de
 * teste e autorização.
 */
export const INTEGRATION_CONNECTORS = ['pncp'] as const;
export const INTEGRATION_ENVIRONMENTS = ['treinamento', 'producao'] as const;
export const INTEGRATION_CONNECTION_STATUSES = [
  'nao_configurado',
  'pendente_credencial',
  'em_homologacao',
  'operacional',
  'atencao',
  'indisponivel',
  'credencial_invalida',
  'desativado',
] as const;

export const integrationConnections = core.table(
  'integration_connections',
  {
    id: pk(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    connector: text().notNull(),
    /** Ambiente em uso. Produção só depois da liberação pela NexMind (colunas production_*). */
    environment: text().notNull().default('treinamento'),
    status: text().notNull().default('nao_configurado'),
    active: boolean().notNull().default(true),
    /** Liberação de produção: feita pela equipe NexMind no Painel, nunca pelo órgão. */
    productionEnabledAt: tstz(),
    productionEnabledBy: text(),
    productionEvidence: text(),
    /** Exige que quem prepara não autorize o envio em produção (core.sod_rules). */
    segregateProduction: boolean().notNull().default(true),
    lastCheckAt: tstz(),
    lastCheckStatus: text(),
    lastSuccessAt: tstz(),
    lastFailureAt: tstz(),
    consecutiveFailures: integer().notNull().default(0),
    notes: text(),
    ...auditColumns,
  },
  (t) => [
    unique('integration_connections_tenant_id_id_key').on(t.tenantId, t.id),
    unique('integration_connections_connector_key').on(t.tenantId, t.connector),
    check(
      'integration_connections_connector_check',
      sql`${t.connector} in (${sql.raw(INTEGRATION_CONNECTORS.map((c) => `'${c}'`).join(', '))})`,
    ),
    check(
      'integration_connections_environment_check',
      sql`${t.environment} in ('treinamento', 'producao')`,
    ),
    check(
      'integration_connections_status_check',
      sql`${t.status} in (${sql.raw(INTEGRATION_CONNECTION_STATUSES.map((c) => `'${c}'`).join(', '))})`,
    ),
    check(
      'integration_connections_production_check',
      sql`${t.environment} = 'treinamento' or ${t.productionEnabledAt} is not null`,
    ),
  ],
);

/**
 * Teste de conexão em três níveis: (1) a API respondeu; (2) o login da plataforma funcionou;
 * (3) os CNPJs do órgão estão entre os entes autorizados do usuário da plataforma. Só o terceiro
 * libera publicação. O pedido é gravado pela API e o worker preenche o resultado.
 */
export const integrationHealthChecks = core.table(
  'integration_health_checks',
  {
    id: pk(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    connector: text().notNull(),
    environment: text().notNull(),
    status: text().notNull().default('pendente'),
    apiOk: boolean(),
    loginOk: boolean(),
    authorizedOk: boolean(),
    /** CNPJ → autorizado (true/false) no usuário da plataforma. */
    authorizedCnpjs: jsonb().$type<Record<string, boolean>>(),
    result: text(),
    message: text(),
    httpStatus: integer(),
    durationMs: integer(),
    requestedBy: uuid(),
    createdAt: tstz().defaultNow().notNull(),
    finishedAt: tstz(),
  },
  (t) => [
    unique('integration_health_checks_tenant_id_id_key').on(t.tenantId, t.id),
    check('integration_health_checks_status_check', sql`${t.status} in ('pendente', 'concluido')`),
    check(
      'integration_health_checks_result_check',
      sql`${t.result} is null or ${t.result} in ('ok', 'falha', 'pendente_credencial', 'credencial_invalida', 'nao_autorizado', 'indisponivel')`,
    ),
    check(
      'integration_health_checks_done_check',
      sql`(${t.status} = 'concluido') = (${t.result} is not null and ${t.finishedAt} is not null)`,
    ),
    index('integration_health_checks_recent_idx').on(t.tenantId, t.connector, t.createdAt),
  ],
);
