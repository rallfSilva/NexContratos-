import { createDatabase } from '@nexmind/database';
import { startTestDatabase, type TestDatabase } from '@nexmind/database/testing';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type ScheduleDeps, runDueSchedules } from './schedules.js';

let db: TestDatabase;
let app: ReturnType<typeof createDatabase>;
let su: pg.Pool;
let norte: string;
const people: Record<string, { user: string; membership: string }> = {};

const objects = new Map<string, { body: Buffer; type: string }>();
const emails: { to: string; subject: string; text: string }[] = [];
const deps = (over: Partial<ScheduleDeps> = {}): ScheduleDeps => ({
  bucket: 'nexmind-files',
  getObject: async (bucket, key) => {
    const o = objects.get(`${bucket}/${key}`);
    if (!o) throw new Error('não encontrado');
    return o.body;
  },
  putObject: async (bucket, key, body, type) => {
    objects.set(`${bucket}/${key}`, { body, type });
  },
  render: async (html, code) => Buffer.from(`%PDF-1.7\n${code}\n${html}`),
  email: async (to, subject, text) => {
    emails.push({ to, subject, text });
  },
  appUrl: 'https://contratos.exemplo.invalid',
  ...over,
});

const fileOf = async (deliveryId: string) => {
  const { rows } = await su.query<{ bucket: string; object_key: string; mime_type: string }>(
    `select f.bucket, f.object_key, f.mime_type from contracts.report_deliveries d
     join core.files f on f.id = d.file_id where d.id = $1`,
    [deliveryId],
  );
  const f = rows[0]!;
  return { ...f, body: objects.get(`${f.bucket}/${f.object_key}`)!.body.toString('utf8') };
};

async function template(kind: string, definition: unknown): Promise<string> {
  const { rows } = await su.query<{ id: string }>(
    `insert into contracts.report_templates (tenant_id, name, kind, definition, owner_user_id)
     values ($1, 'Modelo de teste', $2, $3::jsonb, $4) returning id`,
    [norte, kind, JSON.stringify(definition), people.admin!.user],
  );
  return rows[0]!.id;
}

async function schedule(
  templateId: string,
  recipients: string[],
  extra: { format?: string; emailLink?: boolean } = {},
): Promise<string> {
  const { rows } = await su.query<{ id: string }>(
    `insert into contracts.report_schedules (tenant_id, template_id, name, frequency, hour, format,
       recipient_membership_ids, email_link, responsible_user_id, next_run_at)
     values ($1, $2, 'Contratos da semana', 'diario', 7, $3, $4::uuid[], $5, $6,
       now() - interval '1 minute') returning id`,
    [
      norte,
      templateId,
      extra.format ?? 'csv',
      `{${recipients.join(',')}}`,
      extra.emailLink ?? false,
      people.admin!.user,
    ],
  );
  return rows[0]!.id;
}

const deliveriesOf = async (scheduleId: string) =>
  (
    await su.query<{
      id: string;
      membership_id: string;
      status: string;
      reason: string | null;
      verification_code: string | null;
      emailed: boolean;
      rows: number | null;
    }>(
      `select id, membership_id, status, reason, verification_code, emailed, rows
       from contracts.report_deliveries where schedule_id = $1 order by created_at`,
      [scheduleId],
    )
  ).rows;

beforeAll(async () => {
  db = await startTestDatabase();
  app = createDatabase({ connectionString: db.appUrl, max: 3 });
  su = new pg.Pool({ connectionString: db.superuserUrl, max: 1 });
  norte = db.tenants.find((t) => t.slug === 'exemplo-norte')!.id;
  for (const [key, email] of [
    ['admin', 'admin@norte.exemplo.invalid'],
    ['fiscal', 'fiscal.tecnico@norte.exemplo.invalid'],
    ['consulta', 'consulta@norte.exemplo.invalid'],
  ] as const) {
    people[key] = (
      await su.query<{ user: string; membership: string }>(
        `select u.id as "user", m.id as membership from core.users u
         join core.memberships m on m.user_id = u.id and m.tenant_id = $1 where u.email = $2`,
        [norte, email],
      )
    ).rows[0]!;
  }
}, 180_000);

afterAll(async () => {
  await app?.pool.end();
  await su?.end();
  await db?.stop();
});

describe('relatórios agendados', () => {
  it('gera um arquivo por destinatário, com o alcance de cada um, e remove quem perdeu o vínculo', async () => {
    const t = await template('construtor', {
      dataset: 'contratos',
      fields: ['contrato', 'fornecedor'],
      filters: [],
      sort: [{ field: 'contrato', dir: 'asc' }],
    });
    const s = await schedule(t, [
      people.admin!.membership,
      people.fiscal!.membership,
      people.consulta!.membership,
    ]);
    await su.query(`update core.memberships set status = 'suspended' where id = $1`, [
      people.consulta!.membership,
    ]);
    try {
      const r = await runDueSchedules(app.pool, deps());
      expect(r.failures).toEqual([]);
      expect(r.runs).toBe(1);
      expect(r.delivered).toBe(2);
      expect(r.removed).toBe(1);

      const ds = await deliveriesOf(s);
      const byMember = Object.fromEntries(ds.map((d) => [d.membership_id, d]));
      expect(byMember[people.consulta!.membership]).toMatchObject({
        status: 'sem_permissao',
        reason: 'vínculo inativo no órgão',
      });
      const admin = await fileOf(byMember[people.admin!.membership]!.id);
      const fiscal = await fileOf(byMember[people.fiscal!.membership]!.id);
      expect(admin.mime_type).toBe('text/csv');
      // O fiscal só vê o contrato em que atua; o administrador vê todos.
      expect(fiscal.body).toContain('014/2026');
      expect(byMember[people.fiscal!.membership]!.rows).toBe(1);
      expect(byMember[people.admin!.membership]!.rows).toBeGreaterThan(1);
      expect(admin.body).toContain('014/2026');

      const { rows: after } = await su.query<{
        recipients: string[];
        next_run_at: Date;
        last_status: string;
      }>(
        `select recipient_membership_ids as recipients, next_run_at, last_status
         from contracts.report_schedules where id = $1`,
        [s],
      );
      expect(after[0]!.recipients).not.toContain(people.consulta!.membership);
      expect(after[0]!.recipients).toHaveLength(2);
      expect(after[0]!.next_run_at.getTime()).toBeGreaterThan(Date.now());
      expect(after[0]!.last_status).toBe('concluida_falhas');

      const { rows: notes } = await su.query<{ user_id: string; type: string }>(
        `select user_id, type from core.notifications
         where tenant_id = $1 and type like 'contratos.relatorio_agendado%'`,
        [norte],
      );
      expect(notes.map((n) => n.type).sort()).toEqual([
        'contratos.relatorio_agendado',
        'contratos.relatorio_agendado',
        'contratos.relatorio_agendado_alerta',
      ]);

      // Sem vencidos, a volta seguinte não gera nada.
      const again = await runDueSchedules(app.pool, deps());
      expect(again.runs).toBe(0);
    } finally {
      await su.query(`update core.memberships set status = 'active' where id = $1`, [
        people.consulta!.membership,
      ]);
      await su.query(`update contracts.report_schedules set active = false where id = $1`, [s]);
    }
  });

  it('PDF da central leva código de verificação e o e-mail só traz o link', async () => {
    const t = await template('central', { kind: 'contratos_relacao' });
    const s = await schedule(t, [people.fiscal!.membership], { format: 'pdf', emailLink: true });
    emails.length = 0;
    const r = await runDueSchedules(app.pool, deps());
    expect(r.delivered).toBe(1);
    const [d] = await deliveriesOf(s);
    expect(d!.status).toBe('entregue');
    expect(d!.verification_code).toMatch(/^[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/);
    expect(d!.emailed).toBe(true);
    const file = await fileOf(d!.id);
    expect(file.mime_type).toBe('application/pdf');
    expect(file.body).toContain(d!.verification_code!);
    expect(file.body).toContain('Relatório agendado');
    expect(emails).toHaveLength(1);
    expect(emails[0]!.to).toBe('fiscal.tecnico@norte.exemplo.invalid');
    expect(emails[0]!.text).toContain(
      'https://contratos.exemplo.invalid/inteligencia/relatorios/entregas',
    );
    expect(emails[0]!.text).not.toContain('014/2026');
    await su.query(`update contracts.report_schedules set active = false where id = $1`, [s]);
  });

  it('sem permissão da área, sai da lista; o último destinatário desativa o agendamento', async () => {
    const t = await template('construtor', {
      dataset: 'pagamentos',
      fields: ['contrato'],
      filters: [],
    });
    const s = await schedule(t, [people.fiscal!.membership]);
    // Papéis vencidos: o fiscal perde a leitura antes da execução.
    const { rows: roles } = await su.query<{ id: string; valid_until: string | null }>(
      `select id, valid_until::text from core.user_roles where membership_id = $1`,
      [people.fiscal!.membership],
    );
    await su.query(
      `update core.user_roles set valid_until = current_date - 1 where membership_id = $1`,
      [people.fiscal!.membership],
    );
    const r = await runDueSchedules(app.pool, deps({ email: null })).finally(async () => {
      for (const role of roles) {
        await su.query('update core.user_roles set valid_until = $2 where id = $1', [
          role.id,
          role.valid_until,
        ]);
      }
    });
    expect(r.removed).toBe(1);
    const [d] = await deliveriesOf(s);
    expect(d).toMatchObject({
      status: 'sem_permissao',
      reason: 'sem permissão de leitura da área',
    });
    const { rows } = await su.query<{ active: boolean; next_run_at: Date | null }>(
      'select active, next_run_at from contracts.report_schedules where id = $1',
      [s],
    );
    expect(rows[0]).toEqual({ active: false, next_run_at: null });
  });

  it('sem Chromium, a entrega em PDF falha com motivo e a execução registra a falha', async () => {
    const t = await template('construtor', {
      dataset: 'contratos',
      fields: ['contrato'],
      filters: [],
    });
    const s = await schedule(t, [people.admin!.membership], { format: 'pdf' });
    const r = await runDueSchedules(app.pool, deps({ render: null }));
    expect(r.failed).toBe(1);
    const [d] = await deliveriesOf(s);
    expect(d!.status).toBe('falhou');
    expect(d!.reason).toContain('Chromium');
    const { rows } = await su.query<{ status: string; error: string }>(
      'select status, error from contracts.report_schedule_runs where schedule_id = $1',
      [s],
    );
    expect(rows[0]!.status).toBe('falhou');
    await su.query(`update contracts.report_schedules set active = false where id = $1`, [s]);
  });
});
