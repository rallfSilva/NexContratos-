import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';

/**
 * Fase 10, entrega 2: central de documentos (índice transversal, avulsos com versões, metadados,
 * acesso restrito, vínculos, arquivamento, download auditado) e feriados do órgão.
 */
const ADMIN = 'admin@norte.exemplo.invalid';
const CONTRATOS = 'contratos@norte.exemplo.invalid';
const CONSULTA = 'consulta@norte.exemplo.invalid';
const CONTROLE = 'controle@norte.exemplo.invalid';
const SUL = 'admin@sul.exemplo.invalid';
const PDF = Buffer.from('%PDF-1.7\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n');
const PDF2 = Buffer.from('%PDF-1.7\n% versão 2\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n');

let t: InspectionTestApp;
let generalId = '';
let documentId = '';
let protocol = '';

/** Quem tem vínculo nos dois órgãos de exemplo escolhe o órgão pelo cabeçalho. */
const headers = async (email: string) => ({
  ...(await t.auth(email)),
  'X-Tenant': email.includes('@sul.') ? 'exemplo-sul' : 'exemplo-norte',
});
const http = () => request(t.app.getHttpServer());
const api = {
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

beforeAll(async () => {
  t = await startInspectionTestApp();
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

describe('central de documentos', () => {
  it('inclui documento avulso com protocolo e o indexa', async () => {
    const res = await api.upload(
      CONTRATOS,
      '/v1/general-documents',
      {
        kind: 'parecer_juridico',
        title: 'Parecer jurídico sobre a prorrogação da merenda',
        description: 'Análise da manutenção das condições de habilitação',
        documentNumber: 'PJ-15/2026',
        processNumber: '2026.0001',
        documentDate: '2026-03-10',
        tags: ['prorrogacao', 'merenda'],
      },
      { buf: PDF, name: 'parecer.pdf' },
    );
    ok(res);
    generalId = res.body.id;
    documentId = res.body.documentId;
    protocol = res.body.protocol;
    expect(protocol).toMatch(/^DOC-\d{4}-\d{6}$/);

    const detail = await api.get(CONTRATOS, `/v1/documents/${documentId}`);
    ok(detail, 200);
    expect(detail.body).toMatchObject({
      protocol,
      source: 'avulso',
      version: 1,
      isCurrent: true,
      accessLevel: 'interno',
      lifecycleStatus: 'ativo',
      tags: ['prorrogacao', 'merenda'],
    });
    expect(detail.body.file).toMatchObject({ name: 'parecer.pdf' });

    // sem arquivo
    const noFile = await api.upload(CONTRATOS, '/v1/general-documents', {
      kind: 'oficio',
      title: 'Ofício sem anexo',
    });
    expect(noFile.status).toBe(422);
    // consulta não inclui
    const viewer = await api.upload(
      CONSULTA,
      '/v1/general-documents',
      { kind: 'oficio', title: 'Ofício' },
      { buf: PDF, name: 'o.pdf' },
    );
    expect(viewer.status).toBe(403);
  });

  it('lista, pesquisa com e sem acento e mostra os indicadores', async () => {
    const list = await api.get(CONSULTA, '/v1/documents?source=avulso');
    ok(list, 200);
    expect(list.body.items.map((d: { id: string }) => d.id)).toContain(documentId);

    for (const q of ['parecer jurídico prorrogação', 'parecer juridico prorrogacao']) {
      const found = await api.get(CONTRATOS, `/v1/documents?q=${encodeURIComponent(q)}`);
      ok(found, 200);
      const hit = found.body.items.find((d: { id: string }) => d.id === documentId);
      expect(hit, q).toBeTruthy();
      expect(hit.snippet).toMatch(/«[^»]+»/);
    }
    const byProtocol = await api.get(CONTRATOS, `/v1/documents?q=${protocol}`);
    expect(byProtocol.body.items.map((d: { id: string }) => d.id)).toContain(documentId);
    const byTag = await api.get(CONTRATOS, '/v1/documents?tag=merenda');
    expect(byTag.body.items.map((d: { id: string }) => d.id)).toEqual([documentId]);

    const overview = await api.get(CONTRATOS, '/v1/documents/overview');
    ok(overview, 200);
    expect(overview.body.total).toBeGreaterThan(0);
    expect(overview.body.bySource.map((s: { source: string }) => s.source)).toContain('avulso');

    const search = await api.get(CONTRATOS, '/v1/search?q=prorrogacao');
    ok(search, 200);
    const docs = search.body.groups.find((g: { type: string }) => g.type === 'documentos');
    expect(JSON.stringify(docs)).toContain('Parecer jurídico');
  });

  it('nova versão mantém o protocolo e a restauração cria outra versão', async () => {
    const noReason = await api.upload(
      CONTRATOS,
      `/v1/general-documents/${generalId}/versions`,
      { title: 'Parecer revisto' },
      { buf: PDF2, name: 'parecer-v2.pdf' },
    );
    expect(noReason.status).toBe(422);

    const v2 = await api.upload(
      CONTRATOS,
      `/v1/general-documents/${generalId}/versions`,
      { title: 'Parecer jurídico revisto', reason: 'Correção da fundamentação' },
      { buf: PDF2, name: 'parecer-v2.pdf' },
    );
    ok(v2);
    const detail = await api.get(CONTRATOS, `/v1/documents/${v2.body.documentId}`);
    ok(detail, 200);
    expect(detail.body).toMatchObject({ protocol, version: 2, isCurrent: true });
    expect(detail.body.tags).toEqual(['prorrogacao', 'merenda']);
    expect(detail.body.versions).toHaveLength(2);

    // a anterior ficou substituída e não aparece na lista padrão
    const old = await api.get(CONTRATOS, `/v1/documents/${documentId}`);
    expect(old.body).toMatchObject({ isCurrent: false, originStatus: 'superseded' });
    const list = await api.get(CONTRATOS, '/v1/documents?tag=merenda');
    expect(list.body.items.map((d: { id: string }) => d.id)).toEqual([v2.body.documentId]);

    const restored = await api.post(CONTRATOS, `/v1/documents/${documentId}/restore`, {
      reason: 'Volta ao texto original',
    });
    ok(restored);
    expect(restored.body.version).toBe(3);
    const current = await t.one<{ id: string; version: number; file_id: string }>(
      `select i.id, i.version, g.file_id from contracts.document_index i
       join contracts.general_documents g on g.id = i.general_document_id
       where i.protocol = $1 and i.is_current`,
      [protocol],
    );
    const first = await t.one<{ file_id: string }>(
      `select file_id from contracts.general_documents where id = $1`,
      [generalId],
    );
    expect(current.version).toBe(3);
    expect(current.file_id).toBe(first.file_id);
    documentId = current.id;

    const again = await api.post(CONTRATOS, `/v1/documents/${documentId}/restore`, {
      reason: 'Já é a vigente',
    });
    expect(again.status).toBe(409);
  });

  it('acesso restrito exige motivo e esconde de quem não tem permissão ou concessão', async () => {
    const noReason = await api.patch(CONTRATOS, `/v1/documents/${documentId}`, {
      accessLevel: 'restrito',
    });
    expect(noReason.status).toBe(422);

    const restricted = await api.patch(CONTRATOS, `/v1/documents/${documentId}`, {
      accessLevel: 'restrito',
      reason: 'Contém dados pessoais de terceiros',
      competence: '2026-03',
    });
    ok(restricted, 200);
    expect(restricted.body).toMatchObject({ accessLevel: 'restrito', competence: '2026-03' });

    expect((await api.get(CONSULTA, `/v1/documents/${documentId}`)).status).toBe(404);
    expect((await api.get(CONTROLE, `/v1/documents/${documentId}`)).status).toBe(200);
    const hidden = await api.get(CONSULTA, '/v1/documents?tag=merenda');
    expect(hidden.body.items).toEqual([]);

    const membership = await t.membershipOf(CONSULTA);
    const grant = await api.post(CONTRATOS, `/v1/documents/${documentId}/grants`, {
      target: 'membership',
      targetId: membership,
      reason: 'Instrução do processo',
    });
    ok(grant);
    expect((await api.get(CONSULTA, `/v1/documents/${documentId}`)).status).toBe(200);
    // as versões antigas acompanham o nível de acesso
    const old = await t.one<{ n: number }>(
      `select count(*)::int as n from contracts.document_index
       where protocol = $1 and access_level <> 'restrito'`,
      [protocol],
    );
    expect(old.n).toBe(0);
  });

  it('vincula a contrato visível, arquiva e audita o download', async () => {
    const contractId = await t.contractOf('001/2026');
    const link = await api.post(CONTRATOS, `/v1/documents/${documentId}/links`, {
      target: 'contract',
      targetId: contractId,
      note: 'Instrui a prorrogação',
    });
    ok(link);
    const byContract = await api.get(CONTRATOS, `/v1/documents?contractId=${contractId}`);
    expect(byContract.body.items.map((d: { id: string }) => d.id)).toContain(documentId);
    const dup = await api.post(CONTRATOS, `/v1/documents/${documentId}/links`, {
      target: 'contract',
      targetId: contractId,
    });
    expect(dup.status).toBe(409);

    const noReason = await api.post(CONTRATOS, `/v1/documents/${documentId}/archive`, {});
    expect(noReason.status).toBe(422);
    const archived = await api.post(CONTRATOS, `/v1/documents/${documentId}/archive`, {
      reason: 'Processo concluído',
    });
    ok(archived);
    const detail = await api.get(CONTRATOS, `/v1/documents/${documentId}`);
    expect(detail.body.lifecycleStatus).toBe('arquivado');
    expect(
      (
        await api.post(CONSULTA, `/v1/documents/${documentId}/unarchive`, {
          reason: 'Sem permissão',
        })
      ).status,
    ).toBe(403);

    const file = await api.get(CONTRATOS, `/v1/documents/${documentId}/file`);
    ok(file, 200);
    const audit = await t.one<{ n: number }>(
      `select count(*)::int as n from core.audit_logs
       where entity_id = $1 and action = 'document.downloaded'`,
      [documentId],
    );
    expect(audit.n).toBe(1);
  });

  it('isola os órgãos', async () => {
    // o plano do sul não traz a central; com o módulo ativo, o documento do norte não existe lá
    await t.owner.query(
      `insert into core.tenant_modules (tenant_id, product_module_id, source)
       select t.id, m.id, 'addon' from core.tenants t, core.product_modules m
       where t.slug = 'exemplo-sul' and m.code = 'contracts.documents'
       on conflict do nothing`,
    );
    const other = await api.get(SUL, `/v1/documents/${documentId}`);
    expect(other.status, JSON.stringify(other.body)).toBe(404);
    const list = await api.get(SUL, '/v1/documents?q=prorrogacao');
    ok(list, 200);
    expect(list.body.items).toEqual([]);
  });

  it('indexa os certificados de fornecedor e os documentos de contrato existentes', async () => {
    const sources = await api.get(ADMIN, '/v1/documents/overview');
    ok(sources, 200);
    const total = await t.one<{ n: number }>(
      `select count(*)::int as n from contracts.document_index i
       join core.tenants t on t.id = i.tenant_id
       where t.slug = 'exemplo-norte' and i.is_current`,
    );
    expect(sources.body.total).toBe(total.n);
  });
});

describe('categorias e feriados', () => {
  it('lista categorias e exige motivo para mudar a temporalidade', async () => {
    const list = await api.get(CONTRATOS, '/v1/document-categories');
    ok(list, 200);
    expect(list.body.items.length).toBeGreaterThan(10);
    const cat = list.body.items.find((c: { isSystem: boolean }) => c.isSystem);
    const noReason = await api.patch(ADMIN, `/v1/document-categories/${cat.id}`, {
      currentRetentionYears: 7,
    });
    expect(noReason.status).toBe(422);
    const changed = await api.patch(ADMIN, `/v1/document-categories/${cat.id}`, {
      currentRetentionYears: 7,
      reason: 'Tabela de temporalidade atualizada',
    });
    ok(changed, 200);
  });

  it('cadastra feriado do órgão e mostra os nacionais', async () => {
    const created = await api.post(ADMIN, '/v1/holidays', {
      day: '2026-10-05',
      name: 'Aniversário do Estado',
      scope: 'estadual',
      legalBasis: 'Lei estadual',
    });
    ok(created);
    expect(
      (
        await api.post(CONSULTA, '/v1/holidays', {
          day: '2026-10-06',
          name: 'Outro',
          scope: 'municipal',
        })
      ).status,
    ).toBe(403);

    const year = await api.get(CONSULTA, '/v1/holidays?year=2026');
    ok(year, 200);
    expect(year.body.national.map((h: { day: string }) => h.day)).toContain('2026-11-20');
    expect(year.body.items.map((h: { id: string }) => h.id)).toContain(created.body.id);
    const business = await t.one<{ ok: boolean }>(
      `select core.is_business_day('2026-10-05') as ok`,
    );
    expect(business.ok).toBe(false);

    const off = await api.patch(ADMIN, `/v1/holidays/${created.body.id}`, { active: false });
    ok(off, 200);
    const sul = await api.get(SUL, '/v1/holidays?year=2026');
    expect(sul.body.items).toEqual([]);
  });
});
