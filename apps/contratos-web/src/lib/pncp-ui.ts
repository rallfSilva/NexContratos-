import type { BadgeTone } from '@nexmind/ui';
import type {
  PncpCheckResult,
  PncpConnectionStatus,
  PncpImportStatus,
  PncpOperationStatus,
} from '@nexmind/contracts';

export const CONNECTION_TONE: Record<PncpConnectionStatus, BadgeTone> = {
  nao_configurado: 'neutral',
  pendente_credencial: 'warn',
  em_homologacao: 'info',
  operacional: 'ok',
  atencao: 'warn',
  indisponivel: 'critical',
  credencial_invalida: 'critical',
  desativado: 'neutral',
};

export const CHECK_TONE: Record<PncpCheckResult, BadgeTone> = {
  ok: 'ok',
  falha: 'critical',
  pendente_credencial: 'warn',
  credencial_invalida: 'critical',
  nao_autorizado: 'warn',
  indisponivel: 'critical',
};

export const OPERATION_TONE: Record<PncpOperationStatus, BadgeTone> = {
  pendencias: 'warn',
  pronta: 'info',
  aguardando_autorizacao: 'info',
  autorizada: 'info',
  enviando: 'info',
  publicada: 'ok',
  rejeitada: 'critical',
  falha: 'critical',
  incerta: 'warn',
  cancelada: 'neutral',
};

export const IMPORT_TONE: Record<PncpImportStatus, BadgeTone> = {
  vinculado: 'ok',
  correspondente: 'info',
  novo: 'neutral',
  fora_do_cliente: 'warn',
};

/** Texto simples de sim/não/indefinido para os três níveis do teste de conexão. */
export const yesNo = (v: boolean | null) => (v === null ? '—' : v ? 'sim' : 'não');
