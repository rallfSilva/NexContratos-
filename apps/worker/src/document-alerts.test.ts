import { createDatabase } from '@nexmind/database';
import { startTestDatabase, type TestDatabase } from '@nexmind/database/testing';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runTenantAlerts } from './alerts.js';
import { documentExpiryText } from './document-alerts.js';

/** Fase 10, entrega 4: validade dos documentos e calendário do órgão nos prazos. */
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
const user = async (email: string) =>
  (await su.query<{ id: string }>(`select id from core.users where email = $1`, [email])).rows[0]!
    .id;
const deliveries = async (entityId: string) =>
  (
    await su.query<{ user_id: string; milestone: number }>(
      `select user_id, milestone from contracts.alert_deliveries
       where alert_kind = 'document_expiry' and entity_id = $1`,
      [entityId],
    )
  ).rows;

let seq = 0;
async function generalDocument(validInDays: number, accessLevel = 'interno') {
  seq += 1;
  const client = await su.connect();
  try {
    await client.query('begin');
    await client.query("select set_config('app.tenant_id', $1, true)", [norte]);
    const file = await client.query<{ id: string }>(
      `insert into core.files (tenant_id, bucket, object_key, original_name, mime_type,
         size_bytes, status)
       values ($1, 'teste', $2, 'garantia.pdf', 'application/pdf', 10, 'stored') returning id`,
      [norte, `${norte}/alerta-${seq}`],
    );
    const doc = await client.query<{ id: string }>(
      `insert into contracts.general_documents (tenant_id, kind, title, valid_until, file_id)
       values ($1, 'garantia', $2, ${LOCAL_TODAY} + $3::int, $4) returning id`,
      [norte, `Seguro-garantia ${seq}`, validInDays, file.rows[0]!.id],
    );
    const idx = await client.query<{ id: string }>(
      `update contracts.document_index set access_level = $2,
         access_basis = case when $2 = 'sigiloso' then 'LAI, art. 23' end
       where general_document_id = $1 returning id`,
      [doc.rows[0]!.id, accessLevel],
    );
    await client.query('commit');
    return idx.rows[0]!.id;
  } finally {
    client.release();
  }
}

describe('texto do aviso', () => {
  it('esconde o título do documento restrito', () => {
    const d = { protocol: 'DOC-2026-000001', title: 'Garantia', validUntil: '2026-12-10' };
    expect(documentExpiryText({ ...d, restricted: false }, 5).title).toBe(
      'Documento vence em 5 dias (10/12/2026): Garantia (DOC-2026-000001)',
    );
    expect(documentExpiryText({ ...d, restricted: true }, -1).title).toBe(
      'Documento vencido em 10/12/2026: Documento DOC-2026-000001',
    );
  });
});

describe('validade dos documentos', () => {
  it('avisa quem gerencia documentos uma vez por marco e respeita o acesso', async () => {
    const contratos = await user('contratos@norte.exemplo.invalid');
    const soon = await generalDocument(5);
    const far = await generalDocument(90);
    const expired = await generalDocument(-2);
    const secret = await generalDocument(3, 'sigiloso');

    await runTenantAlerts(app.pool, norte);
    const s = await deliveries(soon);
    expect(s.map((d) => d.user_id)).toEqual(expect.arrayContaining([contratos]));
    expect(new Set(s.map((d) => d.milestone))).toEqual(new Set([7]));
    expect(await deliveries(far)).toEqual([]);
    expect((await deliveries(expired)).map((d) => d.milestone)).toContain(-1);
    // sigiloso sem concessão: ninguém recebe
    expect(await deliveries(secret)).toEqual([]);
    const notes = await su.query<{ title: string }>(
      `select title from core.notifications where type = 'documentos.vencimento' and user_id = $1`,
      [contratos],
    );
    expect(notes.rows.some((n) => n.title.includes('Seguro-garantia'))).toBe(true);

    // uma vez por marco
    const again = await runTenantAlerts(app.pool, norte);
    expect(again.notifications).toBe(0);
  });
});

describe('calendário nos prazos', () => {
  it('o prazo de publicação em dias úteis pula o feriado do órgão', async () => {
    // sexta-feira, 4/12/2026 + 10 dias úteis = 18/12/2026; com feriado municipal em 15/12, 21/12
    const before = await su.query<{ d: string }>(
      `select core.deadline_on('2026-12-04', 10, true)::text as d`,
    );
    expect(before.rows[0]!.d).toBe('2026-12-18');
    const client = await su.connect();
    try {
      await client.query('begin');
      await client.query("select set_config('app.tenant_id', $1, true)", [norte]);
      await client.query(
        `insert into core.holidays (tenant_id, day, name, scope)
         values ($1, '2026-12-15', 'Feriado municipal de teste', 'municipal')`,
        [norte],
      );
      const after = await client.query<{ d: string }>(
        `select core.deadline_on('2026-12-04', 10, true)::text as d`,
      );
      expect(after.rows[0]!.d).toBe('2026-12-21');
      await client.query('rollback');
    } finally {
      client.release();
    }
  });
});
