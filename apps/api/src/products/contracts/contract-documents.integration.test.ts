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

const PDF = Buffer.from('%PDF-1.7\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n');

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
const post = async (email: string, url: string, body: object = {}) =>
  http()
    .post(url)
    .set(await auth(email))
    .send(body);
const upload = async (
  email: string,
  url: string,
  data: object,
  file?: { buf: Buffer; name: string },
) => {
  const r = http()
    .post(url)
    .set(await auth(email))
    .field('dados', JSON.stringify(data));
  return file ? r.attach('arquivo', file.buf, file.name) : r;
};

/** Fase 04, entrega 3: documentos versionados e substituição de gestores e fiscais. */
const CONTRATOS = 'contratos@norte.exemplo.invalid';
const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';
const FINANCEIRO = 'financeiro@norte.exemplo.invalid';
const SUL = 'admin@sul.exemplo.invalid';
const REASON = 'Versão corrigida enviada pela procuradoria (teste)';

let contractId = '';
let semed = '';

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
  semed = (
    await one<{ id: string }>(
      `select u.id from core.organizational_units u join core.tenants t on t.id = u.tenant_id
       where t.slug = 'exemplo-norte' and u.acronym = 'SEMED'`,
    )
  ).id;
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await db?.stop();
});

const events = async (type: string) =>
  (await get(CONTRATOS, `/v1/contracts/${contractId}/events?limit=200`)).body.items.filter(
    (e: { type: string }) => e.type === type,
  );

describe('documentos do contrato', () => {
  let v1 = '';
  let v2 = '';

  it('anexa o contrato assinado com hash, e o arquivo é obrigatório', async () => {
    const meta = {
      kind: 'contrato_assinado',
      title: 'Contrato 014/2026',
      documentDate: '2026-08-01',
    };
    const semArquivo = await upload(CONTRATOS, `/v1/contracts/${contractId}/documents`, meta);
    expect(semArquivo.status).toBe(422);
    expect(semArquivo.body.errors[0].field).toBe('arquivo');

    const res = await upload(CONTRATOS, `/v1/contracts/${contractId}/documents`, meta, {
      buf: PDF,
      name: 'contrato-assinado.pdf',
    });
    expect(res.status).toBe(201);
    expect(res.body.version).toBe(1);
    v1 = res.body.id;

    const list = await get(CONTRATOS, `/v1/contracts/${contractId}/documents`);
    const doc = list.body.items.find((d: { id: string }) => d.id === v1);
    expect(doc).toMatchObject({ status: 'current', version: 1, kind: 'contrato_assinado' });
    expect(doc.file.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(doc.file.name).toBe('contrato-assinado.pdf');
    const added = await events('document_added');
    expect(added.some((e: { documentId: string }) => e.documentId === v1)).toBe(true);
  });

  it('recusa formato que não é PDF, PNG ou JPEG', async () => {
    const res = await upload(
      CONTRATOS,
      `/v1/contracts/${contractId}/documents`,
      { kind: 'outro', title: 'Planilha' },
      { buf: Buffer.from('a;b;c\n1;2;3\n'), name: 'planilha.csv' },
    );
    expect(res.status).toBe(422);
  });

  it('nova versão substitui a anterior sem apagar, com motivo', async () => {
    const url = `/v1/contracts/${contractId}/documents`;
    const semMotivo = await upload(
      CONTRATOS,
      url,
      { kind: 'contrato_assinado', title: 'Contrato 014/2026', supersedesId: v1 },
      { buf: PDF, name: 'v2.pdf' },
    );
    expect(semMotivo.status).toBe(422);
    const outroTipo = await upload(
      CONTRATOS,
      url,
      { kind: 'edital', title: 'Edital', supersedesId: v1, reason: REASON },
      { buf: PDF, name: 'v2.pdf' },
    );
    expect(outroTipo.status).toBe(422);

    const res = await upload(
      CONTRATOS,
      url,
      { kind: 'contrato_assinado', title: 'Contrato 014/2026', supersedesId: v1, reason: REASON },
      { buf: PDF, name: 'v2.pdf' },
    );
    expect(res.status).toBe(201);
    expect(res.body.version).toBe(2);
    v2 = res.body.id;

    const vigentes = (await get(CONTRATOS, url)).body.items.map((d: { id: string }) => d.id);
    expect(vigentes).toContain(v2);
    expect(vigentes).not.toContain(v1);
    const todas = (await get(CONTRATOS, `${url}?todas=true`)).body.items;
    expect(todas.find((d: { id: string }) => d.id === v1).status).toBe('superseded');
    const versions = (await get(CONTRATOS, `/v1/contract-documents/${v1}/versions`)).body.items;
    expect(versions.map((d: { version: number }) => d.version)).toEqual([2, 1]);

    // A versão antiga não pode ser substituída de novo.
    const deNovo = await upload(
      CONTRATOS,
      url,
      { kind: 'contrato_assinado', title: 'x', supersedesId: v1, reason: REASON },
      { buf: PDF, name: 'v3.pdf' },
    );
    expect(deNovo.status).toBe(422);
    expect((await events('document_replaced')).length).toBeGreaterThan(0);
  });

  it('baixa o arquivo pela API, com nome e tipo', async () => {
    const res = await get(CONTRATOS, `/v1/contract-documents/${v1}/file`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toContain("filename*=UTF-8''contrato-assinado.pdf");
  });

  it('cancelar a versão vigente devolve a anterior; nada some', async () => {
    const semMotivo = await post(CONTRATOS, `/v1/contract-documents/${v2}/cancel`, {});
    expect(semMotivo.status).toBe(422);
    const res = await post(CONTRATOS, `/v1/contract-documents/${v2}/cancel`, { reason: REASON });
    expect(res.status).toBe(201);
    const todas = (await get(CONTRATOS, `/v1/contracts/${contractId}/documents?todas=true`)).body
      .items;
    expect(todas.find((d: { id: string }) => d.id === v2)).toMatchObject({
      status: 'cancelled',
      statusReason: REASON,
    });
    expect(todas.find((d: { id: string }) => d.id === v1).status).toBe('current');
    const again = await post(CONTRATOS, `/v1/contract-documents/${v2}/cancel`, { reason: REASON });
    expect(again.status).toBe(409);
    expect((await events('document_cancelled')).length).toBe(1);
  });

  it('quem não gerencia documentos não anexa; quem não lê documentos não lista', async () => {
    const res = await upload(
      FISCAL,
      `/v1/contracts/${contractId}/documents`,
      { kind: 'outro', title: 'Tentativa' },
      { buf: PDF, name: 'x.pdf' },
    );
    expect(res.status).toBe(403);
    const leitura = await get(FISCAL, `/v1/contracts/${contractId}/documents`);
    expect(leitura.status).toBe(200);
  });

  it('outro órgão recebe 404 na lista, no arquivo, nas versões e no cancelamento', async () => {
    // O administrador do outro órgão ganha permissão de gerenciar documentos lá: mesmo assim,
    // os documentos daqui não existem para ele.
    await owner.query(`
      insert into core.role_permissions (tenant_id, role_id, permission_id)
      select r.tenant_id, r.id, p.id
      from core.roles r join core.tenants t on t.id = r.tenant_id
      cross join core.permissions p
      where t.slug = 'exemplo-sul' and r.code = 'tenant_admin'
        and p.code in ('contracts:document:manage', 'contracts:document:read')
      on conflict do nothing`);
    expect((await get(SUL, `/v1/contracts/${contractId}/documents`)).status).toBe(404);
    expect((await get(SUL, `/v1/contract-documents/${v1}/file`)).status).toBe(404);
    expect((await get(SUL, `/v1/contract-documents/${v1}/versions`)).status).toBe(404);
    expect(
      (await post(SUL, `/v1/contract-documents/${v1}/cancel`, { reason: REASON })).status,
    ).toBe(404);
  });
});

describe('substituição de gestores e fiscais', () => {
  it('encerra a designação anterior na véspera e liga as duas no histórico', async () => {
    const before = (await get(CONTRATOS, `/v1/contracts/${contractId}`)).body;
    const manager = before.designations.find(
      (d: { role: string; state: string }) => d.role === 'manager' && d.state === 'vigente',
    );
    expect(manager).toBeTruthy();
    const members = (await get(CONTRATOS, '/v1/designations/members')).body.items;
    const substitute = members.find(
      (m: { membershipId: string }) => m.membershipId !== manager.membershipId,
    );
    const portaria = await upload(
      CONTRATOS,
      `/v1/contracts/${contractId}/documents`,
      { kind: 'portaria_designacao', title: 'Portaria 200/2026' },
      { buf: PDF, name: 'portaria.pdf' },
    );
    expect(portaria.status).toBe(201);

    const startsOn = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const res = await post(CONTRATOS, `/v1/contracts/${contractId}/designations`, {
      membershipId: substitute.membershipId,
      role: 'manager',
      startsOn,
      designatedOn: startsOn,
      actNumber: 'Portaria 200/2026',
      actDocumentId: portaria.body.id,
      orgUnitId: semed,
      replacesDesignationId: manager.id,
      reason: 'Servidor anterior removido para outra secretaria (teste)',
    });
    expect(res.status).toBe(201);

    const after = (await get(CONTRATOS, `/v1/contracts/${contractId}`)).body;
    const old = after.designations.find((d: { id: string }) => d.id === manager.id);
    const neu = after.designations.find((d: { id: string }) => d.id === res.body.id);
    const yesterday = new Date(`${startsOn}T00:00:00Z`);
    yesterday.setUTCDate(yesterday.getUTCDate() - 1);
    expect(old.endsOn).toBe(yesterday.toISOString().slice(0, 10));
    expect(old.replacedByDesignationId).toBe(res.body.id);
    expect(neu).toMatchObject({
      replacesDesignationId: manager.id,
      state: 'futura',
      actDocumentId: portaria.body.id,
      orgUnit: { id: semed },
    });
    const replaced = await events('designation_replaced');
    expect(replaced[0].description).toContain('substitui');
    expect(replaced[0].documentId).toBe(portaria.body.id);

    // A portaria em uso não pode ser cancelada.
    const cancel = await post(CONTRATOS, `/v1/contract-documents/${portaria.body.id}/cancel`, {
      reason: REASON,
    });
    expect(cancel.status).toBe(409);

    // Não se substitui duas vezes a mesma designação.
    const twice = await post(CONTRATOS, `/v1/contracts/${contractId}/designations`, {
      membershipId: substitute.membershipId,
      role: 'manager',
      startsOn,
      replacesDesignationId: manager.id,
      reason: 'Tentativa repetida (teste)',
    });
    expect(twice.status).toBe(422);
  });

  it('a substituição exige a mesma função e outro servidor', async () => {
    const d = (await get(CONTRATOS, `/v1/contracts/${contractId}`)).body.designations.find(
      (x: { role: string; state: string }) =>
        x.role === 'technical_inspector' && x.state === 'vigente',
    );
    const startsOn = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    const wrongRole = await post(CONTRATOS, `/v1/contracts/${contractId}/designations`, {
      membershipId: d.membershipId,
      role: 'manager',
      startsOn,
      replacesDesignationId: d.id,
      reason: 'Função diferente (teste)',
    });
    expect(wrongRole.status).toBe(422);
    expect(wrongRole.body.errors[0].field).toBe('replacesDesignationId');
    const samePerson = await post(CONTRATOS, `/v1/contracts/${contractId}/designations`, {
      membershipId: d.membershipId,
      role: 'technical_inspector',
      startsOn,
      replacesDesignationId: d.id,
      reason: 'Mesmo servidor (teste)',
    });
    expect(samePerson.status).toBe(422);
    expect(samePerson.body.errors[0].field).toBe('membershipId');
  });

  it('financeiro, sem gerenciar designações, recebe 403', async () => {
    const res = await post(FINANCEIRO, `/v1/contracts/${contractId}/designations`, {
      membershipId: '00000000-0000-7000-8000-000000000000',
      role: 'manager',
      startsOn: '2026-12-10',
      reason: 'Sem permissão (teste)',
    });
    expect(res.status).toBe(403);
  });
});
