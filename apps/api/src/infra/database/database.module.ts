import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { createDatabase, type Database } from '@nexmind/database';
import type { Pool } from 'pg';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';

export const PG_POOL = Symbol('PG_POOL');
export const DB = Symbol('DB');

/**
 * Conexão PostgreSQL da aplicação (papel nexmind_app, sem BYPASSRLS). Toda consulta
 * institucional passa por `TenantDb`, que abre a transação com o contexto do órgão (ADR-002).
 */
@Global()
@Module({
  providers: [
    {
      provide: 'DB_HANDLE',
      inject: [ENV],
      useFactory: (env: Env) =>
        createDatabase({
          connectionString: env.DATABASE_URL,
          applicationName: 'nexmind-api',
          max: 10,
        }),
    },
    { provide: PG_POOL, inject: ['DB_HANDLE'], useFactory: (h: { pool: Pool }) => h.pool },
    { provide: DB, inject: ['DB_HANDLE'], useFactory: (h: { db: Database }) => h.db },
  ],
  exports: [PG_POOL, DB],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}
