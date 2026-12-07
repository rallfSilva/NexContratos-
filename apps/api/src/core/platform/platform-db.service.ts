import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import pg from 'pg';
import { ProblemException } from '../../common/problem/problem.exception';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';

export interface PlatformClient {
  query<R extends pg.QueryResultRow>(text: string, values?: unknown[]): Promise<R[]>;
}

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

  /** Executa `fn` numa transação do papel de plataforma (a mudança e a auditoria juntas). */
  async transaction<T>(fn: (client: PlatformClient) => Promise<T>): Promise<T> {
    if (!this.pool) throw new ProblemException('unavailable');
    const conn = await this.pool.connect();
    try {
      await conn.query('begin');
      const client: PlatformClient = {
        query: async <R extends pg.QueryResultRow>(text: string, values: unknown[] = []) =>
          (await conn.query<R>(text, values)).rows,
      };
      const result = await fn(client);
      await conn.query('commit');
      return result;
    } catch (err) {
      await conn.query('rollback').catch(() => undefined);
      throw err;
    } finally {
      conn.release();
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.pool?.end();
  }
}
