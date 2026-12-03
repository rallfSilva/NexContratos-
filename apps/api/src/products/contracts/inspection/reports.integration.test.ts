import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildPng, docx } from '../../../core/files/testing/fixtures';
import { newVerificationCode } from './reports.controller';
import { type InspectionTestApp, startInspectionTestApp } from './testing/app';

/** Fase 05, entrega 5: relatórios em PDF (pedido, versões, código de verificação) e brasão. */
const GESTOR = 'gestor.saude@norte.exemplo.invalid';
const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';
const FISCAL_ADM = 'fiscal.adm@norte.exemplo.invalid';
const JURIDICO = 'juridico@norte.exemplo.invalid';
const ADMIN = 'admin@norte.exemplo.invalid';
const ADMIN_SUL = 'admin@sul.exemplo.invalid';

let t: InspectionTestApp;
let merenda = '';
let inspection = '';

beforeAll(async () => {
  t = await startInspectionTestApp();
  merenda = await t.contractOf('014/2026');
  const fiscal = await t.membershipOf(FISCAL);
  inspection = (
    await t.one<{ id: string }>(
      `insert into contracts.inspections (tenant_id, contract_id, kind, scheduled_start,
         responsible_membership_id, objective)
       select tenant_id, id, 'presencial', now(), $2, 'Conferir a entrega'
       from contracts.contracts where id = $1 returning id`,
      [merenda, fiscal],
    )
  ).id;
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

/** Faz o papel do worker: guarda um PDF e marca o relatório como emitido. */
async function emit(reportId: string) {
  const content = Buffer.from('%PDF-1.7\nconteúdo de teste\n%%EOF');
  const { tenant_id } = await t.one<{ tenant_id: string }>(
    'select tenant_id from contracts.inspection_reports where id = $1',
    [reportId],
  );
  const key = `${tenant_id}/2026-12/${reportId}`;
  await t.storage.put(key, content);
  const { id } = await t.one<{ id: string }>(
    `insert into core.files (tenant_id, bucket, object_key, original_name, mime_type, size_bytes,
       sha256, status)
     values ($1, 'test', $2, 'relatorio.pdf', 'application/pdf', $3, repeat('b', 64), 'stored')
     returning id`,
    [tenant_id, key, content.length],
  );
  await t.owner.query(
    `update contracts.inspection_reports set status = 'emitido', file_id = $2, issued_at = now()
     where id = $1`,
    [reportId, id],
  );
  return content;
}

describe('código de verificação', () => {
  it('quatro grupos de quatro, sem 0, O, 1 e I', () => {
    for (let i = 0; i < 50; i++) {
      const code = newVerificationCode();
      expect(code).toMatch(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/);
      expect(code).not.toMatch(/[01OI]/);
    }
  });
});

describe('relatórios da fiscalização', () => {
  let first = '';
  let firstCode = '';

  it('valida o pedido conforme o tipo', async () => {
    const res = await t.post(FISCAL, '/v1/inspection-reports', { kind: 'inspecao' });
    expect(res.status).toBe(422);
    const bad = await t.post(FISCAL, '/v1/inspection-reports', {
      kind: 'consolidado',
      contractId: merenda,
      periodStart: '2026-12-01',
      periodEnd: '2026-11-01',
    });
    expect(bad.status).toBe(422);
  });

  it('o fiscal pede o relatório; o pedido vai para o worker e repetir enquanto pendente devolve o mesmo', async () => {
    const res = await t.post(FISCAL, '/v1/inspection-reports', {
      kind: 'inspecao',
      inspectionId: inspection,
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      kind: 'inspecao',
      status: 'pendente',
      version: 1,
      supersedesId: null,
      file: null,
      contract: { id: merenda, number: '014/2026' },
    });
    expect(res.body.title).toMatch(/^Relatório de inspeção \d+\/\d{4} \(contrato 014\/2026\)$/);
    first = res.body.id;
    firstCode = res.body.verificationCode;
    const event = await t.one<{ payload: { reportId: string } }>(
      `select payload from core.outbox_events where event_type = 'contracts.report.requested'
       order by occurred_at desc, id desc limit 1`,
    );
    expect(event.payload.reportId).toBe(first);

    const again = await t.post(FISCAL, '/v1/inspection-reports', {
      kind: 'inspecao',
      inspectionId: inspection,
    });
    expect(again.body.id).toBe(first);

    const download = await t.get(FISCAL, `/v1/inspection-reports/${first}/file`);
    expect(download.status).toBe(409);
    expect((await t.get(FISCAL, `/v1/inspection-reports/verify/${firstCode}`)).body).toMatchObject({
      valid: false,
    });
  });

  it('emitido, baixa o PDF e o código confere; nova emissão vira versão 2 e marca a anterior', async () => {
    const content = await emit(first);
    const download = await request(t.app.getHttpServer())
      .get(`/v1/inspection-reports/${first}/file`)
      .set(await t.auth(JURIDICO))
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(download.status).toBe(200);
    expect(download.headers['content-type']).toBe('application/pdf');
    expect(Buffer.compare(download.body as Buffer, content)).toBe(0);

    const ok = await t.get(JURIDICO, `/v1/inspection-reports/verify/${firstCode.toLowerCase()}`);
    expect(ok.body).toMatchObject({ valid: true, superseded: false, report: { id: first } });

    const second = await t.post(GESTOR, '/v1/inspection-reports', {
      kind: 'inspecao',
      inspectionId: inspection,
    });
    expect(second.status).toBe(201);
    expect(second.body).toMatchObject({ version: 2, supersedesId: first, status: 'pendente' });
    expect(second.body.verificationCode).not.toBe(firstCode);
    expect((await t.get(FISCAL, `/v1/inspection-reports/verify/${firstCode}`)).body).toMatchObject({
      valid: true,
      superseded: true,
    });

    const list = await t.get(JURIDICO, `/v1/inspection-reports?inspectionId=${inspection}`);
    expect(list.body.items.map((r: { id: string }) => r.id)).toEqual([second.body.id, first]);

    const audit = await t.one<{ n: number }>(
      `select count(*)::int as n from core.audit_logs
       where entity_id = $1 and action in ('inspection_report.downloaded', 'inspection_report.verified')`,
      [first],
    );
    expect(audit.n).toBe(3);
  });

  it('período e filtros diferentes formam outra série', async () => {
    const res = await t.post(FISCAL, '/v1/inspection-reports', {
      kind: 'consolidado',
      contractId: merenda,
      periodStart: '2026-01-01',
      periodEnd: '2026-06-30',
    });
    expect(res.body).toMatchObject({ version: 1, supersedesId: null });
    expect(res.body.title).toBe(
      'Relatório consolidado do contrato 014/2026 (01/01/2026 a 30/06/2026)',
    );
    const other = await t.post(FISCAL, '/v1/inspection-reports', {
      kind: 'consolidado',
      contractId: merenda,
      periodStart: '2026-01-01',
      periodEnd: '2026-06-30',
      onlyNonConformities: true,
    });
    expect(other.body.id).not.toBe(res.body.id);
    expect(other.body.version).toBe(1);
  });

  it('permissões e visibilidade', async () => {
    expect(
      (
        await t.post(JURIDICO, '/v1/inspection-reports', {
          kind: 'inspecao',
          inspectionId: inspection,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await t.post(FISCAL_ADM, '/v1/inspection-reports', {
          kind: 'inspecao',
          inspectionId: inspection,
        })
      ).status,
    ).toBe(404);
    expect((await t.get(FISCAL_ADM, `/v1/inspection-reports/${first}`)).status).toBe(404);
    expect((await t.get(FISCAL_ADM, `/v1/inspection-reports/verify/${firstCode}`)).body.valid).toBe(
      false,
    );
    expect((await t.get(FISCAL, '/v1/inspection-reports/verify/abc')).status).toBe(422);
  });

  it('outro órgão não vê nem confere os relatórios do norte', async () => {
    const sul = await t.one<{ id: string }>(
      `select id from core.tenants where slug = 'exemplo-sul'`,
    );
    await t.owner.query(
      `insert into core.tenant_modules (tenant_id, product_module_id, source)
       select $1, pm.id, 'addon' from core.product_modules pm where pm.code = 'contracts.inspection'
       on conflict do nothing`,
      [sul.id],
    );
    expect((await t.get(ADMIN_SUL, `/v1/inspection-reports/${first}`)).status).toBe(404);
    expect((await t.get(ADMIN_SUL, `/v1/inspection-reports/verify/${firstCode}`)).body.valid).toBe(
      false,
    );
    expect((await t.get(ADMIN_SUL, '/v1/inspection-reports')).body.items).toEqual([]);
  });
});

describe('brasão do órgão', () => {
  const upload = async (email: string, file: { buf: Buffer; name: string }, reason: string) =>
    request(t.app.getHttpServer())
      .put('/v1/organization/coat-of-arms')
      .set(await t.auth(email))
      .field('reason', reason)
      .attach('arquivo', file.buf, file.name);

  it('o administrador envia PNG, o sistema devolve a imagem e registra na auditoria', async () => {
    expect((await t.get(ADMIN, '/v1/organization/coat-of-arms')).status).toBe(404);
    expect(
      (await upload(FISCAL, { buf: buildPng(), name: 'b.png' }, 'Brasão oficial')).status,
    ).toBe(403);
    expect(
      (await upload(ADMIN, { buf: docx(), name: 'b.docx' }, 'Brasão oficial do município')).status,
    ).toBe(422);
    expect((await upload(ADMIN, { buf: buildPng(), name: 'b.png' }, 'curto')).status).toBe(422);

    const png = buildPng();
    const res = await upload(
      ADMIN,
      { buf: png, name: 'brasão.png' },
      'Brasão oficial do município',
    );
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ name: 'brasão.png' });
    const got = await t.get(FISCAL, '/v1/organization/coat-of-arms');
    expect(got.status).toBe(200);
    expect(got.headers['content-type']).toBe('image/png');

    const audit = await t.one<{ reason: string }>(
      `select reason from core.audit_logs where action = 'organization.coat_of_arms_updated'`,
    );
    expect(audit.reason).toBe('Brasão oficial do município');

    const removed = await request(t.app.getHttpServer())
      .delete('/v1/organization/coat-of-arms')
      .set(await t.auth(ADMIN))
      .send({ reason: 'Troca do brasão pela nova lei' });
    expect(removed.status).toBe(200);
    expect((await t.get(ADMIN, '/v1/organization/coat-of-arms')).status).toBe(404);
  });

  it('a configuração genérica não aponta o brasão para outro arquivo', async () => {
    const res = await request(t.app.getHttpServer())
      .put('/v1/settings/identidade.brasao')
      .set(await t.auth(ADMIN))
      .send({
        value: { fileId: '00000000-0000-4000-8000-000000000000' },
        reason: 'Apontar para outro arquivo',
      });
    expect(res.status).toBe(409);
    expect((await t.get(ADMIN, '/v1/organization/coat-of-arms')).status).toBe(404);
  });
});
