import { createServer } from 'node:http';
import { Redis } from 'ioredis';
import { pino } from 'pino';
import { loadEnv } from './env.js';
import { QUEUES } from './queues.js';

const env = loadEnv();
const logger = pino({ level: env.LOG_LEVEL, base: { service: 'worker' } });

const redis = new Redis(env.REDIS_URL, {
  maxRetriesPerRequest: null,
  connectionName: 'nexmind-worker',
});

/** Health check HTTP usado pelo Docker Compose. */
const health = createServer((req, res) => {
  if (req.url !== '/health') {
    res.writeHead(404).end();
    return;
  }
  const ok = redis.status === 'ready';
  res.writeHead(ok ? 200 : 503, { 'content-type': 'application/json' });
  res.end(
    JSON.stringify({
      status: ok ? 'ok' : 'degraded',
      service: 'worker',
      redis: ok ? 'up' : 'down',
    }),
  );
});

redis.on('ready', () =>
  logger.info({ queues: Object.values(QUEUES) }, 'worker conectado ao Redis'),
);
redis.on('error', (err) => logger.error({ err }, 'erro de conexão com o Redis'));

health.listen(env.WORKER_HEALTH_PORT, '0.0.0.0', () =>
  logger.info({ port: env.WORKER_HEALTH_PORT }, 'health check do worker disponível em /health'),
);

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, 'encerrando worker');
  health.close();
  await redis.quit();
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
