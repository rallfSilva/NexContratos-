import 'reflect-metadata';
import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { devSubject } from '@nexmind/database/seed';
import { startTestDatabase, type TestDatabase } from '@nexmind/database/testing';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConfigModule } from '../../config/config.module';
import { JWKS_RESOLVER } from '../../core/auth/jwt-verifier.service';
import { CoreModule } from '../../core/core.module';
import { DatabaseModule } from '../../infra/database/database.module';
import { ContractsModule } from './contracts.module';

/** Fase 04: núcleo de gestão contratual pela API. */

const ISSUER = 'http://keycloak.test/realms/nexmind';
const AUDIENCE = 'api';

let db: TestDatabase;
let app: INestApplication;
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];
let owner: pg.Pool;

const http = () => request(app.getHttpServer());

async function as(email: string) {
  const token = await new SignJWT({ email, typ: 'Bearer', azp: 'contratos-web' })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setSubject(devSubject(email))
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);
  return { Authorization: `Bearer ${token}` };
}

const CONTRATOS = 'contratos@norte.exemplo.invalid';
const PREFEITO = 'prefeito@norte.exemplo.invalid';
const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';
const FINANCEIRO = 'financeiro@norte.exemplo.invalid';
const CONTROLE = 'controle@norte.exemplo.invalid';
const SUL = 'gestor@sul.exemplo.invalid';
const SUL_ADMIN = 'admin@sul.exemplo.invalid';
const MARK = 'F04API';

async function one<T>(query: string, params: unknown[] = []): Promise<T> {
  const { rows } = await owner.query(query, params);
  return rows[0] as T;
}

const ids = {
  org: '',
  semad: '',
  decon: '',
  semed: '',
  supplier: '',
  otherSupplier: '',
  representative: '',
  category: '',
  ti: '',
  characteristic: '',
  sulCharacteristic: '',
};

beforeAll(async () => {
  db = await startTestDatabase();
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: db.appUrl,
    DATABASE_PLATFORM_URL: db.platformUrl,
    REDIS_URL: 'redis://localhost:6379',
    OIDC_ISSUER_URL: ISSUER,
    OIDC_AUDIENCE: AUDIENCE,
    OIDC_JWKS_URL: 'http://keycloak.test/certs',
    API_CORS_ORIGINS: 'http://localhost:3000',
  });
  const pair = await generateKeyPair('RS256');
  privateKey = pair.privateKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  const moduleRef = await Test.createTestingModule({
    imports: [ConfigModule, DatabaseModule, CoreModule, ContractsModule],
  })
    .overrideProvider(JWKS_RESOLVER)
    .useValue(createLocalJWKSet({ keys: [jwk] }))
    .compile();
  app = moduleRef.createNestApplication();
  app.enableVersioning({ type: VersioningType.URI });
  await app.init();
  owner = new pg.Pool({ connectionString: db.superuserUrl, max: 1 });

  const norte = `(select id from core.tenants where slug = 'exemplo-norte')`;
  const sul = `(select id from core.tenants where slug = 'exemplo-sul')`;
  ids.org = (
    await one<{ id: string }>(
      `select id from core.organizations where tenant_id = ${norte} and is_primary`,
    )
  ).id;
  const unit = async (acronym: string) =>
    (
      await one<{ id: string }>(
        `select id from core.organizational_units where tenant_id = ${norte} and acronym = $1`,
        [acronym],
      )
    ).id;
  ids.semad = await unit('SEMAD');
  ids.decon = await unit('DECON');
  ids.semed = await unit('SEMED');
  ids.supplier = (
    await one<{ id: string }>(`select id from contracts.suppliers where name like '%Limpa Bem%'`)
  ).id;
  ids.otherSupplier = (
    await one<{ id: string }>(`select id from contracts.suppliers where name like '%Sabor%'`)
  ).id;
  ids.representative = (
    await one<{ id: string }>(
      `insert into contracts.supplier_contacts (tenant_id, supplier_id, kind, name, email)
       values (${norte}, $1, 'representante_legal', '[FICTÍCIO] Rita Representante', 'rita@exemplo.invalid')
       returning id`,
      [ids.supplier],
    )
  ).id;
  const category = async (code: string) =>
    (
      await one<{ id: string }>(
        `select id from contracts.contract_categories where tenant_id = ${norte} and code = $1`,
        [code],
      )
    ).id;
  ids.category = await category('servico_continuo');
  ids.ti = await category('tecnologia_informacao');
  ids.characteristic = (
    await one<{ id: string }>(
      `select id from contracts.contract_characteristics where tenant_id = ${norte} and code = 'com_medicao'`,
    )
  ).id;
  ids.sulCharacteristic = (
    await one<{ id: string }>(
      `select id from contracts.contract_characteristics where tenant_id = ${sul} and code = 'com_medicao'`,
    )
  ).id;
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await db?.stop();
});

const base = () => ({
  organizationId: ids.org,
  managingUnitId: ids.decon,
  supplierId: ids.supplier,
  object: `[FICTÍCIO] ${MARK} Serviço de teste do núcleo contratual`,
  categoryId: ids.category,
  procurementOrigin: 'licitacao',
  biddingModality: 'pregao',
  startsOn: '2026-02-01',
  endsOn: '2027-01-31',
  globalValue: '1000.00',
});

async function create(extra: Record<string, unknown>, email = CONTRATOS) {
  const res = await http()
    .post('/v1/contracts')
    .set(await as(email))
    .send({ ...base(), ...extra });
  if (res.status !== 201) throw new Error(`cadastro falhou: ${JSON.stringify(res.body)}`);
  return res.body.id as string;
}

async function detail(id: string, email = CONTRATOS) {
  return (
    await http()
      .get(`/v1/contracts/${id}`)
      .set(await as(email))
      .expect(200)
  ).body;
}

describe('cadastro completo', () => {
  it('grava identificação, origem, regime, PNCP, valores, prazos e características', async () => {
    const id = await create({
      number: `${MARK}-001/2026`,
      processNumber: 'PA 123/2026',
      procurementNumber: 'PE 10/2026',
      instrumentType: 'contrato',
      instrumentNumber: '001/2026',
      objectDetails: 'Detalhamento completo do objeto para o teste.',
      characteristicIds: [ids.characteristic],
      supplierRepresentativeId: ids.representative,
      biddingNumber: '10',
      biddingYear: 2026,
      legalRegime: 'lei_14133',
      legalBasis: 'Lei nº 14.133/2021',
      legalArticle: '28',
      legalItem: 'I',
      pncpControlNumber: '00000000000191-2-000123/2026',
      pncpUrl: 'https://pncp.gov.br/app/contratos/00000000000191/2026/123',
      pncpPurchaseCnpj: '12.ABC.345/01DE-35',
      pncpPurchaseYear: 2026,
      pncpPurchaseSequence: 45,
      estimatedValue: '1100.00',
      baseDate: '2026-01-15',
      financialNotes: 'Pagamento mensal.',
      publishedOn: '2026-02-02',
      executionStartsOn: '2026-02-05',
      expectedEndOn: '2027-01-31',
      termQuantity: 12,
      termUnit: 'meses',
      validityRegime: 'servico_continuo',
      termNotes: 'Prorrogação depende de avaliação.',
      items: [
        {
          description: 'Posto de limpeza',
          unit: 'posto/mês',
          quantity: '3',
          unitPrice: '333.3333',
        },
      ],
    });
    const c = await detail(id);
    expect(c).toMatchObject({
      year: 2026,
      status: 'draft',
      category: { id: ids.category },
      procurementOrigin: 'licitacao',
      biddingModality: 'pregao',
      legalArticle: '28',
      pncpUrl: 'https://pncp.gov.br/app/contratos/00000000000191/2026/123',
      pncpPurchaseCnpj: '12ABC34501DE35',
      pncpPurchaseControlNumber: '12ABC34501DE35-1-000045/2026',
      pncpAtaSequence: null,
      termQuantity: 12,
      termUnit: 'meses',
      extensionPossibility: 'a_avaliar',
      currency: 'BRL',
      estimatedValue: '1100.00',
      supplierRepresentative: { id: ids.representative, email: 'rita@exemplo.invalid' },
      managingUnit: { id: ids.decon },
      secretariat: { id: ids.semad },
      itemsTotal: '1000.00',
      values: { original: '1000.00', current: '1000.00' },
      version: 1,
    });
    expect(c.characteristics.map((x: { id: string }) => x.id)).toEqual([ids.characteristic]);
    expect(c.supplier.document).toMatch(/^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/);
    expect(c.latestEvents[0]).toMatchObject({ type: 'created' });
  });

  it('confere modalidade, representante, características e categoria', async () => {
    const auth = await as(CONTRATOS);
    const post = (extra: Record<string, unknown>) =>
      http()
        .post('/v1/contracts')
        .set(auth)
        .send({ ...base(), number: `${MARK}-X/2026`, ...extra });
    const fields = async (extra: Record<string, unknown>) =>
      (await post(extra).expect(422)).body.errors.map((e: { field: string }) => e.field);

    expect(await fields({ biddingModality: undefined })).toContain('biddingModality');
    expect(await fields({ procurementOrigin: 'dispensa' })).toContain('biddingModality');
    expect(await fields({ characteristicIds: [ids.sulCharacteristic] })).toContain(
      'characteristicIds',
    );
    const otherRep = await one<{ id: string }>(
      `insert into contracts.supplier_contacts (tenant_id, supplier_id, kind, name)
       select tenant_id, id, 'representante_legal', '[FICTÍCIO] Outro' from contracts.suppliers
       where id = $1 returning id`,
      [ids.otherSupplier],
    );
    expect(await fields({ supplierRepresentativeId: otherRep.id })).toContain(
      'supplierRepresentativeId',
    );
    expect(await fields({ termQuantity: 12 })).toContain('termUnit');
    expect(await fields({ pncpUrl: 'http://pncp.gov.br/x' })).toContain('pncpUrl');
    expect(await fields({ pncpPurchaseCnpj: '00000000000191' })).toContain('pncpPurchaseYear');
    expect(await fields({ pncpAtaSequence: 2 })).toContain('pncpAtaSequence');
    expect(
      await fields({ pncpPurchaseCnpj: '123', pncpPurchaseYear: 2026, pncpPurchaseSequence: 1 }),
    ).toContain('pncpPurchaseCnpj');
  });
});

describe('concorrência, aprovação e valores', () => {
  let id = '';

  beforeAll(async () => {
    id = await create({
      number: `${MARK}-002/2026`,
      globalValue: '5000.00',
      items: [{ description: 'Serviço', unit: 'mês', quantity: '10', unitPrice: '500' }],
    });
  });

  it('a segunda edição com a mesma versão é recusada (409)', async () => {
    const auth = await as(CONTRATOS);
    const { version } = await detail(id);
    const first = await http()
      .patch(`/v1/contracts/${id}`)
      .set(auth)
      .send({ notes: 'primeira pessoa', version })
      .expect(200);
    expect(first.body.version).toBe(version + 1);
    const second = await http()
      .patch(`/v1/contracts/${id}`)
      .set(auth)
      .send({ notes: 'segunda pessoa', version })
      .expect(409);
    expect(second.body.currentVersion).toBe(version + 1);
    expect((await detail(id)).notes).toBe('primeira pessoa');
  });

  it('a edição registra só os campos que mudaram na linha do tempo', async () => {
    const auth = await as(CONTRATOS);
    const { version } = await detail(id);
    await http()
      .patch(`/v1/contracts/${id}`)
      .set(auth)
      .send({ pncpControlNumber: 'PNCP-1', notes: 'primeira pessoa', version })
      .expect(200);
    const events = await http().get(`/v1/contracts/${id}/events`).set(auth).expect(200);
    expect(events.body.items[0]).toMatchObject({ type: 'updated' });
    expect(events.body.items[0].description).toContain('identificação no PNCP');
    expect(events.body.items[0].description).not.toContain('observações');
  });

  it('aprovação grava o valor original no livro; o valor não muda mais pela edição', async () => {
    await http()
      .post(`/v1/contracts/${id}/approve`)
      .set(await as(PREFEITO))
      .expect(201);
    const ledger = await http()
      .get(`/v1/contracts/${id}/values`)
      .set(await as(CONTRATOS))
      .expect(200);
    expect(ledger.body.values).toMatchObject({ original: '5000.00', current: '5000.00' });
    expect(ledger.body.entries).toEqual([
      expect.objectContaining({ kind: 'original', amount: '5000.00' }),
    ]);
    const types = (await detail(id)).latestEvents.map((e: { type: string }) => e.type);
    expect(types[0]).toBe('approved');

    const { version } = await detail(id);
    const locked = await http()
      .patch(`/v1/contracts/${id}`)
      .set(await as(CONTRATOS))
      .send({ year: 2025, reason: 'tentativa de trocar o exercício', version })
      .expect(409);
    expect(locked.body.fields).toEqual(['year']);
  });

  it('a classificação continua editável depois da aprovação, com motivo', async () => {
    const auth = await as(CONTRATOS);
    const { version } = await detail(id);
    await http()
      .patch(`/v1/contracts/${id}`)
      .set(auth)
      .send({
        categoryId: ids.ti,
        characteristicIds: [ids.characteristic],
        reason: 'reclassificação do objeto',
        version,
      })
      .expect(200);
    const c = await detail(id);
    expect(c.category.id).toBe(ids.ti);
    expect(c.characteristics).toHaveLength(1);
  });
});

describe('itens', () => {
  let id = '';
  let itemId = '';

  beforeAll(async () => {
    id = await create({ number: `${MARK}-003/2026` });
  });

  it('no rascunho inclui, altera e exclui itens com total calculado pelo banco', async () => {
    const auth = await as(CONTRATOS);
    const a = await http()
      .post(`/v1/contracts/${id}/items`)
      .set(auth)
      .send({
        code: 'CATMAT 1',
        description: 'Papel A4',
        unit: 'resma',
        quantity: '7',
        unitPrice: '0.3333',
        brandModel: 'Marca X',
      })
      .expect(201);
    itemId = a.body.id;
    const b = await http()
      .post(`/v1/contracts/${id}/items`)
      .set(auth)
      .send({ description: 'Caneta', unit: 'un', quantity: '1', unitPrice: '1.005' })
      .expect(201);
    expect(b.body.position).toBe(2);
    let c = await detail(id);
    expect(c.items[0]).toMatchObject({ total: '2.33', code: 'CATMAT 1', brandModel: 'Marca X' });
    expect(c.items[1].total).toBe('1.01');
    expect(c.itemsTotal).toBe('3.34');

    await http()
      .patch(`/v1/contract-items/${itemId}`)
      .set(auth)
      .send({ quantity: '10' })
      .expect(200);
    await http()
      .post(`/v1/contract-items/${b.body.id}/remove`)
      .set(auth)
      .send({ reason: 'item lançado por engano' })
      .expect(201);
    c = await detail(id);
    expect(c.items).toHaveLength(1);
    expect(c.items[0].total).toBe('3.33');
    const types = c.latestEvents.map((e: { type: string }) => e.type);
    expect(types.slice(0, 4)).toEqual([
      'item_changed',
      'item_changed',
      'item_changed',
      'item_changed',
    ]);
  });

  it('quem não gerencia itens recebe 403', async () => {
    await http()
      .post(`/v1/contracts/${id}/items`)
      .set(await as(FINANCEIRO))
      .send({ description: 'Intruso', unit: 'un', quantity: '1', unitPrice: '1' })
      .expect(403);
  });

  it('depois da aprovação só os campos descritivos mudam, e com motivo', async () => {
    await http()
      .post(`/v1/contracts/${id}/approve`)
      .set(await as(PREFEITO))
      .expect(201);
    const auth = await as(CONTRATOS);
    await http()
      .post(`/v1/contracts/${id}/items`)
      .set(auth)
      .send({ description: 'Novo', unit: 'un', quantity: '1', unitPrice: '1' })
      .expect(409);
    const qty = await http()
      .patch(`/v1/contract-items/${itemId}`)
      .set(auth)
      .send({ quantity: '20', reason: 'aumento sem aditivo' })
      .expect(409);
    expect(qty.body.fields).toEqual(['quantity']);
    await http()
      .patch(`/v1/contract-items/${itemId}`)
      .set(auth)
      .send({ specification: 'Gramatura 75 g/m²' })
      .expect(422);
    await http()
      .patch(`/v1/contract-items/${itemId}`)
      .set(auth)
      .send({ specification: 'Gramatura 75 g/m²', reason: 'complemento da especificação' })
      .expect(200);
    await http()
      .post(`/v1/contract-items/${itemId}/remove`)
      .set(auth)
      .send({ reason: 'tentativa de excluir item aprovado' })
      .expect(409);
  });
});

describe('listagem, filtros e exportação', () => {
  beforeAll(async () => {
    await create({
      number: `${MARK}-101/2025`,
      year: 2025,
      managingUnitId: ids.semed,
      procurementOrigin: 'dispensa',
      biddingModality: null,
      categoryId: ids.ti,
      startsOn: '2025-01-01',
      endsOn: '2025-06-30',
      globalValue: '200.00',
    });
    await create({
      number: `${MARK}-102/2026`,
      startsOn: '2026-07-01',
      endsOn: '2026-12-31',
      globalValue: '90000.00',
    });
  });

  const list = async (query: string, email = CONTRATOS) =>
    (
      await http()
        .get(`/v1/contracts?busca=${MARK}&${query}`)
        .set(await as(email))
        .expect(200)
    ).body;
  const numbers = (body: { items: { number: string }[] }) => body.items.map((c) => c.number).sort();

  it('combina exercício, unidade (com subunidades), origem, modalidade e categoria', async () => {
    expect(numbers(await list('exercicio=2025'))).toEqual([`${MARK}-101/2025`]);
    const semad = await list(`secretaria=${ids.semad}`);
    expect(
      semad.items.every((c: { secretariat: { id: string } }) => c.secretariat.id === ids.semad),
    ).toBe(true);
    expect(numbers(await list(`unidade=${ids.semed}`))).toEqual([`${MARK}-101/2025`]);
    expect(numbers(await list('origem=dispensa'))).toEqual([`${MARK}-101/2025`]);
    expect((await list('modalidade=pregao')).items).not.toContainEqual(
      expect.objectContaining({ number: `${MARK}-101/2025` }),
    );
    expect(numbers(await list(`categoria=${ids.ti}&exercicio=2025`))).toEqual([`${MARK}-101/2025`]);
  });

  it('filtra por período de vigência e faixa de valor, ordena e pagina', async () => {
    expect(numbers(await list('vigenciaDe=2025-01-01&vigenciaAte=2025-12-31'))).toEqual([
      `${MARK}-101/2025`,
    ]);
    expect(numbers(await list('valorMin=50000'))).toEqual([`${MARK}-102/2026`]);
    const sorted = await list('ordem=valor&direcao=desc');
    expect(sorted.items[0].number).toBe(`${MARK}-102/2026`);
    const page = await list('ordem=numero&limit=2&offset=1');
    expect(page.items).toHaveLength(2);
    expect(page.total).toBeGreaterThanOrEqual(5);
  });

  it('busca pelo CNPJ do fornecedor', async () => {
    const doc = await one<{ document: string }>(
      `select document from contracts.suppliers where id = $1`,
      [ids.supplier],
    );
    const res = await http()
      .get(`/v1/contracts?busca=${doc.document}`)
      .set(await as(CONTRATOS))
      .expect(200);
    expect(
      res.body.items.every((c: { supplier: { id: string } }) => c.supplier.id === ids.supplier),
    ).toBe(true);
    expect(res.body.total).toBeGreaterThan(0);
  });

  it('contrato ativo com o fim no passado aparece como vencido', async () => {
    const id = await create({
      number: `${MARK}-103/2025`,
      startsOn: '2025-01-01',
      endsOn: '2025-03-31',
    });
    await http()
      .post(`/v1/contracts/${id}/approve`)
      .set(await as(PREFEITO))
      .expect(201);
    const expired = await list('situacao=expired');
    expect(numbers(expired)).toContain(`${MARK}-103/2025`);
    expect(
      expired.items.find((c: { number: string }) => c.number === `${MARK}-103/2025`).isExpired,
    ).toBe(true);
    expect(numbers(await list('situacao=active'))).not.toContain(`${MARK}-103/2025`);
  });

  it('sem permissão de valores, valores somem e filtro e ordenação por valor são ignorados', async () => {
    await owner.query(`
      delete from core.role_permissions rp using core.roles r, core.permissions p
      where rp.role_id = r.id and rp.permission_id = p.id
        and r.code = 'finance' and p.code = 'contracts:contract:value_read'`);
    try {
      const body = await list('valorMin=50000', FINANCEIRO);
      expect(body.showValues).toBe(false);
      expect(body.items.length).toBeGreaterThan(1);
      expect(body.items.every((c: { globalValue: unknown }) => c.globalValue === null)).toBe(true);
      const id = body.items[0].id;
      const c = await detail(id, FINANCEIRO);
      expect(c.values).toBeNull();
      expect(c.itemsTotal).toBeNull();
      expect(c.can.viewValues).toBe(false);
      await http()
        .get(`/v1/contracts/${id}/values`)
        .set(await as(FINANCEIRO))
        .expect(403);
    } finally {
      await owner.query(`
        insert into core.role_permissions (tenant_id, role_id, permission_id)
        select r.tenant_id, r.id, p.id from core.roles r, core.permissions p
        where r.code = 'finance' and p.code = 'contracts:contract:value_read'
        on conflict do nothing`);
    }
  });

  it('exporta CSV com os filtros, audita, e só quem pode', async () => {
    const res = await http()
      .get(`/v1/contracts/export?busca=${MARK}&exercicio=2025`)
      .set(await as(CONTROLE))
      .expect(200);
    expect(res.headers['content-type']).toContain('text/csv');
    const text = res.body instanceof Buffer ? res.body.toString('utf8') : String(res.text);
    const lines = text
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\r\n');
    expect(lines[0]).toContain('Número;Ano;Processo;Fornecedor');
    expect(lines[0]).toContain('Valor vigente');
    expect(lines.slice(1).every((l) => l.includes('/2025'))).toBe(true);
    const audit = await one<{ n: number }>(
      `select count(*)::int as n from core.audit_logs where action = 'contract.exported'`,
    );
    expect(audit.n).toBeGreaterThan(0);

    await http()
      .get('/v1/contracts/export')
      .set(await as(FISCAL))
      .expect(403);
  });
});

describe('catálogos de classificação', () => {
  it('o setor de contratos cria, recusa duplicado e inativa; fiscal não altera', async () => {
    const auth = await as(CONTRATOS);
    const created = await http()
      .post('/v1/contract-classifications/categorias')
      .set(auth)
      .send({ code: 'concessao', name: 'Concessão de uso' })
      .expect(201);
    await http()
      .post('/v1/contract-classifications/categorias')
      .set(auth)
      .send({ code: 'concessao', name: 'Repetida' })
      .expect(409);
    await http()
      .post('/v1/contract-classifications/caracteristicas')
      .set(await as(FISCAL))
      .send({ code: 'x_y', name: 'Qualquer' })
      .expect(403);
    await http()
      .patch(`/v1/contract-classifications/categorias/${created.body.id}`)
      .set(auth)
      .send({ active: false })
      .expect(200);
    const res = await http()
      .post('/v1/contracts')
      .set(auth)
      .send({ ...base(), number: `${MARK}-C/2026`, categoryId: created.body.id })
      .expect(422);
    expect(res.body.errors[0].field).toBe('categoryId');

    const list = await http().get('/v1/contract-classifications').set(auth).expect(200);
    expect(list.body.categories.length).toBeGreaterThanOrEqual(9);
    expect(list.body.characteristics).toHaveLength(7);
    const sul = await http()
      .get('/v1/contract-classifications')
      .set(await as(SUL_ADMIN))
      .expect(200);
    expect(sul.body.categories.map((c: { code: string }) => c.code)).not.toContain('concessao');
  });
});

describe('isolamento das rotas novas', () => {
  it('outro órgão recebe 404 em leitura e escrita do contrato, dos valores, da linha do tempo e dos itens', async () => {
    const id = await create({
      number: `${MARK}-ISO/2026`,
      items: [{ description: 'Item', unit: 'un', quantity: '1', unitPrice: '1' }],
    });
    const itemId = (await detail(id)).items[0].id;
    // O administrador do Sul ganha as permissões, para a recusa vir do isolamento.
    await owner.query(`
      insert into core.role_permissions (tenant_id, role_id, permission_id)
      select r.tenant_id, r.id, p.id from core.roles r
      join core.tenants t on t.id = r.tenant_id and t.slug = 'exemplo-sul'
      join core.permissions p on p.code in ('contracts:contract:update', 'contracts:item:manage',
        'contracts:contract:value_read', 'contracts:contract:export')
      where r.code = 'tenant_admin'
      on conflict do nothing`);
    const auth = await as(SUL_ADMIN);
    await http().get(`/v1/contracts/${id}`).set(auth).expect(404);
    await http().get(`/v1/contracts/${id}/values`).set(auth).expect(404);
    await http().get(`/v1/contracts/${id}/events`).set(auth).expect(404);
    await http()
      .patch(`/v1/contracts/${id}`)
      .set(auth)
      .send({ notes: 'intruso', version: 1 })
      .expect(404);
    await http()
      .post(`/v1/contracts/${id}/items`)
      .set(auth)
      .send({ description: 'Intruso', unit: 'un', quantity: '1', unitPrice: '1' })
      .expect(404);
    await http().patch(`/v1/contract-items/${itemId}`).set(auth).send({ notes: 'x' }).expect(404);
    const csv = await http().get(`/v1/contracts/export?busca=${MARK}`).set(auth).expect(200);
    const text = csv.body instanceof Buffer ? csv.body.toString('utf8') : String(csv.text);
    expect(
      text
        .replace(/^\uFEFF/, '')
        .trim()
        .split('\r\n'),
    ).toHaveLength(1);
    const sul = await http()
      .get(`/v1/contracts?busca=${MARK}`)
      .set(await as(SUL))
      .expect(200);
    expect(sul.body.total).toBe(0);
  });
});
