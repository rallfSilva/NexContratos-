import 'server-only';
import { Redis } from 'ioredis';
import { config } from './config';

const globalForRedis = globalThis as unknown as { nexRedis?: Redis };

/** Conexão única por processo (reaproveitada no hot reload do desenvolvimento). */
export function redis(): Redis {
  globalForRedis.nexRedis ??= new Redis(config().redisUrl, {
    maxRetriesPerRequest: 2,
    connectionName: 'nexmind-contratos-web',
  });
  return globalForRedis.nexRedis;
}
