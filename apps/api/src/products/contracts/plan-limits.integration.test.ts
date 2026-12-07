import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ContractsModule } from './contracts.module';
import {
  type PlatformHarness,
  startPlatformHarness,
} from '../../core/platform/platform-test-harness';

const OPS = 'operacao@nexmind.invalid';
const NORTE_ADMIN = 'admin@norte.exemplo.invalid';

let h: PlatformHarness;
let norteId: string;
let sulId: string;

const limitStatus = async (tenantId: string, code: string) => {
  const res = await (await h.as(OPS)).get(`/v1/platform/tenants/${tenantId}`).expect(200);
  return res.body.limitsStatus.find((l: { code: string }) => l.code === code);
};

beforeAll(async () => {
  h = await startPlatformHarness(
    { PLATFORM_MFA_REQUIRED: 'false' },
    { imports: [ContractsModule] },
  );
  norteId = h.db.tenants.find((t) => t.slug === 'exemplo-norte')!.id;
  sulId = h.db.tenants.find((t) => t.slug === 'exemplo-sul')!.id;
}, 180_000);

afterAll(async () => {
  await h?.close();
});

describe('limites contratados (fase 14, entrega 3)', () => {
  it('o painel mostra limite efetivo, uso e se há exceção do cliente', async () => {
    const users = await limitStatus(norteId, 'users');
    expect(users.used).toBeGreaterThan(0);
    expect(users.limit).toBe(100);
    expect(users.overridden).toBe(true);
    const storage = await limitStatus(norteId, 'storage_bytes');
    expect(storage.overridden).toBe(false);
  });

  it('a função de uso respeita o RLS: um órgão não lê os números de outro', async () => {
    const app = new pg.Client({ connectionString: h.db.appUrl });
    await app.connect();
    try {
      await app.query('begin');
      await app.query("select set_config('app.tenant_id', $1, true)", [sulId]);
      const own = await app.query(`select core.limit_usage($1, 'users')::int as n`, [sulId]);
      const other = await app.query(
        `select core.limit_usage($1, 'users')::int as n, core.effective_limit($1, 'users') as lim`,
        [norteId],
      );
      expect(own.rows[0].n).toBeGreaterThan(0);
      expect(other.rows[0]).toEqual({ n: 0, lim: null });
      await expect(
        app.query('select * from core.tenant_limits_status($1)', [norteId]),
      ).rejects.toThrow(/permission denied/);
      await app.query('rollback');
    } finally {
      await app.end();
    }
  });

  it('convite acima do limite de usuários é recusado; ampliar o limite libera', async () => {
    const used = (await limitStatus(norteId, 'users')).used;
    const ops = await h.as(OPS);
    await ops
      .put(`/v1/platform/tenants/${norteId}/limits/users`, {
        value: used,
        reason: 'Teste do limite de usuários do contrato',
      })
      .expect(200);
    const admin = await h.as(NORTE_ADMIN, { tenant: 'exemplo-norte' });
    const roles = await admin.get('/v1/roles').expect(200);
    const viewer = roles.body.items.find((r: { code: string }) => r.code === 'viewer').id;
    const invite = {
      email: 'limite@norte.exemplo.invalid',
      fullName: '[FICTÍCIO] Pessoa Acima do Limite',
      roles: [{ roleId: viewer }],
    };
    const refused = await admin.post('/v1/users/invite', invite).expect(409);
    expect(refused.body).toMatchObject({ limit: 'users', used, max: used });
    // Recusado antes de criar a conta no provedor de identidade.
    expect(h.idp.accounts.has(invite.email)).toBe(false);

    const plan = await admin.get('/v1/plan-usage').expect(200);
    expect(plan.body.limits.find((l: { code: string }) => l.code === 'users')).toMatchObject({
      limit: used,
      used,
      percent: 100,
    });

    await ops
      .put(`/v1/platform/tenants/${norteId}/limits/users`, {
        value: used + 1,
        reason: 'Acréscimo de usuários pelo termo aditivo',
      })
      .expect(200);
    await admin.post('/v1/users/invite', invite).expect(201);
  });

  it('o orçamento do NexMind AI não passa do teto contratado', async () => {
    await (
      await h.as(OPS)
    )
      .put(`/v1/platform/tenants/${norteId}/limits/ai_monthly_cents`, {
        value: 5_000,
        reason: 'Teto de R$ 50 do NexMind AI no contrato',
      })
      .expect(200);
    const admin = await h.as(NORTE_ADMIN, { tenant: 'exemplo-norte' });
    const res = await admin.put('/v1/ai/settings', { monthlyBudgetBrl: 100 });
    expect(res.body).toMatchObject({ status: 409 });
    expect(res.body.limit).toBe('ai_monthly_cents');
    await admin.put('/v1/ai/settings', { monthlyBudgetBrl: 40 }).expect(200);
  });

  it('a tela "Plano e uso" é só de quem lê as configurações e não mostra valores', async () => {
    const admin = await h.as(NORTE_ADMIN, { tenant: 'exemplo-norte' });
    const res = await admin.get('/v1/plan-usage').expect(200);
    expect(res.body.subscription).toMatchObject({ status: 'active' });
    expect(res.body.modules.length).toBeGreaterThan(5);
    expect(JSON.stringify(res.body)).not.toMatch(/Cents"|"price/);
  });
});
