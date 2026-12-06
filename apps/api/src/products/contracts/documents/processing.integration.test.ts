import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';

/**
 * Fase 10, entrega 3: situação do processamento, novo pedido, pedidos do acervo anterior e
 * conferência dos campos achados por regra. O worker é simulado gravando o resultado no banco.
 */
const ADMIN = 'admin@norte.exemplo.invalid';
const CONTRATOS = 'contratos@norte.exemplo.invalid';
const CONSULTA = 'consulta@norte.exemplo.invalid';
const SUL = 'admin@sul.exemplo.invalid';
const PDF = Buffer.from('%PDF-1.7\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n');

let t: InspectionTestApp;
let documentId = '';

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

describe('processamento dos documentos', () => {
  let runId = '';

  it('a inclusão já pede o processamento, e o pedido repetido não duplica', async () => {
    const res = await api.upload(
      CONTRATOS,
      '/v1/general-documents',
      { kind: 'parecer_juridico', title: 'Parecer sobre o reajuste' },
      { buf: PDF, name: 'parecer.pdf' },
    );
    ok(res);
    documentId = res.body.documentId;
    const p = await api.get(CONSULTA, `/v1/documents/${documentId}/processing`);
    ok(p, 200);
    expect(p.body.current).toMatchObject({ status: 'aguardando', trigger: 'automatico' });
    runId = p.body.current.id;

    const again = await api.post(CONTRATOS, `/v1/documents/${documentId}/process`);
    ok(again);
    expect(again.body.current.id).toBe(runId);
    expect(again.body.history).toHaveLength(1);
    expect((await api.post(CONSULTA, `/v1/documents/${documentId}/process`)).status).toBe(403);
  });

  it('mostra o resultado, mascara CPF para quem consulta e registra a conferência', async () => {
    // resultado do worker
    await t.owner.query(
      `update contracts.document_processing_runs set status = 'concluido', method = 'texto',
         chars = 80, finished_at = now() where id = $1`,
      [runId],
    );
    await t.owner.query(`update contracts.document_index set extracted_text = $2 where id = $1`, [
      documentId,
      'Contratada CNPJ 11.222.333/0001-81, fiscal CPF 529.982.247-25.',
    ]);
    await t.owner.query(
      `insert into contracts.document_extracted_fields (tenant_id, document_id, run_id, field_type,
         raw_value, value)
       select r.tenant_id, r.document_id, r.id, v.t, v.raw, v.val
       from contracts.document_processing_runs r,
         (values ('cnpj', '11.222.333/0001-81', '11222333000181'),
                 ('cpf', '529.982.247-25', '52998224725')) v(t, raw, val)
       where r.id = $1`,
      [runId],
    );

    const viewer = await api.get(CONSULTA, `/v1/documents/${documentId}/processing`);
    ok(viewer, 200);
    expect(viewer.body.current.status).toBe('concluido');
    expect(viewer.body.textPreview).toContain('***.***.***-25');
    const cpf = viewer.body.fields.find((f: { fieldType: string }) => f.fieldType === 'cpf');
    expect(cpf.value).toBe('***.***.***-25');
    const office = await api.get(CONTRATOS, `/v1/documents/${documentId}/processing`);
    const fields = office.body.fields as { id: string; fieldType: string; value: string }[];
    expect(fields.find((f) => f.fieldType === 'cpf')!.value).toBe('52998224725');

    const cnpj = fields.find((f) => f.fieldType === 'cnpj')!;
    const empty = await api.patch(CONTRATOS, `/v1/document-fields/${cnpj.id}`, {
      action: 'corrigir',
    });
    expect(empty.status).toBe(422);
    const corrected = await api.patch(CONTRATOS, `/v1/document-fields/${cnpj.id}`, {
      action: 'corrigir',
      value: '11222333000262',
    });
    ok(corrected, 200);
    expect(corrected.body).toMatchObject({
      status: 'corrigido',
      value: '11222333000181',
      correctedValue: '11222333000262',
    });
    expect(corrected.body.reviewedBy.name).toBeTruthy();
    expect(
      (await api.patch(CONSULTA, `/v1/document-fields/${cnpj.id}`, { action: 'confirmar' })).status,
    ).toBe(403);
    const audit = await t.one<{ n: number }>(
      `select count(*)::int as n from core.audit_logs
       where entity_id = $1 and action = 'document_field.corrigido'`,
      [documentId],
    );
    expect(audit.n).toBe(1);

    // concluído, um novo pedido abre outro
    const redo = await api.post(CONTRATOS, `/v1/documents/${documentId}/process`);
    ok(redo);
    expect(redo.body.current.status).toBe('aguardando');
    expect(redo.body.current.trigger).toBe('manual');
    expect(redo.body.history).toHaveLength(2);
    // os campos mostrados continuam os do último concluído
    expect(redo.body.fields).toHaveLength(2);
  });

  it('pede o processamento do acervo que nunca foi processado', async () => {
    const before = await t.one<{ n: number }>(
      `select count(*)::int as n from contracts.document_index i
       join core.tenants t on t.id = i.tenant_id
       where t.slug = 'exemplo-norte' and i.is_current and i.file_id is not null
         and not exists (select 1 from contracts.document_processing_runs r where r.document_id = i.id)`,
    );
    const res = await api.post(ADMIN, '/v1/documents/process-pending');
    ok(res);
    expect(res.body.queued).toBe(before.n);
    expect(res.body.remaining).toBe(0);
    expect((await api.post(CONSULTA, '/v1/documents/process-pending')).status).toBe(403);
    expect((await api.post(ADMIN, '/v1/documents/process-pending')).body.queued).toBe(0);

    // PDF processado antes da divisão por página volta para a fila uma vez
    const pdf = await t.one<{ id: string }>(
      `select i.id from contracts.document_index i
       join core.tenants t on t.id = i.tenant_id
       join core.files f on f.id = i.file_id
       where t.slug = 'exemplo-norte' and i.is_current and f.mime_type = 'application/pdf'
       limit 1`,
    );
    await t.owner.query(
      `update contracts.document_processing_runs set status = 'concluido', finished_at = now()
       where document_id = $1 and status in ('aguardando', 'processando')`,
      [pdf.id],
    );
    await t.owner.query(
      `update contracts.document_index set extracted_text = 'texto antigo', page_offsets = null
       where id = $1`,
      [pdf.id],
    );
    expect((await api.post(ADMIN, '/v1/documents/process-pending')).body.queued).toBe(1);
    expect((await api.post(ADMIN, '/v1/documents/process-pending')).body.queued).toBe(0);
  });

  it('isola os órgãos', async () => {
    await t.owner.query(
      `insert into core.tenant_modules (tenant_id, product_module_id, source)
       select t.id, m.id, 'addon' from core.tenants t, core.product_modules m
       where t.slug = 'exemplo-sul' and m.code = 'contracts.documents'
       on conflict do nothing`,
    );
    expect((await api.get(SUL, `/v1/documents/${documentId}/processing`)).status).toBe(404);
  });
});
