import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';

/** Fase 06, entrega 5: pagamentos, ordem cronológica, saldos e exercícios. */
const FINANCEIRO = 'financeiro@norte.exemplo.invalid';
const LIQUIDANTE = 'controle@norte.exemplo.invalid';
const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';
const JURIDICO = 'juridico@norte.exemplo.invalid';

let t: InspectionTestApp;
let merenda = '';
let manutencao = '';
let iss = '';
let older = '';
let newer = '';
let olderInvoice = '';

async function attestedInvoice(number: string, gross: string) {
  const id = (
    await t.post(FINANCEIRO, `/v1/contracts/${merenda}/invoices`, {
      kind: 'nfe',
      number,
      issuedOn: '2026-11-01',
      receivedOn: '2026-11-02',
      grossAmount: gross,
    })
  ).body.id as string;
  for (const action of ['iniciar_conferencia', 'enviar_atesto']) {
    await t.post(FINANCEIRO, `/v1/invoices/${id}/actions`, { action });
  }
  await t.post(FISCAL, `/v1/invoices/${id}/attest`, {
    decision: 'atestar',
    opinion: 'Atesto o recebimento dos gêneros.',
  });
  return id;
}

beforeAll(async () => {
  t = await startInspectionTestApp();
  merenda = await t.contractOf('014/2026');
  manutencao = await t.contractOf('031/2025');
  await t.owner.query(
    `insert into core.user_roles (tenant_id, membership_id, role_id)
     select m.tenant_id, m.id, r.id
     from core.memberships m
     join core.users u on u.id = m.user_id
     join core.tenants tn on tn.id = m.tenant_id
     join core.roles r on r.tenant_id = m.tenant_id and r.code = 'finance'
     where tn.slug = 'exemplo-norte' and u.email = $1`,
    [LIQUIDANTE],
  );
  const types = await t.get(FINANCEIRO, '/v1/finance/withholding-types');
  iss = types.body.items.find((x: { code: string }) => x.code === 'iss').id;
  const commitment = (
    await t.post(FINANCEIRO, `/v1/contracts/${merenda}/commitments`, {
      number: '2026NE000500',
      issuedOn: '2026-03-01',
      kind: 'global',
      initialAmount: '10000.00',
      fundingSource: '1550 - Alimentação escolar',
    })
  ).body.id;
  olderInvoice = await attestedInvoice('5001', '1000.00');
  const newerInvoice = await attestedInvoice('5002', '2000.00');
  older = (
    await t.post(LIQUIDANTE, `/v1/invoices/${olderInvoice}/liquidations`, {
      commitmentId: commitment,
      documentNumber: 'NL-5001',
      liquidatedOn: '2026-11-10',
      grossAmount: '1000.00',
      withholdings: [{ withholdingTypeId: iss, baseAmount: '1000.00', rate: '5', amount: '50.00' }],
    })
  ).body.id;
  newer = (
    await t.post(LIQUIDANTE, `/v1/invoices/${newerInvoice}/liquidations`, {
      commitmentId: commitment,
      documentNumber: 'NL-5002',
      liquidatedOn: '2026-11-15',
      grossAmount: '2000.00',
    })
  ).body.id;
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

describe('pagamentos e ordem cronológica', () => {
  let outOfOrder = '';

  it('a fila mostra as liquidações por data, na mesma entidade e fonte', async () => {
    const res = await t.get(FINANCEIRO, `/v1/finance/payment-queue?contractId=${merenda}`);
    expect(res.status).toBe(200);
    const mine = res.body.items.filter((x: { liquidation: { id: string } }) =>
      [older, newer].includes(x.liquidation.id),
    );
    expect(
      mine.map((x: { liquidation: { documentNumber: string } }) => x.liquidation.documentNumber),
    ).toEqual(['NL-5001', 'NL-5002']);
    expect(mine[1].position).toBeGreaterThan(mine[0].position);
  });

  it('pagar à frente exige justificativa; com ela, fica marcado', async () => {
    const body = { documentNumber: 'OB-9002', paidOn: '2026-11-20', netAmount: '2000.00' };
    const blocked = await t.post(FINANCEIRO, `/v1/liquidations/${newer}/payments`, body);
    expect(blocked.status).toBe(422);
    expect(JSON.stringify(blocked.body)).toMatch(/NL-5001/);

    const ok = await t.post(FINANCEIRO, `/v1/liquidations/${newer}/payments`, {
      ...body,
      outOfOrderReason: 'Decisão judicial determinou o pagamento imediato desta parcela.',
    });
    expect(ok.status).toBe(201);
    expect(ok.body.warnings[0]).toMatch(/fora da ordem cronológica/);
    outOfOrder = ok.body.id;

    const list = await t.get(FINANCEIRO, `/v1/payments?contractId=${merenda}&outOfOrder=true`);
    expect(list.body.items.map((p: { id: string }) => p.id)).toContain(outOfOrder);
    const detail = await t.get(FINANCEIRO, `/v1/payments/${outOfOrder}`);
    expect(detail.body).toMatchObject({
      grossAmount: '2000.00',
      outOfOrder: true,
      fundingSource: '1550 - Alimentação escolar',
    });
  });

  it('pagamento parcial e total, sem passar do saldo nem das retenções apuradas', async () => {
    const partial = await t.post(FINANCEIRO, `/v1/liquidations/${older}/payments`, {
      documentNumber: 'OB-9001',
      paidOn: '2026-11-21',
      netAmount: '500.00',
    });
    expect(partial.status).toBe(201);
    expect(partial.body.warnings).toEqual([]);
    const inv = await t.get(FINANCEIRO, `/v1/invoices/${olderInvoice}`);
    expect(inv.body.balance.financialStatus).toBe('parcialmente_paga');

    const tooMuch = await t.post(FINANCEIRO, `/v1/liquidations/${older}/payments`, {
      documentNumber: 'OB-9003',
      paidOn: '2026-11-22',
      netAmount: '501.00',
    });
    expect(tooMuch.status).toBe(422);
    const withheld = await t.post(FINANCEIRO, `/v1/liquidations/${older}/payments`, {
      documentNumber: 'OB-9003',
      paidOn: '2026-11-22',
      netAmount: '400.00',
      withheldAmount: '60.00',
    });
    expect(withheld.status).toBe(422);
    expect(JSON.stringify(withheld.body)).toMatch(/withheldAmount/);

    const rest = await t.post(FINANCEIRO, `/v1/liquidations/${older}/payments`, {
      documentNumber: 'OB-9003',
      paidOn: '2026-11-22',
      netAmount: '450.00',
      withheldAmount: '50.00',
    });
    expect(rest.status).toBe(201);
    const l = await t.get(FINANCEIRO, `/v1/liquidations/${older}`);
    expect(l.body).toMatchObject({
      paidAmount: '1000.00',
      toPayAmount: '0.00',
      paidWithheldAmount: '50.00',
    });
    expect(l.body.payments).toHaveLength(2);
    const paid = await t.get(FINANCEIRO, `/v1/invoices/${olderInvoice}`);
    expect(paid.body.balance.financialStatus).toBe('paga');
  });

  it('liquidação com pagamento não é estornada; o estorno do pagamento devolve o saldo', async () => {
    const blocked = await t.post(LIQUIDANTE, `/v1/liquidations/${newer}/reverse`, {
      reason: 'Tentativa de estorno com pagamento registrado.',
    });
    expect(blocked.status).toBe(409);
    expect(JSON.stringify(blocked.body)).toMatch(/estorne o pagamento/);
    expect(
      (
        await t.post(FINANCEIRO, `/v1/payments/${outOfOrder}/reverse`, {
          reason: 'Ordem bancária devolvida pelo banco.',
        })
      ).status,
    ).toBe(201);
    const l = await t.get(FINANCEIRO, `/v1/liquidations/${newer}`);
    expect(l.body.toPayAmount).toBe('2000.00');
    expect(
      (
        await t.post(FINANCEIRO, `/v1/payments/${outOfOrder}/reverse`, {
          reason: 'Estorno repetido por engano.',
        })
      ).status,
    ).toBe(409);
    const events = await t.get(FINANCEIRO, `/v1/contracts/${merenda}/events`);
    const types = events.body.items.map((e: { type: string }) => e.type);
    expect(types).toEqual(expect.arrayContaining(['payment_registered', 'payment_reversed']));
  });

  it('conta bancária de outro fornecedor é recusada; perfil sem permissão recebe 403', async () => {
    const other = await t.one<{ id: string } | undefined>(
      `select a.id from contracts.supplier_bank_accounts a
       join contracts.contracts c on c.tenant_id = a.tenant_id
       where c.id = $1 and a.supplier_id <> c.supplier_id limit 1`,
      [merenda],
    );
    if (other) {
      const res = await t.post(FINANCEIRO, `/v1/liquidations/${newer}/payments`, {
        documentNumber: 'OB-9004',
        paidOn: '2026-11-23',
        netAmount: '10.00',
        bankAccountId: other.id,
      });
      expect(res.status).toBe(422);
    }
    expect(
      (
        await t.post(JURIDICO, `/v1/liquidations/${newer}/payments`, {
          documentNumber: 'OB-9005',
          paidOn: '2026-11-23',
          netAmount: '10.00',
        })
      ).status,
    ).toBe(403);
  });
});

describe('saldos do contrato e exercícios', () => {
  it('quebra por exercício e restos a pagar, sem o aviso provisório do livro de valores', async () => {
    for (const [number, issuedOn, amount] of [
      ['2025NE000900', '2025-06-01', '30000.00'],
      ['2026NE000900', '2026-02-01', '20000.00'],
    ]) {
      const res = await t.post(FINANCEIRO, `/v1/contracts/${manutencao}/commitments`, {
        number,
        issuedOn,
        kind: 'global',
        initialAmount: amount,
      });
      expect(res.status).toBe(201);
    }
    const res = await t.get(FINANCEIRO, `/v1/contracts/${manutencao}/finance`);
    expect(res.status).toBe(200);
    expect(res.body.balance).toMatchObject({
      currentValue: '95000.00',
      committedAmount: '50000.00',
      toCommitAmount: '45000.00',
    });
    const y2025 = res.body.years.find((y: { year: number }) => y.year === 2025);
    expect(y2025).toMatchObject({ committedAmount: '30000.00', rpUnprocessedAmount: '30000.00' });
    const y2026 = res.body.years.find((y: { year: number }) => y.year === 2026);
    expect(y2026).toMatchObject({ committedAmount: '20000.00', rpUnprocessedAmount: '0.00' });
    expect(res.body.lastValueEntryOn).not.toBeNull();
    // Com a formalização dos aditivos (fase 07), o aviso provisório da fase 06 (D6) saiu.
    expect(res.body.warnings.join(' ')).not.toMatch(/não lançados/);

    const merendaFinance = await t.get(FINANCEIRO, `/v1/contracts/${merenda}/finance`);
    expect(merendaFinance.body.balance).toMatchObject({
      liquidatedAmount: '3000.00',
      paidAmount: '1000.00',
      toPayAmount: '2000.00',
    });
  });
});
