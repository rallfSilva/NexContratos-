import 'reflect-metadata';
import { type INestApplication, RequestMethod, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { devSubject } from '@nexmind/database/seed';
import { startTestDatabase, type TestDatabase } from '@nexmind/database/testing';
import { uuidv7 } from '@nexmind/shared';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { Readable } from 'node:stream';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IS_PORTAL, IS_PUBLIC } from '../../../common/policy/access-policy.decorators';
import { ConfigModule } from '../../../config/config.module';
import { JWKS_RESOLVER } from '../../../core/auth/jwt-verifier.service';
import { CoreModule } from '../../../core/core.module';
import { OBJECT_STORAGE, type ObjectStorage } from '../../../core/files/object-storage';
import {
  IDENTITY_PROVISIONER,
  type IdentityProvisioner,
} from '../../../core/identity-provider/identity-provisioner';
import { DatabaseModule } from '../../../infra/database/database.module';
import { ContractsModule } from '../contracts.module';
import { PortalNotifier } from './portal-notify';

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
const storage = new MemoryStorage();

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
const FINANCEIRO = 'financeiro@norte.exemplo.invalid';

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
    .overrideProvider(OBJECT_STORAGE)
    .useValue(storage)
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

describe('disponibilizar à contratada', () => {
  /** Documento, ocorrência e medição do contrato A, e documento sigiloso (criados pelo dono). */
  const rec = { doc: '', secret: '', occurrence: '', draftMeasurement: '', otherDoc: '' };
  const docOf = async (contractId: string, title: string, body: string) => {
    const key = `${ids.norte}/${uuidv7()}`;
    storage.objects.set(key, Buffer.from(body));
    const file = await one<{ id: string }>(
      `insert into core.files (tenant_id, bucket, object_key, original_name, mime_type,
         size_bytes, sha256, status)
       values ($1, 'teste', $2, 'documento.pdf', 'application/pdf', $3, $4, 'stored') returning id`,
      [
        ids.norte,
        key,
        Buffer.byteLength(body),
        key
          .replace(/[^0-9a-f]/g, '')
          .padEnd(64, '0')
          .slice(0, 64),
      ],
    );
    return (
      await one<{ id: string }>(
        `insert into contracts.contract_documents (tenant_id, contract_id, kind, title, file_id)
         values ($1, $2, 'ordem_servico', $3, $4) returning id`,
        [ids.norte, contractId, title, file.id],
      )
    ).id;
  };
  const share = async (resourceType: string, resourceId: string, email = CONTRATOS) =>
    http()
      .post(`/v1/contracts/${ids.contractA}/portal-shares`)
      .set(await internal(email))
      .send({ resourceType, resourceId });
  const detail = async () =>
    (
      await http()
        .get(`/v1/portal/contracts/${ids.contractA}`)
        .set(await external())
    ).body as {
      documents: { id: string }[];
      occurrences: { id: string; code: string }[];
      measurements: unknown[];
      globalValue?: string;
      managingUnit?: string | null;
      manager?: string | null;
    };

  beforeAll(async () => {
    rec.doc = await docOf(ids.contractA, 'Ordem de serviço nº 1', 'conteudo da ordem');
    rec.secret = await docOf(ids.contractA, 'Relatório reservado', 'reservado');
    await owner.query(
      `update contracts.document_index set access_level = 'sigiloso', access_basis = 'Hipótese legal'
       where contract_document_id = $1`,
      [rec.secret],
    );
    rec.otherDoc = await docOf(ids.contractB, 'Documento do contrato B', 'b');
    rec.occurrence = (
      await one<{ id: string }>(
        `insert into contracts.contract_occurrences (tenant_id, contract_id, type, category,
           description, identified_on, severity)
         values ($1, $2, 'nao_conformidade', 'entrega_incompleta', 'Entrega parcial do material.',
           current_date, 'media') returning id`,
        [ids.norte, ids.contractA],
      )
    ).id;
    rec.draftMeasurement = (
      await one<{ id: string }>(
        `insert into contracts.contract_measurements (tenant_id, contract_id, period_start, period_end)
         values ($1, $2, current_date - 30, current_date - 1) returning id`,
        [ids.norte, ids.contractA],
      )
    ).id;
  });

  it('sem marcação, nada além dos dados básicos aparece', async () => {
    const d = await detail();
    expect(d.documents).toEqual([]);
    expect(d.occurrences).toEqual([]);
    expect(d.measurements).toEqual([]);
    expect(d).not.toHaveProperty('globalValue');
    expect(d).not.toHaveProperty('manager');
    const dl = await http()
      .get(`/v1/portal/contracts/${ids.contractA}/documents/${rec.doc}/file`)
      .set(await external());
    expect(dl.status).toBe(404);
  });

  it('quem não tem a permissão não disponibiliza', async () => {
    expect((await share('document', rec.doc, CONSULTA)).status).toBe(403);
  });

  it('a lista interna mostra os registros do contrato, sem o sigiloso', async () => {
    const res = await http()
      .get(`/v1/contracts/${ids.contractA}/portal-sharing`)
      .set(await internal(CONTRATOS));
    expect(res.status).toBe(200);
    const byId = new Map(res.body.candidates.map((c: { resourceId: string }) => [c.resourceId, c]));
    expect(byId.has(rec.doc)).toBe(true);
    expect(byId.has(rec.secret)).toBe(false);
    expect(byId.get(rec.draftMeasurement)).toMatchObject({
      blockedReason: expect.stringMatching(/rascunho/),
      share: null,
    });
  });

  it('recusa sigiloso, rascunho e registro de outro contrato', async () => {
    for (const [type, id] of [
      ['document', rec.secret],
      ['measurement', rec.draftMeasurement],
      ['document', rec.otherDoc],
      ['occurrence', rec.doc],
    ] as const) {
      const res = await share(type, id);
      expect(res.status, `${type} ${id}`).toBe(422);
    }
    const n = await one<{ n: number }>('select count(*)::int as n from contracts.portal_shares');
    expect(n.n).toBe(0);
  });

  it('disponibilizado aparece no portal, com download e auditoria', async () => {
    const res = await share('document', rec.doc);
    expect(res.status).toBe(201);
    expect((await share('occurrence', rec.occurrence)).status).toBe(201);
    expect((await share('document', rec.doc)).status).toBe(409);
    const d = await detail();
    expect(d.documents.map((x) => x.id)).toEqual([rec.doc]);
    expect(d.occurrences).toMatchObject([{ id: rec.occurrence, code: expect.any(String) }]);
    const dl = await http()
      .get(`/v1/portal/contracts/${ids.contractA}/documents/${rec.doc}/file`)
      .set(await external());
    expect(dl.status).toBe(200);
    expect(dl.headers['cache-control']).toBe('no-store');
    const audit = await one<{ actor_type: string }>(
      `select actor_type from core.audit_logs
       where action = 'portal_document.downloaded' and entity_id = $1`,
      [rec.doc],
    );
    expect(audit.actor_type).toBe('external');
    const created = await one<{ n: number }>(
      `select count(*)::int as n from core.audit_logs where action = 'portal_share.created'`,
    );
    expect(created.n).toBe(2);
    const home = await http()
      .get('/v1/portal/home')
      .set(await external());
    expect(home.status).toBe(200);
    expect(home.body.recent.map((r: { title: string }) => r.title)).toContain(
      'Ordem de serviço nº 1',
    );
  });

  it('desfeito some do portal; exige motivo e fica no histórico', async () => {
    const sharing = await http()
      .get(`/v1/contracts/${ids.contractA}/portal-sharing`)
      .set(await internal(CONTRATOS));
    const shareId = sharing.body.candidates.find(
      (c: { resourceId: string }) => c.resourceId === rec.doc,
    ).share.id as string;
    const h = await internal(CONTRATOS);
    expect((await http().post(`/v1/portal-shares/${shareId}/revoke`).set(h).send({})).status).toBe(
      422,
    );
    const ok = await http()
      .post(`/v1/portal-shares/${shareId}/revoke`)
      .set(h)
      .send({ reason: 'Documento substituído por nova ordem.' });
    expect(ok.status).toBe(201);
    expect((await detail()).documents).toEqual([]);
    const dl = await http()
      .get(`/v1/portal/contracts/${ids.contractA}/documents/${rec.doc}/file`)
      .set(await external());
    expect(dl.status).toBe(404);
    const again = await http()
      .post(`/v1/portal-shares/${shareId}/revoke`)
      .set(h)
      .send({ reason: 'Documento substituído por nova ordem.' });
    expect(again.status).toBe(409);
    const after = await http()
      .get(`/v1/contracts/${ids.contractA}/portal-sharing`)
      .set(await internal(CONTRATOS));
    expect(after.body.history[0]).toMatchObject({
      id: shareId,
      revokeReason: 'Documento substituído por nova ordem.',
    });
  });

  it('o órgão decide se valor, unidade e gestor aparecem', async () => {
    const h = await internal(CONTRATOS);
    const settings = {
      showValue: true,
      showUnit: true,
      showManager: true,
      showInspectors: false,
      daysAfterEnd: 90,
      warningDays: 5,
    };
    expect(
      (
        await http()
          .put('/v1/portal-settings')
          .set(await internal(CONSULTA))
          .send({
            settings,
            reason: 'Transparência com a contratada.',
          })
      ).status,
    ).toBe(403);
    const res = await http()
      .put('/v1/portal-settings')
      .set(h)
      .send({ settings, reason: 'Transparência com a contratada.' });
    expect(res.status).toBe(200);
    const d = await detail();
    expect(d.globalValue).toMatch(/^\d+\.\d{2}$/);
    expect(d).toHaveProperty('managingUnit');
    expect(d).toHaveProperty('manager');
    expect(d).not.toHaveProperty('inspectors');
    const generic = await http()
      .put('/v1/settings/contracts.portal')
      .set(h)
      .send({ value: { showValue: false }, reason: 'Tentativa pela via genérica.' });
    expect(generic.status).not.toBe(200);
    await http()
      .put('/v1/portal-settings')
      .set(h)
      .send({
        settings: { ...settings, showValue: false, showUnit: false, showManager: false },
        reason: 'Volta ao padrão do órgão.',
      });
    expect(await detail()).not.toHaveProperty('globalValue');
  });
});

describe('comunicações pelo portal', () => {
  const st = { occurrence: '', hidden: '', viaPortal: '', viaOficio: '', staff: '', manifest: '' };
  const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
  const comm = async (channel: string, occurrenceId: string | null) =>
    (
      await one<{ id: string }>(
        `insert into contracts.occurrence_communications (tenant_id, contract_id, occurrence_id,
           kind, recipient_name, subject, body, response_days, response_due_on, status,
           approved_at, approved_by, send_channel, sent_at, sent_by)
         values ($1, $2, $3, 'notificacao_providencias', 'Preposto', 'Reposição de material',
           'Solicitamos a reposição do material em 5 dias.', 5, current_date + 5, 'enviada',
           now(), $4, $5, now(), $4) returning id`,
        [ids.norte, ids.contractA, occurrenceId, st.staff, channel],
      )
    ).id;
  const setProfile = (profile: string) =>
    owner.query('update contracts.portal_contract_grants set profile = $2 where id = $1', [
      ids.grantA,
      profile,
    ]);

  beforeAll(async () => {
    st.staff = (
      await one<{ id: string }>('select id from core.users where email = $1', [CONTRATOS])
    ).id;
    const occ = async (description: string) =>
      (
        await one<{ id: string }>(
          `insert into contracts.contract_occurrences (tenant_id, contract_id, type, category,
             description, identified_on, severity, status)
           values ($1, $2, 'nao_conformidade', 'entrega_incompleta', $3, current_date, 'media',
             'aguardando_manifestacao') returning id`,
          [ids.norte, ids.contractA, description],
        )
      ).id;
    st.occurrence = await occ('Material entregue abaixo do especificado.');
    st.hidden = await occ('Ocorrência interna, não disponibilizada.');
    await owner.query(
      `insert into contracts.portal_shares (tenant_id, contract_id, resource_type, resource_id,
         shared_by) values ($1, $2, 'occurrence', $3, $4)`,
      [ids.norte, ids.contractA, st.occurrence, st.staff],
    );
    st.viaPortal = await comm('portal', st.occurrence);
    st.viaOficio = await comm('oficio', null);
  });

  afterAll(() => setProfile('consulta'));

  it('só aparece o que foi enviado pelo portal; perfil consulta não dá ciência', async () => {
    const h = await external();
    const list = await http().get('/v1/portal/communications').set(h);
    expect(list.status).toBe(200);
    const listed = list.body.items.map((c: { id: string }) => c.id);
    expect(listed).toContain(st.viaPortal);
    expect(listed).not.toContain(st.viaOficio);
    expect((await http().get(`/v1/portal/communications/${st.viaOficio}`).set(h)).status).toBe(404);
    const d = await http().get(`/v1/portal/communications/${st.viaPortal}`).set(h);
    expect(d.body).toMatchObject({ pending: true, can: { acknowledge: false, respond: false } });
    expect(d.body.occurrence).toMatchObject({ id: st.occurrence });
    const ack = await http().post(`/v1/portal/communications/${st.viaPortal}/acknowledge`).set(h);
    expect(ack.status).toBe(403);
  });

  it('perfil atuação dá ciência uma vez', async () => {
    await setProfile('atuacao');
    const h = await external();
    const ack = await http().post(`/v1/portal/communications/${st.viaPortal}/acknowledge`).set(h);
    expect(ack.status).toBe(201);
    expect(ack.body).toMatchObject({ status: 'recebida', acknowledgedBy: expect.any(String) });
    const again = await http().post(`/v1/portal/communications/${st.viaPortal}/acknowledge`).set(h);
    expect(again.status).toBe(409);
  });

  it('responde com anexo: a ocorrência vai para análise e o servidor vê tudo', async () => {
    const h = await external();
    const res = await http()
      .post(`/v1/portal/communications/${st.viaPortal}/response`)
      .set(h)
      .field('dados', JSON.stringify({ responseText: 'Material reposto em 06/12, segue nota.' }))
      .attach('arquivos', PDF, 'reposicao.pdf');
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: 'respondida', can: { respond: false } });
    expect(res.body.attachments).toHaveLength(1);
    const occ = await one<{ status: string }>(
      'select status from contracts.contract_occurrences where id = $1',
      [st.occurrence],
    );
    expect(occ.status).toBe('em_analise');
    const internalView = await http()
      .get(`/v1/communications/${st.viaPortal}`)
      .set(await internal(CONTRATOS));
    expect(internalView.status).toBe(200);
    expect(internalView.body).toMatchObject({
      responseBy: expect.any(String),
      acknowledgedBy: expect.any(String),
      portalAttachments: [{ name: 'reposicao.pdf' }],
    });
    const attId = internalView.body.portalAttachments[0].id as string;
    const dl = await http()
      .get(`/v1/communications/${st.viaPortal}/portal-attachments/${attId}/file`)
      .set(await internal(CONTRATOS));
    expect(dl.status).toBe(200);
    const mine = await http()
      .get(`/v1/portal/communications/${st.viaPortal}/attachments/${attId}/file`)
      .set(h);
    expect(mine.status).toBe(200);
    const twice = await http()
      .post(`/v1/portal/communications/${st.viaPortal}/response`)
      .set(h)
      .field('dados', JSON.stringify({ responseText: 'Tentando responder de novo.' }));
    expect(twice.status).toBe(409);
  });

  it('arquivo de formato não aceito é recusado sem gravar nada', async () => {
    const before = await one<{ n: number }>(
      'select count(*)::int as n from contracts.occurrence_communications',
    );
    const res = await http()
      .post(`/v1/portal/contracts/${ids.contractA}/manifestations`)
      .set(await external())
      .field('dados', JSON.stringify({ subject: 'Teste', body: 'Arquivo executável anexado.' }))
      .attach('arquivos', Buffer.from('MZ\x90\x00programa'), 'programa.exe');
    expect(res.status).toBe(422);
    const after = await one<{ n: number }>(
      'select count(*)::int as n from contracts.occurrence_communications',
    );
    expect(after.n).toBe(before.n);
  });

  it('manifestação espontânea: só em ocorrência disponibilizada, e avisa a equipe', async () => {
    const h = await external();
    const hidden = await http()
      .post(`/v1/portal/contracts/${ids.contractA}/manifestations`)
      .set(h)
      .field(
        'dados',
        JSON.stringify({
          subject: 'Sobre a ocorrência',
          body: 'Discordamos da ocorrência registrada.',
          occurrenceId: st.hidden,
        }),
      );
    expect(hidden.status).toBe(422);
    const team = await one<{ n: number }>(
      `select count(distinct m.user_id)::int as n from contracts.contract_designations d
       join core.memberships m on m.id = d.membership_id
       where d.contract_id = $1 and d.revoked_at is null and m.status = 'active'
         and d.starts_on <= current_date and (d.ends_on is null or d.ends_on >= current_date)`,
      [ids.contractA],
    );
    const res = await http()
      .post(`/v1/portal/contracts/${ids.contractA}/manifestations`)
      .set(h)
      .field(
        'dados',
        JSON.stringify({
          subject: 'Prazo de entrega',
          body: 'Informamos que o fornecedor do insumo atrasou a entrega.',
        }),
      )
      .attach('arquivos', PDF, 'carta.pdf');
    expect(res.status).toBe(201);
    st.manifest = res.body.id;
    expect(res.body).toMatchObject({ origin: 'contratada', status: 'recebida', pending: false });
    const notes = await one<{ n: number }>(
      `select count(*)::int as n from core.notifications where type = 'contratos.portal_contratada'
         and payload->>'href' = $1`,
      [`/fiscalizacao/comunicacoes/${st.manifest}`],
    );
    expect(notes.n).toBe(team.n);
    const internalView = await http()
      .get(`/v1/communications/${st.manifest}`)
      .set(await internal(CONTRATOS));
    expect(internalView.body).toMatchObject({
      origin: 'contratada',
      portalAuthor: expect.any(String),
    });
    const audit = await one<{ actor_type: string }>(
      `select actor_type from core.audit_logs
       where action = 'portal_manifestation.created' and entity_id = $1`,
      [st.manifest],
    );
    expect(audit.actor_type).toBe('external');
  });

  it('o que a contratada gravou não muda depois', async () => {
    await expect(
      owner.query(
        `update contracts.occurrence_communications set response_text = 'outra' where id = $1`,
        [st.viaPortal],
      ),
    ).rejects.toThrow(/não mudam/);
  });
});

describe('solicitações, documentos e obrigações', () => {
  const st = { request: '', obligation: '', doc: '', doc2: '', spontaneous: '' };
  const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const setProfile = (profile: string) =>
    owner.query('update contracts.portal_contract_grants set profile = $2 where id = $1', [
      ids.grantA,
      profile,
    ]);

  beforeAll(() => setProfile('atuacao'));
  afterAll(() => setProfile('consulta'));

  it('o servidor cadastra a obrigação e faz a solicitação; quem só consulta não', async () => {
    const staff = await internal(CONTRATOS);
    const denied = await http()
      .post(`/v1/contracts/${ids.contractA}/obligations`)
      .set(await internal(CONSULTA))
      .send({ title: 'Folha', criterion: 'Comprovante', periodicity: 'mensal', dueOn: day(10) });
    expect(denied.status).toBe(403);
    const ob = await http()
      .post(`/v1/contracts/${ids.contractA}/obligations`)
      .set(staff)
      .send({
        title: 'Comprovar o pagamento da folha',
        criterion: 'Folha e comprovantes bancários do mês',
        periodicity: 'mensal',
        dueOn: day(10),
        evidenceRequired: 'Folha assinada e extrato',
      });
    expect(ob.status).toBe(201);
    expect(ob.body).toMatchObject({ code: 'OBR-1', status: 'pendente', can: { validate: true } });
    st.obligation = ob.body.id;
    const past = await http()
      .post(`/v1/contracts/${ids.contractA}/contractor-requests`)
      .set(staff)
      .send({
        kind: 'documento',
        title: 'Certidão do FGTS',
        description: 'Enviar a certidão do FGTS vigente.',
        dueOn: day(-1),
      });
    expect(past.status).toBe(422);
    const rq = await http()
      .post(`/v1/contracts/${ids.contractA}/contractor-requests`)
      .set(staff)
      .send({
        kind: 'documento',
        title: 'Certidão do FGTS',
        description: 'Enviar a certidão do FGTS vigente.',
        dueOn: day(5),
      });
    expect(rq.status).toBe(201);
    expect(rq.body).toMatchObject({ code: 'SOL-1', status: 'aguardando_envio' });
    st.request = rq.body.id;
  });

  it('a contratada vê as pendências; com perfil consulta não envia', async () => {
    const h = await external();
    const pending = await http().get('/v1/portal/pending').set(h);
    expect(pending.status).toBe(200);
    expect(pending.body.requests.map((r: { id: string }) => r.id)).toContain(st.request);
    expect(pending.body.obligations.map((o: { id: string }) => o.id)).toContain(st.obligation);
    await setProfile('consulta');
    const denied = await http()
      .post(`/v1/portal/requests/${st.request}/response`)
      .set(h)
      .field('dados', JSON.stringify({}))
      .attach('arquivos', PDF, 'fgts.pdf');
    expect(denied.status).toBe(403);
    const detail = await http().get(`/v1/portal/requests/${st.request}`).set(h);
    expect(detail.body.can).toEqual({ respond: false });
    await setProfile('atuacao');
  });

  it('responde com documento: entra "aguardando análise", e enviar não é aprovar', async () => {
    const h = await external();
    const empty = await http()
      .post(`/v1/portal/requests/${st.request}/response`)
      .set(h)
      .field('dados', JSON.stringify({ responseText: 'Segue.' }));
    expect(empty.status).toBe(422);
    const res = await http()
      .post(`/v1/portal/requests/${st.request}/response`)
      .set(h)
      .field('dados', JSON.stringify({ responseText: 'Segue a certidão atualizada.' }))
      .attach('arquivos', PDF, 'fgts.pdf');
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: 'respondida', can: { respond: false } });
    expect(res.body.documents).toHaveLength(1);
    expect(res.body.documents[0]).toMatchObject({ reviewStatus: 'pendente', canReplace: false });
    st.doc = res.body.documents[0].id;
    const idx = await one<{ review_status: string; portal_account_id: string }>(
      `select di.review_status, d.portal_account_id from contracts.contract_documents d
       join contracts.document_index di on di.contract_document_id = d.id where d.id = $1`,
      [st.doc],
    );
    expect(idx).toMatchObject({ review_status: 'pendente', portal_account_id: ids.accountId });
    const work = await http()
      .get(`/v1/contracts/${ids.contractA}/portal-work`)
      .set(await internal(CONTRATOS));
    expect(work.status).toBe(200);
    expect(work.body.requests[0]).toMatchObject({ id: st.request, status: 'respondida' });
    expect(work.body.documents.map((d: { id: string }) => d.id)).toContain(st.doc);
    const again = await http()
      .post(`/v1/portal/requests/${st.request}/response`)
      .set(h)
      .field('dados', JSON.stringify({}))
      .attach('arquivos', PDF, 'fgts.pdf');
    expect(again.status).toBe(409);
    const file = await http().get(`/v1/portal/sent-documents/${st.doc}/file`).set(h);
    expect(file.status).toBe(200);
  });

  it('devolução com motivo, nova versão e aprovação só pelo servidor', async () => {
    const staff = await internal(CONTRATOS);
    const h = await external();
    const noReason = await http()
      .post(`/v1/portal-documents/${st.doc}/review`)
      .set(staff)
      .send({ decision: 'rejeitado' });
    expect(noReason.status).toBe(422);
    const back = await http()
      .post(`/v1/portal-documents/${st.doc}/review`)
      .set(staff)
      .send({ decision: 'complementacao', reason: 'A certidão enviada está vencida.' });
    expect(back.status).toBe(201);
    const dec = await http()
      .post(`/v1/contractor-requests/${st.request}/decision`)
      .set(staff)
      .send({
        decision: 'complementacao',
        reason: 'Enviar certidão dentro da validade.',
        dueOn: day(3),
      });
    expect(dec.status).toBe(201);
    expect(dec.body).toMatchObject({ status: 'complementacao', dueOn: day(3) });
    const pending = await http().get('/v1/portal/pending').set(h);
    const returned = pending.body.returned.find((d: { id: string }) => d.id === st.doc);
    expect(returned).toMatchObject({
      reviewStatus: 'complementacao',
      reviewReason: 'A certidão enviada está vencida.',
      canReplace: true,
    });
    const v2 = await http()
      .post(`/v1/portal/contracts/${ids.contractA}/sent-documents`)
      .set(h)
      .field('dados', JSON.stringify({ title: 'Certidão do FGTS', replacesId: st.doc }))
      .attach('arquivos', PDF, 'fgts-nova.pdf');
    expect(v2.status).toBe(201);
    expect(v2.body).toMatchObject({
      version: 2,
      reviewStatus: 'pendente',
      request: { id: st.request },
    });
    st.doc2 = v2.body.id;
    const old = await one<{ status: string }>(
      'select status from contracts.contract_documents where id = $1',
      [st.doc],
    );
    expect(old.status).toBe('superseded');
    const rq = await one<{ status: string }>(
      'select status from contracts.contractor_requests where id = $1',
      [st.request],
    );
    expect(rq.status).toBe('respondida');
    const twice = await http()
      .post(`/v1/portal/contracts/${ids.contractA}/sent-documents`)
      .set(h)
      .field('dados', JSON.stringify({ title: 'De novo', replacesId: st.doc }))
      .attach('arquivos', PDF, 'x.pdf');
    expect(twice.status).toBe(422);
    const ok = await http()
      .post(`/v1/portal-documents/${st.doc2}/review`)
      .set(staff)
      .send({ decision: 'aprovado' });
    expect(ok.status).toBe(201);
    const done = await http()
      .post(`/v1/contractor-requests/${st.request}/decision`)
      .set(staff)
      .send({ decision: 'atendida' });
    expect(done.body).toMatchObject({ status: 'atendida' });
    expect(done.body.events.map((e: { toStatus: string }) => e.toStatus)).toEqual([
      'aguardando_envio',
      'respondida',
      'complementacao',
      'respondida',
      'atendida',
    ]);
    const audit = await one<{ actor_type: string }>(
      `select actor_type from core.audit_logs where action = 'portal_document.replaced'
         and entity_id = $1`,
      [st.doc2],
    );
    expect(audit.actor_type).toBe('external');
  });

  it('obrigação: a contratada leva até "em análise" e não consegue marcar cumprida', async () => {
    const h = await external();
    const staff = await internal(CONTRATOS);
    const noFile = await http()
      .post(`/v1/portal/obligations/${st.obligation}/proof`)
      .set(h)
      .field('dados', JSON.stringify({ note: 'Segue a folha.' }));
    expect(noFile.status).toBe(422);
    const proof = await http()
      .post(`/v1/portal/obligations/${st.obligation}/proof`)
      .set(h)
      .field('dados', JSON.stringify({ note: 'Folha de novembro e extrato.' }))
      .attach('arquivos', PDF, 'folha.pdf');
    expect(proof.status).toBe(201);
    expect(proof.body).toMatchObject({ status: 'em_analise', can: { submit: false } });
    expect(proof.body.documents[0]).toMatchObject({ obligation: { id: st.obligation } });
    const again = await http()
      .post(`/v1/portal/obligations/${st.obligation}/proof`)
      .set(h)
      .field('dados', JSON.stringify({}))
      .attach('arquivos', PDF, 'folha.pdf');
    expect(again.status).toBe(409);
    await expect(
      owner.query(
        `insert into contracts.contract_obligation_events (tenant_id, contract_id, obligation_id,
           from_status, to_status, actor_type, account_id)
         values ($1, $2, $3, 'em_analise', 'cumprida', 'external', $4)`,
        [ids.norte, ids.contractA, st.obligation, ids.accountId],
      ),
    ).rejects.toThrow(/external_check/);
    const noReason = await http()
      .post(`/v1/obligations/${st.obligation}/validate`)
      .set(staff)
      .send({ status: 'nao_cumprida' });
    expect(noReason.status).toBe(422);
    const consulta = await http()
      .post(`/v1/obligations/${st.obligation}/validate`)
      .set(await internal(CONSULTA))
      .send({ status: 'cumprida' });
    expect(consulta.status).toBe(403);
    const ok = await http()
      .post(`/v1/obligations/${st.obligation}/validate`)
      .set(staff)
      .send({ status: 'cumprida' });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ status: 'cumprida', validatedBy: expect.any(String) });
    expect(ok.body.events.map((e: { external: boolean }) => e.external)).toEqual([
      false,
      true,
      false,
    ]);
    const next = await http().post(`/v1/obligations/${st.obligation}/next-period`).set(staff);
    expect(next.status).toBe(201);
    expect(next.body).toMatchObject({ status: 'pendente', validatedAt: null });
    expect(next.body.dueOn > ok.body.dueOn).toBe(true);
    const audit = await one<{ actor_type: string }>(
      `select actor_type from core.audit_logs where action = 'portal_obligation.proof_sent'
         and entity_id = $1`,
      [st.obligation],
    );
    expect(audit.actor_type).toBe('external');
  });

  it('documento por iniciativa da contratada aparece para o órgão; formato inválido é recusado', async () => {
    const h = await external();
    const bad = await http()
      .post(`/v1/portal/contracts/${ids.contractA}/sent-documents`)
      .set(h)
      .field('dados', JSON.stringify({ title: 'Programa' }))
      .attach('arquivos', Buffer.from('MZ\x90\x00programa'), 'programa.exe');
    expect(bad.status).toBe(422);
    const res = await http()
      .post(`/v1/portal/contracts/${ids.contractA}/sent-documents`)
      .set(h)
      .field('dados', JSON.stringify({ title: 'Certidão trabalhista' }))
      .attach('arquivos', PDF, 'cndt.pdf');
    expect(res.status).toBe(201);
    st.spontaneous = res.body.id;
    const list = await http().get(`/v1/portal/contracts/${ids.contractA}/sent-documents`).set(h);
    expect(list.body.items.map((d: { id: string }) => d.id)).toContain(st.spontaneous);
    const work = await http()
      .get(`/v1/contracts/${ids.contractA}/portal-work`)
      .set(await internal(CONTRATOS));
    expect(work.body.documents.find((d: { id: string }) => d.id === st.spontaneous)).toMatchObject({
      reviewStatus: 'pendente',
      sentBy: expect.any(String),
    });
    // O documento da contratada não volta a ser oferecido para "disponibilizar".
    const sharing = await http()
      .get(`/v1/contracts/${ids.contractA}/portal-sharing`)
      .set(await internal(CONTRATOS));
    expect(sharing.body.candidates.map((c: { resourceId: string }) => c.resourceId)).not.toContain(
      st.spontaneous,
    );
  });
});

describe('medições e notas fiscais', () => {
  const st = { staff: '', measurement: '', hidden: '', submission: '', invoice: '' };
  const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
  const setProfile = (profile: string) =>
    owner.query('update contracts.portal_contract_grants set profile = $2 where id = $1', [
      ids.grantA,
      profile,
    ]);
  const measurement = async () =>
    (
      await one<{ id: string }>(
        `insert into contracts.contract_measurements (tenant_id, contract_id, period_start,
           period_end, status, registered_at, registered_by, technical_opinion, decided_at,
           decided_by, decision_opinion)
         values ($1, $2, current_date - 60, current_date - 31, 'devolvida', now(), $3,
           'Serviços conferidos.', now(), $3, 'Faltou o relatório fotográfico.') returning id`,
        [ids.norte, ids.contractA, st.staff],
      )
    ).id;

  beforeAll(async () => {
    st.staff = (
      await one<{ id: string }>('select id from core.users where email = $1', [CONTRATOS])
    ).id;
    st.measurement = await measurement();
    st.hidden = await measurement();
    await owner.query(
      `insert into contracts.portal_shares (tenant_id, contract_id, resource_type, resource_id,
         shared_by) values ($1, $2, 'measurement', $3, $4)`,
      [ids.norte, ids.contractA, st.measurement, st.staff],
    );
    await setProfile('atuacao');
  });
  afterAll(() => setProfile('consulta'));

  it('a contratada vê a medição devolvida com o motivo e envia documentos', async () => {
    const h = await external();
    expect((await http().get(`/v1/portal/measurements/${st.hidden}`).set(h)).status).toBe(404);
    const d = await http().get(`/v1/portal/measurements/${st.measurement}`).set(h);
    expect(d.status).toBe(200);
    expect(d.body).toMatchObject({
      status: 'devolvida',
      returnReason: 'Faltou o relatório fotográfico.',
      can: { send: true },
    });
    const sent = await http()
      .post(`/v1/portal/measurements/${st.measurement}/documents`)
      .set(h)
      .attach('arquivos', PDF, 'relatorio-fotografico.pdf');
    expect(sent.status).toBe(201);
    expect(sent.body.documents[0]).toMatchObject({
      reviewStatus: 'pendente',
      measurement: { id: st.measurement },
    });
    const contract = await http().get(`/v1/portal/contracts/${ids.contractA}`).set(h);
    const m = contract.body.measurements.find((x: { id: string }) => x.id === st.measurement);
    expect(m.returnReason).toBe('Faltou o relatório fotográfico.');
  });

  it('nota fiscal enviada não cria registro financeiro; consulta não envia', async () => {
    const h = await external();
    const before = await one<{ n: number }>('select count(*)::int as n from contracts.invoices');
    const hidden = await http()
      .post(`/v1/portal/contracts/${ids.contractA}/invoices`)
      .set(h)
      .field(
        'dados',
        JSON.stringify({
          number: '123',
          issuedOn: '2026-11-30',
          amount: '1500.00',
          measurementId: st.hidden,
        }),
      )
      .attach('arquivos', PDF, 'nf.pdf');
    expect(hidden.status).toBe(422);
    const res = await http()
      .post(`/v1/portal/contracts/${ids.contractA}/invoices`)
      .set(h)
      .field(
        'dados',
        JSON.stringify({
          number: '123',
          series: '1',
          issuedOn: '2026-11-30',
          amount: '1500.00',
          measurementId: st.measurement,
        }),
      )
      .attach('arquivos', PDF, 'nf-123.pdf');
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      number: '123',
      declaredAmount: '1500.00',
      registered: false,
      measurement: { id: st.measurement },
    });
    st.submission = res.body.id;
    const after = await one<{ n: number }>('select count(*)::int as n from contracts.invoices');
    expect(after.n).toBe(before.n);
    const review = await one<{ review_status: string }>(
      `select di.review_status from contracts.document_index di
       where di.contract_document_id = $1`,
      [res.body.documentId],
    );
    expect(review.review_status).toBe('nao_submetido');
    await setProfile('consulta');
    const denied = await http()
      .post(`/v1/portal/contracts/${ids.contractA}/invoices`)
      .set(h)
      .field('dados', JSON.stringify({ number: '124', issuedOn: '2026-11-30', amount: '10.00' }))
      .attach('arquivos', PDF, 'nf.pdf');
    expect(denied.status).toBe(403);
    await setProfile('atuacao');
  });

  it('o servidor registra a nota no financeiro e liga ao envio, uma vez só', async () => {
    const supplier = await one<{ supplier_id: string }>(
      'select supplier_id from contracts.contracts where id = $1',
      [ids.contractA],
    );
    st.invoice = (
      await one<{ id: string }>(
        `insert into contracts.invoices (tenant_id, contract_id, supplier_id, kind, number,
           issued_on, received_on, gross_amount)
         values ($1, $2, $3, 'nfe', '123', '2026-11-30', current_date, 1500) returning id`,
        [ids.norte, ids.contractA, supplier.supplier_id],
      )
    ).id;
    const staff = await internal(CONTRATOS);
    const work = await http().get(`/v1/contracts/${ids.contractA}/portal-work`).set(staff);
    expect(work.body.invoiceSubmissions[0]).toMatchObject({ id: st.submission, invoice: null });
    expect(work.body.documents.map((d: { kind: string }) => d.kind)).not.toContain('nota_fiscal');
    const denied = await http()
      .post(`/v1/portal-invoices/${st.submission}/link`)
      .set(await internal(CONSULTA))
      .send({ invoiceId: st.invoice });
    expect(denied.status).toBe(403);
    const finance = await internal(FINANCEIRO);
    const financeWork = await http().get(`/v1/contracts/${ids.contractA}/portal-work`).set(finance);
    expect(financeWork.body.can.linkInvoices).toBe(true);
    const linked = await http()
      .post(`/v1/portal-invoices/${st.submission}/link`)
      .set(finance)
      .send({ invoiceId: st.invoice });
    expect(linked.status).toBe(201);
    expect(linked.body).toMatchObject({ registered: true, invoice: { id: st.invoice } });
    const again = await http()
      .post(`/v1/portal-invoices/${st.submission}/link`)
      .set(finance)
      .send({ invoiceId: st.invoice });
    expect(again.status).toBe(409);
    const portal = await http()
      .get(`/v1/portal/contracts/${ids.contractA}/invoices`)
      .set(await external());
    expect(portal.body.items[0]).toMatchObject({ registered: true });
    expect(portal.body.items[0]).not.toHaveProperty('invoice');
    await expect(
      owner.query(
        `update contracts.portal_invoice_submissions set declared_amount = 1 where id = $1`,
        [st.submission],
      ),
    ).rejects.toThrow(/não mudam/);
  });
});

describe('avisos e preferências', () => {
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const notifier = () => app.get(PortalNotifier) as unknown as { env: Record<string, unknown> };
  let saved: Record<string, unknown>;
  const mails = async () =>
    (
      await owner.query<{ payload: { to: string; subject: string; text: string } }>(
        `select payload from core.outbox_events
         where event_type = 'core.notification.email_requested' and payload ->> 'to' = $1
         order by occurred_at desc, id desc`,
        [EXTERNAL_EMAIL],
      )
    ).rows.map((r) => r.payload);
  const newRequest = async (title: string, description: string) => {
    const res = await http()
      .post(`/v1/contracts/${ids.contractA}/contractor-requests`)
      .set(await internal(CONTRATOS))
      .send({ kind: 'esclarecimento', title, description, dueOn: day(10) });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  beforeAll(() => {
    const n = notifier();
    saved = n.env;
    n.env = {
      ...saved,
      PORTAL_EMAIL_ENABLED: true,
      PORTAL_APP_URL: 'https://portal.exemplo.invalid',
    };
  });
  afterAll(() => {
    notifier().env = saved;
  });

  it('nova solicitação gera um aviso por conta, sem duplicar, e o e-mail leva só aviso e link', async () => {
    const before = (await mails()).length;
    const id = await newRequest('Esclarecer a escala de trabalho', 'Conteúdo interno ZETA-123');
    const list = await http()
      .get('/v1/portal/notifications')
      .set(await external());
    expect(list.status).toBe(200);
    const mine = list.body.items.filter((n: { href: string }) => n.href === `/solicitacoes/${id}`);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ category: 'solicitacao', readAt: null });
    expect(list.body.unread).toBeGreaterThanOrEqual(1);
    const sent = await mails();
    expect(sent.length).toBe(before + 1);
    expect(sent[0]!.text).toContain(`https://portal.exemplo.invalid/solicitacoes/${id}`);
    expect(sent[0]!.text).not.toContain('ZETA-123');
    await expect(
      owner.query(
        `insert into contracts.portal_notifications
           (tenant_id, account_id, contract_id, category, title, href, dedupe_key)
         values ($1, $2, $3, 'solicitacao', 'Repetido', '/x', $4)`,
        [ids.norte, ids.accountId, ids.contractA, `solicitacao:${id}`],
      ),
    ).rejects.toThrow(/portal_notifications_once_key/);
  });

  it('preferência desligada não manda e-mail, mas o aviso continua no portal', async () => {
    const h = await external();
    const bad = await http()
      .put('/v1/portal/notification-preferences')
      .set(h)
      .send({ items: [{ category: 'financeiro', email: false }] });
    expect(bad.status).toBe(422);
    const put = await http()
      .put('/v1/portal/notification-preferences')
      .set(h)
      .send({ items: [{ category: 'solicitacao', email: false }] });
    expect(put.status).toBe(200);
    expect(put.body.emailAvailable).toBe(true);
    expect(put.body.items).toContainEqual(
      expect.objectContaining({ category: 'solicitacao', email: false }),
    );
    expect(put.body.items).toContainEqual(
      expect.objectContaining({ category: 'prazo', email: true }),
    );
    const before = (await mails()).length;
    const id = await newRequest('Esclarecer o horário do posto', 'Detalhes do pedido.');
    expect((await mails()).length).toBe(before);
    const row = await one<{ emailed: boolean }>(
      `select emailed from contracts.portal_notifications where href = $1`,
      [`/solicitacoes/${id}`],
    );
    expect(row.emailed).toBe(false);
  });

  it('marca como lido, um por um e todos; a leitura vale uma vez', async () => {
    const h = await external();
    const list = await http().get('/v1/portal/notifications?status=unread').set(h);
    const first = list.body.items[0];
    const read = await http().post(`/v1/portal/notifications/${first.id}/read`).set(h);
    expect(read.status).toBe(200);
    expect(read.body.readAt).not.toBeNull();
    const count = await http().get('/v1/portal/notifications/unread-count').set(h);
    expect(count.body.unread).toBe(list.body.unread - 1);
    const all = await http().post('/v1/portal/notifications/read-all').set(h);
    expect(all.body.updated).toBe(list.body.unread - 1);
    const zero = await http().get('/v1/portal/notifications/unread-count').set(h);
    expect(zero.body.unread).toBe(0);
    const missing = await http().post(`/v1/portal/notifications/${ids.contractA}/read`).set(h);
    expect(missing.status).toBe(404);
    await expect(
      owner.query(`update contracts.portal_notifications set read_at = now() where id = $1`, [
        first.id,
      ]),
    ).rejects.toThrow(/uma vez só/);
  });

  it('o órgão desligando o e-mail vence a preferência; o servidor tem preferências próprias', async () => {
    const staff = await internal(CONTRATOS);
    const status = await http().get('/v1/portal-settings/email-status').set(staff);
    expect(status.body).toEqual({ configured: true, available: true });
    await owner.query(
      `insert into core.tenant_settings (tenant_id, key, value) values ($1, 'contratos.alertas.email', 'false')`,
      [ids.norte],
    );
    try {
      const prefs = await http()
        .get('/v1/portal/notification-preferences')
        .set(await external());
      expect(prefs.body.emailAvailable).toBe(false);
      const before = (await mails()).length;
      await http()
        .post(`/v1/contracts/${ids.contractA}/obligations`)
        .set(staff)
        .send({
          title: 'Entregar relatório mensal de pessoal',
          criterion: 'Relatório entregue até o quinto dia útil',
          periodicity: 'unica',
          dueOn: day(20),
        })
        .expect(201);
      expect((await mails()).length).toBe(before);
    } finally {
      await owner.query(
        `delete from core.tenant_settings where tenant_id = $1 and key = 'contratos.alertas.email'`,
        [ids.norte],
      );
    }
    const mine = await http().get('/v1/notifications/preferences').set(staff);
    expect(mine.status).toBe(200);
    expect(mine.body.items).toContainEqual(
      expect.objectContaining({ category: 'contratos', email: true }),
    );
    const off = await http()
      .put('/v1/notifications/preferences')
      .set(staff)
      .send({ items: [{ category: 'contratos', email: false }] });
    expect(off.body.items).toContainEqual(
      expect.objectContaining({ category: 'contratos', email: false }),
    );
  });
});

describe('painel de campo', () => {
  it('mostra prazos, ocorrências e manifestações dos contratos da pessoa designada', async () => {
    const designated = await one<{ email: string }>(
      `select u.email from contracts.contract_designations d
       join core.memberships m on m.id = d.membership_id
       join core.users u on u.id = m.user_id
       where d.contract_id = $1 and d.revoked_at is null and m.status = 'active'
         and d.starts_on <= current_date and (d.ends_on is null or d.ends_on >= current_date)
       order by u.email limit 1`,
      [ids.contractA],
    );
    const due = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const req = await http()
      .post(`/v1/contracts/${ids.contractA}/contractor-requests`)
      .set(await internal(CONTRATOS))
      .send({
        kind: 'esclarecimento',
        title: 'Escala do feriado',
        description: 'Informar a escala do feriado.',
        dueOn: due,
      });
    expect(req.status).toBe(201);
    const res = await http()
      .get('/v1/me/field-panel')
      .set(await internal(designated.email));
    expect(res.status).toBe(200);
    expect(res.body.deadlines).toContainEqual(
      expect.objectContaining({
        kind: 'solicitacao',
        id: req.body.id,
        dueOn: due,
        overdue: false,
        href: `/contratos/${ids.contractA}/solicitacoes/${req.body.id}`,
      }),
    );
    expect(res.body.manifestations.some((m: { origin: string }) => m.origin === 'contratada')).toBe(
      true,
    );
    const outsider = await http()
      .get('/v1/me/field-panel')
      .set(await internal(CONSULTA));
    expect([200, 403]).toContain(outsider.status);
    if (outsider.status === 200) {
      expect(outsider.body.deadlines.some((d: { id: string }) => d.id === req.body.id)).toBe(false);
    }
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
        `insert into core.tenant_settings (tenant_id, key, value)
         values ($1, 'contracts.portal', '{"daysAfterEnd": 5}'::jsonb)
         on conflict (tenant_id, key) do update set value = excluded.value`,
        [ids.norte],
      );
      expect((await http().get(`/v1/portal/contracts/${ids.contractA}`).set(h)).status).toBe(404);
      await client.query(
        `update core.tenant_settings set value = '{"daysAfterEnd": 30}'::jsonb
         where tenant_id = $1 and key = 'contracts.portal'`,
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
