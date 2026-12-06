import { createHash } from 'node:crypto';
import { AI_TERMS_VERSION } from '@nexmind/database/ai';
import { startTestDatabase, type TestDatabase } from '@nexmind/database/testing';
import { FakeEmbeddingProvider } from '@nexmind/shared/ai';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runAiIndexJob } from './index-documents.js';

/** Fase 12, entrega 2: fragmentos e embeddings dos documentos no worker. */
let db: TestDatabase;
let app: pg.Pool;
let su: pg.Pool;
let norte: string;

beforeAll(async () => {
  db = await startTestDatabase();
  app = new pg.Pool({ connectionString: db.appUrl, max: 3 });
  su = new pg.Pool({ connectionString: db.superuserUrl, max: 1 });
  norte = db.tenants.find((t) => t.slug === 'exemplo-norte')!.id;
  await su.query(
    `insert into core.ai_tenant_settings (tenant_id, features, monthly_budget_brl, terms_version,
       terms_accepted_at)
     values ($1, '{documentos}', 100, $2, now())`,
    [norte, AI_TERMS_VERSION],
  );
  await su.query(
    `insert into core.ai_model_prices (provider, model, currency, input_per_mtok, output_per_mtok,
       valid_from) values ('simulador', 'simulador-embedding', 'BRL', 1, 0, '2026-01-01')`,
  );
}, 180_000);

afterAll(async () => {
  await app?.end();
  await su?.end();
  await db?.stop();
});

const PAGES = [
  'Contrato de prestação de serviços de limpeza hospitalar. ' +
    'Cláusula primeira: o objeto é a limpeza das unidades de saúde. '.repeat(30),
  'Cláusula de penalidades: multa de dez por cento sobre o valor da parcela. ' +
    'Fiscal responsável CPF 529.982.247-25. '.repeat(20),
];

let seq = 0;
/** Documento avulso com texto já extraído (duas páginas). */
async function documentWithText(pages: string[] | null) {
  seq += 1;
  const client = await su.connect();
  try {
    await client.query('begin');
    await client.query("select set_config('app.tenant_id', $1, true)", [norte]);
    const file = (
      await client.query<{ id: string }>(
        `insert into core.files (tenant_id, bucket, object_key, original_name, mime_type,
           size_bytes, sha256, status)
         values ($1, 'teste', $2, 'contrato.pdf', 'application/pdf', 10, $3, 'stored')
         returning id`,
        [norte, `${norte}/ai-${seq}`, createHash('sha256').update(`f${seq}`).digest('hex')],
      )
    ).rows[0]!;
    const doc = (
      await client.query<{ id: string }>(
        `insert into contracts.general_documents (tenant_id, kind, title, file_id)
         values ($1, 'outro', $2, $3) returning id`,
        [norte, `Documento IA ${seq}`, file.id],
      )
    ).rows[0]!;
    const text = pages ? pages.join('\n\n') : null;
    const offsets = pages ? [0, pages[0]!.length + 2] : null;
    const index = (
      await client.query<{ id: string }>(
        `update contracts.document_index set extracted_text = $2, page_offsets = $3
         where general_document_id = $1 returning id`,
        [doc.id, text, offsets],
      )
    ).rows[0]!;
    await client.query('commit');
    return index.id;
  } finally {
    client.release();
  }
}

const job = (documentId: string) => ({ tenantId: norte, payload: { documentId } });
const state = async (id: string) =>
  (
    await su.query<{ status: string; chunks: number; embedded_chunks: number; detail: string }>(
      `select * from contracts.ai_document_index_state where document_id = $1`,
      [id],
    )
  ).rows[0]!;

describe('indexação para a busca por sentido', () => {
  it('fragmenta com página, calcula embeddings com CPF mascarado e registra o uso', async () => {
    const id = await documentWithText(PAGES);
    const fake = new FakeEmbeddingProvider();
    const r = await runAiIndexJob(app, fake, job(id));
    expect(r.status).toBe('indexado');
    expect(r.chunks).toBeGreaterThan(1);
    expect(r.embedded).toBe(r.chunks);
    const chunks = (
      await su.query<{ page_start: number; page_end: number; has: boolean; sv: boolean }>(
        `select page_start, page_end, embedding is not null as has, search_vector is not null as sv
         from contracts.ai_document_chunks where document_id = $1 order by ordinal`,
        [id],
      )
    ).rows;
    expect(chunks[0]!.page_start).toBe(1);
    expect(chunks.at(-1)!.page_end).toBe(2);
    expect(chunks.every((c) => c.has && c.sv)).toBe(true);
    const sent = fake.calls.flatMap((c) => c.texts).join(' ');
    expect(sent).not.toContain('529.982.247');
    expect(sent).toContain('***.***.***-25');
    expect(fake.calls.every((c) => c.kind === 'documento')).toBe(true);
    const usage = (
      await su.query<{ operation: string; sources: Record<string, string[]>; user_id: null }>(
        `select operation, sources, user_id from core.ai_requests where feature = 'documentos'`,
      )
    ).rows;
    expect(usage[0]).toMatchObject({ operation: 'indexacao', user_id: null });
    expect(usage[0]!.sources.documentos).toEqual([id]);
    expect(await state(id)).toMatchObject({ status: 'indexado', embedded_chunks: r.chunks });

    // de novo, sem mudança: nada vai ao provedor
    const again = new FakeEmbeddingProvider();
    expect((await runAiIndexJob(app, again, job(id))).status).toBe('indexado');
    expect(again.calls).toHaveLength(0);
  });

  it('sigiloso nunca vai ao provedor e perde os embeddings que tinha', async () => {
    const id = await documentWithText(PAGES);
    await runAiIndexJob(app, new FakeEmbeddingProvider(), job(id));
    await su.query(
      `update contracts.document_index set access_level = 'sigiloso',
         access_basis = 'Informação pessoal (art. 31 da Lei 12.527/2011)' where id = $1`,
      [id],
    );
    const fake = new FakeEmbeddingProvider();
    const r = await runAiIndexJob(app, fake, job(id));
    expect(r.status).toBe('somente_texto');
    expect(fake.calls).toHaveLength(0);
    const left = await su.query(
      `select 1 from contracts.ai_document_chunks where document_id = $1 and embedding is not null`,
      [id],
    );
    expect(left.rowCount).toBe(0);
    expect((await state(id)).detail).toMatch(/sigiloso/);
  });

  it('restrito só vai se o órgão permitir', async () => {
    const id = await documentWithText(PAGES);
    await su.query(
      `update contracts.document_index set access_level = 'restrito',
         access_basis = 'Documento preparatório' where id = $1`,
      [id],
    );
    const fake = new FakeEmbeddingProvider();
    expect((await runAiIndexJob(app, fake, job(id))).status).toBe('somente_texto');
    expect(fake.calls).toHaveLength(0);
    await su.query(
      `update core.ai_tenant_settings set allow_restricted = true where tenant_id = $1`,
      [norte],
    );
    expect((await runAiIndexJob(app, fake, job(id))).status).toBe('indexado');
    expect(fake.calls.length).toBeGreaterThan(0);
    await su.query(
      `update core.ai_tenant_settings set allow_restricted = false where tenant_id = $1`,
      [norte],
    );
  });

  it('sem provedor ou com a funcionalidade desligada fica pendente, com o motivo', async () => {
    const id = await documentWithText(PAGES);
    const none = await runAiIndexJob(app, null, job(id));
    expect(none).toMatchObject({ status: 'pendente' });
    expect((await state(id)).detail).toMatch(/pendente de configuração/);
    const chunks = await su.query(
      `select 1 from contracts.ai_document_chunks where document_id = $1`,
      [id],
    );
    expect(chunks.rowCount).toBeGreaterThan(0);

    await su.query(`update core.ai_tenant_settings set features = '{}' where tenant_id = $1`, [
      norte,
    ]);
    const off = await runAiIndexJob(app, new FakeEmbeddingProvider(), job(id));
    expect(off.status).toBe('pendente');
    expect((await state(id)).detail).toMatch(/desligad/i);
    await su.query(
      `update core.ai_tenant_settings set features = '{documentos}' where tenant_id = $1`,
      [norte],
    );
  });

  it('documento sem texto fica marcado; troca de modelo refaz só os embeddings', async () => {
    const empty = await documentWithText(null);
    expect((await runAiIndexJob(app, new FakeEmbeddingProvider(), job(empty))).status).toBe(
      'sem_texto',
    );

    const id = await documentWithText(PAGES);
    await runAiIndexJob(app, new FakeEmbeddingProvider(), job(id));
    const before = (
      await su.query<{ id: string }>(
        `select id from contracts.ai_document_chunks where document_id = $1 order by ordinal`,
        [id],
      )
    ).rows.map((r) => r.id);
    await su.query(
      `insert into core.ai_model_prices (provider, model, currency, input_per_mtok,
         output_per_mtok, valid_from) values ('simulador', 'outro-modelo', 'BRL', 1, 0, '2026-01-01')`,
    );
    const other = new FakeEmbeddingProvider();
    Object.defineProperty(other, 'model', { value: 'outro-modelo' });
    const r = await runAiIndexJob(app, other, job(id));
    expect(r.status).toBe('indexado');
    expect(other.calls.length).toBeGreaterThan(0);
    const after = (
      await su.query<{ id: string; embedding_model: string }>(
        `select id, embedding_model from contracts.ai_document_chunks where document_id = $1
         order by ordinal`,
        [id],
      )
    ).rows;
    expect(after.map((r) => r.id)).toEqual(before);
    expect(after.every((r) => r.embedding_model === 'outro-modelo')).toBe(true);
  });

  it('versão substituída sai do índice', async () => {
    const id = await documentWithText(PAGES);
    await runAiIndexJob(app, new FakeEmbeddingProvider(), job(id));
    // removido no cadastro de origem: o gatilho tira a linha da versão vigente
    await su.query(
      `update contracts.general_documents set deleted_at = now()
       where id = (select general_document_id from contracts.document_index where id = $1)`,
      [id],
    );
    expect((await runAiIndexJob(app, new FakeEmbeddingProvider(), job(id))).status).toBe(
      'ignorado',
    );
    const left = await su.query(
      `select 1 from contracts.ai_document_chunks where document_id = $1`,
      [id],
    );
    expect(left.rowCount).toBe(0);
  });
});
