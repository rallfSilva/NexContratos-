import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type PlatformHarness, startPlatformHarness } from './platform-test-harness';
import { toCsv } from './platform-operations.controller';

const SUPER = 'plataforma@nexmind.invalid';
const SUPPORT = 'suporte@nexmind.invalid';
const COMMERCIAL = 'comercial@nexmind.invalid';
const SUL_ADMIN = 'admin@sul.exemplo.invalid';

let h: PlatformHarness;
let sulId: string;

beforeAll(async () => {
  h = await startPlatformHarness({ PLATFORM_MFA_REQUIRED: 'false' });
  sulId = h.db.tenants.find((t) => t.slug === 'exemplo-sul')!.id;
}, 180_000);

afterAll(async () => {
  await h?.close();
});

describe('resumo, consumo e exportações (fase 14, entrega 4)', () => {
  it('resumo com números reais; valores só para quem vê preços; "sem dados" sem medição', async () => {
    await h.owner.query(
      `update core.subscriptions set monthly_value_cents = 250000 where tenant_id = $1`,
      [sulId],
    );
    const commercial = await (await h.as(COMMERCIAL)).get('/v1/platform/summary').expect(200);
    expect(commercial.body).toMatchObject({
      totalTenants: 2,
      contractedMonthlyCents: 250000,
      receivedThisMonthCents: 0,
      usage: null,
    });
    const support = await (await h.as(SUPPORT)).get('/v1/platform/summary').expect(200);
    expect(support.body).toMatchObject({ contractedMonthlyCents: null, pricesVisible: false });
  });

  it('consumo mês a mês contra o contratado', async () => {
    await h.owner.query(
      `insert into core.usage_counters (tenant_id, counter_code, period, value) values
         ($1, 'users_active', date_trunc('month', current_date)::date, 7),
         ($1, 'users_active', (date_trunc('month', current_date) - interval '1 month')::date, 5),
         ($1, 'storage_bytes', date_trunc('month', current_date)::date, 1048576)`,
      [sulId],
    );
    const res = await (await h.as(SUPPORT)).get(`/v1/platform/tenants/${sulId}/usage`).expect(200);
    expect(res.body.contracted.users).toBe(25);
    expect(res.body.months).toHaveLength(2);
    expect(res.body.months[0].counters).toEqual({ users_active: 7, storage_bytes: 1048576 });
    const summary = await (await h.as(SUPPORT)).get('/v1/platform/summary').expect(200);
    expect(summary.body.usage).toMatchObject({ activeUsers: 7, storageBytes: 1048576 });
  });

  it('exporta CSV com separador ";" e esconde valores sem permissão de preço', async () => {
    const tenants = await (
      await h.as(SUPPORT)
    )
      .get('/v1/platform/exports/clientes.csv')
      .expect(200);
    expect(tenants.headers['content-type']).toMatch(/text\/csv/);
    expect(tenants.text.startsWith('\uFEFFCliente;Endereço;')).toBe(true);
    expect(tenants.text).toContain('exemplo-sul');
    const subs = await (await h.as(SUPPORT)).get('/v1/platform/exports/assinaturas').expect(200);
    expect(subs.text).toContain('restrito');
    const subsCommercial = await (
      await h.as(COMMERCIAL)
    )
      .get('/v1/platform/exports/assinaturas')
      .expect(200);
    expect(subsCommercial.text).toContain('2500,00');
    await (await h.as(SUPPORT)).get('/v1/platform/exports/outra-coisa').expect(422);
  });

  it('escapa aspas, ponto e vírgula e quebras de linha', () => {
    expect(toCsv(['a'], [['x;y'], ['diz "oi"'], [null]])).toBe(
      '\uFEFFa\r\n"x;y"\r\n"diz ""oi"""\r\n\r\n',
    );
  });
});

describe('saúde ao vivo', () => {
  it('mede o que dá para medir e declara o que não é monitorado', async () => {
    const res = await (await h.as(SUPPORT)).get('/v1/platform/health').expect(200);
    const byKey = Object.fromEntries(
      res.body.checks.map((c: { key: string; status: string }) => [c.key, c]),
    );
    expect(byKey.postgres).toMatchObject({ status: 'up' });
    expect(typeof byKey.postgres.latencyMs).toBe('number');
    expect(['up', 'down', 'not_configured']).toContain(byKey.keycloak.status);
    expect(res.body.ai).toEqual({ requests24h: 0, errors24h: 0, lastErrorAt: null });
    expect(res.body.notMonitored.length).toBeGreaterThan(0);
  });
});

describe('aviso de manutenção', () => {
  it('só o superadmin publica; o app do órgão mostra; mensagem vazia tira', async () => {
    const notice = {
      message: 'Manutenção programada no sábado, das 22h às 23h.',
      level: 'warn',
      reason: 'Atualização do banco de dados',
    };
    await (await h.as(SUPPORT)).put('/v1/platform/settings/maintenance', notice).expect(403);
    await (await h.as(SUPER)).put('/v1/platform/settings/maintenance', notice).expect(200);
    const me = await (await h.as(SUL_ADMIN, { tenant: 'exemplo-sul' })).get('/v1/me').expect(200);
    expect(me.body.maintenanceNotice).toEqual({ message: notice.message, level: 'warn' });

    await (
      await h.as(SUPER)
    )
      .put('/v1/platform/settings/maintenance', { message: '', reason: 'Manutenção concluída' })
      .expect(200);
    const after = await (await h.as(SUL_ADMIN, { tenant: 'exemplo-sul' })).get('/v1/me');
    expect(after.body.maintenanceNotice).toBeNull();
    const audit = await h.owner.query(
      `select count(*)::int as n from core.platform_audit_logs where action = 'platform.settings.maintenance'`,
    );
    expect(audit.rows[0].n).toBe(2);
  });
});
