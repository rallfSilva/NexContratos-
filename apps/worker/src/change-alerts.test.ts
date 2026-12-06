import { createDatabase } from '@nexmind/database';
import { startTestDatabase, type TestDatabase } from '@nexmind/database/testing';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runTenantAlerts } from './alerts.js';
import { publicationText } from './change-alerts.js';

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
const user = async (email: string) =>
  (await one<{ id: string }>(`select id from core.users where email = $1`, [email])).id;

describe('texto da publicação', () => {
  it('diz o prazo do art. 94 conforme a origem', () => {
    const t = publicationText(
      { label: '1º termo aditivo', contract: '001/2026', deadline: '2026-12-10', direct: true },
      3,
    );
    expect(t.title).toBe(
      'Publicação vence em 3 dias (10/12/2026): 1º termo aditivo do contrato 001/2026',
    );
    expect(t.body).toContain('10 dias úteis (contratação direta)');
    expect(t.body).toContain('art. 94');
  });
});

describe('alertas das alterações', () => {
  it('avisa etapa atrasada, pedido devolvido, anualidade, limite de vigência e pendência com prorrogação, uma vez', async () => {
    const c = await one<{ id: string }>(
      `select id from contracts.contracts where tenant_id = $1 and number = '001/2026'`,
      [norte],
    );
    const merenda = await one<{ id: string }>(
      `select id from contracts.contracts where tenant_id = $1 and number = '014/2026'`,
      [norte],
    );
    const type = async (code: string) =>
      (
        await one<{ id: string }>(
          `select id from contracts.contract_change_types where tenant_id = $1 and code = $2`,
          [norte, code],
        )
      ).id;
    const gestor = await user('gestor.saude@norte.exemplo.invalid');
    const contratos = await user('contratos@norte.exemplo.invalid');
    const prefeito = await user('prefeito@norte.exemplo.invalid');

    const change = async (
      contractId: string,
      code: string,
      track: string,
      step: string,
      due: number,
      createdBy: string,
    ) =>
      (
        await one<{ id: string }>(
          `insert into contracts.contract_changes (tenant_id, contract_id, change_type_id, track,
             description, justification, requested_on, planned_instrument, current_step,
             step_due_on, created_by, updated_by)
           values ($1, $2, $3, $4, 'Pedido para o teste de alerta', 'Justificativa do teste de alerta',
             current_date - 20, 'apostila', $5, current_date + $6::int, $7, $7)
           returning id`,
          [norte, contractId, await type(code), track, step, due, createdBy],
        )
      ).id;

    // etapa de análise do gestor vencida: setor de contratos e gestor designado
    const late = await change(merenda.id, 'reajuste', 'reajuste', 'analise_gestor', -3, gestor);
    // decisão vencida: autoridade (dois dias, para não depender do fuso entre 0h e 3h UTC)
    const deciding = await change(merenda.id, 'reajuste', 'reajuste', 'decisao', -2, gestor);
    await su.query(`update contracts.contract_changes set status = 'em_instrucao' where id = $1`, [
      deciding,
    ]);
    await su.query(
      `update contracts.contract_changes set status = 'aguardando_decisao' where id = $1`,
      [deciding],
    );
    // devolvido: quem registrou
    const returned = await change(
      merenda.id,
      'reajuste',
      'reajuste',
      'analise_documental',
      5,
      gestor,
    );
    await su.query(`update contracts.contract_changes set status = 'em_instrucao' where id = $1`, [
      returned,
    ]);
    await su.query(
      `update contracts.contract_changes set status = 'aguardando_documentos' where id = $1`,
      [returned],
    );

    // repactuação em aberto com prorrogação em curso no mesmo contrato
    const repact = await change(
      c.id,
      'repactuacao',
      'repactuacao',
      'analise_documental',
      5,
      contratos,
    );
    const extension = await change(
      c.id,
      'aditivo_prazo',
      'aditivo',
      'analise_documental',
      5,
      contratos,
    );
    await su.query(
      `insert into contracts.contract_change_lines (tenant_id, contract_id, change_id, position,
         nature, term_ends_after)
       values ($1, $2, $3, 1, 'prazo', current_date + 400)`,
      [norte, c.id, extension],
    );

    // anualidade do reajuste completa e contínuo perto do limite de 60 meses (Lei 8.666)
    await su.query(
      `with ledger as (select set_config('contracts.ledger_write', 'on', true))
       update contracts.contracts set base_date = current_date - 400,
         validity_regime = 'servico_continuo', legal_regime = 'lei_8666',
         starts_on = current_date - interval '50 months'
       from ledger where id = $1`,
      [c.id],
    );

    const first = await runTenantAlerts(app.pool, norte, { appUrl: 'https://contratos.example' });
    expect(first.notifications).toBeGreaterThan(0);

    const overdue = await deliveries('change_step_overdue');
    const lateTo = overdue.filter((d) => d.entity_id === late).map((d) => d.user_id);
    expect(lateTo).toEqual(expect.arrayContaining([contratos, gestor]));
    expect(overdue.filter((d) => d.entity_id === deciding).map((d) => d.user_id)).toContain(
      prefeito,
    );
    expect((await deliveries('change_returned')).filter((d) => d.entity_id === returned)).toEqual([
      expect.objectContaining({ user_id: gestor }),
    ]);
    expect((await deliveries('readjustment_due')).map((d) => d.entity_id)).toContain(c.id);
    const limit = (await deliveries('term_limit')).filter((d) => d.entity_id === c.id);
    expect(limit.map((d) => d.milestone)).toContain(1);
    const pending = (await deliveries('rebalancing_before_end')).filter(
      (d) => d.entity_id === repact,
    );
    expect(pending.map((d) => d.milestone)).toContain(1000);
    expect(pending.map((d) => d.user_id)).toEqual(expect.arrayContaining([contratos, prefeito]));

    const { rows: notes } = await su.query<{ title: string; body: string }>(
      `select title, body from core.notifications
       where tenant_id = $1 and type = 'alteracoes.limite_vigencia'`,
      [norte],
    );
    expect(notes[0]!.body).toMatch(/art\. 57/);

    // uma vez por marco
    const again = await runTenantAlerts(app.pool, norte);
    expect(again.notifications).toBe(0);

    // nova etapa, novo prazo: novo aviso
    await su.query(
      `update contracts.contract_changes set current_step = 'analise_financeira',
         step_due_on = current_date - 2 where id = $1`,
      [late],
    );
    await runTenantAlerts(app.pool, norte);
    const marks = new Set(
      (await deliveries('change_step_overdue'))
        .filter((d) => d.entity_id === late)
        .map((d) => d.milestone),
    );
    expect(marks.size).toBe(2);
    const second = (await deliveries('change_step_overdue')).filter(
      (d) => d.entity_id === late && d.user_id === gestor,
    );
    expect(second).toHaveLength(1); // o gestor só é avisado na análise do gestor
  });
});
