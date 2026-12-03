import 'reflect-metadata';
import { Readable } from 'node:stream';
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
import { OBJECT_STORAGE, type ObjectStorage } from '../../core/files/object-storage';
import { DatabaseModule } from '../../infra/database/database.module';
import { ContractsModule } from './contracts.module';

const ISSUER = 'http://keycloak.test/realms/nexmind';
const AUDIENCE = 'api';

/** Bucket em memória. */
class MemoryStorage implements ObjectStorage {
  readonly bucket = 'teste';
  readonly objects = new Map<string, Buffer>();
  async put(key: string, body: Buffer) {
    this.objects.set(key, body);
  }
  async get(key: string) {
    return Readable.from(this.objects.get(key)!);
  }
}

let db: TestDatabase;
let app: INestApplication;
let owner: pg.Pool;
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];
const storage = new MemoryStorage();

async function auth(email: string) {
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
const http = () => request(app.getHttpServer());
const get = async (email: string, url: string) =>
  http()
    .get(url)
    .set(await auth(email));
/** Fase 04, entrega 5: painel com dados reais e isolamento entre órgãos nas rotas da fase. */
const CONTRATOS = 'contratos@norte.exemplo.invalid';
const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';
const SUL = 'admin@sul.exemplo.invalid';

let contractId = '';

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
    DATA_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64'),
  });
  const pair = await generateKeyPair('RS256');
  privateKey = pair.privateKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  const moduleRef = await Test.createTestingModule({
    imports: [ConfigModule, DatabaseModule, CoreModule, ContractsModule],
  })
    .overrideProvider(JWKS_RESOLVER)
    .useValue(createLocalJWKSet({ keys: [jwk] }))
    .overrideProvider(OBJECT_STORAGE)
    .useValue(storage)
    .compile();
  app = moduleRef.createNestApplication();
  app.enableVersioning({ type: VersioningType.URI });
  await app.init();
  owner = new pg.Pool({ connectionString: db.superuserUrl, max: 1 });
  contractId = (
    await one<{ id: string }>(
      `select c.id from contracts.contracts c join core.tenants t on t.id = c.tenant_id
       where t.slug = 'exemplo-norte' and c.number = '014/2026'`,
    )
  ).id;
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await db?.stop();
});

const NORTE = `(select id from core.tenants where slug = 'exemplo-norte')`;

describe('painel com dados reais', () => {
  it('soma valores no banco e entrega texto decimal exato', async () => {
    const summary = (await get(CONTRATOS, '/v1/dashboard/summary')).body;
    const updated = summary.contracts.find((i: { key: string }) => i.key === 'finance.updated');
    const global = summary.contracts.find((i: { key: string }) => i.key === 'finance.global');
    const expected = await one<{ original: string; current: string }>(
      `select coalesce(sum(cv.original_value), 0)::text as original,
              coalesce(sum(cv.current_value), 0)::text as current
       from contracts.contracts c join contracts.contract_values cv on cv.contract_id = c.id
       where c.tenant_id = ${NORTE} and c.deleted_at is null and c.status in ('active', 'suspended')`,
    );
    expect(updated).toMatchObject({
      status: 'available',
      format: 'currency',
      amount: expected.current,
    });
    expect(global).toMatchObject({ status: 'available', amount: expected.original });
  });

  it('distribui por secretaria e situação e mostra a evolução de 18 meses', async () => {
    const o = (await get(CONTRATOS, '/v1/contract-overview')).body;
    expect(['all', 'scoped']).toContain(o.scope);
    expect(o.showValues).toBe(true);
    const total = await one<{ n: number }>(
      `select count(*)::int as n from contracts.contracts
       where tenant_id = ${NORTE} and deleted_at is null and status in ('active', 'suspended')`,
    );
    expect(o.bySecretariat.reduce((t: number, g: { count: number }) => t + g.count, 0)).toBe(
      total.n,
    );
    for (const g of o.bySecretariat) expect(g.currentValue).toMatch(/^-?\d+\.\d{2}$/);
    expect(o.bySecretariat.map((g: { name: string }) => g.name).join(' ')).toMatch(/Secretaria/);
    const statuses = o.byStatus.map((s: { status: string }) => s.status);
    expect(statuses).toContain('active');
    expect(statuses).toContain('closed');
    expect(o.monthly).toHaveLength(18);
    expect(o.monthly[11].month).toBe(new Date().toISOString().slice(0, 7));
    const started = o.monthly.reduce((t: number, m: { started: number }) => t + m.started, 0);
    expect(started).toBeGreaterThan(0);
  });

  it('o fiscal vê só os contratos em que está designado', async () => {
    const o = (await get(FISCAL, '/v1/contract-overview')).body;
    expect(o.scope).toBe('assigned');
    const n = o.byStatus.reduce((t: number, s: { count: number }) => t + s.count, 0);
    const expected = await one<{ n: number }>(
      `select count(distinct d.contract_id)::int as n
       from contracts.contract_designations d
       join core.memberships m on m.id = d.membership_id
       join core.users u on u.id = m.user_id
       where u.email = $1 and d.revoked_at is null and d.starts_on <= current_date
         and (d.ends_on is null or d.ends_on >= current_date)`,
      [FISCAL],
    );
    expect(n).toBe(expected.n);
  });

  it('sem permissão de valores, só contagens; indicadores de valor ficam indisponíveis', async () => {
    await owner.query(
      `delete from core.role_permissions rp using core.roles r, core.permissions p
       where rp.role_id = r.id and rp.permission_id = p.id and p.code = 'contracts:contract:value_read'
         and r.tenant_id = ${NORTE}
         and r.id in (select ur.role_id from core.user_roles ur
                      join core.memberships m on m.id = ur.membership_id
                      join core.users u on u.id = m.user_id where u.email = $1)`,
      [FISCAL],
    );
    const o = (await get(FISCAL, '/v1/contract-overview')).body;
    expect(o.showValues).toBe(false);
    for (const g of [...o.bySecretariat, ...o.byStatus]) expect(g.currentValue).toBeNull();
    for (const m of o.monthly) expect(m.startedValue).toBeNull();
    const summary = (await get(FISCAL, '/v1/dashboard/summary')).body;
    const updated = summary.contracts.find((i: { key: string }) => i.key === 'finance.updated');
    expect(updated).toMatchObject({
      status: 'unavailable',
      reason: 'Seu perfil não consulta valores.',
    });
  });
});

describe('isolamento entre órgãos nas rotas da fase 04', () => {
  it('o painel do outro órgão não conta nada daqui', async () => {
    // O administrador do outro órgão passa a ler contratos lá: ainda assim só vê os de lá.
    await owner.query(`
      insert into core.role_permissions (tenant_id, role_id, permission_id)
      select r.tenant_id, r.id, p.id
      from core.roles r join core.tenants t on t.id = r.tenant_id
      cross join core.permissions p
      where t.slug = 'exemplo-sul' and r.code = 'tenant_admin'
        and p.code in ('contracts:contract:read', 'contracts:contract:value_read',
                       'contracts:contract:export', 'contracts:document:read')
      on conflict do nothing`);
    const o = (await get(SUL, '/v1/contract-overview')).body;
    const mine = await one<{ n: number }>(
      `select count(*)::int as n from contracts.contracts c join core.tenants t on t.id = c.tenant_id
       where t.slug = 'exemplo-sul' and c.deleted_at is null`,
    );
    expect(o.byStatus.reduce((t: number, s: { count: number }) => t + s.count, 0)).toBe(mine.n);
    const norteUnits = await owner.query<{ id: string }>(
      `select id from core.organizational_units where tenant_id = ${NORTE}`,
    );
    const ids = new Set(norteUnits.rows.map((r) => r.id));
    for (const g of o.bySecretariat) expect(ids.has(g.id)).toBe(false);
  });

  it('listagem, exportação, valores, linha do tempo, itens e documentos de outro órgão: 404 ou vazio', async () => {
    const list = (await get(SUL, '/v1/contracts?busca=014%2F2026')).body;
    expect(list.items.every((c: { id: string }) => c.id !== contractId)).toBe(true);
    const csv = await get(SUL, '/v1/contracts/export?busca=014%2F2026');
    expect(csv.status).toBe(200);
    expect(csv.text).not.toContain('014/2026');
    for (const path of [
      `/v1/contracts/${contractId}`,
      `/v1/contracts/${contractId}/values`,
      `/v1/contracts/${contractId}/events`,
      `/v1/contracts/${contractId}/documents`,
    ]) {
      expect((await get(SUL, path)).status, path).toBe(404);
    }
  });
});
