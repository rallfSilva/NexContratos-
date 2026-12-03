import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';

/** Fase 06, entrega 3: notas fiscais, conferência, atesto e vínculo com medições atestadas. */
const FINANCEIRO = 'financeiro@norte.exemplo.invalid';
const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';
const FISCAL_ADM = 'fiscal.adm@norte.exemplo.invalid';
const GESTOR = 'gestor.saude@norte.exemplo.invalid';
const JURIDICO = 'juridico@norte.exemplo.invalid';

let t: InspectionTestApp;
let merenda = '';
let limpeza = '';
let measurement = '';
let valued = '';
let supplierDoc = '';

beforeAll(async () => {
  t = await startInspectionTestApp();
  merenda = await t.contractOf('014/2026');
  limpeza = await t.contractOf('001/2026');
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
        reportedQuantity: '12',
        acceptedQuantity: '10',
        rejectedQuantity: '2',
      },
    ],
  });
  measurement = m.body.id;
  await t.post(FISCAL, `/v1/measurements/${measurement}/register`, {
    technicalOpinion: 'Entregas conferidas com os canhotos.',
  });
  await t.post(GESTOR, `/v1/measurements/${measurement}/decision`, {
    decision: 'atestar',
    opinion: 'Atesto a execução de outubro.',
  });
  valued = (
    await t.one<{ v: string }>(
      `select sum(amount)::text as v from contracts.measurement_valuations where measurement_id = $1`,
      [measurement],
    )
  ).v;
  supplierDoc = (
    await t.one<{ d: string }>(
      `select s.document as d from contracts.contracts c
       join contracts.suppliers s on s.id = c.supplier_id where c.id = $1`,
      [merenda],
    )
  ).d.replace(/\D/g, '');
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

let seq = 0;
const invoice = (extra: Record<string, unknown> = {}) => ({
  kind: 'nfe',
  number: `${9000 + ++seq}`,
  series: '1',
  issuedOn: '2026-11-03',
  receivedOn: '2026-11-04',
  competence: '2026-10',
  grossAmount: valued,
  ...extra,
});

describe('notas fiscais', () => {
  let id = '';

  it('o financeiro vê a medição atestada valorada e o que falta alocar', async () => {
    const res = await t.get(
      FINANCEIRO,
      `/v1/finance/measurements?contractId=${merenda}&available=true`,
    );
    expect(res.status).toBe(200);
    const m = res.body.items.find((x: { id: string }) => x.id === measurement);
    expect(m).toMatchObject({
      valuedAmount: valued,
      allocatedAmount: '0.00',
      availableAmount: valued,
      unvaluedItems: 0,
    });
    expect(m.items[0]).toMatchObject({ acceptedQuantity: '10.0000' });
    expect(m.items[0].unitPrice).not.toBeNull();
    expect((await t.get(FINANCEIRO, `/v1/finance/measurements/${measurement}`)).status).toBe(200);
    // O executado do item do contrato vem das medições atestadas (visão contract_item_execution).
    const contract = await t.get(JURIDICO, `/v1/contracts/${merenda}`);
    expect(Number(contract.body.items[0].executedQuantity)).toBeGreaterThanOrEqual(10);
  });

  it('registra a nota vinculada à medição; emitente diferente exige justificativa', async () => {
    expect((await t.post(FISCAL, `/v1/contracts/${merenda}/invoices`, invoice())).status).toBe(403);
    const mismatch = await t.post(
      FINANCEIRO,
      `/v1/contracts/${merenda}/invoices`,
      invoice({ issuerTaxId: '11222333000181' }),
    );
    expect(mismatch.status).toBe(422);
    expect(JSON.stringify(mismatch.body)).toMatch(/issuerMismatchReason/);

    const res = await t.post(
      FINANCEIRO,
      `/v1/contracts/${merenda}/invoices`,
      invoice({
        issuerTaxId: supplierDoc,
        measurements: [{ measurementId: measurement, amount: valued }],
      }),
    );
    expect(res.status).toBe(201);
    expect(res.body.warnings).toEqual([]);
    id = res.body.id;

    const detail = await t.get(FINANCEIRO, `/v1/invoices/${id}`);
    expect(detail.body).toMatchObject({
      status: 'recebida',
      competence: '2026-10',
      grossAmount: valued,
      netAmount: valued,
      balance: {
        allocatedAmount: valued,
        hasMeasurements: true,
        financialStatus: 'sem_liquidacao',
      },
    });
    expect(detail.body.measurements).toHaveLength(1);

    const events = await t.get(FINANCEIRO, `/v1/contracts/${merenda}/events`);
    expect(events.body.items.some((e: { type: string }) => e.type === 'invoice_registered')).toBe(
      true,
    );
  });

  it('a medição não é cobrada duas vezes: alocação acima do atestado é recusada', async () => {
    const res = await t.post(
      FINANCEIRO,
      `/v1/contracts/${merenda}/invoices`,
      invoice({
        grossAmount: '10.00',
        measurements: [{ measurementId: measurement, amount: '1.00' }],
      }),
    );
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body)).toMatch(/amount/);
    const m = await t.get(FINANCEIRO, `/v1/finance/measurements/${measurement}`);
    expect(m.body.availableAmount).toBe('0.00');
  });

  it('conferência e atesto: só o designado atesta, com devolução no meio', async () => {
    expect(
      (
        await t.post(FINANCEIRO, `/v1/invoices/${id}/attest`, {
          decision: 'atestar',
          opinion: 'Atesto o recebimento.',
        })
      ).status,
    ).toBe(403);
    expect(
      (await t.post(FINANCEIRO, `/v1/invoices/${id}/actions`, { action: 'enviar_atesto' })).status,
    ).toBe(409);
    expect(
      (await t.post(FINANCEIRO, `/v1/invoices/${id}/actions`, { action: 'iniciar_conferencia' }))
        .status,
    ).toBe(201);
    expect(
      (
        await t.post(FINANCEIRO, `/v1/invoices/${id}/reviews`, {
          kind: 'inconsistencia',
          notes: 'Data de emissão conferida com o DANFE.',
        })
      ).status,
    ).toBe(201);
    expect(
      (await t.post(FINANCEIRO, `/v1/invoices/${id}/actions`, { action: 'enviar_atesto' })).status,
    ).toBe(201);
    expect((await t.patch(FINANCEIRO, `/v1/invoices/${id}`, { description: 'x' })).status).toBe(
      409,
    );

    const back = await t.post(GESTOR, `/v1/invoices/${id}/attest`, {
      decision: 'devolver',
      opinion: 'Falta o número do empenho no corpo da nota.',
    });
    expect(back.status).toBe(201);
    expect((await t.get(FINANCEIRO, `/v1/invoices/${id}`)).body.status).toBe('aguardando_correcao');
    for (const action of ['retomar_conferencia', 'enviar_atesto']) {
      expect((await t.post(FINANCEIRO, `/v1/invoices/${id}/actions`, { action })).status).toBe(201);
    }

    expect(
      (
        await t.post(JURIDICO, `/v1/invoices/${id}/attest`, {
          decision: 'atestar',
          opinion: 'Atesto o recebimento.',
        })
      ).status,
    ).toBe(403);
    const wrong = await t.post(FISCAL, `/v1/invoices/${id}/attest`, {
      decision: 'atestar',
      opinion: 'Atesto o recebimento.',
      attestedAmount: '1.00',
    });
    expect(wrong.status).toBe(422);
    const ok = await t.post(FISCAL, `/v1/invoices/${id}/attest`, {
      decision: 'atestar',
      opinion: 'Atesto o recebimento dos gêneros de outubro.',
    });
    expect(ok.status).toBe(201);

    const detail = await t.get(FINANCEIRO, `/v1/invoices/${id}`);
    expect(detail.body).toMatchObject({
      status: 'atestada',
      attestedAmount: valued,
      balance: { liquidableAmount: valued, toLiquidateAmount: valued },
    });
    expect(detail.body.reviews.map((r: { kind: string }) => r.kind)).toEqual([
      'conferencia',
      'inconsistencia',
      'encaminhamento',
      'devolucao',
      'conferencia',
      'encaminhamento',
      'atesto',
    ]);
    expect(detail.body.history.length).toBeGreaterThan(1);
    const events = await t.get(FINANCEIRO, `/v1/contracts/${merenda}/events`);
    expect(events.body.items.some((e: { type: string }) => e.type === 'invoice_attested')).toBe(
      true,
    );
    const pending = await t.get(FINANCEIRO, `/v1/invoices?pending=true&contractId=${merenda}`);
    expect(pending.body.items.some((i: { id: string }) => i.id === id)).toBe(false);
  });

  it('nota sem medição: atesto pelo valor informado; rejeição exige motivo e libera o número', async () => {
    const res = await t.post(FINANCEIRO, `/v1/contracts/${limpeza}/invoices`, {
      kind: 'nfse',
      number: '777',
      issuedOn: '2026-11-05',
      receivedOn: '2026-11-05',
      grossAmount: '5000.00',
      discountAmount: '100.00',
      items: [{ description: 'Posto de limpeza (novembro)', quantity: '1', unitPrice: '5000' }],
    });
    expect(res.status).toBe(201);
    const nf = res.body.id;
    expect(
      (await t.post(FINANCEIRO, `/v1/invoices/${nf}/actions`, { action: 'rejeitar' })).status,
    ).toBe(422);
    expect(
      (
        await t.post(FINANCEIRO, `/v1/invoices/${nf}/actions`, {
          action: 'rejeitar',
          notes: 'Nota emitida com CNAE incorreto.',
        })
      ).status,
    ).toBe(201);

    const again = await t.post(FINANCEIRO, `/v1/contracts/${limpeza}/invoices`, {
      kind: 'nfse',
      number: '777',
      issuedOn: '2026-11-06',
      receivedOn: '2026-11-06',
      grossAmount: '5000.00',
      discountAmount: '100.00',
    });
    expect(again.status).toBe(201);
    const nf2 = again.body.id;
    for (const action of ['iniciar_conferencia', 'enviar_atesto']) {
      await t.post(FINANCEIRO, `/v1/invoices/${nf2}/actions`, { action });
    }
    const over = await t.post(FISCAL_ADM, `/v1/invoices/${nf2}/attest`, {
      decision: 'atestar',
      opinion: 'Atesto a execução do mês.',
      attestedAmount: '4950.00',
    });
    expect(over.status).toBe(422);
    const ok = await t.post(FISCAL_ADM, `/v1/invoices/${nf2}/attest`, {
      decision: 'atestar',
      opinion: 'Atesto parcialmente: um dia sem cobertura do posto.',
      attestedAmount: '4700.00',
    });
    expect(ok.status).toBe(201);
    expect(ok.body.warnings[0]).toMatch(/menor que o cobrado/);
    const detail = await t.get(FINANCEIRO, `/v1/invoices/${nf2}`);
    expect(detail.body).toMatchObject({
      attestedAmount: '4700.00',
      netAmount: '4900.00',
      balance: { hasMeasurements: false, liquidableAmount: '4700.00' },
    });

    // Nota atestada sem liquidação pode ser cancelada, com motivo.
    expect(
      (
        await t.post(FINANCEIRO, `/v1/invoices/${nf2}/actions`, {
          action: 'cancelar',
          notes: 'Substituída por nota com competência correta.',
        })
      ).status,
    ).toBe(201);
  });
});
