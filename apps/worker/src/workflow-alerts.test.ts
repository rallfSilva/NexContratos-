import { createDatabase } from '@nexmind/database';
import { startTestDatabase, type TestDatabase } from '@nexmind/database/testing';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runTenantAlerts } from './alerts.js';

/** Fase 10, entrega 5: tarefa vencida e escalonamento do fluxo genérico. */
let db: TestDatabase;
let app: ReturnType<typeof createDatabase>;
let su: pg.Pool;
let norte: string;

beforeAll(async () => {
  db = await startTestDatabase();
  app = createDatabase({ connectionString: db.appUrl, max: 3 });
  su = new pg.Pool({ connectionString: db.superuserUrl, max: 1 });
  norte = db.tenants.find((t) => t.slug === 'exemplo-norte')!.id;
}, 180_000);

afterAll(async () => {
  await app?.pool.end();
  await su?.end();
  await db?.stop();
});

const LOCAL_TODAY = `(now() at time zone 'America/Sao_Paulo')::date`;
const one = async <T>(q: string, p: unknown[] = []) => (await su.query(q, p)).rows[0] as T;

describe('prazos do fluxo genérico', () => {
  it('avisa quem pode assumir a tarefa vencida e escala para quem distribui', async () => {
    const user = async (email: string) =>
      one<{ user_id: string; membership_id: string }>(
        `select u.id as user_id, m.id as membership_id from core.users u
         join core.memberships m on m.user_id = u.id where u.email = $1 and m.tenant_id = $2`,
        [email, norte],
      );
    const contratos = await user('contratos@norte.exemplo.invalid');
    const prefeito = await user('prefeito@norte.exemplo.invalid');
    const admin = await user('admin@norte.exemplo.invalid');
    const def = await one<{
      definition_id: string;
      version_id: string;
      stage_id: string;
      role_id: string;
    }>(
      `select d.id as definition_id, v.id as version_id, s.id as stage_id, s.assignee_role_id as role_id
       from contracts.workflow_definitions d
       join contracts.workflow_definition_versions v on v.definition_id = d.id and v.status = 'publicada'
       join contracts.workflow_stages s on s.version_id = v.id and s.position = 1
       where d.tenant_id = $1 and d.code = 'processo_avulso'`,
      [norte],
    );
    const client = await su.connect();
    let taskId = '';
    let instanceId = '';
    try {
      await client.query('begin');
      await client.query("select set_config('app.tenant_id', $1, true)", [norte]);
      const w = await client.query<{ id: string }>(
        `insert into contracts.workflow_instances (tenant_id, definition_id, version_id, number, title,
           subject, started_by, started_by_membership_id, current_stage_id)
         values ($1, $2, $3, 'WF-2026-000900', 'Processo parado', 'processo', $4, $5, $6)
         returning id`,
        [
          norte,
          def.definition_id,
          def.version_id,
          prefeito.user_id,
          prefeito.membership_id,
          def.stage_id,
        ],
      );
      instanceId = w.rows[0]!.id;
      const t = await client.query<{ id: string }>(
        `insert into contracts.workflow_tasks (tenant_id, instance_id, stage_id, assignee_type,
           assignee_role_id, due_on)
         values ($1, $2, $3, 'perfil', $4, ${LOCAL_TODAY} - 5) returning id`,
        [norte, instanceId, def.stage_id, def.role_id],
      );
      taskId = t.rows[0]!.id;
      await client.query('commit');
    } finally {
      client.release();
    }

    await runTenantAlerts(app.pool, norte);
    const sent = async (kind: string) =>
      (
        await su.query<{ user_id: string }>(
          `select user_id from contracts.alert_deliveries where alert_kind = $1 and entity_id = $2`,
          [kind, taskId],
        )
      ).rows.map((r) => r.user_id);
    expect(await sent('workflow_task_overdue')).toContain(contratos.user_id);
    expect(await sent('workflow_task_overdue')).not.toContain(prefeito.user_id);
    expect(await sent('workflow_escalation')).toContain(admin.user_id);
    const events = await su.query(
      `select 1 from contracts.workflow_events where instance_id = $1 and event_type = 'escalonamento'`,
      [instanceId],
    );
    expect(events.rowCount).toBe(1);

    // uma vez por prazo
    const again = await runTenantAlerts(app.pool, norte);
    expect(again.notifications).toBe(0);
    expect(
      (
        await su.query(
          `select 1 from contracts.workflow_events where instance_id = $1 and event_type = 'escalonamento'`,
          [instanceId],
        )
      ).rowCount,
    ).toBe(1);
  });
});
