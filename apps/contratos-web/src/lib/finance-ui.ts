import type {
  CommitmentBalanceStatus,
  InvoiceFinancialStatus,
  InvoiceStatus,
} from '@nexmind/contracts';
import type { BadgeTone } from '@nexmind/ui';

export const COMMITMENT_STATUS_TONE: Record<CommitmentBalanceStatus, BadgeTone> = {
  ativo: 'ok',
  liquidado: 'info',
  anulado: 'neutral',
};

export const INVOICE_STATUS_TONE: Record<InvoiceStatus, BadgeTone> = {
  recebida: 'info',
  em_conferencia: 'warn',
  aguardando_atesto: 'warn',
  aguardando_correcao: 'critical',
  atestada: 'ok',
  rejeitada: 'critical',
  cancelada: 'neutral',
};

export const INVOICE_FINANCIAL_TONE: Record<InvoiceFinancialStatus, BadgeTone> = {
  sem_liquidacao: 'neutral',
  parcialmente_liquidada: 'warn',
  liquidada: 'info',
  parcialmente_paga: 'warn',
  paga: 'ok',
};

/** Valor digitado em reais ("1.250.000,50" ou "1250000.50") → "1250000.50". */
export function toDecimal(raw: string): string {
  const v = raw.replace(/\s|R\$/g, '');
  return v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v;
}

/** Avisos da API (não bloqueiam) seguem no redirecionamento para a tela mostrar. */
export function withWarnings(url: string, warnings: string[] | undefined): string {
  if (!warnings?.length) return url;
  const q = new URLSearchParams();
  for (const w of warnings.slice(0, 5)) q.append('aviso', w.slice(0, 300));
  return `${url}${url.includes('?') ? '&' : '?'}${q}`;
}

/** `?aviso=` pode vir uma ou várias vezes. */
export const warningList = (v: string | string[] | undefined): string[] =>
  v === undefined ? [] : Array.isArray(v) ? v : [v];

export const GLOSA_STATUS_TONE: Record<string, BadgeTone> = {
  proposta: 'info',
  em_analise: 'warn',
  efetivada: 'critical',
  indeferida: 'neutral',
  contestada: 'warn',
  mantida: 'critical',
  revertida: 'ok',
  cancelada: 'neutral',
};

/** Linhas de retenção vêm do editor como JSON; linhas sem valor ficam de fora. */
export function withholdingRows(raw: string) {
  try {
    const parsed: unknown = JSON.parse(raw || '[]');
    if (!Array.isArray(parsed)) return [];
    return (
      parsed as {
        withholdingTypeId: string;
        baseAmount: string;
        rate: string;
        amount: string;
        notes: string;
      }[]
    )
      .filter((w) => w.amount?.trim())
      .map((w) => ({
        withholdingTypeId: w.withholdingTypeId,
        baseAmount: toDecimal(w.baseAmount || '0'),
        rate: w.rate?.trim() ? toDecimal(w.rate) : null,
        amount: toDecimal(w.amount),
        notes: w.notes?.trim() || null,
      }));
  } catch {
    return [];
  }
}

export const SITUATION_TONE: Record<string, BadgeTone> = {
  regular: 'ok',
  empenho_insuficiente: 'critical',
  nota_parada: 'warn',
  pagamento_vencido: 'critical',
};
