import type { ObligationStatus, PortalAccountStatus, RequestStatus } from '@nexmind/contracts';
import type { BadgeTone } from '@nexmind/ui';

export const ACCOUNT_TONE: Record<PortalAccountStatus, BadgeTone> = {
  invited: 'info',
  active: 'ok',
  suspended: 'warn',
  revoked: 'neutral',
};

export const OBLIGATION_TONE: Record<ObligationStatus, BadgeTone> = {
  pendente: 'neutral',
  em_andamento: 'info',
  aguardando_comprovacao: 'warn',
  em_analise: 'info',
  cumprida: 'ok',
  cumprida_parcialmente: 'warn',
  nao_cumprida: 'critical',
  em_esclarecimento: 'warn',
};

export const REQUEST_TONE: Record<RequestStatus, BadgeTone> = {
  aguardando_envio: 'warn',
  respondida: 'info',
  em_analise: 'info',
  atendida: 'ok',
  complementacao: 'warn',
  nao_atendida: 'critical',
  cancelada: 'neutral',
};

export const REVIEW_TONE: Record<string, BadgeTone> = {
  pendente: 'warn',
  em_analise: 'info',
  aprovado: 'ok',
  aprovado_ressalvas: 'ok',
  rejeitado: 'critical',
  complementacao: 'warn',
  nao_submetido: 'neutral',
};

/** Decisões possíveis para a solicitação na situação atual. */
export function requestDecisions(
  status: RequestStatus,
): ('em_analise' | 'atendida' | 'complementacao' | 'nao_atendida' | 'cancelada')[] {
  switch (status) {
    case 'respondida':
      return ['em_analise', 'atendida', 'complementacao', 'nao_atendida', 'cancelada'];
    case 'em_analise':
      return ['atendida', 'complementacao', 'nao_atendida', 'cancelada'];
    case 'aguardando_envio':
    case 'complementacao':
      return ['nao_atendida', 'cancelada'];
    default:
      return [];
  }
}
