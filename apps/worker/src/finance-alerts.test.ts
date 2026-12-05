import { createDatabase } from '@nexmind/database';
import { startTestDatabase, type TestDatabase } from '@nexmind/database/testing';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runTenantAlerts } from './alerts.js';
import { paymentDueText } from './finance-alerts.js';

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

const one = async <T>(q: string, p: unknown[] = []) => (await su.query(q, p)).rows[0] as T;
const deliveries = async (kind: string) =>
  (
    await su.query<{ entity_id: string; milestone: number; user_id: string }>(
      `select entity_id, milestone, user_id from contracts.alert_deliveries
       where tenant_id = $1 and alert_kind = $2`,
      [norte, kind],
    )
  ).rows;

describe('texto do pagamento', () => {
  it('diz quando vence e quanto falta pagar', () => {
    const t = paymentDueText(
      { document: 'NL-1', contract: '001/2026', dueOn: '2026-12-10', toPay: '1234.5' },
      -2,
    );
    expect(t.title).toBe('Pagamento vencido desde 10/12/2026: liquidação NL-1 (contrato 001/2026)');
    expect(t.body).toContain('R$ 1.234,50');
  });
});

describe('alertas do financeiro', () => {
  it('avisa nota parada, empenho baixo e insuficiente, pagamento vencido e glosa parada, uma vez', async () => {
    const c = await one<{ id: string; supplier_id: string; organization_id: string }>(
      `select id, supplier_id, organization_id from contracts.contracts
       where tenant_id = $1 and number = '001/2026'`,
      [norte],
    );
    const merenda = await one<{ id: string; supplier_id: string }>(
      `select id, supplier_id from contracts.contracts where tenant_id = $1 and number = '014/2026'`,
      [norte],
    );
    const fin = await one<{ id: string }>(
      `select id from core.users where email = 'financeiro@norte.exemplo.invalid'`,
    );
    const e = await one<{ id: string }>(
      `insert into contracts.commitments (tenant_id, contract_id, organization_id, supplier_id,
         number, year, issued_on, kind)
       values ($1, $2, $3, $4, 'ALERTA-1', extract(year from current_date)::int, current_date,
         'global') returning id`,
      [norte, c.id, c.organization_id, c.supplier_id],
    );
    await su.query(
      `insert into contracts.commitment_movements (tenant_id, commitment_id, contract_id, kind,
         moved_on, amount)
       values ($1, $2, $3, 'inicial', current_date, 1000)`,
      [norte, e.id, c.id],
    );
    const invoice = async (number: string, status: string, received: number, attested?: string) =>
      (
        await one<{ id: string }>(
          `insert into contracts.invoices (tenant_id, contract_id, supplier_id, kind, number,
             issued_on, received_on, gross_amount, status, attested_amount, attest_opinion,
             attested_at, attested_by, created_by)
           values ($1, $2, $3, 'nfse', $4, current_date - $5::int, current_date - $5::int, 3000,
             $6, $7, case when $7::numeric is null then null else 'Atesto.' end,
             case when $7::numeric is null then null else now() end,
             case when $7::numeric is null then null else $8::uuid end, $8)
           returning id`,
          [norte, c.id, c.supplier_id, number, received, status, attested ?? null, fin.id],
        )
      ).id;
    const stalled = await invoice('A-1', 'recebida', 10);
    const paid = await invoice('A-2', 'atestada', 50, '950');
    await invoice('A-3', 'atestada', 5, '2000');
    const l = await one<{ id: string }>(
      `insert into contracts.liquidations (tenant_id, contract_id, invoice_id, commitment_id,
         document_number, liquidated_on, gross_amount)
       values ($1, $2, $3, $4, 'NL-ALERTA', current_date - 40, 950) returning id`,
      [norte, c.id, paid, e.id],
    );
    const g = await one<{ id: string }>(
      `insert into contracts.glosas (tenant_id, contract_id, reason, amount, created_at)
       values ($1, $2, 'Glosa parada para o teste de alerta.', 10, now() - interval '20 days')
       returning id`,
      [norte, merenda.id],
    );
    await su.query(
      `insert into contracts.idempotency_keys (tenant_id, user_id, key, request_hash, expires_at)
       values ($1, $2, 'chave-vencida-1', 'x', now() - interval '2 days')`,
      [norte, fin.id],
    );

    const first = await runTenantAlerts(app.pool, norte, { appUrl: 'https://contratos.example' });
    expect(first.notifications).toBeGreaterThan(0);
    expect(first.purgedIdempotencyKeys).toBeGreaterThanOrEqual(1);
    // a rotina diária também expira as adesões vencidas das atas (fase 08)
    expect(first.expiredAccessions).toBe(0);

    expect((await deliveries('invoice_pending')).map((d) => d.entity_id)).toContain(stalled);
    expect((await deliveries('invoice_pending')).map((d) => d.user_id)).toContain(fin.id);
    expect((await deliveries('commitment_low_balance')).map((d) => d.entity_id)).toContain(e.id);
    expect((await deliveries('commitment_insufficient')).map((d) => d.entity_id)).toContain(c.id);
    const due = (await deliveries('payment_due')).filter((d) => d.entity_id === l.id);
    expect(due.length).toBeGreaterThan(0);
    expect(due.every((d) => d.milestone === -1)).toBe(true);
    {
      const gestor = await one<{ id: string }>(
        `select id from core.users where email = 'gestor.saude@norte.exemplo.invalid'`,
      );
      const sent = (await deliveries('glosa_pending')).filter((d) => d.entity_id === g.id);
      expect(sent.map((d) => d.user_id)).toContain(gestor.id);
    }
    const { rows: notes } = await su.query<{ title: string }>(
      `select title from core.notifications where tenant_id = $1 and type = 'financeiro.pagamento_vencido'`,
      [norte],
    );
    expect(notes[0]!.title).toMatch(/NL-ALERTA/);

    const again = await runTenantAlerts(app.pool, norte);
    expect(again.notifications).toBe(0);
  });
});
