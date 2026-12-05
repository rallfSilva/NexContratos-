import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';

/**
 * Fase 08, entrega 4: remanejamento (concordância do cedente, limites para não participante),
 * revisão de preço (aceite do fornecedor na redução, teto de mercado no aumento), cancelamento
 * do registro (contraditório, saldo retirado) e contratação decorrente (vínculo em rascunho,
 * consumo na aprovação, avisos de preço e lista de contratos da ata).
 */
const CONTRATOS = 'contratos@norte.exemplo.invalid';
const PREFEITO = 'prefeito@norte.exemplo.invalid';

let t: InspectionTestApp;
let pm = '';
let supplierId = '';
let categoryId = '';
let seq = 0;

const ok = (res: { status: number; body: unknown }, status = 201) =>
  expect(res.status, JSON.stringify(res.body)).toBe(status);
const say = (s: string) => `${s} conforme os autos do processo.`;
const act = (email: string, id: string, body: object) =>
  t.post(email, `/v1/pr-requests/${id}/actions`, body);
const today = () => new Date(Date.now() - 4 * 3600_000).toISOString().slice(0, 10);
const texts = () => ({
  description: 'Procedimento da ata para o teste da entrega 4',
  justification: 'Necessidade demonstrada nos autos do processo administrativo',
  requestedOn: today(),
});

async function agency() {
  seq += 1;
  const res = await t.post(CONTRATOS, '/v1/external-agencies', {
    name: `[FICTÍCIO] Órgão da entrega 4 nº ${seq}`,
    cnpj: String(94000000000000 + seq * 7919),
    sphere: 'municipal',
    uf: 'AM',
  });
  ok(res);
  return res.body.id as string;
}

/** Ata do órgão em vigor: item de 100 (gerenciador 60, participante 40) a R$ 12,50. */
async function ata() {
  seq += 1;
  const created = await t.post(CONTRATOS, '/v1/price-registrations', {
    role: 'gerenciador',
    number: `E4-${seq}`,
    year: 2026,
    organizationId: pm,
    object: '[FICTÍCIO] Registro de preços de material de expediente',
    startsOn: today(),
    endsOn: `${Number(today().slice(0, 4)) + 1}${today().slice(4)}`,
  });
  ok(created);
  const id = created.body.id as string;
  const party = await t.post(CONTRATOS, `/v1/price-registrations/${id}/parties`, {
    kind: 'participante',
    externalAgencyId: await agency(),
  });
  ok(party);
  const rs = await t.post(CONTRATOS, `/v1/price-registrations/${id}/suppliers`, { supplierId });
  ok(rs);
  const d = (await t.get(CONTRATOS, `/v1/price-registrations/${id}`)).body;
  const manager = d.parties.find((p: { kind: string }) => p.kind === 'gerenciador').id as string;
  const item = await t.post(CONTRATOS, `/v1/price-registrations/${id}/items`, {
    number: 1,
    description: 'Caneta esferográfica azul',
    unit: 'caixa',
    registrationSupplierId: rs.body.id,
    registeredQuantity: '100',
    unitPrice: '12.50',
    allocations: [
      { partyId: manager, quantity: '60' },
      { partyId: party.body.id, quantity: '40' },
    ],
  });
  ok(item);
  ok(
    await t.post(CONTRATOS, `/v1/price-registrations/${id}/status`, {
      status: 'vigente',
      reason: 'Ata assinada e publicada no PNCP',
    }),
  );
  return {
    id,
    itemId: item.body.id as string,
    manager,
    participant: party.body.id as string,
    rs: rs.body.id as string,
  };
}

const available = async (itemId: string, partyId: string) =>
  (
    await t.one<{ available: string }>(
      `select available::text from contracts.price_registration_party_balances
       where item_id = $1 and party_id = $2`,
      [itemId, partyId],
    )
  ).available;

const detail = async (id: string) => (await t.get(CONTRATOS, `/v1/pr-requests/${id}`)).body;

const toDecision = async (id: string) =>
  ok(await act(CONTRATOS, id, { action: 'enviar_decisao', text: say('À decisão') }));

async function contract(items: { quantity: string; unitPrice: string }[]) {
  seq += 1;
  const res = await t.post(CONTRATOS, '/v1/contracts', {
    organizationId: pm,
    supplierId,
    number: `E4-CT-${seq}/2026`,
    object: '[FICTÍCIO] Fornecimento de canetas pela ata',
    categoryId,
    procurementOrigin: 'licitacao',
    biddingModality: 'pregao',
    startsOn: today(),
    endsOn: `${Number(today().slice(0, 4)) + 1}${today().slice(4)}`,
    globalValue: '1000.00',
    items: items.map((i) => ({ description: 'Caneta azul', unit: 'caixa', ...i })),
  });
  ok(res);
  const id = res.body.id as string;
  const rows = await t.one<{ ids: string[] }>(
    `select array_agg(id order by position)::text[] as ids from contracts.contract_items where contract_id = $1`,
    [id],
  );
  return { id, items: rows.ids };
}

beforeAll(async () => {
  t = await startInspectionTestApp();
  pm = (
    await t.one<{ id: string }>(
      `select o.id from core.organizations o join core.tenants t on t.id = o.tenant_id
       where t.slug = 'exemplo-norte' and o.is_primary`,
    )
  ).id;
  supplierId = (
    await t.one<{ id: string }>(
      `select s.id from contracts.suppliers s join core.tenants t on t.id = s.tenant_id
       where t.slug = 'exemplo-norte' and s.person_type = 'pj' and s.status = 'active'
       order by s.name limit 1`,
    )
  ).id;
  categoryId = (
    await t.one<{ id: string }>(
      `select c.id from contracts.contract_categories c join core.tenants t on t.id = c.tenant_id
       where t.slug = 'exemplo-norte' and c.code = 'servico_continuo'`,
    )
  ).id;
}, 120_000);

afterAll(async () => {
  await t?.stop();
});

describe('remanejamento, revisão, cancelamento e contratação decorrente (API)', () => {
  it('remanejamento entre participantes exige a concordância de quem cede', async () => {
    const a = await ata();
    const bad = await t.post(CONTRATOS, `/v1/price-registrations/${a.id}/reallocations`, {
      ...texts(),
      lines: [
        { itemId: a.itemId, fromPartyId: a.manager, partyId: a.manager, requestedQuantity: '1' },
      ],
    });
    ok(bad, 422);
    const res = await t.post(CONTRATOS, `/v1/price-registrations/${a.id}/reallocations`, {
      ...texts(),
      lines: [
        {
          itemId: a.itemId,
          fromPartyId: a.participant,
          partyId: a.manager,
          requestedQuantity: '50',
        },
      ],
    });
    ok(res);
    // o participante só tem 40: a criação avisa, a autorização recusa
    expect(res.body.warnings.join(' ')).toContain('menos que os 50');
    ok(await act(CONTRATOS, res.body.id, { action: 'cancelar', text: say('Quantidade errada') }));
    const again = await t.post(CONTRATOS, `/v1/price-registrations/${a.id}/reallocations`, {
      ...texts(),
      lines: [
        {
          itemId: a.itemId,
          fromPartyId: a.participant,
          partyId: a.manager,
          requestedQuantity: '10',
        },
      ],
    });
    ok(again);
    expect(again.body.warnings).toEqual([]);
    const id = again.body.id as string;
    expect((await detail(id)).availableActions).toContain('registrar_aceite');
    const sent = await act(CONTRATOS, id, { action: 'enviar_decisao', text: say('À decisão') });
    ok(sent);
    expect(sent.body.warnings.join(' ')).toContain('concordância prévia');
    const blocked = await act(PREFEITO, id, {
      action: 'decidir',
      decision: 'autorizado',
      text: say('Autorizo'),
    });
    ok(blocked, 409);
    expect(blocked.body.detail).toContain('concordância prévia');
    // devolve à instrução para colher a concordância
    ok(
      await act(CONTRATOS, id, {
        action: 'encaminhar',
        stepCode: 'concordancia_orgao',
        text: say('Volta para colher a concordância do participante'),
      }),
    );
    expect((await detail(id)).status).toBe('em_instrucao');
    ok(
      await act(CONTRATOS, id, {
        action: 'registrar_aceite',
        party: 'orgao_cedente',
        partyId: a.participant,
        on: today(),
        text: say('O participante concorda em ceder 10 caixas'),
      }),
    );
    const d = await detail(id);
    expect(d.lines[0].fromParty.id).toBe(a.participant);
    expect(d.lines[0].fromPartyConsentOn).toBe(today());
    await toDecision(id);
    ok(
      await act(PREFEITO, id, { action: 'decidir', decision: 'autorizado', text: say('Autorizo') }),
    );
    expect(await available(a.itemId, a.participant)).toBe('30.0000');
    expect(await available(a.itemId, a.manager)).toBe('70.0000');
    expect((await detail(id)).status).toBe('autorizada');
    // a autorização já produziu efeito: não se cancela
    ok(await act(CONTRATOS, id, { action: 'cancelar', text: say('Desistência') }), 409);
  });

  it('remanejamento para não participante conta no limite e exige o aceite do fornecedor', async () => {
    const a = await ata();
    const adhesion = await t.post(CONTRATOS, `/v1/price-registrations/${a.id}/accessions`, {
      externalAgencyId: await agency(),
      ...texts(),
      advantageJustification: 'A adesão evita nova licitação e aproveita o preço da ata',
      marketCompatibility: 'Pesquisa de preços em três fontes confirma o preço da ata',
      lines: [{ itemId: a.itemId, requestedQuantity: '1' }],
    });
    ok(adhesion);
    const adherent = (await detail(adhesion.body.id)).party.id as string;
    const res = await t.post(CONTRATOS, `/v1/price-registrations/${a.id}/reallocations`, {
      ...texts(),
      lines: [
        { itemId: a.itemId, fromPartyId: a.manager, partyId: adherent, requestedQuantity: '55' },
      ],
    });
    ok(res);
    expect(res.body.warnings.join(' ')).toContain('limite');
    const id = res.body.id as string;
    ok(
      await act(CONTRATOS, id, {
        action: 'registrar_aceite',
        party: 'orgao_cedente',
        on: today(),
        text: say('O gerenciador cede'),
      }),
    );
    // não participante não cede
    const wrong = await t.post(CONTRATOS, `/v1/price-registrations/${a.id}/reallocations`, {
      ...texts(),
      lines: [
        { itemId: a.itemId, fromPartyId: adherent, partyId: a.manager, requestedQuantity: '1' },
      ],
    });
    ok(wrong, 422);
    await toDecision(id);
    const noSupplier = await act(PREFEITO, id, {
      action: 'decidir',
      decision: 'autorizado',
      text: say('Autorizo'),
    });
    ok(noSupplier, 409);
    expect(noSupplier.body.detail).toContain('fornecedor');
  });

  it('remanejamento para não participante: com aceite e fundamentação passa do limite', async () => {
    const a = await ata();
    const adhesion = await t.post(CONTRATOS, `/v1/price-registrations/${a.id}/accessions`, {
      externalAgencyId: await agency(),
      ...texts(),
      advantageJustification: 'A adesão evita nova licitação e aproveita o preço da ata',
      marketCompatibility: 'Pesquisa de preços em três fontes confirma o preço da ata',
      lines: [{ itemId: a.itemId, requestedQuantity: '1' }],
    });
    ok(adhesion);
    const adherent = (await detail(adhesion.body.id)).party.id as string;
    const res = await t.post(CONTRATOS, `/v1/price-registrations/${a.id}/reallocations`, {
      ...texts(),
      lines: [
        { itemId: a.itemId, fromPartyId: a.manager, partyId: adherent, requestedQuantity: '55' },
      ],
    });
    ok(res);
    const id = res.body.id as string;
    for (const party of ['orgao_cedente', 'fornecedor']) {
      ok(
        await act(CONTRATOS, id, {
          action: 'registrar_aceite',
          party,
          on: today(),
          text: say(`Aceite de ${party}`),
        }),
      );
    }
    await toDecision(id);
    const noBasis = await act(PREFEITO, id, {
      action: 'decidir',
      decision: 'autorizado',
      text: say('Autorizo'),
    });
    ok(noBasis, 409);
    expect(noBasis.body.detail).toContain('impedimento');
    ok(
      await act(PREFEITO, id, {
        action: 'decidir',
        decision: 'autorizado_parcialmente',
        lines: [{ lineId: (await detail(id)).lines[0].id, approvedQuantity: '50' }],
        text: say('Autorizo até o limite por órgão'),
      }),
    );
    expect(await available(a.itemId, a.manager)).toBe('10.0000');
    expect(await available(a.itemId, adherent)).toBe('50.0000');
  });

  it('revisão de preço: redução exige o aceite do fornecedor; aumento não passa do mercado', async () => {
    const a = await ata();
    const same = await t.post(CONTRATOS, `/v1/price-registrations/${a.id}/price-revisions`, {
      ...texts(),
      registrationSupplierId: a.rs,
      lines: [{ itemId: a.itemId, requestedUnitPrice: '12.50' }],
    });
    ok(same, 422);
    const down = await t.post(CONTRATOS, `/v1/price-registrations/${a.id}/price-revisions`, {
      ...texts(),
      registrationSupplierId: a.rs,
      lines: [{ itemId: a.itemId, requestedUnitPrice: '11.00', marketUnitPrice: '10.90' }],
    });
    ok(down);
    const id = down.body.id as string;
    expect((await detail(id)).lines[0]).toMatchObject({
      currentUnitPrice: '12.5000',
      requestedUnitPrice: '11.0000',
    });
    await toDecision(id);
    const blocked = await act(PREFEITO, id, {
      action: 'decidir',
      decision: 'autorizado',
      text: say('Autorizo a redução'),
    });
    ok(blocked, 409);
    expect(blocked.body.detail).toContain('aceite do fornecedor');
    ok(await act(CONTRATOS, id, { action: 'cancelar', text: say('Refazer com o aceite') }));

    const down2 = await t.post(CONTRATOS, `/v1/price-registrations/${a.id}/price-revisions`, {
      ...texts(),
      registrationSupplierId: a.rs,
      lines: [{ itemId: a.itemId, requestedUnitPrice: '11.00', marketUnitPrice: '10.90' }],
    });
    ok(down2);
    const id2 = down2.body.id as string;
    ok(
      await act(CONTRATOS, id2, {
        action: 'registrar_aceite',
        party: 'fornecedor',
        on: today(),
        text: say('O fornecedor aceita reduzir'),
      }),
    );
    await toDecision(id2);
    const past = await act(PREFEITO, id2, {
      action: 'decidir',
      decision: 'autorizado',
      effectiveOn: '2020-01-01',
      text: say('Autorizo'),
    });
    ok(past, 422);
    const done = await act(PREFEITO, id2, {
      action: 'decidir',
      decision: 'autorizado',
      text: say('Autorizo a redução'),
    });
    ok(done);
    expect(done.body.warnings.join(' ')).toContain('Contratos já assinados não mudam');
    const price = await t.one<{ unit_price: string; kind: string }>(
      `select e.unit_price::text, e.kind from contracts.price_registration_price_entries e
       where e.item_id = $1 order by e.created_at desc limit 1`,
      [a.itemId],
    );
    expect(price).toEqual({ unit_price: '11.0000', kind: 'revisao' });

    const up = await t.post(CONTRATOS, `/v1/price-registrations/${a.id}/price-revisions`, {
      ...texts(),
      registrationSupplierId: a.rs,
      lines: [{ itemId: a.itemId, requestedUnitPrice: '13.00', marketUnitPrice: '12.80' }],
    });
    ok(up);
    const id3 = up.body.id as string;
    await toDecision(id3);
    ok(
      await act(PREFEITO, id3, {
        action: 'decidir',
        decision: 'autorizado',
        text: say('Autorizo o aumento'),
      }),
      422,
    );
    const line = (await detail(id3)).lines[0].id as string;
    ok(
      await act(PREFEITO, id3, {
        action: 'decidir',
        decision: 'autorizado_parcialmente',
        lines: [{ lineId: line, approvedUnitPrice: '12.80' }],
        text: say('Autorizo até o preço de mercado'),
      }),
    );
    expect((await detail(id3)).lines[0].approvedUnitPrice).toBe('12.8000');
  });

  it('cancelamento: notificação antes da decisão; retira o saldo e cancela itens e fornecedor', async () => {
    const a = await ata();
    const res = await t.post(CONTRATOS, `/v1/price-registrations/${a.id}/cancellations`, {
      ...texts(),
      registrationSupplierId: a.rs,
      cancellationReason: 'descumprimento_condicoes',
    });
    ok(res);
    const id = res.body.id as string;
    const dup = await t.post(CONTRATOS, `/v1/price-registrations/${a.id}/cancellations`, {
      ...texts(),
      registrationSupplierId: a.rs,
      cancellationReason: 'sancao',
    });
    ok(dup, 409);
    ok(
      await act(CONTRATOS, id, { action: 'registrar_defesa', on: today(), text: say('Defesa') }),
      422,
    );
    await toDecision(id);
    const blocked = await act(PREFEITO, id, {
      action: 'decidir',
      decision: 'autorizado',
      text: say('Cancelo'),
    });
    ok(blocked, 409);
    expect(blocked.body.detail).toContain('Notifique');
    ok(
      await act(CONTRATOS, id, {
        action: 'registrar_notificacao',
        on: today(),
        text: say('Notificado por ofício'),
      }),
    );
    ok(
      await act(CONTRATOS, id, {
        action: 'registrar_defesa',
        on: today(),
        text: say('Fornecedor alega atraso do transporte'),
      }),
    );
    const d = await detail(id);
    expect(d).toMatchObject({ noticeOn: today(), defenseOn: today() });
    expect(d.registrationSupplier.id).toBe(a.rs);
    ok(
      await act(PREFEITO, id, {
        action: 'decidir',
        decision: 'autorizado',
        text: say('Cancelo o registro do fornecedor'),
      }),
    );
    expect(await available(a.itemId, a.manager)).toBe('0.0000');
    expect(await available(a.itemId, a.participant)).toBe('0.0000');
    const st = await t.one<{ item: string; supplier: string }>(
      `select i.status as item, s.status as supplier from contracts.price_registration_items i
       join contracts.price_registration_suppliers s on s.id = i.registration_supplier_id
       where i.id = $1`,
      [a.itemId],
    );
    expect(st).toEqual({ item: 'cancelado', supplier: 'cancelado' });
    const after = await t.post(CONTRATOS, `/v1/price-registrations/${a.id}/reallocations`, {
      ...texts(),
      lines: [
        {
          itemId: a.itemId,
          fromPartyId: a.manager,
          partyId: a.participant,
          requestedQuantity: '1',
        },
      ],
    });
    ok(after, 422);
  });

  it('cancelamento com manutenção sem novas contratações suspende e preserva o saldo', async () => {
    const a = await ata();
    const res = await t.post(CONTRATOS, `/v1/price-registrations/${a.id}/cancellations`, {
      ...texts(),
      registrationSupplierId: a.rs,
      cancellationReason: 'pedido_fornecedor',
      keepWithoutNewContracts: true,
    });
    ok(res);
    expect(res.body.warnings).toEqual([]);
    await toDecision(res.body.id);
    ok(
      await act(PREFEITO, res.body.id, {
        action: 'decidir',
        decision: 'autorizado',
        text: say('Mantenho o registro sem novas contratações'),
      }),
    );
    expect(await available(a.itemId, a.manager)).toBe('60.0000');
    const st = await t.one<{ item: string; supplier: string }>(
      `select i.status as item, s.status as supplier from contracts.price_registration_items i
       join contracts.price_registration_suppliers s on s.id = i.registration_supplier_id
       where i.id = $1`,
      [a.itemId],
    );
    expect(st).toEqual({ item: 'suspenso', supplier: 'suspenso' });
  });

  it('contrato decorrente: vínculo em rascunho, consumo na aprovação e lista da ata', async () => {
    const a = await ata();
    const c = await contract([
      { quantity: '20', unitPrice: '12.50' },
      { quantity: '5', unitPrice: '13.00' },
    ]);
    // item da ata ligado a dois itens do contrato
    ok(
      await t.put(CONTRATOS, `/v1/contracts/${c.id}/price-registration`, {
        priceRegistrationId: a.id,
        items: [
          { contractItemId: c.items[0], priceRegistrationItemId: a.itemId },
          { contractItemId: c.items[1], priceRegistrationItemId: a.itemId },
        ],
      }),
      422,
    );
    const linked = await t.put(CONTRATOS, `/v1/contracts/${c.id}/price-registration`, {
      priceRegistrationId: a.id,
      items: [{ contractItemId: c.items[1], priceRegistrationItemId: a.itemId }],
    });
    ok(linked, 200);
    expect(linked.body.warnings.join(' ')).toContain('acima do registrado');
    ok(
      await t.put(CONTRATOS, `/v1/contracts/${c.id}/price-registration`, {
        priceRegistrationId: a.id,
        items: [{ contractItemId: c.items[0], priceRegistrationItemId: a.itemId }],
      }),
      200,
    );
    const link = (await t.get(CONTRATOS, `/v1/contracts/${c.id}/price-registration`)).body;
    expect(link).toMatchObject({
      priceRegistration: { id: a.id, status: 'vigente' },
      requestId: null,
      items: [{ contractItemId: c.items[0], priceRegistrationItemId: a.itemId }],
    });
    ok(await t.post(PREFEITO, `/v1/contracts/${c.id}/approve`, {}));
    expect(await available(a.itemId, a.manager)).toBe('40.0000');
    // contrato aprovado: o vínculo não muda mais
    ok(
      await t.put(CONTRATOS, `/v1/contracts/${c.id}/price-registration`, {
        priceRegistrationId: null,
      }),
      409,
    );
    const list = (await t.get(CONTRATOS, `/v1/price-registrations/${a.id}/contracts`)).body.items;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: c.id, status: 'active', committedValue: '0.00' });
    expect(list[0].partyName).toBeTruthy();

    // saldo insuficiente: a aprovação é recusada
    const big = await contract([{ quantity: '41', unitPrice: '12.50' }]);
    const warn = await t.put(CONTRATOS, `/v1/contracts/${big.id}/price-registration`, {
      priceRegistrationId: a.id,
      items: [{ contractItemId: big.items[0], priceRegistrationItemId: a.itemId }],
    });
    ok(warn, 200);
    expect(warn.body.warnings.join(' ')).toContain('acima do saldo disponível');
    const refused = await t.post(PREFEITO, `/v1/contracts/${big.id}/approve`, {});
    expect([409, 422]).toContain(refused.status);
    expect(JSON.stringify(refused.body)).toContain('saldo insuficiente');
  });
});
