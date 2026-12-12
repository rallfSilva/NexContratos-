import { createServer } from 'node:http';
import type { Readable } from 'node:stream';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { createDatabase } from '@nexmind/database';
import { Queue, UnrecoverableError, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { pino } from 'pino';
import { ZodError } from 'zod';
import { runDailyAlerts } from './alerts.js';
import { clamdScan, processFileScan } from './antivirus.js';
import { notifyCriticalOccurrence } from './inspection-alerts.js';
import { createMailer, createSecureMailer, sendEmail } from './email.js';
import { createInAppNotification } from './in-app.js';
import { loadEnv } from './env.js';
import { DEFAULT_EXTRACT_OPTIONS } from './documents/extract.js';
import { tesseractOcr } from './documents/ocr.js';
import { purgeAllAiConversations, runAiIndexJob } from './ai/index-documents.js';
import { createAiProviders } from '@nexmind/shared/ai';
import { FilePendingError, markProcessingFailed, processDocumentRun } from './documents/process.js';
import { markReportFailed, processReport } from './reports/process.js';
import { PdfRenderer, findChromium } from './reports/render.js';
import { runDueSchedules } from './reports/schedules.js';
import { type OutboxEvent, relayOutbox } from './outbox-relay.js';
import {
  PNCP_SCHEDULER,
  PNCP_TICK,
  type PncpJobData,
  type PncpJobDeps,
  createPncpClient,
  handlePncpJob,
  PNCP_RECONCILE,
  PNCP_RECONCILE_SCHEDULER,
} from './pncp/jobs.js';
import { type TransmitDeps, processOperation, reconcilePending } from './pncp/transmit.js';
import {
  DAILY_ALERTS_SCHEDULER,
  DEFAULT_JOB_OPTIONS,
  QUEUES,
  type QueueName,
  REPORT_SCHEDULES_SCHEDULER,
} from './queues.js';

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
  [QUEUES.files]: new Queue(QUEUES.files, {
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

interface NotificationJobData {
  tenantId: string;
  payload: unknown;
  correlationId: string | null;
  actorUserId: string | null;
}

/**
 * Confirma no sistema, para quem pediu, o resultado de um envio marcado com `confirm: true`.
 * Falha aqui só é registrada: o e-mail já saiu e não pode ser reenviado por causa disso.
 */
async function confirmToActor(data: NotificationJobData, type: string, title: string) {
  const payload = data.payload as { confirm?: unknown; to?: unknown } | null;
  if (!data.actorUserId || payload?.confirm !== true) return;
  const to = typeof payload.to === 'string' ? payload.to : 'o destinatário';
  try {
    await createInAppNotification(pool, {
      tenantId: data.tenantId,
      userId: data.actorUserId,
      type,
      title,
      body:
        type === 'sistema.email_teste_enviado'
          ? `A mensagem de teste foi entregue ao servidor de e-mail para ${to}.`
          : `Não foi possível enviar a mensagem de teste para ${to}. Verifique a configuração de e-mail.`,
      href: '/configuracoes',
    });
  } catch (err) {
    logger.error({ err, tenantId: data.tenantId }, 'falha ao gravar notificação interna');
  }
}

const notificationsWorker = new Worker(
  QUEUES.notifications,
  async (job) => {
    const data = job.data as NotificationJobData;
    if (job.name !== 'core.notification.email_requested') {
      throw new UnrecoverableError(`tipo de notificação desconhecido: ${job.name}`);
    }
    try {
      const { messageId } = await sendEmail(mailer, env.MAIL_FROM, data.payload, data);
      logger.info(
        { jobId: job.id, tenantId: data.tenantId, correlationId: data.correlationId, messageId },
        'e-mail enviado',
      );
      await confirmToActor(data, 'sistema.email_teste_enviado', 'Teste de e-mail enviado');
    } catch (error) {
      // Payload inválido nunca passa a valer numa nova tentativa.
      if (error instanceof ZodError) throw new UnrecoverableError(error.message);
      throw error;
    }
  },
  { connection: redis, concurrency: env.WORKER_CONCURRENCY },
);

// Integrações externas (fase 11): PNCP. A credencial da plataforma só existe aqui.
const pncpClient = createPncpClient(env);
const pncpTransmit = (): TransmitDeps => {
  if (!s3) throw new Error('armazenamento não configurado no worker');
  return {
    pool,
    client: pncpClient,
    getObject: async (bucket, key) => {
      const out = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      return Buffer.from(await out.Body!.transformToByteArray());
    },
  };
};
const pncpDeps: PncpJobDeps = {
  pool,
  client: pncpClient,
  logger,
  processOperation: (job) => processOperation(pncpTransmit(), job),
  reconcile: () => reconcilePending(pncpTransmit()),
};
const integrationsWorker = new Worker(
  QUEUES.integrations,
  async (job) => {
    const handled = await handlePncpJob(pncpDeps, job.name, job.data as PncpJobData);
    if (!handled)
      logger.info({ jobId: job.id, type: job.name }, 'evento de integração sem consumidor');
  },
  // Concorrência baixa: o PNCP não publica limite e o cliente já limita as chamadas por segundo.
  { connection: redis, concurrency: 2 },
);
if (env.PNCP_SCHEDULES_ENABLED) {
  void queues[QUEUES.integrations]!.upsertJobScheduler(
    PNCP_SCHEDULER,
    { pattern: '30 6 * * *', tz: env.ALERTS_TIMEZONE },
    { name: PNCP_TICK, data: { tenantId: '', payload: {} } },
  )
    .then(() =>
      queues[QUEUES.integrations]!.upsertJobScheduler(
        PNCP_RECONCILE_SCHEDULER,
        { pattern: '*/10 * * * *', tz: env.ALERTS_TIMEZONE },
        { name: PNCP_RECONCILE, data: { tenantId: '', payload: {} } },
      ),
    )
    .then(() => logger.info('tarefas periódicas do PNCP agendadas'))
    .catch((err: unknown) => logger.error({ err }, 'falha ao agendar as tarefas do PNCP'));
}

// Verificação antivírus dos arquivos recebidos (API com ANTIVIRUS_MODE=worker). Sem ClamAV ou
// armazenamento configurado, o job falha e é retentado; o arquivo segue pendente e sem download.
const s3 =
  env.S3_ENDPOINT && env.S3_ACCESS_KEY && env.S3_SECRET_KEY
    ? new S3Client({
        endpoint: env.S3_ENDPOINT,
        region: env.S3_REGION,
        forcePathStyle: true,
        credentials: { accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_KEY },
      })
    : null;
const filesWorker = new Worker(
  QUEUES.files,
  async (job) => {
    const data = job.data as { tenantId: string; payload: { fileId?: unknown } };
    const fileId = data.payload?.fileId;
    if (typeof fileId !== 'string') throw new UnrecoverableError('evento sem fileId');
    if (!s3 || !env.CLAMAV_HOST) {
      throw new Error('antivírus ou armazenamento não configurado no worker');
    }
    const clamav = {
      host: env.CLAMAV_HOST,
      port: env.CLAMAV_PORT,
      timeoutMs: env.CLAMAV_TIMEOUT_MS,
    };
    const result = await processFileScan(
      pool,
      {
        getObject: async (bucket, key) =>
          (await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }))).Body as Readable,
        deleteObject: async (bucket, key) => {
          await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
        },
        scan: (content) => clamdScan(clamav, content),
      },
      { tenantId: data.tenantId, fileId },
    );
    const log = result.outcome === 'rejected' ? logger.warn.bind(logger) : logger.info.bind(logger);
    log({ jobId: job.id, tenantId: data.tenantId, fileId, ...result }, 'arquivo verificado');
    return result;
  },
  { connection: redis, concurrency: 2 },
);

// Relatórios em PDF da fiscalização: HTML montado com os dados do órgão e impresso no Chromium.
// Sem Chromium ou armazenamento, o job falha e é retentado; esgotadas as tentativas, o relatório
// fica como "falhou" e quem pediu é avisado.
const chromiumPath = findChromium(env.CHROMIUM_PATH);
const renderer = chromiumPath ? new PdfRenderer(chromiumPath, env.REPORT_TIMEOUT_MS) : null;
queues[QUEUES.reports] = new Queue(QUEUES.reports, {
  connection: redis,
  defaultJobOptions: { ...DEFAULT_JOB_OPTIONS, attempts: 3 },
});
const reportsWorker = new Worker(
  QUEUES.reports,
  async (job) => {
    const data = job.data as { tenantId: string; payload: { reportId?: unknown } };
    const reportId = data.payload?.reportId;
    if (typeof reportId !== 'string') throw new UnrecoverableError('evento sem reportId');
    if (!s3) throw new Error('armazenamento não configurado no worker');
    if (!renderer) throw new Error('Chromium não encontrado no worker (CHROMIUM_PATH)');
    const result = await processReport(
      pool,
      {
        bucket: env.S3_BUCKET,
        getObject: async (bucket, key) => {
          const out = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
          return Buffer.from(await out.Body!.transformToByteArray());
        },
        putObject: async (bucket, key, body, contentType) => {
          await s3.send(
            new PutObjectCommand({
              Bucket: bucket,
              Key: key,
              Body: body,
              ContentType: contentType,
            }),
          );
        },
        render: (html, code) => renderer.render(html, code),
      },
      { tenantId: data.tenantId, reportId },
    );
    logger.info(
      { jobId: job.id, tenantId: data.tenantId, reportId, ...result },
      'relatório gerado',
    );
    return result;
  },
  { connection: redis, concurrency: 1 },
);
reportsWorker.on('failed', (job, err) => {
  if (!job) return;
  const final = err instanceof UnrecoverableError || job.attemptsMade >= (job.opts.attempts ?? 1);
  const data = job.data as { tenantId: string; payload: { reportId?: unknown } };
  if (!final || typeof data.payload?.reportId !== 'string') return;
  void markReportFailed(
    pool,
    { tenantId: data.tenantId, reportId: data.payload.reportId },
    err.message,
  ).catch((e: unknown) => logger.error({ err: e }, 'falha ao marcar relatório como falho'));
});

// Relatórios agendados: a cada volta, gera os vencidos com o alcance de cada destinatário. O
// e-mail (só o link) usa o transporte seguro; sem ele, o aviso fica só no sistema.
const secureMailer = createSecureMailer({
  host: env.SMTP_HOST,
  port: env.SMTP_PORT,
  user: env.SMTP_USER,
  pass: env.SMTP_PASS,
  tls: env.SMTP_TLS,
});
const schedulesQueue = new Queue(QUEUES.reportSchedules, {
  connection: redis,
  defaultJobOptions: { ...DEFAULT_JOB_OPTIONS, attempts: 1, removeOnFail: { count: 100 } },
});
queues[QUEUES.reportSchedules] = schedulesQueue;
const schedulesWorker = new Worker(
  QUEUES.reportSchedules,
  async (job) => {
    if (!s3) throw new Error('armazenamento não configurado no worker');
    const result = await runDueSchedules(pool, {
      bucket: env.S3_BUCKET,
      getObject: async (bucket, key) => {
        const out = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        return Buffer.from(await out.Body!.transformToByteArray());
      },
      putObject: async (bucket, key, body, contentType) => {
        await s3.send(
          new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }),
        );
      },
      render: renderer ? (html, code) => renderer.render(html, code) : null,
      email: secureMailer
        ? async (to, subject, text) => {
            await secureMailer.sendMail({ from: env.MAIL_FROM, to, subject, text });
          }
        : null,
      appUrl: env.APP_URL,
    });
    if (result.runs > 0 || result.failures.length > 0) {
      logger.info({ jobId: job.id, ...result }, 'relatórios agendados processados');
    }
    return result;
  },
  { connection: redis, concurrency: 1 },
);
if (env.REPORT_SCHEDULES_ENABLED) {
  void schedulesQueue
    .upsertJobScheduler(
      REPORT_SCHEDULES_SCHEDULER,
      { every: env.REPORT_SCHEDULES_EVERY_S * 1000 },
      { name: 'contracts.report_schedules.tick' },
    )
    .then(() =>
      logger.info(
        { everySeconds: env.REPORT_SCHEDULES_EVERY_S },
        'volta dos relatórios agendados ativa',
      ),
    )
    .catch((err: unknown) => logger.error({ err }, 'falha ao agendar os relatórios'));
}

// Processamento dos documentos do índice: texto (PDF, DOCX, XLSX), OCR opcional (OCR_MODE),
// campos por regra e conferência do SHA-256. Arquivo ainda na verificação antivírus faz o job
// esperar e tentar de novo; esgotadas as tentativas, o pedido fica como falha e pode ser refeito.
queues[QUEUES.documents] = new Queue(QUEUES.documents, {
  connection: redis,
  defaultJobOptions: {
    ...DEFAULT_JOB_OPTIONS,
    attempts: 8,
    backoff: { type: 'exponential', delay: 15_000 },
  },
});
const ocr =
  env.OCR_MODE === 'worker'
    ? tesseractOcr({ lang: env.OCR_LANG, timeoutMs: env.DOCUMENT_PROCESSING_TIMEOUT_MS })
    : null;
const documentsWorker = new Worker(
  QUEUES.documents,
  async (job) => {
    const data = job.data as { tenantId: string; payload: { runId?: unknown } };
    const runId = data.payload?.runId;
    if (typeof runId !== 'string') throw new UnrecoverableError('evento sem runId');
    if (!s3) throw new Error('armazenamento não configurado no worker');
    const result = await processDocumentRun(
      pool,
      {
        getObject: async (bucket, key) => {
          const out = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
          return Buffer.from(await out.Body!.transformToByteArray());
        },
        extract: {
          ...DEFAULT_EXTRACT_OPTIONS,
          maxPages: env.DOCUMENT_PROCESSING_MAX_PAGES,
          ocrMaxPages: env.OCR_MAX_PAGES,
          ocr,
        },
        maxBytes: env.DOCUMENT_PROCESSING_MAX_BYTES,
        timeoutMs: env.DOCUMENT_PROCESSING_TIMEOUT_MS,
      },
      { tenantId: data.tenantId, runId },
    );
    logger.info(
      { jobId: job.id, tenantId: data.tenantId, runId, ...result },
      'documento processado',
    );
    return result;
  },
  { connection: redis, concurrency: 1 },
);
documentsWorker.on('failed', (job, err) => {
  if (!job) return;
  const final = err instanceof UnrecoverableError || job.attemptsMade >= (job.opts.attempts ?? 1);
  const data = job.data as { tenantId: string; payload: { runId?: unknown } };
  if (!final || typeof data.payload?.runId !== 'string') return;
  const message =
    err instanceof FilePendingError
      ? 'o arquivo não saiu da verificação antivírus a tempo; peça o processamento de novo'
      : err.message;
  void markProcessingFailed(
    pool,
    { tenantId: data.tenantId, runId: data.payload.runId },
    message,
  ).catch((e: unknown) => logger.error({ err: e }, 'falha ao marcar processamento como falho'));
});

// NexMind AI: indexação dos documentos para a busca por sentido. Sem chave do provedor de
// embeddings, os fragmentos são gravados (busca por palavras) e o documento fica pendente.
const aiProviders = createAiProviders(env);
queues[QUEUES.ai] = new Queue(QUEUES.ai, {
  connection: redis,
  defaultJobOptions: {
    ...DEFAULT_JOB_OPTIONS,
    attempts: 6,
    backoff: { type: 'exponential', delay: 30_000 },
    priority: 10,
  },
});
const aiWorker = new Worker(
  QUEUES.ai,
  async (job) => {
    const data = job.data as { tenantId: string; payload: { documentId?: unknown } };
    if (typeof data.payload?.documentId !== 'string') {
      throw new UnrecoverableError('evento sem documentId');
    }
    const result = await runAiIndexJob(pool, aiProviders.embedding, data);
    logger.info(
      { jobId: job.id, tenantId: data.tenantId, documentId: data.payload.documentId, ...result },
      'documento indexado para a IA',
    );
    return result;
  },
  { connection: redis, concurrency: 2 },
);

// Rotina diária de alertas (vigência de contratos e certidões de fornecedores). O agendador do
// BullMQ é único por nome: várias réplicas do worker não geram execuções duplicadas, e a tabela
// contracts.alert_deliveries garante um aviso por marco e pessoa mesmo se a rotina repetir.
const alertsQueue = new Queue(QUEUES.alerts, {
  connection: redis,
  defaultJobOptions: { ...DEFAULT_JOB_OPTIONS, attempts: 3 },
});
queues[QUEUES.alerts] = alertsQueue;
const alertsWorker = new Worker(
  QUEUES.alerts,
  async (job) => {
    if (job.name === 'contracts.occurrence.critical_registered') {
      const data = job.data as {
        tenantId: string;
        payload: { occurrenceId?: unknown };
        actorUserId: string | null;
      };
      const occurrenceId = data.payload?.occurrenceId;
      if (typeof occurrenceId !== 'string') throw new UnrecoverableError('evento sem occurrenceId');
      const r = await notifyCriticalOccurrence(pool, {
        tenantId: data.tenantId,
        occurrenceId,
        actorUserId: data.actorUserId,
        appUrl: env.APP_URL,
      });
      logger.info(
        { jobId: job.id, tenantId: data.tenantId, occurrenceId, ...r },
        'ocorrência crítica avisada',
      );
      return r;
    }
    const result = await runDailyAlerts(pool, {
      appUrl: env.APP_URL,
      portalEmail: env.PORTAL_EMAIL_ENABLED,
      ...(env.PORTAL_APP_URL ? { portalUrl: env.PORTAL_APP_URL } : {}),
    });
    logger.info({ jobId: job.id, ...result }, 'alertas diários processados');
    // Painel NexMind: vigência da assinatura vencida sem aditivo vira "em regularização"
    // (não suspende o órgão; os avisos de 120/90/60/30 dias aparecem no painel).
    const { rows: expired } = await pool.query<{ n: number }>(
      'select core.subscriptions_mark_expired() as n',
    );
    logger.info(
      { jobId: job.id, subscriptions: expired[0]?.n ?? 0 },
      'vigências de assinatura conferidas',
    );
    // Retenção das conversas do NexMind AI (padrão 90 dias, configurável pelo órgão).
    const purge = await purgeAllAiConversations(pool);
    logger.info({ jobId: job.id, ...purge }, 'conversas do NexMind AI fora da retenção apagadas');
    if (result.failures.length > 0) {
      // Os órgãos que deram certo já gravaram os avisos; a nova tentativa só completa os demais.
      throw new Error(`alertas falharam em ${result.failures.length} órgão(s)`);
    }
    return result;
  },
  { connection: redis, concurrency: 1 },
);
if (env.ALERTS_ENABLED) {
  void alertsQueue
    .upsertJobScheduler(
      DAILY_ALERTS_SCHEDULER,
      { pattern: env.ALERTS_CRON, tz: env.ALERTS_TIMEZONE },
      { name: 'contracts.alerts.daily' },
    )
    .then(() =>
      logger.info(
        { cron: env.ALERTS_CRON, tz: env.ALERTS_TIMEZONE },
        'rotina diária de alertas agendada',
      ),
    )
    .catch((err: unknown) => logger.error({ err }, 'falha ao agendar a rotina de alertas'));
}

notificationsWorker.on('failed', (job, err) => {
  if (!job) return;
  const final = err instanceof UnrecoverableError || job.attemptsMade >= (job.opts.attempts ?? 1);
  if (final && job.name === 'core.notification.email_requested') {
    void confirmToActor(
      job.data as NotificationJobData,
      'sistema.email_teste_falhou',
      'Falha no teste de e-mail',
    );
  }
});

for (const w of [
  notificationsWorker,
  integrationsWorker,
  alertsWorker,
  filesWorker,
  reportsWorker,
  documentsWorker,
  aiWorker,
  schedulesWorker,
]) {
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
  await Promise.all([
    notificationsWorker.close(),
    integrationsWorker.close(),
    alertsWorker.close(),
    filesWorker.close(),
    reportsWorker.close(),
    documentsWorker.close(),
    aiWorker.close(),
    schedulesWorker.close(),
  ]);
  await renderer?.close();
  await Promise.all(Object.values(queues).map((q) => q?.close()));
  await pool.end();
  await redis.quit();
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
