import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';

/** Fase 06, entrega 4: liquidação, retenções e glosas. */
const FINANCEIRO = 'financeiro@norte.exemplo.invalid';
/** Segundo servidor do financeiro (perfil dado no teste): quem registra a nota não liquida. */
const LIQUIDANTE = 'controle@norte.exemplo.invalid';
const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';
const GESTOR = 'gestor.saude@norte.exemplo.invalid';

let t: InspectionTestApp;
let merenda = '';
let commitment = '';
let invoice = '';
let iss = '';
let inss = '';

beforeAll(async () => {
  t = await startInspectionTestApp();
  merenda = await t.contractOf('014/2026');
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
  const byCode = (code: string) =>
    types.body.items.find((x: { code: string }) => x.code === code).id;
  iss = byCode('iss');
  inss = byCode('inss');

  commitment = (
    await t.post(FINANCEIRO, `/v1/contracts/${merenda}/commitments`, {
      number: '2026NE000400',
      issuedOn: '2026-03-01',
      kind: 'global',
      initialAmount: '2000.00',
    })
  ).body.id;
  invoice = (
    await t.post(FINANCEIRO, `/v1/contracts/${merenda}/invoices`, {
      kind: 'nfe',
      number: '4001',
      issuedOn: '2026-11-10',
      receivedOn: '2026-11-10',
      grossAmount: '3000.00',
    })
  ).body.id;
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

const liquidation = (extra: Record<string, unknown> = {}) => ({
  commitmentId: commitment,
  documentNumber: `NL-${Math.random().toString(36).slice(2, 8)}`,
  liquidatedOn: '2026-11-20',
  grossAmount: '1800.00',
  ...extra,
});

describe('liquidação e retenções', () => {
  let first = '';
  let second = '';

  it('só nota atestada é liquidada', async () => {
    const res = await t.post(LIQUIDANTE, `/v1/invoices/${invoice}/liquidations`, liquidation());
    expect(res.status).toBe(409);
    for (const action of ['iniciar_conferencia', 'enviar_atesto']) {
      await t.post(FINANCEIRO, `/v1/invoices/${invoice}/actions`, { action });
    }
    const ok = await t.post(FISCAL, `/v1/invoices/${invoice}/attest`, {
      decision: 'atestar',
      opinion: 'Atesto a entrega dos gêneros.',
    });
    expect(ok.status).toBe(201);
  });

  it('quem registrou a nota não liquida; a liquidação respeita o saldo do empenho', async () => {
    const sod = await t.post(FINANCEIRO, `/v1/invoices/${invoice}/liquidations`, liquidation());
    expect(sod.status).toBe(403);
    expect(sod.body.rule).toBe('invoice_register_vs_settle');

    const over = await t.post(
      LIQUIDANTE,
      `/v1/invoices/${invoice}/liquidations`,
      liquidation({ grossAmount: '2500.00' }),
    );
    expect(over.status).toBe(422);
    expect(JSON.stringify(over.body)).toMatch(/saldo do empenho/);
  });

  it('registra a liquidação com retenções; os saldos vêm das visões', async () => {
    const res = await t.post(
      LIQUIDANTE,
      `/v1/invoices/${invoice}/liquidations`,
      liquidation({
        withholdings: [
          { withholdingTypeId: iss, baseAmount: '1800.00', rate: '5', amount: '90.00' },
          { withholdingTypeId: inss, baseAmount: '1800.00', rate: '11', amount: '198.00' },
        ],
      }),
    );
    expect(res.status).toBe(201);
    first = res.body.id;
    const detail = await t.get(FINANCEIRO, `/v1/liquidations/${first}`);
    expect(detail.body).toMatchObject({
      status: 'registrada',
      grossAmount: '1800.00',
      withheldAmount: '288.00',
      netAmount: '1512.00',
      payableAmount: '1800.00',
      toPayAmount: '1800.00',
    });
    expect(detail.body.withholdings).toHaveLength(2);

    const inv = await t.get(FINANCEIRO, `/v1/invoices/${invoice}`);
    expect(inv.body.balance).toMatchObject({
      liquidatedAmount: '1800.00',
      toLiquidateAmount: '1200.00',
      financialStatus: 'parcialmente_liquidada',
    });
    const c = await t.get(FINANCEIRO, `/v1/commitments/${commitment}`);
    expect(c.body.balance).toMatchObject({
      liquidatedAmount: '1800.00',
      availableAmount: '200.00',
    });

    const events = await t.get(FINANCEIRO, `/v1/contracts/${merenda}/events`);
    expect(
      events.body.items.some((e: { type: string }) => e.type === 'liquidation_registered'),
    ).toBe(true);
  });

  it('retenções acima do valor a pagar são recusadas', async () => {
    const res = await t.post(LIQUIDANTE, `/v1/liquidations/${first}/withholdings`, {
      withheldOn: '2026-11-21',
      withholdings: [{ withholdingTypeId: iss, baseAmount: '1800.00', amount: '1600.00' }],
    });
    expect(res.status).toBe(422);
  });

  it('com reforço do empenho, liquida o restante; não passa do liquidável da nota', async () => {
    await t.post(FINANCEIRO, `/v1/commitments/${commitment}/movements`, {
      kind: 'reforco',
      amount: '1500.00',
      movedOn: '2026-11-21',
      justification: 'Reforço para cobrir a entrega de novembro.',
    });
    const res = await t.post(
      LIQUIDANTE,
      `/v1/invoices/${invoice}/liquidations`,
      liquidation({ grossAmount: '1200.00' }),
    );
    expect(res.status).toBe(201);
    second = res.body.id;
    const over = await t.post(
      LIQUIDANTE,
      `/v1/invoices/${invoice}/liquidations`,
      liquidation({ grossAmount: '0.01' }),
    );
    expect(over.status).toBe(422);
    expect(JSON.stringify(over.body)).toMatch(/saldo a liquidar da nota/);
  });

  describe('glosas', () => {
    let glosa = '';

    it('o fiscal propõe; quem propôs não decide; glosa sobre nota liquidada exige estorno', async () => {
      const res = await t.post(FISCAL, `/v1/contracts/${merenda}/glosas`, {
        invoiceId: invoice,
        reason: 'Entrega com 5 kg abaixo do pedido, conforme termo de recebimento.',
        legalBasis: 'Cláusula 9.2 do contrato',
        amount: '100.00',
      });
      expect(res.status).toBe(201);
      glosa = res.body.id;
      expect(
        (
          await t.post(FISCAL, `/v1/glosas/${glosa}/actions`, {
            action: 'analisar',
            notes: 'Análise iniciada pelo fiscal.',
          })
        ).status,
      ).toBe(403);
      const an = await t.post(GESTOR, `/v1/glosas/${glosa}/actions`, {
        action: 'analisar',
        notes: 'Conferido o termo de recebimento.',
      });
      expect(an.status).toBe(201);
      const blocked = await t.post(GESTOR, `/v1/glosas/${glosa}/actions`, {
        action: 'efetivar',
        notes: 'Glosa procedente conforme termo.',
      });
      expect(blocked.status).toBe(422);
      expect(JSON.stringify(blocked.body)).toMatch(/estorne a liquidação/);
    });

    it('estornada a liquidação, a glosa efetivada reduz o liquidável da nota', async () => {
      expect(
        (
          await t.post(LIQUIDANTE, `/v1/liquidations/${second}/reverse`, {
            reason: 'Estorno para aplicar a glosa antes da liquidação final.',
          })
        ).status,
      ).toBe(201);
      expect(
        (
          await t.post(LIQUIDANTE, `/v1/liquidations/${second}/reverse`, {
            reason: 'Estorno repetido por engano.',
          })
        ).status,
      ).toBe(409);
      const ok = await t.post(GESTOR, `/v1/glosas/${glosa}/actions`, {
        action: 'efetivar',
        notes: 'Glosa procedente conforme termo de recebimento.',
      });
      expect(ok.status).toBe(201);
      const inv = await t.get(FINANCEIRO, `/v1/invoices/${invoice}`);
      expect(inv.body.balance).toMatchObject({
        glosaAmount: '100.00',
        liquidableAmount: '2900.00',
        toLiquidateAmount: '1100.00',
      });
    });

    it('contestação, manutenção e reversão parcial ficam registradas', async () => {
      for (const [action, notes] of [
        ['contestar', 'A contratada alega entrega complementar no dia seguinte.'],
        ['manter', 'Entrega complementar não comprovada; glosa mantida.'],
      ]) {
        expect(
          (await t.post(GESTOR, `/v1/glosas/${glosa}/actions`, { action, notes })).status,
        ).toBe(201);
      }
      const over = await t.post(GESTOR, `/v1/glosas/${glosa}/actions`, {
        action: 'reverter',
        notes: 'Reversão acima do valor glosado.',
        reversalAmount: '150.00',
      });
      expect(over.status).toBe(422);
      expect(
        (
          await t.post(GESTOR, `/v1/glosas/${glosa}/actions`, {
            action: 'reverter',
            notes: 'Comprovada parte da entrega complementar.',
            reversalAmount: '40.00',
          })
        ).status,
      ).toBe(201);
      const g = await t.get(FINANCEIRO, `/v1/glosas/${glosa}`);
      expect(g.body).toMatchObject({
        status: 'revertida',
        amount: '100.00',
        reversalAmount: '40.00',
        effectiveAmount: '60.00',
        contestNotes: 'A contratada alega entrega complementar no dia seguinte.',
      });
      expect(g.body.history.length).toBeGreaterThan(3);
      const inv = await t.get(FINANCEIRO, `/v1/invoices/${invoice}`);
      expect(inv.body.balance.liquidableAmount).toBe('2940.00');
      const events = await t.get(FINANCEIRO, `/v1/contracts/${merenda}/events`);
      const types = events.body.items.map((e: { type: string }) => e.type);
      expect(types).toEqual(
        expect.arrayContaining(['glosa_proposed', 'glosa_decided', 'glosa_reversed']),
      );
    });

    it('a autoridade competente decide pelo alcance do perfil, sem designação', async () => {
      const res = await t.post(FISCAL, `/v1/contracts/${merenda}/glosas`, {
        invoiceId: invoice,
        reason: 'Atraso de dois dias na entrega de novembro.',
        amount: '20.00',
      });
      for (const [action, notes] of [
        ['analisar', 'Análise pela autoridade competente.'],
        ['indeferir', 'Atraso justificado por bloqueio da via de acesso.'],
      ]) {
        const r = await t.post(
          'prefeito@norte.exemplo.invalid',
          `/v1/glosas/${res.body.id}/actions`,
          {
            action,
            notes,
          },
        );
        expect(r.status).toBe(201);
      }
      const g = await t.get(FINANCEIRO, `/v1/glosas/${res.body.id}`);
      expect(g.body).toMatchObject({ status: 'indeferida', effectiveAmount: '0.00' });
    });

    it('quem propôs cancela a própria proposta', async () => {
      const res = await t.post(FISCAL, `/v1/contracts/${merenda}/glosas`, {
        invoiceId: invoice,
        reason: 'Proposta registrada em duplicidade pelo fiscal.',
        amount: '10.00',
      });
      expect(
        (
          await t.post(FISCAL, `/v1/glosas/${res.body.id}/actions`, {
            action: 'cancelar',
            notes: 'Registrada em duplicidade.',
          })
        ).status,
      ).toBe(201);
      const list = await t.get(FINANCEIRO, `/v1/glosas?contractId=${merenda}&status=cancelada`);
      expect(list.body.items.some((x: { id: string }) => x.id === res.body.id)).toBe(true);
    });
  });

  it('tipos de retenção: o financeiro configura; código repetido é recusado', async () => {
    const body = { code: 'iss_outro_municipio', name: 'ISS devido a outro município', tax: 'iss' };
    expect((await t.post(FISCAL, '/v1/finance/withholding-types', body)).status).toBe(403);
    const res = await t.post(FINANCEIRO, '/v1/finance/withholding-types', body);
    expect(res.status).toBe(201);
    expect((await t.post(FINANCEIRO, '/v1/finance/withholding-types', body)).status).toBe(409);
    expect(
      (await t.patch(FINANCEIRO, `/v1/finance/withholding-types/${res.body.id}`, { active: false }))
        .status,
    ).toBe(200);
    const inactive = await t.post(LIQUIDANTE, `/v1/liquidations/${first}/withholdings`, {
      withheldOn: '2026-11-22',
      withholdings: [{ withholdingTypeId: res.body.id, baseAmount: '100.00', amount: '5.00' }],
    });
    expect(inactive.status).toBe(422);
  });
});
