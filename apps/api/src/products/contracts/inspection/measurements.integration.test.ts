import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildJpeg } from '../../../core/files/testing/fixtures';
import { type InspectionTestApp, startInspectionTestApp } from './testing/app';

/** Fase 05, entrega 4b: medição preparatória e evidências de ocorrências e medições. */
const GESTOR = 'gestor.saude@norte.exemplo.invalid';
const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';
const JURIDICO = 'juridico@norte.exemplo.invalid';

let t: InspectionTestApp;
let merenda = '';
let item = { id: '', quantity: '' };

beforeAll(async () => {
  t = await startInspectionTestApp();
  merenda = await t.contractOf('014/2026');
  item = await t.one<{ id: string; quantity: string }>(
    `select id, quantity::text as quantity from contracts.contract_items
     where contract_id = $1 order by created_at limit 1`,
    [merenda],
  );
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

const photo = { buf: buildJpeg(), name: 'entrega.jpg' };

describe('medição preparatória', () => {
  let id = '';

  it('o fiscal elabora com itens; aceito mais recusado não passa do informado', async () => {
    const bad = await t.post(FISCAL, `/v1/contracts/${merenda}/measurements`, {
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
      items: [
        {
          contractItemId: item.id,
          description: 'Arroz',
          reportedQuantity: '10',
          acceptedQuantity: '8',
          rejectedQuantity: '3',
        },
      ],
    });
    expect(bad.status).toBe(422);

    const res = await t.post(FISCAL, `/v1/contracts/${merenda}/measurements`, {
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
      notes: 'Entregas de novembro',
      items: [
        {
          contractItemId: item.id,
          description: 'Arroz tipo 1',
          unit: 'kg',
          reportedQuantity: '100',
          acceptedQuantity: '95',
          rejectedQuantity: '5',
        },
        { description: 'Item avulso sem vínculo', reportedQuantity: '1', acceptedQuantity: '1' },
      ],
    });
    expect(res.status).toBe(201);
    id = res.body.id;
    const detail = await t.get(JURIDICO, `/v1/measurements/${id}`);
    expect(detail.body).toMatchObject({ status: 'rascunho', itemCount: 2 });
    expect(detail.body.items[0]).toMatchObject({
      acceptedQuantity: '95.0000',
      contractItem: { id: item.id, previouslyAccepted: '0' },
      exceedsContracted: false,
    });
    expect(
      (
        await t.post(GESTOR, `/v1/contracts/${merenda}/measurements`, {
          periodStart: '2026-11-01',
          periodEnd: '2026-11-30',
        })
      ).status,
    ).toBe(403);
  });

  it('evidência entra com a medição em elaboração', async () => {
    const ev = await t.upload(
      FISCAL,
      `/v1/measurements/${id}/evidences`,
      { description: 'Canhoto da nota' },
      photo,
    );
    expect(ev.status).toBe(201);
    const list = await t.get(JURIDICO, `/v1/measurements/${id}/evidences`);
    expect(list.body.items).toHaveLength(1);
  });

  it('registra com manifestação técnica; o gestor devolve e depois atesta', async () => {
    expect((await t.post(FISCAL, `/v1/measurements/${id}/register`, {})).status).toBe(422);
    const reg = await t.post(FISCAL, `/v1/measurements/${id}/register`, {
      technicalOpinion: 'Quantidades conferidas com as notas e os canhotos.',
    });
    expect(reg.status).toBe(201);
    expect((await t.patch(FISCAL, `/v1/measurements/${id}`, { notes: 'outra' })).status).toBe(409);
    expect((await t.upload(FISCAL, `/v1/measurements/${id}/evidences`, {}, photo)).status).toBe(
      409,
    );
    expect(
      (
        await t.post(FISCAL, `/v1/measurements/${id}/decision`, {
          decision: 'atestar',
          opinion: 'Atesto a medição.',
        })
      ).status,
    ).toBe(403);

    const back = await t.post(GESTOR, `/v1/measurements/${id}/decision`, {
      decision: 'devolver',
      opinion: 'Falta o canhoto da segunda entrega.',
    });
    expect(back.status).toBe(201);
    expect(back.body.status).toBe('devolvida');
    expect(
      (await t.patch(FISCAL, `/v1/measurements/${id}`, { pendingIssues: 'Canhoto anexado' }))
        .status,
    ).toBe(200);
    expect(
      (
        await t.post(FISCAL, `/v1/measurements/${id}/register`, {
          technicalOpinion: 'Canhoto anexado; quantidades mantidas.',
        })
      ).status,
    ).toBe(201);
    const ok = await t.post(GESTOR, `/v1/measurements/${id}/decision`, {
      decision: 'atestar',
      opinion: 'Atesto a execução conforme a medição.',
    });
    expect(ok.status).toBe(201);
    const detail = await t.get(JURIDICO, `/v1/measurements/${id}`);
    expect(detail.body).toMatchObject({
      status: 'atestada',
      decisionOpinion: 'Atesto a execução conforme a medição.',
      registeredBy: expect.any(String),
      decidedBy: expect.any(String),
    });
    expect(
      (await t.post(FISCAL, `/v1/measurements/${id}/cancel`, { reason: 'Registrada por engano' }))
        .status,
    ).toBe(409);
    const events = (
      await t.get('contratos@norte.exemplo.invalid', `/v1/contracts/${merenda}/events?limit=200`)
    ).body.items as { type: string }[];
    expect(events.filter((e) => e.type === 'measurement_registered').length).toBe(2);
    expect(events.some((e) => e.type === 'measurement_attested')).toBe(true);
  });

  it('a medição seguinte mostra o já aceito e avisa quando passa do contratado', async () => {
    const over = (Number(item.quantity) - 90).toString();
    const res = await t.post(FISCAL, `/v1/contracts/${merenda}/measurements`, {
      periodStart: '2026-12-01',
      periodEnd: '2026-12-31',
      items: [
        {
          contractItemId: item.id,
          description: 'Arroz',
          reportedQuantity: over,
          acceptedQuantity: over,
        },
      ],
    });
    const detail = await t.get(FISCAL, `/v1/measurements/${res.body.id}`);
    expect(detail.body.items[0].contractItem.previouslyAccepted).toBe('95.0000');
    expect(detail.body.items[0].exceedsContracted).toBe(true);
    const list = await t.get(FISCAL, `/v1/measurements?contractId=${merenda}&status=atestada`);
    expect(list.body.items.map((m: { id: string }) => m.id)).toEqual([id]);
  });
});

describe('evidências de ocorrências', () => {
  it('anexa na ocorrência aberta e não depois de encerrada', async () => {
    const occ = await t.post(FISCAL, `/v1/contracts/${merenda}/occurrences`, {
      type: 'ocorrencia',
      category: 'falha_operacional',
      description: 'Entregador sem uniforme',
      identifiedOn: '2026-12-01',
      severity: 'baixa',
    });
    const ev = await t.upload(
      FISCAL,
      `/v1/occurrences/${occ.body.id}/evidences`,
      { checklistItemId: occ.body.id },
      photo,
    );
    expect(ev.status).toBe(422);
    const ok = await t.upload(FISCAL, `/v1/occurrences/${occ.body.id}/evidences`, {}, photo);
    expect(ok.status).toBe(201);
    expect((await t.get(JURIDICO, `/v1/occurrences/${occ.body.id}`)).body.evidences).toHaveLength(
      1,
    );
    await t.post(GESTOR, `/v1/occurrences/${occ.body.id}/close`, {
      reason: 'Orientação dada ao fornecedor',
    });
    expect(
      (await t.upload(FISCAL, `/v1/occurrences/${occ.body.id}/evidences`, {}, photo)).status,
    ).toBe(409);
    expect(
      (
        await t.post(FISCAL, `/v1/inspection-evidences/${ok.body.id}/cancel`, {
          reason: 'Foto de outro dia',
        })
      ).status,
    ).toBe(409);
  });
});
