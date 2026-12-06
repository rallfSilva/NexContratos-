import type { PncpImportResult, PncpPublishedList, PncpPurchaseLookup } from '@nexmind/contracts';
import { FakePncp } from '@nexmind/shared/pncp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';
import { PncpPublicClient } from './pncp-public.client';

/** Fase 11, entrega 3: consulta, vínculo da contratação e importação (PNCP simulado). */
const CONTRATOS = 'contratos@norte.exemplo.invalid';
const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';
const OUTRO = '11222333000181';
const NOVO_FORNECEDOR = '19131243000197';

const fake = new FakePncp();
let t: InspectionTestApp;
let cnpj: string;
let orgId: string;
let categoryId: string;
let local: { id: string; number: string; year: number; document: string };
let controls: { match: string; novo: string; fora: string };

beforeAll(async () => {
  t = await startInspectionTestApp({}, (b) =>
    b.overrideProvider(PncpPublicClient).useValue(new PncpPublicClient(fake.fetch)),
  );
  local = await t.one(
    `select c.id, c.number, c.year, s.document, c.organization_id, o.cnpj
     from contracts.contracts c
     join contracts.suppliers s on s.id = c.supplier_id
     join core.organizations o on o.id = c.organization_id
     join core.tenants t on t.id = c.tenant_id
     where t.slug = 'exemplo-norte' and c.deleted_at is null and s.person_type = 'pj'
     order by c.number limit 1`,
  );
  const row = local as unknown as { organization_id: string; cnpj: string };
  cnpj = row.cnpj;
  orgId = row.organization_id;
  categoryId = (
    await t.one<{ id: string }>(
      `select c.id from contracts.contract_categories c join core.tenants t on t.id = c.tenant_id
       where t.slug = 'exemplo-norte' and c.active order by c.name limit 1`,
    )
  ).id;
  fake.addPurchase(cnpj, 2026, 45, { modalidadeId: 6, srp: false });
  const compra = { cnpjCompra: cnpj, anoCompra: 2026, sequencialCompra: 45 };
  const common = {
    ...compra,
    tipoPessoaFornecedor: 'PJ',
    dataAssinatura: '2026-02-01',
    dataVigenciaInicio: '2026-02-01',
    dataVigenciaFim: '2027-01-31',
    valorGlobal: 120000,
    valorInicial: 120000,
    processo: '23/2026',
  };
  const seqMatch = fake.addContract(cnpj, local.year, {
    ...common,
    numeroContratoEmpenho: local.number,
    niFornecedor: local.document,
    nomeRazaoSocialFornecedor: 'Fornecedor local',
    objetoContrato: 'Objeto do contrato que já existe no NexContratos',
  });
  const seqNovo = fake.addContract(cnpj, 2026, {
    ...common,
    numeroContratoEmpenho: '777/2026',
    niFornecedor: NOVO_FORNECEDOR,
    nomeRazaoSocialFornecedor: 'Fornecedor Publicado Ltda',
    objetoContrato: 'Manutenção predial publicada por outro sistema',
  });
  const seqFora = fake.addContract(OUTRO, 2026, {
    ...common,
    numeroContratoEmpenho: '1/2026',
    niFornecedor: NOVO_FORNECEDOR,
    objetoContrato: 'Contrato de órgão participante de fora',
  });
  const ctl = (c: string, s: number, y: number) => `${c}-2-${String(s).padStart(6, '0')}/${y}`;
  controls = {
    match: ctl(cnpj, seqMatch, local.year),
    novo: ctl(cnpj, seqNovo, 2026),
    fora: ctl(OUTRO, seqFora, 2026),
  };
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

describe('consulta da contratação no PNCP', () => {
  it('mostra a contratação e a situação de cada contrato publicado nela', async () => {
    const res = await t.get(CONTRATOS, `/v1/pncp/purchases/${cnpj}/2026/45`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = res.body as PncpPurchaseLookup;
    expect(body.environment).toBe('treinamento');
    expect(body.purchase.controlNumber).toBe(`${cnpj}-1-000045/2026`);
    expect(body.purchase.portalUrl).toContain('treina.pncp.gov.br/app/editais/');
    const status = Object.fromEntries(
      body.contracts.map((c) => [c.contract.controlNumber, c.status]),
    );
    expect(status).toEqual({
      [controls.match]: 'correspondente',
      [controls.novo]: 'novo',
      [controls.fora]: 'fora_do_cliente',
    });
    const match = body.contracts.find((c) => c.status === 'correspondente')!;
    expect(match.localContractId).toBe(local.id);
  });

  it('contratação inexistente é 404; PNCP fora do ar é 503', async () => {
    expect((await t.get(CONTRATOS, `/v1/pncp/purchases/${cnpj}/2026/99`)).status).toBe(404);
    fake.failNext(/GET .*\/compras\/2026\/45$/, { type: 'refused' });
    const down = await t.get(CONTRATOS, `/v1/pncp/purchases/${cnpj}/2026/45`);
    expect(down.status).toBe(503);
    expect(down.body.detail).toMatch(/PNCP não respondeu/);
  });

  it('o fiscal não consulta', async () => {
    expect((await t.get(FISCAL, `/v1/pncp/purchases/${cnpj}/2026/45`)).status).toBe(403);
  });
});

describe('importação', () => {
  it('vincula o correspondente, cria o novo como rascunho e recusa duplicar', async () => {
    const res = await t.post(CONTRATOS, '/v1/pncp/import/contracts', {
      environment: 'treinamento',
      items: [
        { controlNumber: controls.match, action: 'link', contractId: local.id },
        { controlNumber: controls.novo, action: 'create', categoryId },
        { controlNumber: controls.fora, action: 'create', categoryId },
        { controlNumber: controls.match, action: 'link', contractId: local.id },
      ],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const items = (res.body as PncpImportResult).items;
    expect(items.map((i) => i.ok)).toEqual([true, true, false, false]);
    expect(items[1]!.supplierCreated).toBe(true);
    expect(items[2]!.message).toMatch(/não é uma entidade do cliente/);
    expect(items[3]!.message).toMatch(/já vinculado/);

    const linked = await t.one<{ pncp_control_number: string; pncp_url: string }>(
      'select pncp_control_number, pncp_url from contracts.contracts where id = $1',
      [local.id],
    );
    expect(linked.pncp_control_number).toBe(controls.match);
    const created = await t.one<{
      status: string;
      number: string;
      procurement_origin: string;
      bidding_modality: string;
      pncp_purchase_sequence: number;
      global_value: string;
    }>(
      `select status, number, procurement_origin, bidding_modality, pncp_purchase_sequence,
         global_value from contracts.contracts where id = $1`,
      [items[1]!.contractId],
    );
    expect(created).toMatchObject({
      status: 'draft',
      number: '777/2026',
      procurement_origin: 'licitacao',
      bidding_modality: 'pregao',
      pncp_purchase_sequence: 45,
      global_value: '120000.00',
    });
    const records = await t.one<{ n: number }>(
      `select count(*)::int as n from contracts.pncp_records where imported and status = 'ativo'`,
    );
    expect(records.n).toBe(2);

    const after = (await t.get(CONTRATOS, `/v1/pncp/purchases/${cnpj}/2026/45`))
      .body as PncpPurchaseLookup;
    expect(after.contracts.filter((c) => c.status === 'vinculado')).toHaveLength(2);
  });

  it('consulta por período usa a API de Consultas (produção) e marca o que já está vinculado', async () => {
    const res = await t.get(
      CONTRATOS,
      `/v1/pncp/published-contracts?organizationId=${orgId}&from=2026-01-01&to=2026-12-31`,
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = res.body as PncpPublishedList;
    expect(body.environment).toBe('producao');
    expect(body.items.every((i) => i.contract.cnpj === cnpj)).toBe(true);
    expect(fake.calls.some((c) => c.path.startsWith('/v1/contratos?dataInicial=20260101'))).toBe(
      true,
    );
    const long = await t.get(
      CONTRATOS,
      `/v1/pncp/published-contracts?organizationId=${orgId}&from=2024-01-01&to=2026-12-31`,
    );
    expect(long.status).toBe(422);
  });
});
