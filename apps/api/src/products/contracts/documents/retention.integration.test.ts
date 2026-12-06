import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';

/**
 * Fase 10, entrega 4: temporalidade (elegibilidade, prestação de contas julgada) e listagem de
 * eliminação aprovada fora do sistema, sem apagar arquivo.
 */
const ADMIN = 'admin@norte.exemplo.invalid';
const CONTRATOS = 'contratos@norte.exemplo.invalid';
const CONSULTA = 'consulta@norte.exemplo.invalid';
const SUL = 'admin@sul.exemplo.invalid';
const PDF = Buffer.from('%PDF-1.7\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n');

let t: InspectionTestApp;
let documentId = '';
let categoryId = '';

/** Quem tem vínculo nos dois órgãos de exemplo escolhe o órgão pelo cabeçalho. */
const headers = async (email: string) => ({
  ...(await t.auth(email)),
  'X-Tenant': email.includes('@sul.') ? 'exemplo-sul' : 'exemplo-norte',
});
const http = () => request(t.app.getHttpServer());
const api = {
  del: async (email: string, url: string) =>
    http()
      .delete(url)
      .set(await headers(email)),
  get: async (email: string, url: string) =>
    http()
      .get(url)
      .set(await headers(email)),
  post: async (email: string, url: string, body: object = {}) =>
    http()
      .post(url)
      .set(await headers(email))
      .send(body),
  patch: async (email: string, url: string, body: object) =>
    http()
      .patch(url)
      .set(await headers(email))
      .send(body),
  upload: async (
    email: string,
    url: string,
    data: object,
    file?: { buf: Buffer; name: string },
  ) => {
    const r = http()
      .post(url)
      .set(await headers(email))
      .field('dados', JSON.stringify(data));
    return file ? r.attach('arquivo', file.buf, file.name) : r;
  },
};

const ok = (res: { status: number; body: unknown }, status = 201) =>
  expect(res.status, JSON.stringify(res.body)).toBe(status);

const situation = async (s: string) =>
  (await api.get(ADMIN, `/v1/document-retention?situation=${s}&pageSize=100`)).body.items.map(
    (r: { document: { id: string } }) => r.document.id,
  ) as string[];

beforeAll(async () => {
  t = await startInspectionTestApp();
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

describe('temporalidade e listagem de eliminação', () => {
  it('calcula a elegibilidade: temporalidade, prestação de contas e contrato vigente', async () => {
    const cats = await api.get(ADMIN, '/v1/document-categories');
    const cat =
      cats.body.items.find((c: { code: string }) => c.code !== 'contratos') ?? cats.body.items[0];
    categoryId = cat.id;
    ok(
      await api.patch(ADMIN, `/v1/document-categories/${categoryId}`, {
        currentRetentionYears: 2,
        intermediateRetentionYears: 3,
        finalDestination: 'eliminacao',
        retentionBasis: 'Tabela de temporalidade do órgão',
        reason: 'Tabela aprovada pela comissão',
      }),
      200,
    );
    const res = await api.upload(
      CONTRATOS,
      '/v1/general-documents',
      { kind: 'oficio', title: 'Ofício antigo', documentDate: '2015-03-10', categoryId },
      { buf: PDF, name: 'oficio.pdf' },
    );
    ok(res);
    documentId = res.body.documentId;

    const row = (
      await api.get(ADMIN, `/v1/document-retention?categoryId=${categoryId}`)
    ).body.items.find((r: { document: { id: string } }) => r.document.id === documentId);
    expect(row).toMatchObject({
      baseDate: '2015-03-10',
      eligibleOn: '2020-03-10',
      finalDestination: 'eliminacao',
      blocker: 'contas_nao_julgadas',
    });
    expect((await api.get(CONSULTA, '/v1/document-retention')).status).toBe(403);

    const fy = await api.post(ADMIN, '/v1/fiscal-year-accounts', {
      year: 2015,
      judgedOn: '2017-06-30',
      reference: 'Acórdão TCE 123/2017',
    });
    ok(fy);
    expect(
      (
        await api.post(ADMIN, '/v1/fiscal-year-accounts', {
          year: 2015,
          judgedOn: '2017-06-30',
          reference: 'Repetido',
        })
      ).status,
    ).toBe(409);
    expect(await situation('elegivel')).toContain(documentId);

    // vinculado a contrato vigente, deixa de ser elegível
    const contractId = await t.contractOf('001/2026');
    const link = await api.post(CONTRATOS, `/v1/documents/${documentId}/links`, {
      target: 'contract',
      targetId: contractId,
    });
    ok(link);
    expect(await situation('contrato_vigente')).toContain(documentId);
    ok(await api.del(CONTRATOS, `/v1/document-links/${link.body.id}`), 200);
    expect(await situation('elegivel')).toContain(documentId);
  });

  it('monta, submete e registra a decisão sem apagar o arquivo', async () => {
    const created = await api.post(ADMIN, '/v1/retention-listings', {
      description: 'Ofícios de 2015',
      documentIds: [documentId],
    });
    ok(created);
    expect(created.body).toMatchObject({ status: 'rascunho', items: 1 });
    expect(created.body.number).toMatch(/^ELIM-\d{4}-001$/);
    expect(await situation('em_listagem')).toContain(documentId);
    const twice = await api.post(ADMIN, '/v1/retention-listings', {
      description: 'Outra listagem',
      documentIds: [documentId],
    });
    expect(twice.status).toBe(409);

    const submitted = await api.post(ADMIN, `/v1/retention-listings/${created.body.id}/submit`);
    ok(submitted);
    expect(submitted.body.status).toBe('submetida');
    const doc = await api.get(ADMIN, `/v1/documents/${documentId}`);
    expect(doc.body.lifecycleStatus).toBe('destinacao_proposta');
    // submetida não muda mais os itens
    expect(
      (
        await api.del(
          ADMIN,
          `/v1/retention-listings/${created.body.id}/items/${submitted.body.itemsList[0].id}`,
        )
      ).status,
    ).toBe(409);

    // não aprovada: volta à situação anterior e fica elegível de novo
    const rejected = await api.post(ADMIN, `/v1/retention-listings/${created.body.id}/decision`, {
      decision: 'rejeitada',
      decidedOn: '2026-11-30',
      reference: 'Ata da comissão 4/2026',
    });
    ok(rejected);
    expect((await api.get(ADMIN, `/v1/documents/${documentId}`)).body.lifecycleStatus).toBe(
      'ativo',
    );
    expect(await situation('elegivel')).toContain(documentId);
    expect(
      (
        await api.post(ADMIN, `/v1/retention-listings/${created.body.id}/decision`, {
          decision: 'aprovada',
          decidedOn: '2026-11-30',
          reference: 'Mudança de ideia',
        })
      ).status,
    ).toBe(409);

    const second = await api.post(ADMIN, '/v1/retention-listings', {
      description: 'Ofícios de 2015, segunda proposta',
      documentIds: [documentId],
    });
    ok(second);
    ok(await api.post(ADMIN, `/v1/retention-listings/${second.body.id}/submit`));
    const approved = await api.post(ADMIN, `/v1/retention-listings/${second.body.id}/decision`, {
      decision: 'aprovada',
      decidedOn: '2026-12-01',
      reference: 'Termo de eliminação 1/2026',
    });
    ok(approved);
    expect(approved.body.status).toBe('aprovada');
    const after = await api.get(ADMIN, `/v1/documents/${documentId}`);
    expect(after.body.lifecycleStatus).toBe('destinacao_proposta');
    expect(after.body.lifecycleReason).toMatch(/Termo de eliminação 1\/2026/);
    // o arquivo continua guardado
    ok(await api.get(ADMIN, `/v1/documents/${documentId}/file`), 200);
    const listed = await api.get(ADMIN, '/v1/retention-listings');
    expect(listed.body.items.map((l: { status: string }) => l.status)).toEqual([
      'aprovada',
      'rejeitada',
    ]);
  });

  it('guarda permanente e documento não elegível não entram', async () => {
    ok(
      await api.patch(ADMIN, `/v1/document-categories/${categoryId}`, {
        finalDestination: 'guarda_permanente',
        reason: 'Revisão da tabela',
      }),
      200,
    );
    const res = await api.upload(
      CONTRATOS,
      '/v1/general-documents',
      { kind: 'oficio', title: 'Ofício histórico', documentDate: '2015-05-10', categoryId },
      { buf: PDF, name: 'historico.pdf' },
    );
    ok(res);
    expect(await situation('guarda_permanente')).toContain(res.body.documentId);
    const refused = await api.post(ADMIN, '/v1/retention-listings', {
      description: 'Tentativa',
      documentIds: [res.body.documentId],
    });
    expect(refused.status).toBe(409);
    expect(refused.body.problems).toEqual([
      { documentId: res.body.documentId, reason: 'guarda_permanente' },
    ]);
  });

  it('isola os órgãos', async () => {
    expect((await api.get(SUL, '/v1/retention-listings')).status).toBe(403);
  });
});
