import { inflateRawSync } from 'node:zlib';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';

/**
 * Fase 08, entrega 5: documentos da ata (versão, cancelamento que restaura, publicação) e
 * relatórios (PDF pedido ao worker, XLSX na hora, valores só para quem lê valores, alcance).
 */
const CONTRATOS = 'contratos@norte.exemplo.invalid';
const FISCAL = 'fiscal.adm@norte.exemplo.invalid';
const GESTOR = 'gestor.saude@norte.exemplo.invalid';
const SUL = 'admin@sul.exemplo.invalid';
const PDF = Buffer.from('%PDF-1.7\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n');

let t: InspectionTestApp;
let ataId = '';

const ok = (res: { status: number; body: unknown }, status = 201) =>
  expect(res.status, JSON.stringify(res.body)).toBe(status);
const today = () => new Date(Date.now() - 4 * 3600_000).toISOString().slice(0, 10);

const upload = async (email: string, url: string, data: object, withFile = true) => {
  const r = request(t.app.getHttpServer())
    .post(url)
    .set(await t.auth(email))
    .field('dados', JSON.stringify(data));
  return withFile ? r.attach('arquivo', PDF, 'ata.pdf') : r;
};

function unzipEntry(buf: Buffer, name: string): string | null {
  let p = 0;
  while (buf.readUInt32LE(p) === 0x04034b50) {
    const size = buf.readUInt32LE(p + 18);
    const nameLen = buf.readUInt16LE(p + 26);
    const extra = buf.readUInt16LE(p + 28);
    const entry = buf.subarray(p + 30, p + 30 + nameLen).toString('utf8');
    const data = buf.subarray(p + 30 + nameLen + extra, p + 30 + nameLen + extra + size);
    if (entry === name) return inflateRawSync(data).toString('utf8');
    p += 30 + nameLen + extra + size;
  }
  return null;
}

const binary = (
  res: { on: (e: string, cb: (c?: Buffer) => void) => void },
  cb: (e: null, b: Buffer) => void,
) => {
  const chunks: Buffer[] = [];
  res.on('data', (c) => chunks.push(c!));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

const xlsx = async (email: string, query: string) =>
  request(t.app.getHttpServer())
    .get(`/v1/price-registration-reports-xlsx?${query}`)
    .set(await t.auth(email))
    .buffer(true)
    .parse(binary);

beforeAll(async () => {
  t = await startInspectionTestApp();
  const pm = (
    await t.one<{ id: string }>(
      `select o.id from core.organizations o join core.tenants t on t.id = o.tenant_id
       where t.slug = 'exemplo-norte' and o.is_primary`,
    )
  ).id;
  const supplierId = (
    await t.one<{ id: string }>(
      `select s.id from contracts.suppliers s join core.tenants t on t.id = s.tenant_id
       where t.slug = 'exemplo-norte' and s.person_type = 'pj' and s.status = 'active'
       order by s.name limit 1`,
    )
  ).id;
  const created = await t.post(CONTRATOS, '/v1/price-registrations', {
    role: 'gerenciador',
    number: 'DOC-1',
    year: 2026,
    organizationId: pm,
    object: '[FICTÍCIO] Registro de preços de material de expediente',
    startsOn: today(),
    endsOn: `${Number(today().slice(0, 4)) + 1}${today().slice(4)}`,
  });
  ok(created);
  ataId = created.body.id as string;
  const rs = await t.post(CONTRATOS, `/v1/price-registrations/${ataId}/suppliers`, { supplierId });
  ok(rs);
  ok(
    await t.post(CONTRATOS, `/v1/price-registrations/${ataId}/items`, {
      number: 1,
      description: 'Caneta esferográfica azul',
      unit: 'caixa',
      registrationSupplierId: rs.body.id,
      registeredQuantity: '100',
      unitPrice: '12.50',
    }),
  );
  ok(
    await t.post(CONTRATOS, `/v1/price-registrations/${ataId}/status`, {
      status: 'vigente',
      reason: 'Ata assinada e publicada no PNCP',
    }),
  );
}, 120_000);

afterAll(async () => {
  await t?.stop();
});

describe('documentos da ata (API)', () => {
  it('anexa, substitui por nova versão, cancela restaurando a anterior e baixa', async () => {
    const noVehicle = await upload(CONTRATOS, `/v1/price-registrations/${ataId}/documents`, {
      kind: 'publicacao',
      title: 'Extrato da ata',
    });
    ok(noVehicle, 422);
    const noFile = await upload(
      CONTRATOS,
      `/v1/price-registrations/${ataId}/documents`,
      { kind: 'ata_assinada', title: 'Ata assinada' },
      false,
    );
    ok(noFile, 422);

    const first = await upload(CONTRATOS, `/v1/price-registrations/${ataId}/documents`, {
      kind: 'ata_assinada',
      title: 'Ata assinada',
      documentDate: today(),
    });
    ok(first);
    const second = await upload(CONTRATOS, `/v1/price-registrations/${ataId}/documents`, {
      kind: 'ata_assinada',
      title: 'Ata assinada (corrigida)',
      supersedesId: first.body.id,
      reason: 'Assinatura do fornecedor faltava',
    });
    ok(second);
    expect(second.body.version).toBe(2);
    const pub = await upload(CONTRATOS, `/v1/price-registrations/${ataId}/documents`, {
      kind: 'publicacao',
      title: 'Extrato da ata',
      publicationVehicle: 'Diário Oficial do Município',
      publicationReference: 'Edição 1234, página 7',
    });
    ok(pub);

    let list = (await t.get(CONTRATOS, `/v1/price-registrations/${ataId}/documents`)).body.items;
    expect(list.map((d: { title: string }) => d.title).sort()).toEqual([
      'Ata assinada (corrigida)',
      'Extrato da ata',
    ]);
    expect(list.find((d: { kind: string }) => d.kind === 'publicacao').publicationVehicle).toBe(
      'Diário Oficial do Município',
    );

    ok(
      await t.post(CONTRATOS, `/v1/price-registration-documents/${second.body.id}/cancel`, {
        reason: 'Versão anexada por engano',
      }),
    );
    list = (await t.get(CONTRATOS, `/v1/price-registrations/${ataId}/documents?todas=true`)).body
      .items;
    const byId = new Map(list.map((d: { id: string; status: string }) => [d.id, d.status]));
    expect(byId.get(first.body.id)).toBe('current');
    expect(byId.get(second.body.id)).toBe('cancelled');

    const file = await request(t.app.getHttpServer())
      .get(`/v1/price-registration-documents/${first.body.id}/file`)
      .set(await t.auth(CONTRATOS))
      .buffer(true)
      .parse(binary);
    expect(file.status).toBe(200);
    expect((file.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');

    // fora do alcance: outro órgão e outra entidade não enxergam
    ok(await t.get(SUL, `/v1/price-registrations/${ataId}/documents`), 404);
    ok(await t.get(GESTOR, `/v1/price-registration-documents/${first.body.id}/file`), 404);
  });
});

describe('relatórios das atas (API)', () => {
  it('pede o PDF, que entra na fila com código de verificação', async () => {
    const res = await t.post(CONTRATOS, '/v1/price-registration-reports', {
      kind: 'atas_relacao',
      priceRegistrationId: ataId,
    });
    ok(res);
    expect(res.body).toMatchObject({
      kind: 'atas_relacao',
      status: 'pendente',
      title: 'Relação de atas de registro de preços (ata DOC-1/2026)',
      filters: { priceRegistrationId: ataId, includeValues: true },
    });
    // o mesmo pedido enquanto pendente devolve o mesmo relatório
    const again = await t.post(CONTRATOS, '/v1/price-registration-reports', {
      kind: 'atas_relacao',
      priceRegistrationId: ataId,
    });
    expect(again.body.id).toBe(res.body.id);
    const list = await t.get(CONTRATOS, '/v1/price-registration-reports');
    expect(list.body.items.map((r: { id: string }) => r.id)).toContain(res.body.id);
    ok(await t.get(CONTRATOS, `/v1/price-registration-reports/${res.body.id}/file`), 409);
    // quem não exporta não pede
    ok(await t.post(FISCAL, '/v1/price-registration-reports', { kind: 'atas_relacao' }), 403);
  });

  it('gera a planilha XLSX com resumo, aviso e saldos', async () => {
    const res = await xlsx(CONTRATOS, `kind=atas_itens_saldos&priceRegistrationId=${ataId}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('spreadsheetml');
    const body = res.body as Buffer;
    expect(body.subarray(0, 2).toString()).toBe('PK');
    const workbook = unzipEntry(body, 'xl/workbook.xml')!;
    expect(workbook).toContain('name="Resumo"');
    expect(workbook).toContain('name="Itens e saldos"');
    const items = unzipEntry(body, 'xl/worksheets/sheet2.xml')!;
    expect(items).toContain('Caneta esferográfica azul');
    expect(items).toContain('Preço vigente');

    const all = await xlsx(CONTRATOS, 'kind=atas_relacao&status=vigente');
    expect(all.status).toBe(200);
    expect(unzipEntry(all.body as Buffer, 'xl/worksheets/sheet2.xml')).toContain('DOC-1/2026');

    const bad = await xlsx(CONTRATOS, 'kind=atas_inexistente');
    expect(bad.status).toBe(422);
  });
});
