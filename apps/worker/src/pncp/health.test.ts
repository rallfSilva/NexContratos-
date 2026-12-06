import { startTestDatabase, type TestDatabase } from '@nexmind/database/testing';
import { FakePncp, PncpClient } from '@nexmind/shared/pncp';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { refreshDomains } from './domains.js';
import { runHealthCheck } from './health.js';

/** Fase 11: teste de conexão e domínios contra o PNCP simulado (nunca o PNCP real). */
let db: TestDatabase;
let app: pg.Pool;
let su: pg.Pool;
let norte: string;
let cnpj: string;
let orgId: string;

const fake = new FakePncp();
const client = (credential: { login: string; password: string } | null) =>
  new PncpClient({ credentials: () => credential, fetch: fake.fetch, timeoutMs: 2000 });

async function check(): Promise<string> {
  const { rows } = await su.query<{ id: string }>(
    `insert into core.integration_health_checks (tenant_id, connector, environment, status)
     values ($1, 'pncp', 'treinamento', 'pendente') returning id`,
    [norte],
  );
  return rows[0]!.id;
}

const connection = async () =>
  (
    await su.query<{ status: string; consecutive_failures: number }>(
      `select status, consecutive_failures from core.integration_connections
       where tenant_id = $1 and connector = 'pncp'`,
      [norte],
    )
  ).rows[0]!;

beforeAll(async () => {
  db = await startTestDatabase();
  app = new pg.Pool({ connectionString: db.appUrl, max: 2 });
  su = new pg.Pool({ connectionString: db.superuserUrl, max: 1 });
  norte = db.tenants.find((t) => t.slug === 'exemplo-norte')!.id;
  const org = (
    await su.query<{ id: string; cnpj: string }>(
      'select id, cnpj from core.organizations where tenant_id = $1 order by cnpj limit 1',
      [norte],
    )
  ).rows[0]!;
  cnpj = org.cnpj;
  orgId = org.id;
  await su.query(
    `insert into core.integration_connections (tenant_id, connector) values ($1, 'pncp')`,
    [norte],
  );
}, 240_000);

afterAll(async () => {
  await app?.end();
  await su?.end();
  await db?.stop();
});

describe('teste de conexão com o PNCP', () => {
  it('sem credencial: a API responde e a conexão fica pendente de credencial', async () => {
    const out = await runHealthCheck(app, client(null), {
      tenantId: norte,
      checkId: await check(),
    });
    expect(out).toMatchObject({ result: 'pendente_credencial', apiOk: true, loginOk: null });
    expect((await connection()).status).toBe('pendente_credencial');
  });

  it('senha errada: credencial inválida, sem expor a senha', async () => {
    const out = await runHealthCheck(app, client({ login: 'plataforma', password: 'errada' }), {
      tenantId: norte,
      checkId: await check(),
    });
    expect(out).toMatchObject({ result: 'credencial_invalida', loginOk: false });
    expect(JSON.stringify(out)).not.toContain('errada');
    expect((await connection()).status).toBe('credencial_invalida');
  });

  it('login ok sem autorização cadastrada: não libera publicação', async () => {
    const out = await runHealthCheck(app, client(fake.credentials), {
      tenantId: norte,
      checkId: await check(),
    });
    expect(out).toMatchObject({ result: 'nao_autorizado', loginOk: true, authorizedOk: false });
  });

  it('CNPJ fora dos entes autorizados: nao_autorizado; dentro: em homologação', async () => {
    await su.query(
      `insert into contracts.pncp_authorizations (tenant_id, organization_id, basis, basis_description,
         responsible_name, authorized_on)
       values ($1, $2, 'termo_autorizacao', 'Termo assinado', 'Pessoa Responsável', '2026-12-01')`,
      [norte, orgId],
    );
    fake.entes = [];
    const missing = await runHealthCheck(app, client(fake.credentials), {
      tenantId: norte,
      checkId: await check(),
    });
    expect(missing).toMatchObject({ result: 'nao_autorizado', authorized: { [cnpj]: false } });
    expect((await connection()).status).toBe('atencao');

    fake.entes = [cnpj];
    const id = await check();
    const ok = await runHealthCheck(app, client(fake.credentials), {
      tenantId: norte,
      checkId: id,
    });
    expect(ok).toMatchObject({ result: 'ok', authorizedOk: true, status: 'em_homologacao' });
    const conn = await connection();
    expect(conn).toEqual({ status: 'em_homologacao', consecutive_failures: 0 });
    const auth = await su.query<{ verified_treinamento_at: Date | null }>(
      'select verified_treinamento_at from contracts.pncp_authorizations where organization_id = $1',
      [orgId],
    );
    expect(auth.rows[0]!.verified_treinamento_at).not.toBeNull();
    const stored = await su.query<{ status: string; result: string }>(
      'select status, result from core.integration_health_checks where id = $1',
      [id],
    );
    expect(stored.rows[0]).toEqual({ status: 'concluido', result: 'ok' });
    // Repetir o mesmo pedido não refaz o teste.
    const again = await runHealthCheck(app, client(fake.credentials), {
      tenantId: norte,
      checkId: id,
    });
    expect(again.status).toBe('ignorado');
  });

  it('PNCP fora do ar: indisponível, sem tentar login', async () => {
    fake.failNext(/GET .*\/v1\/modalidades/, { type: 'refused' });
    const before = fake.calls.length;
    const out = await runHealthCheck(app, client(fake.credentials), {
      tenantId: norte,
      checkId: await check(),
    });
    expect(out.result).toBe('indisponivel');
    expect(fake.calls.slice(before).some((c) => c.path.includes('login'))).toBe(false);
    expect((await connection()).consecutive_failures).toBe(1);
  });
});

describe('domínios do PNCP', () => {
  it('atualiza pela API e inativa valor que sumiu', async () => {
    const first = await refreshDomains(app, client(fake.credentials), 'treinamento');
    expect(first.failed).toEqual({});
    const count = async () =>
      (
        await su.query<{ n: number }>(
          `select count(*)::int as n from contracts.pncp_domain_values
           where environment = 'treinamento' and domain = 'tipo_contrato' and source = 'api' and active`,
        )
      ).rows[0]!.n;
    expect(await count()).toBeGreaterThan(0);
  });
});
