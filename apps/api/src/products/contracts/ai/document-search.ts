import type { AiDocumentSearchHit, AiDocumentSearchQuery } from '@nexmind/contracts';
import { type SQL, type Transaction, sql } from '@nexmind/database';
import { maskCpf } from '@nexmind/shared/ai';
import { tsQuery } from '../documents/document-query';

/** Constante da fusão por posição (reciprocal rank fusion). */
const RRF_K = 60;
/** Candidatos de cada busca antes da fusão. */
const CANDIDATES = 40;
/**
 * Distância de cosseno máxima de um candidato vetorial (similaridade mínima 0,4). Sem corte, a
 * busca vetorial sempre devolve "os mais próximos", mesmo sem relação. Calibrado no conjunto de
 * avaliação da entrega 7.
 */
export const MAX_VECTOR_DISTANCE = 0.6;

export interface ChunkSearchInput {
  /** Filtro de alcance da pessoa sobre `contracts.document_index i` (DocumentAccess). */
  visibility: SQL;
  query: string;
  /** Vetor da pergunta; nulo faz só a busca por palavras. */
  vector: number[] | null;
  embeddingModel: string | null;
  filters?: Omit<AiDocumentSearchQuery, 'q' | 'limit'>;
  /**
   * Para conteúdo que vai ao modelo: sigiloso nunca entra; restrito só se o órgão permitir.
   * Na busca exibida à pessoa (repositório) vale apenas o alcance dela.
   */
  forModel?: { allowRestricted: boolean };
  limit: number;
  /** Corte de distância (AI_SEARCH_MAX_DISTANCE); padrão MAX_VECTOR_DISTANCE. */
  maxDistance?: number;
}

export interface ChunkHit {
  chunkId: string;
  documentId: string;
  protocol: string;
  title: string;
  kind: string;
  accessLevel: 'interno' | 'restrito' | 'sigiloso';
  documentDate: string | null;
  pageStart: number | null;
  pageEnd: number | null;
  content: string;
  score: number;
}

function filterSql(f: ChunkSearchInput['filters']): SQL[] {
  const out: SQL[] = [];
  if (!f) return out;
  if (f.source) out.push(sql`i.source = ${f.source}`);
  if (f.kind) out.push(sql`i.kind = ${f.kind}`);
  if (f.normative) out.push(sql`i.kind = 'normativo'`);
  if (f.categoryId) out.push(sql`i.category_id = ${f.categoryId}`);
  if (f.supplierId) out.push(sql`i.supplier_id = ${f.supplierId}`);
  if (f.contractId) {
    out.push(sql`(i.contract_id = ${f.contractId} or exists (
      select 1 from contracts.document_links l
      where l.chain_id = i.chain_id and l.contract_id = ${f.contractId}))`);
  }
  if (f.priceRegistrationId) {
    out.push(sql`(i.price_registration_id = ${f.priceRegistrationId} or exists (
      select 1 from contracts.document_links l
      where l.chain_id = i.chain_id and l.price_registration_id = ${f.priceRegistrationId}))`);
  }
  if (f.from) out.push(sql`coalesce(i.document_date, i.received_on) >= ${f.from}::date`);
  if (f.to) out.push(sql`coalesce(i.document_date, i.received_on) <= ${f.to}::date`);
  return out;
}

/**
 * Busca híbrida nos fragmentos: primeiro o conjunto de documentos que a pessoa pode ler (alcance
 * calculado pelo código de acesso, nunca pelo modelo), depois a busca vetorial (HNSW com busca
 * iterativa) e a por palavras dentro dele, fundidas por posição. Fragmento de arquivo antigo ou
 * de versão substituída não entra (junção com o índice vigente).
 */
export async function searchChunks(tx: Transaction, input: ChunkSearchInput): Promise<ChunkHit[]> {
  const scope = [input.visibility, sql`i.is_current`, ...filterSql(input.filters)];
  if (input.forModel) {
    scope.push(
      input.forModel.allowRestricted
        ? sql`i.access_level in ('interno', 'restrito')`
        : sql`i.access_level = 'interno'`,
    );
  }
  const where = sql.join(scope, sql` and `);
  const tsq = tsQuery(input.query);
  const useVector = !!input.vector && !!input.embeddingModel;
  if (useVector) {
    // pgvector 0.8: continua a varredura do HNSW até achar candidatos dentro do alcance
    await tx.execute(sql`set local hnsw.iterative_scan = 'relaxed_order'`);
    await tx.execute(sql`set local hnsw.ef_search = 100`);
  }
  const vectorLiteral = useVector ? `[${input.vector!.join(',')}]` : null;
  const vec = useVector
    ? sql`, vec as (
        select c.id, row_number() over (order by c.embedding <=> ${vectorLiteral}::halfvec) as rn
        from contracts.ai_document_chunks c
        join vis on vis.id = c.document_id and vis.file_id = c.file_id
        where c.embedding is not null and c.embedding_model = ${input.embeddingModel}
          and c.embedding <=> ${vectorLiteral}::halfvec < ${input.maxDistance ?? MAX_VECTOR_DISTANCE}
        order by c.embedding <=> ${vectorLiteral}::halfvec
        limit ${CANDIDATES})`
    : sql``;
  const union = useVector
    ? sql`select id, rn from vec union all select id, rn from lex`
    : sql`select id, rn from lex`;
  const { rows } = await tx.execute<{
    chunk_id: string;
    document_id: string;
    protocol: string;
    title: string;
    kind: string;
    access_level: ChunkHit['accessLevel'];
    document_date: string | null;
    page_start: number | null;
    page_end: number | null;
    content: string;
    score: string;
  }>(sql`
    with vis as materialized (
      select i.id, i.file_id from contracts.document_index i where ${where}
    )${vec},
    lex as (
      select c.id, row_number() over (order by ts_rank_cd(c.search_vector, ${tsq}) desc) as rn
      from contracts.ai_document_chunks c
      join vis on vis.id = c.document_id and vis.file_id = c.file_id
      where c.search_vector @@ ${tsq}
      order by ts_rank_cd(c.search_vector, ${tsq}) desc
      limit ${CANDIDATES}
    ),
    fused as (
      select id, sum(1.0 / (${RRF_K} + rn)) as score from (${union}) u group by id
    )
    select c.id as chunk_id, c.document_id, i.protocol, i.title, i.kind, i.access_level,
      i.document_date::text as document_date, c.page_start, c.page_end, c.content, f.score
    from fused f
    join contracts.ai_document_chunks c on c.id = f.id
    join contracts.document_index i on i.id = c.document_id
    order by f.score desc, c.document_id, c.ordinal
    limit ${input.limit}`);
  return rows.map((r) => ({
    chunkId: r.chunk_id,
    documentId: r.document_id,
    protocol: r.protocol,
    title: r.title,
    kind: r.kind,
    accessLevel: r.access_level,
    documentDate: r.document_date,
    pageStart: r.page_start,
    pageEnd: r.page_end,
    content: r.content,
    score: Number(r.score),
  }));
}

/** Agrupa os fragmentos por documento (até 3 trechos cada) para exibir à pessoa. */
export function groupHits(hits: ChunkHit[], maxDocs: number): AiDocumentSearchHit[] {
  const byDoc = new Map<string, AiDocumentSearchHit>();
  for (const h of hits) {
    let d = byDoc.get(h.documentId);
    if (!d) {
      if (byDoc.size >= maxDocs) continue;
      d = {
        documentId: h.documentId,
        protocol: h.protocol,
        title: h.title,
        kind: h.kind,
        accessLevel: h.accessLevel,
        documentDate: h.documentDate,
        score: h.score,
        passages: [],
      };
      byDoc.set(h.documentId, d);
    }
    if (d.passages.length < 3) {
      d.passages.push({
        chunkId: h.chunkId,
        pageStart: h.pageStart,
        pageEnd: h.pageEnd,
        excerpt: excerpt(h.content),
      });
    }
  }
  return [...byDoc.values()];
}

/** Trecho curto (até ~480 caracteres, em palavra inteira) com CPF mascarado. */
export function excerpt(text: string, max = 480): string {
  const clean = maskCpf(text.replace(/\s+/g, ' ').trim());
  if (clean.length <= max) return clean;
  const cut = clean.lastIndexOf(' ', max);
  return `${clean.slice(0, cut > max / 2 ? cut : max)}…`;
}
