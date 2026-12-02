import 'reflect-metadata';
import { Readable } from 'node:stream';
import { type INestApplication, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { devSubject, fictitiousCnpj } from '@nexmind/database/seed';
import { startTestDatabase, type TestDatabase } from '@nexmind/database/testing';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConfigModule } from './config/config.module';
import { JWKS_RESOLVER } from './core/auth/jwt-verifier.service';
import { CoreModule } from './core/core.module';
import { OBJECT_STORAGE, type ObjectStorage } from './core/files/object-storage';
import { DatabaseModule } from './infra/database/database.module';
import { ContractsModule } from './products/contracts/contracts.module';

/**
 * Fase 03: isolamento entre órgãos e acesso indevido, rota por rota.
 * Um órgão (Sul), mesmo com as permissões certas, não lê nem altera nada do outro (Norte);
 * um perfil sem a permissão (fiscal técnico) não altera nada no próprio órgão; sem token, 401.
 */

const ISSUER = 'http://keycloak.test/realms/nexmind';
const AUDIENCE = 'api';
const REASON = 'Tentativa registrada pelo teste de isolamento';
const PDF = Buffer.from('%PDF-1.7\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n');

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

const SUL_ADMIN = 'admin@sul.exemplo.invalid';
const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';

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

type Method = 'get' | 'post' | 'patch';
interface Call {
  name: string;
  method: Method;
  url: () => string;
  body?: () => object;
  multipart?: boolean;
}

async function send(email: string | null, c: Call) {
  const r = request(app.getHttpServer())[c.method](c.url());
  if (email) r.set(await auth(email));
  if (c.multipart) {
    return r.field('dados', JSON.stringify(c.body?.() ?? {})).attach('arquivo', PDF, 'x.pdf');
  }
  return c.body ? r.send(c.body()) : r;
}

const ids = {} as Record<
  'org' | 'unit' | 'membership' | 'role' | 'sulRole' | 'supplier' | 'contact' | 'bank' | 'document',
  string
>;

/** Retrato das linhas do Norte que as tentativas poderiam ter alterado. */
async function northFingerprint(): Promise<string> {
  const { rows } = await owner.query<{ fp: string }>(
    `select md5(string_agg(t, '|' order by t)) as fp from (
       select 'o' || id || name || status || updated_at from core.organizations where tenant_id = $1
       union all select 'u' || id || name || status || updated_at from core.organizational_units where tenant_id = $1
       union all select 'm' || id || status || coalesce(job_title, '') || updated_at from core.memberships where tenant_id = $1
       union all select 'r' || id || name || coalesce(description, '') || coalesce(archived_at::text, '') from core.roles where tenant_id = $1
       union all select 'g' || id from core.user_roles where tenant_id = $1
       union all select 's' || id || name || updated_at from contracts.suppliers where tenant_id = $1
       union all select 'c' || id || name || coalesce(deleted_at::text, '') from contracts.supplier_contacts where tenant_id = $1
       union all select 'b' || id || is_primary || coalesce(deleted_at::text, '') from contracts.supplier_bank_accounts where tenant_id = $1
       union all select 'd' || id || status || coalesce(valid_until::text, '') || coalesce(deleted_at::text, '') from contracts.supplier_documents where tenant_id = $1
     ) x(t)`,
    [norteTenant],
  );
  return rows[0]!.fp;
}
let norteTenant = '';

const READS: Call[] = [
  { name: 'entidade', method: 'get', url: () => `/v1/organizations/${ids.org}` },
  { name: 'unidade', method: 'get', url: () => `/v1/org-units/${ids.unit}` },
  { name: 'usuário', method: 'get', url: () => `/v1/users/${ids.membership}` },
  { name: 'perfil', method: 'get', url: () => `/v1/roles/${ids.role}` },
  { name: 'fornecedor', method: 'get', url: () => `/v1/suppliers/${ids.supplier}` },
  {
    name: 'contas do fornecedor',
    method: 'get',
    url: () => `/v1/suppliers/${ids.supplier}/bank-accounts?revelar=true`,
  },
  {
    name: 'documentos do fornecedor',
    method: 'get',
    url: () => `/v1/suppliers/${ids.supplier}/documents`,
  },
  {
    name: 'arquivo do documento',
    method: 'get',
    url: () => `/v1/supplier-documents/${ids.document}/file`,
  },
  {
    name: 'histórico do fornecedor',
    method: 'get',
    url: () => `/v1/suppliers/${ids.supplier}/history`,
  },
];

const reason = () => ({ reason: REASON });
const WRITES: Call[] = [
  {
    name: 'alterar entidade',
    method: 'patch',
    url: () => `/v1/organizations/${ids.org}`,
    body: () => ({ name: 'Invadida', reason: REASON }),
  },
  {
    name: 'inativar entidade',
    method: 'post',
    url: () => `/v1/organizations/${ids.org}/status`,
    body: () => ({ status: 'inactive', reason: REASON }),
  },
  {
    name: 'alterar unidade',
    method: 'patch',
    url: () => `/v1/org-units/${ids.unit}`,
    body: () => ({ name: 'Unidade invadida' }),
  },
  {
    name: 'arquivar unidade',
    method: 'post',
    url: () => `/v1/org-units/${ids.unit}/archive`,
    body: reason,
  },
  {
    name: 'alterar usuário',
    method: 'patch',
    url: () => `/v1/users/${ids.membership}`,
    body: () => ({ jobTitle: 'Invadido' }),
  },
  {
    name: 'suspender usuário',
    method: 'post',
    url: () => `/v1/users/${ids.membership}/status`,
    body: () => ({ status: 'suspended', reason: REASON }),
  },
  {
    name: 'atribuir perfil',
    method: 'post',
    url: () => `/v1/users/${ids.membership}/roles`,
    body: () => ({ grant: { roleId: ids.sulRole }, reason: REASON }),
  },
  {
    name: 'alterar perfil',
    method: 'patch',
    url: () => `/v1/roles/${ids.role}`,
    body: () => ({ description: 'Invadido', reason: REASON }),
  },
  {
    name: 'arquivar perfil',
    method: 'post',
    url: () => `/v1/roles/${ids.role}/archive`,
    body: reason,
  },
  {
    name: 'alterar fornecedor',
    method: 'patch',
    url: () => `/v1/suppliers/${ids.supplier}`,
    body: () => ({ name: 'Fornecedor invadido' }),
  },
  {
    name: 'incluir contato',
    method: 'post',
    url: () => `/v1/suppliers/${ids.supplier}/contacts`,
    body: () => ({ kind: 'comercial', name: 'Intruso' }),
  },
  {
    name: 'alterar contato',
    method: 'patch',
    url: () => `/v1/supplier-contacts/${ids.contact}`,
    body: () => ({ name: 'Intruso' }),
  },
  {
    name: 'excluir contato',
    method: 'post',
    url: () => `/v1/supplier-contacts/${ids.contact}/remove`,
    body: reason,
  },
  {
    name: 'incluir conta',
    method: 'post',
    url: () => `/v1/suppliers/${ids.supplier}/bank-accounts`,
    body: () => ({
      bankCode: '001',
      accountType: 'corrente',
      branch: '1',
      account: '12',
      reason: REASON,
    }),
  },
  {
    name: 'conta principal',
    method: 'post',
    url: () => `/v1/supplier-bank-accounts/${ids.bank}/primary`,
    body: reason,
  },
  {
    name: 'excluir conta',
    method: 'post',
    url: () => `/v1/supplier-bank-accounts/${ids.bank}/remove`,
    body: reason,
  },
  {
    name: 'incluir documento',
    method: 'post',
    url: () => `/v1/suppliers/${ids.supplier}/documents`,
    body: () => ({ kind: 'outro' }),
    multipart: true,
  },
  {
    name: 'alterar documento',
    method: 'patch',
    url: () => `/v1/supplier-documents/${ids.document}`,
    body: () => ({ kind: 'cndt', validUntil: '2099-12-31' }),
  },
  {
    name: 'excluir documento',
    method: 'post',
    url: () => `/v1/supplier-documents/${ids.document}/remove`,
    body: reason,
  },
];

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
    DATA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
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
    .useValue(new MemoryStorage())
    .compile();
  app = moduleRef.createNestApplication();
  app.enableVersioning({ type: VersioningType.URI });
  await app.init();
  owner = new pg.Pool({ connectionString: db.superuserUrl, max: 1 });

  const q = async (sql: string, params: unknown[] = []) =>
    (await owner.query<Record<string, string>>(sql, params)).rows[0]!;
  norteTenant = (await q(`select id from core.tenants where slug = 'exemplo-norte'`)).id!;
  const sulTenant = (await q(`select id from core.tenants where slug = 'exemplo-sul'`)).id!;
  ids.org = (
    await q(`select id from core.organizations where tenant_id = $1 and not is_primary limit 1`, [
      norteTenant,
    ])
  ).id!;
  ids.unit = (
    await q(`select id from core.organizational_units where tenant_id = $1 limit 1`, [norteTenant])
  ).id!;
  ids.membership = (
    await q(
      `select m.id from core.memberships m join core.users u on u.id = m.user_id
       where m.tenant_id = $1 and u.email = 'fiscal.setorial@norte.exemplo.invalid'`,
      [norteTenant],
    )
  ).id!;
  ids.role = (
    await q(`select id from core.roles where tenant_id = $1 and code = 'viewer'`, [norteTenant])
  ).id!;
  ids.sulRole = (
    await q(`select id from core.roles where tenant_id = $1 and code = 'viewer'`, [sulTenant])
  ).id!;

  // o administrador do Sul ganha também os perfis de cadastro de fornecedor e financeiro:
  // assim a recusa vem do isolamento entre órgãos, e não da falta de permissão
  await owner.query(
    `insert into core.user_roles (tenant_id, membership_id, role_id)
     select m.tenant_id, m.id, r.id
     from core.memberships m join core.users u on u.id = m.user_id
     join core.roles r on r.tenant_id = m.tenant_id and r.code in ('contracts_office', 'finance')
     where m.tenant_id = $1 and u.email = $2`,
    [sulTenant, SUL_ADMIN],
  );

  // dados do Norte criados pela própria API
  const norte = async (email: string, c: Call) => {
    const res = await send(email, c);
    expect(res.status, `${c.name}: ${JSON.stringify(res.body)}`).toBe(201);
    return res.body.id as string;
  };
  ids.supplier = await norte('contratos@norte.exemplo.invalid', {
    name: 'fornecedor',
    method: 'post',
    url: () => '/v1/suppliers',
    body: () => ({
      personType: 'pj',
      document: fictitiousCnpj('990301000001'),
      name: '[FICTÍCIO] Fornecedor do teste de isolamento',
    }),
  });
  ids.contact = await norte(
    'contratos@norte.exemplo.invalid',
    WRITES.find((w) => w.name === 'incluir contato')!,
  );
  ids.bank = await norte(
    'financeiro@norte.exemplo.invalid',
    WRITES.find((w) => w.name === 'incluir conta')!,
  );
  ids.document = await norte('contratos@norte.exemplo.invalid', {
    ...WRITES.find((w) => w.name === 'incluir documento')!,
    body: () => ({ kind: 'cndt', validUntil: '2099-12-31' }),
  });
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await db?.stop();
});

describe('fase 03: isolamento entre órgãos', () => {
  it.each(READS.map((c) => [c.name, c]))('outro órgão não lê: %s', async (_n, c) => {
    const res = await send(SUL_ADMIN, c as Call);
    expect(res.status).toBe(404);
  });

  it('a lista e o histórico de outro órgão não trazem nada do Norte', async () => {
    const users = await send(SUL_ADMIN, {
      name: 'usuários',
      method: 'get',
      url: () => '/v1/users?pageSize=100',
    });
    expect(users.body.items.map((u: { membershipId: string }) => u.membershipId)).not.toContain(
      ids.membership,
    );
    const history = await send(SUL_ADMIN, {
      name: 'histórico',
      method: 'get',
      url: () => `/v1/roles/history?membershipId=${ids.membership}`,
    });
    expect(history.status).toBe(200);
    expect(history.body.items).toHaveLength(0);
    const units = await send(SUL_ADMIN, {
      name: 'unidades',
      method: 'get',
      url: () => '/v1/org-units',
    });
    expect(units.body.items.map((u: { id: string }) => u.id)).not.toContain(ids.unit);
  });

  it('outro órgão, mesmo com as permissões, não altera nada do Norte', async () => {
    const before = await northFingerprint();
    for (const c of WRITES) {
      const res = await send(SUL_ADMIN, c);
      // o recurso do outro órgão simplesmente não existe para quem chama
      expect(res.status, `${c.name} → ${JSON.stringify(res.body)}`).toBe(404);
    }
    expect(await northFingerprint()).toBe(before);
  });
});

describe('fase 03: acesso indevido no próprio órgão', () => {
  it('perfil sem permissão (fiscal técnico) recebe 403 em toda alteração', async () => {
    const before = await northFingerprint();
    for (const c of WRITES) {
      const res = await send(FISCAL, c);
      expect(res.status, `${c.name} → ${JSON.stringify(res.body)}`).toBe(403);
    }
    expect(await northFingerprint()).toBe(before);
  });

  it('sem token, 401 em leitura e escrita', async () => {
    for (const c of [...READS, ...WRITES]) {
      const res = await send(null, c);
      expect(res.status, c.name).toBe(401);
    }
  });
});
