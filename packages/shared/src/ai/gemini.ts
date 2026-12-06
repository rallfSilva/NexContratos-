import { HttpClient, HttpFailure, type FetchLike } from '../integrations/http.js';
import {
  type AiEmbedResult,
  type AiEmbeddingKind,
  type AiEmbeddingProvider,
  AiProviderError,
  estimateTokens,
  normalize,
} from './types.js';

export const GEMINI_HOST = 'generativelanguage.googleapis.com';
export const GEMINI_DEFAULT_EMBEDDING_MODEL = 'gemini-embedding-001';
/** Até 100 textos por pedido em lote. */
const BATCH = 100;

export interface GeminiEmbeddingOptions {
  apiKey: string;
  model?: string;
  dimensions: number;
  timeoutMs?: number;
  fetch?: FetchLike;
}

/**
 * Embeddings do Google (API Gemini, nível pago: os dados não são usados para treino). Pede a
 * dimensão fixa da coluna do banco e normaliza o vetor (o modelo reduz a dimensão sem
 * normalizar). A API não devolve a contagem de tokens do lote: o custo usa a estimativa por
 * caracteres.
 */
export class GeminiEmbeddingProvider implements AiEmbeddingProvider {
  readonly name = 'google';
  readonly model: string;
  readonly dimensions: number;
  private readonly http: HttpClient;

  constructor(private readonly opts: GeminiEmbeddingOptions) {
    this.model = opts.model || GEMINI_DEFAULT_EMBEDDING_MODEL;
    this.dimensions = opts.dimensions;
    this.http = new HttpClient({
      allowedHosts: [GEMINI_HOST],
      timeoutMs: opts.timeoutMs ?? 60_000,
      fetch: opts.fetch,
    });
  }

  async embed(texts: string[], kind: AiEmbeddingKind): Promise<AiEmbedResult> {
    const vectors: number[][] = [];
    for (let i = 0; i < texts.length; i += BATCH) {
      vectors.push(...(await this.batch(texts.slice(i, i + BATCH), kind)));
    }
    return {
      vectors,
      inputTokens: texts.reduce((n, t) => n + estimateTokens(t), 0),
      provider: this.name,
      model: this.model,
    };
  }

  private async batch(texts: string[], kind: AiEmbeddingKind): Promise<number[][]> {
    const model = `models/${this.model}`;
    let res;
    try {
      res = await this.http.request({
        method: 'POST',
        url: `https://${GEMINI_HOST}/v1beta/${model}:batchEmbedContents`,
        headers: { 'x-goog-api-key': this.opts.apiKey },
        json: {
          requests: texts.map((text) => ({
            model,
            content: { parts: [{ text }] },
            taskType: kind === 'consulta' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT',
            outputDimensionality: this.dimensions,
          })),
        },
      });
    } catch (err) {
      const msg = err instanceof HttpFailure ? err.message : 'falha de rede';
      throw new AiProviderError(
        `provedor de embeddings indisponível: ${msg}`,
        'indisponivel',
        true,
      );
    }
    if (res.status === 429) {
      throw new AiProviderError('limite de uso do provedor de embeddings', 'limite_provedor', true);
    }
    if (res.status === 401 || res.status === 403) {
      throw new AiProviderError(
        'chave do provedor de embeddings recusada; confira a configuração da plataforma',
        'nao_configurado',
        false,
      );
    }
    if (res.status >= 500) {
      throw new AiProviderError(
        `provedor de embeddings indisponível (${res.status})`,
        'indisponivel',
        true,
      );
    }
    if (res.status !== 200) {
      throw new AiProviderError(
        `pedido de embeddings recusado (${res.status})`,
        'requisicao_invalida',
        false,
      );
    }
    const body = JSON.parse(res.text) as { embeddings?: { values?: number[] }[] };
    const out = (body.embeddings ?? []).map((e) => e.values ?? []);
    if (out.length !== texts.length || out.some((v) => v.length !== this.dimensions)) {
      throw new AiProviderError(
        'resposta de embeddings fora do formato esperado (quantidade ou dimensão)',
        'requisicao_invalida',
        false,
      );
    }
    return out.map(normalize);
  }
}
