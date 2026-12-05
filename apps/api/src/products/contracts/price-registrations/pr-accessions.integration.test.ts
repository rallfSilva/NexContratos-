import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';

/**
 * Fase 08, entrega 3: adesões. Requisitos do art. 86, § 2º, impedimentos de limite e de quem
 * pode aderir, aceite do fornecedor antes da autorização, segregação, reserva, autorização
 * parcial, cancelamento, decisões simultâneas e expiração.
 */
const CONTRATOS = 'contratos@norte.exemplo.invalid';
const PREFEITO = 'prefeito@norte.exemplo.invalid';
const JURIDICO = 'juridico@norte.exemplo.invalid';
const ADMIN = 'admin@norte.exemplo.invalid';

let t: InspectionTestApp;
let pm = '';
let supplierId = '';
let seq = 0;

const ok = (res: { status: number; body: unknown }, status = 201) =>
  expect(res.status, JSON.stringify(res.body)).toBe(status);
const say = (s: string) => `${s} conforme os autos do processo.`;
const act = (email: string, id: string, body: object) =>
  t.post(email, `/v1/pr-requests/${id}/actions`, body);
const today = () => new Date(Date.now() - 4 * 3600_000).toISOString().slice(0, 10);

async function agency(sphere = 'municipal', uf: string | null = 'AM') {
  seq += 1;
  const res = await t.post(CONTRATOS, '/v1/external-agencies', {
    name: `[FICTÍCIO] Órgão aderente ${seq}`,
    cnpj: String(93000000000000 + seq * 7919),
    sphere,
    uf,
  });
  ok(res);
  return res.body.id as string;
}

/** Ata do órgão, em vigor, com um item de 100 unidades a R$ 10,00. */
async function ata(extra: object = {}) {
  seq += 1;
  const created = await t.post(CONTRATOS, '/v1/price-registrations', {
    role: 'gerenciador',
    number: `ADS-${seq}`,
    year: 2026,
    organizationId: pm,
    object: '[FICTÍCIO] Registro de preços de material de limpeza',
    startsOn: today(),
    endsOn: `${Number(today().slice(0, 4)) + 1}${today().slice(4)}`,
    ...extra,
  });
  ok(created);
  const id = created.body.id as string;
  const rs = await t.post(CONTRATOS, `/v1/price-registrations/${id}/suppliers`, { supplierId });
  ok(rs);
  const item = await t.post(CONTRATOS, `/v1/price-registrations/${id}/items`, {
    number: 1,
    description: 'Detergente neutro 5 L',
    unit: 'galão',
    registrationSupplierId: rs.body.id,
    registeredQuantity: '100',
    unitPrice: '10',
  });
  ok(item);
  ok(
    await t.post(CONTRATOS, `/v1/price-registrations/${id}/status`, {
      status: 'vigente',
      reason: 'Ata assinada e publicada no PNCP',
    }),
  );
  return { id, itemId: item.body.id as string };
}

async function request(
  a: { id: string; itemId: string },
  quantity: string,
  agencyId?: string | null,
) {
  const res = await t.post(CONTRATOS, `/v1/price-registrations/${a.id}/accessions`, {
    externalAgencyId: agencyId === null ? undefined : (agencyId ?? (await agency())),
    description: 'Pedido de adesão da prefeitura vizinha',
    justification: 'Necessidade de material de limpeza para as escolas',
    requestedOn: today(),
    advantageJustification: 'A adesão evita nova licitação e aproveita preço já disputado',
    marketCompatibility: 'Pesquisa de preços em três fontes confirma o preço da ata',
    lines: [{ itemId: a.itemId, requestedQuantity: quantity }],
  });
  ok(res);
  return { id: res.body.id as string, warnings: res.body.warnings as string[] };
}

/** Aceite do fornecedor e envio para decisão. */
async function instruct(id: string) {
  ok(
    await act(CONTRATOS, id, {
      action: 'encaminhar',
      stepCode: 'aceite_fornecedor',
      text: say('Consulto o fornecedor'),
    }),
  );
  expect((await t.get(CONTRATOS, `/v1/pr-requests/${id}`)).body.status).toBe(
    'aguardando_fornecedor',
  );
  ok(
    await act(CONTRATOS, id, {
      action: 'registrar_aceite',
      party: 'fornecedor',
      on: today(),
      text: say('Fornecedor aceitou fornecer'),
    }),
  );
  ok(await act(CONTRATOS, id, { action: 'enviar_decisao', text: say('À decisão') }));
}

const balanceOf = async (ataId: string) =>
  (await t.get(CONTRATOS, `/v1/price-registrations/${ataId}/accession-limits`)).body.items[0];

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
}, 120_000);

afterAll(async () => {
  await t?.stop();
});

describe('adesões às atas (API)', () => {
  it('adesão recebida: instrução, aceite do fornecedor, decisão segregada e reserva', async () => {
    const a = await ata();
    const r = await request(a, '40');
    expect(r.warnings).toEqual([]);
    // sem aceite do fornecedor não há autorização
    ok(await act(CONTRATOS, r.id, { action: 'enviar_decisao', text: say('À decisão') }));
    const early = await act(PREFEITO, r.id, {
      action: 'decidir',
      decision: 'autorizado',
      text: say('Autorizo'),
    });
    expect(early.status).toBe(409);
    expect(early.body.detail).toMatch(/aceite do fornecedor/);
  });

  it('autoriza depois do aceite, reserva a quantidade e fixa o prazo para contratar', async () => {
    const a = await ata();
    const r = await request(a, '40');
    await instruct(r.id);
    // o setor de contratos não decide
    expect(
      (await act(CONTRATOS, r.id, { action: 'decidir', decision: 'autorizado', text: say('x') }))
        .status,
    ).toBe(403);
    ok(
      await act(JURIDICO, r.id, {
        action: 'manifestar',
        opinionKind: 'juridica',
        text: say('Parecer favorável'),
      }),
    );
    const done = await act(PREFEITO, r.id, {
      action: 'decidir',
      decision: 'autorizado',
      text: say('Autorizo a adesão'),
    });
    ok(done);
    const d = (await t.get(CONTRATOS, `/v1/pr-requests/${r.id}`)).body;
    expect(d.status).toBe('autorizada');
    expect(d.expiresOn > today()).toBe(true);
    expect(d.lines[0]).toMatchObject({ approvedQuantity: '40.0000', openReserve: '40.0000' });
    expect(d.steps.map((s: { action: string }) => s.action)).toEqual([
      'situacao',
      'encaminhamento',
      'manifestacao',
      'encaminhamento',
      'manifestacao',
      'decisao',
    ]);
    const lim = await balanceOf(a.id);
    expect(lim).toMatchObject({
      accessionUsed: '40.0000',
      perAgencyLimit: '50.0000',
      totalLimit: '200.0000',
    });
    // o prazo é prorrogado só pela autoridade, sem passar da vigência da ata
    const tooFar = await act(PREFEITO, r.id, {
      action: 'prorrogar_prazo',
      expiresOn: '2099-01-01',
      text: say('Prorrogo'),
    });
    expect(tooFar.status).toBe(422);
    // cancelar a adesão autorizada libera a reserva
    ok(await act(CONTRATOS, r.id, { action: 'cancelar', text: say('O órgão desistiu da adesão') }));
    expect((await balanceOf(a.id)).accessionUsed).toBe('0.0000');
  });

  it('limite por órgão em dois pedidos: o segundo exige fundamentação', async () => {
    const a = await ata();
    const who = await agency();
    const first = await request(a, '40', who);
    await instruct(first.id);
    ok(
      await act(PREFEITO, first.id, {
        action: 'decidir',
        decision: 'autorizado',
        text: say('Autorizo'),
      }),
    );
    const second = await request(a, '20', who);
    expect(second.warnings[0]).toMatch(/Item 1: o órgão chegaria a 60.*limite de 50/);
    await instruct(second.id);
    const blocked = await act(PREFEITO, second.id, {
      action: 'decidir',
      decision: 'autorizado',
      text: say('Autorizo'),
    });
    expect(blocked.status).toBe(409);
    // autorização parcial dentro do limite passa sem fundamentação
    const d = (await t.get(CONTRATOS, `/v1/pr-requests/${second.id}`)).body;
    ok(
      await act(PREFEITO, second.id, {
        action: 'decidir',
        decision: 'autorizado_parcialmente',
        lines: [{ lineId: d.lines[0].id, approvedQuantity: '10' }],
        text: say('Autorizo só o que cabe no limite'),
      }),
    );
    expect((await balanceOf(a.id)).accessionUsed).toBe('50.0000');
  });

  it('limite total do regulamento da ata e quem pode aderir', async () => {
    seq += 1;
    const regulation = `Decreto municipal ${seq}/2026`;
    const code = `decreto_${seq}`;
    ok(
      await t.post(ADMIN, '/v1/price-registration-rules', {
        code,
        name: 'Decreto municipal de registro de preços',
        regulation,
        legalBasis: `${regulation}, art. 30`,
        validFrom: '2020-01-01',
        perAgencyLimitPct: '50',
        totalLimitMultiple: '0.5',
        accessionContractDays: 60,
      }),
    );
    const a = await ata({ regulation, procurementOrigin: 'contratacao_direta' });
    const first = await request(a, '30');
    // município aderindo a ata municipal de contratação direta: impedimento aparente
    expect(first.warnings).toEqual([expect.stringMatching(/§ 3º, II/)]);
    await instruct(first.id);
    ok(
      await act(PREFEITO, first.id, {
        action: 'decidir',
        decision: 'autorizado',
        text: say('Autorizo'),
        overrideReason: 'Parecer jurídico admite a adesão pela peculiaridade do caso concreto',
      }),
    );
    const d = (await t.get(CONTRATOS, `/v1/pr-requests/${first.id}`)).body;
    expect(d.rule.code).toBe(code);
    expect(d.overrideReason).toMatch(/Parecer jurídico/);
    const second = await request(a, '30', await agency('federal', null));
    const codes = (await t.get(CONTRATOS, `/v1/pr-requests/${second.id}`)).body.impedimentList.map(
      (i: { code: string }) => i.code,
    );
    expect(codes.sort()).toEqual(['esfera_federal', 'limite_total']);
  });

  it('duas decisões simultâneas não passam juntas do limite total', async () => {
    seq += 1;
    const regulation = `Decreto concorrência ${seq}`;
    ok(
      await t.post(ADMIN, '/v1/price-registration-rules', {
        code: `concorrencia_${seq}`,
        name: 'Regra de teste de concorrência',
        regulation,
        legalBasis: `${regulation}, art. 1`,
        validFrom: '2020-01-01',
        perAgencyLimitPct: '50',
        totalLimitMultiple: '0.5',
      }),
    );
    const a = await ata({ regulation });
    const x = await request(a, '30');
    const y = await request(a, '30');
    await instruct(x.id);
    await instruct(y.id);
    const results = await Promise.all(
      [x.id, y.id].map((id) =>
        act(PREFEITO, id, { action: 'decidir', decision: 'autorizado', text: say('Autorizo') }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await balanceOf(a.id)).accessionUsed).toBe('30.0000');
  });

  it('adesão solicitada exige a anuência do gerenciador; participante não adere', async () => {
    const manager = await agency('estadual', 'RR');
    seq += 1;
    const created = await t.post(CONTRATOS, '/v1/price-registrations', {
      role: 'aderente',
      managerAgencyId: manager,
      number: `EST-${seq}`,
      year: 2026,
      organizationId: pm,
      object: '[FICTÍCIO] Ata do estado para aquisição de pneus',
      startsOn: today(),
      endsOn: `${Number(today().slice(0, 4)) + 1}${today().slice(4)}`,
    });
    ok(created);
    const id = created.body.id as string;
    const rs = await t.post(CONTRATOS, `/v1/price-registrations/${id}/suppliers`, { supplierId });
    const item = await t.post(CONTRATOS, `/v1/price-registrations/${id}/items`, {
      number: 1,
      description: 'Pneu 175/70 R14',
      unit: 'unidade',
      registrationSupplierId: rs.body.id,
      registeredQuantity: '1000',
      unitPrice: '320',
    });
    ok(item);
    ok(
      await t.post(CONTRATOS, `/v1/price-registrations/${id}/status`, {
        status: 'vigente',
        reason: 'Cópia da ata do estado conferida',
      }),
    );
    const r = await request({ id, itemId: item.body.id }, '100', null);
    const d = (await t.get(CONTRATOS, `/v1/pr-requests/${r.id}`)).body;
    expect(d.track).toBe('adesao_solicitada');
    expect(d.party.kind).toBe('nao_participante');
    await instruct(r.id);
    const noManager = await act(PREFEITO, r.id, {
      action: 'decidir',
      decision: 'autorizado',
      text: say('Autorizo'),
    });
    expect(noManager.status).toBe(409);
    expect(noManager.body.detail).toMatch(/anuência prévia do órgão gerenciador/);

    const part = await t.post(CONTRATOS, '/v1/price-registrations', {
      role: 'participante',
      managerAgencyId: manager,
      number: `PART-${seq}`,
      year: 2026,
      organizationId: pm,
      object: '[FICTÍCIO] Ata do estado com participação do município',
      startsOn: today(),
      endsOn: `${Number(today().slice(0, 4)) + 1}${today().slice(4)}`,
    });
    ok(part);
    const denied = await t.post(CONTRATOS, `/v1/price-registrations/${part.body.id}/accessions`, {
      description: 'Pedido de adesão indevido',
      justification: 'Teste de adesão por participante',
      requestedOn: today(),
      advantageJustification: 'Justificativa qualquer com mais de vinte caracteres',
      marketCompatibility: 'Compatibilidade qualquer com mais de vinte caracteres',
      lines: [{ itemId: item.body.id, requestedQuantity: '1' }],
    });
    expect(denied.status).toBe(409);
  });

  it('a rotina diária expira a adesão autorizada sem contrato e libera a reserva', async () => {
    const a = await ata();
    const r = await request(a, '25');
    await instruct(r.id);
    ok(
      await act(PREFEITO, r.id, {
        action: 'decidir',
        decision: 'autorizado',
        text: say('Autorizo'),
      }),
    );
    const d = (await t.get(CONTRATOS, `/v1/pr-requests/${r.id}`)).body;
    const tenantId = (
      await t.one<{ id: string }>(`select id from core.tenants where slug = 'exemplo-norte'`)
    ).id;
    const dayAfter = new Date(`${d.expiresOn}T00:00:00Z`);
    dayAfter.setUTCDate(dayAfter.getUTCDate() + 1);
    const n = await t.one<{ n: number }>(
      'select contracts.expire_price_registration_accessions($1, $2::date) as n',
      [tenantId, dayAfter.toISOString().slice(0, 10)],
    );
    expect(n.n).toBeGreaterThanOrEqual(1);
    const after = (await t.get(CONTRATOS, `/v1/pr-requests/${r.id}`)).body;
    expect(after.status).toBe('expirada');
    expect(after.lines[0].openReserve).toBe('0.0000');
    expect((await balanceOf(a.id)).accessionUsed).toBe('0.0000');
    const list = await t.get(
      CONTRATOS,
      `/v1/pr-requests?group=concluidos&priceRegistrationId=${a.id}`,
    );
    expect(list.body.items.map((i: { id: string }) => i.id)).toContain(r.id);
  });
});
