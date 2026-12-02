import { uuidv7 } from '@nexmind/shared';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createDatabase, withTenantContext, type Database } from '../src/client.js';

const tenants = inject('tenants');
const NORTE = tenants.find((t) => t.slug === 'exemplo-norte')!.id;
const SUL = tenants.find((t) => t.slug === 'exemplo-sul')!.id;

let app: { db: Database; pool: pg.Pool };
let owner: pg.Pool;

beforeAll(() => {
  app = createDatabase({ connectionString: inject('appUrl'), max: 2 });
  owner = new pg.Pool({ connectionString: inject('superuserUrl'), max: 1 });
});
afterAll(async () => {
  await app.pool.end();
  await owner.end();
});

const record = (tenantId: string, action: string, afterData: unknown = { n: 1 }) =>
  withTenantContext(app.db, { tenantId }, (tx) =>
    tx.execute(sql`
      insert into core.audit_logs (id, tenant_id, sequence, actor_type, action, entity_type, after_data)
      values (${uuidv7()}, ${tenantId}, 0, 'system', ${action}, 'test', ${JSON.stringify(afterData)}::jsonb)`),
  );

const verify = (tenantId: string) =>
  withTenantContext(app.db, { tenantId }, async (tx) => {
    const { rows } = await tx.execute<{
      checked: string;
      broken_sequence: string | null;
      reason: string | null;
    }>(sql`select * from core.verify_audit_chain()`);
    return rows[0]!;
  });

describe('cadeia de hashes da auditoria', () => {
  it('numera os eventos em sequência por cliente e encadeia os hashes', async () => {
    await record(SUL, 'a.um');
    await record(SUL, 'a.dois');
    await record(SUL, 'a.tres');
    const { rows } = await owner.query<{ sequence: string; prev_hash: Buffer; hash: Buffer }>(
      `select sequence, prev_hash, hash from core.audit_logs where tenant_id = $1 order by sequence`,
      [SUL],
    );
    expect(rows.map((r) => Number(r.sequence))).toEqual(rows.map((_, i) => i + 1));
    for (let i = 1; i < rows.length; i++)
      expect(rows[i]!.prev_hash.equals(rows[i - 1]!.hash)).toBe(true);
    const result = await verify(SUL);
    expect(result.broken_sequence).toBeNull();
    expect(Number(result.checked)).toBe(rows.length);
  });

  it('ignora sequência e hash enviados pela aplicação', async () => {
    await withTenantContext(app.db, { tenantId: SUL }, (tx) =>
      tx.execute(sql`
        insert into core.audit_logs (id, tenant_id, sequence, actor_type, action, entity_type, hash, prev_hash)
        values (${uuidv7()}, ${SUL}, 999, 'system', 'a.forjado', 'test', '\\x00', '\\x00')`),
    );
    expect((await verify(SUL)).broken_sequence).toBeNull();
  });

  it('é consistente com 20 gravações concorrentes', async () => {
    await Promise.all(Array.from({ length: 20 }, (_, i) => record(NORTE, `c.${i}`)));
    const result = await verify(NORTE);
    expect(result.broken_sequence).toBeNull();
    expect(Number(result.checked)).toBeGreaterThanOrEqual(20);
  });

  it('detecta adulteração do conteúdo, mesmo feita por superusuário', async () => {
    const id = uuidv7();
    await withTenantContext(app.db, { tenantId: SUL }, (tx) =>
      tx.execute(sql`insert into core.audit_logs (id, tenant_id, sequence, actor_type, action, entity_type, after_data)
        values (${id}, ${SUL}, 0, 'system', 'a.alvo', 'test', '{"valor":100}'::jsonb)`),
    );
    await record(SUL, 'a.depois');
    // Quem tem acesso físico desliga o gatilho de imutabilidade e altera o dado.
    await owner.query('alter table core.audit_logs disable trigger audit_logs_immutable');
    await owner.query(
      `update core.audit_logs set after_data = '{"valor":1}'::jsonb where id = $1`,
      [id],
    );
    await owner.query('alter table core.audit_logs enable trigger audit_logs_immutable');
    const result = await verify(SUL);
    expect(result.reason).toMatch(/alterado/);
    expect(result.broken_sequence).not.toBeNull();
  });

  it('detecta evento removido da cadeia', async () => {
    await record(NORTE, 'r.antes');
    const { rows } = await owner.query<{ id: string }>(
      `select id from core.audit_logs where tenant_id = $1 and action = 'c.5'`,
      [NORTE],
    );
    await owner.query('alter table core.audit_logs disable trigger audit_logs_immutable');
    await owner.query('delete from core.audit_logs where id = $1', [rows[0]!.id]);
    await owner.query('alter table core.audit_logs enable trigger audit_logs_immutable');
    const result = await verify(NORTE);
    expect(result.reason).toMatch(/sequência/);
  });

  it('a verificação de um cliente não enxerga a cadeia de outro', async () => {
    const result = await withTenantContext(app.db, { tenantId: SUL }, async (tx) => {
      const { rows } = await tx.execute<{ n: string }>(
        sql`select count(*) as n from core.audit_logs where tenant_id = ${NORTE}`,
      );
      return rows[0]!.n;
    });
    expect(Number(result)).toBe(0);
  });
});

describe('outbox', () => {
  const enqueue = (tenantId: string, type: string) =>
    withTenantContext(app.db, { tenantId }, (tx) =>
      tx.execute(sql`insert into core.outbox_events (id, tenant_id, event_type, payload)
        values (${uuidv7()}, ${tenantId}, ${type}, '{"ok":true}'::jsonb)`),
    );

  it('a aplicação não lê o outbox de outro cliente, mas o relay enxerga todos', async () => {
    await enqueue(NORTE, 'core.teste.um');
    await enqueue(SUL, 'core.teste.dois');
    const own = await withTenantContext(app.db, { tenantId: NORTE }, async (tx) => {
      const { rows } = await tx.execute<{ tenant_id: string }>(
        sql`select tenant_id from core.outbox_events`,
      );
      return rows.map((r) => r.tenant_id);
    });
    expect(new Set(own)).toEqual(new Set([NORTE]));

    const claimed = await app.pool.query<{ id: string; tenant_id: string }>(
      'select id, tenant_id from core.claim_outbox_events(100)',
    );
    expect(new Set(claimed.rows.map((r) => r.tenant_id))).toEqual(new Set([NORTE, SUL]));
  });

  it('claim trava os eventos (SKIP LOCKED), publica e registra falhas', async () => {
    const a = await app.pool.connect();
    const b = await app.pool.connect();
    try {
      await a.query('begin');
      const first = await a.query<{ id: string }>('select id from core.claim_outbox_events(100)');
      expect(first.rows.length).toBeGreaterThan(0);
      await b.query('begin');
      const second = await b.query('select id from core.claim_outbox_events(100)');
      expect(second.rows).toHaveLength(0); // já travados pela primeira transação
      await b.query('rollback');

      const ids = first.rows.map((r) => r.id);
      const marked = await a.query<{ n: number }>(
        'select core.mark_outbox_published($1::uuid[]) as n',
        [ids],
      );
      expect(marked.rows[0]!.n).toBe(ids.length);
      await a.query('commit');
    } finally {
      a.release();
      b.release();
    }
    const left = await app.pool.query('select id from core.claim_outbox_events(100)');
    expect(left.rows).toHaveLength(0);

    await enqueue(NORTE, 'core.teste.tres');
    const { rows } = await app.pool.query<{ id: string }>(
      'select id from core.claim_outbox_events(1)',
    );
    await app.pool.query('select core.mark_outbox_failed($1, $2, 2)', [rows[0]!.id, 'smtp fora']);
    await app.pool.query('select core.mark_outbox_failed($1, $2, 2)', [rows[0]!.id, 'smtp fora']);
    const final = await owner.query(
      `select status, attempts, last_error from core.outbox_events where id = $1`,
      [rows[0]!.id],
    );
    expect(final.rows[0]).toMatchObject({ status: 'failed', attempts: 2, last_error: 'smtp fora' });
  });
});
