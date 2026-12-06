import Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import { AnthropicTextProvider } from './anthropic.js';
import { FakeEmbeddingProvider, FakeTextProvider } from './fake.js';
import { GeminiEmbeddingProvider } from './gemini.js';
import { costOf } from './pricing.js';
import { createAiProviders } from './registry.js';
import { AiProviderError } from './types.js';

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;
const fakeFetch = (handler: Handler) => {
  const calls: { url: string; init: RequestInit; body: Record<string, unknown> }[] = [];
  const fetch = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init, body: JSON.parse(String(init.body ?? '{}')) });
    return handler(url, init);
  };
  return { fetch, calls };
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'request-id': 'req_teste' },
  });

const anthropicWith = (handler: Handler) => {
  const f = fakeFetch(handler);
  const client = new Anthropic({ apiKey: 'chave-teste', fetch: f.fetch, maxRetries: 0 });
  return { provider: new AnthropicTextProvider({ apiKey: 'chave-teste', client }), calls: f.calls };
};

const message = (content: unknown[], stop = 'end_turn', model = 'claude-sonnet-5-5') => ({
  id: 'msg_1',
  type: 'message',
  role: 'assistant',
  model,
  content,
  stop_reason: stop,
  usage: {
    input_tokens: 1200,
    output_tokens: 80,
    cache_read_input_tokens: 1000,
    cache_creation_input_tokens: 0,
  },
});

describe('adaptador Anthropic', () => {
  it('monta o pedido: instrução com cache, ferramentas, esforço e modelo reserva', async () => {
    const { provider, calls } = anthropicWith(() =>
      json(
        message(
          [
            { type: 'text', text: 'Vou consultar.' },
            { type: 'tool_use', id: 'tu_1', name: 'contratos_vigencia', input: { dias: 90 } },
          ],
          'tool_use',
        ),
      ),
    );
    const r = await provider.generate({
      tier: 'padrao',
      system: 'Instrução fixa',
      messages: [{ role: 'user', content: 'Quais vencem em 90 dias?' }],
      tools: [
        {
          name: 'contratos_vigencia',
          description: 'Contratos por vigência',
          inputSchema: { type: 'object', properties: { dias: { type: 'integer' } } },
        },
      ],
    });
    const body = calls[0]!.body;
    expect(body.model).toBe('claude-sonnet-5-5');
    expect(body.system).toEqual([
      { type: 'text', text: 'Instrução fixa', cache_control: { type: 'ephemeral' } },
    ]);
    expect(body.output_config).toEqual({ effort: 'medium' });
    expect(body.fallbacks).toBe('default');
    expect(body.tool_choice).toEqual({ type: 'auto' });
    expect((body.tools as { name: string }[])[0]!.name).toBe('contratos_vigencia');
    expect(new Headers(calls[0]!.init.headers).get('anthropic-beta')).toContain(
      'server-side-fallback',
    );
    expect(r.stop).toBe('ferramenta');
    expect(r.toolCalls).toEqual([{ id: 'tu_1', name: 'contratos_vigencia', input: { dias: 90 } }]);
    expect(r.usage).toEqual({
      inputTokens: 1200,
      outputTokens: 80,
      cacheReadTokens: 1000,
      cacheWriteTokens: 0,
    });
    expect(Array.isArray(r.raw)).toBe(true);
  });

  it('devolve os blocos originais e os resultados de ferramenta na volta seguinte', async () => {
    const raw = [
      { type: 'thinking', thinking: '', signature: 'sig' },
      { type: 'tool_use', id: 'tu_1', name: 'x', input: {} },
    ];
    const { provider, calls } = anthropicWith(() =>
      json(message([{ type: 'text', text: 'Pronto.' }], 'end_turn', 'claude-haiku-5-5')),
    );
    await provider.generate({
      tier: 'rapido',
      system: 's',
      jsonSchema: { type: 'object' },
      messages: [
        { role: 'user', content: 'p' },
        { role: 'assistant', content: '', raw },
        { role: 'tool', results: [{ callId: 'tu_1', content: '[]', isError: true }] },
      ],
    });
    const body = calls[0]!.body as { messages: { content: unknown }[]; [k: string]: unknown };
    expect(body.messages[1]!.content).toEqual(raw);
    expect(body.messages[2]!.content).toEqual([
      { type: 'tool_result', tool_use_id: 'tu_1', content: '[]', is_error: true },
    ]);
    // Haiku não tem modelo reserva; saída estruturada vai no output_config
    expect(body.fallbacks).toBeUndefined();
    expect(body.output_config).toEqual({
      effort: 'low',
      format: { type: 'json_schema', schema: { type: 'object' } },
    });
  });

  it('classifica as falhas do provedor', async () => {
    const cases: [number, string][] = [
      [429, 'limite_provedor'],
      [401, 'nao_configurado'],
      [400, 'requisicao_invalida'],
      [529, 'indisponivel'],
    ];
    for (const [status, kind] of cases) {
      const { provider } = anthropicWith(() =>
        json({ type: 'error', error: { type: 'x', message: 'y' } }, status),
      );
      const err = await provider
        .generate({ tier: 'padrao', system: 's', messages: [{ role: 'user', content: 'p' }] })
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AiProviderError);
      expect((err as AiProviderError).kind).toBe(kind);
    }
  });

  it('recusa do modelo vira parada "recusa"', async () => {
    const { provider } = anthropicWith(() => json(message([], 'refusal')));
    const r = await provider.generate({
      tier: 'completo',
      system: 's',
      messages: [{ role: 'user', content: 'p' }],
    });
    expect(r.stop).toBe('recusa');
  });
});

describe('embeddings do Google', () => {
  it('pede a dimensão fixa, separa documento de consulta e normaliza', async () => {
    const { fetch, calls } = fakeFetch((_url, init) => {
      const body = JSON.parse(String(init.body)) as { requests: unknown[] };
      return json({ embeddings: body.requests.map(() => ({ values: [3, 4, 0, 0] })) });
    });
    const g = new GeminiEmbeddingProvider({ apiKey: 'k', dimensions: 4, fetch });
    const r = await g.embed(['um texto', 'outro'], 'documento');
    expect(calls[0]!.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:batchEmbedContents',
    );
    expect(new Headers(calls[0]!.init.headers).get('x-goog-api-key')).toBe('k');
    expect(calls[0]!.body.requests).toEqual([
      expect.objectContaining({ taskType: 'RETRIEVAL_DOCUMENT', outputDimensionality: 4 }),
      expect.objectContaining({ taskType: 'RETRIEVAL_DOCUMENT' }),
    ]);
    expect(r.vectors[0]).toEqual([0.6, 0.8, 0, 0]);
    await g.embed(['pergunta'], 'consulta');
    expect(calls[1]!.body.requests).toEqual([
      expect.objectContaining({ taskType: 'RETRIEVAL_QUERY' }),
    ]);
  });

  it('dimensão errada ou erro do provedor viram falha classificada', async () => {
    const wrong = new GeminiEmbeddingProvider({
      apiKey: 'k',
      dimensions: 8,
      fetch: fakeFetch(() => json({ embeddings: [{ values: [1, 2] }] })).fetch,
    });
    await expect(wrong.embed(['a'], 'documento')).rejects.toMatchObject({
      kind: 'requisicao_invalida',
    });
    const limited = new GeminiEmbeddingProvider({
      apiKey: 'k',
      dimensions: 8,
      fetch: fakeFetch(() => json({}, 429)).fetch,
    });
    await expect(limited.embed(['a'], 'documento')).rejects.toMatchObject({
      kind: 'limite_provedor',
      retryable: true,
    });
  });
});

describe('simulador e configuração', () => {
  it('o simulador de embeddings aproxima textos com as mesmas palavras', async () => {
    const f = new FakeEmbeddingProvider(256);
    const [a, b, c] = (
      await f.embed(
        [
          'multa por atraso na entrega dos materiais',
          'qual a multa por atraso?',
          'vigência de doze meses',
        ],
        'documento',
      )
    ).vectors;
    const dot = (x: number[], y: number[]) => x.reduce((s, v, i) => s + v * y[i]!, 0);
    expect(dot(a!, b!)).toBeGreaterThan(dot(a!, c!));
  });

  it('o simulador de geração guarda o que recebeu e falha quando pedido', async () => {
    const f = new FakeTextProvider(() => 'ok');
    await f.generate({ tier: 'rapido', system: 'S', messages: [{ role: 'user', content: 'X' }] });
    expect(f.sentText()).toContain('X');
    f.fail(new AiProviderError('fora', 'indisponivel', true));
    await expect(
      f.generate({ tier: 'rapido', system: 'S', messages: [{ role: 'user', content: 'Y' }] }),
    ).rejects.toMatchObject({ kind: 'indisponivel' });
  });

  it('sem chave não há provedor; simulador é recusado em produção', () => {
    expect(createAiProviders({ AI_TEXT_PROVIDER: 'anthropic' })).toEqual({
      text: null,
      embedding: null,
    });
    expect(
      createAiProviders({ AI_TEXT_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'k' }).text?.name,
    ).toBe('anthropic');
    expect(() => createAiProviders({ NODE_ENV: 'production', AI_TEXT_PROVIDER: 'fake' })).toThrow(
      /produção/,
    );
    expect(() =>
      createAiProviders({ NODE_ENV: 'production', AI_EMBEDDING_PROVIDER: 'fake' }),
    ).toThrow(/produção/);
    expect(() => createAiProviders({ AI_EMBEDDING_DIMENSIONS: 768 })).toThrow(/migração/);
  });

  it('custo pela tabela de preços', () => {
    expect(
      costOf(
        { inputTokens: 1_000_000, outputTokens: 500_000, cacheReadTokens: 0, cacheWriteTokens: 0 },
        { inputPerMTok: 2, outputPerMTok: 10, cacheReadPerMTok: 0.1, cacheWritePerMTok: 2.5 },
      ),
    ).toBe(7);
  });
});
