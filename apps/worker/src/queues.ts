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
  alerts: 'alerts',
  /** Verificação antivírus dos arquivos recebidos. */
  files: 'files',
  /** Geração dos relatórios em PDF da fiscalização. */
  reports: 'reports',
  /** Extração de texto, OCR opcional e campos por regra dos documentos (fase 10). */
  documents: 'documents',
  /** NexMind AI: indexação dos documentos para a busca por sentido (fase 12). */
  ai: 'ai',
  /** Volta dos relatórios agendados (fase 10). */
  reportSchedules: 'report-schedules',
} as const;

/** Agendador da volta dos relatórios agendados (um só, mesmo com várias réplicas). */
export const REPORT_SCHEDULES_SCHEDULER = 'contracts-report-schedules';

/** Agendador da rotina diária de alertas do NexContratos (um só, mesmo com várias réplicas). */
export const DAILY_ALERTS_SCHEDULER = 'contracts-daily-alerts';

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

/** Retentativas com backoff exponencial; falhas definitivas ficam retidas para análise (dead letter). */
export const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: { age: 24 * 3600, count: 1_000 },
  removeOnFail: false,
};
