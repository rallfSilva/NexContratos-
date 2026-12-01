import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema/index.js';

export type Database = NodePgDatabase<typeof schema>;
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export interface CreateDatabaseOptions {
  connectionString: string;
  applicationName?: string;
  max?: number;
}

/** Cria o pool e a instância Drizzle. Conecte sempre como nexmind_app na aplicação. */
export function createDatabase(options: CreateDatabaseOptions): { db: Database; pool: pg.Pool } {
  const pool = new pg.Pool({
    connectionString: options.connectionString,
    application_name: options.applicationName ?? 'nexmind',
    max: options.max ?? 10,
  });
  const db = drizzle(pool, { schema, casing: 'snake_case' });
  return { db, pool };
}

export interface TenantContext {
  tenantId: string;
  userId?: string | undefined;
  correlationId?: string | undefined;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Executa `work` numa transação com o contexto do cliente definido por
 * set_config(..., true) (equivalente a SET LOCAL). O contexto vale só para essa
 * transação e some no COMMIT/ROLLBACK, então não vaza para a próxima requisição
 * que reutilizar a conexão do pool (ADR-002).
 *
 * O tenantId deve vir da membership validada do usuário autenticado, nunca do
 * corpo da requisição.
 */
export async function withTenantContext<T>(
  db: Database,
  context: TenantContext,
  work: (tx: Transaction) => Promise<T>,
): Promise<T> {
  if (!UUID_PATTERN.test(context.tenantId))
    throw new Error('tenantId inválido para o contexto de RLS');
  if (context.userId !== undefined && !UUID_PATTERN.test(context.userId)) {
    throw new Error('userId inválido para o contexto de RLS');
  }

  return db.transaction(async (tx) => {
    await tx.execute(sql`
      select
        set_config('app.tenant_id', ${context.tenantId}, true),
        set_config('app.user_id', ${context.userId ?? ''}, true),
        set_config('app.correlation_id', ${context.correlationId ?? ''}, true)
    `);
    return work(tx);
  });
}
