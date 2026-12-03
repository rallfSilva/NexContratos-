import { z } from 'zod';

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  SMTP_HOST: z.string().min(1).default('localhost'),
  SMTP_PORT: z.coerce.number().int().positive().default(1025),
  MAIL_FROM: z.string().min(3).default('NexMind <nao-responda@nexmind.local>'),
  WORKER_HEALTH_PORT: z.coerce.number().int().positive().default(3334),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(5),
  OUTBOX_POLL_MS: z.coerce.number().int().min(200).default(2_000),
  OUTBOX_BATCH_SIZE: z.coerce.number().int().min(1).max(500).default(50),
  OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
  /** Endereço do NexContratos usado nos links dos e-mails de alerta. */
  APP_URL: z.url({ protocol: /^https?$/ }).default('http://localhost:3000'),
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
