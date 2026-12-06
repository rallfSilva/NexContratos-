/**
 * NexMind AI (fase 12): contrato único entre a aplicação e os provedores de IA.
 *
 * Nenhum módulo de negócio importa SDK de provedor: falam com `AiTextProvider` (geração, conversa
 * com ferramentas, saída estruturada) e `AiEmbeddingProvider` (vetores para a busca por sentido).
 * Cada provedor tem o seu adaptador; o simulador (`FakeAi`) serve aos testes e nunca roda em
 * produção.
 */

/** Nível de modelo por tarefa: o nome do modelo fica na configuração da plataforma. */
export type AiTier = 'rapido' | 'padrao' | 'completo';
export const AI_TIERS: readonly AiTier[] = ['rapido', 'padrao', 'completo'];

export interface AiToolSpec {
  name: string;
  description: string;
  /** JSON Schema do objeto de entrada (sem campos livres). */
  inputSchema: Record<string, unknown>;
}

export interface AiToolCall {
  id: string;
  name: string;
  input: unknown;
}

export interface AiToolResult {
  callId: string;
  content: string;
  isError?: boolean;
}

export type AiMessage =
  | { role: 'user'; content: string }
  | {
      role: 'assistant';
      content: string;
      toolCalls?: AiToolCall[];
      /**
       * Blocos originais do provedor (com o raciocínio), devolvidos sem alteração na próxima
       * chamada da mesma conversa. Só o adaptador que os produziu os interpreta.
       */
      raw?: unknown;
    }
  | { role: 'tool'; results: AiToolResult[] };

export interface AiGenerateRequest {
  tier: AiTier;
  /** Instrução fixa da tarefa (estável, para aproveitar o cache de prefixo do provedor). */
  system: string;
  messages: AiMessage[];
  tools?: AiToolSpec[];
  /** Quando presente, a resposta é um JSON que obedece a este schema. */
  jsonSchema?: Record<string, unknown>;
  maxTokens?: number;
}

export interface AiUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export type AiStop = 'fim' | 'ferramenta' | 'limite' | 'recusa';

export interface AiGenerateResult {
  text: string;
  toolCalls: AiToolCall[];
  stop: AiStop;
  usage: AiUsage;
  provider: string;
  model: string;
  /** Blocos originais do provedor, para a próxima volta da conversa (ver `AiMessage.raw`). */
  raw?: unknown;
}

export interface AiGenerateOptions {
  /** Recebe o texto à medida que é gerado (resposta em streaming). */
  onText?: (delta: string) => void;
  signal?: AbortSignal;
}

export interface AiTextProvider {
  readonly name: string;
  modelFor(tier: AiTier): string;
  generate(req: AiGenerateRequest, opts?: AiGenerateOptions): Promise<AiGenerateResult>;
}

/** Documento indexado ou pergunta: alguns modelos geram vetores diferentes para cada um. */
export type AiEmbeddingKind = 'documento' | 'consulta';

export interface AiEmbedResult {
  vectors: number[][];
  inputTokens: number;
  provider: string;
  model: string;
}

export interface AiEmbeddingProvider {
  readonly name: string;
  readonly model: string;
  /** Dimensão fixa dos vetores (a coluna do banco é criada com ela). */
  readonly dimensions: number;
  embed(texts: string[], kind: AiEmbeddingKind): Promise<AiEmbedResult>;
}

export type AiErrorKind =
  /** Sem chave ou provedor: a funcionalidade aparece como "serviço não configurado". */
  | 'nao_configurado'
  /** Limite de uso do provedor (429): tentar mais tarde. */
  | 'limite_provedor'
  /** Provedor fora do ar, tempo esgotado, 5xx. */
  | 'indisponivel'
  /** Pedido recusado pelo provedor (400, 401, 403): erro de configuração ou de montagem. */
  | 'requisicao_invalida';

export class AiProviderError extends Error {
  constructor(
    message: string,
    readonly kind: AiErrorKind,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'AiProviderError';
  }
}

export const EMPTY_USAGE: AiUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

/** Estimativa grosseira de tokens (português: ~4 caracteres por token), para reserva de cota. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/** Normaliza um vetor para norma 1 (necessário quando o modelo reduz a dimensão). */
export function normalize(v: number[]): number[] {
  let sum = 0;
  for (const x of v) sum += x * x;
  const norm = Math.sqrt(sum);
  return norm > 0 ? v.map((x) => x / norm) : v;
}
