import { createHash } from 'node:crypto';
import { createDatabase } from '@nexmind/database';
import { startTestDatabase, type TestDatabase } from '@nexmind/database/testing';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_EXTRACT_OPTIONS } from './extract.js';
import {
  type DocumentProcessingDeps,
  FilePendingError,
  markProcessingFailed,
  processDocumentRun,
} from './process.js';
import { pdfWithText } from './testing.js';

/** Fase 10, entrega 3: processamento dos arquivos do índice no worker. */
let db: TestDatabase;
let app: ReturnType<typeof createDatabase>;
let su: pg.Pool;
let norte: string;
const objects = new Map<string, Buffer>();

beforeAll(async () => {
  db = await startTestDatabase();
  app = createDatabase({ connectionString: db.appUrl, max: 3 });
  su = new pg.Pool({ connectionString: db.superuserUrl, max: 1 });
  norte = db.tenants.find((t) => t.slug === 'exemplo-norte')!.id;
}, 180_000);

afterAll(async () => {
  await app?.pool.end();
  await su?.end();
  await db?.stop();
});

const deps = (over: Partial<DocumentProcessingDeps> = {}): DocumentProcessingDeps => ({
  getObject: async (_bucket, key) => objects.get(key)!,
  extract: { ...DEFAULT_EXTRACT_OPTIONS, ocr: null },
  maxBytes: 10 * 1024 * 1024,
  timeoutMs: 30_000,
  ...over,
});

const PARECER = pdfWithText([
  'Parecer juridico sobre o Contrato no 001/2026',
  'Contratada CNPJ 11.222.333/0001-81, valor global de R$ 12.345,67.',
  'Fiscal CPF 529.982.247-25. Processo no 2026.0001.15/2026, emitido em 10/03/2026.',
]);

let seq = 0;
/** Inclui um documento avulso (o gatilho indexa e pede o processamento). */
async function generalDocument(content: Buffer, status = 'stored', sha?: string) {
  seq += 1;
  const client = await su.connect();
  try {
    await client.query('begin');
    await client.query("select set_config('app.tenant_id', $1, true)", [norte]);
    const key = `${norte}/proc-${seq}`;
    objects.set(key, content);
    const file = (
      await client.query<{ id: string }>(
        `insert into core.files (tenant_id, bucket, object_key, original_name, mime_type,
           size_bytes, sha256, status)
         values ($1, 'teste', $2, 'parecer.pdf', 'application/pdf', $3, $4, $5) returning id`,
        [
          norte,
          key,
          content.length,
          sha ?? createHash('sha256').update(content).digest('hex'),
          status,
        ],
      )
    ).rows[0]!;
    const doc = (
      await client.query<{ id: string }>(
        `insert into contracts.general_documents (tenant_id, kind, title, file_id)
         values ($1, 'parecer_juridico', $2, $3) returning id`,
        [norte, `Parecer ${seq}`, file.id],
      )
    ).rows[0]!;
    await client.query('commit');
    const row = (
      await client.query<{ index_id: string; run_id: string }>(
        `select i.id as index_id, r.id as run_id from contracts.document_index i
         join contracts.document_processing_runs r on r.document_id = i.id
         where i.general_document_id = $1`,
        [doc.id],
      )
    ).rows[0]!;
    return { fileId: file.id, generalId: doc.id, indexId: row.index_id, runId: row.run_id, key };
  } finally {
    client.release();
  }
}

const runOf = async (id: string) =>
  (
    await su.query<{
      status: string;
      method: string | null;
      warnings: string[];
      error: string | null;
      integrity_ok: boolean | null;
      attempts: number;
      chars: number | null;
    }>(`select * from contracts.document_processing_runs where id = $1`, [id])
  ).rows[0]!;

describe('processamento dos documentos', () => {
  it('o índice pede o processamento e publica o evento', async () => {
    const d = await generalDocument(PARECER);
    expect((await runOf(d.runId)).status).toBe('aguardando');
    const { rows } = await su.query(
      `select payload from core.outbox_events where event_type = 'contracts.document.process_requested'
       and payload->>'runId' = $1`,
      [d.runId],
    );
    expect(rows[0].payload).toEqual({ runId: d.runId, documentId: d.indexId });
    // pedido repetido devolve o mesmo
    const again = await su.query<{ id: string }>(
      `select contracts.request_document_processing($1, 'manual', null) as id`,
      [d.indexId],
    );
    expect(again.rows[0]!.id).toBe(d.runId);
  });

  it('extrai o texto, os campos e torna o conteúdo pesquisável', async () => {
    const d = await generalDocument(PARECER);
    const r = await processDocumentRun(app.pool, deps(), { tenantId: norte, runId: d.runId });
    expect(r).toMatchObject({ outcome: 'concluido', method: 'texto' });
    const run = await runOf(d.runId);
    expect(run).toMatchObject({ status: 'concluido', integrity_ok: true, attempts: 1 });
    // com o NexMind AI no plano, o documento vai para a fila de indexação
    const ai = await su.query(
      `select 1 from core.outbox_events where event_type = 'contracts.ai.document_index_requested'
         and payload->>'documentId' = $1`,
      [d.indexId],
    );
    expect(ai.rowCount).toBe(1);
    const { rows: fields } = await su.query<{ field_type: string; value: string; status: string }>(
      `select field_type, value, status from contracts.document_extracted_fields
       where run_id = $1 order by field_type, value`,
      [d.runId],
    );
    expect(fields).toEqual(
      expect.arrayContaining([
        { field_type: 'cnpj', value: '11222333000181', status: 'automatico' },
        { field_type: 'cpf', value: '52998224725', status: 'automatico' },
        { field_type: 'valor', value: '12345.67', status: 'automatico' },
        { field_type: 'contrato', value: '001/2026', status: 'automatico' },
        { field_type: 'data', value: '2026-03-10', status: 'automatico' },
      ]),
    );
    const hit = await su.query(
      `select 1 from contracts.document_index
       where id = $1 and search_vector @@ websearch_to_tsquery('core.portuguese_unaccent', 'contratada global')`,
      [d.indexId],
    );
    expect(hit.rowCount).toBe(1);
    // a divisão por página fica guardada para a citação (fase 12)
    const pages = await su.query<{ page_offsets: number[] }>(
      `select page_offsets from contracts.document_index where id = $1`,
      [d.indexId],
    );
    expect(pages.rows[0]!.page_offsets).toEqual([0]);

    // repetir o job não refaz
    expect(await processDocumentRun(app.pool, deps(), { tenantId: norte, runId: d.runId })).toEqual(
      { outcome: 'skipped' },
    );
    // o valor achado não muda; a correção fica ao lado
    await expect(
      su.query(`update contracts.document_extracted_fields set value = '1' where run_id = $1`, [
        d.runId,
      ]),
    ).rejects.toThrow(/não pode ser alterado/);
  });

  it('espera o antivírus, confere a integridade e falha sem travar', async () => {
    const pending = await generalDocument(PARECER, 'pending');
    await expect(
      processDocumentRun(app.pool, deps(), { tenantId: norte, runId: pending.runId }),
    ).rejects.toBeInstanceOf(FilePendingError);
    await markProcessingFailed(app.pool, { tenantId: norte, runId: pending.runId }, 'esgotou');
    expect((await runOf(pending.runId)).status).toBe('falha');

    const tampered = await generalDocument(PARECER, 'stored', 'c'.repeat(64));
    const r = await processDocumentRun(app.pool, deps(), {
      tenantId: norte,
      runId: tampered.runId,
    });
    expect(r.outcome).toBe('falha');
    expect(await runOf(tampered.runId)).toMatchObject({ status: 'falha', integrity_ok: false });

    const broken = await generalDocument(Buffer.from('%PDF-1.4 corrompido'));
    expect(
      (await processDocumentRun(app.pool, deps(), { tenantId: norte, runId: broken.runId }))
        .outcome,
    ).toBe('falha');
    expect((await runOf(broken.runId)).error).toMatch(/corrompido/);

    const slow = await generalDocument(PARECER);
    const r2 = await processDocumentRun(
      app.pool,
      deps({
        extract: {
          ...DEFAULT_EXTRACT_OPTIONS,
          ocr: { image: async () => '', pdf: () => new Promise(() => undefined) },
          minCharsPerPage: 10_000,
        },
        timeoutMs: 200,
      }),
      { tenantId: norte, runId: slow.runId },
    );
    expect(r2).toMatchObject({ outcome: 'falha', error: expect.stringMatching(/tempo esgotado/) });
  });

  it('OCR desligado conclui com ressalva', async () => {
    const scanned = await generalDocument(pdfWithText([]));
    const r = await processDocumentRun(app.pool, deps(), {
      tenantId: norte,
      runId: scanned.runId,
    });
    expect(r.outcome).toBe('concluido_ressalvas');
    expect(await runOf(scanned.runId)).toMatchObject({
      method: 'sem_texto',
      warnings: ['ocr_desativado'],
    });
  });

  it('nova versão ganha pedido próprio', async () => {
    const d = await generalDocument(PARECER);
    const client = await su.connect();
    try {
      await client.query('begin');
      await client.query("select set_config('app.tenant_id', $1, true)", [norte]);
      await client.query(
        `insert into contracts.general_documents (tenant_id, kind, title, file_id, supersedes_id,
           version_reason)
         select tenant_id, kind, title || ' v2', file_id, id, 'Correção' from contracts.general_documents
         where id = $1`,
        [d.generalId],
      );
      await client.query('commit');
    } finally {
      client.release();
    }
    // a linha antiga continua com o arquivo; o pedido dela segue válido e o da nova é outro
    const { rows } = await su.query<{ n: number }>(
      `select count(*)::int as n from contracts.document_processing_runs r
       join contracts.document_index i on i.id = r.document_id
       where i.chain_id = (select chain_id from contracts.document_index where id = $1)`,
      [d.indexId],
    );
    expect(rows[0]!.n).toBe(2);
  });
});
