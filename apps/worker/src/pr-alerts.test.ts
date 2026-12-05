import { createDatabase } from '@nexmind/database';
import { startTestDatabase, type TestDatabase } from '@nexmind/database/testing';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runTenantAlerts } from './alerts.js';
import { ataExpiryText, limitMark } from './pr-alerts.js';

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
    await su.query<{ entity_id: string; milestone: number }>(
      `select distinct entity_id, milestone from contracts.alert_deliveries
       where tenant_id = $1 and alert_kind = $2`,
      [norte, kind],
    )
  ).rows;
const TODAY = `(now() at time zone 'America/Sao_Paulo')::date`;

describe('textos e marcos das atas', () => {
  it('diz o fim da vigência e escolhe o marco do limite', () => {
    expect(ataExpiryText({ code: '5/2026', endsOn: '2026-12-20' }, 10).title).toBe(
      'Ata 5/2026 vence em 10 dias (20/12/2026)',
    );
    expect(ataExpiryText({ code: '5/2026', endsOn: '2026-12-20' }, -1).title).toContain(
      'encerrada',
    );
    expect(limitMark(79.9)).toBeNull();
    expect(limitMark(85)).toBe(80);
    expect(limitMark(100)).toBe(100);
  });
});

describe('alertas das atas de registro de preços', () => {
  it('avisa vigência, prazo da adesão, etapa atrasada e limite das adesões, uma vez', async () => {
    const org = await one<{ id: string }>(
      `select id from core.organizations where tenant_id = $1 and is_primary`,
      [norte],
    );
    const supplier = await one<{ id: string }>(
      `select id from contracts.suppliers where tenant_id = $1 order by name limit 1`,
      [norte],
    );
    const decider = await one<{ id: string }>(
      `select id from core.users where email = 'prefeito@norte.exemplo.invalid'`,
    );
    const pr = await one<{ id: string }>(
      `insert into contracts.price_registrations
         (tenant_id, number, year, role, organization_id, object, starts_on, ends_on)
       values ($1, 'ALERTA-1', 2026, 'gerenciador', $2, '[FICTÍCIO] ata para alertas',
         ${TODAY} - 300, ${TODAY} + 10)
       returning id`,
      [norte, org.id],
    );
    const rs = await one<{ id: string }>(
      `insert into contracts.price_registration_suppliers (tenant_id, price_registration_id, supplier_id)
       values ($1, $2, $3) returning id`,
      [norte, pr.id, supplier.id],
    );
    const item = await one<{ id: string }>(
      `insert into contracts.price_registration_items (tenant_id, price_registration_id, number,
         description, unit, registration_supplier_id, registered_quantity, unit_price)
       values ($1, $2, 1, 'Resma de papel A4', 'resma', $3, 100, 10) returning id`,
      [norte, pr.id, rs.id],
    );
    const manager = await one<{ id: string }>(
      `insert into contracts.price_registration_parties (tenant_id, price_registration_id, kind, organization_id)
       values ($1, $2, 'gerenciador', $3) returning id`,
      [norte, pr.id, org.id],
    );
    await su.query(
      `insert into contracts.price_registration_item_allocations
         (tenant_id, price_registration_id, item_id, party_id, quantity)
       values ($1, $2, $3, $4, 100)`,
      [norte, pr.id, item.id, manager.id],
    );
    await su.query(`update contracts.price_registrations set status = 'vigente' where id = $1`, [
      pr.id,
    ]);
    const agency = await one<{ id: string }>(
      `insert into contracts.external_agencies (tenant_id, name, cnpj, sphere, uf)
       values ($1, '[FICTÍCIO] Prefeitura aderente', '91234567000110', 'municipal', 'AM') returning id`,
      [norte],
    );
    const adherent = await one<{ id: string }>(
      `insert into contracts.price_registration_parties (tenant_id, price_registration_id, kind, external_agency_id)
       values ($1, $2, 'nao_participante', $3) returning id`,
      [norte, pr.id, agency.id],
    );
    // adesão autorizada que vence em 5 dias, com 170 reservados (85% do limite de 200)
    const accession = await one<{ id: string }>(
      `insert into contracts.price_registration_requests (tenant_id, price_registration_id, track,
         number, year, status, party_id, description, justification, requested_on, decision,
         decided_at, decided_by, authorized_on, expires_on)
       values ($1, $2, 'adesao_recebida', 0, 2026, 'autorizada', $3, 'Pedido de adesão para alertas',
         'Justificativa do pedido de adesão', ${TODAY}, 'autorizado', now(), $4, ${TODAY},
         ${TODAY} + 5)
       returning id`,
      [norte, pr.id, adherent.id, decider.id],
    );
    await su.query(
      `insert into contracts.price_registration_quantity_entries (tenant_id, price_registration_id,
         item_id, party_id, kind, quantity, effective_on, request_id, reason)
       values ($1, $2, $3, $4, 'reserva', 170, ${TODAY}, $5, 'Adesão autorizada')`,
      [norte, pr.id, item.id, adherent.id, accession.id],
    );
    // remanejamento parado na decisão desde ontem
    const stuck = await one<{ id: string }>(
      `insert into contracts.price_registration_requests (tenant_id, price_registration_id, track,
         number, year, status, description, justification, requested_on, current_step, step_due_on)
       values ($1, $2, 'remanejamento', 0, 2026, 'aguardando_decisao', 'Remanejamento para alertas',
         'Justificativa do remanejamento', ${TODAY} - 5, 'decisao', ${TODAY} - 1)
       returning id`,
      [norte, pr.id],
    );

    const first = await runTenantAlerts(app.pool, norte, { appUrl: 'https://contratos.example' });
    expect(first.notifications).toBeGreaterThan(0);
    expect(await deliveries('pr_expiry')).toEqual([{ entity_id: pr.id, milestone: 15 }]);
    expect(await deliveries('pr_accession_deadline')).toEqual([
      { entity_id: accession.id, milestone: 7 },
    ]);
    expect((await deliveries('pr_step_overdue')).map((d) => d.entity_id)).toEqual([stuck.id]);
    expect(await deliveries('pr_accession_limit')).toEqual([{ entity_id: item.id, milestone: 80 }]);
    const note = await one<{ title: string; payload: { href: string } }>(
      `select n.title, n.payload from core.notifications n
       where n.tenant_id = $1 and n.type = 'atas.prazo_adesao' limit 1`,
      [norte],
    );
    expect(note.title).toContain('5 dias para contratar');
    expect(note.payload.href).toBe(`/atas/procedimentos/${accession.id}`);

    // segunda rodada no mesmo dia: nada novo
    const again = await runTenantAlerts(app.pool, norte);
    expect(again.notifications).toBe(0);
  });
});
