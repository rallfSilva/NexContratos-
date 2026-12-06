import { createHash } from 'node:crypto';
import type { AiDocumentSearchResult, AiIndexOverview } from '@nexmind/contracts';
import { AI_TERMS_VERSION, indexDocument, type WithQuery } from '@nexmind/database/ai';
import type { AiProviders } from '@nexmind/shared/ai';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';
import { AI_PROVIDERS } from './ai.service';

/** Fase 12, entrega 2: busca por sentido com alcance e acompanhamento da indexação. */
const ADMIN = 'admin@norte.exemplo.invalid';
const CONTRATOS = 'contratos@norte.exemplo.invalid';
const JURIDICO = 'juridico@norte.exemplo.invalid';

let t: InspectionTestApp;
let tenantId: string;
let providers: AiProviders;
const docs: Record<string, string> = {};

const withQ: WithQuery = async (work) => {
  const client = await t.owner.connect();
  try {
    await client.query('begin');
    await client.query("select set_config('app.tenant_id', $1, true)", [tenantId]);
    const out = await work(async (text, params = []) => (await client.query(text, params)).rows);
    await client.query('commit');
    return out;
  } catch (e) {
    await client.query('rollback');
    throw e;
  } finally {
    client.release();
  }
};

let seq = 0;
async function doc(
  title: string,
  text: string,
  opts: { kind?: string; access?: 'restrito' | 'sigiloso' } = {},
) {
  seq += 1;
  const id = await withQ(async (q) => {
    const [file] = await q<{ id: string }>(
      `insert into core.files (tenant_id, bucket, object_key, original_name, mime_type,
         size_bytes, sha256, status)
       values ($1, 'teste', $2, 'doc.pdf', 'application/pdf', 10, $3, 'stored') returning id`,
      [tenantId, `${tenantId}/busca-${seq}`, createHash('sha256').update(`b${seq}`).digest('hex')],
    );
    const [g] = await q<{ id: string }>(
      `insert into contracts.general_documents (tenant_id, kind, title, file_id)
       values ($1, $2, $3, $4) returning id`,
      [tenantId, opts.kind ?? 'outro', title, file!.id],
    );
    const [i] = await q<{ id: string }>(
      `update contracts.document_index set extracted_text = $2, page_offsets = '{0}',
         access_level = coalesce($3, access_level),
         access_basis = case when $3 is null then access_basis else 'Hipótese legal de teste' end
       where general_document_id = $1 returning id`,
      [g!.id, text, opts.access ?? null],
    );
    return i!.id;
  });
  await indexDocument(withQ, providers.embedding, id);
  return id;
}

const search = (email: string, q: string, extra = '') =>
  t.get(email, `/v1/ai/documents/search?q=${encodeURIComponent(q)}${extra}`);

beforeAll(async () => {
  t = await startInspectionTestApp({ AI_TEXT_PROVIDER: 'fake', AI_EMBEDDING_PROVIDER: 'fake' });
  tenantId = (
    await t.one<{ id: string }>(`select id from core.tenants where slug = 'exemplo-norte'`)
  ).id;
  providers = t.app.get<AiProviders>(AI_PROVIDERS);
  await t.owner.query(
    `insert into core.ai_tenant_settings (tenant_id, features, monthly_budget_brl, terms_version,
       terms_accepted_at) values ($1, '{documentos}', 100, $2, now())`,
    [tenantId, AI_TERMS_VERSION],
  );
  await t.owner.query(
    `insert into core.ai_model_prices (provider, model, currency, input_per_mtok, output_per_mtok,
       valid_from) values ('simulador', 'simulador-embedding', 'BRL', 1, 0, '2026-01-01')`,
  );
  docs.multa = await doc(
    'Parecer sobre penalidades',
    'Aplicação de multa moratória por atraso na entrega dos medicamentos, conforme cláusula ' +
      'décima. Responsável CPF 529.982.247-25.',
  );
  docs.limpeza = await doc(
    'Termo de referência da limpeza',
    'Serviços contínuos de limpeza e conservação predial das escolas municipais.',
  );
  docs.restrito = await doc(
    'Nota técnica restrita',
    'Atraso na entrega e multa aplicada ao fornecedor de medicamentos (análise preliminar).',
    { access: 'restrito' },
  );
  docs.sigiloso = await doc(
    'Relatório sigiloso',
    'Multa por atraso na entrega de medicamentos, com dados pessoais.',
    { access: 'sigiloso' },
  );
  docs.decreto = await doc(
    'Decreto municipal de sanções',
    'Regulamenta a aplicação de multa e demais sanções administrativas nos contratos.',
    { kind: 'normativo' },
  );
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

describe('busca por sentido', () => {
  it('acha pelo sentido, com trecho, página e CPF mascarado, e registra o uso', async () => {
    const res = await search(CONTRATOS, 'multa por atraso na entrega');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const r = res.body as AiDocumentSearchResult;
    expect(r.mode).toBe('sentido');
    expect(r.notice).toBeNull();
    const ids = r.items.map((i) => i.documentId);
    expect(ids).toContain(docs.multa);
    expect(ids).not.toContain(docs.limpeza);
    const multa = r.items.find((i) => i.documentId === docs.multa)!;
    expect(multa.passages[0]).toMatchObject({ pageStart: 1 });
    expect(multa.passages[0]!.excerpt).toContain('***.***.***-25');
    expect(JSON.stringify(r)).not.toContain('529.982.247');
    const usage = await t.one<{ n: number }>(
      `select count(*)::int as n from core.ai_requests where operation = 'busca' and status = 'ok'`,
    );
    expect(usage.n).toBe(1);
  });

  it('respeita o alcance: restrito só para quem pode, sigiloso sem concessão nunca', async () => {
    const contratos = (await search(CONTRATOS, 'multa por atraso na entrega'))
      .body as AiDocumentSearchResult;
    expect(contratos.items.map((i) => i.documentId)).toContain(docs.restrito);
    expect(contratos.items.map((i) => i.documentId)).not.toContain(docs.sigiloso);
    const juridico = await search(JURIDICO, 'multa por atraso na entrega');
    expect(juridico.status, JSON.stringify(juridico.body)).toBe(200);
    const ids = (juridico.body as AiDocumentSearchResult).items.map((i) => i.documentId);
    expect(ids).toContain(docs.multa);
    expect(ids).not.toContain(docs.restrito);
    expect(ids).not.toContain(docs.sigiloso);
  });

  it('o sigiloso nem chegou ao provedor', () => {
    const fake = providers.embedding as unknown as { calls: { texts: string[] }[] };
    const sent = fake.calls.flatMap((c) => c.texts).join(' ');
    expect(sent).not.toContain('dados pessoais');
    expect(sent).not.toContain('análise preliminar');
  });

  it('filtra a base normativa', async () => {
    const r = (await search(CONTRATOS, 'sanções e multa', '&normative=true'))
      .body as AiDocumentSearchResult;
    expect(r.items.map((i) => i.documentId)).toEqual([docs.decreto]);
  });

  it('documento removido sai da busca na hora', async () => {
    const gone = await doc('Ofício removido', 'Multa por atraso na entrega do ofício removido.');
    await t.owner.query(
      `update contracts.general_documents set deleted_at = now()
       where id = (select general_document_id from contracts.document_index where id = $1)`,
      [gone],
    );
    const r = (await search(CONTRATOS, 'ofício removido multa')).body as AiDocumentSearchResult;
    expect(r.items.map((i) => i.documentId)).not.toContain(gone);
  });

  it('sem IA disponível cai para palavras e diz por quê', async () => {
    await t.owner.query(`update core.ai_tenant_settings set features = '{}' where tenant_id = $1`, [
      tenantId,
    ]);
    const res = await search(CONTRATOS, 'multa atraso');
    expect(res.status).toBe(200);
    const r = res.body as AiDocumentSearchResult;
    expect(r.mode).toBe('palavras');
    expect(r.notice).toMatch(/palavras/);
    expect(r.items.map((i) => i.documentId)).toContain(docs.multa);
    await t.owner.query(
      `update core.ai_tenant_settings set features = '{documentos}' where tenant_id = $1`,
      [tenantId],
    );
  });

  it('quem não usa IA não busca por sentido', async () => {
    expect((await search(ADMIN, 'multa')).status).toBe(403);
  });
});

describe('acompanhamento da indexação', () => {
  it('mostra a situação e só a administração vê', async () => {
    const res = await t.get(ADMIN, '/v1/ai/documents/index');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const o = res.body as AiIndexOverview;
    expect(o.embeddingConfigured).toBe(true);
    const by = Object.fromEntries(o.byStatus.map((s) => [s.status, s.documents]));
    expect(by.indexado).toBeGreaterThanOrEqual(3);
    expect(by.somente_texto).toBe(2);
    expect((await t.get(CONTRATOS, '/v1/ai/documents/index')).status).toBe(403);
  });

  it('reindexação em lote vira eventos para o worker, com auditoria', async () => {
    const res = await t.post(ADMIN, '/v1/ai/documents/reindex', { scope: 'todos' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.queued).toBeGreaterThanOrEqual(5);
    const events = await t.one<{ n: number }>(
      `select count(*)::int as n from core.outbox_events
       where event_type = 'contracts.ai.document_index_requested' and actor_user_id is not null`,
    );
    expect(events.n).toBe(res.body.queued);
    const bad = await t.post(ADMIN, '/v1/ai/documents/reindex', { scope: 'tudo' });
    expect(bad.status).toBe(422);
  });
});
