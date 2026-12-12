import { createDatabase } from '@nexmind/database';
import { startTestDatabase, type TestDatabase } from '@nexmind/database/testing';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runTenantAlerts } from './alerts.js';

/** Fase 13, entrega 6: prazos do portal para a contratada e prazo vencido para a equipe. */
let db: TestDatabase;
let app: ReturnType<typeof createDatabase>;
let su: pg.Pool;
let norte: string;
let contractId: string;
let accountId: string;

const EMAIL = 'pessoa@contratada.exemplo.invalid';
const LOCAL_TODAY = `(now() at time zone 'America/Sao_Paulo')::date`;
const opts = {
  appUrl: 'https://app.exemplo.invalid',
  portalEmail: true,
  portalUrl: 'https://portal.exemplo.invalid',
};

beforeAll(async () => {
  db = await startTestDatabase();
  app = createDatabase({ connectionString: db.appUrl, max: 3 });
  su = new pg.Pool({ connectionString: db.superuserUrl, max: 1 });
  norte = db.tenants.find((t) => t.slug === 'exemplo-norte')!.id;
  await su.query(
    `insert into core.tenant_modules (tenant_id, product_module_id, source, enabled)
     select $1, pm.id, 'addon', true from core.product_modules pm
     where pm.code = 'contracts.supplier_portal'
     on conflict (tenant_id, product_module_id) do update set enabled = true`,
    [norte],
  );
  const c = (
    await su.query<{ id: string; supplier_id: string }>(
      `select id, supplier_id from contracts.contracts
       where tenant_id = $1 and status = 'active' and deleted_at is null and ends_on >= current_date
       order by number limit 1`,
      [norte],
    )
  ).rows[0]!;
  contractId = c.id;
  const contact = (
    await su.query<{ id: string }>(
      `insert into contracts.supplier_contacts (tenant_id, supplier_id, kind, name, email)
       values ($1, $2, 'preposto', 'Pessoa Fictícia', $3) returning id`,
      [norte, c.supplier_id, EMAIL],
    )
  ).rows[0]!;
  accountId = (
    await su.query<{ id: string }>(
      `insert into contracts.portal_accounts
         (tenant_id, supplier_id, contact_id, email, full_name, keycloak_subject, status, activated_at)
       values ($1, $2, $3, $4, 'Pessoa Fictícia', 'sub-portal-alertas', 'active', now()) returning id`,
      [norte, c.supplier_id, contact.id, EMAIL],
    )
  ).rows[0]!.id;
  const staff = (
    await su.query<{ id: string }>(
      `select id from core.users where email = 'contratos@norte.exemplo.invalid'`,
    )
  ).rows[0]!;
  await su.query(
    `insert into contracts.portal_contract_grants
       (tenant_id, account_id, contract_id, profile, reason, granted_by)
     values ($1, $2, $3, 'atuacao', 'Teste dos avisos de prazo', $4)`,
    [norte, accountId, contractId, staff.id],
  );
}, 180_000);

afterAll(async () => {
  await app?.pool.end();
  await su?.end();
  await db?.stop();
});

async function request(number: number, dueInDays: number) {
  return (
    await su.query<{ id: string }>(
      `insert into contracts.contractor_requests
         (tenant_id, contract_id, number, kind, title, description, due_on)
       values ($1, $2, $3, 'esclarecimento', 'Pedido de teste', 'Texto interno SIGILO-9',
         ${LOCAL_TODAY} + $4::int) returning id`,
      [norte, contractId, 900 + number, dueInDays],
    )
  ).rows[0]!.id;
}

const notices = async (href: string) =>
  (
    await su.query<{ category: string; emailed: boolean }>(
      `select category, emailed from contracts.portal_notifications where href = $1`,
      [href],
    )
  ).rows;
const mails = async () =>
  (
    await su.query<{ payload: { text: string } }>(
      `select payload from core.outbox_events
       where event_type = 'core.notification.email_requested' and payload ->> 'to' = $1`,
      [EMAIL],
    )
  ).rows;

describe('prazos do portal', () => {
  it('avisa a contratada uma vez por prazo, com e-mail só de aviso, e respeita a preferência', async () => {
    const near = await request(1, 3);
    const far = await request(2, 30);
    await runTenantAlerts(app.pool, norte, opts);
    await runTenantAlerts(app.pool, norte, opts);
    expect(await notices(`/solicitacoes/${near}`)).toEqual([{ category: 'prazo', emailed: true }]);
    expect(await notices(`/solicitacoes/${far}`)).toEqual([]);
    const sent = await mails();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.payload.text).toContain(`https://portal.exemplo.invalid/solicitacoes/${near}`);
    expect(sent[0]!.payload.text).not.toContain('SIGILO-9');

    await su.query(
      `insert into core.notification_preferences (tenant_id, portal_account_id, category, email)
       values ($1, $2, 'prazo', false)`,
      [norte, accountId],
    );
    const other = await request(3, 2);
    await runTenantAlerts(app.pool, norte, opts);
    expect(await notices(`/solicitacoes/${other}`)).toEqual([
      { category: 'prazo', emailed: false },
    ]);
    expect(await mails()).toHaveLength(1);
  });

  it('sem e-mail no ambiente o aviso fica só no portal', async () => {
    await su.query(`delete from core.notification_preferences where portal_account_id = $1`, [
      accountId,
    ]);
    const id = await request(4, 1);
    await runTenantAlerts(app.pool, norte, { ...opts, portalEmail: false });
    expect(await notices(`/solicitacoes/${id}`)).toEqual([{ category: 'prazo', emailed: false }]);
    expect(await mails()).toHaveLength(1);
  });

  it('avisa a equipe do contrato do prazo vencido da contratada, uma vez por prazo', async () => {
    const late = await request(5, -1);
    await runTenantAlerts(app.pool, norte, opts);
    await runTenantAlerts(app.pool, norte, opts);
    const { rows } = await su.query<{ user_id: string }>(
      `select user_id from contracts.alert_deliveries
       where alert_kind = 'contractor_request_overdue' and entity_id = $1`,
      [late],
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(new Set(rows.map((r) => r.user_id)).size).toBe(rows.length);
    const n = await su.query<{ n: number }>(
      `select count(*)::int as n from core.notifications
       where type = 'contratos.solicitacao_vencida' and payload ->> 'href' like $1`,
      [`%/solicitacoes/${late}`],
    );
    expect(n.rows[0]!.n).toBe(rows.length);
  });
});
