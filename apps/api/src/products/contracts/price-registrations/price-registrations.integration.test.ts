import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildXlsx } from '@nexmind/shared/spreadsheet';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';
import { importDecimal } from './price-registration-structure.controller';

/**
 * Fase 08, entrega 2: API das atas de registro de preços (cadastro em etapas, partes,
 * fornecedores, itens, entrada em vigor, prorrogação, saldos, importação, configuração e
 * isolamento).
 */
const ADMIN = 'admin@norte.exemplo.invalid';
const CONTRATOS = 'contratos@norte.exemplo.invalid';
const GESTOR = 'gestor.saude@norte.exemplo.invalid';
const FISCAL = 'fiscal.adm@norte.exemplo.invalid';
const CONSULTA = 'controle@norte.exemplo.invalid';
const SUL = 'admin@sul.exemplo.invalid';

let t: InspectionTestApp;
let pm = '';
let supplierId = '';
let supplierCnpj = '';
let seq = 0;

const ok = (res: { status: number; body: unknown }, status = 201) =>
  expect(res.status, JSON.stringify(res.body)).toBe(status);

async function agency(name: string, sphere = 'municipal', uf: string | null = 'RR') {
  seq += 1;
  const res = await t.post(CONTRATOS, '/v1/external-agencies', {
    name: `[FICTÍCIO] ${name} ${seq}`,
    cnpj: String(91000000000000 + seq * 7919),
    sphere,
    uf,
  });
  ok(res);
  return res.body.id as string;
}

async function draft(extra: object = {}) {
  seq += 1;
  const res = await t.post(CONTRATOS, '/v1/price-registrations', {
    role: 'gerenciador',
    number: `${seq}`,
    year: 2026,
    organizationId: pm,
    object: '[FICTÍCIO] Registro de preços de material de expediente',
    startsOn: '2026-02-01',
    endsOn: '2027-01-31',
    ...extra,
  });
  ok(res);
  return res.body.id as string;
}

const detail = async (id: string, email = CONTRATOS) => {
  const res = await t.get(email, `/v1/price-registrations/${id}`);
  ok(res, 200);
  return res.body;
};

async function addTitular(id: string) {
  const res = await t.post(CONTRATOS, `/v1/price-registrations/${id}/suppliers`, {
    supplierId,
    position: 'titular',
  });
  ok(res);
  return res.body.id as string;
}

/** Ata do órgão com um participante externo e um item de 100 (60 + 40) a R$ 12,50, em vigor. */
async function activeAta() {
  const id = await draft();
  const participant = await agency('Secretaria participante');
  const party = await t.post(CONTRATOS, `/v1/price-registrations/${id}/parties`, {
    kind: 'participante',
    externalAgencyId: participant,
  });
  ok(party);
  const rs = await addTitular(id);
  const before = await detail(id);
  const manager = before.parties.find((p: { kind: string }) => p.kind === 'gerenciador').id;
  const item = await t.post(CONTRATOS, `/v1/price-registrations/${id}/items`, {
    number: 1,
    description: 'Caneta esferográfica azul',
    unit: 'caixa',
    registrationSupplierId: rs,
    registeredQuantity: '100',
    unitPrice: '12.50',
    allocations: [
      { partyId: manager, quantity: '60' },
      { partyId: party.body.id, quantity: '40' },
    ],
  });
  ok(item);
  expect(item.body.warnings).toEqual([]);
  const st = await t.post(CONTRATOS, `/v1/price-registrations/${id}/status`, {
    status: 'vigente',
    reason: 'Ata assinada e publicada no PNCP',
  });
  ok(st);
  return { id, itemId: item.body.id as string, manager, participant: party.body.id as string };
}

const del = async (email: string, url: string) =>
  request(t.app.getHttpServer())
    .delete(url)
    .set(await t.auth(email));

beforeAll(async () => {
  t = await startInspectionTestApp();
  pm = (
    await t.one<{ id: string }>(
      `select o.id from core.organizations o join core.tenants t on t.id = o.tenant_id
       where t.slug = 'exemplo-norte' and o.is_primary`,
    )
  ).id;
  const s = await t.one<{ id: string; document: string }>(
    `select s.id, s.document from contracts.suppliers s join core.tenants t on t.id = s.tenant_id
     where t.slug = 'exemplo-norte' and s.person_type = 'pj' and s.status = 'active'
     order by s.name limit 1`,
  );
  supplierId = s.id;
  supplierCnpj = s.document;
}, 120_000);

afterAll(async () => {
  await t?.stop();
});

describe('atas de registro de preços (API)', () => {
  it('cadastra a ata em etapas, confere as pendências e coloca em vigor com os saldos', async () => {
    const id = await draft();
    let d = await detail(id);
    expect(d.status).toBe('rascunho');
    expect(d.parties.map((p: { kind: string }) => p.kind)).toEqual(['gerenciador']);
    expect(d.activationIssues).toEqual(
      expect.arrayContaining([
        'Cadastre ao menos um item.',
        'Cadastre o fornecedor registrado (titular).',
      ]),
    );
    const early = await t.post(CONTRATOS, `/v1/price-registrations/${id}/status`, {
      status: 'vigente',
      reason: 'Tentativa sem itens cadastrados',
    });
    expect(early.status).toBe(409);

    const rs = await addTitular(id);
    // sem participantes, o item fica todo com o gerenciador
    const item = await t.post(CONTRATOS, `/v1/price-registrations/${id}/items`, {
      number: 1,
      description: 'Papel A4',
      unit: 'resma',
      registrationSupplierId: rs,
      registeredQuantity: '500',
      unitPrice: '21.90',
    });
    ok(item);
    d = await detail(id);
    expect(d.activationIssues).toEqual([]);
    expect(d.items[0].allocations).toEqual([{ partyId: d.parties[0].id, quantity: '500.0000' }]);
    ok(
      await t.post(CONTRATOS, `/v1/price-registrations/${id}/status`, {
        status: 'vigente',
        reason: 'Ata assinada e publicada no PNCP',
      }),
    );
    d = await detail(id);
    expect(d.status).toBe('vigente');
    expect(d.terms.map((x: { kind: string }) => x.kind)).toEqual(['original']);
    expect(d.items[0].balance.available).toBe('500.0000');
    expect(d.maxEndsOn).toBe('2028-01-31');

    const list = await t.get(
      CONTRATOS,
      `/v1/price-registrations?q=${encodeURIComponent('Papel A4')}`,
    );
    ok(list, 200);
    const row = list.body.items.find((r: { id: string }) => r.id === id);
    expect(row.registeredValue).toBe('10950.00');
    expect(row.availableValue).toBe('10950.00');
    const overview = await t.get(CONTRATOS, '/v1/price-registrations/overview');
    ok(overview, 200);
    expect(
      overview.body.byStatus.find((s: { status: string }) => s.status === 'vigente').total,
    ).toBeGreaterThan(0);
  });

  it('participante e aderente nascem com o gerenciador externo como parte', async () => {
    const manager = await agency('Governo do estado', 'estadual', 'RR');
    const missing = await t.post(CONTRATOS, '/v1/price-registrations', {
      role: 'participante',
      number: 'EXT-1',
      year: 2026,
      organizationId: pm,
      object: '[FICTÍCIO] Ata do estado com participação do município',
      startsOn: '2026-01-01',
      endsOn: '2026-12-31',
    });
    expect(missing.status).toBe(422);
    for (const role of ['participante', 'aderente']) {
      const id = await draft({ role, managerAgencyId: manager });
      const d = await detail(id);
      expect(d.managerAgency.id).toBe(manager);
      expect(
        d.parties.map((p: { kind: string; externalAgencyId: string | null }) => [
          p.kind,
          !!p.externalAgencyId,
        ]),
      ).toEqual([
        ['gerenciador', true],
        [role === 'participante' ? 'participante' : 'nao_participante', false],
      ]);
    }
  });

  it('depois da entrada em vigor, identidade, quantidade e preço não mudam por edição', async () => {
    const a = await activeAta();
    const num = await t.patch(CONTRATOS, `/v1/price-registrations/${a.id}`, { number: 'X-1' });
    expect(num.status).toBe(409);
    const noReason = await t.patch(CONTRATOS, `/v1/price-registrations/${a.id}`, {
      notes: 'Ata republicada',
    });
    expect(noReason.status).toBe(422);
    ok(
      await t.patch(CONTRATOS, `/v1/price-registrations/${a.id}`, {
        notes: 'Ata republicada',
        reason: 'Correção do registro de publicação',
      }),
      200,
    );
    const qty = await t.patch(CONTRATOS, `/v1/price-registrations/${a.id}/items/${a.itemId}`, {
      registeredQuantity: '150',
    });
    expect(qty.status).toBe(409);
    ok(
      await t.patch(CONTRATOS, `/v1/price-registrations/${a.id}/items/${a.itemId}`, {
        description: 'Caneta esferográfica azul, ponta média',
      }),
      200,
    );
    const newItem = await t.post(CONTRATOS, `/v1/price-registrations/${a.id}/items`, {
      number: 2,
      description: 'Lápis',
      unit: 'caixa',
      registrationSupplierId: (await detail(a.id)).suppliers[0].id,
      registeredQuantity: '10',
      unitPrice: '5',
    });
    expect(newItem.status).toBe(409);
    expect((await del(CONTRATOS, `/v1/price-registrations/${a.id}`)).status).toBe(409);
  });

  it('prorroga a vigência por até igual período e registra no livro', async () => {
    const a = await activeAta();
    const tooLong = await t.post(CONTRATOS, `/v1/price-registrations/${a.id}/extensions`, {
      endsOn: '2028-02-01',
      effectiveOn: '2027-01-15',
      justification: 'Pesquisa de preços demonstra que o preço registrado segue vantajoso',
    });
    expect(tooLong.status).toBe(422);
    ok(
      await t.post(CONTRATOS, `/v1/price-registrations/${a.id}/extensions`, {
        endsOn: '2028-01-31',
        effectiveOn: '2027-01-15',
        justification: 'Pesquisa de preços demonstra que o preço registrado segue vantajoso',
      }),
    );
    const d = await detail(a.id);
    expect(d.endsOn).toBe('2028-01-31');
    expect(d.terms.map((x: { kind: string }) => x.kind)).toEqual(['original', 'prorrogacao']);
    const susp = await t.post(CONTRATOS, `/v1/price-registrations/${a.id}/status`, {
      status: 'suspensa',
      reason: 'Suspensão cautelar por apuração de irregularidade',
    });
    ok(susp);
    expect((await detail(a.id)).statusReason).toBe(
      'Suspensão cautelar por apuração de irregularidade',
    );
    const balances = await t.get(CONTRATOS, `/v1/price-registrations/${a.id}/balances`);
    ok(balances, 200);
    expect(
      balances.body.items.map((b: { partyId: string; available: string }) => [
        b.partyId,
        b.available,
      ]),
    ).toEqual(
      expect.arrayContaining([
        [a.manager, '60.0000'],
        [a.participant, '40.0000'],
      ]),
    );
    const entries = await t.get(CONTRATOS, `/v1/price-registrations/${a.id}/quantity-entries`);
    expect(entries.body.items).toHaveLength(2);
    const prices = await t.get(CONTRATOS, `/v1/price-registrations/${a.id}/price-entries`);
    expect(prices.body.items.map((p: { unitPrice: string }) => p.unitPrice)).toEqual(['12.5000']);
  });

  it('importa itens por CSV com prévia: linha inválida não grava nada', async () => {
    const id = await draft();
    const header = 'numero;descricao;unidade;cnpj_fornecedor;quantidade;preco_unitario';
    const bad = [
      header,
      `1;Grampeador;unidade;${supplierCnpj};20;"45,90"`,
      `2;Grampo;caixa;00000000000000;0;1,50`,
    ].join('\n');
    const preview = await t.post(CONTRATOS, `/v1/price-registrations/${id}/items/import`, {
      format: 'csv',
      content: bad,
      dryRun: false,
    });
    ok(preview);
    expect(preview.body).toMatchObject({ total: 2, valid: 1, invalid: 1, imported: 0 });
    expect(preview.body.rows[1].errors).toEqual(
      expect.arrayContaining([
        'fornecedor não encontrado no cadastro de fornecedores',
        'quantidade inválida',
      ]),
    );
    expect((await detail(id)).items).toHaveLength(0);

    const good = [header, `1;Grampeador;unidade;${supplierCnpj};20;"1.045,90"`].join('\r\n');
    const dry = await t.post(CONTRATOS, `/v1/price-registrations/${id}/items/import`, {
      format: 'csv',
      content: good,
    });
    expect(dry.body).toMatchObject({ dryRun: true, valid: 1, imported: 0 });
    const done = await t.post(CONTRATOS, `/v1/price-registrations/${id}/items/import`, {
      format: 'csv',
      content: good,
      dryRun: false,
    });
    expect(done.body.imported).toBe(1);
    const d = await detail(id);
    expect(d.items[0]).toMatchObject({
      number: 1,
      unitPrice: '1045.9000',
      registeredQuantity: '20.0000',
      dataOrigin: 'importado',
    });
    expect(d.suppliers).toHaveLength(1);
    expect(d.activationIssues).toEqual([]);
  });

  it('importa itens por XLSX', async () => {
    const id = await draft();
    const xlsx = buildXlsx([
      {
        name: 'Itens',
        rows: [
          ['Número', 'Descrição', 'Unidade', 'CNPJ fornecedor', 'Quantidade', 'Preço unitário'],
          [1, 'Toner preto', 'unidade', supplierCnpj, 30, { money: '389.90' }],
          [2, 'Toner colorido & ciano', 'unidade', supplierCnpj, 12.5, 410.1],
        ],
      },
    ]);
    const res = await t.post(CONTRATOS, `/v1/price-registrations/${id}/items/import`, {
      format: 'xlsx',
      content: xlsx.toString('base64'),
      dryRun: false,
    });
    ok(res);
    expect(res.body).toMatchObject({ total: 2, invalid: 0, imported: 2 });
    const d = await detail(id);
    expect(
      d.items.map((i: { description: string; unitPrice: string }) => [i.description, i.unitPrice]),
    ).toEqual([
      ['Toner preto', '389.9000'],
      ['Toner colorido & ciano', '410.1000'],
    ]);
    const broken = await t.post(CONTRATOS, `/v1/price-registrations/${id}/items/import`, {
      format: 'xlsx',
      content: Buffer.from('não é planilha').toString('base64'),
    });
    expect(broken.status).toBe(422);
    expect(importDecimal('1.234,5')).toBe('1234.5');
    expect(importDecimal('0.30000000000000004')).toBe('0.3');
    expect(importDecimal('abc')).toBeNull();
  });

  it('valores só para quem tem permissão; fora do alcance a ata não existe', async () => {
    const a = await activeAta();
    const fiscal = await detail(a.id, FISCAL);
    expect(fiscal.showValues).toBe(false);
    expect(fiscal.items[0].unitPrice).toBeNull();
    expect(fiscal.permissions).toEqual({ update: false, manageItems: false, manageParties: false });
    expect((await t.get(FISCAL, `/v1/price-registrations/${a.id}/price-entries`)).status).toBe(403);
    const viewer = await detail(a.id, CONSULTA);
    expect(viewer.items[0].unitPrice).toBe('12.5000');
    // o gestor da fundação de saúde não alcança a ata da prefeitura
    expect((await t.get(GESTOR, `/v1/price-registrations/${a.id}`)).status).toBe(404);
    const write = await t.patch(FISCAL, `/v1/price-registrations/${a.id}`, { notes: 'x' });
    expect(write.status).toBe(403);
    // o outro órgão não vê a ata nem os órgãos externos
    expect((await t.get(SUL, `/v1/price-registrations/${a.id}`)).status).toBe(404);
    const sulList = await t.get(SUL, '/v1/price-registrations');
    expect(sulList.body.items.find((r: { id: string }) => r.id === a.id)).toBeUndefined();
    const sulAgencies = await t.get(SUL, '/v1/external-agencies');
    expect(sulAgencies.body.items).toHaveLength(0);
  });

  it('regras de adesão e fluxos das atas são configuráveis pelo administrador, com motivo', async () => {
    const rules = await t.get(CONTRATOS, '/v1/price-registration-rules');
    ok(rules, 200);
    const base = rules.body.items.find((r: { code: string }) => r.code === 'lei_14133_art86');
    expect(base).toMatchObject({ perAgencyLimitPct: '50.0000', totalLimitMultiple: '2.0000' });
    const denied = await t.post(CONTRATOS, '/v1/price-registration-rules', {
      code: 'decreto_municipal',
      name: 'Decreto municipal',
      legalBasis: 'Decreto municipal 1/2026',
      validFrom: '2026-01-01',
    });
    expect(denied.status).toBe(403);
    const created = await t.post(ADMIN, '/v1/price-registration-rules', {
      code: 'decreto_municipal',
      name: 'Decreto municipal de registro de preços',
      regulation: 'Decreto municipal 1/2026',
      legalBasis: 'Decreto municipal 1/2026, art. 30',
      validFrom: '2026-01-01',
      perAgencyLimitPct: '30',
      totalLimitMultiple: '1',
      accessionContractDays: 60,
    });
    ok(created);
    const noReason = await t.patch(ADMIN, `/v1/price-registration-rules/${created.body.id}`, {
      perAgencyLimitPct: '25',
    });
    expect(noReason.status).toBe(422);
    ok(
      await t.patch(ADMIN, `/v1/price-registration-rules/${created.body.id}`, {
        perAgencyLimitPct: '25',
        reason: 'Alteração do decreto municipal em 2026',
      }),
      200,
    );

    const flows = await t.get(ADMIN, '/v1/price-registration-workflows');
    ok(flows, 200);
    expect(flows.body.items.map((f: { track: string }) => f.track).sort()).toEqual([
      'adesao_recebida',
      'adesao_solicitada',
      'cancelamento',
      'remanejamento',
      'revisao_preco',
    ]);
    const flow = flows.body.items.find((f: { track: string }) => f.track === 'adesao_recebida');
    const noDecision = await t.put(ADMIN, `/v1/price-registration-workflows/${flow.id}/steps`, {
      steps: [{ stepCode: 'registro' }, { stepCode: 'encerramento' }],
      reason: 'Simplificação do fluxo de adesão',
    });
    expect(noDecision.status).toBe(422);
    ok(
      await t.put(ADMIN, `/v1/price-registration-workflows/${flow.id}/steps`, {
        steps: [
          { stepCode: 'registro', roleCode: 'contracts_office' },
          { stepCode: 'aceite_fornecedor', roleCode: 'contracts_office', dueDays: 5 },
          { stepCode: 'decisao', roleCode: 'competent_authority' },
          { stepCode: 'encerramento' },
        ],
        reason: 'Simplificação do fluxo de adesão',
      }),
      200,
    );
    // os fluxos das alterações (fase 07) continuam separados
    const changeFlows = await t.get(ADMIN, '/v1/change-workflows');
    expect(changeFlows.body.items).toHaveLength(6);
    const cross = await t.put(ADMIN, `/v1/change-workflows/${flow.id}/steps`, {
      steps: [{ stepCode: 'registro' }, { stepCode: 'decisao' }],
      reason: 'Tentativa pela tela das alterações',
    });
    expect(cross.status).toBe(404);
  });

  it('órgão externo: CNPJ único e UF exigida fora da esfera federal', async () => {
    const noUf = await t.post(CONTRATOS, '/v1/external-agencies', {
      name: '[FICTÍCIO] Prefeitura sem UF',
      cnpj: '92.000.000/0001-00',
      sphere: 'municipal',
    });
    expect(noUf.status).toBe(422);
    const federal = await t.post(CONTRATOS, '/v1/external-agencies', {
      name: '[FICTÍCIO] Ministério de Exemplo',
      cnpj: '92.000.000/0002-00',
      sphere: 'federal',
    });
    ok(federal);
    const dup = await t.post(CONTRATOS, '/v1/external-agencies', {
      name: '[FICTÍCIO] Ministério repetido',
      cnpj: '92000000000200',
      sphere: 'federal',
    });
    expect(dup.status).toBe(422);
    const found = await t.get(CONTRATOS, '/v1/external-agencies?q=920000');
    expect(found.body.items.map((a: { id: string }) => a.id)).toContain(federal.body.id);
    // CNPJ alfanumérico (inscrições a partir de julho de 2026), aceito também pelo PNCP.
    const alnum = await t.post(CONTRATOS, '/v1/external-agencies', {
      name: '[FICTÍCIO] Autarquia com CNPJ alfanumérico',
      cnpj: '12.abc.345/01de-35',
      sphere: 'federal',
    });
    ok(alnum);
    const byCnpj = await t.get(CONTRATOS, '/v1/external-agencies?q=12abc345');
    expect(byCnpj.body.items).toEqual([
      expect.objectContaining({ id: alnum.body.id, cnpj: '12ABC34501DE35' }),
    ]);
  });
});
