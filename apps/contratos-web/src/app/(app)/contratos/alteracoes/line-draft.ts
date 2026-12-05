import type { ChangeLineNature } from '@nexmind/contracts';

/** Linha do editor de alterações (texto como digitado; a ação converte para a API). */
export interface LineDraft {
  nature: ChangeLineNature;
  direction: string;
  contractItemId: string;
  newItemDescription: string;
  newItemUnit: string;
  quantityDelta: string;
  unitPriceAfter: string;
  termEndsAfter: string;
  clauseReference: string;
  textBefore: string;
  textAfter: string;
  description: string;
  effectsOn: string;
  requestedAmount: string;
  cadastralField: string;
  commitmentId: string;
}

export const emptyLine = (nature: ChangeLineNature = 'quantitativa'): LineDraft => ({
  nature,
  direction: nature === 'quantitativa' ? 'acrescimo' : '',
  contractItemId: '',
  newItemDescription: '',
  newItemUnit: '',
  quantityDelta: '',
  unitPriceAfter: '',
  termEndsAfter: '',
  clauseReference: '',
  textBefore: '',
  textAfter: '',
  description: '',
  effectsOn: '',
  requestedAmount: '',
  cadastralField: '',
  commitmentId: '',
});

/** Nature padrão da primeira linha conforme a trilha do tipo escolhido. */
export const NATURE_FOR_TRACK: Record<string, ChangeLineNature> = {
  reajuste: 'preco',
  repactuacao: 'preco',
  reequilibrio: 'preco',
  apostilamento: 'cadastral',
  registro: 'cadastral',
};

/** Converte as linhas do pedido (API) para o editor. */
export const draftFromLine = (l: {
  nature: ChangeLineNature;
  direction: string | null;
  contractItem: { id: string } | null;
  newItemDescription: string | null;
  newItemUnit: string | null;
  quantityDelta: string | null;
  unitPriceAfter: string | null;
  termEndsAfter: string | null;
  clauseReference: string | null;
  textBefore: string | null;
  textAfter: string | null;
  description: string | null;
  effectsOn: string | null;
  requestedAmount: string | null;
  cadastralField?: string | null;
  commitment?: { id: string } | null;
}): LineDraft => {
  const br = (v: string | null) => (v ?? '').replace('-', '').replace('.', ',');
  return {
    nature: l.nature,
    direction: l.direction ?? '',
    contractItemId: l.contractItem?.id ?? '',
    newItemDescription: l.newItemDescription ?? '',
    newItemUnit: l.newItemUnit ?? '',
    quantityDelta: br(l.quantityDelta),
    unitPriceAfter: br(l.unitPriceAfter),
    termEndsAfter: l.termEndsAfter ?? '',
    clauseReference: l.clauseReference ?? '',
    textBefore: l.textBefore ?? '',
    textAfter: l.textAfter ?? '',
    description: l.description ?? '',
    effectsOn: l.effectsOn ?? '',
    requestedAmount: br(l.requestedAmount),
    cadastralField: l.cadastralField ?? '',
    commitmentId: l.commitment?.id ?? '',
  };
};
