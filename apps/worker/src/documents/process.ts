import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { type ExtractOptions, type Extraction, extractContent } from './extract.js';
import { extractFields } from './fields.js';
import { ZipLimitError } from './zip.js';

export interface DocumentProcessingDeps {
  getObject(bucket: string, key: string): Promise<Buffer>;
  extract: ExtractOptions;
  /** Tamanho máximo do arquivo processado. */
  maxBytes: number;
  /** Tempo máximo da extração de um arquivo. */
  timeoutMs: number;
}

export type ProcessingOutcome =
  'concluido' | 'concluido_ressalvas' | 'falha' | 'cancelado' | 'skipped';

export interface ProcessingResult {
  outcome: ProcessingOutcome;
  method?: string;
  chars?: number;
  fields?: number;
  error?: string;
}

/** Arquivo ainda não liberado pelo antivírus: o job é retentado mais tarde. */
export class FilePendingError extends Error {
  constructor() {
    super('arquivo aguardando a verificação antivírus');
  }
}

class TimeoutError extends Error {}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new TimeoutError('tempo esgotado')), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * Processa um pedido: confere o arquivo (liberado, mesmo do índice, SHA-256 igual ao registrado),
 * extrai o texto, acha os campos por regra e grava tudo. Erro do próprio arquivo (corrompido,
 * acima dos limites, tempo esgotado, integridade) encerra o pedido como falha, sem nova tentativa;
 * erro de infraestrutura (banco, armazenamento) sobe para o BullMQ tentar de novo.
 */
export async function processDocumentRun(
  pool: Pool,
  deps: DocumentProcessingDeps,
  job: { tenantId: string; runId: string },
): Promise<ProcessingResult> {
  const run = await withTenant(pool, job.tenantId, async (client) => {
    const { rows } = await client.query<{
      status: string;
      document_id: string;
      file_id: string;
      current_file_id: string | null;
      bucket: string;
      object_key: string;
      mime_type: string;
      size_bytes: string;
      sha256: string | null;
      file_status: string;
      deleted: boolean;
    }>(
      `select r.status, r.document_id, r.file_id, i.file_id as current_file_id, f.bucket,
         f.object_key, f.mime_type, f.size_bytes, f.sha256, f.status as file_status,
         f.deleted_at is not null as deleted
       from contracts.document_processing_runs r
       join contracts.document_index i on i.id = r.document_id
       join core.files f on f.id = r.file_id
       where r.id = $1`,
      [job.runId],
    );
    const r = rows[0];
    if (!r || !['aguardando', 'processando'].includes(r.status)) return null;
    if (r.current_file_id !== r.file_id) {
      await finish(client, job.runId, { status: 'cancelado', error: 'arquivo substituído' });
      return { cancelled: true as const };
    }
    if (r.deleted || r.file_status === 'rejected') {
      await finish(client, job.runId, {
        status: 'cancelado',
        error: 'arquivo removido ou barrado pelo antivírus',
      });
      return { cancelled: true as const };
    }
    if (r.file_status !== 'stored') return { pending: true as const };
    if (Number(r.size_bytes) > deps.maxBytes) {
      await finish(client, job.runId, {
        status: 'concluido_ressalvas',
        method: 'sem_texto',
        warnings: ['tamanho_excedido'],
      });
      return { cancelled: true as const, outcome: 'concluido_ressalvas' as const };
    }
    await client.query(
      `update contracts.document_processing_runs
       set status = 'processando', attempts = attempts + 1, started_at = coalesce(started_at, now())
       where id = $1`,
      [job.runId],
    );
    return { row: r };
  });
  if (!run) return { outcome: 'skipped' };
  if ('pending' in run) throw new FilePendingError();
  if ('cancelled' in run) return { outcome: run.outcome ?? 'cancelado' };
  const r = run.row;

  const content = await deps.getObject(r.bucket, r.object_key);
  const sha = createHash('sha256').update(content).digest('hex');
  const integrityOk = r.sha256 ? sha === r.sha256 : null;
  if (integrityOk === false) {
    const error = 'o arquivo guardado não confere com o registrado (SHA-256 diferente)';
    await withTenant(pool, job.tenantId, (client) =>
      finish(client, job.runId, { status: 'falha', error, integrityOk }),
    );
    return { outcome: 'falha', error };
  }

  let extraction: Extraction;
  try {
    extraction = await withTimeout(
      extractContent(content, r.mime_type, deps.extract),
      deps.timeoutMs,
    );
  } catch (err) {
    const error =
      err instanceof TimeoutError
        ? 'tempo esgotado no processamento do arquivo'
        : err instanceof ZipLimitError
          ? `arquivo compactado acima dos limites (${err.message})`
          : `arquivo corrompido ou ilegível: ${(err as Error).message}`.slice(0, 500);
    await withTenant(pool, job.tenantId, (client) =>
      finish(client, job.runId, { status: 'falha', error, integrityOk }),
    );
    return { outcome: 'falha', error };
  }

  const fields = extraction.text ? extractFields(extraction.text) : [];
  const status = extraction.warnings.length ? 'concluido_ressalvas' : 'concluido';
  await withTenant(pool, job.tenantId, async (client) => {
    // o texto fica na linha do índice e herda o nível de acesso e a temporalidade do documento
    await client.query(
      `update contracts.document_index set extracted_text = $2, page_offsets = $4
       where id = $1 and file_id = $3`,
      [r.document_id, extraction.text || null, r.file_id, extraction.pageOffsets],
    );
    // NexMind AI: com o módulo no plano, o documento entra na fila de indexação (fragmentos e,
    // se puder ir à IA, embeddings). O worker de IA confere tudo de novo na hora.
    await client.query(
      `insert into core.outbox_events (tenant_id, event_type, payload)
       select $1, 'contracts.ai.document_index_requested', jsonb_build_object('documentId', $2::uuid)
       where core.module_enabled('contracts.ai')`,
      [job.tenantId, r.document_id],
    );
    for (const f of fields) {
      await client.query(
        `insert into contracts.document_extracted_fields (tenant_id, document_id, run_id,
           field_type, raw_value, value, occurrences)
         values ($1, $2, $3, $4, $5, $6, $7)
         on conflict (run_id, field_type, value) do nothing`,
        [
          job.tenantId,
          r.document_id,
          job.runId,
          f.fieldType,
          f.rawValue.slice(0, 200),
          f.value,
          f.occurrences,
        ],
      );
    }
    await finish(client, job.runId, {
      status,
      method: extraction.method,
      pages: extraction.pages,
      chars: extraction.text.length,
      warnings: extraction.warnings,
      integrityOk,
    });
  });
  return {
    outcome: status,
    method: extraction.method,
    chars: extraction.text.length,
    fields: fields.length,
  };
}

/** Esgotadas as tentativas (ex.: arquivo que nunca saiu da verificação), o pedido vira falha. */
export async function markProcessingFailed(
  pool: Pool,
  job: { tenantId: string; runId: string },
  message: string,
): Promise<void> {
  await withTenant(pool, job.tenantId, (client) =>
    finish(client, job.runId, { status: 'falha', error: message.slice(0, 500) }),
  );
}

async function finish(
  client: PoolClient,
  runId: string,
  r: {
    status: Exclude<ProcessingOutcome, 'skipped'>;
    method?: string;
    pages?: number | null;
    chars?: number;
    warnings?: string[];
    error?: string;
    integrityOk?: boolean | null;
  },
): Promise<void> {
  await client.query(
    `update contracts.document_processing_runs
     set status = $2, method = coalesce($3, method), pages = $4, chars = $5,
       warnings = coalesce($6::text[], warnings), error = $7,
       integrity_ok = coalesce($8, integrity_ok), finished_at = now()
     where id = $1 and status in ('aguardando', 'processando')`,
    [
      runId,
      r.status,
      r.method ?? null,
      r.pages ?? null,
      r.chars ?? null,
      r.warnings ?? null,
      r.error ?? null,
      r.integrityOk ?? null,
    ],
  );
}

async function withTenant<T>(
  pool: Pool,
  tenantId: string,
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query("select set_config('app.tenant_id', $1, true)", [tenantId]);
    const out = await work(client);
    await client.query('commit');
    return out;
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
