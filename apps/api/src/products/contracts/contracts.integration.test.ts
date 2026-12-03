import 'reflect-metadata';
import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { devSubject, fictitiousCnpj } from '@nexmind/database/seed';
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

const ISSUER = 'http://keycloak.test/realms/nexmind';
const AUDIENCE = 'api';

let db: TestDatabase;
let app: INestApplication;
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];
let owner: pg.Pool;

const http = () => request(app.getHttpServer());

async function as(email: string, tenant?: string) {
  const token = await new SignJWT({ email, typ: 'Bearer', azp: 'contratos-web' })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setSubject(devSubject(email))
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);
  const h: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (tenant) h['X-Tenant'] = tenant;
  return h;
}

const CONTRATOS = 'contratos@norte.exemplo.invalid';
const PREFEITO = 'prefeito@norte.exemplo.invalid';
const ADMIN = 'admin@norte.exemplo.invalid';
const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';
const SETORIAL = 'fiscal.setorial@norte.exemplo.invalid';
const FINANCEIRO = 'financeiro@norte.exemplo.invalid';
const SUL = 'gestor@sul.exemplo.invalid';

async function one<T>(query: string, params: unknown[] = []): Promise<T> {
  const { rows } = await owner.query(query, params);
  return rows[0] as T;
}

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
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await db?.stop();
});

describe('fornecedores', () => {
  it('lista os fornecedores do órgão para todos os perfis', async () => {
    const res = await http()
      .get('/v1/suppliers')
      .set(await as(FINANCEIRO))
      .expect(200);
    expect(res.body.total).toBe(3);
    expect(res.body.items[0].document).toMatch(/^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/);
    const sul = await http()
      .get('/v1/suppliers')
      .set(await as(SUL))
      .expect(200);
    expect(sul.body.total).toBe(0);
  });

  it('área de contratos cadastra; documento inválido e duplicado são recusados', async () => {
    const auth = await as(CONTRATOS);
    const document = fictitiousCnpj('990001000099');
    const created = await http()
      .post('/v1/suppliers')
      .set(auth)
      .send({ personType: 'pj', document, name: '[FICTÍCIO] Papelaria Central Ltda.', uf: 'rr' })
      .expect(201);

    const dup = await http()
      .post('/v1/suppliers')
      .set(auth)
      .send({ personType: 'pj', document, name: 'Outro nome qualquer' })
      .expect(409);
    expect(dup.body.type).toBe('urn:nexmind:problem:conflict');

    const bad = await http()
      .post('/v1/suppliers')
      .set(auth)
      .send({ personType: 'pf', document: '529.982.247-24', name: 'Pessoa Física' })
      .expect(422);
    expect(bad.body.errors[0].field).toBe('document');

    await http()
      .patch(`/v1/suppliers/${created.body.id}`)
      .set(auth)
      .send({ status: 'inactive' })
      .expect(200);
    const detail = await http().get(`/v1/suppliers/${created.body.id}`).set(auth).expect(200);
    expect(detail.body.status).toBe('inactive');
    expect(detail.body.uf).toBe('RR');

    // outro órgão não enxerga nem pelo id
    await http()
      .get(`/v1/suppliers/${created.body.id}`)
      .set(await as(SUL))
      .expect(404);
  });

  it('CPF aparece mascarado para quem não edita fornecedores', async () => {
    await http()
      .post('/v1/suppliers')
      .set(await as(CONTRATOS))
      .send({ personType: 'pf', document: '529.982.247-25', name: '[FICTÍCIO] Pedro Autônomo' })
      .expect(201);
    const res = await http()
      .get('/v1/suppliers?busca=Pedro')
      .set(await as(FINANCEIRO))
      .expect(200);
    expect(res.body.items[0].document).toBe('***.982.247-**');
  });

  it('fiscal não cadastra fornecedor', async () => {
    await http()
      .post('/v1/suppliers')
      .set(await as(FISCAL))
      .send({ personType: 'pj', document: fictitiousCnpj('990001000098'), name: 'Qualquer' })
      .expect(403);
  });
});

describe('contratos: alcance de leitura', () => {
  it('administrador vê todos; outro órgão não vê nenhum', async () => {
    const res = await http()
      .get('/v1/contracts')
      .set(await as(ADMIN))
      .expect(200);
    expect(res.body.scope).toBe('all');
    expect(res.body.total).toBe(4);
    const sul = await http()
      .get('/v1/contracts')
      .set(await as(SUL))
      .expect(200);
    expect(sul.body.total).toBe(0);
  });

  it('fiscal vê só os contratos em que está designado', async () => {
    const res = await http()
      .get('/v1/contracts')
      .set(await as(FISCAL))
      .expect(200);
    expect(res.body.scope).toBe('assigned');
    expect(res.body.items.map((c: { number: string }) => c.number)).toEqual(['014/2026']);

    const all = await http()
      .get('/v1/contracts')
      .set(await as(ADMIN))
      .expect(200);
    const other = all.body.items.find((c: { number: string }) => c.number === '001/2026');
    await http()
      .get(`/v1/contracts/${other.id}`)
      .set(await as(FISCAL))
      .expect(404);
  });

  it('filtra os vigentes que vencem em até N dias', async () => {
    const res = await http()
      .get('/v1/contracts?vencendo=90')
      .set(await as(ADMIN))
      .expect(200);
    expect(res.body.items.map((c: { number: string }) => c.number)).toEqual(['001/2026']);
    expect(res.body.items[0].daysToEnd).toBeGreaterThan(0);
  });
});

describe('painel, minha área e busca', () => {
  it('indicadores contratuais vêm do banco, no alcance do perfil', async () => {
    const res = await http()
      .get('/v1/dashboard/summary')
      .set(await as(ADMIN))
      .expect(200);
    const byKey = Object.fromEntries(res.body.contracts.map((i: { key: string }) => [i.key, i]));
    expect(byKey['contracts.active']).toMatchObject({ status: 'available', value: 2 });
    expect(byKey['contracts.closed']).toMatchObject({ status: 'available', value: 1 });
    expect(byKey['contracts.expiring']).toMatchObject({ status: 'available', value: 1 });
    expect(byKey['finance.global']).toMatchObject({
      status: 'available',
      value: 1690000,
      format: 'currency',
    });
    // o que depende de módulos futuros continua sem número
    expect(byKey['finance.paid'].status).toBe('unavailable');
    expect(byKey['finance.paid']).not.toHaveProperty('value');

    const fiscal = await http()
      .get('/v1/dashboard/summary')
      .set(await as(FISCAL))
      .expect(200);
    const active = fiscal.body.contracts.find((i: { key: string }) => i.key === 'contracts.active');
    expect(active.value).toBe(1);
  });

  it('alertas de vencimento e de contrato sem gestor', async () => {
    const res = await http()
      .get('/v1/dashboard/alerts')
      .set(await as(ADMIN))
      .expect(200);
    const keys = res.body.items.map((i: { key: string }) => i.key);
    expect(keys).toContain('contracts.expiring');
    expect(keys).toContain('contracts.no_manager');
    expect(res.body.unavailable).not.toContain('Contratos próximos do vencimento');
    // só quem aprova recebe o aviso de rascunhos
    expect(keys).not.toContain('contracts.drafts');
    const prefeito = await http()
      .get('/v1/dashboard/alerts')
      .set(await as(PREFEITO))
      .expect(200);
    expect(prefeito.body.items.map((i: { key: string }) => i.key)).toContain('contracts.drafts');
  });

  it('minha área lista os contratos em que o servidor está designado', async () => {
    const res = await http()
      .get('/v1/me/dashboard')
      .set(await as(FISCAL))
      .expect(200);
    expect(res.body.assignments.map((a: { number: string }) => a.number)).toEqual(['014/2026']);
    expect(res.body.assignments[0].roleLabel).toBe('Fiscal técnico');
    expect(res.body.unavailable.map((u: { key: string }) => u.key)).not.toContain('contracts');
  });

  it('a busca global encontra contratos e fornecedores no alcance do perfil', async () => {
    const res = await http()
      .get('/v1/search?q=FICT')
      .set(await as(ADMIN))
      .expect(200);
    const types = res.body.groups.map((g: { type: string }) => g.type);
    expect(types).toEqual(expect.arrayContaining(['contratos', 'fornecedores']));
    const unavailable = res.body.unavailable.map((u: { type: string }) => u.type);
    expect(unavailable).not.toContain('contratos');

    const fiscal = await http()
      .get('/v1/search?q=FICT')
      .set(await as(FISCAL))
      .expect(200);
    const contratos = fiscal.body.groups.find((g: { type: string }) => g.type === 'contratos');
    expect(contratos.items.map((i: { title: string }) => i.title)).toEqual([
      expect.stringContaining('014/2026'),
    ]);
  });
});

describe('contratos: ciclo de vida', () => {
  let contractId = '';
  let supplierId = '';
  let organizationId = '';
  let categoryId = '';
  let version = 0;

  beforeAll(async () => {
    const s = await one<{ id: string }>(
      `select id from contracts.suppliers where name like '%Limpa Bem%'`,
    );
    supplierId = s.id;
    const o = await one<{ id: string }>(
      `select o.id from core.organizations o join core.tenants t on t.id = o.tenant_id
       where t.slug = 'exemplo-norte' and o.is_primary`,
    );
    organizationId = o.id;
    const c = await one<{ id: string }>(
      `select c.id from contracts.contract_categories c join core.tenants t on t.id = c.tenant_id
       where t.slug = 'exemplo-norte' and c.code = 'servico_continuo'`,
    );
    categoryId = c.id;
  });

  it('registra rascunho com itens e audita', async () => {
    const res = await http()
      .post('/v1/contracts')
      .set(await as(CONTRATOS))
      .send({
        organizationId,
        supplierId,
        number: '050/2026',
        object: '[FICTÍCIO] Limpeza das escolas da rede municipal',
        categoryId,
        procurementOrigin: 'licitacao',
        biddingModality: 'pregao',
        startsOn: '2026-12-10',
        endsOn: '2027-12-09',
        globalValue: '120000.00',
        items: [
          { description: 'Posto de limpeza', unit: 'posto/mês', quantity: '24', unitPrice: '5000' },
        ],
      })
      .expect(201);
    contractId = res.body.id;

    const detail = await http()
      .get(`/v1/contracts/${contractId}`)
      .set(await as(CONTRATOS))
      .expect(200);
    expect(detail.body.status).toBe('draft');
    expect(detail.body.itemsTotal).toBe('120000.00');
    expect(detail.body.can).toMatchObject({ edit: true, approve: false, designate: true });
    expect(detail.body.year).toBe(2026);
    expect(detail.body.items[0]).toMatchObject({
      total: '120000.00',
      remainingQuantity: '24.0000',
    });

    const audit = await one<{ n: number }>(
      `select count(*)::int as n from core.audit_logs where action = 'contract.created' and entity_id = $1`,
      [contractId],
    );
    expect(audit.n).toBe(1);
  });

  it('número repetido na mesma entidade é recusado; vigência invertida é 422', async () => {
    const auth = await as(CONTRATOS);
    const base = {
      organizationId,
      supplierId,
      object: '[FICTÍCIO] Objeto qualquer de teste',
      categoryId,
      procurementOrigin: 'dispensa',
      globalValue: '10.00',
    };
    await http()
      .post('/v1/contracts')
      .set(auth)
      .send({ ...base, number: '050/2026', startsOn: '2026-01-01', endsOn: '2026-02-01' })
      .expect(409);
    const bad = await http()
      .post('/v1/contracts')
      .set(auth)
      .send({ ...base, number: '051/2026', startsOn: '2026-03-01', endsOn: '2026-02-01' })
      .expect(422);
    expect(bad.body.errors[0].field).toBe('endsOn');
  });

  it('só a autoridade aprova; depois disso partes e valor ficam travados', async () => {
    await http()
      .post(`/v1/contracts/${contractId}/approve`)
      .set(await as(CONTRATOS))
      .expect(403);
    const ok = await http()
      .post(`/v1/contracts/${contractId}/approve`)
      .set(await as(PREFEITO))
      .expect(201);
    expect(ok.body.status).toBe('active');

    const auth = await as(CONTRATOS);
    version = (await http().get(`/v1/contracts/${contractId}`).set(auth).expect(200)).body.version;
    const locked = await http()
      .patch(`/v1/contracts/${contractId}`)
      .set(auth)
      .send({ globalValue: '1.00', reason: 'ajuste de valor sem aditivo', version })
      .expect(409);
    expect(locked.body.fields).toEqual(['globalValue']);
    await http()
      .patch(`/v1/contracts/${contractId}`)
      .set(auth)
      .send({ notes: 'Observação nova', version })
      .expect(422);
    const saved = await http()
      .patch(`/v1/contracts/${contractId}`)
      .set(auth)
      .send({
        notes: 'Observação nova',
        processNumber: 'PROC-50',
        reason: 'registro do processo',
        version,
      })
      .expect(200);
    expect(saved.body.version).toBe(version + 1);
    version = saved.body.version;
  });

  it('suspende e retoma com motivo; ação inválida na situação é 409', async () => {
    const auth = await as(CONTRATOS);
    await http()
      .post(`/v1/contracts/${contractId}/status`)
      .set(auth)
      .send({ action: 'resume', reason: 'retomada sem suspensão' })
      .expect(409);
    await http()
      .post(`/v1/contracts/${contractId}/status`)
      .set(auth)
      .send({ action: 'suspend', reason: 'ordem de paralisação da secretaria' })
      .expect(201);
    await http()
      .post(`/v1/contracts/${contractId}/status`)
      .set(auth)
      .send({ action: 'resume', reason: 'fim da paralisação determinada' })
      .expect(201);
  });

  it('designação libera o contrato ao fiscal, avisa e pode ser revogada', async () => {
    const auth = await as(CONTRATOS);
    const members = await http().get('/v1/designations/members').set(auth).expect(200);
    const setorial = members.body.items.find((m: { name: string }) => m.name.includes('Setorial'));
    expect(setorial).toBeDefined();

    await http()
      .get(`/v1/contracts/${contractId}`)
      .set(await as(SETORIAL))
      .expect(404);

    const d = await http()
      .post(`/v1/contracts/${contractId}/designations`)
      .set(auth)
      .send({
        membershipId: setorial.membershipId,
        role: 'sector_inspector',
        actNumber: 'Portaria 200/2026',
        startsOn: '2026-01-01',
        reason: 'designação para acompanhar as escolas',
      })
      .expect(201);

    const seen = await http()
      .get(`/v1/contracts/${contractId}`)
      .set(await as(SETORIAL))
      .expect(200);
    expect(seen.body.designations).toHaveLength(1);
    const notes = await http()
      .get('/v1/notifications')
      .set(await as(SETORIAL))
      .expect(200);
    expect(notes.body.items[0].title).toContain('050/2026');
    expect(notes.body.items[0].href).toBe(`/contratos/${contractId}`);

    // a mesma designação ativa não se repete
    await http()
      .post(`/v1/contracts/${contractId}/designations`)
      .set(auth)
      .send({
        membershipId: setorial.membershipId,
        role: 'sector_inspector',
        startsOn: '2026-01-01',
        reason: 'designação repetida por engano',
      })
      .expect(409);

    await http()
      .post(`/v1/designations/${d.body.id}/revoke`)
      .set(auth)
      .send({ reason: 'substituição do fiscal setorial' })
      .expect(201);
    await http()
      .get(`/v1/contracts/${contractId}`)
      .set(await as(SETORIAL))
      .expect(404);
  });

  it('financeiro não vê designações', async () => {
    const res = await http()
      .get(`/v1/contracts/${contractId}`)
      .set(await as(FINANCEIRO))
      .expect(200);
    expect(res.body.designations).toBeNull();
    await http()
      .get('/v1/designations')
      .set(await as(FINANCEIRO))
      .expect(403);
  });

  it('rescisão encerra o contrato para novas alterações', async () => {
    const auth = await as(CONTRATOS);
    const res = await http()
      .post(`/v1/contracts/${contractId}/cancel`)
      .set(auth)
      .send({ reason: 'rescisão por inexecução parcial' })
      .expect(201);
    expect(res.body.status).toBe('terminated');
    const current = (await http().get(`/v1/contracts/${contractId}`).set(auth).expect(200)).body;
    const late = await http()
      .patch(`/v1/contracts/${contractId}`)
      .set(auth)
      .send({
        notes: 'tarde demais',
        reason: 'tentativa depois da rescisão',
        version: current.version,
      })
      .expect(409);
    expect(late.body.type).toBe('urn:nexmind:problem:invalid-state');
    const actions = await owner.query<{ action: string }>(
      `select action from core.audit_logs where entity_id = $1 order by sequence`,
      [contractId],
    );
    expect(actions.rows.map((r) => r.action)).toEqual([
      'contract.created',
      'contract.approved',
      'contract.updated',
      'contract.suspended',
      'contract.resumed',
      'contract.terminated',
    ]);
  });

  it('quem registrou não aprova o mesmo contrato (segregação de funções)', async () => {
    // Dá à autoridade, só neste teste, a permissão de registrar contratos.
    await owner.query(`
      insert into core.role_permissions (tenant_id, role_id, permission_id)
      select r.tenant_id, r.id, p.id from core.roles r, core.permissions p
      join core.tenants t on true
      where r.code = 'competent_authority' and p.code = 'contracts:contract:create'
        and t.id = r.tenant_id and t.slug = 'exemplo-norte'`);
    try {
      const auth = await as(PREFEITO);
      const res = await http()
        .post('/v1/contracts')
        .set(auth)
        .send({
          organizationId,
          supplierId,
          number: '060/2026',
          object: '[FICTÍCIO] Contrato para testar a segregação',
          categoryId,
          procurementOrigin: 'dispensa',
          startsOn: '2026-12-10',
          endsOn: '2027-01-10',
          globalValue: '500.00',
        })
        .expect(201);
      const denied = await http()
        .post(`/v1/contracts/${res.body.id}/approve`)
        .set(auth)
        .expect(403);
      expect(denied.body.type).toBe('urn:nexmind:problem:segregation-of-duties');
    } finally {
      await owner.query(`
        delete from core.role_permissions rp using core.roles r, core.permissions p
        where rp.role_id = r.id and rp.permission_id = p.id
          and r.code = 'competent_authority' and p.code = 'contracts:contract:create'`);
    }
  });
});
