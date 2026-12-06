import {
  type AiEmbedResult,
  type AiEmbeddingKind,
  type AiEmbeddingProvider,
  type AiGenerateOptions,
  type AiGenerateRequest,
  type AiGenerateResult,
  AiProviderError,
  type AiTextProvider,
  estimateTokens,
} from '@nexmind/shared/ai';
import type { ReportQuery } from '../reports/finance.js';
import {
  type AiBlockReason,
  type AiFeature,
  type AiPriceRow,
  checkAiAccess,
  costBrl,
  currentPrice,
  recordAiRequest,
} from './access.js';

/** Abre uma transação no contexto do órgão e roda o trabalho com o executor de SQL. */
export type WithQuery = <T>(work: (q: ReportQuery) => Promise<T>) => Promise<T>;

export interface AiCallContext {
  feature: AiFeature;
  /** Nome curto da operação (conversa, indexacao, resumo...), para o relatório de uso. */
  operation: string;
  userId: string | null;
  /** Ids dos registros e fragmentos enviados nesta chamada. */
  sources?: Record<string, string[]>;
}

/** Pedido barrado antes de chegar ao provedor (configuração, termo, cota...). */
export class AiBlockedError extends Error {
  constructor(
    readonly reason: AiBlockReason,
    message: string,
  ) {
    super(message);
    this.name = 'AiBlockedError';
  }
}

/** Motivos que não viram linha de uso (não há órgão usando o serviço). */
const SILENT: AiBlockReason[] = ['modulo_inativo', 'nao_configurado'];

async function priceFor(
  withQ: WithQuery,
  provider: string,
  model: string,
  fallback: AiPriceRow,
): Promise<{ price: AiPriceRow; missing: boolean }> {
  const p = await withQ((q) => currentPrice(q, provider, model));
  return p ? { price: p, missing: false } : { price: fallback, missing: true };
}

async function guard(
  withQ: WithQuery,
  ctx: AiCallContext,
  provider: string | null,
  model: string | null,
  estimate: { inputTokens: number; outputTokens: number },
): Promise<AiPriceRow> {
  const check = await withQ((q) =>
    checkAiAccess(q, { feature: ctx.feature, userId: ctx.userId, provider, model, estimate }),
  );
  if (check.ok) return check.price;
  if (!SILENT.includes(check.reason)) {
    await withQ((q) =>
      recordAiRequest(q, {
        userId: ctx.userId,
        feature: ctx.feature,
        operation: ctx.operation,
        provider,
        model,
        status: 'bloqueado',
        errorKind: check.reason,
      }),
    );
  }
  throw new AiBlockedError(check.reason, check.message);
}

async function recordFailure(
  withQ: WithQuery,
  ctx: AiCallContext,
  provider: string,
  model: string,
  started: number,
  err: unknown,
): Promise<never> {
  const e =
    err instanceof AiProviderError
      ? err
      : new AiProviderError('falha inesperada na chamada de IA', 'indisponivel', true);
  await withQ((q) =>
    recordAiRequest(q, {
      userId: ctx.userId,
      feature: ctx.feature,
      operation: ctx.operation,
      provider,
      model,
      durationMs: Date.now() - started,
      status: 'erro',
      errorKind: e.kind,
      error: e.message,
      sources: ctx.sources,
    }),
  );
  throw e;
}

/**
 * Chamada de geração com tudo o que a fase exige: confere liberação e cota (com a estimativa
 * reservada), chama o provedor FORA de transação (a chamada pode levar minutos), e grava uso,
 * custo e fontes numa transação própria, também quando falha.
 */
export async function aiGenerate(
  withQ: WithQuery,
  provider: AiTextProvider | null,
  ctx: AiCallContext,
  req: AiGenerateRequest,
  opts?: AiGenerateOptions,
): Promise<{ result: AiGenerateResult; requestId: string; costBrl: number }> {
  const model = provider?.modelFor(req.tier) ?? null;
  const sent = req.system.length + JSON.stringify(req.messages).length;
  const estimate = {
    inputTokens: Math.ceil(sent / 4),
    outputTokens: req.maxTokens ?? 8_000,
  };
  const price = await guard(withQ, ctx, provider?.name ?? null, model, estimate);
  const started = Date.now();
  let result: AiGenerateResult;
  try {
    result = await provider!.generate(req, opts);
  } catch (err) {
    return recordFailure(withQ, ctx, provider!.name, model!, started, err);
  }
  const used =
    result.model === model
      ? { price, missing: false }
      : await priceFor(withQ, result.provider, result.model, price);
  const cost = costBrl(result.usage, used.price);
  const requestId = await withQ((q) =>
    recordAiRequest(q, {
      userId: ctx.userId,
      feature: ctx.feature,
      operation: ctx.operation,
      provider: result.provider,
      model: result.model,
      usage: result.usage,
      costBrl: cost,
      priceMissing: used.missing,
      durationMs: Date.now() - started,
      status: 'ok',
      errorKind: result.stop === 'recusa' ? 'recusa' : null,
      sources: ctx.sources,
    }),
  );
  return { result, requestId, costBrl: cost };
}

/** Embeddings com a mesma liberação, cota e registro. */
export async function aiEmbed(
  withQ: WithQuery,
  provider: AiEmbeddingProvider | null,
  ctx: AiCallContext,
  texts: string[],
  kind: AiEmbeddingKind,
): Promise<{ result: AiEmbedResult; requestId: string }> {
  const estimate = {
    inputTokens: texts.reduce((n, t) => n + estimateTokens(t), 0),
    outputTokens: 0,
  };
  const price = await guard(withQ, ctx, provider?.name ?? null, provider?.model ?? null, estimate);
  const started = Date.now();
  let result: AiEmbedResult;
  try {
    result = await provider!.embed(texts, kind);
  } catch (err) {
    return recordFailure(withQ, ctx, provider!.name, provider!.model, started, err);
  }
  const usage = { inputTokens: result.inputTokens, outputTokens: 0 };
  const requestId = await withQ((q) =>
    recordAiRequest(q, {
      userId: ctx.userId,
      feature: ctx.feature,
      operation: ctx.operation,
      provider: result.provider,
      model: result.model,
      usage,
      costBrl: costBrl(usage, price),
      durationMs: Date.now() - started,
      status: 'ok',
      sources: ctx.sources,
    }),
  );
  return { result, requestId };
}
