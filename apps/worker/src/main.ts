import { createServer } from 'node:http';
import { createDatabase } from '@nexmind/database';
import { Queue, UnrecoverableError, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { pino } from 'pino';
import { ZodError } from 'zod';
import { createMailer, sendEmail } from './email.js';
import { loadEnv } from './env.js';
import { type OutboxEvent, relayOutbox } from './outbox-relay.js';
import { DEFAULT_JOB_OPTIONS, QUEUES, type QueueName } from './queues.js';

const env = loadEnv();
const logger = pino({ level: env.LOG_LEVEL, base: { service: 'worker' } });

const redis = new Redis(env.REDIS_URL, {
  maxRetriesPerRequest: null,
  connectionName: 'nexmind-worker',
});
const { pool } = createDatabase({
  connectionString: env.DATABASE_URL,
  applicationName: 'nexmind-worker',
  max: 3,
});
const mailer = createMailer({ host: env.SMTP_HOST, port: env.SMTP_PORT });

const queues = {
  [QUEUES.notifications]: new Queue(QUEUES.notifications, {
    connection: redis,
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  }),
  [QUEUES.integrations]: new Queue(QUEUES.integrations, {
    connection: redis,
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  }),
} as Partial<Record<QueueName, Queue>>;

async function enqueue(queue: QueueName, event: OutboxEvent): Promise<void> {
  const target = queues[queue];
  if (!target) throw new Error(`fila sem consumidor: ${queue}`);
  await target.add(
    event.eventType,
    {
      tenantId: event.tenantId,
      payload: event.payload,
      correlationId: event.correlationId,
      actorUserId: event.actorUserId,
      occurredAt: event.occurredAt,
    },
    { jobId: event.id },
  );
}

const notificationsWorker = new Worker(
  QUEUES.notifications,
  async (job) => {
    const data = job.data as {
      tenantId: string;
      payload: unknown;
      correlationId: string | null;
    };
    if (job.name !== 'core.notification.email_requested') {
      throw new UnrecoverableError(`tipo de notificação desconhecido: ${job.name}`);
    }
    try {
      const { messageId } = await sendEmail(mailer, env.MAIL_FROM, data.payload, data);
      logger.info(
        { jobId: job.id, tenantId: data.tenantId, correlationId: data.correlationId, messageId },
        'e-mail enviado',
      );
    } catch (error) {
      // Payload inválido nunca passa a valer numa nova tentativa.
      if (error instanceof ZodError) throw new UnrecoverableError(error.message);
      throw error;
    }
  },
  { connection: redis, concurrency: env.WORKER_CONCURRENCY },
);

// Eventos de integração ainda sem consumidor real (PNCP e demais entram nas próximas fases).
const integrationsWorker = new Worker(
  QUEUES.integrations,
  async (job) => {
    logger.info({ jobId: job.id, type: job.name }, 'evento de integração recebido');
  },
  { connection: redis, concurrency: env.WORKER_CONCURRENCY },
);

for (const w of [notificationsWorker, integrationsWorker]) {
  w.on('failed', (job, err) =>
    logger.error({ jobId: job?.id, type: job?.name, err }, 'job falhou'),
  );
}

/** Publicador do outbox: consulta o lote pendente a cada ciclo; ocupado, repete sem esperar. */
let stopping = false;
let relayTimer: NodeJS.Timeout | undefined;
async function relayLoop(): Promise<void> {
  let next = env.OUTBOX_POLL_MS;
  try {
    const r = await relayOutbox(pool, enqueue, {
      batchSize: env.OUTBOX_BATCH_SIZE,
      maxAttempts: env.OUTBOX_MAX_ATTEMPTS,
    });
    if (r.claimed > 0) {
      logger.info(r, 'outbox publicado');
      if (r.claimed >= env.OUTBOX_BATCH_SIZE) next = 0;
    }
  } catch (err) {
    logger.error({ err }, 'falha ao publicar o outbox');
  }
  if (!stopping) relayTimer = setTimeout(() => void relayLoop(), next);
}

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
void relayLoop();

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, 'encerrando worker');
  stopping = true;
  if (relayTimer) clearTimeout(relayTimer);
  health.close();
  await Promise.all([notificationsWorker.close(), integrationsWorker.close()]);
  await Promise.all(Object.values(queues).map((q) => q?.close()));
  await pool.end();
  await redis.quit();
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
