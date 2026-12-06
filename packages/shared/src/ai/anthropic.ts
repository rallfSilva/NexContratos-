import Anthropic from '@anthropic-ai/sdk';
import {
  type AiGenerateOptions,
  type AiGenerateRequest,
  type AiGenerateResult,
  type AiMessage,
  AiProviderError,
  type AiStop,
  type AiTextProvider,
  type AiTier,
  type AiToolCall,
} from './types.js';

/** Modelos padrão por nível (substituíveis por variável de ambiente, sem mudar código). */
export const ANTHROPIC_DEFAULT_MODELS: Record<AiTier, string> = {
  rapido: 'claude-haiku-5-5',
  padrao: 'claude-sonnet-5-5',
  completo: 'claude-opus-5-5',
};

/** Esforço de raciocínio por nível: o rápido responde curto, o completo pensa mais. */
const EFFORT: Record<AiTier, 'low' | 'medium' | 'high'> = {
  rapido: 'low',
  padrao: 'medium',
  completo: 'high',
};

/** Recusa do modelo principal: o próprio provedor tenta outro modelo (não existe no Haiku). */
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
const supportsFallback = (model: string) => !model.includes('haiku');

export interface AnthropicOptions {
  apiKey: string;
  models?: Partial<Record<AiTier, string>>;
  timeoutMs?: number;
  /** Cliente pronto (testes). */
  client?: Anthropic;
}

type Block = Record<string, unknown> & { type: string };

function toApiMessages(messages: AiMessage[]): { role: 'user' | 'assistant'; content: unknown }[] {
  return messages.map((m) => {
    if (m.role === 'user') return { role: 'user', content: m.content };
    if (m.role === 'tool') {
      return {
        role: 'user',
        content: m.results.map((r) => ({
          type: 'tool_result',
          tool_use_id: r.callId,
          content: r.content,
          ...(r.isError ? { is_error: true } : {}),
        })),
      };
    }
    if (Array.isArray(m.raw)) return { role: 'assistant', content: m.raw };
    const blocks: Block[] = [];
    if (m.content) blocks.push({ type: 'text', text: m.content });
    for (const c of m.toolCalls ?? []) {
      blocks.push({ type: 'tool_use', id: c.id, name: c.name, input: c.input });
    }
    return { role: 'assistant', content: blocks };
  });
}

const STOP: Record<string, AiStop> = {
  end_turn: 'fim',
  stop_sequence: 'fim',
  pause_turn: 'fim',
  tool_use: 'ferramenta',
  max_tokens: 'limite',
  refusal: 'recusa',
};

function classify(err: unknown): AiProviderError {
  if (err instanceof AiProviderError) return err;
  if (err instanceof Anthropic.RateLimitError) {
    return new AiProviderError('limite de uso do provedor de IA atingido', 'limite_provedor', true);
  }
  if (
    err instanceof Anthropic.AuthenticationError ||
    err instanceof Anthropic.PermissionDeniedError
  ) {
    return new AiProviderError(
      'chave do provedor de IA recusada; confira a configuração da plataforma',
      'nao_configurado',
      false,
    );
  }
  if (err instanceof Anthropic.BadRequestError || err instanceof Anthropic.NotFoundError) {
    return new AiProviderError(
      `pedido recusado pelo provedor de IA (${err.status})`,
      'requisicao_invalida',
      false,
    );
  }
  if (err instanceof Anthropic.APIError) {
    return new AiProviderError(
      `provedor de IA indisponível (${err.status ?? 'sem resposta'})`,
      'indisponivel',
      true,
    );
  }
  return new AiProviderError('provedor de IA indisponível', 'indisponivel', true);
}

/**
 * Adaptador da Anthropic (Claude), pelo SDK oficial. Geração, conversa com ferramentas e saída
 * estruturada; instrução fixa com cache de prefixo; recusa tratada pelo modelo reserva do próprio
 * provedor. Não oferece embeddings: a busca por sentido usa outro provedor.
 */
export class AnthropicTextProvider implements AiTextProvider {
  readonly name = 'anthropic';
  private readonly client: Anthropic;
  private readonly models: Record<AiTier, string>;

  constructor(opts: AnthropicOptions) {
    this.client =
      opts.client ??
      new Anthropic({ apiKey: opts.apiKey, timeout: opts.timeoutMs ?? 120_000, maxRetries: 2 });
    this.models = { ...ANTHROPIC_DEFAULT_MODELS, ...stripEmpty(opts.models) };
  }

  modelFor(tier: AiTier): string {
    return this.models[tier];
  }

  async generate(req: AiGenerateRequest, opts: AiGenerateOptions = {}): Promise<AiGenerateResult> {
    const model = this.modelFor(req.tier);
    const fallback = supportsFallback(model);
    const params = {
      model,
      max_tokens: req.maxTokens ?? 8_000,
      system: [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }],
      messages: toApiMessages(req.messages),
      output_config: {
        effort: EFFORT[req.tier],
        ...(req.jsonSchema ? { format: { type: 'json_schema', schema: req.jsonSchema } } : {}),
      },
      ...(req.tools?.length
        ? {
            tools: req.tools.map((t) => ({
              name: t.name,
              description: t.description,
              input_schema: t.inputSchema,
            })),
            tool_choice: { type: 'auto' },
          }
        : {}),
      ...(fallback ? { betas: [FALLBACK_BETA], fallbacks: 'default' } : {}),
    };
    let message: { content: Block[]; stop_reason: string | null; model: string; usage: Usage };
    try {
      // os tipos do SDK não descrevem a soma das opções acima; o corpo segue a documentação.
      const body = params as unknown as Parameters<typeof this.client.beta.messages.stream>[0];
      if (opts.onText) {
        const stream = this.client.beta.messages.stream(body, { signal: opts.signal });
        stream.on('text', (delta: string) => opts.onText!(delta));
        message = (await stream.finalMessage()) as unknown as typeof message;
      } else {
        message = (await this.client.beta.messages.create(
          { ...body, stream: false } as Parameters<typeof this.client.beta.messages.create>[0],
          { signal: opts.signal },
        )) as unknown as typeof message;
      }
    } catch (err) {
      throw classify(err);
    }
    const toolCalls: AiToolCall[] = [];
    let text = '';
    for (const b of message.content) {
      if (b.type === 'text') text += String(b.text ?? '');
      else if (b.type === 'tool_use') {
        toolCalls.push({ id: String(b.id), name: String(b.name), input: b.input });
      }
    }
    return {
      text,
      toolCalls,
      stop: STOP[message.stop_reason ?? 'end_turn'] ?? 'fim',
      usage: {
        inputTokens: message.usage.input_tokens ?? 0,
        outputTokens: message.usage.output_tokens ?? 0,
        cacheReadTokens: message.usage.cache_read_input_tokens ?? 0,
        cacheWriteTokens: message.usage.cache_creation_input_tokens ?? 0,
      },
      provider: this.name,
      model: message.model ?? model,
      raw: message.content,
    };
  }
}

interface Usage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}

function stripEmpty<T extends object>(o: T | undefined): Partial<T> {
  const out: Partial<T> = {};
  for (const [k, v] of Object.entries(o ?? {})) if (v) (out as Record<string, unknown>)[k] = v;
  return out;
}
