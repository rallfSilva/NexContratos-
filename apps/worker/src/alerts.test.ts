import { createDatabase } from '@nexmind/database';
import { startTestDatabase, type TestDatabase } from '@nexmind/database/testing';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  EXPIRED,
  certificateAlertText,
  contractAlertText,
  milestoneFor,
  parseMilestones,
  runDailyAlerts,
  runTenantAlerts,
} from './alerts.js';

describe('marcos de alerta', () => {
  const m = [90, 60, 30, 15, 7];
  it('escolhe o menor marco que ainda cobre os dias restantes', () => {
    expect(milestoneFor(120, m)).toBeNull();
    expect(milestoneFor(90, m)).toBe(90);
    expect(milestoneFor(65, m)).toBe(90);
    expect(milestoneFor(31, m)).toBe(60);
    expect(milestoneFor(8, m)).toBe(15);
    expect(milestoneFor(1, m)).toBe(7);
    expect(milestoneFor(0, m)).toBe(0);
    expect(milestoneFor(-3, m)).toBe(EXPIRED);
  });

  it('ignora configuração inválida do órgão', () => {
    expect(parseMilestones('x', [30])).toEqual([30]);
    expect(parseMilestones([0, -1, 400, 1.5], [30])).toEqual([30]);
    expect(parseMilestones([45, 10, 45], [30])).toEqual([45, 10]);
  });

  it('não presume prorrogação no texto', () => {
    const vencido = contractAlertText({ number: '001/2026', endsOn: '2026-11-30' }, -3);
    expect(vencido.title).toBe('Contrato 001/2026 com vigência encerrada em 30/11/2026');
    expect(vencido.body).toContain('Não há prorrogação registrada');
    expect(contractAlertText({ number: '1/2026', endsOn: '2026-12-04' }, 1).title).toBe(
      'Contrato 1/2026 vence em 1 dia (04/12/2026)',
    );
    expect(
      certificateAlertText({ kind: 'cndt', supplier: 'X', validUntil: '2026-12-10' }, 0).title,
    ).toBe('CNDT de X vence hoje');
  });
});

let db: TestDatabase;
let app: ReturnType<typeof createDatabase>;
let su: pg.Pool;
let norte: string;
let sul: string;

const today = () => new Date().toISOString().slice(0, 10);

beforeAll(async () => {
  db = await startTestDatabase();
  app = createDatabase({ connectionString: db.appUrl, max: 3 });
  su = new pg.Pool({ connectionString: db.superuserUrl, max: 1 });
  norte = db.tenants.find((t) => t.slug === 'exemplo-norte')!.id;
  sul = db.tenants.find((t) => t.slug === 'exemplo-sul')!.id;
}, 180_000);

afterAll(async () => {
  await app?.pool.end();
  await su?.end();
  await db?.stop();
});

const deliveries = async (tenantId: string, kind: string) =>
  (
    await su.query<{ entity_id: string; milestone: number; user_id: string }>(
      `select entity_id, milestone, user_id from contracts.alert_deliveries
       where tenant_id = $1 and alert_kind = $2`,
      [tenantId, kind],
    )
  ).rows;

describe('rotina diária', () => {
  it('avisa gestores e fiscais uma única vez por marco, com notificação e e-mail', async () => {
    const { rows: cs } = await su.query<{ id: string; ends_on: string }>(
      `select id, ends_on::text as ends_on from contracts.contracts
       where tenant_id = $1 and number = '001/2026'`,
      [norte],
    );
    const limpeza = cs[0]!;

    const first = await runTenantAlerts(app.pool, norte, { appUrl: 'https://contratos.example' });
    expect(first.notifications).toBeGreaterThan(0);
    expect(first.emails).toBe(first.notifications);

    const sent = (await deliveries(norte, 'contract_expiry')).filter(
      (d) => d.entity_id === limpeza.id,
    );
    // 65 dias para o fim: marco de 90.
    expect(sent.map((d) => d.milestone)).toEqual(sent.map(() => 90));
    // O fiscal administrativo designado está entre os destinatários.
    const { rows: fiscal } = await su.query<{ id: string }>(
      `select u.id from core.users u where u.email = 'fiscal.adm@norte.exemplo.invalid'`,
    );
    expect(sent.map((d) => d.user_id)).toContain(fiscal[0]!.id);

    const { rows: notes } = await su.query<{ title: string; payload: { href: string } }>(
      `select title, payload from core.notifications
       where tenant_id = $1 and type = 'contratos.vencimento' and user_id = $2`,
      [norte, fiscal[0]!.id],
    );
    // A rotina conta os dias no fuso do órgão (São Paulo), não em UTC.
    const localToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(
      new Date(),
    );
    const days = Math.round((Date.parse(limpeza.ends_on) - Date.parse(localToday)) / 86_400_000);
    expect(notes[0]!.title).toMatch(new RegExp(`^Contrato 001/2026 vence em ${days} dias`));
    expect(notes[0]!.payload.href).toBe(`/contratos/${limpeza.id}`);
    const { rows: mails } = await su.query<{ payload: { to: string; text: string } }>(
      `select payload from core.outbox_events
       where tenant_id = $1 and event_type = 'core.notification.email_requested'
         and payload->>'to' = 'fiscal.adm@norte.exemplo.invalid'`,
      [norte],
    );
    expect(mails[0]!.payload.text).toContain(`https://contratos.example/contratos/${limpeza.id}`);

    // Rodar de novo no mesmo dia não duplica nada.
    const again = await runTenantAlerts(app.pool, norte);
    expect(again.notifications).toBe(0);
  });

  it('avisa a vigência encerrada sem prorrogação e respeita os marcos do órgão', async () => {
    const { rows } = await su.query<{ id: string }>(
      // Ajuste de cenário: depois da aprovação, a vigência só muda com a marca dos livros (fase 07).
      `with ledger as (select set_config('contracts.ledger_write', 'on', true))
       update contracts.contracts set ends_on = current_date - 2 from ledger
       where tenant_id = $1 and number = '014/2026' returning id`,
      [norte],
    );
    const merenda = rows[0]!.id;
    await runTenantAlerts(app.pool, norte);
    const sent = (await deliveries(norte, 'contract_expiry')).filter(
      (d) => d.entity_id === merenda,
    );
    // Gestor e fiscal técnico designados, mais quem gerencia contratos naquela entidade.
    const { rows: designated } = await su.query<{ id: string }>(
      `select u.id from core.users u where u.email in
         ('gestor.saude@norte.exemplo.invalid', 'fiscal.tecnico@norte.exemplo.invalid')`,
    );
    expect(designated).toHaveLength(2);
    for (const d of designated) expect(sent.map((x) => x.user_id)).toContain(d.id);
    expect(sent.every((d) => d.milestone === EXPIRED)).toBe(true);
    const { rows: n } = await su.query(
      `select 1 from core.notifications
       where tenant_id = $1 and type = 'contratos.vigencia_encerrada' and payload->>'href' = $2`,
      [norte, `/contratos/${merenda}`],
    );
    expect(n.length).toBe(sent.length);
  });

  it('alerta certidões de fornecedores com contrato em execução', async () => {
    const { rows } = await su.query<{ supplier_id: string; organization_id: string }>(
      `select supplier_id, organization_id from contracts.contracts
       where tenant_id = $1 and number = '014/2026'`,
      [norte],
    );
    const supplierId = rows[0]!.supplier_id;
    const { rows: doc } = await su.query<{ id: string }>(
      `insert into contracts.supplier_documents (tenant_id, supplier_id, kind, valid_until)
       values ($1, $2, 'cndt', current_date + 5) returning id`,
      [norte, supplierId],
    );
    await runTenantAlerts(app.pool, norte);
    const sent = (await deliveries(norte, 'supplier_certificate')).filter(
      (d) => d.entity_id === doc[0]!.id,
    );
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.every((d) => d.milestone === 7)).toBe(true);
  });

  it('pula o órgão sem o módulo de alertas e não mistura órgãos', async () => {
    await su.query(
      `update core.tenant_modules set enabled = false
       where tenant_id = $1 and product_module_id =
         (select id from core.product_modules where code = 'contracts.alerts')`,
      [sul],
    );
    const r = await runTenantAlerts(app.pool, sul);
    expect(r.skipped).toBe('module_disabled');

    const all = await runDailyAlerts(app.pool, { now: new Date(`${today()}T12:00:00Z`) });
    expect(all.failures).toEqual([]);
    const { rows: cross } = await su.query(
      `select 1 from contracts.alert_deliveries a
       join contracts.contracts c on c.id = a.entity_id
       where a.alert_kind = 'contract_expiry' and c.tenant_id <> a.tenant_id`,
    );
    expect(cross).toEqual([]);
    const { rows: outsiders } = await su.query(
      `select 1 from contracts.alert_deliveries a
       where not exists (select 1 from core.memberships m
                         where m.tenant_id = a.tenant_id and m.user_id = a.user_id)`,
    );
    expect(outsiders).toEqual([]);
  });

  it('o histórico de avisos não pode ser alterado pela aplicação', async () => {
    const client = await app.pool.connect();
    try {
      await client.query('begin');
      await client.query("select set_config('app.tenant_id', $1, true)", [norte]);
      await expect(client.query('delete from contracts.alert_deliveries')).rejects.toThrow(
        /permission denied/,
      );
    } finally {
      await client.query('rollback');
      client.release();
    }
  });
});
