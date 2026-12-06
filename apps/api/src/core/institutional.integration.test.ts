import 'reflect-metadata';
import { type INestApplication, VersioningType } from '@nestjs/common';
import { SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { uuidv7 } from '@nexmind/shared';
import { devSubject, fictitiousCnpj } from '@nexmind/database/seed';
import { startTestDatabase, type TestDatabase } from '@nexmind/database/testing';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConfigModule } from '../config/config.module';
import { DatabaseModule } from '../infra/database/database.module';
import { JWKS_RESOLVER } from './auth/jwt-verifier.service';
import { CoreModule } from './core.module';
import {
  IDENTITY_PROVISIONER,
  type IdentityProvisioner,
} from './identity-provider/identity-provisioner';

const ISSUER = 'http://keycloak.test/realms/nexmind';
const AUDIENCE = 'api';

/** Keycloak de mentira: guarda as contas criadas e os e-mails de ativação pedidos. */
class FakeProvisioner implements IdentityProvisioner {
  readonly configured = true;
  readonly accounts = new Map<string, string>();
  readonly activations: string[] = [];
  async findByEmail(email: string) {
    return this.accounts.get(email) ?? null;
  }
  async create(input: { email: string }) {
    const sub = uuidv7();
    this.accounts.set(input.email, sub);
    return sub;
  }
  async sendActivation(subject: string) {
    this.activations.push(subject);
  }
}

let db: TestDatabase;
let app: INestApplication;
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];
const idp = new FakeProvisioner();

async function token(email: string, sub = devSubject(email), emailVerified = true) {
  return new SignJWT({ email, email_verified: emailVerified, typ: 'Bearer', azp: 'contratos-web' })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setSubject(sub)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);
}

const NORTE_ADMIN = 'admin@norte.exemplo.invalid';
const SUL_ADMIN = 'admin@sul.exemplo.invalid';
const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';
const CONTROLE = 'controle@norte.exemplo.invalid';

function api(email: string, opts: { tenant?: string; sub?: string } = {}) {
  const server = app.getHttpServer();
  const headers = async () => {
    const h: Record<string, string> = { Authorization: `Bearer ${await token(email, opts.sub)}` };
    if (opts.tenant) h['X-Tenant'] = opts.tenant;
    return h;
  };
  return {
    get: async (url: string) =>
      request(server)
        .get(url)
        .set(await headers()),
    post: async (url: string, body: object = {}) =>
      request(server)
        .post(url)
        .set(await headers())
        .send(body),
    patch: async (url: string, body: object) =>
      request(server)
        .patch(url)
        .set(await headers())
        .send(body),
  };
}

const REASON = 'Ajuste solicitado pelo gabinete (teste)';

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
    imports: [ConfigModule, DatabaseModule, CoreModule],
  })
    .overrideProvider(JWKS_RESOLVER)
    .useValue(createLocalJWKSet({ keys: [jwk] }))
    .overrideProvider(IDENTITY_PROVISIONER)
    .useValue(idp)
    .compile();
  app = moduleRef.createNestApplication();
  app.enableVersioning({ type: VersioningType.URI });
  await app.init();
}, 180_000);

afterAll(async () => {
  await app?.close();
  await db?.stop();
});

describe('instituições (entidades com CNPJ)', () => {
  let createdId: string;

  it('o administrador cadastra uma entidade com os dados institucionais', async () => {
    const res = await api(NORTE_ADMIN).post('/v1/organizations', {
      name: 'Instituto de Previdência de Exemplo do Norte',
      legalName: '[FICTÍCIO] Instituto de Previdência de Exemplo do Norte',
      cnpj: fictitiousCnpj('990000040001'),
      kind: 'autarquia',
      power: 'executivo',
      street: 'Rua Fictícia',
      streetNumber: '100',
      postalCode: '69.300-000',
      city: 'Exemplo do Norte',
      uf: 'rr',
      phone: '(95) 0000-0000',
      email: 'previdencia@norte.exemplo.invalid',
      legalRepresentative: '[FICTÍCIO] Presidente do Instituto',
      legalRepresentativeTitle: 'Presidente',
    });
    expect(res.status).toBe(201);
    createdId = res.body.id;
    const got = await api(NORTE_ADMIN).get(`/v1/organizations/${createdId}`);
    expect(got.body).toMatchObject({
      kind: 'autarquia',
      power: 'executivo',
      postalCode: '69300000',
      uf: 'RR',
      sphere: 'municipal',
      status: 'active',
    });
    const audit = await api(NORTE_ADMIN).get('/v1/audit?action=organization.created');
    expect(audit.body.items.some((a: { entityId: string }) => a.entityId === createdId)).toBe(true);
  });

  it('CNPJ inválido é 422 e CNPJ repetido é 409', async () => {
    const base = { name: 'Entidade X', legalName: 'Entidade X', kind: 'fundo' };
    const bad = await api(NORTE_ADMIN).post('/v1/organizations', {
      ...base,
      cnpj: '11.111.111/1111-11',
    });
    expect(bad.status).toBe(422);
    expect(bad.body.errors[0].field).toBe('cnpj');
    const dup = await api(NORTE_ADMIN).post('/v1/organizations', {
      ...base,
      cnpj: fictitiousCnpj('990000040001'),
    });
    expect(dup.status).toBe(409);
  });

  it('quem não tem core:organization:manage não cadastra nem altera', async () => {
    const res = await api(FISCAL).post('/v1/organizations', {});
    expect(res.status).toBe(403);
    const upd = await api(CONTROLE).patch(`/v1/organizations/${createdId}`, {
      name: 'x',
      reason: REASON,
    });
    expect(upd.status).toBe(403);
  });

  it('alteração exige motivo e grava antes e depois', async () => {
    const noReason = await api(NORTE_ADMIN).patch(`/v1/organizations/${createdId}`, { phone: '1' });
    expect(noReason.status).toBe(422);
    const ok = await api(NORTE_ADMIN).patch(`/v1/organizations/${createdId}`, {
      phone: '(95) 1111-1111',
      reason: REASON,
    });
    expect(ok.status).toBe(200);
    const audit = await api(NORTE_ADMIN).get('/v1/audit?action=organization.updated');
    const entry = audit.body.items.find((a: { entityId: string }) => a.entityId === createdId);
    expect(entry.beforeData).toEqual({ phone: '(95) 0000-0000' });
    expect(entry.afterData).toEqual({ phone: '(95) 1111-1111' });
  });

  it('a entidade principal não é inativada; as demais sim', async () => {
    const list = await api(NORTE_ADMIN).get('/v1/organizations');
    const primary = list.body.items.find((o: { isPrimary: boolean }) => o.isPrimary);
    const res = await api(NORTE_ADMIN).post(`/v1/organizations/${primary.id}/status`, {
      status: 'inactive',
      reason: REASON,
    });
    expect(res.status).toBe(409);
    const ok = await api(NORTE_ADMIN).post(`/v1/organizations/${createdId}/status`, {
      status: 'inactive',
      reason: REASON,
    });
    expect(ok.status).toBe(201);
  });

  it('outro órgão não vê nem altera a entidade', async () => {
    expect((await api(SUL_ADMIN).get(`/v1/organizations/${createdId}`)).status).toBe(404);
    const upd = await api(SUL_ADMIN).patch(`/v1/organizations/${createdId}`, {
      name: 'Invasão',
      reason: REASON,
    });
    expect(upd.status).toBe(404);
  });
});

describe('estrutura organizacional', () => {
  let semad: { id: string; organizationId: string };
  let created: string;

  it('cria unidade subordinada com tipo', async () => {
    const units = await api(NORTE_ADMIN).get('/v1/org-units');
    semad = units.body.items.find((u: { acronym: string }) => u.acronym === 'SEMAD');
    expect(units.body.items.find((u: { acronym: string }) => u.acronym === 'SEMAD').kind).toBe(
      'secretaria',
    );
    const res = await api(NORTE_ADMIN).post('/v1/org-units', {
      organizationId: semad.organizationId,
      parentId: semad.id,
      kind: 'coordenadoria',
      name: 'Coordenadoria de Patrimônio',
      acronym: 'COPAT',
    });
    expect(res.status).toBe(201);
    created = res.body.id;
  });

  it('não deixa formar ciclo nem usar superior de outra entidade', async () => {
    const cycle = await api(NORTE_ADMIN).patch(`/v1/org-units/${semad.id}`, { parentId: created });
    expect(cycle.status).toBe(422);
    expect(cycle.body.errors[0].field).toBe('parentId');

    const units = await api(NORTE_ADMIN).get('/v1/org-units');
    const semsa = units.body.items.find((u: { acronym: string }) => u.acronym === 'SEMSA');
    const other = await api(NORTE_ADMIN).post('/v1/org-units', {
      organizationId: semad.organizationId,
      parentId: semsa.id,
      kind: 'setor',
      name: 'Setor cruzado',
    });
    expect(other.status).toBe(422);
  });

  it('não arquiva unidade com subunidade ativa; arquiva e reativa a folha', async () => {
    const parent = await api(NORTE_ADMIN).post(`/v1/org-units/${semad.id}/archive`, {
      reason: REASON,
    });
    expect(parent.status).toBe(409);
    const leaf = await api(NORTE_ADMIN).post(`/v1/org-units/${created}/archive`, {
      reason: REASON,
    });
    expect(leaf.status).toBe(201);
    const archivedList = await api(NORTE_ADMIN).get('/v1/org-units?status=archived');
    expect(archivedList.body.items.map((u: { id: string }) => u.id)).toContain(created);
    const back = await api(NORTE_ADMIN).post(`/v1/org-units/${created}/restore`, {
      reason: REASON,
    });
    expect(back.status).toBe(201);
  });

  it('fiscal não cria unidade', async () => {
    const res = await api(FISCAL).post('/v1/org-units', {
      organizationId: semad.organizationId,
      kind: 'setor',
      name: 'Setor qualquer',
    });
    expect(res.status).toBe(403);
  });
});

describe('usuários, convites e vínculos', () => {
  let roles: { id: string; code: string }[];
  let invitedId: string;
  let unitId: string;
  const email = 'novo.servidor@norte.exemplo.invalid';

  beforeAll(async () => {
    roles = (await api(NORTE_ADMIN).get('/v1/roles')).body.items;
    const units = await api(NORTE_ADMIN).get('/v1/org-units');
    unitId = units.body.items.find((u: { acronym: string }) => u.acronym === 'SEMED').id;
  });
  const role = (code: string) => roles.find((r) => r.code === code)!.id;

  it('convite cria a conta no provedor, o vínculo pendente e pede o e-mail de ativação', async () => {
    const res = await api(NORTE_ADMIN).post('/v1/users/invite', {
      email,
      fullName: '[FICTÍCIO] Novo Servidor da Educação',
      cpf: '529.982.247-25',
      phone: '(95) 2222-2222',
      jobTitle: 'Agente de contratação',
      registrationNumber: 'MAT-0001',
      organizationalUnitId: unitId,
      roles: [{ roleId: role('procurement_agent') }],
    });
    expect(res.status).toBe(201);
    expect(res.body.delivery).toBe('sent');
    invitedId = res.body.membershipId;
    expect(idp.activations).toContain(idp.accounts.get(email));

    const detail = await api(NORTE_ADMIN).get(`/v1/users/${invitedId}`);
    expect(detail.body).toMatchObject({
      status: 'invited',
      cpf: '529.982.247-25',
      registrationNumber: 'MAT-0001',
      organizationalUnitId: unitId,
      linkedToIdentityProvider: true,
    });
    expect(detail.body.grants[0].roleCode).toBe('procurement_agent');
    // Sem core:user:read_sensitive, o CPF aparece mascarado.
    const masked = await api(CONTROLE).get(`/v1/users/${invitedId}`);
    expect(masked.body.cpf).toBe('***.982.247-**');
  });

  it('o CPF fica cifrado no banco', async () => {
    const owner = new pg.Pool({ connectionString: db.superuserUrl, max: 1 });
    const { rows } = await owner.query<{ cpf_encrypted: string; cpf_hash: string }>(
      `select cpf_encrypted, cpf_hash from core.users where email = $1`,
      [email],
    );
    await owner.end();
    expect(rows[0]!.cpf_encrypted).toMatch(/^v2\.k1\./);
    expect(rows[0]!.cpf_encrypted).not.toContain('52998224725');
    expect(rows[0]!.cpf_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('o vínculo fica ativo no primeiro login', async () => {
    const me = await api(email, { sub: idp.accounts.get(email) }).get('/v1/me');
    expect(me.status).toBe(200);
    const detail = await api(NORTE_ADMIN).get(`/v1/users/${invitedId}`);
    expect(detail.body.status).toBe('active');
    expect(detail.body.activatedAt).not.toBeNull();
  });

  it('convite repetido é 409; CPF inválido e convite sem perfil são 422', async () => {
    const dup = await api(NORTE_ADMIN).post('/v1/users/invite', {
      email,
      fullName: '[FICTÍCIO] Novo Servidor',
      roles: [{ roleId: role('viewer') }],
    });
    expect(dup.status).toBe(409);
    const cpf = await api(NORTE_ADMIN).post('/v1/users/invite', {
      email: 'outro@norte.exemplo.invalid',
      fullName: '[FICTÍCIO] Outro Servidor',
      cpf: '111.111.111-11',
      roles: [{ roleId: role('viewer') }],
    });
    expect(cpf.status).toBe(422);
    const noRoles = await api(NORTE_ADMIN).post('/v1/users/invite', {
      email: 'outro@norte.exemplo.invalid',
      fullName: '[FICTÍCIO] Outro Servidor',
      roles: [],
    });
    expect(noRoles.status).toBe(422);
  });

  it('a mesma pessoa pode ter vínculo em outro órgão, sem vazar dados do primeiro', async () => {
    const sulRoles = (await api(SUL_ADMIN).get('/v1/roles')).body.items as typeof roles;
    const res = await api(SUL_ADMIN).post('/v1/users/invite', {
      email,
      fullName: '[FICTÍCIO] Novo Servidor da Educação',
      roles: [{ roleId: sulRoles.find((r) => r.code === 'viewer')!.id }],
    });
    expect(res.status).toBe(201);
    expect(res.body.delivery).toBe('existing');
    const detail = await api(SUL_ADMIN).get(`/v1/users/${res.body.membershipId}`);
    expect(detail.body.grants.map((g: { roleCode: string }) => g.roleCode)).toEqual(['viewer']);
    expect(detail.body.registrationNumber).toBeNull();
    // O órgão Sul não consulta o vínculo do Norte.
    expect((await api(SUL_ADMIN).get(`/v1/users/${invitedId}`)).status).toBe(404);
  });

  it('lista paginada, filtrada e ordenada', async () => {
    const page = await api(NORTE_ADMIN).get('/v1/users?pageSize=3&page=2&sort=email&dir=desc');
    expect(page.body.page).toBe(2);
    expect(page.body.pageSize).toBe(3);
    expect(page.body.total).toBeGreaterThan(6);
    expect(page.body.items).toHaveLength(3);
    const byUnit = await api(NORTE_ADMIN).get(`/v1/users?unitId=${unitId}`);
    expect(byUnit.body.items.map((u: { email: string }) => u.email)).toContain(email);
  });

  it('ninguém atribui perfil a si mesmo nem muda a própria situação', async () => {
    const me = (await api(NORTE_ADMIN).get('/v1/users?search=admin@norte')).body.items[0];
    const self = await api(NORTE_ADMIN).post(`/v1/users/${me.membershipId}/roles`, {
      grant: { roleId: role('competent_authority') },
      reason: REASON,
    });
    expect(self.status).toBe(403);
    expect(self.body.type).toBe('urn:nexmind:problem:segregation-of-duties');
    const status = await api(NORTE_ADMIN).post(`/v1/users/${me.membershipId}/status`, {
      status: 'suspended',
      reason: REASON,
    });
    expect(status.status).toBe(403);
  });

  it('atribui e retira perfil com escopo, e o histórico registra', async () => {
    const res = await api(NORTE_ADMIN).post(`/v1/users/${invitedId}/roles`, {
      grant: { roleId: role('sector_inspector'), organizationalUnitId: unitId },
      reason: REASON,
    });
    expect(res.status).toBe(201);
    const detail = await api(NORTE_ADMIN).get(`/v1/users/${invitedId}`);
    const grant = detail.body.grants.find(
      (g: { roleCode: string }) => g.roleCode === 'sector_inspector',
    );
    expect(grant.unit).toBe('Secretaria Municipal de Educação');
    const revoke = await api(NORTE_ADMIN).post(
      `/v1/users/${invitedId}/roles/${res.body.id}/revoke`,
      {
        reason: REASON,
      },
    );
    expect(revoke.status).toBe(201);
    const history = await api(NORTE_ADMIN).get('/v1/roles/history');
    const actions = history.body.items.map((h: { action: string }) => h.action);
    expect(actions).toEqual(
      expect.arrayContaining(['user_role.granted', 'user_role.revoked', 'user.invited']),
    );

    // histórico de um servidor: só o que diz respeito a ele, com o nome do perfil
    const own = await api(NORTE_ADMIN).get(`/v1/roles/history?membershipId=${invitedId}`);
    expect(own.status).toBe(200);
    expect(own.body.items.length).toBeGreaterThan(0);
    for (const h of own.body.items as { entityType: string; entityId: string }[]) {
      expect(['membership', 'user_role']).toContain(h.entityType);
    }
    const granted = own.body.items.find(
      (h: { action: string }) => h.action === 'user_role.granted',
    );
    expect(granted.summary).toContain('Fiscal setorial');
    // e a lista de usuários traz o alcance de cada perfil
    const list = await api(NORTE_ADMIN).get('/v1/users?pageSize=100');
    const someone = list.body.items.find((u: { roles: unknown[] }) => u.roles.length > 0);
    expect(someone.roles[0]).toHaveProperty('unit');
    expect(someone.roles[0]).toHaveProperty('organization');
  });

  it('suspende e reativa o vínculo; o suspenso perde o acesso', async () => {
    const sus = await api(NORTE_ADMIN).post(`/v1/users/${invitedId}/status`, {
      status: 'suspended',
      reason: REASON,
    });
    expect(sus.status).toBe(201);
    const blocked = await api(email, { sub: idp.accounts.get(email), tenant: 'exemplo-norte' }).get(
      '/v1/me',
    );
    expect(blocked.status).toBe(403);
    const back = await api(NORTE_ADMIN).post(`/v1/users/${invitedId}/status`, {
      status: 'active',
      reason: REASON,
    });
    expect(back.status).toBe(201);
  });

  it('lotação em unidade de outro órgão é recusada', async () => {
    const sulUnits = await api(SUL_ADMIN).get('/v1/org-units');
    const res = await api(NORTE_ADMIN).patch(`/v1/users/${invitedId}`, {
      organizationalUnitId: sulUnits.body.items[0].id,
    });
    expect(res.status).toBe(422);
  });

  it('fiscal não convida nem consulta usuários', async () => {
    expect((await api(FISCAL).get('/v1/users')).status).toBe(403);
    expect((await api(FISCAL).post('/v1/users/invite', {})).status).toBe(403);
  });
});

describe('perfis e permissões configuráveis', () => {
  let customId: string;

  it('catálogo de permissões indica o módulo e se ele está contratado', async () => {
    const res = await api(NORTE_ADMIN).get('/v1/roles/permissions');
    const codes = res.body.items.map((p: { code: string }) => p.code);
    expect(codes).toEqual(
      expect.arrayContaining(['core:organization:manage', 'contracts:supplier_bank:read']),
    );
    expect(res.body.items.every((p: { moduleName: string }) => p.moduleName)).toBe(true);
  });

  it('cria perfil próprio; permissão inexistente é 422; fiscal não cria', async () => {
    const res = await api(NORTE_ADMIN).post('/v1/roles', {
      name: 'Auditor da Educação',
      description: 'Consulta a trilha de auditoria',
      permissions: ['core:audit:read', 'core:org_unit:read'],
      reason: REASON,
    });
    expect(res.status).toBe(201);
    customId = res.body.id;
    const bad = await api(NORTE_ADMIN).post('/v1/roles', {
      name: 'Perfil quebrado',
      permissions: ['core:nada:existe'],
      reason: REASON,
    });
    expect(bad.status).toBe(422);
    expect((await api(FISCAL).post('/v1/roles', {})).status).toBe(403);
  });

  it('a permissão configurada vale no backend assim que o perfil é atribuído', async () => {
    const fiscal = (await api(NORTE_ADMIN).get('/v1/users?search=fiscal.tecnico')).body.items[0];
    expect((await api(FISCAL).get('/v1/audit')).status).toBe(403);
    const grant = await api(NORTE_ADMIN).post(`/v1/users/${fiscal.membershipId}/roles`, {
      grant: { roleId: customId },
      reason: REASON,
    });
    expect(grant.status).toBe(201);
    expect((await api(FISCAL).get('/v1/audit')).status).toBe(200);

    // Retirar a permissão do perfil corta o acesso na hora.
    const upd = await api(NORTE_ADMIN).patch(`/v1/roles/${customId}`, {
      permissions: ['core:org_unit:read'],
      reason: REASON,
    });
    expect(upd.status).toBe(200);
    expect((await api(FISCAL).get('/v1/audit')).status).toBe(403);
    const history = await api(NORTE_ADMIN).get(`/v1/roles/history?roleId=${customId}`);
    const updated = history.body.items.find((h: { action: string }) => h.action === 'role.updated');
    expect(updated.summary).toContain('retirou core:audit:read');

    // Perfil com usuário não é arquivado.
    const arch = await api(NORTE_ADMIN).post(`/v1/roles/${customId}/archive`, { reason: REASON });
    expect(arch.status).toBe(409);
    await api(NORTE_ADMIN).post(`/v1/users/${fiscal.membershipId}/roles/${grant.body.id}/revoke`, {
      reason: REASON,
    });
    expect(
      (await api(NORTE_ADMIN).post(`/v1/roles/${customId}/archive`, { reason: REASON })).status,
    ).toBe(201);
  });

  it('o administrador institucional não perde as permissões de gestão de acesso', async () => {
    const admin = (await api(NORTE_ADMIN).get('/v1/roles')).body.items.find(
      (r: { code: string }) => r.code === 'tenant_admin',
    );
    const res = await api(NORTE_ADMIN).patch(`/v1/roles/${admin.id}`, {
      permissions: ['core:user:read'],
      reason: REASON,
    });
    expect(res.status).toBe(422);
    const rename = await api(NORTE_ADMIN).patch(`/v1/roles/${admin.id}`, {
      name: 'Outro',
      reason: REASON,
    });
    expect(rename.status).toBe(409);
  });

  it('o outro órgão não enxerga os perfis deste', async () => {
    expect((await api(SUL_ADMIN).get(`/v1/roles/${customId}`)).status).toBe(404);
  });
});

describe('documentação OpenAPI', () => {
  it('gera o documento com as rotas da fase 03 e os corpos a partir do Zod', () => {
    const doc = SwaggerModule.createDocument(app, {
      openapi: '3.0.0',
      info: { title: 't', version: '1' },
    });
    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining([
        '/v1/organizations',
        '/v1/org-units',
        '/v1/users/invite',
        '/v1/roles/history',
      ]),
    );
    const invite = doc.paths['/v1/users/invite']!.post!;
    expect(JSON.stringify(invite.requestBody)).toContain('fullName');
  });
});
