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

const CONTRATOS = 'contratos@norte.exemplo.invalid';
const FINANCEIRO = 'financeiro@norte.exemplo.invalid';
const CONSULTA_SUL = 'admin@sul.exemplo.invalid';
const REASON = 'Atualização cadastral solicitada (teste)';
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
const patch = async (email: string, url: string, body: object) =>
  http()
    .patch(url)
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
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await db?.stop();
});

let supplierId: string;

describe('cadastro completo do fornecedor', () => {
  it('cadastra com inscrições e endereço; CEP inválido é 422; duplicado é 409', async () => {
    const body = {
      personType: 'pj',
      document: fictitiousCnpj('990007000001'),
      name: '[FICTÍCIO] Papelaria Central Ltda',
      tradeName: 'Papelaria Central',
      stateRegistration: '24.000.000-1',
      municipalRegistration: '12345',
      street: 'Av. Fictícia',
      streetNumber: '200',
      district: 'Centro',
      postalCode: '69301-000',
      city: 'Exemplo do Norte',
      uf: 'RR',
    };
    const bad = await post(CONTRATOS, '/v1/suppliers', { ...body, postalCode: '123' });
    expect(bad.status).toBe(422);
    const res = await post(CONTRATOS, '/v1/suppliers', body);
    expect(res.status).toBe(201);
    supplierId = res.body.id;
    expect((await post(CONTRATOS, '/v1/suppliers', body)).status).toBe(409);
    const detail = await get(CONTRATOS, `/v1/suppliers/${supplierId}`);
    expect(detail.body).toMatchObject({
      stateRegistration: '24.000.000-1',
      postalCode: '69301000',
      contacts: [],
      bankAccounts: [],
      documents: [],
    });
  });

  it('lista ordenada pelo nome em ordem decrescente', async () => {
    const res = await get(CONTRATOS, '/v1/suppliers?ordem=nome&direcao=desc');
    const names = res.body.items.map((s: { name: string }) => s.name);
    expect(names).toEqual([...names].sort((a: string, b: string) => b.localeCompare(a, 'pt-BR')));
  });

  it('contatos e representantes: inclui, altera e exclui com motivo', async () => {
    const add = await post(CONTRATOS, `/v1/suppliers/${supplierId}/contacts`, {
      kind: 'representante_legal',
      name: '[FICTÍCIO] Rita Representante',
      email: 'rita@papelaria.exemplo.invalid',
    });
    expect(add.status).toBe(201);
    const upd = await patch(CONTRATOS, `/v1/supplier-contacts/${add.body.id}`, {
      phone: '(95) 3333-3333',
    });
    expect(upd.status).toBe(200);
    const noReason = await post(CONTRATOS, `/v1/supplier-contacts/${add.body.id}/remove`, {});
    expect(noReason.status).toBe(422);
    const other = await post(CONTRATOS, `/v1/suppliers/${supplierId}/contacts`, {
      kind: 'comercial',
      name: '[FICTÍCIO] Carlos Comercial',
    });
    await post(CONTRATOS, `/v1/supplier-contacts/${other.body.id}/remove`, { reason: REASON });
    const detail = await get(CONTRATOS, `/v1/suppliers/${supplierId}`);
    expect(detail.body.contacts).toHaveLength(1);
    expect(detail.body.contacts[0]).toMatchObject({
      kind: 'representante_legal',
      phone: '(95) 3333-3333',
    });
  });
});

describe('dados bancários', () => {
  it('só o financeiro cadastra; a conta fica cifrada e mascarada', async () => {
    const body = {
      bankCode: '001',
      bankName: 'Banco do Brasil',
      accountType: 'corrente',
      branch: '1234-5',
      account: '98765-4',
      pixKey: 'financeiro@papelaria.exemplo.invalid',
      reason: REASON,
    };
    expect((await post(CONTRATOS, `/v1/suppliers/${supplierId}/bank-accounts`, body)).status).toBe(
      403,
    );
    const res = await post(FINANCEIRO, `/v1/suppliers/${supplierId}/bank-accounts`, body);
    expect(res.status).toBe(201);

    const { rows } = await owner.query(
      `select branch_encrypted, account_encrypted, account_last4, is_primary
       from contracts.supplier_bank_accounts where id = $1`,
      [res.body.id],
    );
    expect(rows[0].account_encrypted).toMatch(/^v2\.k1\./);
    expect(JSON.stringify(rows[0])).not.toContain('98765');
    expect(rows[0].account_last4).toBe('7654');
    expect(rows[0].is_primary).toBe(true);

    const detail = await get(CONTRATOS, `/v1/suppliers/${supplierId}`);
    expect(detail.body.bankAccounts[0]).toMatchObject({ account: '••••7654', masked: true });
  });

  it('revelar a conta exige permissão do financeiro e fica na auditoria', async () => {
    const denied = await get(CONTRATOS, `/v1/suppliers/${supplierId}/bank-accounts?revelar=true`);
    expect(denied.status).toBe(403);
    const open = await get(FINANCEIRO, `/v1/suppliers/${supplierId}/bank-accounts?revelar=true`);
    expect(open.body.items[0]).toMatchObject({
      branch: '1234-5',
      account: '98765-4',
      masked: false,
    });
    const history = await get(CONTRATOS, `/v1/suppliers/${supplierId}/history`);
    const actions = history.body.items.map((h: { action: string }) => h.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'supplier.created',
        'supplier_contact.created',
        'supplier_contact.removed',
        'supplier_bank_account.created',
        'supplier_bank_account.revealed',
      ]),
    );
    // A trilha nunca guarda o número da conta.
    expect(JSON.stringify(history.body)).not.toContain('98765');
  });
});

describe('documentos e certidões', () => {
  let cndtId: string;

  it('anexa certidão em PDF, guarda o hash e calcula a situação', async () => {
    const res = await upload(
      CONTRATOS,
      `/v1/suppliers/${supplierId}/documents`,
      { kind: 'cndt', number: 'CNDT-1', issuedOn: '2026-11-01', validUntil: '2027-04-29' },
      { buf: PDF, name: 'cndt.pdf' },
    );
    expect(res.status).toBe(201);
    cndtId = res.body.id;
    const { rows } = await owner.query(
      `select sha256, size_bytes, mime_type from core.files where id = $1`,
      [res.body.fileId],
    );
    expect(rows[0]).toMatchObject({ mime_type: 'application/pdf', size_bytes: String(PDF.length) });
    expect(rows[0].sha256).toMatch(/^[0-9a-f]{64}$/);
    const docs = await get(CONTRATOS, `/v1/suppliers/${supplierId}/documents`);
    expect(docs.body.items[0]).toMatchObject({ kind: 'cndt', situation: 'valid' });
  });

  it('baixa o mesmo conteúdo que foi enviado', async () => {
    const res = await http()
      .get(`/v1/supplier-documents/${cndtId}/file`)
      .set(await auth(FINANCEIRO))
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(Buffer.compare(res.body as Buffer, PDF)).toBe(0);
  });

  it('certidão sem validade e arquivo que não é PDF/imagem são recusados', async () => {
    const noValidity = await upload(CONTRATOS, `/v1/suppliers/${supplierId}/documents`, {
      kind: 'crf_fgts',
    });
    expect(noValidity.status).toBe(422);
    expect(noValidity.body.errors[0].field).toBe('validUntil');
    const exe = await upload(
      CONTRATOS,
      `/v1/suppliers/${supplierId}/documents`,
      { kind: 'contrato_social' },
      { buf: Buffer.from('MZ\x90\x00fake'), name: 'contrato.pdf' },
    );
    expect(exe.status).toBe(422);
    expect(exe.body.errors[0].field).toBe('arquivo');
  });

  it('a nova certidão do mesmo tipo substitui a anterior; vencida entra nos alertas', async () => {
    const res = await upload(CONTRATOS, `/v1/suppliers/${supplierId}/documents`, {
      kind: 'cndt',
      number: 'CNDT-2',
      issuedOn: '2026-01-01',
      validUntil: '2026-06-30',
    });
    expect(res.status).toBe(201);
    const docs = await get(CONTRATOS, `/v1/suppliers/${supplierId}/documents`);
    const byNumber = Object.fromEntries(
      docs.body.items.map((d: { number: string; situation: string }) => [d.number, d.situation]),
    );
    expect(byNumber).toEqual({ 'CNDT-1': 'superseded', 'CNDT-2': 'expired' });

    // Fase 10: a certidão nova encadeia a anterior e as duas compartilham o protocolo no índice.
    const chain = await owner.query<{ number: string; version: number; protocol: string }>(
      `select d.number, d.version, i.protocol from contracts.supplier_documents d
       join contracts.document_index i on i.supplier_document_id = d.id
       where d.supplier_id = $1 and d.kind = 'cndt' order by d.version`,
      [supplierId],
    );
    expect(chain.rows.map((r) => [r.number, r.version])).toEqual([
      ['CNDT-1', 1],
      ['CNDT-2', 2],
    ]);
    expect(chain.rows[0]!.protocol).toBe(chain.rows[1]!.protocol);

    const detail = await get(CONTRATOS, `/v1/suppliers/${supplierId}`);
    expect(detail.body.documentAlerts).toEqual({ expired: 1, expiring: 0 });
    const filtered = await get(CONTRATOS, '/v1/suppliers?certidoes=vencidas');
    expect(filtered.body.items.map((s: { id: string }) => s.id)).toContain(supplierId);
    const alerts = await get(CONTRATOS, '/v1/dashboard/alerts');
    expect(alerts.body.items.map((a: { key: string }) => a.key)).toContain(
      'suppliers.certificates_expired',
    );
    expect(alerts.body.unavailable).not.toContain('Certidões vencidas');
  });

  it('quem não gerencia documentos não anexa; outro órgão não vê nem baixa', async () => {
    const denied = await upload(FINANCEIRO, `/v1/suppliers/${supplierId}/documents`, {
      kind: 'outro',
    });
    expect(denied.status).toBe(403);
    expect((await get(CONSULTA_SUL, `/v1/suppliers/${supplierId}/documents`)).status).toBe(404);
    expect((await get(CONSULTA_SUL, `/v1/supplier-documents/${cndtId}/file`)).status).toBe(404);
    expect((await get(CONSULTA_SUL, `/v1/suppliers/${supplierId}/history`)).status).toBe(404);
  });
});
