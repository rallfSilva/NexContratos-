import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';

/**
 * Pendências da fase 07 (fase 08, entrega 0): diferença retroativa cobrada por nota
 * complementar, apostilas cadastrais (razão social e empenho), limites, fluxos e tipos editáveis
 * com motivo e auditoria, e o arquivo da fonte dos valores de índice.
 */
const ADMIN = 'admin@norte.exemplo.invalid';
const CONTRATOS = 'contratos@norte.exemplo.invalid';
const GESTOR = 'gestor.saude@norte.exemplo.invalid';
const PREFEITO = 'prefeito@norte.exemplo.invalid';
const FINANCEIRO = 'financeiro@norte.exemplo.invalid';
const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';
const PDF = Buffer.from('%PDF-1.7\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n');

let t: InspectionTestApp;
let merenda = '';
let limpeza = '';
let typeId: Record<string, string> = {};

const day = (offset: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
const text = (s: string) => `${s} conforme os autos do processo.`;
const act = (email: string, id: string, body: object) =>
  t.post(email, `/v1/contract-changes/${id}/actions`, body);

async function request(type: string, lines: object[] = []) {
  const res = await t.post(GESTOR, `/v1/contracts/${merenda}/changes`, {
    changeTypeId: typeId[type],
    origin: 'acordo',
    description: `Pedido de teste do tipo ${type}`,
    justification: 'Necessidade demonstrada pela unidade demandante',
    requestedOn: day(-5),
    lines,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.id as string;
}

/** Apostilamento e reajuste: gestor, financeiro e decisão da autoridade. */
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

async function apostila(changeId: string, effectsStartOn = day(0)) {
  const inst = await t.post(CONTRATOS, `/v1/contracts/${merenda}/instruments`, {
    kind: 'apostila',
    summary: 'Apostila de teste',
    effectsStartOn,
    changeIds: [changeId],
  });
  expect(inst.status, JSON.stringify(inst.body)).toBe(201);
  return inst.body.id as string;
}

async function signAndFormalize(instrumentId: string, changeId: string) {
  const doc = await t.upload(
    CONTRATOS,
    `/v1/contracts/${merenda}/documents`,
    { kind: 'apostila', title: 'Apostila assinada', stage: 'assinado', changeId },
    { buf: PDF, name: 'apostila.pdf' },
  );
  expect(doc.status, JSON.stringify(doc.body)).toBe(201);
  const signed = await t.patch(CONTRATOS, `/v1/instruments/${instrumentId}`, {
    signedOn: day(0),
    signedDocumentId: doc.body.id,
  });
  expect(signed.status, JSON.stringify(signed.body)).toBe(200);
  const done = await t.post(CONTRATOS, `/v1/instruments/${instrumentId}/formalize`, {});
  expect(done.status, JSON.stringify(done.body)).toBe(201);
}

beforeAll(async () => {
  t = await startInspectionTestApp();
  merenda = await t.contractOf('014/2026');
  limpeza = await t.contractOf('001/2026');
  const types = await t.get(CONTRATOS, '/v1/contract-change-types');
  typeId = Object.fromEntries(
    (types.body.items as { code: string; id: string }[]).map((x) => [x.code, x.id]),
  );
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

describe('pendências da fase 07', () => {
  it('a diferença retroativa do reajuste é cobrada por nota complementar da mesma medição', async () => {
    const item = await t.one<{ id: string }>(
      `select id from contracts.contract_items where contract_id = $1 order by position limit 1`,
      [merenda],
    );
    const m = await t.post(FISCAL, `/v1/contracts/${merenda}/measurements`, {
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      items: [
        {
          contractItemId: item.id,
          description: 'Gênero alimentício',
          reportedQuantity: '10',
          acceptedQuantity: '10',
          rejectedQuantity: '0',
        },
      ],
    });
    expect(m.status, JSON.stringify(m.body)).toBe(201);
    const measurement = m.body.id as string;
    await t.post(FISCAL, `/v1/measurements/${measurement}/register`, {
      technicalOpinion: 'Entregas conferidas com os canhotos.',
    });
    const att = await t.post(GESTOR, `/v1/measurements/${measurement}/decision`, {
      decision: 'atestar',
      opinion: 'Atesto a execução de outubro.',
    });
    expect(att.status, JSON.stringify(att.body)).toBe(201);
    const before = await t.get(FINANCEIRO, `/v1/finance/measurements/${measurement}`);
    const valued = Number(before.body.valuedAmount);
    expect(before.body.retroactiveAmount).toBe('0.00');

    // reajuste manual de 10% com efeitos desde 01/10, formalizado depois da medição
    const id = await request('reajuste');
    const saved = await t.put(CONTRATOS, `/v1/contract-changes/${id}/price-adjustment`, {
      method: 'manual',
      manualPercentage: '10',
      justification: 'Percentual acordado com a contratada conforme a cláusula de reajuste',
      baseDate: day(-400),
      periodStartMonth: '2025-01',
      periodEndMonth: '2025-12',
      effectsOn: '2026-10-01',
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    await decide(id);
    const inst = await apostila(id, '2026-10-01');
    await signAndFormalize(inst, id);

    const list = await t.get(
      FINANCEIRO,
      `/v1/finance/measurements?contractId=${merenda}&retroactive=true`,
    );
    expect(list.status).toBe(200);
    expect(list.body.items.map((x: { id: string }) => x.id)).toEqual([measurement]);
    const after = list.body.items[0];
    const retro = Number(after.retroactiveAmount);
    expect(retro).toBeCloseTo(valued * 0.1, 1);
    expect(Number(after.availableAmount)).toBeCloseTo(valued + retro, 2);

    const diffs = await t.get(
      FINANCEIRO,
      `/v1/finance/retroactive-differences?contractId=${merenda}`,
    );
    expect(diffs.status).toBe(200);
    expect(diffs.body.items).toHaveLength(1);
    expect(diffs.body.items[0]).toMatchObject({
      measurement: { id: measurement },
      instrument: { label: '1ª apostila' },
      quantity: '10.0000',
    });
    expect(Number(diffs.body.totalAmount)).toBeCloseTo(retro, 2);

    // nota do valor atestado e nota complementar da diferença, ambas na mesma medição
    const main = await t.post(FINANCEIRO, `/v1/contracts/${merenda}/invoices`, {
      kind: 'nfe',
      number: '7001',
      series: '1',
      issuedOn: '2026-11-03',
      receivedOn: '2026-11-04',
      competence: '2026-10',
      grossAmount: valued.toFixed(2),
      measurements: [{ measurementId: measurement, amount: valued.toFixed(2) }],
    });
    expect(main.status, JSON.stringify(main.body)).toBe(201);
    const complementary = await t.post(FINANCEIRO, `/v1/contracts/${merenda}/invoices`, {
      kind: 'nfe',
      number: '7002',
      series: '1',
      issuedOn: '2026-12-01',
      receivedOn: '2026-12-02',
      competence: '2026-10',
      grossAmount: retro.toFixed(2),
      measurements: [{ measurementId: measurement, amount: retro.toFixed(2) }],
    });
    expect(complementary.status, JSON.stringify(complementary.body)).toBe(201);
    const final = await t.get(FINANCEIRO, `/v1/finance/measurements/${measurement}`);
    expect(final.body.availableAmount).toBe('0.00');
  });

  it('apostila de razão social muda o fornecedor; a de empenho só aceita empenho do contrato', async () => {
    const supplier = await t.one<{ id: string; name: string; organization_id: string }>(
      `select s.id, s.name, c.organization_id from contracts.contracts c
       join contracts.suppliers s on s.id = c.supplier_id where c.id = $1`,
      [merenda],
    );
    // linha cadastral sem o novo nome é recusada
    const bad = await t.post(GESTOR, `/v1/contracts/${merenda}/changes`, {
      changeTypeId: typeId.apostilamento,
      origin: 'acordo',
      description: 'Alteração da razão social da contratada',
      justification: 'Alteração contratual registrada na junta comercial',
      requestedOn: day(-5),
      lines: [{ nature: 'cadastral', cadastralField: 'razao_social' }],
    });
    expect(bad.status).toBe(422);

    const id = await request('apostilamento', [
      {
        nature: 'cadastral',
        cadastralField: 'razao_social',
        textBefore: supplier.name,
        textAfter: '[FICTÍCIO] Alimentos Renomeados S.A.',
        description: 'Alteração da razão social registrada na junta comercial',
      },
    ]);
    const change = await t.get(CONTRATOS, `/v1/contract-changes/${id}`);
    expect(change.body.lines[0]).toMatchObject({
      nature: 'cadastral',
      cadastralField: 'razao_social',
      commitment: null,
    });
    await decide(id);
    const inst = await apostila(id);
    const preview = (await t.get(CONTRATOS, `/v1/instruments/${inst}`)).body.preview;
    expect(preview.cadastralEntries).toEqual([
      {
        field: 'razao_social',
        before: supplier.name,
        after: '[FICTÍCIO] Alimentos Renomeados S.A.',
      },
    ]);
    // a simulação não muda o fornecedor
    expect(
      (
        await t.one<{ name: string }>(`select name from contracts.suppliers where id = $1`, [
          supplier.id,
        ])
      ).name,
    ).toBe(supplier.name);
    await signAndFormalize(inst, id);
    expect(
      (
        await t.one<{ name: string }>(`select name from contracts.suppliers where id = $1`, [
          supplier.id,
        ])
      ).name,
    ).toBe('[FICTÍCIO] Alimentos Renomeados S.A.');
    const history = await t.one<{ n: number }>(
      `select count(*)::int as n from contracts.supplier_name_entries
       where supplier_id = $1 and value_before = $2`,
      [supplier.id, supplier.name],
    );
    expect(history.n).toBe(1);
    const audit = await t.one<{ n: number }>(
      `select count(*)::int as n from core.audit_logs
       where action = 'supplier.renamed_by_instrument' and entity_id = $1`,
      [supplier.id],
    );
    expect(audit.n).toBe(1);

    // empenho de outro contrato é recusado; do próprio contrato, aceito
    const other = await t.one<{ id: string; organization_id: string; supplier_id: string }>(
      `select id, organization_id, supplier_id, tenant_id from contracts.contracts where id = $1`,
      [limpeza],
    );
    const tenant = await t.one<{ tenant_id: string }>(
      `select tenant_id from contracts.contracts where id = $1`,
      [merenda],
    );
    const foreign = await t.one<{ id: string }>(
      `insert into contracts.commitments (tenant_id, contract_id, organization_id, supplier_id,
         number, year, issued_on, kind)
       values ($1, $2, $3, $4, '2026NE900', 2026, '2026-02-01', 'ordinario') returning id`,
      [tenant.tenant_id, limpeza, other.organization_id, other.supplier_id],
    );
    const own = await t.one<{ id: string }>(
      `insert into contracts.commitments (tenant_id, contract_id, organization_id, supplier_id,
         number, year, issued_on, kind)
       values ($1, $2, $3, $4, '2026NE901', 2026, '2026-02-01', 'ordinario') returning id`,
      [tenant.tenant_id, merenda, supplier.organization_id, supplier.id],
    );
    const wrong = await t.post(GESTOR, `/v1/contracts/${merenda}/changes`, {
      changeTypeId: typeId.apostilamento,
      origin: 'acordo',
      description: 'Vinculação de empenho ao contrato',
      justification: 'Empenho emitido para a despesa do exercício',
      requestedOn: day(-5),
      lines: [{ nature: 'cadastral', cadastralField: 'empenho', commitmentId: foreign.id }],
    });
    expect(wrong.status).toBe(422);
    expect(JSON.stringify(wrong.body)).toMatch(/empenho/);
    const ok = await request('apostilamento', [
      { nature: 'cadastral', cadastralField: 'empenho', commitmentId: own.id },
    ]);
    const detail = await t.get(CONTRATOS, `/v1/contract-changes/${ok}`);
    expect(detail.body.lines[0].commitment).toMatchObject({ id: own.id, number: '2026NE901' });
  });

  it('limites editáveis só com motivo e permissão, com auditoria', async () => {
    const list = await t.get(CONTRATOS, '/v1/change-limit-rules');
    expect(list.status).toBe(200);
    const rule = (
      list.body.items as { id: string; legalRegime: string; scope: string; additionsPct: string }[]
    ).find((r) => r.legalRegime === 'lei_14133' && r.scope === 'padrao')!;
    expect(Number(rule.additionsPct)).toBe(25);
    const body = { additionsPct: '20', suppressionsPct: '25' };
    expect((await t.patch(GESTOR, `/v1/change-limit-rules/${rule.id}`, body)).status).toBe(403);
    expect((await t.patch(ADMIN, `/v1/change-limit-rules/${rule.id}`, body)).status).toBe(422);
    const res = await t.patch(ADMIN, `/v1/change-limit-rules/${rule.id}`, {
      ...body,
      reason: 'Decreto municipal fixou limite menor para acréscimos',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(Number(res.body.additionsPct)).toBe(20);
    const audit = await t.one<{ n: number }>(
      `select count(*)::int as n from core.audit_logs
       where action = 'change_limit_rule.updated' and entity_id = $1`,
      [rule.id],
    );
    expect(audit.n).toBe(1);
  });

  it('fluxos editáveis respeitam a ordem e não tiram a etapa de pedido aberto', async () => {
    const flows = await t.get(CONTRATOS, '/v1/change-workflows');
    const flow = (
      flows.body.items as { id: string; track: string; isDefault: boolean; steps: object[] }[]
    ).find((w) => w.track === 'apostilamento' && w.isDefault)!;
    const reason = 'Revisão do fluxo aprovada pela controladoria';
    const steps = (codes: string[]) => codes.map((stepCode) => ({ stepCode, required: true }));

    const noDecision = await t.put(ADMIN, `/v1/change-workflows/${flow.id}/steps`, {
      steps: steps(['registro', 'analise_gestor', 'formalizacao']),
      reason,
    });
    expect(noDecision.status).toBe(422);
    const wrongOrder = await t.put(ADMIN, `/v1/change-workflows/${flow.id}/steps`, {
      steps: steps(['registro', 'decisao', 'analise_gestor', 'formalizacao']),
      reason,
    });
    expect(wrongOrder.status).toBe(422);
    const badRole = await t.put(ADMIN, `/v1/change-workflows/${flow.id}/steps`, {
      steps: [
        { stepCode: 'registro', required: true },
        { stepCode: 'decisao', required: true, roleCode: 'perfil_inexistente' },
      ],
      reason,
    });
    expect(badRole.status).toBe(422);

    // pedido aberto na análise do gestor impede retirar essa etapa
    const open = await request('apostilamento', [
      {
        nature: 'clausula',
        textAfter: 'Nova redação da cláusula de pagamento',
        clauseReference: '5.1',
      },
    ]);
    const fwd = await act(CONTRATOS, open, {
      action: 'encaminhar',
      stepCode: 'analise_gestor',
      text: text('Encaminho'),
    });
    expect(fwd.status, JSON.stringify(fwd.body)).toBe(201);
    const blocked = await t.put(ADMIN, `/v1/change-workflows/${flow.id}/steps`, {
      steps: steps(['registro', 'analise_financeira', 'decisao', 'formalizacao', 'encerramento']),
      reason,
    });
    expect(blocked.status).toBe(422);
    expect(JSON.stringify(blocked.body)).toMatch(/pedidos abertos/);

    const res = await t.put(ADMIN, `/v1/change-workflows/${flow.id}/steps`, {
      steps: [
        { stepCode: 'registro', required: true },
        { stepCode: 'analise_gestor', required: true, dueDays: 3 },
        { stepCode: 'analise_juridica', required: false, dueDays: 5 },
        { stepCode: 'analise_financeira', required: true },
        { stepCode: 'decisao', required: true, dueDays: 10 },
        { stepCode: 'formalizacao', required: true },
        { stepCode: 'atualizacao_contrato', required: true },
        { stepCode: 'encerramento', required: true },
      ],
      reason,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const after = (await t.get(CONTRATOS, '/v1/change-workflows')).body.items.find(
      (w: { id: string }) => w.id === flow.id,
    );
    expect(after.steps.map((s: { stepCode: string }) => s.stepCode)).toContain('analise_juridica');
    expect(after.steps[1]).toMatchObject({ stepCode: 'analise_gestor', dueDays: 3 });
    await act(CONTRATOS, open, { action: 'cancelar', text: text('Cancelo') });
  });

  it('tipos editáveis: não desativa o único tipo ativo da trilha', async () => {
    const reason = 'Ajuste do catálogo de tipos do órgão';
    expect(
      (
        await t.patch(GESTOR, `/v1/contract-change-types/${typeId.acrescimo}`, {
          active: false,
          reason,
        })
      ).status,
    ).toBe(403);
    const res = await t.patch(ADMIN, `/v1/contract-change-types/${typeId.acrescimo}`, {
      name: 'Acréscimo quantitativo',
      active: false,
      reason,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const types = (await t.get(CONTRATOS, '/v1/contract-change-types')).body.items;
    expect(types.find((x: { id: string }) => x.id === typeId.acrescimo)).toMatchObject({
      name: 'Acréscimo quantitativo',
      active: false,
    });
    const last = await t.patch(ADMIN, `/v1/contract-change-types/${typeId.apostilamento}`, {
      active: false,
      reason,
    });
    expect(last.status).toBe(422);
    expect(JSON.stringify(last.body)).toMatch(/único tipo ativo/);
  });

  it('o valor do índice guarda o arquivo da fonte e permite baixá-lo', async () => {
    const indices = await t.get(CONTRATOS, '/v1/adjustment-indices');
    const inpc = (indices.body.items as { code: string; id: string }[]).find(
      (i) => i.code === 'inpc',
    )!.id;
    expect(
      (await t.upload(FINANCEIRO, '/v1/adjustment-indices/files', {}, { buf: PDF, name: 'x.pdf' }))
        .status,
    ).toBe(403);
    const up = await t.upload(
      CONTRATOS,
      '/v1/adjustment-indices/files',
      {},
      { buf: PDF, name: 'inpc-2026-01.pdf' },
    );
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    const value = await t.post(CONTRATOS, `/v1/adjustment-indices/${inpc}/values`, {
      referenceMonth: '2026-01',
      monthlyRate: '0.42',
      sourceReference: 'IBGE, INPC de janeiro de 2026',
      fileId: up.body.fileId,
    });
    expect(value.status, JSON.stringify(value.body)).toBe(201);
    const values = await t.get(CONTRATOS, `/v1/adjustment-indices/${inpc}/values`);
    expect(values.body.items[0]).toMatchObject({ fileId: up.body.fileId });
    const file = await t.get(GESTOR, `/v1/adjustment-index-values/${value.body.id}/file`);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('application/pdf');
  });
});
