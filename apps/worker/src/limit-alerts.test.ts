import { createDatabase } from '@nexmind/database';
import { startTestDatabase, type TestDatabase } from '@nexmind/database/testing';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runTenantAlerts } from './alerts.js';
import { limitAlertText, limitMilestone } from './limit-alerts.js';

let db: TestDatabase;
let app: ReturnType<typeof createDatabase>;
let su: pg.Pool;
let sul: string;

beforeAll(async () => {
  db = await startTestDatabase();
  app = createDatabase({ connectionString: db.appUrl, max: 3 });
  su = new pg.Pool({ connectionString: db.superuserUrl, max: 1 });
  sul = db.tenants.find((t) => t.slug === 'exemplo-sul')!.id;
}, 180_000);

afterAll(async () => {
  await app?.pool.end();
  await su?.end();
  await db?.stop();
});

describe('marco e texto do aviso de limite', () => {
  it('80% e 100% por mês', () => {
    expect(limitMilestone('2026-12-07', 79)).toBeNull();
    expect(limitMilestone('2026-12-07', 80)).toBe(202612080);
    expect(limitMilestone('2026-12-07', 130)).toBe(202612100);
    expect(limitAlertText('users', 100, 25, 25).body).toContain('Nada foi apagado');
    expect(limitAlertText('storage_bytes', 85, 0.85 * 1024 ** 3, 1024 ** 3).title).toBe(
      'Armazenamento: 80% do contratado',
    );
  });
});

describe('avisos de limite contratado', () => {
  it('avisa o administrador do órgão a 100% uma vez por mês', async () => {
    const { rows } = await su.query<{ n: number }>(
      `select count(*)::int as n from core.memberships
       where tenant_id = $1 and status in ('active', 'invited')`,
      [sul],
    );
    await su.query(
      `insert into core.tenant_limits (tenant_id, limit_code, limit_value) values ($1, 'users', $2)
       on conflict (tenant_id, limit_code) do update set limit_value = excluded.limit_value`,
      [sul, rows[0]!.n],
    );
    const now = new Date('2026-12-07T12:00:00Z');
    await runTenantAlerts(app.pool, sul, { now });
    await runTenantAlerts(app.pool, sul, { now });
    const notes = await su.query<{ email: string; title: string }>(
      `select u.email, n.title from core.notifications n join core.users u on u.id = n.user_id
       where n.tenant_id = $1 and n.type = 'plano.limite'`,
      [sul],
    );
    expect(notes.rows).toEqual([
      { email: 'admin@sul.exemplo.invalid', title: 'Limite de usuários atingido' },
    ]);
    const deliveries = await su.query(
      `select milestone from contracts.alert_deliveries
       where tenant_id = $1 and alert_kind = 'plan_limit_users'`,
      [sul],
    );
    expect(deliveries.rows).toEqual([{ milestone: 202612100 }]);
    // A mesma rotina grava o consumo do mês para o Painel NexMind.
    const usage = await su.query<{ counter_code: string; value: string }>(
      `select counter_code, value from core.usage_counters
       where tenant_id = $1 and period = '2026-12-01' order by counter_code`,
      [sul],
    );
    expect(usage.rows.map((r) => r.counter_code)).toEqual([
      'ai_cost_cents',
      'ai_requests',
      'contracts',
      'files',
      'storage_bytes',
      'users_active',
      'users_invited',
      'users_logged_in',
    ]);
    expect(
      Number(usage.rows.find((r) => r.counter_code === 'users_active')!.value),
    ).toBeGreaterThan(0);
  });
});
