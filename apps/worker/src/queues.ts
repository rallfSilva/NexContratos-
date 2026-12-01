import type { JobsOptions } from 'bullmq';

/**
 * Filas da suíte. Os processadores reais entram na Etapa D (e-mail via Mailpit,
 * alertas, importações e publicação do outbox).
 */
export const QUEUES = {
  notifications: 'notifications',
  imports: 'imports',
  integrations: 'integrations',
  outbox: 'outbox',
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

/** Retentativas com backoff exponencial; falhas definitivas ficam retidas para análise (dead letter). */
export const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: { age: 24 * 3600, count: 1_000 },
  removeOnFail: false,
};
