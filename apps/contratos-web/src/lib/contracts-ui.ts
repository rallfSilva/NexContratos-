import type { BadgeTone } from '@nexmind/ui';
import type { ContractStatus } from '@nexmind/contracts';

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 4 });

/**
 * "1250000.00" → "R$ 1.250.000,00" (o valor chega como texto para não perder precisão). `null`
 * é o valor oculto para quem não tem a permissão de consultar valores.
 */
export const formatMoney = (value: string | null) =>
  value === null ? 'Sem acesso' : money.format(Number(value));
export const formatQuantity = (value: string) => number.format(Number(value));

/** "2026-12-31" → "31/12/2026", sem deslocar o dia pelo fuso. */
export function formatDay(iso: string | null | undefined): string {
  if (!iso) return '—';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export const CONTRACT_STATUS_TONE: Record<ContractStatus, BadgeTone> = {
  draft: 'neutral',
  active: 'ok',
  suspended: 'warn',
  closed: 'info',
  terminated: 'critical',
  cancelled: 'neutral',
};

/** Texto do prazo restante para contratos vigentes. */
export function endsLabel(daysToEnd: number): string {
  if (daysToEnd < 0) return `terminou há ${-daysToEnd} dia${daysToEnd === -1 ? '' : 's'}`;
  if (daysToEnd === 0) return 'termina hoje';
  return `faltam ${daysToEnd} dia${daysToEnd === 1 ? '' : 's'}`;
}
