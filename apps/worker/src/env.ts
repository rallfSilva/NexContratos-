import { z } from 'zod';

/** Variável vazia (repassada pelo Compose sem valor) conta como ausente. */
const optionalSecret = z.preprocess(
  (v) => (v === '' ? undefined : v),
  z.string().min(1).optional(),
);

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  SMTP_HOST: z.string().min(1).default('localhost'),
  SMTP_PORT: z.coerce.number().int().positive().default(1025),
  /**
   * Autenticação e TLS do SMTP. Os e-mails de relatório agendado (só o link) saem apenas com
   * SMTP_TLS diferente de "off" e usuário e senha definidos.
   */
  SMTP_USER: z.string().min(1).optional(),
  SMTP_PASS: z.string().min(1).optional(),
  SMTP_TLS: z.enum(['off', 'starttls', 'tls']).default('off'),
  MAIL_FROM: z.string().min(3).default('NexMind <nao-responda@nexmind.local>'),
  WORKER_HEALTH_PORT: z.coerce.number().int().positive().default(3334),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(5),
  OUTBOX_POLL_MS: z.coerce.number().int().min(200).default(2_000),
  OUTBOX_BATCH_SIZE: z.coerce.number().int().min(1).max(500).default(50),
  OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
  /** Endereço do NexContratos usado nos links dos e-mails de alerta. */
  APP_URL: z.url({ protocol: /^https?$/ }).default('http://localhost:3000'),
  /** Avisos por e-mail à contratada (fase 13, entrega 6). Desligado: os avisos ficam só no portal. */
  PORTAL_EMAIL_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  /** Endereço do portal para os links dos e-mails à contratada. */
  PORTAL_APP_URL: z.url({ protocol: /^https?$/ }).optional(),
  /** Horário da rotina diária de alertas (cron, 5 campos) e o fuso em que ele vale. */
  ALERTS_CRON: z
    .string()
    .regex(/^(\S+\s+){4}\S+$/, 'use cron de 5 campos (ex.: 0 7 * * *)')
    .default('0 7 * * *'),
  ALERTS_TIMEZONE: z.string().min(1).default('America/Sao_Paulo'),
  /** "false" desliga a rotina (ex.: réplicas extras do worker). */
  ALERTS_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  /** Armazenamento de arquivos (o mesmo da API), lido na verificação antivírus. */
  S3_ENDPOINT: z.url().optional(),
  S3_REGION: z.string().min(1).default('us-east-1'),
  S3_ACCESS_KEY: z.string().min(1).optional(),
  S3_SECRET_KEY: z.string().min(1).optional(),
  /** Bucket onde os relatórios em PDF são guardados (o mesmo da API). */
  S3_BUCKET: z.string().min(3).default('nexmind-files'),
  /** Chromium usado para gerar os PDFs; sem valor, procura nos caminhos de costume. */
  CHROMIUM_PATH: z.string().min(1).optional(),
  REPORT_TIMEOUT_MS: z.coerce.number().int().min(5_000).default(60_000),
  /** "false" desliga a volta dos relatórios agendados (ex.: réplicas extras do worker). */
  REPORT_SCHEDULES_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  /** Intervalo, em segundos, entre as voltas que procuram agendamentos vencidos. */
  REPORT_SCHEDULES_EVERY_S: z.coerce.number().int().min(30).max(3_600).default(300),
  /** Servidor clamd (ClamAV). Sem ele, arquivos pendentes ficam aguardando e o job falha. */
  CLAMAV_HOST: z.string().min(1).optional(),
  CLAMAV_PORT: z.coerce.number().int().positive().default(3310),
  CLAMAV_TIMEOUT_MS: z.coerce.number().int().min(1_000).default(60_000),
  /**
   * OCR das imagens e dos PDFs digitalizados (Tesseract). "off": só extrai o texto que o arquivo já
   * tem, e a tela informa que o OCR está desativado; "worker": roda o Tesseract neste worker.
   */
  OCR_MODE: z.enum(['off', 'worker']).default('off'),
  OCR_LANG: z
    .string()
    .regex(/^[a-z_+]+$/)
    .default('por'),
  /** Páginas passadas no OCR por arquivo. */
  OCR_MAX_PAGES: z.coerce.number().int().min(1).max(500).default(30),
  /** Limites por arquivo do processamento documental (tamanho, páginas com texto e tempo). */
  DOCUMENT_PROCESSING_MAX_BYTES: z.coerce
    .number()
    .int()
    .min(1_024)
    .default(50 * 1024 * 1024),
  DOCUMENT_PROCESSING_MAX_PAGES: z.coerce.number().int().min(1).max(5_000).default(300),
  DOCUMENT_PROCESSING_TIMEOUT_MS: z.coerce.number().int().min(5_000).default(180_000),
  /**
   * Credencial da plataforma no PNCP (fase 11), uma por ambiente. Só o worker a conhece; sem ela,
   * o teste de conexão e os envios ficam "pendente de credencial".
   */
  PNCP_TREINAMENTO_LOGIN: optionalSecret,
  PNCP_TREINAMENTO_PASSWORD: optionalSecret,
  PNCP_PRODUCAO_LOGIN: optionalSecret,
  PNCP_PRODUCAO_PASSWORD: optionalSecret,
  PNCP_TIMEOUT_MS: z.coerce.number().int().min(2_000).max(300_000).default(30_000),
  PNCP_RATE_PER_SECOND: z.coerce.number().min(0.1).max(20).default(2),
  /** "false" desliga as tarefas periódicas do PNCP (réplicas extras do worker). */
  PNCP_SCHEDULES_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  /**
   * NexMind AI (fase 12). Chave da PLATAFORMA, nunca no navegador nem em log. Sem provedor ou sem
   * chave, as funcionalidades aparecem como "serviço não configurado". "fake" (simulador) só fora
   * de produção.
   */
  AI_TEXT_PROVIDER: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['anthropic', 'fake']).optional(),
  ),
  ANTHROPIC_API_KEY: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional()),
  AI_MODEL_RAPIDO: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional()),
  AI_MODEL_PADRAO: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional()),
  AI_MODEL_COMPLETO: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional()),
  AI_EMBEDDING_PROVIDER: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['google', 'fake']).optional(),
  ),
  GEMINI_API_KEY: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional()),
  AI_EMBEDDING_MODEL: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional()),
  AI_TIMEOUT_MS: z.coerce.number().int().min(5_000).max(600_000).default(120_000),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Configuração inválida do worker:\n${issues}`);
  }
  return result.data;
}
