import { type AiIndexResult, indexDocument, type WithQuery } from '@nexmind/database/ai';
import type { AiEmbeddingProvider } from '@nexmind/shared/ai';
import type { Pool } from 'pg';

/** Transação no contexto do órgão com o executor de SQL usado pelo pacote de IA. */
export function tenantQuery(pool: Pool, tenantId: string): WithQuery {
  return async (work) => {
    const client = await pool.connect();
    try {
      await client.query('begin');
      await client.query("select set_config('app.tenant_id', $1, true)", [tenantId]);
      const out = await work(
        async <T>(text: string, params: unknown[] = []) =>
          (await client.query(text, params)).rows as T[],
      );
      await client.query('commit');
      return out;
    } catch (error) {
      await client.query('rollback').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  };
}

/** Job da fila `ai`: indexa um documento (evento `contracts.ai.document_index_requested`). */
export async function runAiIndexJob(
  pool: Pool,
  embedder: AiEmbeddingProvider | null,
  data: { tenantId: string; payload: { documentId?: unknown } },
): Promise<AiIndexResult> {
  const documentId = data.payload?.documentId;
  if (typeof documentId !== 'string') throw new Error('evento sem documentId');
  return indexDocument(tenantQuery(pool, data.tenantId), embedder, documentId);
}
