import { createDatabase } from '@nexmind/database';
import { startTestDatabase, type TestDatabase } from '@nexmind/database/testing';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runTenantAlerts } from './alerts.js';

/** Fase 12, entrega 5: pontos de atenção gerados pela rotina diária. */
let db: TestDatabase;
let app: ReturnType<typeof createDatabase>;
let su: pg.Pool;
let norte: string;
let sul: string;
let limpeza: string;
let merenda: string;

/**
 * Data a `offset` dias de hoje no fuso do órgão (a rotina conta os dias pela data local, não pela
 * UTC; entre 0h e 3h UTC as duas diferem).
 */
const day = (offset: number) => {
  const local = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(
    new Date(),
  );
  const d = new Date(`${local}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

const points = async (tenantId: string, rule: string) =>
  (
    await su.query<{
      id: string;
      subject_key: string;
      level: string;
      status: string;
      origin: string;
      category: string;
      evidence: Record<string, unknown>;
    }>(
      `select id, subject_key, level, status, origin, category, evidence
       from contracts.attention_points where tenant_id = $1 and rule_code = $2
       order by opened_at`,
      [tenantId, rule],
    )
  ).rows;

const events = async (pointId: string) =>
  (
    await su.query<{ kind: string; note: string }>(
      `select kind, note from contracts.attention_point_events where point_id = $1
       order by created_at, id`,
      [pointId],
    )
  ).rows;

/** Ajuste de cenário: a vigência só muda com a marca dos livros (fase 07). */
const setEnd = (id: string, endsOn: string) =>
  su.query(
    `with ledger as (select set_config('contracts.ledger_write', 'on', true))
     update contracts.contracts set ends_on = $2 from ledger where id = $1`,
    [id, endsOn],
  );

beforeAll(async () => {
  db = await startTestDatabase();
  app = createDatabase({ connectionString: db.appUrl, max: 3 });
  su = new pg.Pool({ connectionString: db.superuserUrl, max: 1 });
  norte = db.tenants.find((t) => t.slug === 'exemplo-norte')!.id;
  sul = db.tenants.find((t) => t.slug === 'exemplo-sul')!.id;
  const c = await su.query<{ id: string; number: string }>(
    `select id, number from contracts.contracts where tenant_id = $1 and number in ('001/2026', '014/2026')`,
    [norte],
  );
  limpeza = c.rows.find((r) => r.number === '001/2026')!.id;
  merenda = c.rows.find((r) => r.number === '014/2026')!.id;
}, 180_000);

afterAll(async () => {
  await app?.pool.end();
  await su?.end();
  await db?.stop();
});

describe('pontos de atenção', () => {
  it('abre um ponto por regra e assunto, sem duplicar ao rodar de novo', async () => {
    await setEnd(limpeza, day(10));
    const r = await runTenantAlerts(app.pool, norte);
    expect(r.attention?.opened).toBeGreaterThan(0);
    const first = (await points(norte, 'contrato_vencimento')).filter(
      (p) => p.subject_key === `contrato:${limpeza}`,
    );
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({
      level: 'alto',
      status: 'aberto',
      origin: 'regra',
      category: 'prazo',
    });
    expect(first[0]!.evidence).toMatchObject({ contrato: '001/2026', dias_restantes: 10 });
    expect((await events(first[0]!.id)).map((e) => e.kind)).toEqual(['aberto']);

    const again = await runTenantAlerts(app.pool, norte);
    expect(again.attention?.opened).toBe(0);
    expect(
      (await points(norte, 'contrato_vencimento')).filter(
        (p) => p.subject_key === `contrato:${limpeza}`,
      ),
    ).toHaveLength(1);
  });

  it('atualiza o nível e encerra automaticamente com registro quando a condição some', async () => {
    await setEnd(limpeza, day(40));
    await runTenantAlerts(app.pool, norte);
    const [p] = (await points(norte, 'contrato_vencimento')).filter(
      (x) => x.subject_key === `contrato:${limpeza}`,
    );
    expect(p!.level).toBe('baixo');
    expect((await events(p!.id)).map((e) => e.kind)).toEqual(['aberto', 'atualizado']);

    await setEnd(limpeza, day(300));
    const r = await runTenantAlerts(app.pool, norte);
    expect(r.attention?.closed).toBeGreaterThan(0);
    const [closed] = (await points(norte, 'contrato_vencimento')).filter(
      (x) => x.subject_key === `contrato:${limpeza}`,
    );
    expect(closed!.status).toBe('encerrado_automaticamente');
    const ev = await events(closed!.id);
    expect(ev.at(-1)).toMatchObject({ kind: 'encerrado_automaticamente' });
  });

  it('vigência passada vira ponto crítico; descartado não volta com a mesma condição', async () => {
    await setEnd(merenda, day(-5));
    await runTenantAlerts(app.pool, norte);
    const [p] = await points(norte, 'contrato_vigencia_encerrada');
    expect(p).toMatchObject({ level: 'critico', subject_key: `contrato:${merenda}` });
    await su.query(
      `update contracts.attention_points set status = 'descartado', closed_at = now() where id = $1`,
      [p!.id],
    );
    await runTenantAlerts(app.pool, norte);
    expect(await points(norte, 'contrato_vigencia_encerrada')).toHaveLength(1);
    await setEnd(merenda, day(200));
  });

  it('concentração de vencimentos no mesmo mês; projeção de saldo oculta sem histórico', async () => {
    const month = day(70).slice(0, 7);
    // terceiro contrato vigente para o cenário (o rascunho da semente)
    await su.query(
      `with ledger as (select set_config('contracts.ledger_write', 'on', true))
       update contracts.contracts set status = 'active', starts_on = coalesce(starts_on, $2::date)
       from ledger where tenant_id = $1 and number = '022/2026'`,
      [norte, day(-30)],
    );
    const { rows } = await su.query<{ id: string }>(
      `select id from contracts.contracts where tenant_id = $1 and deleted_at is null
         and status in ('active', 'suspended') order by number`,
      [norte],
    );
    expect(rows).toHaveLength(3);
    for (const [i, r] of rows.entries()) {
      await setEnd(r.id, `${month}-${String(10 + i).padStart(2, '0')}`);
    }
    await runTenantAlerts(app.pool, norte);
    const conc = await points(norte, 'concentracao_vencimentos');
    const p = conc.find((x) => x.subject_key === `vencimentos:${month}`);
    expect(p).toMatchObject({ origin: 'projecao', status: 'aberto', level: 'moderado' });
    expect(p!.evidence).toHaveProperty('formula');
    expect(p!.evidence).toHaveProperty('limitacao');
    expect(await points(norte, 'projecao_esgotamento_saldo')).toEqual([]);
  });

  it('órgão sem o módulo de gestão de riscos não ganha pontos', async () => {
    await runTenantAlerts(app.pool, sul);
    const { rows } = await su.query<{ n: number }>(
      `select count(*)::int as n from contracts.attention_points where tenant_id = $1`,
      [sul],
    );
    expect(rows[0]!.n).toBe(0);
  });
});

describe('conta da projeção de saldo', () => {
  it('estima o esgotamento pelo ritmo médio e some quando o saldo dura', async () => {
    const { projectBalance } = await import('./attention.js');
    // 60 mil em 6 meses = 10 mil por mês; saldo de 30 mil acaba em ~3 meses
    const p = projectBalance({
      windowTotal: 60_000,
      currentValue: 100_000,
      liquidated: 70_000,
      endsOn: '2027-12-31',
      today: '2026-12-06',
    });
    expect(p).toMatchObject({ monthly: 10_000, remaining: 30_000, exhaustion: '2027-03-07' });
    expect(
      projectBalance({
        windowTotal: 6_000,
        currentValue: 100_000,
        liquidated: 0,
        endsOn: '2027-12-31',
        today: '2026-12-06',
      }),
    ).toBeNull();
    expect(
      projectBalance({
        windowTotal: 0,
        currentValue: 1,
        liquidated: 0,
        endsOn: '2027-12-31',
        today: '2026-12-06',
      }),
    ).toBeNull();
  });
});
