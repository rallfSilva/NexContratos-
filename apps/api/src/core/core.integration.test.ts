import 'reflect-metadata';
import { Controller, Get, type INestApplication, Req, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { devSubject } from '@nexmind/database/seed';
import { startTestDatabase, type TestDatabase } from '@nexmind/database/testing';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  AnyMember,
  Public,
  RequireModule,
  RequirePermission,
} from '../common/policy/access-policy.decorators';
import { ProblemException } from '../common/problem/problem.exception';
import { ConfigModule } from '../config/config.module';
import { DatabaseModule } from '../infra/database/database.module';
import { SegregationOfDutiesService } from './access/sod.service';
import { JWKS_RESOLVER } from './auth/jwt-verifier.service';
import { CoreModule } from './core.module';
import { TenantDb } from './tenancy/tenant-db.service';

const ISSUER = 'http://keycloak.test/realms/nexmind';
const AUDIENCE = 'api';

/** Rotas de teste: cada uma exercita uma camada de proteção. */
@Controller({ path: 'probe', version: '1' })
class ProbeController {
  @Get('public')
  @Public()
  open() {
    return { ok: true };
  }

  @Get('module')
  @RequireModule('contracts.inspection')
  @AnyMember()
  gated() {
    return { ok: true };
  }

  @Get('scope')
  @RequirePermission('core:org_unit:read')
  scope(@Req() req: import('express').Request) {
    return req.scopes?.['core:org_unit:read'];
  }

  @Get('undeclared')
  undeclared() {
    return { leaked: true };
  }
}

let db: TestDatabase;
let app: INestApplication;
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];
let otherKey: Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];
const unitIds: Record<string, string> = {};

async function token(
  email: string,
  opts: {
    aud?: string;
    iss?: string;
    exp?: string;
    key?: Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];
    alg?: string;
  } = {},
): Promise<string> {
  return new SignJWT({ email, typ: 'Bearer', azp: 'contratos-web' })
    .setProtectedHeader({ alg: opts.alg ?? 'RS256', kid: 'k1' })
    .setSubject(devSubject(email))
    .setIssuer(opts.iss ?? ISSUER)
    .setAudience(opts.aud ?? AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(opts.exp ?? '5m')
    .sign(opts.key ?? privateKey);
}

const bearer = async (email: string, tenant?: string) => {
  const h: Record<string, string> = { Authorization: `Bearer ${await token(email)}` };
  if (tenant) h['X-Tenant'] = tenant;
  return h;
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
  otherKey = (await generateKeyPair('RS256')).privateKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };

  const moduleRef = await Test.createTestingModule({
    imports: [ConfigModule, DatabaseModule, CoreModule],
    controllers: [ProbeController],
  })
    .overrideProvider(JWKS_RESOLVER)
    .useValue(createLocalJWKSet({ keys: [jwk] }))
    .compile();
  app = moduleRef.createNestApplication();
  app.enableVersioning({ type: VersioningType.URI });
  await app.init();

  const owner = new pg.Pool({ connectionString: db.superuserUrl, max: 1 });
  const { rows } = await owner.query<{ acronym: string; id: string; slug: string }>(
    `select u.acronym, u.id, t.slug from core.organizational_units u join core.tenants t on t.id = u.tenant_id`,
  );
  for (const r of rows) unitIds[`${r.slug}:${r.acronym}`] = r.id;
  await owner.end();
}, 180_000);

afterAll(async () => {
  await app?.close();
  await db?.stop();
});

describe('autenticação', () => {
  it('rota pública não exige token', async () => {
    await request(app.getHttpServer()).get('/v1/probe/public').expect(200);
  });

  it('sem token: 401 em RFC 7807', async () => {
    const res = await request(app.getHttpServer()).get('/v1/me').expect(401);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(res.body.type).toBe('urn:nexmind:problem:unauthenticated');
  });

  it.each([
    ['lixo no lugar do token', async () => 'isto-nao-e-um-jwt'],
    ['audiência errada', () => token('admin@norte.exemplo.invalid', { aud: 'outra-api' })],
    ['emissor errado', () => token('admin@norte.exemplo.invalid', { iss: 'http://evil/realms/x' })],
    ['token expirado', () => token('admin@norte.exemplo.invalid', { exp: '-1m' })],
    ['assinado com outra chave', () => token('admin@norte.exemplo.invalid', { key: otherKey })],
  ])('rejeita %s', async (_label, make) => {
    const res = await request(app.getHttpServer())
      .get('/v1/me')
      .set('Authorization', `Bearer ${await make()}`)
      .expect(401);
    expect(res.body.type).toBe('urn:nexmind:problem:invalid-token');
  });

  it('rejeita token HS256 forjado com o segredo público', async () => {
    const forged = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256', kid: 'k1' })
      .setSubject(devSubject('admin@norte.exemplo.invalid'))
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode('segredo-qualquer-com-32-bytes-ou-mais!!'));
    await request(app.getHttpServer())
      .get('/v1/me')
      .set('Authorization', `Bearer ${forged}`)
      .expect(401);
  });

  it('usuário autenticado sem cadastro na plataforma: 403', async () => {
    const res = await request(app.getHttpServer())
      .get('/v1/me')
      .set('Authorization', `Bearer ${await token('desconhecido@exemplo.invalid')}`)
      .expect(403);
    expect(res.body.type).toBe('urn:nexmind:problem:identity-unknown');
  });
});

describe('escolha do órgão (tenant)', () => {
  it('um único vínculo é escolhido automaticamente', async () => {
    const res = await request(app.getHttpServer())
      .get('/v1/me')
      .set(await bearer('admin@norte.exemplo.invalid'))
      .expect(200);
    expect(res.body.tenant.slug).toBe('exemplo-norte');
  });

  it('dois vínculos exigem X-Tenant (409) e listam as opções', async () => {
    const res = await request(app.getHttpServer())
      .get('/v1/me')
      .set(await bearer('consulta@norte.exemplo.invalid'))
      .expect(409);
    expect(res.body.tenants.map((t: { slug: string }) => t.slug).sort()).toEqual([
      'exemplo-norte',
      'exemplo-sul',
    ]);
    const ok = await request(app.getHttpServer())
      .get('/v1/me')
      .set(await bearer('consulta@norte.exemplo.invalid', 'exemplo-sul'))
      .expect(200);
    expect(ok.body.tenant.slug).toBe('exemplo-sul');
  });

  it('X-Tenant de órgão sem vínculo é negado', async () => {
    const res = await request(app.getHttpServer())
      .get('/v1/me')
      .set(await bearer('admin@norte.exemplo.invalid', 'exemplo-sul'))
      .expect(403);
    expect(res.body.type).toBe('urn:nexmind:problem:tenant-forbidden');
  });

  it('/me/tenants lista só os órgãos do próprio usuário', async () => {
    const res = await request(app.getHttpServer())
      .get('/v1/me/tenants')
      .set(await bearer('admin@sul.exemplo.invalid'))
      .expect(200);
    expect(res.body.items.map((t: { slug: string }) => t.slug)).toEqual(['exemplo-sul']);
  });
});

describe('módulos por plano', () => {
  it('plano Profissional libera contracts.inspection', async () => {
    await request(app.getHttpServer())
      .get('/v1/probe/module')
      .set(await bearer('admin@norte.exemplo.invalid'))
      .expect(200);
  });

  it('plano Essencial bloqueia contracts.inspection', async () => {
    const res = await request(app.getHttpServer())
      .get('/v1/probe/module')
      .set(await bearer('admin@sul.exemplo.invalid'))
      .expect(403);
    expect(res.body.type).toBe('urn:nexmind:problem:module-not-enabled');
  });

  it('/me lista só os módulos ativos do órgão', async () => {
    const sul = await request(app.getHttpServer())
      .get('/v1/me')
      .set(await bearer('admin@sul.exemplo.invalid'))
      .expect(200);
    expect(sul.body.modules).toContain('contracts.core');
    expect(sul.body.modules).not.toContain('contracts.inspection');
  });
});

describe('permissões e escopo', () => {
  it('administrador lê os perfis', async () => {
    const res = await request(app.getHttpServer())
      .get('/v1/roles')
      .set(await bearer('admin@norte.exemplo.invalid'))
      .expect(200);
    expect(res.body.items.length).toBeGreaterThanOrEqual(11);
  });

  it('perfil sem core:role:read é negado', async () => {
    const res = await request(app.getHttpServer())
      .get('/v1/roles')
      .set(await bearer('consulta@norte.exemplo.invalid', 'exemplo-norte'))
      .expect(403);
    expect(res.body.type).toBe('urn:nexmind:problem:permission-denied');
    expect(res.body.permission).toBe('core:role:read');
  });

  it('rota sem política declarada é negada por padrão', async () => {
    await request(app.getHttpServer())
      .get('/v1/probe/undeclared')
      .set(await bearer('admin@norte.exemplo.invalid'))
      .expect(403);
  });

  it('administrador tem escopo irrestrito', async () => {
    const res = await request(app.getHttpServer())
      .get('/v1/probe/scope')
      .set(await bearer('admin@norte.exemplo.invalid'))
      .expect(200);
    expect(res.body.unrestricted).toBe(true);
  });

  it('fiscal restrito a uma unidade só alcança essa unidade', async () => {
    const res = await request(app.getHttpServer())
      .get('/v1/probe/scope')
      .set(await bearer('fiscal.tecnico@norte.exemplo.invalid'))
      .expect(200);
    expect(res.body.unrestricted).toBe(false);
    expect(res.body.unitIds).toEqual([unitIds['exemplo-norte:SEMED']]);
  });

  it('escopo por unidade inclui subunidades quando o perfil permite', async () => {
    const res = await request(app.getHttpServer())
      .get('/v1/probe/scope')
      .set(await bearer('fiscal.tecnico@norte.exemplo.invalid'))
      .expect(200);
    expect(res.body.unitIds).toContain(unitIds['exemplo-norte:SEMED']);

    // Fundo de Saúde: o fiscal setorial da UBS não alcança a Secretaria de Saúde (unidade-mãe).
    const sara = await request(app.getHttpServer())
      .get('/v1/probe/scope')
      .set(await bearer('fiscal.setorial@norte.exemplo.invalid'))
      .expect(200);
    expect(sara.body.unitIds).toEqual([unitIds['exemplo-norte:UBS-C']]);
    expect(sara.body.unitIds).not.toContain(unitIds['exemplo-norte:SEMSA']);
  });

  it('gestor do Fundo de Saúde alcança as unidades do fundo e subunidades', async () => {
    const owner = new pg.Pool({ connectionString: db.superuserUrl, max: 1 });
    const { rows } = await owner.query<{ id: string }>(
      `select o.id from core.organizations o join core.tenants t on t.id = o.tenant_id
       where t.slug = 'exemplo-norte' and o.is_primary = false`,
    );
    await owner.end();
    const res = await request(app.getHttpServer())
      .get('/v1/probe/scope')
      .set(await bearer('gestor.saude@norte.exemplo.invalid'))
      .expect(200);
    expect(res.body.unrestricted).toBe(false);
    expect(res.body.organizationIds).toEqual([rows[0]!.id]);
  });
});

describe('segregação de funções', () => {
  it('regra em modo block impede o mesmo usuário de praticar os dois atos', async () => {
    const sod = app.get(SegregationOfDutiesService);
    const tenants = app.get(TenantDb);
    const norte = db.tenants.find((t) => t.slug === 'exemplo-norte')!;
    const ctx = {
      userId: '00000000-0000-7000-8000-000000000001',
      tenantId: norte.id,
      tenantSlug: 'exemplo-norte',
      tenantName: 'x',
      membershipId: '00000000-0000-7000-8000-000000000002',
      correlationId: undefined,
      ip: undefined,
      userAgent: undefined,
    };
    await tenants.run(ctx, async (tx) => {
      await expect(sod.evaluate(tx, 'role_assign_self', true)).rejects.toBeInstanceOf(
        ProblemException,
      );
      expect(await sod.evaluate(tx, 'role_assign_self', false)).toEqual({ status: 'ok' });
      expect(await sod.evaluate(tx, 'admin_vs_business', true)).toEqual({
        status: 'warn',
        ruleCode: 'admin_vs_business',
      });
    });
  });
});

describe('auditoria, configurações e outbox', () => {
  const put = async (email: string, key: string, body: unknown) =>
    request(app.getHttpServer())
      .put(`/v1/settings/${key}`)
      .set(await bearer(email))
      .send(body as object);

  it('alterar configuração sem motivo é recusado (422 com os campos)', async () => {
    const res = await put('admin@norte.exemplo.invalid', 'locale.timezone', {
      value: 'America/Boa_Vista',
    });
    expect(res.status).toBe(422);
    expect(res.body.errors.map((e: { field: string }) => e.field)).toContain('reason');
  });

  it('perfil sem core:settings:update não altera configuração', async () => {
    const res = await put('consulta@norte.exemplo.invalid', 'locale.timezone', {
      value: 'x',
      reason: 'tentativa sem permissão',
    });
    expect(res.status).toBe(409); // dois vínculos: precisa escolher o órgão antes
    const res2 = await request(app.getHttpServer())
      .put('/v1/settings/locale.timezone')
      .set(await bearer('consulta@norte.exemplo.invalid', 'exemplo-norte'))
      .send({ value: 'x', reason: 'tentativa sem permissão' })
      .expect(403);
    expect(res2.body.permission).toBe('core:settings:update');
  });

  it('a alteração grava auditoria (antes/depois/motivo/autor) e evento no outbox', async () => {
    await put('admin@norte.exemplo.invalid', 'locale.timezone', {
      value: 'America/Boa_Vista',
      reason: 'Fuso do órgão corrigido para Roraima',
    }).then((r) => expect(r.status).toBe(200));

    const audit = await request(app.getHttpServer())
      .get('/v1/audit?action=settings.updated')
      .set(await bearer('admin@norte.exemplo.invalid'))
      .expect(200);
    const entry = audit.body.items[0];
    expect(entry.reason).toBe('Fuso do órgão corrigido para Roraima');
    expect(entry.beforeData.value).toBe('America/Sao_Paulo');
    expect(entry.afterData.value).toBe('America/Boa_Vista');
    expect(entry.actorUserId).toBeTruthy();

    const su = new pg.Pool({ connectionString: db.superuserUrl, max: 1 });
    const { rows } = await su.query(
      `select status from core.outbox_events where event_type = 'core.settings.updated'`,
    );
    await su.end();
    expect(rows[0].status).toBe('pending');
  });

  it('a cadeia de hashes do órgão está íntegra', async () => {
    const res = await request(app.getHttpServer())
      .get('/v1/audit/integrity')
      .set(await bearer('admin@norte.exemplo.invalid'))
      .expect(200);
    expect(res.body).toMatchObject({ valid: true, brokenSequence: null });
    expect(res.body.checkedEvents).toBeGreaterThanOrEqual(1);
  });

  it('o outro órgão não enxerga a auditoria deste', async () => {
    const res = await request(app.getHttpServer())
      .get('/v1/audit')
      .set(await bearer('admin@sul.exemplo.invalid'))
      .expect(200);
    expect(res.body.items).toHaveLength(0);
  });

  it('fiscal não consulta a trilha de auditoria', async () => {
    await request(app.getHttpServer())
      .get('/v1/audit')
      .set(await bearer('fiscal.tecnico@norte.exemplo.invalid'))
      .expect(403);
  });

  it('token inválido gera log de acesso login_failed sem órgão', async () => {
    await request(app.getHttpServer())
      .get('/v1/me')
      .set('Authorization', 'Bearer lixo')
      .expect(401);
    const su = new pg.Pool({ connectionString: db.superuserUrl, max: 1 });
    const { rows } = await su.query(
      `select count(*)::int as n from core.access_logs where event = 'login_failed' and tenant_id is null`,
    );
    await su.end();
    expect(rows[0].n).toBeGreaterThanOrEqual(1);
  });

  it('controle interno consulta logs de acesso do próprio órgão', async () => {
    await request(app.getHttpServer())
      .get('/v1/access-logs')
      .set(await bearer('controle@norte.exemplo.invalid'))
      .expect(200);
    await request(app.getHttpServer())
      .get('/v1/access-logs')
      .set(await bearer('fiscal.tecnico@norte.exemplo.invalid'))
      .expect(403);
  });

  it('teste de e-mail enfileira no outbox e audita; e-mail inválido é 422', async () => {
    const admin = await bearer('admin@norte.exemplo.invalid');
    await request(app.getHttpServer())
      .post('/v1/notifications/email-test')
      .set(admin)
      .send({ to: 'nao-e-email', reason: 'testando o envio' })
      .expect(422);
    await request(app.getHttpServer())
      .post('/v1/notifications/email-test')
      .set(admin)
      .send({ to: 'teste@exemplo.invalid', reason: 'testando o envio' })
      .expect(201);
    const su = new pg.Pool({ connectionString: db.superuserUrl, max: 1 });
    const { rows } = await su.query(
      `select payload->>'to' as dest from core.outbox_events where event_type = 'core.notification.email_requested'`,
    );
    await su.end();
    expect(rows[0].dest).toBe('teste@exemplo.invalid');
  });

  it('central de notificações: só as próprias, filtros, contador e marcar como lidas', async () => {
    const su = new pg.Pool({ connectionString: db.superuserUrl, max: 1 });
    const ids = async (email: string, slug: string) =>
      (
        await su.query<{ user_id: string; tenant_id: string }>(
          `select u.id as user_id, t.id as tenant_id from core.users u
             join core.memberships m on m.user_id = u.id
             join core.tenants t on t.id = m.tenant_id
           where u.email = $1 and t.slug = $2`,
          [email, slug],
        )
      ).rows[0]!;
    const fiscal = await ids('fiscal.tecnico@norte.exemplo.invalid', 'exemplo-norte');
    const admin = await ids('admin@norte.exemplo.invalid', 'exemplo-norte');
    const insert = (
      who: { user_id: string; tenant_id: string },
      type: string,
      title: string,
      href?: string,
    ) =>
      su.query(
        `insert into core.notifications (tenant_id, user_id, type, title, payload)
         values ($1, $2, $3, $4, $5::jsonb)`,
        [who.tenant_id, who.user_id, type, title, JSON.stringify(href ? { href } : {})],
      );
    await insert(fiscal, 'sistema.aviso', 'Primeira', '/configuracoes');
    await insert(fiscal, 'seguranca.aviso', 'Segunda', 'https://externo.invalid');
    await insert(admin, 'sistema.aviso', 'Do administrador');
    await su.end();

    const fiscalAuth = await bearer('fiscal.tecnico@norte.exemplo.invalid');
    const list = await request(app.getHttpServer())
      .get('/v1/notifications')
      .set(fiscalAuth)
      .expect(200);
    const titles = list.body.items.map((n: { title: string }) => n.title);
    expect(titles).toEqual(expect.arrayContaining(['Primeira', 'Segunda']));
    expect(titles).not.toContain('Do administrador');
    const segunda = list.body.items.find((n: { title: string }) => n.title === 'Segunda');
    expect(segunda.href).toBeNull(); // link externo nunca é devolvido
    expect(segunda.category).toBe('seguranca');

    const filtered = await request(app.getHttpServer())
      .get('/v1/notifications?category=sistema')
      .set(fiscalAuth)
      .expect(200);
    expect(filtered.body.items.map((n: { title: string }) => n.title)).toEqual(['Primeira']);
    expect(filtered.body.items[0].href).toBe('/configuracoes');

    const page = await request(app.getHttpServer())
      .get('/v1/notifications?limit=1')
      .set(fiscalAuth)
      .expect(200);
    expect(page.body.items).toHaveLength(1);
    expect(page.body.nextCursor).toEqual(expect.any(String));

    let count = await request(app.getHttpServer())
      .get('/v1/notifications/unread-count')
      .set(fiscalAuth)
      .expect(200);
    expect(count.body.unread).toBeGreaterThanOrEqual(2);

    // não marca a notificação de outra pessoa
    const adminList = await request(app.getHttpServer())
      .get('/v1/notifications')
      .set(await bearer('admin@norte.exemplo.invalid'))
      .expect(200);
    const adminNote = adminList.body.items.find(
      (n: { title: string }) => n.title === 'Do administrador',
    );
    await request(app.getHttpServer())
      .patch(`/v1/notifications/${adminNote.id}/read`)
      .set(fiscalAuth)
      .expect(404);

    const first = list.body.items.find((n: { title: string }) => n.title === 'Primeira');
    const read = await request(app.getHttpServer())
      .patch(`/v1/notifications/${first.id}/read`)
      .set(fiscalAuth)
      .expect(200);
    expect(read.body.readAt).toEqual(expect.any(String));
    const unreadOnly = await request(app.getHttpServer())
      .get('/v1/notifications?status=unread')
      .set(fiscalAuth)
      .expect(200);
    expect(unreadOnly.body.items.map((n: { title: string }) => n.title)).not.toContain('Primeira');

    const all = await request(app.getHttpServer())
      .post('/v1/notifications/read-all')
      .set(fiscalAuth)
      .expect(200);
    expect(all.body.updated).toBeGreaterThanOrEqual(1);
    count = await request(app.getHttpServer())
      .get('/v1/notifications/unread-count')
      .set(fiscalAuth)
      .expect(200);
    expect(count.body.unread).toBe(0);

    await request(app.getHttpServer())
      .get('/v1/notifications?status=qualquer')
      .set(fiscalAuth)
      .expect(422);
  });
});

describe('busca global', () => {
  it('busca só no próprio órgão e só nos tipos que o perfil pode ler', async () => {
    const res = await request(app.getHttpServer())
      .get('/v1/search?q=ana')
      .set(await bearer('prefeito@norte.exemplo.invalid'))
      .expect(200);
    const users = res.body.groups.find((g: { type: string }) => g.type === 'usuarios');
    expect(users.items.map((i: { title: string }) => i.title)).toContain(
      '[FICTÍCIO] Ana Administradora',
    );
    // ninguém de outro órgão aparece
    const all = JSON.stringify(res.body);
    expect(all).not.toContain('sul.exemplo');
    expect(res.body.unavailable.map((u: { type: string }) => u.type)).toContain('contratos');

    // fiscal técnico não lê usuários: o grupo nem é consultado
    const fiscal = await request(app.getHttpServer())
      .get('/v1/search?q=ana')
      .set(await bearer('fiscal.tecnico@norte.exemplo.invalid'))
      .expect(200);
    expect(fiscal.body.groups.map((g: { type: string }) => g.type)).not.toContain('usuarios');
  });

  it('curingas são texto e termos curtos são recusados', async () => {
    const auth = await bearer('prefeito@norte.exemplo.invalid');
    const res = await request(app.getHttpServer()).get('/v1/search?q=%25%25').set(auth).expect(200);
    for (const g of res.body.groups) expect(g.items).toEqual([]);
    await request(app.getHttpServer()).get('/v1/search?q=a').set(auth).expect(422);
  });
});

describe('dashboard e minha área', () => {
  it('indicadores do núcleo vêm do banco e os contratuais ficam indisponíveis', async () => {
    const res = await request(app.getHttpServer())
      .get('/v1/dashboard/summary')
      .set(await bearer('prefeito@norte.exemplo.invalid'))
      .expect(200);
    const keys = res.body.core.map((i: { key: string }) => i.key);
    expect(keys).toEqual(expect.arrayContaining(['users.active', 'org.units']));
    const active = res.body.core.find((i: { key: string }) => i.key === 'users.active');
    expect(active.status).toBe('available');
    expect(active.value).toBeGreaterThan(0);
    expect(res.body.contracts.length).toBe(12);
    for (const c of res.body.contracts) {
      expect(c.status).toBe('unavailable');
      expect(c).not.toHaveProperty('value');
    }

    // fiscal técnico não lê usuários: o indicador nem é calculado
    const fiscal = await request(app.getHttpServer())
      .get('/v1/dashboard/summary')
      .set(await bearer('fiscal.tecnico@norte.exemplo.invalid'))
      .expect(200);
    const fiscalKeys = fiscal.body.core.map((i: { key: string }) => i.key);
    expect(fiscalKeys).not.toContain('users.active');
  });

  it('a contagem de usuários é do próprio órgão', async () => {
    const owner = new pg.Pool({ connectionString: db.superuserUrl, max: 1 });
    const { rows } = await owner.query<{ n: number }>(
      `select count(*)::int as n from core.memberships m join core.tenants t on t.id = m.tenant_id
       where t.slug = 'exemplo-norte' and m.status = 'active'`,
    );
    await owner.end();
    const res = await request(app.getHttpServer())
      .get('/v1/dashboard/summary')
      .set(await bearer('prefeito@norte.exemplo.invalid'))
      .expect(200);
    const active = res.body.core.find((i: { key: string }) => i.key === 'users.active');
    expect(active.value).toBe(rows[0]?.n);
  });

  it('alertas listam os tipos contratuais como indisponíveis', async () => {
    const res = await request(app.getHttpServer())
      .get('/v1/dashboard/alerts')
      .set(await bearer('prefeito@norte.exemplo.invalid'))
      .expect(200);
    expect(Array.isArray(res.body.items)).toBe(true);
    expect(res.body.unavailable.length).toBe(8);
    // a cadeia de auditoria está íntegra: nenhum alerta crítico
    expect(res.body.items.filter((i: { key: string }) => i.key === 'audit.chain_broken')).toEqual(
      [],
    );
  });

  it('movimentações: o órgão para quem lê auditoria, só as próprias para os demais', async () => {
    const admin = await request(app.getHttpServer())
      .get('/v1/dashboard/recent-activity')
      .set(await bearer('prefeito@norte.exemplo.invalid'))
      .expect(200);
    expect(admin.body.scope).toBe('tenant');
    expect(admin.body.items.length).toBeGreaterThan(0);
    expect(JSON.stringify(admin.body)).not.toContain('sul.exemplo');

    const fiscal = await request(app.getHttpServer())
      .get('/v1/dashboard/recent-activity')
      .set(await bearer('fiscal.tecnico@norte.exemplo.invalid'))
      .expect(200);
    expect(fiscal.body.scope).toBe('own');
    const me = await request(app.getHttpServer())
      .get('/v1/me/dashboard')
      .set(await bearer('fiscal.tecnico@norte.exemplo.invalid'))
      .expect(200);
    for (const i of fiscal.body.items) expect(i.actor).toBe(me.body.user.name);
  });

  it('minha área traz o próprio usuário, perfis e notificações', async () => {
    const res = await request(app.getHttpServer())
      .get('/v1/me/dashboard')
      .set(await bearer('fiscal.tecnico@norte.exemplo.invalid'))
      .expect(200);
    expect(res.body.user.email).toBe('fiscal.tecnico@norte.exemplo.invalid');
    expect(res.body.roles.length).toBeGreaterThan(0);
    expect(typeof res.body.unreadNotifications).toBe('number');
    expect(res.body.recentNotifications.length).toBeLessThanOrEqual(5);
    expect(res.body.unavailable.map((u: { key: string }) => u.key)).toContain('contracts');
  });
});

describe('usuários e estrutura organizacional', () => {
  it('lista os servidores do órgão com perfis e escopo, sem vazar outro órgão', async () => {
    const res = await request(app.getHttpServer())
      .get('/v1/users')
      .set(await bearer('prefeito@norte.exemplo.invalid'))
      .expect(200);
    const emails = res.body.items.map((u: { email: string }) => u.email);
    expect(emails).toContain('admin@norte.exemplo.invalid');
    expect(emails).not.toContain('admin@sul.exemplo.invalid');
    const sara = res.body.items.find(
      (u: { email: string }) => u.email === 'fiscal.setorial@norte.exemplo.invalid',
    );
    expect(sara.roles).toEqual([
      {
        code: 'sector_inspector',
        name: 'Fiscal setorial',
        organization: expect.any(String),
        unit: 'UBS Centro',
      },
    ]);
  });

  it('busca por nome e filtra por situação', async () => {
    const res = await request(app.getHttpServer())
      .get('/v1/users?search=gabriela&status=active')
      .set(await bearer('prefeito@norte.exemplo.invalid'))
      .expect(200);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0].fullName).toMatch(/Gabriela/);
    await request(app.getHttpServer())
      .get('/v1/users?status=qualquer')
      .set(await bearer('prefeito@norte.exemplo.invalid'))
      .expect(422);
  });

  it('perfil sem core:user:read não lista usuários', async () => {
    await request(app.getHttpServer())
      .get('/v1/users')
      .set(await bearer('fiscal.tecnico@norte.exemplo.invalid'))
      .expect(403);
  });

  it('lista as entidades (CNPJ) e unidades do órgão', async () => {
    const res = await request(app.getHttpServer())
      .get('/v1/organizations')
      .set(await bearer('fiscal.tecnico@norte.exemplo.invalid'))
      .expect(200);
    expect(res.body.items).toHaveLength(2);
    expect(res.body.items[0].isPrimary).toBe(true);
    const fundo = res.body.items.find((o: { kind: string }) => o.kind === 'fundo');
    expect(fundo.units.map((u: { acronym: string }) => u.acronym).sort()).toEqual([
      'SEMSA',
      'UBS-C',
    ]);
  });
});

describe('Painel NexMind (plataforma)', () => {
  const asPlatform = (email = 'plataforma@nexmind.invalid') => bearer(email);

  it('a equipe NexMind lista os clientes com plano e módulos ativos', async () => {
    const res = await request(app.getHttpServer())
      .get('/v1/platform/tenants')
      .set(await asPlatform())
      .expect(200);
    const slugs = res.body.items.map((t: { slug: string }) => t.slug);
    expect(slugs).toEqual(expect.arrayContaining(['exemplo-norte', 'exemplo-sul']));
    const norte = res.body.items.find((t: { slug: string }) => t.slug === 'exemplo-norte');
    expect(norte.plan.code).toBe('dev-profissional');
    expect(norte.activeModules).toBeGreaterThan(10);
  });

  it('usuário de um órgão cliente não acessa a plataforma', async () => {
    const res = await request(app.getHttpServer())
      .get('/v1/platform/tenants')
      .set(await bearer('admin@norte.exemplo.invalid'))
      .expect(403);
    expect(res.body.type).toBe('urn:nexmind:problem:forbidden');
  });

  it('a equipe NexMind não entra nas rotas dos clientes', async () => {
    const res = await request(app.getHttpServer())
      .get('/v1/me')
      .set(await asPlatform())
      .expect(403);
    expect(res.body.type).toBe('urn:nexmind:problem:identity-unknown');
  });

  it('sem token, a rota da plataforma exige autenticação', async () => {
    await request(app.getHttpServer()).get('/v1/platform/summary').expect(401);
  });

  it('detalha um cliente: assinatura, módulos e limites', async () => {
    const norte = db.tenants.find((t) => t.slug === 'exemplo-norte')!;
    const res = await request(app.getHttpServer())
      .get(`/v1/platform/tenants/${norte.id}`)
      .set(await asPlatform('suporte@nexmind.invalid'))
      .expect(200);
    expect(res.body.slug).toBe('exemplo-norte');
    expect(res.body.subscriptions[0].plan.code).toBe('dev-profissional');
    expect(res.body.modules.map((m: { code: string }) => m.code)).toContain('contracts.inspection');
    await request(app.getHttpServer())
      .get('/v1/platform/tenants/00000000-0000-7000-8000-000000000000')
      .set(await asPlatform())
      .expect(404);
    await request(app.getHttpServer())
      .get('/v1/platform/tenants/nao-e-uuid')
      .set(await asPlatform())
      .expect(422);
  });

  it('lista planos com módulos e resume a base', async () => {
    const plans = await request(app.getHttpServer())
      .get('/v1/platform/plans')
      .set(await asPlatform())
      .expect(200);
    const essencial = plans.body.items.find((p: { code: string }) => p.code === 'dev-essencial');
    expect(essencial.modules).not.toContain('contracts.inspection');
    expect(essencial.tenantCount).toBe(1);
    const summary = await request(app.getHttpServer())
      .get('/v1/platform/summary')
      .set(await asPlatform())
      .expect(200);
    expect(summary.body.totalTenants).toBe(2);
  });
});
