import type { PrItemStatus, PrRequestStatus, PrStatus, PrSupplierStatus } from '@nexmind/contracts';
import type { BadgeTone } from '@nexmind/ui';

export const PR_STATUS_TONE: Record<PrStatus, BadgeTone> = {
  rascunho: 'neutral',
  vigente: 'ok',
  suspensa: 'warn',
  encerrada: 'info',
  cancelada: 'critical',
};

export const PR_SUPPLIER_STATUS_TONE: Record<PrSupplierStatus, BadgeTone> = {
  ativo: 'ok',
  suspenso: 'warn',
  liberado: 'neutral',
  cancelado: 'critical',
};

export const PR_ITEM_STATUS_TONE: Record<PrItemStatus, BadgeTone> = {
  ativo: 'ok',
  suspenso: 'warn',
  cancelado: 'critical',
};

/** Rótulo do botão de cada mudança de situação da ata. */
export const PR_STATUS_ACTIONS: Record<PrStatus, string> = {
  rascunho: 'Voltar ao rascunho',
  vigente: 'Pôr em vigor',
  suspensa: 'Suspender',
  encerrada: 'Encerrar',
  cancelada: 'Cancelar',
};

/** Quantidade digitada ("1.250,5" ou "1250.5") → "1250.5". */
export function toQuantity(raw: string): string {
  const v = raw.trim().replace(/\s/g, '');
  return v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v;
}

/** Texto do prazo restante da ata vigente. */
export function prEndsLabel(days: number | null): string | null {
  if (days === null) return null;
  if (days < 0) return `terminou há ${-days} dia${days === -1 ? '' : 's'}`;
  if (days === 0) return 'termina hoje';
  return `faltam ${days} dia${days === 1 ? '' : 's'}`;
}

export const PR_REQUEST_STATUS_TONE: Record<PrRequestStatus, BadgeTone> = {
  rascunho: 'neutral',
  em_instrucao: 'info',
  aguardando_gerenciador: 'warn',
  aguardando_fornecedor: 'warn',
  aguardando_decisao: 'warn',
  autorizada: 'ok',
  recusada: 'critical',
  contratada: 'ok',
  expirada: 'neutral',
  cancelada: 'neutral',
  encerrada: 'info',
};

/** Data de hoje no fuso de Brasília (UTC−4 cobre Roraima e Amazonas), em "AAAA-MM-DD". */
export function todayLocal(): string {
  return new Date(Date.now() - 4 * 3600_000).toISOString().slice(0, 10);
}
