import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';

/**
 * Índices, cálculo do reajuste e memória de cálculo (fase 07, entrega 4): valores com fonte e
 * correção rastreável, fator pelas variações ou pelos números-índice, anualidade, deflação,
 * linhas de preço geradas, apostila e lançamentos de reajuste na formalização.
 */
const ADMIN = 'admin@norte.exemplo.invalid';
const CONTRATOS = 'contratos@norte.exemplo.invalid';
const GESTOR = 'gestor.saude@norte.exemplo.invalid';
const PREFEITO = 'prefeito@norte.exemplo.invalid';
const FINANCEIRO = 'financeiro@norte.exemplo.invalid';
const SUL_ADMIN = 'admin@sul.exemplo.invalid';
const PDF = Buffer.from('%PDF-1.7\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n');

let t: InspectionTestApp;
let merenda = '';
let typeId: Record<string, string> = {};
let ipca = '';

const day = (offset: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
const text = (s: string) => `${s} conforme os autos do processo.`;
const act = (email: string, id: string, body: object) =>
  t.post(email, `/v1/contract-changes/${id}/actions`, body);
const months = (year: number) =>
  Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);

async function reajuste() {
  const res = await t.post(GESTOR, `/v1/contracts/${merenda}/changes`, {
    changeTypeId: typeId.reajuste,
    origin: 'acordo',
    description: 'Reajuste anual pelo IPCA',
    justification: 'Cláusula de reajuste do contrato e pedido da contratada',
    requestedOn: day(-5),
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.id as string;
}

async function decide(id: string) {
  for (const [stepCode, kind] of [
    ['analise_gestor', 'gestor'],
    ['analise_financeira', 'financeira'],
  ] as const) {
    const fwd = await act(CONTRATOS, id, {
      action: 'encaminhar',
      stepCode,
      text: text('Encaminho'),
    });
    expect(fwd.status, JSON.stringify(fwd.body)).toBe(201);
    const op = await act(CONTRATOS, id, {
      action: 'manifestar',
      opinionKind: kind,
      text: text('De acordo'),
    });
    expect(op.status, JSON.stringify(op.body)).toBe(201);
  }
  const send = await act(CONTRATOS, id, { action: 'enviar_decisao', text: text('À decisão') });
  expect(send.status, JSON.stringify(send.body)).toBe(201);
  const ok = await act(PREFEITO, id, {
    action: 'decidir',
    decision: 'deferido',
    text: text('Defiro'),
  });
  expect(ok.status, JSON.stringify(ok.body)).toBe(201);
}

const ipcaInput = (overrides: object = {}) => ({
  method: 'indice',
  indexId: ipca,
  baseDate: day(-400),
  periodStartMonth: '2025-01',
  periodEndMonth: '2025-12',
  effectsOn: day(0),
  ...overrides,
});

beforeAll(async () => {
  t = await startInspectionTestApp();
  merenda = await t.contractOf('014/2026');
  const types = await t.get(CONTRATOS, '/v1/contract-change-types');
  typeId = Object.fromEntries(
    (types.body.items as { code: string; id: string }[]).map((x) => [x.code, x.id]),
  );
  const indices = await t.get(CONTRATOS, '/v1/adjustment-indices');
  ipca = (indices.body.items as { code: string; id: string }[]).find((i) => i.code === 'ipca')!.id;
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

describe('índices de reajuste', () => {
  it('cadastra índice, lança valores com fonte e corrige com motivo, sem apagar', async () => {
    const list = await t.get(CONTRATOS, '/v1/adjustment-indices');
    expect(list.status).toBe(200);
    expect(list.body.items.map((i: { code: string }) => i.code)).toEqual(
      expect.arrayContaining(['ipca', 'inpc', 'igpm']),
    );

    const input = { code: 'icv_local', name: 'Custo de vida local', source: 'Instituto municipal' };
    expect((await t.post(CONTRATOS, '/v1/adjustment-indices', input)).status).toBe(403);
    const created = await t.post(ADMIN, '/v1/adjustment-indices', input);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = created.body.id as string;
    expect((await t.post(ADMIN, '/v1/adjustment-indices', input)).status).toBe(422);
    const upd = await t.patch(ADMIN, `/v1/adjustment-indices/${id}`, {
      sourceUrl: 'https://indices.exemplo.invalid',
    });
    expect(upd.status, JSON.stringify(upd.body)).toBe(200);

    const value = {
      referenceMonth: '2026-01',
      monthlyRate: '0.40',
      sourceReference: 'Boletim 01/2026',
    };
    // quem só se manifesta não lança índice; sem fonte, não entra
    expect((await t.post(FINANCEIRO, `/v1/adjustment-indices/${id}/values`, value)).status).toBe(
      403,
    );
    expect(
      (
        await t.post(CONTRATOS, `/v1/adjustment-indices/${id}/values`, {
          ...value,
          sourceReference: '',
        })
      ).status,
    ).toBe(422);
    const first = await t.post(CONTRATOS, `/v1/adjustment-indices/${id}/values`, value);
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const dup = await t.post(CONTRATOS, `/v1/adjustment-indices/${id}/values`, value);
    expect(dup.status).toBe(422);
    expect(JSON.stringify(dup.body)).toMatch(/correção/);

    const fix = { ...value, monthlyRate: '0.45', supersedesId: first.body.id };
    expect((await t.post(CONTRATOS, `/v1/adjustment-indices/${id}/values`, fix)).status).toBe(422);
    const fixed = await t.post(CONTRATOS, `/v1/adjustment-indices/${id}/values`, {
      ...fix,
      reason: 'Valor revisado pelo instituto',
    });
    expect(fixed.status, JSON.stringify(fixed.body)).toBe(201);
    // o valor substituído não pode ser corrigido de novo
    const again = await t.post(CONTRATOS, `/v1/adjustment-indices/${id}/values`, {
      ...fix,
      reason: 'Outra correção',
    });
    expect(again.status).toBe(422);

    const values = await t.get(CONTRATOS, `/v1/adjustment-indices/${id}/values`);
    expect(values.body.items).toHaveLength(1);
    expect(values.body.items[0]).toMatchObject({
      referenceMonth: '2026-01-01',
      monthlyRate: '0.450000',
      supersedesId: first.body.id,
      reason: 'Valor revisado pelo instituto',
      sourceReference: 'Boletim 01/2026',
    });
  });
});

describe('cálculo do reajuste', () => {
  it('sem todos os meses do índice, recusa e diz quais faltam', async () => {
    const id = await reajuste();
    const res = await t.post(
      CONTRATOS,
      `/v1/contract-changes/${id}/price-adjustment/simulate`,
      ipcaInput(),
    );
    expect(res.status).toBe(422);
    expect(res.body.missingMonths).toContain('2024-12-01');
    await act(CONTRATOS, id, { action: 'cancelar', text: text('Cancelo') });
  });

  it('calcula pelo produto das variações, grava a memória e gera as linhas de preço', async () => {
    for (const m of months(2025)) {
      const res = await t.post(CONTRATOS, `/v1/adjustment-indices/${ipca}/values`, {
        referenceMonth: m,
        monthlyRate: '0.5',
        sourceReference: `IBGE, IPCA de ${m}`,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    }
    const id = await reajuste();
    const sim = await t.post(
      CONTRATOS,
      `/v1/contract-changes/${id}/price-adjustment/simulate`,
      ipcaInput(),
    );
    expect(sim.status, JSON.stringify(sim.body)).toBe(201);
    expect(sim.body).toMatchObject({
      method: 'indice',
      index: { code: 'ipca' },
      factor: '1.06167781',
      saved: false,
    });
    expect(sim.body.months).toHaveLength(12);
    expect(sim.body.formula).toMatch(/produto/);
    expect(sim.body.warnings.join(' ')).not.toMatch(/Anualidade/);
    const arroz = sim.body.items.find(
      (i: { description: string }) => i.description === 'Arroz tipo 1',
    );
    expect(arroz).toMatchObject({ priceBefore: '6.5000', priceAfter: '6.9009' });
    expect(Number(arroz.amount)).toBeCloseTo(Number(arroz.remaining) * 0.4009, 2);
    // simular não grava
    expect(
      (await t.get(CONTRATOS, `/v1/contract-changes/${id}/price-adjustment`)).body.adjustment,
    ).toBeNull();

    // anualidade incompleta gera aviso
    const early = await t.post(
      CONTRATOS,
      `/v1/contract-changes/${id}/price-adjustment/simulate`,
      ipcaInput({ baseDate: day(-100) }),
    );
    expect(early.body.warnings.join(' ')).toMatch(/Anualidade incompleta/);

    // o gestor não instrui o reajuste
    expect(
      (await t.put(GESTOR, `/v1/contract-changes/${id}/price-adjustment`, ipcaInput())).status,
    ).toBe(403);
    const saved = await t.put(
      CONTRATOS,
      `/v1/contract-changes/${id}/price-adjustment`,
      ipcaInput(),
    );
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.saved).toBe(true);
    const stored = await t.get(CONTRATOS, `/v1/contract-changes/${id}/price-adjustment`);
    expect(stored.body.adjustment).toMatchObject({ factor: '1.06167781', saved: true });

    const change = await t.get(CONTRATOS, `/v1/contract-changes/${id}`);
    expect(change.body.lines).toHaveLength(3);
    expect(change.body.lines.every((l: { nature: string }) => l.nature === 'preco')).toBe(true);
    expect(Number(change.body.requestedAmount)).toBeCloseTo(Number(saved.body.adjustmentAmount), 2);

    await decide(id);
    // decidido, o cálculo não muda
    expect(
      (await t.put(CONTRATOS, `/v1/contract-changes/${id}/price-adjustment`, ipcaInput())).status,
    ).toBe(409);

    const inst = await t.post(CONTRATOS, `/v1/contracts/${merenda}/instruments`, {
      kind: 'apostila',
      summary: 'Apostila de reajuste pelo IPCA',
      effectsStartOn: day(0),
      changeIds: [id],
    });
    expect(inst.status, JSON.stringify(inst.body)).toBe(201);
    const doc = await t.upload(
      CONTRATOS,
      `/v1/contracts/${merenda}/documents`,
      { kind: 'apostila', title: 'Apostila assinada', stage: 'assinado', changeId: id },
      { buf: PDF, name: 'apostila.pdf' },
    );
    expect(doc.status, JSON.stringify(doc.body)).toBe(201);
    const signed = await t.patch(CONTRATOS, `/v1/instruments/${inst.body.id}`, {
      signedOn: day(0),
      signedDocumentId: doc.body.id,
    });
    expect(signed.status, JSON.stringify(signed.body)).toBe(200);
    const done = await t.post(CONTRATOS, `/v1/instruments/${inst.body.id}/formalize`, {});
    expect(done.status, JSON.stringify(done.body)).toBe(201);

    const contract = (await t.get(CONTRATOS, `/v1/contracts/${merenda}`)).body;
    const item = contract.items.find(
      (i: { description: string }) => i.description === 'Arroz tipo 1',
    );
    expect(item.unitPrice).toMatch(/^6\.9009/);
    const values = await t.get(CONTRATOS, `/v1/contracts/${merenda}/values`);
    const readjust = (values.body.entries as { kind: string; amount: string }[])
      .filter((e) => e.kind === 'reajuste')
      .reduce((s, e) => s + Number(e.amount), 0);
    expect(readjust).toBeCloseTo(Number(saved.body.adjustmentAmount), 2);

    // o próximo reajuste parte dos efeitos deste: anualidade incompleta
    const next = await reajuste();
    const sim2 = await t.post(
      CONTRATOS,
      `/v1/contract-changes/${next}/price-adjustment/simulate`,
      ipcaInput({ baseDate: undefined, effectsOn: day(30) }),
    );
    expect(sim2.status, JSON.stringify(sim2.body)).toBe(201);
    expect(sim2.body.baseDate).toBe(day(0));
    expect(sim2.body.warnings.join(' ')).toMatch(/Anualidade incompleta/);
    expect(
      sim2.body.items.find((i: { description: string }) => i.description === 'Arroz tipo 1')
        .priceBefore,
    ).toBe('6.9009');
    await act(CONTRATOS, next, { action: 'cancelar', text: text('Cancelo') });
  });

  it('usa a razão dos números-índice e avisa a deflação no percentual manual', async () => {
    const created = await t.post(ADMIN, '/v1/adjustment-indices', {
      code: 'num_indice',
      name: 'Índice por número',
      source: 'Instituto de teste',
    });
    const idx = created.body.id as string;
    for (const [m, n] of [
      ['2025-12', '100'],
      ['2026-06', '104.5'],
    ]) {
      const res = await t.post(CONTRATOS, `/v1/adjustment-indices/${idx}/values`, {
        referenceMonth: m,
        indexNumber: n,
        sourceReference: `Tabela de ${m}`,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    }
    const id = await reajuste();
    const byNumber = await t.post(
      CONTRATOS,
      `/v1/contract-changes/${id}/price-adjustment/simulate`,
      ipcaInput({ indexId: idx, periodStartMonth: '2026-01', periodEndMonth: '2026-06' }),
    );
    expect(byNumber.status, JSON.stringify(byNumber.body)).toBe(201);
    expect(byNumber.body).toMatchObject({ factor: '1.04500000', percentage: '4.500000' });
    expect(byNumber.body.formula).toMatch(/número-índice/);

    const manual = { method: 'manual', manualPercentage: '-1.5', baseDate: day(-400) };
    const noReason = await t.post(
      CONTRATOS,
      `/v1/contract-changes/${id}/price-adjustment/simulate`,
      {
        ...ipcaInput(manual),
        indexId: null,
      },
    );
    expect(noReason.status).toBe(422);
    const deflation = await t.post(
      CONTRATOS,
      `/v1/contract-changes/${id}/price-adjustment/simulate`,
      {
        ...ipcaInput(manual),
        indexId: null,
        justification: 'Percentual definido em negociação registrada nos autos',
      },
    );
    expect(deflation.status, JSON.stringify(deflation.body)).toBe(201);
    expect(deflation.body.factor).toBe('0.98500000');
    expect(deflation.body.warnings.join(' ')).toMatch(/deflação/);
    expect(Number(deflation.body.adjustmentAmount)).toBeLessThan(0);
    await act(CONTRATOS, id, { action: 'cancelar', text: text('Cancelo') });
  });

  it('só vale para reajuste, e outro órgão não vê índices nem cálculos', async () => {
    const res = await t.post(GESTOR, `/v1/contracts/${merenda}/changes`, {
      changeTypeId: typeId.aditivo_prazo,
      origin: 'acordo',
      description: 'Prorrogação',
      justification: 'Necessidade demonstrada pela unidade demandante',
      requestedOn: day(-5),
      lines: [{ nature: 'prazo', termEndsAfter: '2028-12-31' }],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const other = await t.post(
      CONTRATOS,
      `/v1/contract-changes/${res.body.id}/price-adjustment/simulate`,
      ipcaInput(),
    );
    expect(other.status).toBe(409);

    expect((await t.get(SUL_ADMIN, `/v1/adjustment-indices/${ipca}/values`)).status).toBe(404);
    expect(
      (await t.get(SUL_ADMIN, `/v1/contract-changes/${res.body.id}/price-adjustment`)).status,
    ).toBe(404);
    const sulList = await t.get(SUL_ADMIN, '/v1/adjustment-indices');
    expect(sulList.body.items.map((i: { id: string }) => i.id)).not.toContain(ipca);
  });
});
