import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';

/**
 * Repactuação e reequilíbrio (fase 07, entrega 5): planilhas por categoria, versões fechadas que
 * não mudam, comparação, solicitado, analisado e aprovado, linhas do pedido, formalização por
 * apostila e avisos de anualidade, insumos e preclusão.
 */
const CONTRATOS = 'contratos@norte.exemplo.invalid';
const GESTOR = 'gestor.saude@norte.exemplo.invalid';
const PREFEITO = 'prefeito@norte.exemplo.invalid';
const FINANCEIRO = 'financeiro@norte.exemplo.invalid';
const SUL_ADMIN = 'admin@sul.exemplo.invalid';
const PDF = Buffer.from('%PDF-1.7\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n');

let t: InspectionTestApp;
let limpeza = '';
let itemId = '';
let typeId: Record<string, string> = {};

const day = (offset: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
const text = (s: string) => `${s} conforme os autos do processo.`;
const act = (email: string, id: string, body: object) =>
  t.post(email, `/v1/contract-changes/${id}/actions`, body);

const line = (component: string, kind: string, amount: string, module = 'Módulo 1') => ({
  module,
  component,
  kind,
  amount,
});
const servente = (salario: string, encargo: string, uniforme: string) => [
  line('Salário-base', 'salario', salario),
  line('Encargos sociais', 'encargo', encargo, 'Módulo 2'),
  line('Vale-transporte', 'beneficio', '200', 'Módulo 2'),
  line('Uniformes', 'insumo', uniforme, 'Módulo 5'),
  line('Lucro', 'lucro', '150', 'Módulo 6'),
  line('Tributos', 'tributo', '250', 'Módulo 6'),
];

async function newChange(type: string, extra: object = {}) {
  const res = await t.post(CONTRATOS, `/v1/contracts/${limpeza}/changes`, {
    changeTypeId: typeId[type],
    origin: 'acordo',
    initiative: 'contratada',
    description: `Pedido de ${type}`,
    justification: 'Pedido da contratada com a documentação comprobatória',
    requestedOn: day(-5),
    ...extra,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string; warnings: string[] };
}

async function decide(id: string, steps: [string, string][]) {
  for (const [stepCode, kind] of steps) {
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

async function formalize(kind: 'apostila' | 'termo_aditivo', changeId: string, signedOn: string) {
  const inst = await t.post(CONTRATOS, `/v1/contracts/${limpeza}/instruments`, {
    kind,
    summary: `Instrumento de teste (${kind})`,
    effectsStartOn: signedOn,
    changeIds: [changeId],
  });
  expect(inst.status, JSON.stringify(inst.body)).toBe(201);
  const doc = await t.upload(
    CONTRATOS,
    `/v1/contracts/${limpeza}/documents`,
    { kind, title: 'Instrumento assinado', stage: 'assinado', changeId },
    { buf: PDF, name: 'instrumento.pdf' },
  );
  expect(doc.status, JSON.stringify(doc.body)).toBe(201);
  const signed = await t.patch(CONTRATOS, `/v1/instruments/${inst.body.id}`, {
    signedOn,
    signedDocumentId: doc.body.id,
  });
  expect(signed.status, JSON.stringify(signed.body)).toBe(200);
  const done = await t.post(CONTRATOS, `/v1/instruments/${inst.body.id}/formalize`, {});
  expect(done.status, JSON.stringify(done.body)).toBe(201);
}

async function version(sheetId: string, body: object) {
  const res = await t.post(CONTRATOS, `/v1/cost-sheets/${sheetId}/versions`, body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const close = await t.post(CONTRATOS, `/v1/cost-sheet-versions/${res.body.id}/close`, {});
  expect(close.status, JSON.stringify(close.body)).toBe(201);
  return res.body.id as string;
}

beforeAll(async () => {
  t = await startInspectionTestApp();
  limpeza = await t.contractOf('001/2026');
  itemId = (await t.get(CONTRATOS, `/v1/contracts/${limpeza}`)).body.items[0].id;
  const types = await t.get(CONTRATOS, '/v1/contract-change-types');
  typeId = Object.fromEntries(
    (types.body.items as { code: string; id: string }[]).map((x) => [x.code, x.id]),
  );
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

describe('repactuação por planilhas de custo', () => {
  it('versiona, compara, calcula por categoria e formaliza por apostila', async () => {
    const sheetInput = {
      category: 'Servente de limpeza',
      cboCode: '5143-20',
      positions: '8',
      workload: '44 h semanais',
      collectiveAgreement: 'CCT Asseio e Conservação 2025',
      baseMonth: 1,
      contractItemId: itemId,
    };
    // o gestor de outro contrato nem vê este
    expect((await t.post(GESTOR, `/v1/contracts/${limpeza}/cost-sheets`, sheetInput)).status).toBe(
      404,
    );
    expect(
      (await t.post(FINANCEIRO, `/v1/contracts/${limpeza}/cost-sheets`, sheetInput)).status,
    ).toBe(403);
    const s1 = await t.post(CONTRATOS, `/v1/contracts/${limpeza}/cost-sheets`, sheetInput);
    expect(s1.status, JSON.stringify(s1.body)).toBe(201);
    const s2 = await t.post(CONTRATOS, `/v1/contracts/${limpeza}/cost-sheets`, {
      category: 'Encarregado',
      positions: '1',
    });
    const serv = s1.body.id as string;
    const enc = s2.body.id as string;

    const original = await version(serv, {
      kind: 'original',
      referenceDate: day(-300),
      agreementValidFrom: day(-400),
      lines: servente('1500', '600', '100'),
    });
    await version(enc, {
      kind: 'original',
      referenceDate: day(-300),
      agreementValidFrom: day(-400),
      lines: [line('Salário-base', 'salario', '2500'), line('Encargos', 'encargo', '1000')],
    });
    // versão fechada não muda
    const frozen = await t.patch(CONTRATOS, `/v1/cost-sheet-versions/${original}`, {
      notes: 'Tentativa de alteração',
    });
    expect(frozen.status).toBe(409);
    // proposta sem pedido não entra
    expect(
      (
        await t.post(CONTRATOS, `/v1/cost-sheets/${serv}/versions`, {
          kind: 'proposta',
          referenceDate: day(-10),
        })
      ).status,
    ).toBe(422);

    const change = await newChange('repactuacao');
    const draft = await t.post(CONTRATOS, `/v1/cost-sheets/${serv}/versions`, {
      kind: 'proposta',
      changeId: change.id,
      referenceDate: day(-10),
      agreementValidFrom: day(-30),
      copyFromVersionId: original,
    });
    expect(draft.status, JSON.stringify(draft.body)).toBe(201);
    let detail = await t.get(CONTRATOS, `/v1/cost-sheet-versions/${draft.body.id}`);
    expect(detail.body).toMatchObject({
      version: 2,
      status: 'rascunho',
      monthlyPerPosition: '2800.00',
    });
    expect(detail.body.lines).toHaveLength(6);
    const edited = await t.patch(CONTRATOS, `/v1/cost-sheet-versions/${draft.body.id}`, {
      lines: servente('1650', '660', '120'),
    });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    detail = await t.get(CONTRATOS, `/v1/cost-sheet-versions/${draft.body.id}`);
    expect(detail.body.monthlyPerPosition).toBe('3030.00');

    // rascunho aparece como aviso no cálculo
    let calc = await t.get(CONTRATOS, `/v1/contract-changes/${change.id}/repactuation`);
    expect(calc.status, JSON.stringify(calc.body)).toBe(200);
    expect(calc.body.warnings.join(' ')).toMatch(/rascunho/);
    expect(
      (await t.post(CONTRATOS, `/v1/cost-sheet-versions/${draft.body.id}/close`, {})).status,
    ).toBe(201);

    const cmp = await t.get(
      CONTRATOS,
      `/v1/cost-sheets/${serv}/compare?from=${original}&to=${draft.body.id}`,
    );
    expect(cmp.status, JSON.stringify(cmp.body)).toBe(200);
    expect(cmp.body).toMatchObject({
      laborDifference: '210.00',
      suppliesDifference: '20.00',
      otherDifference: '0.00',
      monthlyPerPositionDifference: '230.00',
      monthlyTotalDifference: '1840.00',
    });
    expect(
      cmp.body.lines.find((l: { component: string }) => l.component === 'Salário-base'),
    ).toMatchObject({ from: '1500.00', to: '1650.00', difference: '150.00', variation: '10.0000' });

    await version(serv, {
      kind: 'analisada',
      changeId: change.id,
      referenceDate: day(-8),
      agreementValidFrom: day(-30),
      lines: servente('1620', '648', '100'),
    });
    await version(enc, {
      kind: 'proposta',
      changeId: change.id,
      referenceDate: day(-10),
      agreementValidFrom: day(-30),
      lines: [line('Salário-base', 'salario', '2750'), line('Encargos', 'encargo', '1100')],
    });

    calc = await t.get(
      CONTRATOS,
      `/v1/contract-changes/${change.id}/repactuation?effectsOn=${day(-30)}`,
    );
    expect(calc.status, JSON.stringify(calc.body)).toBe(200);
    expect(calc.body.categories).toHaveLength(2);
    const sv = calc.body.categories.find(
      (c: { category: string }) => c.category === 'Servente de limpeza',
    );
    expect(sv).toMatchObject({
      monthlyPerPositionDifference: '168.00',
      unitPriceBefore: '5000.0000',
      unitPriceAfter: '5168.0000',
    });
    expect(Number(sv.analyzedAmount)).toBeLessThan(Number(sv.requestedAmount));
    const en = calc.body.categories.find((c: { category: string }) => c.category === 'Encarregado');
    expect(Number(en.requestedAmount)).toBeCloseTo(350 * Number(en.remainingMonths), 2);
    expect(en.analyzedAmount).toBeNull();
    const warnings = calc.body.warnings.join(' ');
    expect(warnings).toMatch(/insumos variaram/);
    expect(warnings).not.toMatch(/rascunho|anualidade|preclusão/);

    const saved = await t.put(CONTRATOS, `/v1/contract-changes/${change.id}/repactuation`, {
      effectsOn: day(-30),
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const ch = await t.get(CONTRATOS, `/v1/contract-changes/${change.id}`);
    expect(ch.body.lines.map((l: { nature: string }) => l.nature).sort()).toEqual([
      'preco',
      'valor',
    ]);
    expect(Number(ch.body.requestedAmount)).toBeCloseTo(Number(saved.body.requestedAmount), 2);

    await decide(change.id, [
      ['analise_documental', 'documental'],
      ['analise_gestor', 'gestor'],
      ['analise_financeira', 'financeira'],
      ['analise_juridica', 'juridica'],
    ]);
    // decidido, as planilhas do pedido não mudam
    expect(
      (
        await t.post(CONTRATOS, `/v1/cost-sheets/${serv}/versions`, {
          kind: 'aprovada',
          changeId: change.id,
          referenceDate: day(0),
          lines: servente('1620', '648', '100'),
        })
      ).status,
    ).toBe(409);

    await formalize('apostila', change.id, day(0));
    const contract = (await t.get(CONTRATOS, `/v1/contracts/${limpeza}`)).body;
    expect(contract.items[0].unitPrice).toMatch(/^5168/);
    const values = await t.get(CONTRATOS, `/v1/contracts/${limpeza}/values`);
    const kinds = (values.body.entries as { kind: string }[]).map((e) => e.kind);
    expect(kinds.filter((k) => k === 'repactuacao').length).toBeGreaterThanOrEqual(1);

    const list = await t.get(CONTRATOS, `/v1/contracts/${limpeza}/cost-sheets`);
    expect(list.body.items).toHaveLength(2);
    expect(
      list.body.items
        .find((s: { id: string }) => s.id === serv)
        .versions.map((v: { kind: string }) => v.kind),
    ).toEqual(['original', 'proposta', 'analisada']);
  });
});

describe('reequilíbrio', () => {
  it('exige os fatos e avisa a preclusão depois de prorrogação', async () => {
    const missing = await t.post(CONTRATOS, `/v1/contracts/${limpeza}/changes`, {
      changeTypeId: typeId.reequilibrio,
      origin: 'acordo',
      description: 'Reequilíbrio pelo aumento do combustível',
      justification: 'Pedido da contratada com notas fiscais',
      requestedOn: day(0),
    });
    expect(missing.status).toBe(422);

    // prorrogação assinada depois do fato e antes do pedido
    const term = await newChange('aditivo_prazo', {
      lines: [{ nature: 'prazo', termEndsAfter: day(400) }],
    });
    await decide(term.id, [
      ['analise_documental', 'documental'],
      ['analise_gestor', 'gestor'],
      ['analise_financeira', 'financeira'],
    ]);
    await formalize('termo_aditivo', term.id, day(-2));

    const late = await newChange('reequilibrio', {
      requestedOn: day(0),
      facts: 'Aumento extraordinário do diesel acima de qualquer previsão',
      eventsStartOn: day(-60),
      lines: [{ nature: 'valor', direction: 'acrescimo', requestedAmount: '12000.00' }],
    });
    expect(late.warnings.join(' ')).toMatch(/preclusão/);
    const calc = await t.get(CONTRATOS, `/v1/contract-changes/${late.id}/repactuation`);
    expect(calc.status).toBe(200);
    expect(calc.body.categories).toHaveLength(0);
    expect(calc.body.warnings.join(' ')).toMatch(/preclusão/);
    // sem planilha ligada, o cálculo não grava
    expect(
      (
        await t.put(CONTRATOS, `/v1/contract-changes/${late.id}/repactuation`, {
          effectsOn: day(0),
        })
      ).status,
    ).toBe(409);

    const fresh = await newChange('reequilibrio', {
      requestedOn: day(0),
      facts: 'Novo tributo criado depois da proposta (art. 134)',
      eventsStartOn: day(-1),
    });
    expect(fresh.warnings).toEqual([]);
  });

  it('outro órgão não vê planilhas nem versões', async () => {
    const list = await t.get(CONTRATOS, `/v1/contracts/${limpeza}/cost-sheets`);
    const sheet = list.body.items[0];
    expect((await t.get(SUL_ADMIN, `/v1/contracts/${limpeza}/cost-sheets`)).status).toBe(404);
    expect((await t.get(SUL_ADMIN, `/v1/cost-sheet-versions/${sheet.versions[0].id}`)).status).toBe(
      404,
    );
    expect(
      (
        await t.post(SUL_ADMIN, `/v1/cost-sheets/${sheet.id}/versions`, {
          kind: 'original',
          referenceDate: day(0),
        })
      ).status,
    ).toBe(404);
  });
});
