import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { Pool } from 'pg';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';

export const PG_POOL = Symbol('PG_POOL');

/**
 * Pool de conexões PostgreSQL. A partir da Etapa B toda consulta institucional
 * passa por uma transação com SET LOCAL app.tenant_id (ver ADR-002).
 */
@Global()
@Module({
  providers: [
    {
      provide: PG_POOL,
      inject: [ENV],
      useFactory: (env: Env): Pool =>
        new Pool({ connectionString: env.DATABASE_URL, max: 10, application_name: 'nexmind-api' }),
    },
  ],
  exports: [PG_POOL],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}
