import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type PlatformHarness, startPlatformHarness } from './platform-test-harness';

const SUPER = 'plataforma@nexmind.invalid';
const SUPPORT = 'suporte@nexmind.invalid';
const OPS = 'operacao@nexmind.invalid';
const COMMERCIAL = 'comercial@nexmind.invalid';
const SUL_ADMIN = 'admin@sul.exemplo.invalid';

let h: PlatformHarness;
let sulId: string;

const NEW_TENANT = {
  name: 'Câmara de Teste',
  slug: 'camara-teste',
  sphere: 'municipal',
  organization: {
    name: 'Câmara Municipal de Teste',
    legalName: 'Câmara Municipal de Teste',
    cnpj: '11.222.333/0001-81',
    kind: 'camara',
    uf: 'RR',
    city: 'Boa Vista',
  },
  planCode: 'dev-essencial',
  admin: { email: 'Presidencia@camara-teste.invalid', fullName: 'Ana Presidente' },
  contactName: 'Ana Presidente',
  contactEmail: 'contato@camara-teste.invalid',
  contractedOn: '2026-12-01',
};

beforeAll(async () => {
  h = await startPlatformHarness({ PLATFORM_MFA_REQUIRED: 'true' });
  sulId = h.db.tenants.find((t) => t.slug === 'exemplo-sul')!.id;
}, 180_000);

afterAll(async () => {
  await h?.close();
});

describe('provisionamento de cliente (fase 14, entrega 1)', () => {
  let tenantId: string;

  it('suporte e comercial não cadastram clientes', async () => {
    await (await h.as(SUPPORT)).post('/v1/platform/tenants', NEW_TENANT).expect(403);
    await (await h.as(COMMERCIAL)).post('/v1/platform/tenants', NEW_TENANT).expect(403);
  });

  it('valida CNPJ e plano antes de gravar', async () => {
    const ops = await h.as(OPS);
    await ops
      .post('/v1/platform/tenants', {
        ...NEW_TENANT,
        organization: { ...NEW_TENANT.organization, cnpj: '11.222.333/0001-00' },
      })
      .expect(422);
    await ops.post('/v1/platform/tenants', { ...NEW_TENANT, planCode: 'nao-existe' }).expect(422);
    const { rows } = await h.owner.query(`select 1 from core.tenants where slug = 'camara-teste'`);
    expect(rows).toHaveLength(0);
  });

  it('se a estrutura do órgão falha, o cadastro é desfeito', async () => {
    h.idp.failNextCreate = true;
    await (
      await h.as(OPS)
    )
      .post('/v1/platform/tenants', { ...NEW_TENANT, slug: 'camara-falha' })
      .expect(500);
    const { rows } = await h.owner.query(`select 1 from core.tenants where slug = 'camara-falha'`);
    expect(rows).toHaveLength(0);
  });

  it('cria cliente, estrutura, assinatura, módulos e convite do administrador', async () => {
    const res = await (await h.as(OPS)).post('/v1/platform/tenants', NEW_TENANT).expect(201);
    tenantId = res.body.id;
    expect(res.body).toMatchObject({ status: 'implementation', invitation: 'sent' });

    const q = async (text: string) => (await h.owner.query(text, [tenantId])).rows;
    const [tenant] = await q(
      'select status, billing_cnpj, bootstrapped_at, contact_email from core.tenants where id = $1',
    );
    expect(tenant.status).toBe('implementation');
    expect(tenant.billing_cnpj).toBe('11222333000181');
    expect(tenant.bootstrapped_at).not.toBeNull();
    const [org] = await q('select kind, is_primary from core.organizations where tenant_id = $1');
    expect(org).toEqual({ kind: 'camara', is_primary: true });
    const roles = await q('select code from core.roles where tenant_id = $1 and is_system');
    expect(roles.map((r) => r.code)).toContain('tenant_admin');
    const [sub] = await q(
      `select s.status, p.code from core.subscriptions s join core.plans p on p.id = s.plan_id
       where s.tenant_id = $1`,
    );
    expect(sub).toEqual({ status: 'trial', code: 'dev-essencial' });
    const [{ n: modules }] = await q(
      'select count(*)::int as n from core.tenant_modules where tenant_id = $1',
    );
    const [{ n: planModules }] = await h.owner
      .query(
        `select count(*)::int as n from core.plan_modules pm join core.plans p on p.id = pm.plan_id
         where p.code = 'dev-essencial'`,
      )
      .then((r) => r.rows);
    expect(modules).toBe(planModules);
    const [admin] = await q(
      `select m.status, u.email, r.code from core.memberships m
       join core.users u on u.id = m.user_id
       join core.user_roles ur on ur.membership_id = m.id
       join core.roles r on r.id = ur.role_id where m.tenant_id = $1`,
    );
    expect(admin).toEqual({
      status: 'invited',
      email: 'presidencia@camara-teste.invalid',
      code: 'tenant_admin',
    });
    const sub2 = h.idp.accounts.get('presidencia@camara-teste.invalid')!;
    expect(h.idp.activations).toContainEqual({ subject: sub2, target: 'tenant' });

    const trail = await q(
      `select actor_type, action from core.audit_logs where tenant_id = $1 and actor_type = 'platform'`,
    );
    expect(trail).toEqual([{ actor_type: 'platform', action: 'platform.tenant.created' }]);
  });

  it('não repete o endereço do cliente', async () => {
    await (await h.as(OPS)).post('/v1/platform/tenants', NEW_TENANT).expect(409);
  });

  it('o detalhe mostra a implantação com contagens, sem dados do órgão', async () => {
    const res = await (await h.as(SUPPORT)).get(`/v1/platform/tenants/${tenantId}`).expect(200);
    expect(res.body.status).toBe('implementation');
    expect(res.body.contactEmail).toBe('contato@camara-teste.invalid');
    expect(res.body.onboarding).toEqual({
      membersActive: 0,
      membersInvited: 1,
      adminsActive: 0,
      adminsInvited: 1,
      organizations: 1,
      contracts: 0,
    });
  });

  it('edita dados comerciais com motivo e antes/depois na trilha', async () => {
    const res = await (
      await h.as(OPS)
    )
      .patch(`/v1/platform/tenants/${tenantId}`, {
        contactPhone: '(95) 3000-0000',
        notes: 'Implantação agendada para janeiro',
        reason: 'Dados passados pela presidência',
      })
      .expect(200);
    expect(res.body.contactPhone).toBe('(95) 3000-0000');
    const audit = await (
      await h.as(SUPER)
    )
      .get(`/v1/platform/audit?tenantId=${tenantId}&action=platform.tenant.updated`)
      .expect(200);
    expect(audit.body.items[0].after).toEqual({
      contactPhone: '(95) 3000-0000',
      notes: 'Implantação agendada para janeiro',
    });
  });

  it('ciclo de vida: só transições permitidas', async () => {
    const ops = await h.as(OPS);
    await ops
      .post(`/v1/platform/tenants/${tenantId}/status`, {
        status: 'suspended',
        reason: 'Suspensão antes de ativar',
      })
      .expect(409);
    const res = await ops
      .post(`/v1/platform/tenants/${tenantId}/status`, {
        status: 'active',
        reason: 'Implantação validada com a presidência',
      })
      .expect(201);
    expect(res.body.status).toBe('active');
    expect(res.body.usageStartedOn).not.toBeNull();
    await ops
      .post(`/v1/platform/tenants/${tenantId}/status`, {
        status: 'implementation',
        reason: 'Voltar para implantação',
      })
      .expect(409);
  });
});

describe('órgão suspenso: consulta sim, gravação não', () => {
  it('comercial não suspende', async () => {
    await (
      await h.as(COMMERCIAL)
    )
      .post(`/v1/platform/tenants/${sulId}/status`, {
        status: 'suspended',
        reason: 'Pendência de prorrogação do contrato',
      })
      .expect(403);
  });

  it('suspende com motivo', async () => {
    await (
      await h.as(OPS)
    )
      .post(`/v1/platform/tenants/${sulId}/status`, {
        status: 'suspended',
        reason: 'Pendência de prorrogação do contrato',
      })
      .expect(201);
  });

  it('o usuário do órgão entra, consulta e vê o aviso', async () => {
    const sul = await h.as(SUL_ADMIN, { tenant: 'exemplo-sul' });
    const me = await sul.get('/v1/me').expect(200);
    expect(me.body.tenant).toMatchObject({ status: 'suspended', readOnly: true });
    await sul.get('/v1/org-units').expect(200);
    await sul.get('/v1/users').expect(200);
  });

  it('qualquer gravação é recusada; marcar notificações continua', async () => {
    const sul = await h.as(SUL_ADMIN, { tenant: 'exemplo-sul' });
    const res = await sul.post('/v1/org-units', { name: 'Nova unidade' }).expect(423);
    expect(res.body.type).toBe('urn:nexmind:problem:tenant-read-only');
    await sul.patch('/v1/organizations/00000000-0000-7000-8000-000000000000', {}).expect(423);
    const ok = await sul.post('/v1/notifications/read-all');
    expect(ok.status).toBeLessThan(300);
  });

  it('as rotinas do worker deixam o órgão suspenso de fora', async () => {
    const app = new pg.Pool({ connectionString: h.db.appUrl, max: 1 });
    try {
      const { rows } = await app.query<{ id: string }>('select contracts.alert_tenants() as id');
      expect(rows.map((r) => r.id)).not.toContain(sulId);
    } finally {
      await app.end();
    }
  });

  it('o órgão não altera a própria situação pelo banco', async () => {
    const app = new pg.Pool({ connectionString: h.db.appUrl, max: 1 });
    const client = await app.connect();
    try {
      await client.query('begin');
      await client.query(`select set_config('app.tenant_id', $1, true)`, [sulId]);
      await expect(client.query(`update core.tenants set status = 'active'`)).rejects.toThrow(
        /permission denied|permissão negada/,
      );
      await client.query('rollback');
    } finally {
      client.release();
      await app.end();
    }
  });

  it('reativado, volta a gravar; encerrado, não entra mais e nada é apagado', async () => {
    const ops = await h.as(OPS);
    await ops
      .post(`/v1/platform/tenants/${sulId}/status`, {
        status: 'active',
        reason: 'Termo aditivo assinado',
      })
      .expect(201);
    const sul = await h.as(SUL_ADMIN, { tenant: 'exemplo-sul' });
    const me = await sul.get('/v1/me').expect(200);
    expect(me.body.tenant.readOnly).toBe(false);

    const before = await h.owner.query(
      'select count(*)::int as n from core.organizations where tenant_id = $1',
      [sulId],
    );
    await ops
      .post(`/v1/platform/tenants/${sulId}/status`, {
        status: 'terminated',
        reason: 'Contrato encerrado sem prorrogação',
      })
      .expect(201);
    await (await h.as(SUL_ADMIN, { tenant: 'exemplo-sul' })).get('/v1/me').expect(403);
    const after = await h.owner.query(
      'select count(*)::int as n from core.organizations where tenant_id = $1',
      [sulId],
    );
    expect(after.rows[0].n).toBe(before.rows[0].n);
    await ops
      .post(`/v1/platform/tenants/${sulId}/status`, {
        status: 'active',
        reason: 'Tentativa de reabrir encerrado',
      })
      .expect(409);
  });
});
