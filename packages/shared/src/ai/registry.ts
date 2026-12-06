import { AnthropicTextProvider } from './anthropic.js';
import { FakeEmbeddingProvider, FakeTextProvider } from './fake.js';
import { GeminiEmbeddingProvider } from './gemini.js';
import type { AiEmbeddingProvider, AiTextProvider } from './types.js';

/** Variáveis de ambiente do NexMind AI (validadas pelo Zod da API e do worker). */
export interface AiEnv {
  NODE_ENV?: string;
  /** `anthropic`, `fake` (só fora de produção) ou vazio (não configurado). */
  AI_TEXT_PROVIDER?: string;
  ANTHROPIC_API_KEY?: string;
  AI_MODEL_RAPIDO?: string;
  AI_MODEL_PADRAO?: string;
  AI_MODEL_COMPLETO?: string;
  /** `google`, `fake` (só fora de produção) ou vazio. */
  AI_EMBEDDING_PROVIDER?: string;
  GEMINI_API_KEY?: string;
  AI_EMBEDDING_MODEL?: string;
  AI_EMBEDDING_DIMENSIONS?: number;
  AI_TIMEOUT_MS?: number;
}

export interface AiProviders {
  text: AiTextProvider | null;
  embedding: AiEmbeddingProvider | null;
}

/** Dimensão da coluna de embeddings criada pela migração (busca por sentido). */
export const AI_EMBEDDING_DIMENSIONS = 1536;

/**
 * Monta os provedores a partir do ambiente. Sem provedor ou sem chave, devolve `null`: a tela
 * mostra "serviço não configurado", nunca uma resposta simulada. O simulador é recusado em
 * produção.
 */
export function createAiProviders(env: AiEnv): AiProviders {
  const prod = env.NODE_ENV === 'production';
  const dims = env.AI_EMBEDDING_DIMENSIONS ?? AI_EMBEDDING_DIMENSIONS;
  if (dims !== AI_EMBEDDING_DIMENSIONS) {
    throw new Error(
      `AI_EMBEDDING_DIMENSIONS=${dims}: a coluna do banco tem ${AI_EMBEDDING_DIMENSIONS}; trocar exige migração e reindexação`,
    );
  }
  let text: AiTextProvider | null = null;
  switch (env.AI_TEXT_PROVIDER ?? '') {
    case 'anthropic':
      if (env.ANTHROPIC_API_KEY) {
        text = new AnthropicTextProvider({
          apiKey: env.ANTHROPIC_API_KEY,
          timeoutMs: env.AI_TIMEOUT_MS,
          models: {
            rapido: env.AI_MODEL_RAPIDO,
            padrao: env.AI_MODEL_PADRAO,
            completo: env.AI_MODEL_COMPLETO,
          },
        });
      }
      break;
    case 'fake':
      if (prod) throw new Error('AI_TEXT_PROVIDER=fake não é permitido em produção');
      text = new FakeTextProvider();
      break;
    case '':
      break;
    default:
      throw new Error(`AI_TEXT_PROVIDER desconhecido: ${env.AI_TEXT_PROVIDER}`);
  }
  let embedding: AiEmbeddingProvider | null = null;
  switch (env.AI_EMBEDDING_PROVIDER ?? '') {
    case 'google':
      if (env.GEMINI_API_KEY) {
        embedding = new GeminiEmbeddingProvider({
          apiKey: env.GEMINI_API_KEY,
          model: env.AI_EMBEDDING_MODEL,
          dimensions: dims,
          timeoutMs: env.AI_TIMEOUT_MS,
        });
      }
      break;
    case 'fake':
      if (prod) throw new Error('AI_EMBEDDING_PROVIDER=fake não é permitido em produção');
      embedding = new FakeEmbeddingProvider(dims);
      break;
    case '':
      break;
    default:
      throw new Error(`AI_EMBEDDING_PROVIDER desconhecido: ${env.AI_EMBEDDING_PROVIDER}`);
  }
  return { text, embedding };
}
