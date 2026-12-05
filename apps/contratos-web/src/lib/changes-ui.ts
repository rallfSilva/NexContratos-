import { formatMoney } from './contracts-ui';
import {
  CADASTRAL_FIELDS,
  CHANGE_LINE_NATURES,
  type ChangeLine,
  type ChangeStatus,
  type InstrumentStatus,
} from '@nexmind/contracts';
import type { BadgeTone } from '@nexmind/ui';

export const CHANGE_STATUS_TONE: Record<ChangeStatus, BadgeTone> = {
  solicitada: 'info',
  em_instrucao: 'warn',
  aguardando_documentos: 'warn',
  aguardando_decisao: 'warn',
  deferida: 'ok',
  deferida_parcialmente: 'ok',
  indeferida: 'critical',
  em_formalizacao: 'info',
  formalizada: 'ok',
  encerrada: 'neutral',
  cancelada: 'neutral',
};

export const INSTRUMENT_STATUS_TONE: Record<InstrumentStatus, BadgeTone> = {
  rascunho: 'warn',
  formalizado: 'ok',
  cancelado: 'neutral',
};

export const CHANGE_REPORT_STATUS = {
  pendente: 'Em geração',
  emitido: 'Emitido',
  falhou: 'Falhou',
} as const;

export const CHANGE_REPORT_TONE = { pendente: 'info', emitido: 'ok', falhou: 'critical' } as const;

/** Grupos da central (os mesmos que a API aceita em `group`). */
export const CHANGE_GROUPS = {
  abertos: 'Em andamento',
  aguardando_decisao: 'Aguardando decisão',
  aguardando_formalizacao: 'Aguardando formalização',
  atrasados: 'Com etapa atrasada',
  concluidos: 'Concluídos',
} as const;
export type ChangeGroup = keyof typeof CHANGE_GROUPS;

/** Percentual com vírgula ("12,5%"); nulo vira travessão. */
export const formatPct = (v: string | null | undefined) =>
  v === null || v === undefined
    ? '—'
    : `${Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`;

export const changeLabel = (c: { number: number; year: number }) => `${c.number}/${c.year}`;

const qty = (v: string) =>
  Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 4, signDisplay: 'exceptZero' });
const price = (v: string) =>
  Number(v).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    maximumFractionDigits: 4,
  });

/** Resumo de uma alteração identificada ("Item 2. Feijão: +100 kg"). */
export function lineSummary(l: ChangeLine): string {
  const item = l.contractItem
    ? `Item ${l.contractItem.position}. ${l.contractItem.description}`
    : l.newItemDescription
      ? `Item novo: ${l.newItemDescription}`
      : null;
  const unit = l.contractItem?.unit ?? l.newItemUnit ?? '';
  switch (l.nature) {
    case 'quantitativa':
    case 'qualitativa':
      return [
        item ?? CHANGE_LINE_NATURES[l.nature],
        l.quantityDelta ? `${qty(l.quantityDelta)} ${unit}`.trim() : null,
        !l.contractItem && l.unitPriceAfter ? `a ${price(l.unitPriceAfter)}` : null,
      ]
        .filter(Boolean)
        .join(': ');
    case 'preco':
      return `${item ?? 'Item'}: ${l.contractItem ? `${price(l.contractItem.unitPrice)} → ` : ''}${l.unitPriceAfter ? price(l.unitPriceAfter) : '—'}`;
    case 'prazo':
      return `Vigência até ${l.termEndsAfter ? l.termEndsAfter.split('-').reverse().join('/') : '—'}`;
    case 'valor':
      return `${l.direction === 'supressao' ? 'Supressão' : 'Acréscimo'} de valor`;
    case 'clausula':
      return l.clauseReference
        ? `Alteração de cláusula (${l.clauseReference})`
        : 'Alteração de cláusula';
    case 'cadastral':
      if (l.cadastralField === 'empenho') {
        return l.commitment
          ? `Vinculação do empenho ${l.commitment.number}/${l.commitment.year}`
          : CADASTRAL_FIELDS.empenho;
      }
      if (l.cadastralField === 'razao_social' || l.cadastralField === 'nome_fantasia') {
        return `${CADASTRAL_FIELDS[l.cadastralField]}: ${l.textAfter ?? '—'}`;
      }
      return l.cadastralField ? CADASTRAL_FIELDS[l.cadastralField] : CHANGE_LINE_NATURES.cadastral;
    default:
      return CHANGE_LINE_NATURES[l.nature];
  }
}

/** Valor em reais; nulo (sem valor) vira travessão. */
export const money = (v: string | null | undefined) =>
  v === null || v === undefined ? '—' : formatMoney(v);
