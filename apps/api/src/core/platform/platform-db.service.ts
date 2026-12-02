import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import pg from 'pg';
import { ProblemException } from '../../common/problem/problem.exception';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';

/**
 * Conexão do Painel NexMind, com o papel `nexmind_platform`: vê clientes, assinaturas, módulos e
 * limites, mas NÃO tem permissão nas tabelas de negócio dos clientes (MULTI_TENANCY.md).
 */
@Injectable()
export class PlatformDb implements OnApplicationShutdown {
  private readonly pool: pg.Pool | null;

  constructor(@Inject(ENV) env: Env) {
    this.pool = env.DATABASE_PLATFORM_URL
      ? new pg.Pool({
          connectionString: env.DATABASE_PLATFORM_URL,
          max: 4,
          application_name: 'nexmind-api-platform',
        })
      : null;
  }

  async query<R extends pg.QueryResultRow>(text: string, values: unknown[] = []): Promise<R[]> {
    if (!this.pool) throw new ProblemException('unavailable');
    return (await this.pool.query<R>(text, values)).rows;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.pool?.end();
  }
}
