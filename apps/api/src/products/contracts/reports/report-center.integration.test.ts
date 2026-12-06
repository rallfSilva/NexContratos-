import type { ReportCatalog, ReportIssuance } from '@nexmind/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';

/**
 * Fase 10, entrega 7: central de relatórios. Catálogo por categoria com disponibilidade,
 * emissão em PDF pela esteira do worker (com alcance congelado), XLSX e CSV na hora com
 * cabeçalho e proteção de fórmula, histórico de emissões (`report_issuances`) e conferência.
 */
const ADMIN = 'admin@norte.exemplo.invalid';
const CONTRATOS = 'contratos@norte.exemplo.invalid';
const FISCAL = 'fiscal.adm@norte.exemplo.invalid';
const CONTROLE = 'controle@norte.exemplo.invalid';
const SUL = 'admin@sul.exemplo.invalid';

let t: InspectionTestApp;
let merenda = '';

const headers = async (email: string) => ({
  ...(await t.auth(email)),
  'X-Tenant': email.includes('@sul.') ? 'exemplo-sul' : 'exemplo-norte',
});
const http = () => request(t.app.getHttpServer());
const get = async (email: string, url: string) =>
  http()
    .get(url)
    .set(await headers(email));
const post = async (email: string, url: string, body: object) =>
  http()
    .post(url)
    .set(await headers(email))
    .send(body);
const ok = (res: { status: number; body: unknown }, status = 200) =>
  expect(res.status, JSON.stringify(res.body)).toBe(status);
const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

beforeAll(async () => {
  t = await startInspectionTestApp();
  merenda = await t.contractOf('014/2026');
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

describe('central de relatórios', () => {
  it('lista o catálogo por categoria, com os existentes e os novos', async () => {
    const res = await get(CONTRATOS, '/v1/reports/catalog');
    ok(res);
    const catalog = res.body as ReportCatalog;
    const codes = catalog.categories.map((c) => c.code);
    expect(codes).toEqual([
      'contratos',
      'execucao',
      'fiscalizacao',
      'alteracoes',
      'atas',
      'documentos',
      'tarefas',
    ]);
    const all = catalog.categories.flatMap((c) => c.items);
    // 6 financeiros, 5 de fiscalização, 2 de alterações, 6 de atas, minuta e 22 novos
    expect(all).toHaveLength(42);
    const relacao = all.find((i) => i.kind === 'contratos_relacao')!;
    expect(relacao).toMatchObject({ available: true, formats: ['pdf', 'xlsx', 'csv'] });
    expect(all.find((i) => i.kind === 'financeiro_notas')).toMatchObject({
      endpoint: '/v1/finance/reports',
      href: '/financeiro/relatorios',
    });
    expect(all.find((i) => i.kind === 'contratos_historico')!.requiresContract).toBe(true);

    // sem a permissão da central
    expect((await get(SUL, '/v1/reports/catalog')).status).toBe(200);
  });

  it('emite o PDF pela esteira com o alcance de quem pede, e lista nas emissões', async () => {
    const res = await post(FISCAL, '/v1/reports', { kind: 'contratos_relacao' });
    ok(res, 201);
    const issued = res.body as ReportIssuance;
    expect(issued).toMatchObject({
      kind: 'contratos_relacao',
      status: 'pendente',
      category: 'contratos',
      downloadable: true,
    });
    expect(issued.verificationCode).toMatch(/^[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/);
    const row = await t.one<{ filters: { contractIds: string[] | null } }>(
      'select filters from contracts.report_issuances where id = $1',
      [issued.id],
    );
    // o fiscal administrativo só vê o contrato em que está designado
    expect(row.filters.contractIds).toHaveLength(1);
    const outbox = await t.one<{ n: number }>(
      `select count(*)::int as n from core.outbox_events
       where event_type = 'contracts.report.requested' and payload->>'reportId' = $1`,
      [issued.id],
    );
    expect(outbox.n).toBe(1);

    // repetir enquanto pendente devolve a mesma emissão
    const again = await post(FISCAL, '/v1/reports', { kind: 'contratos_relacao' });
    expect(again.body.id).toBe(issued.id);

    const mine = await get(FISCAL, '/v1/reports/issuances');
    ok(mine);
    expect(mine.body.items.map((i: ReportIssuance) => i.id)).toContain(issued.id);
    // outra pessoa não vê nem baixa a emissão alheia; o controle interno vê todas
    expect((await get(CONTRATOS, `/v1/reports/issuances/${issued.id}`)).status).toBe(404);
    expect((await get(CONTRATOS, '/v1/reports/issuances?scope=todas')).status).toBe(403);
    const all = await get(CONTROLE, '/v1/reports/issuances?scope=todas');
    ok(all);
    const seen = all.body.items.find((i: ReportIssuance) => i.id === issued.id);
    expect(seen).toMatchObject({ downloadable: false });

    // pendente ainda não tem arquivo
    expect((await get(FISCAL, `/v1/reports/issuances/${issued.id}/file`)).status).toBe(409);

    // conferência do código depois de emitido (simula o worker)
    await t.owner.query(
      `with f as (
         insert into core.files (tenant_id, bucket, object_key, original_name, mime_type,
           size_bytes, sha256, status)
         select tenant_id, 'b', 'k/' || id, 'r.pdf', 'application/pdf', 10, repeat('a', 64), 'stored'
         from contracts.report_issuances where id = $1 returning id)
       update contracts.report_issuances set status = 'emitido', file_id = (select id from f),
         issued_at = now() where id = $1`,
      [issued.id],
    );
    const verify = await get(CONTRATOS, `/v1/reports/verify/${issued.verificationCode}`);
    ok(verify);
    expect(verify.body).toMatchObject({ valid: true, report: { kind: 'contratos_relacao' } });
    expect(verify.body.report.filters).toBeUndefined();
    expect((await get(SUL, `/v1/reports/verify/${issued.verificationCode}`)).body.valid).toBe(
      false,
    );

    // a visão de compatibilidade lê a tabela renomeada
    const view = await t.one<{ n: number }>(
      'select count(*)::int as n from contracts.inspection_reports where id = $1',
      [issued.id],
    );
    expect(view.n).toBe(1);
  });

  it('exporta XLSX e CSV com cabeçalho, alcance e proteção de fórmula', async () => {
    await t.owner.query(
      `update contracts.contracts set object = '=HYPERLINK("http://x")' || object
      where id = $1`,
      [merenda],
    );
    const csv = await http()
      .get('/v1/reports/export?kind=contratos_relacao&format=csv')
      .set(await headers(CONTRATOS))
      .buffer(true)
      .parse(binary);
    ok(csv);
    expect(csv.headers['content-type']).toContain('text/csv');
    const text = (csv.body as Buffer).toString('utf8');
    expect(text.startsWith('﻿')).toBe(true);
    expect(text).toContain('Relatório;Relação geral de contratos');
    expect(text).toContain('Responsável;');
    expect(text).toContain('014/2026');
    expect(text).toContain(`"'=HYPERLINK(""http://x"")`);

    const xlsx = await http()
      .get('/v1/reports/export?kind=contratos_situacao&format=xlsx')
      .set(await headers(CONTRATOS))
      .buffer(true)
      .parse(binary);
    ok(xlsx);
    expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');

    // o fiscal só exporta o contrato designado
    const scoped = await http()
      .get('/v1/reports/export?kind=contratos_relacao&format=csv')
      .set(await headers(FISCAL))
      .buffer(true)
      .parse(binary);
    ok(scoped);
    expect((scoped.body as Buffer).toString('utf8')).not.toContain('014/2026');
    await t.owner.query(
      `update contracts.contracts set object = substr(object, 23) where id = $1`,
      [merenda],
    );
  });

  it('exige a leitura da área, o contrato quando necessário e o módulo ativo', async () => {
    const missing = await post(CONTRATOS, '/v1/reports', { kind: 'contratos_historico' });
    expect(missing.status).toBe(422);
    const history = await post(CONTRATOS, '/v1/reports', {
      kind: 'contratos_historico',
      contractId: merenda,
    });
    ok(history, 201);
    expect(history.body.title).toBe('Histórico do contrato (contrato 014/2026)');
    // fiscal não lê documentos sem a permissão da área documental? lê os do contrato designado
    const docs = await post(ADMIN, '/v1/reports', { kind: 'documentos_categoria' });
    ok(docs, 201);
    const tasks = await post(ADMIN, '/v1/reports', { kind: 'tarefas_andamento' });
    ok(tasks, 201);
    const filters = await t.one<{ filters: { instanceIds: string[] | null } }>(
      'select filters from contracts.report_issuances where id = $1',
      [tasks.body.id],
    );
    expect(Array.isArray(filters.filters.instanceIds)).toBe(true);
    // módulo não contratado no órgão do sul
    const sul = await post(SUL, '/v1/reports', { kind: 'documentos_vencidos' });
    expect([403, 404]).toContain(sul.status);
  });
});
