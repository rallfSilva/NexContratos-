import 'reflect-metadata';
import { type INestApplication, RequestMethod, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { devSubject } from '@nexmind/database/seed';
import { startTestDatabase, type TestDatabase } from '@nexmind/database/testing';
import { uuidv7 } from '@nexmind/shared';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IS_PORTAL, IS_PUBLIC } from '../../../common/policy/access-policy.decorators';
import { ConfigModule } from '../../../config/config.module';
import { JWKS_RESOLVER } from '../../../core/auth/jwt-verifier.service';
import { CoreModule } from '../../../core/core.module';
import {
  IDENTITY_PROVISIONER,
  type IdentityProvisioner,
} from '../../../core/identity-provider/identity-provisioner';
import { DatabaseModule } from '../../../infra/database/database.module';
import { ContractsModule } from '../contracts.module';

/**
 * Fase 13, entrega 1: identidade externa, concessões e isolamento do Portal do Contratado.
 * Cenário: dois órgãos; um fornecedor com dois contratos no órgão norte, outro fornecedor no mesmo
 * órgão e um contrato no órgão sul, onde a mesma pessoa também tem conta.
 */

const ISSUER = 'http://keycloak.test/realms/nexmind';
const AUDIENCE = 'api';
const PORTAL_CLIENT = 'portal-contratado';
const EXTERNAL_SUB = 'b6a6d1e2-0000-4000-8000-00000000e001';
const EXTERNAL_EMAIL = 'representante@empresa-um.exemplo.invalid';

/** Keycloak de mentira: registra contas, papéis, ativações e sessões encerradas. */
class FakeProvisioner implements IdentityProvisioner {
  configured = true;
  readonly accounts = new Map<string, string>();
  readonly roles = new Map<string, string[]>();
  readonly activations: { subject: string; target: string | undefined }[] = [];
  readonly endedSessions: string[] = [];
  async findByEmail(email: string) {
    return this.accounts.get(email) ?? null;
  }
  async create(input: { email: string }) {
    const sub = input.email === EXTERNAL_EMAIL ? EXTERNAL_SUB : uuidv7();
    this.accounts.set(input.email, sub);
    return sub;
  }
  async sendActivation(subject: string, target?: 'tenant' | 'platform' | 'portal') {
    this.activations.push({ subject, target });
  }
  async addRealmRoles(subject: string, roles: string[]) {
    this.roles.set(subject, [...(this.roles.get(subject) ?? []), ...roles]);
  }
  async endSessions(subject: string) {
    this.endedSessions.push(subject);
  }
}

let db: TestDatabase;
let app: INestApplication;
let owner: pg.Pool;
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];
const idp = new FakeProvisioner();

async function token(opts: {
  sub: string;
  email: string;
  azp?: string;
  amr?: string[];
}): Promise<string> {
  return new SignJWT({
    email: opts.email,
    email_verified: true,
    typ: 'Bearer',
    azp: opts.azp ?? 'contratos-web',
    amr: opts.amr ?? ['pwd'],
  })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setSubject(opts.sub)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);
}

const internal = async (email: string) => ({
  Authorization: `Bearer ${await token({ sub: devSubject(email), email })}`,
  'X-Tenant': 'exemplo-norte',
});
const external = async (opts: { amr?: string[]; tenant?: string } = {}) => {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${await token({
      sub: EXTERNAL_SUB,
      email: EXTERNAL_EMAIL,
      azp: PORTAL_CLIENT,
      amr: opts.amr ?? ['pwd', 'otp'],
    })}`,
  };
  if (opts.tenant) headers['X-Tenant'] = opts.tenant;
  return headers;
};

const http = () => request(app.getHttpServer());
const CONTRATOS = 'contratos@norte.exemplo.invalid';
const CONSULTA = 'consulta@norte.exemplo.invalid';

async function one<T>(query: string, params: unknown[] = []): Promise<T> {
  const { rows } = await owner.query(query, params);
  return rows[0] as T;
}

/** Ids do cenário, montados no beforeAll. */
const ids = {
  norte: '',
  sul: '',
  supplierOne: '',
  supplierTwo: '',
  contractA: '',
  contractB: '',
  contractC: '',
  contractSul: '',
  contactOne: '',
  contactTwo: '',
  contactNoEmail: '',
  accountId: '',
  grantA: '',
};

/** Rotas declaradas pelos controladores (para os testes que percorrem todas). */
interface RouteInfo {
  method: string;
  path: string;
  portal: boolean;
  public: boolean;
}
function routesOf(modules: unknown[]): RouteInfo[] {
  const out: RouteInfo[] = [];
  for (const mod of modules) {
    const controllers = (Reflect.getMetadata('controllers', mod as object) ?? []) as (new (
      ...args: never[]
    ) => unknown)[];
    for (const ctrl of controllers) {
      const base = String(Reflect.getMetadata('path', ctrl) ?? '');
      const version = Reflect.getMetadata('__version__', ctrl) as string | undefined;
      const proto = ctrl.prototype as Record<string, unknown>;
      for (const name of Object.getOwnPropertyNames(proto)) {
        const handler = proto[name];
        if (name === 'constructor' || typeof handler !== 'function') continue;
        const sub = Reflect.getMetadata('path', handler) as string | undefined;
        const method = Reflect.getMetadata('method', handler) as RequestMethod | undefined;
        if (sub === undefined || method === undefined) continue;
        const meta = (key: string) =>
          Boolean(Reflect.getMetadata(key, handler) ?? Reflect.getMetadata(key, ctrl));
        const path = ['', version ? `v${version}` : '', base, sub]
          .map((p) => p.replace(/^\/+|\/+$/g, ''))
          .filter(Boolean)
          .join('/');
        out.push({
          method: RequestMethod[method].toLowerCase(),
          path: `/${path}`,
          portal: meta(IS_PORTAL),
          public: meta(IS_PUBLIC),
        });
      }
    }
  }
  return out;
}
const fill = (path: string, id: string) => path.replace(/:[A-Za-z]+/g, id);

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
    PORTAL_ENABLED: 'true',
    PORTAL_MFA_REQUIRED: 'true',
    PORTAL_CLIENT_ID: PORTAL_CLIENT,
  });
  const pair = await generateKeyPair('RS256');
  privateKey = pair.privateKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  const moduleRef = await Test.createTestingModule({
    imports: [ConfigModule, DatabaseModule, CoreModule, ContractsModule],
  })
    .overrideProvider(JWKS_RESOLVER)
    .useValue(createLocalJWKSet({ keys: [jwk] }))
    .overrideProvider(IDENTITY_PROVISIONER)
    .useValue(idp)
    .compile();
  app = moduleRef.createNestApplication();
  app.enableVersioning({ type: VersioningType.URI });
  await app.init();
  owner = new pg.Pool({ connectionString: db.superuserUrl, max: 1 });

  ids.norte = (
    await one<{ id: string }>(`select id from core.tenants where slug = 'exemplo-norte'`)
  ).id;
  ids.sul = (
    await one<{ id: string }>(`select id from core.tenants where slug = 'exemplo-sul'`)
  ).id;
  // Contrato vigente do fornecedor um, mais um segundo contrato dele (cópia, só para o teste).
  const first = await one<{ id: string; supplier_id: string }>(
    `select id, supplier_id from contracts.contracts
     where tenant_id = $1 and status = 'active' and deleted_at is null and ends_on >= current_date
     order by number limit 1`,
    [ids.norte],
  );
  ids.supplierOne = first.supplier_id;
  ids.contractA = first.id;
  const clone = await owner.connect();
  try {
    await clone.query('set session_replication_role = replica');
    ids.contractB = (
      await clone.query<{ id: string }>(
        `insert into contracts.contracts
         select (jsonb_populate_record(null::contracts.contracts,
           to_jsonb(c) || jsonb_build_object('id', uuidv7(), 'number', 'PORTAL-B/2026'))).*
         from contracts.contracts c where c.id = $1
         returning id`,
        [ids.contractA],
      )
    ).rows[0]!.id;
  } finally {
    await clone.query('set session_replication_role = origin');
    clone.release();
  }
  const other = await one<{ id: string; supplier_id: string }>(
    `select id, supplier_id from contracts.contracts
     where tenant_id = $1 and supplier_id <> $2 and deleted_at is null and status = 'active'
     order by number limit 1`,
    [ids.norte, ids.supplierOne],
  );
  ids.contractC = other.id;
  ids.supplierTwo = other.supplier_id;
  // Órgão sul: o mesmo fornecedor (cópia do cadastro) com um contrato lá.
  const sulClone = await owner.connect();
  try {
    await sulClone.query('set session_replication_role = replica');
    const sulOrg = (
      await sulClone.query<{ id: string }>(
        'select id from core.organizations where tenant_id = $1 order by created_at limit 1',
        [ids.sul],
      )
    ).rows[0]!.id;
    const sulSupplier = (
      await sulClone.query<{ id: string }>(
        `insert into contracts.suppliers
         select (jsonb_populate_record(null::contracts.suppliers,
           to_jsonb(s) || jsonb_build_object('id', uuidv7(), 'tenant_id', $2::uuid))).*
         from contracts.suppliers s where s.id = $1
         returning id`,
        [ids.supplierOne, ids.sul],
      )
    ).rows[0]!.id;
    ids.contractSul = (
      await sulClone.query<{ id: string }>(
        `insert into contracts.contracts
         select (jsonb_populate_record(null::contracts.contracts,
           to_jsonb(c) || jsonb_build_object('id', uuidv7(), 'tenant_id', $2::uuid,
             'organization_id', $3::uuid, 'supplier_id', $4::uuid, 'managing_unit_id', null,
             'number', 'SUL-PORTAL/2026'))).*
         from contracts.contracts c where c.id = $1
         returning id`,
        [ids.contractA, ids.sul, sulOrg, sulSupplier],
      )
    ).rows[0]!.id;
  } finally {
    await sulClone.query('set session_replication_role = origin');
    sulClone.release();
  }
  const contact = async (tenant: string, supplier: string, email: string | null) =>
    (
      await one<{ id: string }>(
        `insert into contracts.supplier_contacts (tenant_id, supplier_id, kind, name, email)
         values ($1, $2, 'preposto', 'Pessoa Fictícia da Contratada', $3) returning id`,
        [tenant, supplier, email],
      )
    ).id;
  ids.contactOne = await contact(ids.norte, ids.supplierOne, EXTERNAL_EMAIL.toUpperCase());
  ids.contactTwo = await contact(ids.norte, ids.supplierTwo, 'outra@empresa-dois.exemplo.invalid');
  ids.contactNoEmail = await contact(ids.norte, ids.supplierOne, null);
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await db?.stop();
});

describe('gestão interna dos acessos', () => {
  it('quem só consulta não convida', async () => {
    const res = await http()
      .post('/v1/portal-accounts')
      .set(await internal(CONSULTA))
      .send({ contactId: ids.contactOne });
    expect(res.status).toBe(403);
  });

  it('contato sem e-mail não recebe convite', async () => {
    const res = await http()
      .post('/v1/portal-accounts')
      .set(await internal(CONTRATOS))
      .send({ contactId: ids.contactNoEmail });
    expect(res.status).toBe(422);
  });

  it('sem conta de serviço do Keycloak, recusa sem registrar nada', async () => {
    idp.configured = false;
    try {
      const res = await http()
        .post('/v1/portal-accounts')
        .set(await internal(CONTRATOS))
        .send({ contactId: ids.contactOne });
      expect(res.status).toBe(503);
      expect(res.body.detail).toMatch(/convite não pode ser enviado/);
      const n = await one<{ n: number }>(
        'select count(*)::int as n from contracts.portal_accounts where contact_id = $1',
        [ids.contactOne],
      );
      expect(n.n).toBe(0);
    } finally {
      idp.configured = true;
    }
  });

  it('convida o contato: conta criada no provedor com papel externo e MFA', async () => {
    const res = await http()
      .post('/v1/portal-accounts')
      .set(await internal(CONTRATOS))
      .send({ contactId: ids.contactOne });
    expect(res.status).toBe(201);
    expect(res.body.activationSent).toBe(true);
    expect(res.body.account).toMatchObject({
      status: 'invited',
      email: EXTERNAL_EMAIL,
      supplierId: ids.supplierOne,
      activeGrants: 0,
    });
    ids.accountId = res.body.account.id;
    expect(idp.roles.get(EXTERNAL_SUB)).toEqual(['external', 'mfa-required']);
    expect(idp.activations).toContainEqual({ subject: EXTERNAL_SUB, target: 'portal' });
    const audit = await one<{ n: number }>(
      `select count(*)::int as n from core.audit_logs
       where entity_id = $1 and action = 'portal_account.invited'`,
      [ids.accountId],
    );
    expect(audit.n).toBe(1);
  });

  it('o mesmo contato não ganha segunda conta', async () => {
    const res = await http()
      .post('/v1/portal-accounts')
      .set(await internal(CONTRATOS))
      .send({ contactId: ids.contactOne });
    expect(res.status).toBe(409);
  });

  it('e-mail de servidor do órgão não vira conta externa', async () => {
    const staff = await one<{ id: string }>(
      `insert into contracts.supplier_contacts (tenant_id, supplier_id, kind, name, email)
       values ($1, $2, 'preposto', 'Servidor Fictício', $3) returning id`,
      [ids.norte, ids.supplierTwo, CONSULTA],
    );
    idp.accounts.set(CONSULTA, devSubject(CONSULTA));
    const res = await http()
      .post('/v1/portal-accounts')
      .set(await internal(CONTRATOS))
      .send({ contactId: staff.id });
    expect(res.status).toBe(422);
  });

  it('concede o contrato A com perfil consulta; contrato de outro fornecedor é recusado', async () => {
    const ok = await http()
      .post(`/v1/contracts/${ids.contractA}/portal-grants`)
      .set(await internal(CONTRATOS))
      .send({
        accountId: ids.accountId,
        profile: 'consulta',
        reason: 'Preposto designado no contrato',
      });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({
      profile: 'consulta',
      state: 'vigente',
      contractId: ids.contractA,
    });
    ids.grantA = ok.body.id;

    const dup = await http()
      .post(`/v1/contracts/${ids.contractA}/portal-grants`)
      .set(await internal(CONTRATOS))
      .send({
        accountId: ids.accountId,
        profile: 'atuacao',
        reason: 'Preposto designado no contrato',
      });
    expect(dup.status).toBe(409);

    const wrong = await http()
      .post(`/v1/contracts/${ids.contractC}/portal-grants`)
      .set(await internal(CONTRATOS))
      .send({
        accountId: ids.accountId,
        profile: 'consulta',
        reason: 'Tentativa de outro fornecedor',
      });
    expect(wrong.status).toBe(422);
  });

  it('lista as concessões do contrato e o detalhe da conta', async () => {
    const list = await http()
      .get(`/v1/contracts/${ids.contractA}/portal-grants`)
      .set(await internal(CONTRATOS));
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(1);
    const detail = await http()
      .get(`/v1/portal-accounts/${ids.accountId}`)
      .set(await internal(CONTRATOS));
    expect(detail.status).toBe(200);
    expect(detail.body.grants).toHaveLength(1);
    expect(detail.body.activeGrants).toBe(1);
  });
});

describe('portal: entrada e contratos concedidos', () => {
  it('sem segundo fator, o portal recusa', async () => {
    const res = await http()
      .get('/v1/portal/me')
      .set(await external({ amr: ['pwd'] }));
    expect(res.status).toBe(403);
    expect(res.body.type).toMatch(/mfa-required/);
  });

  it('a pessoa vê as próprias contas', async () => {
    const res = await http()
      .get('/v1/portal/me')
      .set(await external());
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      email: EXTERNAL_EMAIL,
      accounts: [{ tenantSlug: 'exemplo-norte', status: 'invited' }],
    });
  });

  it('só o contrato concedido aparece, e o primeiro acesso ativa a conta', async () => {
    const res = await http()
      .get('/v1/portal/contracts')
      .set(await external());
    expect(res.status).toBe(200);
    expect(res.body.items.map((c: { id: string }) => c.id)).toEqual([ids.contractA]);
    expect(res.body.items[0]).not.toHaveProperty('value');
    const acc = await one<{ status: string; activated_at: Date | null }>(
      'select status, activated_at from contracts.portal_accounts where id = $1',
      [ids.accountId],
    );
    expect(acc.status).toBe('active');
    expect(acc.activated_at).not.toBeNull();
    const audit = await one<{ actor_type: string }>(
      `select actor_type from core.audit_logs
       where entity_id = $1 and action = 'portal_account.activated'`,
      [ids.accountId],
    );
    expect(audit.actor_type).toBe('external');
  });

  it('detalhe do concedido abre; os demais dão o mesmo 404 e ficam no log', async () => {
    const h = await external();
    const ok = await http().get(`/v1/portal/contracts/${ids.contractA}`).set(h);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({
      id: ids.contractA,
      profile: 'consulta',
      tenantName: expect.any(String),
    });
    for (const id of [ids.contractB, ids.contractC, ids.contractSul, uuidv7()]) {
      const res = await http().get(`/v1/portal/contracts/${id}`).set(h);
      expect(res.status, id).toBe(404);
    }
    const log = await one<{ n: number }>(
      `select count(*)::int as n from core.access_logs
       where portal_account_id = $1 and event = 'access_denied'
         and details->>'resource' = $2`,
      [ids.accountId, `contract:${ids.contractB}`],
    );
    expect(log.n).toBe(1);
  });

  it('registra a entrada no log de acesso', async () => {
    const res = await http()
      .post('/v1/portal/session')
      .set(await external())
      .send({});
    expect(res.status).toBe(204);
    const log = await one<{ n: number }>(
      `select count(*)::int as n from core.access_logs
       where portal_account_id = $1 and event = 'login' and tenant_id = $2`,
      [ids.accountId, ids.norte],
    );
    expect(log.n).toBe(1);
  });
});

describe('isolamento: as rotas são percorridas automaticamente', () => {
  const routes = () => routesOf([CoreModule, ContractsModule]);

  it('encontra as rotas do portal e as internas', () => {
    const all = routes();
    expect(all.filter((r) => r.portal).length).toBeGreaterThanOrEqual(4);
    expect(all.filter((r) => !r.portal && !r.public).length).toBeGreaterThan(100);
  });

  it('o token da contratada recebe 403 em todas as rotas internas', async () => {
    const h = await external();
    const failures: string[] = [];
    for (const r of routes().filter((x) => !x.portal && !x.public)) {
      const res = await http()[r.method as 'get'](fill(r.path, ids.contractA)).set(h);
      if (res.status !== 403) failures.push(`${r.method.toUpperCase()} ${r.path} -> ${res.status}`);
    }
    expect(failures).toEqual([]);
  }, 120_000);

  it('o servidor recebe 403 em todas as rotas do portal', async () => {
    const h = await internal(CONTRATOS);
    const failures: string[] = [];
    for (const r of routes().filter((x) => x.portal)) {
      const res = await http()[r.method as 'get'](fill(r.path, ids.contractA)).set(h);
      if (res.status !== 403) failures.push(`${r.method.toUpperCase()} ${r.path} -> ${res.status}`);
    }
    expect(failures).toEqual([]);
  });

  it('nas rotas do portal com contrato, não concedido, de outro fornecedor e de outro órgão dão 404', async () => {
    const h = await external();
    const failures: string[] = [];
    const withId = routes().filter((x) => x.portal && x.path.includes(':id'));
    expect(withId.length).toBeGreaterThan(0);
    for (const r of withId) {
      for (const id of [ids.contractB, ids.contractC, ids.contractSul]) {
        const res = await http()[r.method as 'get'](fill(r.path, id)).set(h).send({});
        if (res.status !== 404)
          failures.push(`${r.method.toUpperCase()} ${r.path} (${id}) -> ${res.status}`);
      }
    }
    expect(failures).toEqual([]);
  });
});

describe('ciclo de vida do acesso', () => {
  it('concessão vencida e contrato cancelado deixam de dar acesso', async () => {
    const h = await external();
    await owner.query(
      `update contracts.portal_contract_grants
       set valid_from = current_date - 10, valid_until = current_date - 1 where id = $1`,
      [ids.grantA],
    );
    expect((await http().get(`/v1/portal/contracts/${ids.contractA}`).set(h)).status).toBe(404);
    await owner.query(
      `update contracts.portal_contract_grants set valid_until = null where id = $1`,
      [ids.grantA],
    );
    expect((await http().get(`/v1/portal/contracts/${ids.contractA}`).set(h)).status).toBe(200);
  });

  it('contrato encerrado há mais dias que o configurado sai do portal', async () => {
    const h = await external();
    const client = await owner.connect();
    try {
      await client.query(`set session_replication_role = replica`);
      const before = await client.query<{ starts_on: string; ends_on: string }>(
        `select starts_on::text, ends_on::text from contracts.contracts where id = $1`,
        [ids.contractA],
      );
      await client.query(
        `update contracts.contracts set starts_on = current_date - 400, ends_on = current_date - 10 where id = $1`,
        [ids.contractA],
      );
      await client.query(
        `insert into core.tenant_settings (tenant_id, key, value) values ($1, 'contracts.portal_days_after_end', '5'::jsonb)
         on conflict (tenant_id, key) do update set value = excluded.value`,
        [ids.norte],
      );
      expect((await http().get(`/v1/portal/contracts/${ids.contractA}`).set(h)).status).toBe(404);
      await client.query(
        `update core.tenant_settings set value = '30'::jsonb where tenant_id = $1 and key = 'contracts.portal_days_after_end'`,
        [ids.norte],
      );
      expect((await http().get(`/v1/portal/contracts/${ids.contractA}`).set(h)).status).toBe(200);
      await client.query(
        `update contracts.contracts set starts_on = $2, ends_on = $3 where id = $1`,
        [ids.contractA, before.rows[0]!.starts_on, before.rows[0]!.ends_on],
      );
    } finally {
      await client.query(`set session_replication_role = origin`);
      client.release();
    }
  });

  it('alterar o perfil exige motivo e fica auditado', async () => {
    const bad = await http()
      .patch(`/v1/portal-grants/${ids.grantA}`)
      .set(await internal(CONTRATOS))
      .send({ profile: 'atuacao' });
    expect(bad.status).toBe(422);
    const ok = await http()
      .patch(`/v1/portal-grants/${ids.grantA}`)
      .set(await internal(CONTRATOS))
      .send({ profile: 'atuacao', reason: 'Preposto passa a enviar documentos' });
    expect(ok.status).toBe(200);
    expect(ok.body.profile).toBe('atuacao');
  });

  it('suspensão barra na hora e encerra as sessões; reativação devolve', async () => {
    const s = await http()
      .post(`/v1/portal-accounts/${ids.accountId}/suspend`)
      .set(await internal(CONTRATOS))
      .send({ reason: 'Troca do preposto em análise' });
    expect(s.status).toBe(201);
    expect(s.body).toMatchObject({ account: { status: 'suspended' }, sessionsEnded: true });
    expect(idp.endedSessions).toContain(EXTERNAL_SUB);
    const blocked = await http()
      .get('/v1/portal/contracts')
      .set(await external());
    expect(blocked.status).toBe(403);
    expect(blocked.body.type).toMatch(/user-blocked/);

    const r = await http()
      .post(`/v1/portal-accounts/${ids.accountId}/reactivate`)
      .set(await internal(CONTRATOS))
      .send({ reason: 'Preposto confirmado pela empresa' });
    expect(r.status).toBe(201);
    expect(
      (
        await http()
          .get('/v1/portal/contracts')
          .set(await external())
      ).status,
    ).toBe(200);
  });

  it('a mesma pessoa com conta em dois órgãos escolhe o órgão e só vê o de cada um', async () => {
    const sulSupplier = await one<{ supplier_id: string }>(
      'select supplier_id from contracts.contracts where id = $1',
      [ids.contractSul],
    );
    const sulContact = await one<{ id: string }>(
      `insert into contracts.supplier_contacts (tenant_id, supplier_id, kind, name, email)
       values ($1, $2, 'preposto', 'Pessoa Fictícia da Contratada', $3) returning id`,
      [ids.sul, sulSupplier.supplier_id, EXTERNAL_EMAIL],
    );
    const acc = await one<{ id: string }>(
      `insert into contracts.portal_accounts
         (tenant_id, supplier_id, contact_id, email, full_name, keycloak_subject, status, activated_at)
       values ($1, $2, $3, $4, 'Pessoa Fictícia da Contratada', $5, 'active', now()) returning id`,
      [ids.sul, sulSupplier.supplier_id, sulContact.id, EXTERNAL_EMAIL, EXTERNAL_SUB],
    );
    const gestorSul = await one<{ id: string }>(
      `select u.id from core.users u where u.email = 'gestor@sul.exemplo.invalid'`,
    );
    await owner.query(
      `insert into contracts.portal_contract_grants
         (tenant_id, account_id, contract_id, profile, reason, granted_by)
       values ($1, $2, $3, 'consulta', 'Concessão do órgão sul', $4)`,
      [ids.sul, acc.id, ids.contractSul, gestorSul.id],
    );

    // O plano fictício do sul não traz o portal: liga o módulo para o teste.
    await owner.query(
      `insert into core.tenant_modules (tenant_id, product_module_id, source, enabled)
       select $1, pm.id, 'addon', true from core.product_modules pm
       where pm.code = 'contracts.supplier_portal'
       on conflict (tenant_id, product_module_id) do update set enabled = true`,
      [ids.sul],
    );
    const none = await http()
      .get('/v1/portal/contracts')
      .set(await external());
    expect(none.status).toBe(409);
    const sul = await http()
      .get('/v1/portal/contracts')
      .set(await external({ tenant: 'exemplo-sul' }));
    expect(sul.status, JSON.stringify(sul.body)).toBe(200);
    expect(sul.body.items.map((c: { id: string }) => c.id)).toEqual([ids.contractSul]);
    const norte = await http()
      .get('/v1/portal/contracts')
      .set(await external({ tenant: 'exemplo-norte' }));
    expect(norte.body.items.map((c: { id: string }) => c.id)).toEqual([ids.contractA]);
    // Contrato do sul pedido com o órgão norte escolhido: 404.
    const cross = await http()
      .get(`/v1/portal/contracts/${ids.contractSul}`)
      .set(await external({ tenant: 'exemplo-norte' }));
    expect(cross.status).toBe(404);
    const me = await http()
      .get('/v1/portal/me')
      .set(await external());
    expect(me.body.accounts).toHaveLength(2);
  });

  it('revogar a conta revoga as concessões e tira o órgão da lista', async () => {
    const res = await http()
      .post(`/v1/portal-accounts/${ids.accountId}/revoke`)
      .set(await internal(CONTRATOS))
      .send({ reason: 'Contratada informou a saída do preposto' });
    expect(res.status).toBe(201);
    const g = await one<{ revoked: boolean }>(
      'select revoked_at is not null as revoked from contracts.portal_contract_grants where id = $1',
      [ids.grantA],
    );
    expect(g.revoked).toBe(true);
    const norte = await http()
      .get('/v1/portal/contracts')
      .set(await external({ tenant: 'exemplo-norte' }));
    expect(norte.status).toBe(403);
    const me = await http()
      .get('/v1/portal/me')
      .set(await external());
    expect(me.body.accounts.map((a: { tenantSlug: string }) => a.tenantSlug)).toEqual([
      'exemplo-sul',
    ]);
    const again = await http()
      .post(`/v1/portal-accounts/${ids.accountId}/reactivate`)
      .set(await internal(CONTRATOS))
      .send({ reason: 'Tentativa de voltar a conta revogada' });
    expect(again.status).toBe(409);
  });

  it('portal desligado no órgão (módulo inativo) recusa a pessoa', async () => {
    await owner.query(
      `update core.tenant_modules tm set enabled = false
       from core.product_modules pm
       where pm.id = tm.product_module_id and tm.tenant_id = $1 and pm.code = 'contracts.supplier_portal'`,
      [ids.sul],
    );
    const res = await http()
      .get('/v1/portal/contracts')
      .set(await external({ tenant: 'exemplo-sul' }));
    expect(res.status).toBe(403);
    expect(res.body.type).toMatch(/module-not-enabled/);
  });
});
