import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';

/**
 * Instrumentos e formalização (fase 07, entrega 3): simulação, assinatura, limites com análise
 * fundamentada, vigência e valor pelos livros, publicação, correções e situação numa data.
 */
const CONTRATOS = 'contratos@norte.exemplo.invalid';
const GESTOR = 'gestor.saude@norte.exemplo.invalid';
const PREFEITO = 'prefeito@norte.exemplo.invalid';
const FINANCEIRO = 'financeiro@norte.exemplo.invalid';
const SUL_ADMIN = 'admin@sul.exemplo.invalid';
const PDF = Buffer.from('%PDF-1.7\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n');

let t: InspectionTestApp;
let merenda = '';
let items: { id: string; description: string; quantity: string }[] = [];
let typeId: Record<string, string> = {};

const day = (offset: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
const text = (s: string) => `${s} conforme os autos do processo.`;
const act = (email: string, id: string, body: object) =>
  t.post(email, `/v1/contract-changes/${id}/actions`, body);

/** Pedido do gestor instruído pelo setor de contratos e deferido pela autoridade. */
async function decidedChange(type: string, lines: object[]) {
  const res = await t.post(GESTOR, `/v1/contracts/${merenda}/changes`, {
    changeTypeId: typeId[type],
    origin: 'acordo',
    description: `Pedido de teste do tipo ${type}`,
    justification: 'Necessidade demonstrada pela unidade demandante',
    requestedOn: day(-5),
    lines,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const id = res.body.id as string;
  for (const [stepCode, kind] of [
    ['analise_documental', 'documental'],
    ['analise_gestor', 'gestor'],
    ['analise_financeira', 'financeira'],
  ] as const) {
    await act(CONTRATOS, id, { action: 'encaminhar', stepCode, text: text('Encaminho') });
    await act(CONTRATOS, id, { action: 'manifestar', opinionKind: kind, text: text('De acordo') });
  }
  const send = await act(CONTRATOS, id, { action: 'enviar_decisao', text: text('À decisão') });
  expect(send.status, JSON.stringify(send.body)).toBe(201);
  const ok = await act(PREFEITO, id, {
    action: 'decidir',
    decision: 'deferido',
    text: text('Defiro'),
  });
  expect(ok.status, JSON.stringify(ok.body)).toBe(201);
  return id;
}

async function instrument(changeIds: string[], effectsStartOn = day(0)) {
  const res = await t.post(CONTRATOS, `/v1/contracts/${merenda}/instruments`, {
    kind: 'termo_aditivo',
    summary: 'Termo aditivo de teste',
    effectsStartOn,
    changeIds,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.id as string;
}

async function sign(instrumentId: string) {
  const doc = await t.upload(
    CONTRATOS,
    `/v1/contracts/${merenda}/documents`,
    { kind: 'termo_aditivo', title: 'Termo aditivo assinado', stage: 'assinado' },
    { buf: PDF, name: 'termo.pdf' },
  );
  expect(doc.status, JSON.stringify(doc.body)).toBe(201);
  const res = await t.patch(CONTRATOS, `/v1/instruments/${instrumentId}`, {
    signedOn: day(-1),
    signedDocumentId: doc.body.id,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

const contract = async () => (await t.get(CONTRATOS, `/v1/contracts/${merenda}`)).body;

beforeAll(async () => {
  t = await startInspectionTestApp();
  merenda = await t.contractOf('014/2026');
  items = (await contract()).items;
  const types = await t.get(CONTRATOS, '/v1/contract-change-types');
  typeId = Object.fromEntries(
    (types.body.items as { code: string; id: string }[]).map((x) => [x.code, x.id]),
  );
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

describe('instrumentos e formalização', () => {
  it('simula, exige assinatura, formaliza prazo e acréscimo e registra a publicação', async () => {
    const arroz = items.find((i) => i.description === 'Arroz tipo 1')!;
    const before = await contract();
    const changeId = await decidedChange('aditivo_prazo_valor', [
      { nature: 'prazo', termEndsAfter: '2028-06-30' },
      {
        nature: 'quantitativa',
        direction: 'acrescimo',
        contractItemId: arroz.id,
        quantityDelta: '1000',
      },
    ]);
    const id = await instrument([changeId]);

    let detail = await t.get(CONTRATOS, `/v1/instruments/${id}`);
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({
      kind: 'termo_aditivo',
      number: 1,
      label: '1º termo aditivo',
      status: 'rascunho',
      canFormalize: true,
    });
    const preview = detail.body.preview;
    expect(preview).toMatchObject({ ok: true, limitExceeded: false });
    expect(preview.after.endsOn).toBe('2028-06-30');
    expect(preview.valueEntries).toEqual([
      expect.objectContaining({ kind: 'acrescimo', amount: '6500.00' }),
    ]);
    // a simulação não grava nada
    expect((await contract()).endsOn).toBe(before.endsOn);

    const unsigned = await t.post(CONTRATOS, `/v1/instruments/${id}/formalize`, {});
    expect(unsigned.status).toBe(422);
    await sign(id);
    // quem não tem a permissão de formalizar não formaliza
    expect((await t.post(GESTOR, `/v1/instruments/${id}/formalize`, {})).status).toBe(403);
    const done = await t.post(CONTRATOS, `/v1/instruments/${id}/formalize`, {});
    expect(done.status, JSON.stringify(done.body)).toBe(201);
    expect(done.body.warnings.join(' ')).toMatch(/art\. 94/);

    const after = await contract();
    expect(after.endsOn).toBe('2028-06-30');
    expect(after.items.find((i: { id: string }) => i.id === arroz.id).quantity).toBe('51000.0000');
    const terms = await t.get(CONTRATOS, `/v1/contracts/${merenda}/terms`);
    expect(terms.body).toMatchObject({ currentEndsOn: '2028-06-30', changes: 1 });
    expect(terms.body.entries.map((e: { kind: string }) => e.kind)).toEqual([
      'original',
      'prorrogacao',
    ]);
    expect(terms.body.entries[1].instrument.label).toBe('1º termo aditivo');

    detail = await t.get(CONTRATOS, `/v1/instruments/${id}`);
    expect(detail.body).toMatchObject({ status: 'formalizado', awaitingPublication: true });
    expect(detail.body.preview).toBeNull();
    const change = await t.get(CONTRATOS, `/v1/contract-changes/${changeId}`);
    expect(change.body.status).toBe('formalizada');

    expect(
      (
        await t.post(CONTRATOS, `/v1/instruments/${id}/publication`, {
          publishedOn: day(-2),
          publicationReference: 'PNCP',
        })
      ).status,
    ).toBe(422);
    const pub = await t.post(CONTRATOS, `/v1/instruments/${id}/publication`, {
      publishedOn: day(0),
      publicationReference: 'Diário Oficial do Município, edição 1234',
    });
    expect(pub.status, JSON.stringify(pub.body)).toBe(201);
    detail = await t.get(CONTRATOS, `/v1/instruments/${id}`);
    expect(detail.body.awaitingPublication).toBe(false);

    const events = await t.get(CONTRATOS, `/v1/contracts/${merenda}/events`);
    const types = (events.body.items ?? events.body).map((e: { type: string }) => e.type);
    expect(types).toEqual(
      expect.arrayContaining(['instrument_formalized', 'term_changed', 'instrument_published']),
    );
    // o saldo do financeiro já usa o valor atualizado, sem o aviso provisório da fase 06
    const balance = await t.get(FINANCEIRO, `/v1/contracts/${merenda}/finance`);
    expect(balance.status).toBe(200);
    expect(balance.body.warnings.join(' ')).not.toMatch(/não lançados/);
  });

  it('acima do limite de 25%, só com análise fundamentada e permissão própria', async () => {
    const leite = items.find((i) => i.description === 'Leite integral')!;
    const changeId = await decidedChange('acrescimo', [
      {
        nature: 'quantitativa',
        direction: 'acrescimo',
        contractItemId: leite.id,
        quantityDelta: '70000',
      },
    ]);
    const id = await instrument([changeId]);
    expect((await t.get(CONTRATOS, `/v1/instruments/${id}`)).body.number).toBe(2);
    await sign(id);
    const detail = await t.get(CONTRATOS, `/v1/instruments/${id}`);
    expect(detail.body.preview.limitExceeded).toBe(true);
    expect(detail.body.preview.messages.join(' ')).toMatch(/acima do limite de 25,00%/);

    const blocked = await t.post(CONTRATOS, `/v1/instruments/${id}/formalize`, {});
    expect(blocked.status).toBe(422);
    expect(blocked.body.errors[0].field).toBe('limitOverrideReason');
    const reason = {
      limitOverrideReason:
        'Acréscimo excepcional fundamentado em parecer técnico e jurídico juntado aos autos.',
    };
    // o setor de contratos formaliza, mas não tem a permissão de passar do limite
    expect((await t.post(CONTRATOS, `/v1/instruments/${id}/formalize`, reason)).status).toBe(403);
    await t.owner.query(
      `insert into core.user_roles (tenant_id, membership_id, role_id)
       select m.tenant_id, m.id, r.id from core.memberships m
       join core.users u on u.id = m.user_id
       join core.tenants tn on tn.id = m.tenant_id
       join core.roles r on r.tenant_id = m.tenant_id and r.code = 'competent_authority'
       where tn.slug = 'exemplo-norte' and u.email = $1
       on conflict do nothing`,
      [CONTRATOS],
    );
    const ok = await t.post(CONTRATOS, `/v1/instruments/${id}/formalize`, reason);
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    const change = await t.get(CONTRATOS, `/v1/contract-changes/${changeId}`);
    expect(change.body.limitOverrideReason).toBe(reason.limitOverrideReason);
    const limits = await t.get(CONTRATOS, `/v1/contracts/${merenda}/change-limits`);
    expect(Number(limits.body.additionsPct)).toBeGreaterThan(25);
    expect(limits.body.standardAdditionsLimit).toBe('25.0000');
  });

  it('cancelar o instrumento em preparação libera os pedidos', async () => {
    const changeId = await decidedChange('aditivo_prazo', [
      { nature: 'prazo', termEndsAfter: '2028-12-31' },
    ]);
    const id = await instrument([changeId]);
    // o mesmo pedido não entra em dois instrumentos
    const twice = await t.post(CONTRATOS, `/v1/contracts/${merenda}/instruments`, {
      kind: 'termo_aditivo',
      effectsStartOn: day(0),
      changeIds: [changeId],
    });
    expect(twice.status).toBe(422);
    // nem num instrumento de outro tipo
    const apostila = await t.post(CONTRATOS, `/v1/contracts/${merenda}/instruments`, {
      kind: 'apostila',
      effectsStartOn: day(0),
      changeIds: [changeId],
    });
    expect(apostila.status).toBe(422);
    const cancel = await t.post(CONTRATOS, `/v1/instruments/${id}/cancel`, {
      reason: 'Minuta refeita com outra redação',
    });
    expect(cancel.status).toBe(201);
    expect(
      (await t.get(CONTRATOS, `/v1/contract-changes/${changeId}`)).body.instrumentId,
    ).toBeNull();
    const again = await instrument([changeId]);
    expect(again).not.toBe(id);
  });

  it('formalizações simultâneas do mesmo instrumento: uma entra, a outra é recusada', async () => {
    const changeId = await decidedChange('aditivo_prazo', [
      { nature: 'prazo', termEndsAfter: '2029-06-30' },
    ]);
    const id = await instrument([changeId]);
    await sign(id);
    const results = await Promise.all([
      t.post(CONTRATOS, `/v1/instruments/${id}/formalize`, {}),
      t.post(CONTRATOS, `/v1/instruments/${id}/formalize`, {}),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await contract()).endsOn).toBe('2029-06-30');
  });

  it('corrige a vigência e estorna valor por lançamento próprio; consulta a situação numa data', async () => {
    const correction = await t.post(CONTRATOS, `/v1/contracts/${merenda}/terms/corrections`, {
      endsOn: '2029-05-31',
      reason: 'Data digitada errada no termo aditivo',
    });
    expect(correction.status, JSON.stringify(correction.body)).toBe(201);
    expect((await contract()).endsOn).toBe('2029-05-31');

    const values = await t.get(CONTRATOS, `/v1/contracts/${merenda}/values`);
    const entries = values.body.entries as { id: string; kind: string; amount: string }[];
    const addition = entries.find((e) => e.kind === 'acrescimo' && e.amount === '6500.00');
    expect(addition).toBeDefined();
    const original = entries.find((e) => e.kind === 'original')!;
    expect(
      (
        await t.post(CONTRATOS, `/v1/contracts/${merenda}/value-entries/reversals`, {
          entryId: original.id,
          reason: 'Tentativa de estornar o valor original',
        })
      ).status,
    ).toBe(422);
    const reversal = await t.post(CONTRATOS, `/v1/contracts/${merenda}/value-entries/reversals`, {
      entryId: addition!.id,
      reason: 'Lançamento em duplicidade com o termo aditivo',
    });
    expect(reversal.status, JSON.stringify(reversal.body)).toBe(201);
    expect(
      (
        await t.post(CONTRATOS, `/v1/contracts/${merenda}/value-entries/reversals`, {
          entryId: addition!.id,
          reason: 'Segundo estorno do mesmo lançamento',
        })
      ).status,
    ).toBe(422);

    const past = await t.get(CONTRATOS, `/v1/contracts/${merenda}/as-of?date=${day(-30)}`);
    expect(past.status).toBe(200);
    expect(past.body.currentValue).toBe('1210000.00');
    const arroz = past.body.items.find(
      (i: { description: string }) => i.description === 'Arroz tipo 1',
    );
    expect(arroz.quantity).toBe('50000.0000');
    const now = await t.get(CONTRATOS, `/v1/contracts/${merenda}/as-of?date=${day(1)}`);
    expect(
      now.body.items.find((i: { description: string }) => i.description === 'Arroz tipo 1')
        .quantity,
    ).toBe('51000.0000');
    expect(now.body.endsOn).toBe('2029-05-31');
  });

  it('outro órgão não vê nem formaliza instrumentos', async () => {
    const list = await t.get(CONTRATOS, `/v1/contracts/${merenda}/instruments`);
    const id = list.body.items[0].id as string;
    expect((await t.get(SUL_ADMIN, `/v1/instruments/${id}`)).status).toBe(404);
    expect((await t.post(SUL_ADMIN, `/v1/instruments/${id}/formalize`, {})).status).toBeOneOf([
      403, 404,
    ]);
    expect((await t.get(SUL_ADMIN, `/v1/contracts/${merenda}/terms`)).status).toBeOneOf([403, 404]);
  });
});
