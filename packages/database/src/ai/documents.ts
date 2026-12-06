import {
  type AiEmbeddingProvider,
  AiProviderError,
  chunkText,
  maskCpf,
  sha256,
} from '@nexmind/shared/ai';
import type { ReportQuery } from '../reports/finance.js';
import { loadAiSettings } from './access.js';
import { AiBlockedError, aiEmbed, type WithQuery } from './gateway.js';

export type AiIndexStatus = 'pendente' | 'indexado' | 'somente_texto' | 'sem_texto' | 'falha';

export interface AiIndexResult {
  status: AiIndexStatus | 'ignorado';
  chunks: number;
  embedded: number;
  detail?: string;
}

/** Quantos fragmentos vão ao provedor de embeddings por chamada. */
const EMBED_BATCH = 64;

export const AI_INDEX_DETAILS = {
  sigiloso: 'Documento sigiloso: nunca é enviado à IA. Entra só na busca por palavras.',
  restrito:
    'Documento de acesso restrito: o órgão não permite enviá-lo à IA. Entra só na busca por palavras.',
  semProvedor: 'Busca por sentido pendente de configuração do provedor de embeddings.',
  semTexto: 'Documento sem texto extraído (imagem sem OCR, arquivo vazio ou não suportado).',
} as const;

/** Literal do pgvector para um vetor (`[0.1,0.2,...]`). */
export const vectorLiteral = (v: readonly number[]) => `[${v.join(',')}]`;

async function saveState(
  q: ReportQuery,
  documentId: string,
  s: {
    fileId: string | null;
    status: AiIndexStatus;
    detail?: string | null;
    chunks?: number;
    embedded?: number;
    model?: string | null;
    textHash?: string | null;
    indexed?: boolean;
  },
): Promise<void> {
  await q(
    `insert into contracts.ai_document_index_state as s (tenant_id, document_id, file_id, status,
       detail, chunks, embedded_chunks, embedding_model, text_hash, attempts, indexed_at)
     values (core.current_tenant_id(), $1, $2, $3, $4, $5, $6, $7, $8, 1,
       case when $9 then now() end)
     on conflict (document_id) do update set file_id = excluded.file_id,
       status = excluded.status, detail = excluded.detail, chunks = excluded.chunks,
       embedded_chunks = excluded.embedded_chunks, embedding_model = excluded.embedding_model,
       text_hash = excluded.text_hash, attempts = s.attempts + 1,
       indexed_at = coalesce(excluded.indexed_at, s.indexed_at)`,
    [
      documentId,
      s.fileId,
      s.status,
      s.detail ?? null,
      s.chunks ?? 0,
      s.embedded ?? 0,
      s.model ?? null,
      s.textHash ?? null,
      s.indexed ?? false,
    ],
  );
}

/**
 * Indexa um documento para a busca por sentido: fragmenta o texto extraído (local, sem custo) e,
 * se o documento pode ir à IA, calcula os embeddings pelo gateway (liberação, cota e registro de
 * uso). Sigiloso nunca é enviado; restrito só se o órgão permitir. Texto igual ao já indexado não
 * é refeito; troca de modelo refaz só os embeddings.
 *
 * Erro do provedor que vale tentar de novo sobe (o BullMQ repete); o resto fica na situação.
 */
export async function indexDocument(
  withQ: WithQuery,
  embedder: AiEmbeddingProvider | null,
  documentId: string,
): Promise<AiIndexResult> {
  const prep = await withQ(async (q) => {
    const [doc] = await q<{
      file_id: string | null;
      extracted_text: string | null;
      page_offsets: number[] | null;
      access_level: string;
      is_current: boolean;
      enabled: boolean;
    }>(
      `select i.file_id, i.extracted_text, i.page_offsets, i.access_level, i.is_current,
         core.module_enabled('contracts.ai') as enabled
       from contracts.document_index i where i.id = $1`,
      [documentId],
    );
    if (!doc || !doc.enabled) return { skip: true as const };
    if (!doc.is_current || !doc.file_id) {
      // versão substituída ou removida: a busca já a ignora; limpa o que sobrou
      await q(`delete from contracts.ai_document_chunks where document_id = $1`, [documentId]);
      await q(`delete from contracts.ai_document_index_state where document_id = $1`, [documentId]);
      return { skip: true as const };
    }
    const text = doc.extracted_text?.trim() ? doc.extracted_text : '';
    if (!text) {
      await q(`delete from contracts.ai_document_chunks where document_id = $1`, [documentId]);
      await saveState(q, documentId, {
        fileId: doc.file_id,
        status: 'sem_texto',
        detail: AI_INDEX_DETAILS.semTexto,
      });
      return { done: { status: 'sem_texto' as const, chunks: 0, embedded: 0 } };
    }
    const textHash = sha256(`${doc.file_id}\n${text}`);
    const [state] = await q<{ text_hash: string | null }>(
      `select text_hash from contracts.ai_document_index_state where document_id = $1`,
      [documentId],
    );
    if (state?.text_hash !== textHash) {
      await q(`delete from contracts.ai_document_chunks where document_id = $1`, [documentId]);
      const chunks = chunkText(text, doc.page_offsets);
      for (const c of chunks) {
        await q(
          `insert into contracts.ai_document_chunks (tenant_id, document_id, file_id, ordinal,
             page_start, page_end, content, content_hash)
           values (core.current_tenant_id(), $1, $2, $3, $4, $5, $6, $7)`,
          [documentId, doc.file_id, c.ordinal, c.pageStart, c.pageEnd, c.content, c.hash],
        );
      }
    }
    const settings = await loadAiSettings(q);
    const [{ total }] = (await q<{ total: number }>(
      `select count(*)::int as total from contracts.ai_document_chunks where document_id = $1`,
      [documentId],
    )) as [{ total: number }];
    const blockedLevel =
      doc.access_level === 'sigiloso'
        ? AI_INDEX_DETAILS.sigiloso
        : doc.access_level === 'restrito' && !settings.allowRestricted
          ? AI_INDEX_DETAILS.restrito
          : null;
    return { fileId: doc.file_id, textHash, total, blockedLevel };
  });
  if ('skip' in prep) return { status: 'ignorado', chunks: 0, embedded: 0 };
  if ('done' in prep && prep.done) return prep.done;
  const { fileId, textHash, total, blockedLevel } = prep;

  const finish = (status: AiIndexStatus, embedded: number, detail: string | null) =>
    withQ((q) =>
      saveState(q, documentId, {
        fileId,
        status,
        detail,
        chunks: total,
        embedded,
        model: embedded > 0 ? (embedder?.model ?? null) : null,
        textHash,
        indexed: status === 'indexado' || status === 'somente_texto',
      }),
    ).then(() => ({ status, chunks: total, embedded, ...(detail ? { detail } : {}) }));

  if (blockedLevel) {
    // nada deste documento vai ao provedor; embeddings antigos (de quando era interno) saem
    await withQ((q) =>
      q(
        `update contracts.ai_document_chunks set embedding = null, embedding_model = null,
           embedded_at = null where document_id = $1 and embedding is not null`,
        [documentId],
      ),
    );
    return finish('somente_texto', 0, blockedLevel);
  }
  if (!embedder) return finish('pendente', 0, AI_INDEX_DETAILS.semProvedor);

  for (;;) {
    const batch = await withQ((q) =>
      q<{ id: string; content: string }>(
        `select id, content from contracts.ai_document_chunks
         where document_id = $1 and (embedding is null or embedding_model is distinct from $2)
         order by ordinal limit ${EMBED_BATCH}`,
        [documentId, embedder.model],
      ),
    );
    if (!batch.length) break;
    try {
      const { result } = await aiEmbed(
        withQ,
        embedder,
        {
          feature: 'documentos',
          operation: 'indexacao',
          userId: null,
          sources: { documentos: [documentId] },
        },
        batch.map((c) => maskCpf(c.content)),
        'documento',
      );
      await withQ(async (q) => {
        for (let i = 0; i < batch.length; i++) {
          await q(
            `update contracts.ai_document_chunks set embedding = $2::halfvec,
               embedding_model = $3, embedded_at = now() where id = $1`,
            [batch[i]!.id, vectorLiteral(result.vectors[i]!), result.model],
          );
        }
        return null;
      });
    } catch (err) {
      const embedded = await countEmbedded(withQ, documentId, embedder.model);
      if (err instanceof AiBlockedError) return finish('pendente', embedded, err.message);
      if (err instanceof AiProviderError) {
        await finish(
          'falha',
          embedded,
          'O provedor de embeddings não respondeu. Nova tentativa automática.',
        );
        if (err.retryable) throw err;
        return { status: 'falha', chunks: total, embedded };
      }
      throw err;
    }
  }
  return finish('indexado', await countEmbedded(withQ, documentId, embedder.model), null);
}

async function countEmbedded(withQ: WithQuery, documentId: string, model: string) {
  const [r] = await withQ((q) =>
    q<{ n: number }>(
      `select count(*)::int as n from contracts.ai_document_chunks
       where document_id = $1 and embedding is not null and embedding_model = $2`,
      [documentId, model],
    ),
  );
  return r?.n ?? 0;
}
