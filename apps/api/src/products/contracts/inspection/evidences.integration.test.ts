import { createHash } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BOA_VISTA, buildHeic, buildJpeg, docx, xlsx } from '../../../core/files/testing/fixtures';
import { type InspectionTestApp, startInspectionTestApp } from './testing/app';

/** Fase 05, entrega 3b: evidências da fiscalização. */
const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';
const FISCAL_ADM = 'fiscal.adm@norte.exemplo.invalid';
const JURIDICO = 'juridico@norte.exemplo.invalid';
const SUL = 'admin@sul.exemplo.invalid';

let t: InspectionTestApp;
let id = '';
let items: { id: string; position: number; responseType: string; required: boolean }[] = [];

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const stored = (fileId: string) =>
  t.one<{ object_key: string; sha256: string; status: string }>(
    'select object_key, sha256, status from core.files where id = $1',
    [fileId],
  );

const answerFor = (type: string) =>
  ({
    conformity: { conformity: 'conforme' },
    yes_no: { booleanValue: true },
    text: { textValue: 'Sem outras observações' },
    number: { numberValue: '120' },
    date: { dateValue: '2026-06-10' },
  })[type]!;

beforeAll(async () => {
  t = await startInspectionTestApp();
  const merenda = await t.contractOf('014/2026');
  const checklistVersion = (
    await t.one<{ id: string }>(
      `select v.id from contracts.checklist_template_versions v
       join contracts.checklist_templates ct on ct.id = v.template_id
       join core.tenants tn on tn.id = ct.tenant_id
       where tn.slug = 'exemplo-norte' and ct.code = 'fornecimento_bens_recebimento'`,
    )
  ).id;
  const res = await t.post(FISCAL, `/v1/contracts/${merenda}/inspections`, {
    kind: 'extraordinaria',
    scheduledStart: new Date(Date.now() + 86_400_000).toISOString(),
    responsibleMembershipId: await t.membershipOf(FISCAL),
    objective: 'Conferir a entrega de gêneros',
    checklistVersionId: checklistVersion,
  });
  expect(res.status).toBe(201);
  id = res.body.id;
  items = (await t.get(FISCAL, `/v1/inspections/${id}`)).body.checklist.items;
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

const photo = { buf: buildJpeg(BOA_VISTA), name: 'foto da entrega.jpg' };

describe('evidências', () => {
  it('só com a inspeção em andamento e por quem é designado', async () => {
    const early = await t.upload(FISCAL, `/v1/inspections/${id}/evidences`, {}, photo);
    expect(early.status).toBe(409);
    expect((await t.post(FISCAL, `/v1/inspections/${id}/start`)).status).toBe(201);
    expect((await t.upload(FISCAL_ADM, `/v1/inspections/${id}/evidences`, {}, photo)).status).toBe(
      404,
    );
    expect((await t.upload(JURIDICO, `/v1/inspections/${id}/evidences`, {}, photo)).status).toBe(
      403,
    );
    expect((await t.upload(FISCAL, `/v1/inspections/${id}/evidences`, {})).status).toBe(422);
  });

  it('sem consentimento, retira a localização da foto e guarda os dois hashes', async () => {
    const res = await t.upload(
      FISCAL,
      `/v1/inspections/${id}/evidences`,
      { description: 'Caminhão na doca' },
      photo,
    );
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      description: 'Caminhão na doca',
      checklistItemId: null,
      receivedSha256: sha(photo.buf),
      capturedAt: '2026-05-10T18:32:05.000Z',
      location: null,
      locationConsent: false,
      status: 'ativa',
      file: { name: 'foto da entrega.jpg', mimeType: 'image/jpeg', status: 'stored' },
      metadata: {
        formato: 'JPEG',
        antivirus: 'desativado',
        metadadosRetirados: true,
        fotoTinhaLocalizacao: true,
        camera: 'Câmera Teste Modelo X',
        dataCamera: '2026-05-10T14:32:05-04:00',
      },
    });
    expect(res.body.file.sha256).not.toBe(res.body.receivedSha256);
    const file = await stored(res.body.file.id);
    const content = t.storage.objects.get(file.object_key)!;
    expect(sha(content)).toBe(file.sha256);
    expect(content.toString('latin1')).not.toContain('Exif');
    expect(content.length).toBeLessThan(photo.buf.length);
  });

  it('com consentimento, guarda a foto intacta e a localização (do dispositivo ou da foto)', async () => {
    const fromPhoto = await t.upload(
      FISCAL,
      `/v1/inspections/${id}/evidences`,
      { locationConsent: true },
      photo,
    );
    expect(fromPhoto.status).toBe(201);
    expect(fromPhoto.body.file.sha256).toBe(sha(photo.buf));
    expect(fromPhoto.body.location).toEqual({
      latitude: 2.8195,
      longitude: -60.6714,
      accuracyM: null,
    });
    expect(fromPhoto.body.metadata.origemLocalizacao).toBe('foto');

    const fromDevice = await t.upload(
      FISCAL,
      `/v1/inspections/${id}/evidences`,
      { locationConsent: true, latitude: 2.82, longitude: -60.67, accuracyM: 12.5 },
      { buf: buildJpeg(), name: 'sem-exif.jpg' },
    );
    expect(fromDevice.status).toBe(201);
    expect(fromDevice.body.location).toEqual({
      latitude: 2.82,
      longitude: -60.67,
      accuracyM: 12.5,
    });
    expect(fromDevice.body.metadata.origemLocalizacao).toBe('dispositivo');

    const noConsent = await t.upload(
      FISCAL,
      `/v1/inspections/${id}/evidences`,
      { latitude: 2.82, longitude: -60.67 },
      photo,
    );
    expect(noConsent.status).toBe(422);
    expect(noConsent.body.errors[0].field).toBe('locationConsent');
  });

  it('aceita HEIC só com consentimento, planilhas e textos; recusa macros', async () => {
    const heic = { buf: buildHeic(), name: 'IMG_0001.HEIC' };
    const refused = await t.upload(FISCAL, `/v1/inspections/${id}/evidences`, {}, heic);
    expect(refused.status).toBe(422);
    expect(refused.body.errors[0].field).toBe('locationConsent');
    expect(
      (await t.upload(FISCAL, `/v1/inspections/${id}/evidences`, { locationConsent: true }, heic))
        .status,
    ).toBe(201);

    const sheet = await t.upload(
      FISCAL,
      `/v1/inspections/${id}/evidences`,
      {},
      { buf: xlsx(), name: 'conferencia.xlsx' },
    );
    expect(sheet.status).toBe(201);
    expect(sheet.body.metadata).toEqual({
      formato: 'XLSX',
      antivirus: 'desativado',
      metadadosRetirados: false,
    });

    const macro = await t.upload(
      FISCAL,
      `/v1/inspections/${id}/evidences`,
      {},
      { buf: docx(true), name: 'relatorio.docm' },
    );
    expect(macro.status).toBe(422);
    expect(macro.body.errors[0].message).toContain('macros');
    const exe = await t.upload(
      FISCAL,
      `/v1/inspections/${id}/evidences`,
      {},
      { buf: Buffer.from('MZ\x90\x00', 'latin1'), name: 'foto.jpg' },
    );
    expect(exe.status).toBe(422);
  });

  it('não conformidade que exige evidência impede a conclusão até ter evidência ativa', async () => {
    const needsEvidence = items.find((i) => i.position === 4)!;
    const before = await t.upload(
      FISCAL,
      `/v1/inspections/${id}/evidences`,
      { checklistItemId: needsEvidence.id },
      photo,
    );
    expect(before.status).toBe(422);
    expect(before.body.errors[0].field).toBe('checklistItemId');

    for (const item of items) {
      const answer =
        item.id === needsEvidence.id
          ? { conformity: 'nao_conforme' }
          : answerFor(item.responseType);
      expect(
        (await t.put(FISCAL, `/v1/inspections/${id}/responses/${item.id}`, answer)).status,
      ).toBe(200);
    }
    const blocked = await t.post(FISCAL, `/v1/inspections/${id}/complete`, {
      result: 'nao_conforme',
    });
    expect(blocked.status).toBe(422);
    expect(blocked.body.errors).toEqual([expect.objectContaining({ field: 'checklist.4' })]);

    const ev = await t.upload(
      FISCAL,
      `/v1/inspections/${id}/evidences`,
      { checklistItemId: needsEvidence.id, description: 'Marca diferente da contratada' },
      photo,
    );
    expect(ev.status).toBe(201);
    expect(ev.body.checklistItemId).toBe(needsEvidence.id);

    expect((await t.post(FISCAL, `/v1/inspection-evidences/${ev.body.id}/cancel`, {})).status).toBe(
      422,
    );
    const cancelled = await t.post(FISCAL, `/v1/inspection-evidences/${ev.body.id}/cancel`, {
      reason: 'Foto de outro lote',
    });
    expect(cancelled.status).toBe(201);
    expect(
      (await t.post(FISCAL, `/v1/inspections/${id}/complete`, { result: 'nao_conforme' })).status,
    ).toBe(422);

    const again = await t.upload(
      FISCAL,
      `/v1/inspections/${id}/evidences`,
      { checklistItemId: needsEvidence.id },
      photo,
    );
    expect(again.status).toBe(201);
    const done = await t.post(FISCAL, `/v1/inspections/${id}/complete`, { result: 'nao_conforme' });
    expect(done.status).toBe(201);

    // Concluída, nada entra nem sai.
    expect((await t.upload(FISCAL, `/v1/inspections/${id}/evidences`, {}, photo)).status).toBe(409);
    expect(
      (
        await t.post(FISCAL, `/v1/inspection-evidences/${again.body.id}/cancel`, {
          reason: 'Teste depois da conclusão',
        })
      ).status,
    ).toBe(409);

    const detail = await t.get(JURIDICO, `/v1/inspections/${id}`);
    const evidences = detail.body.evidences as { id: string; status: string }[];
    expect(evidences.find((e) => e.id === ev.body.id)?.status).toBe('cancelada');
    expect(evidences.find((e) => e.id === again.body.id)?.status).toBe('ativa');
    const list = await t.get(JURIDICO, `/v1/inspections/${id}/evidences`);
    expect(list.body.items.length).toBe(evidences.length);
  });

  it('download registrado na auditoria; fora do alcance dá 404; pendente ou barrado não sai', async () => {
    const list = (await t.get(JURIDICO, `/v1/inspections/${id}/evidences`)).body.items as {
      id: string;
      file: { id: string; sha256: string };
    }[];
    const ev = list[0]!;
    const res = await request(t.app.getHttpServer())
      .get(`/v1/inspection-evidences/${ev.id}/file`)
      .set(await t.auth(JURIDICO))
      .buffer(true)
      .parse((resp, cb) => {
        const chunks: Buffer[] = [];
        resp.on('data', (c: Buffer) => chunks.push(c));
        resp.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain('attachment');
    expect(sha(res.body as Buffer)).toBe(ev.file.sha256);
    const log = await t.one<{ n: string }>(
      `select count(*) as n from core.audit_logs
       where action = 'inspection_evidence.downloaded' and entity_id = $1`,
      [ev.id],
    );
    expect(Number(log.n)).toBe(1);

    expect((await t.get(SUL, `/v1/inspection-evidences/${ev.id}/file`)).status).toBe(403);
    await t.owner.query(
      `insert into core.tenant_modules (tenant_id, product_module_id, source)
       select tn.id, pm.id, 'addon' from core.tenants tn, core.product_modules pm
       where tn.slug = 'exemplo-sul' and pm.code = 'contracts.inspection'
       on conflict do nothing`,
    );
    expect((await t.get(SUL, `/v1/inspection-evidences/${ev.id}/file`)).status).toBe(404);
    expect((await t.get(SUL, `/v1/inspections/${id}/evidences`)).status).toBe(404);

    await t.owner.query(`update core.files set status = 'pending' where id = $1`, [ev.file.id]);
    expect((await t.get(JURIDICO, `/v1/inspection-evidences/${ev.id}/file`)).status).toBe(409);
    await t.owner.query(`update core.files set status = 'rejected' where id = $1`, [ev.file.id]);
    const blocked = await t.get(JURIDICO, `/v1/inspection-evidences/${ev.id}/file`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.detail ?? blocked.body.title).toBeDefined();
  });
});
