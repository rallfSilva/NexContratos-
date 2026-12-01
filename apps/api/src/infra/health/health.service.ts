import { Inject, Injectable } from '@nestjs/common';
import type { HealthCheck } from '@nexmind/contracts';
import type { Redis } from 'ioredis';
import type { Pool } from 'pg';
import { PG_POOL } from '../database/database.module';
import { REDIS } from '../redis/redis.module';

const CHECK_TIMEOUT_MS = 2000;
export const API_VERSION = process.env.npm_package_version ?? '0.0.0';

async function withTimeout(check: Promise<unknown>): Promise<'up' | 'down'> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), CHECK_TIMEOUT_MS);
  });
  try {
    await Promise.race([check, timeout]);
    return 'up';
  } catch {
    return 'down';
  } finally {
    clearTimeout(timer);
  }
}

@Injectable()
export class HealthService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async readiness(): Promise<HealthCheck> {
    const [postgres, redis] = await Promise.all([
      withTimeout(this.pool.query('SELECT 1')),
      withTimeout(this.pingRedis()),
    ]);
    const dependencies = { postgres, redis };
    const allUp = Object.values(dependencies).every((status) => status === 'up');
    return {
      status: allUp ? 'ok' : 'degraded',
      service: 'api',
      version: API_VERSION,
      timestamp: new Date().toISOString(),
      dependencies,
    };
  }

  private async pingRedis(): Promise<void> {
    if (this.redis.status === 'wait' || this.redis.status === 'end') await this.redis.connect();
    await this.redis.ping();
  }
}
