import type { AiUsage } from './types.js';

/** Preço de um modelo, por milhão de tokens, na moeda da tabela (`core.ai_model_prices`). */
export interface AiPrice {
  inputPerMTok: number;
  outputPerMTok: number;
  cacheReadPerMTok: number;
  cacheWritePerMTok: number;
}

/** Custo de uma chamada na moeda do preço. Cada provedor cobra diferente: tudo vem da tabela. */
export function costOf(usage: AiUsage, price: AiPrice): number {
  return (
    (usage.inputTokens * price.inputPerMTok +
      usage.outputTokens * price.outputPerMTok +
      usage.cacheReadTokens * price.cacheReadPerMTok +
      usage.cacheWriteTokens * price.cacheWritePerMTok) /
    1_000_000
  );
}
