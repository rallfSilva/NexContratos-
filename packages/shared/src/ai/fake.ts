import { createHash } from 'node:crypto';
import type { AiProviderError } from './types.js';
import {
  type AiEmbedResult,
  type AiEmbeddingKind,
  type AiEmbeddingProvider,
  type AiGenerateOptions,
  type AiGenerateRequest,
  type AiGenerateResult,
  type AiTextProvider,
  type AiTier,
  EMPTY_USAGE,
  estimateTokens,
  normalize,
} from './types.js';

export type FakeReply =
  | string
  | (Partial<Omit<AiGenerateResult, 'usage'>> & { usage?: Partial<AiGenerateResult['usage']> });

/** Roteiro: recebe o pedido e devolve a resposta (ou lança um erro do provedor). */
export type FakeScript = (req: AiGenerateRequest, call: number) => FakeReply | Promise<FakeReply>;

/**
 * Simulador determinístico do provedor de geração, para testes. Guarda cada pedido recebido (os
 * testes conferem o que foi enviado) e responde pelo roteiro. Nunca roda em produção: a
 * configuração recusa `AI_TEXT_PROVIDER=fake` com NODE_ENV=production.
 */
export class FakeTextProvider implements AiTextProvider {
  readonly name = 'simulador';
  readonly calls: AiGenerateRequest[] = [];
  private script: FakeScript;
  private failure: AiProviderError | null = null;

  constructor(script?: FakeScript) {
    this.script = script ?? ((req) => (req.jsonSchema ? '{}' : 'Resposta do simulador.'));
  }

  modelFor(tier: AiTier): string {
    return `simulador-${tier}`;
  }

  /** Troca o roteiro (e zera a falha programada). */
  respond(script: FakeScript): void {
    this.script = script;
    this.failure = null;
  }

  /** As próximas chamadas falham com este erro. */
  fail(error: AiProviderError | null): void {
    this.failure = error;
  }

  reset(): void {
    this.calls.length = 0;
    this.failure = null;
  }

  /** Todo o texto enviado ao provedor (instrução, mensagens e resultados de ferramenta). */
  sentText(): string {
    return this.calls
      .map((c) =>
        [
          c.system,
          ...c.messages.map((m) =>
            m.role === 'tool'
              ? m.results.map((r) => r.content).join('\n')
              : m.role === 'assistant'
                ? m.content
                : m.content,
          ),
        ].join('\n'),
      )
      .join('\n');
  }

  async generate(req: AiGenerateRequest, opts: AiGenerateOptions = {}): Promise<AiGenerateResult> {
    // cópia profunda: o chamador pode alterar a conversa depois
    this.calls.push(structuredClone(req));
    if (this.failure) throw this.failure;
    const reply = await this.script(req, this.calls.length);
    const r = typeof reply === 'string' ? { text: reply } : reply;
    const text = r.text ?? '';
    if (opts.onText && text) {
      for (const part of text.match(/.{1,24}/gs) ?? []) opts.onText(part);
    }
    const sent = req.system + JSON.stringify(req.messages);
    return {
      text,
      toolCalls: r.toolCalls ?? [],
      stop: r.stop ?? (r.toolCalls?.length ? 'ferramenta' : 'fim'),
      usage: {
        ...EMPTY_USAGE,
        inputTokens: estimateTokens(sent),
        outputTokens: estimateTokens(text),
        ...r.usage,
      },
      provider: this.name,
      model: r.model ?? this.modelFor(req.tier),
      raw: r.raw,
    };
  }
}

const WORD = /[\p{L}\p{N}]+/gu;

function stem(word: string): string {
  const w = word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  // radical grosseiro: o bastante para "contratos" e "contrato" caírem juntos no simulador
  return w.length > 5 ? w.slice(0, w.length - Math.min(3, w.length - 5)) : w;
}

/**
 * Simulador de embeddings: saco de palavras com hash em `dimensions` posições, normalizado.
 * Textos que compartilham palavras ficam próximos; serve para testar a busca sem provedor.
 */
export class FakeEmbeddingProvider implements AiEmbeddingProvider {
  readonly name = 'simulador';
  readonly model = 'simulador-embedding';
  readonly calls: { texts: string[]; kind: AiEmbeddingKind }[] = [];
  private failure: AiProviderError | null = null;

  constructor(readonly dimensions = 1536) {}

  fail(error: AiProviderError | null): void {
    this.failure = error;
  }

  vector(text: string): number[] {
    const v = new Array<number>(this.dimensions).fill(0);
    for (const m of text.matchAll(WORD)) {
      const s = stem(m[0]);
      if (s.length < 3) continue;
      const h = createHash('sha256').update(s).digest();
      v[h.readUInt32BE(0) % this.dimensions]! += 1;
    }
    return normalize(v);
  }

  async embed(texts: string[], kind: AiEmbeddingKind): Promise<AiEmbedResult> {
    this.calls.push({ texts: [...texts], kind });
    if (this.failure) throw this.failure;
    return {
      vectors: texts.map((t) => this.vector(t)),
      inputTokens: texts.reduce((n, t) => n + estimateTokens(t), 0),
      provider: this.name,
      model: this.model,
    };
  }
}
