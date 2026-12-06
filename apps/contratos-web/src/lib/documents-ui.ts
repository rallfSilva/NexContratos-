import type {
  DocumentLifecycleStatus,
  DocumentReviewStatus,
  DocumentValidity,
} from '@nexmind/contracts';
import type { BadgeTone } from '@nexmind/ui';

/** Cores das situações do índice documental (fase 10). */
export const VALIDITY_TONE: Record<DocumentValidity, BadgeTone> = {
  sem_validade: 'neutral',
  valido: 'ok',
  a_vencer: 'warn',
  vencido: 'critical',
};

export const REVIEW_TONE: Record<DocumentReviewStatus, BadgeTone> = {
  nao_submetido: 'neutral',
  pendente: 'info',
  em_analise: 'info',
  aprovado: 'ok',
  aprovado_ressalvas: 'warn',
  rejeitado: 'critical',
  complementacao: 'warn',
};

export const LIFECYCLE_TONE: Record<DocumentLifecycleStatus, BadgeTone> = {
  ativo: 'ok',
  arquivado: 'neutral',
  em_retencao: 'info',
  destinacao_proposta: 'warn',
};

export const formatBytes = (n: number) =>
  n < 1024
    ? `${n} B`
    : n < 1024 * 1024
      ? `${(n / 1024).toFixed(0)} KB`
      : `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;

export const DOC_READ = 'contracts:document:read';
export const DOC_MANAGE = 'contracts:document:manage';
export const DOC_ARCHIVE = 'contracts:document:archive';
export const DOC_RETENTION = 'contracts:document:retention';
export const DOC_PROCESS = 'contracts:document:process';
export const CALENDAR_MANAGE = 'core:holiday:manage';
