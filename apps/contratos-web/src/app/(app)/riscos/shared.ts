import type { BadgeTone } from '@nexmind/ui';

export const LEVEL_TONE: Record<string, BadgeTone> = {
  informativo: 'neutral',
  baixo: 'info',
  moderado: 'warn',
  alto: 'critical',
  critico: 'critical',
};

export const STATUS_TONE: Record<string, BadgeTone> = {
  aberto: 'warn',
  em_tratamento: 'info',
  resolvido: 'ok',
  descartado: 'neutral',
  encerrado_automaticamente: 'ok',
};
