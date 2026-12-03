import { createDatabase } from '@nexmind/database';
import { startTestDatabase, type TestDatabase } from '@nexmind/database/testing';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runTenantAlerts } from './alerts.js';
import {
  actionDueText,
  inspectionUpcomingText,
  notifyCriticalOccurrence,
} from './inspection-alerts.js';

let db: TestDatabase;
let app: ReturnType<typeof createDatabase>;
let su: pg.Pool;
let norte: string;
let merenda: string;
const users: Record<string, { user: string; membership: string }> = {};

const GESTOR = 'gestor.saude@norte.exemplo.invalid';
const FISCAL = 'fiscal.tecnico@norte.exemplo.invalid';

beforeAll(async () => {
  db = await startTestDatabase();
  app = createDatabase({ connectionString: db.appUrl, max: 3 });
  su = new pg.Pool({ connectionString: db.superuserUrl, max: 1 });
  norte = db.tenants.find((t) => t.slug === 'exemplo-norte')!.id;
  merenda = (
    await su.query<{ id: string }>(
      `select id from contracts.contracts where tenant_id = $1 and number = '014/2026'`,
      [norte],
    )
  ).rows[0]!.id;
  for (const email of [GESTOR, FISCAL]) {
    const { rows } = await su.query<{ user: string; membership: string }>(
      `select u.id as "user", m.id as membership from core.users u
       join core.memberships m on m.user_id = u.id and m.tenant_id = $1 where u.email = $2`,
      [norte, email],
    );
    users[email] = rows[0]!;
  }
}, 180_000);

afterAll(async () => {
  await app?.pool.end();
  await su?.end();
  await db?.stop();
});

const now = new Date();
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(now);

async function inspection(daysFromToday: number) {
  const { rows } = await su.query<{ id: string }>(
    `insert into contracts.inspections (tenant_id, contract_id, kind, scheduled_start,
       responsible_membership_id, objective)
     values ($1, $2, 'periodica', (($3::date + $4::int)::timestamp + time '09:00') at time zone 'America/Sao_Paulo',
       $5, 'Conferir a entrega')
     returning id`,
    [norte, merenda, today, daysFromToday, users[FISCAL]!.membership],
  );
  return rows[0]!.id;
}

const deliveries = async (kind: string, entityId: string) =>
  (
    await su.query<{ user_id: string; milestone: number }>(
      `select user_id, milestone from contracts.alert_deliveries
       where alert_kind = $1 and entity_id = $2 order by user_id`,
      [kind, entityId],
    )
  ).rows;

describe('textos', () => {
  it('descreve a inspeção e a providência', () => {
    expect(
      inspectionUpcomingText(
        { number: 3, year: 2026, contract: '014/2026', date: '2026-12-10', time: '09:00' },
        1,
      ).title,
    ).toBe('Inspeção 3/2026 (contrato 014/2026) amanhã, 10/12/2026 às 09:00');
    expect(
      actionDueText({ contract: '014/2026', action: 'Repor o arroz', dueOn: '2026-12-01' }, -2)
        .title,
    ).toBe('Providência vencida em 01/12/2026 (contrato 014/2026)');
  });
});

describe('alertas da fiscalização na rotina diária', () => {
  it('avisa inspeção de amanhã, inspeção atrasada, providência a vencer e prazo esgotado', async () => {
    const tomorrow = await inspection(1);
    const late = await inspection(-3);
    const action = (
      await su.query<{ id: string }>(
        `insert into contracts.corrective_actions (tenant_id, contract_id, inspection_id,
           description, required_action, responsible_membership_id, due_on)
         values ($1, $2, $3, 'Repor', 'Repor o arroz', $4, $5::date + 2) returning id`,
        [norte, merenda, late, users[FISCAL]!.membership, today],
      )
    ).rows[0]!.id;
    const comm = (
      await su.query<{ id: string }>(
        `insert into contracts.occurrence_communications (tenant_id, contract_id, kind,
           recipient_name, subject, body, response_days, response_due_on, status, submitted_at,
           submitted_by, approved_at, approved_by, send_channel, sent_at, sent_by)
         values ($1, $2, 'solicitacao_esclarecimento', 'Empresa', 'Assunto', 'Texto', 5,
           $3::date - 1, 'enviada', now(), $4, now(), $5, 'oficio', now() - interval '6 days', $4)
         returning id`,
        [norte, merenda, today, users[FISCAL]!.user, users[GESTOR]!.user],
      )
    ).rows[0]!.id;

    const first = await runTenantAlerts(app.pool, norte, { now });
    expect(first.notifications).toBeGreaterThanOrEqual(6);

    expect((await deliveries('inspection_upcoming', tomorrow)).map((d) => d.user_id)).toEqual([
      users[FISCAL]!.user,
    ]);
    expect((await deliveries('inspection_overdue', late)).map((d) => d.user_id).sort()).toEqual(
      [users[FISCAL]!.user, users[GESTOR]!.user].sort(),
    );
    expect((await deliveries('corrective_action_due', action)).map((d) => d.milestone)).toEqual([
      3, 3,
    ]);
    expect((await deliveries('communication_response_due', comm)).length).toBe(2);
    const status = await su.query<{ status: string }>(
      'select status from contracts.occurrence_communications where id = $1',
      [comm],
    );
    expect(status.rows[0]!.status).toBe('prazo_esgotado');
    const history = await su.query<{ to_status: string }>(
      `select to_status from contracts.inspection_record_history
       where record_id = $1 order by occurred_at desc limit 1`,
      [comm],
    );
    expect(history.rows[0]!.to_status).toBe('prazo_esgotado');

    const notification = await su.query<{ title: string; payload: { href: string } }>(
      `select title, payload from core.notifications
       where user_id = $1 and type = 'contratos.inspecao_agendada'`,
      [users[FISCAL]!.user],
    );
    expect(notification.rows[0]!.payload.href).toBe(`/fiscalizacao/inspecoes/${tomorrow}`);

    // Rodar de novo no mesmo dia não duplica.
    const again = await runTenantAlerts(app.pool, norte, { now });
    const before = await deliveries('inspection_overdue', late);
    expect(before.length).toBe(2);
    expect(again.notifications).toBeLessThan(first.notifications);
  });

  it('órgão sem o módulo de fiscalização não recebe esses alertas', async () => {
    const sul = db.tenants.find((t) => t.slug === 'exemplo-sul')!.id;
    const r = await runTenantAlerts(app.pool, sul, { now });
    expect(r.notifications).toBe(0);
  });
});

describe('ocorrência crítica', () => {
  it('avisa na hora os designados, menos quem registrou, uma única vez', async () => {
    const occ = (
      await su.query<{ id: string }>(
        `insert into contracts.contract_occurrences (tenant_id, contract_id, type, category,
           description, identified_on, severity, created_by)
         values ($1, $2, 'nao_conformidade', 'problema_seguranca',
           'Botijão de gás com vazamento na cozinha', $3, 'critica', $4) returning id`,
        [norte, merenda, today, users[FISCAL]!.user],
      )
    ).rows[0]!.id;
    const job = {
      tenantId: norte,
      occurrenceId: occ,
      actorUserId: users[FISCAL]!.user,
      appUrl: 'https://x.example/',
    };
    const r = await notifyCriticalOccurrence(app.pool, job);
    expect(r.notifications).toBe(1);
    expect((await deliveries('critical_occurrence', occ)).map((d) => d.user_id)).toEqual([
      users[GESTOR]!.user,
    ]);
    expect((await notifyCriticalOccurrence(app.pool, job)).notifications).toBe(0);
    const mail = await su.query<{ payload: { text: string } }>(
      `select payload from core.outbox_events where correlation_id = $1`,
      [`alertas:critical_occurrence:${occ}:0`],
    );
    expect(mail.rows[0]!.payload.text).toContain(
      `https://x.example/fiscalizacao/ocorrencias/${occ}`,
    );
  });
});
