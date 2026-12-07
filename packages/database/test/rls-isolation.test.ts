import { uuidv7 } from '@nexmind/shared';
import { eq, sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createDatabase, withTenantContext, type Database } from '../src/client.js';
import * as s from '../src/schema/index.js';
import { SYSTEM_ROLES } from '../src/seed/index.js';

/**
 * Os 6 testes obrigatórios de isolamento entre clientes (PROMPT 01, seção 5;
 * DATABASE_MODEL.md, seção 4). Todos conectam como nexmind_app, nunca como superusuário.
 */

const tenants = inject('tenants');
const NORTE = tenants.find((t) => t.slug === 'exemplo-norte')!.id;
const SUL = tenants.find((t) => t.slug === 'exemplo-sul')!.id;

/** O Drizzle embrulha o erro do PostgreSQL; a mensagem real fica em `cause`. */
async function expectDbError(work: Promise<unknown>, pattern: RegExp): Promise<void> {
  const error = await work.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error, 'a operação deveria ter falhado').toBeInstanceOf(Error);
  const cause = (error as { cause?: { message?: string; constraint?: string } }).cause;
  const text = [(error as Error).message, cause?.message, cause?.constraint]
    .filter(Boolean)
    .join(' | ');
  expect(text).toMatch(pattern);
}

let app: { db: Database; pool: pg.Pool };
let superuser: pg.Pool;
let platform: pg.Pool;

/** Todas as tabelas dos schemas de domínio que têm tenant_id. */
async function tenantTables(): Promise<string[]> {
  const { rows } = await superuser.query<{ table: string }>(`
    select format('%I.%I', n.nspname, c.relname) as table
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped
    where n.nspname in ('core', 'contracts') and c.relkind = 'r'
    order by 1`);
  return rows.map((r) => r.table);
}

beforeAll(() => {
  app = createDatabase({ connectionString: inject('appUrl'), max: 1 });
  superuser = new pg.Pool({ connectionString: inject('superuserUrl'), max: 1 });
  platform = new pg.Pool({ connectionString: inject('platformUrl'), max: 1 });
});

afterAll(async () => {
  await app.pool.end();
  await superuser.end();
  await platform.end();
});

describe('1. um cliente consulta seus próprios dados', () => {
  it('vê só as entidades, unidades, usuários e perfis do próprio cliente', async () => {
    const result = await withTenantContext(app.db, { tenantId: NORTE }, async (tx) => ({
      organizations: await tx.select().from(s.organizations),
      units: await tx.select().from(s.organizationalUnits),
      memberships: await tx.select().from(s.memberships),
      roles: await tx.select().from(s.roles),
      users: await tx.select().from(s.users),
      tenants: await tx.select().from(s.tenants),
    }));

    expect(result.organizations).toHaveLength(2);
    expect(result.units.length).toBeGreaterThan(0);
    expect(result.memberships).toHaveLength(12);
    expect(result.roles).toHaveLength(SYSTEM_ROLES.length);
    expect(result.users).toHaveLength(12);
    expect(result.tenants.map((t) => t.id)).toEqual([NORTE]);
    for (const rows of [result.organizations, result.units, result.memberships, result.roles]) {
      expect(rows.every((r) => r.tenantId === NORTE)).toBe(true);
    }
  });
});

describe('2. um cliente não consulta dados de outro', () => {
  it('não lê registro de outro cliente nem pelo id', async () => {
    const [sulOrg] = await withTenantContext(app.db, { tenantId: SUL }, (tx) =>
      tx.select().from(s.organizations),
    );
    expect(sulOrg).toBeDefined();

    const leaked = await withTenantContext(app.db, { tenantId: NORTE }, (tx) =>
      tx.select().from(s.organizations).where(eq(s.organizations.id, sulOrg!.id)),
    );
    expect(leaked).toHaveLength(0);
  });

  it('não altera registro de outro cliente', async () => {
    const [sulOrg] = await withTenantContext(app.db, { tenantId: SUL }, (tx) =>
      tx.select().from(s.organizations),
    );
    const updated = await withTenantContext(app.db, { tenantId: NORTE }, (tx) =>
      tx
        .update(s.organizations)
        .set({ name: 'invadido' })
        .where(eq(s.organizations.id, sulOrg!.id))
        .returning(),
    );
    expect(updated).toHaveLength(0);

    const [still] = await withTenantContext(app.db, { tenantId: SUL }, (tx) =>
      tx.select().from(s.organizations).where(eq(s.organizations.id, sulOrg!.id)),
    );
    expect(still!.name).not.toBe('invadido');
  });

  it('não grava linha com tenant_id de outro cliente', async () => {
    await expectDbError(
      withTenantContext(app.db, { tenantId: NORTE }, (tx) =>
        tx.insert(s.roles).values({ tenantId: SUL, code: 'intruso', name: 'Intruso' }),
      ),
      /row-level security/,
    );
  });

  it('não vê usuários que só têm vínculo com outro cliente', async () => {
    const sulUsers = await withTenantContext(app.db, { tenantId: SUL }, (tx) =>
      tx.select().from(s.users),
    );
    const norteUsers = await withTenantContext(app.db, { tenantId: NORTE }, (tx) =>
      tx.select().from(s.users),
    );
    const onlySul = sulUsers.filter((u) => !norteUsers.some((n) => n.id === u.id));
    expect(onlySul.length).toBeGreaterThan(0);
    // O servidor com vínculo nos dois clientes aparece nos dois.
    expect(sulUsers.some((u) => u.email === 'consulta@norte.exemplo.invalid')).toBe(true);
  });
});

describe('3. consultas sem contexto não acessam dados protegidos', () => {
  it('nenhuma tabela com tenant_id devolve linhas sem contexto', async () => {
    const tables = await tenantTables();
    expect(tables.length).toBeGreaterThan(15);
    for (const table of tables) {
      const { rows } = await app.pool.query(`select count(*)::int as n from ${table}`);
      expect({ table, n: rows[0].n }).toEqual({ table, n: 0 });
    }
  });

  it('clientes e usuários também ficam invisíveis sem contexto', async () => {
    const tenantsRows = await app.db.select().from(s.tenants);
    const usersRows = await app.db.select().from(s.users);
    expect(tenantsRows).toHaveLength(0);
    expect(usersRows).toHaveLength(0);
  });

  it('o contexto rejeita valores que não são UUID', async () => {
    await expect(
      withTenantContext(app.db, { tenantId: "x' or '1'='1" }, async () => 1),
    ).rejects.toThrow(/inválido/);
  });
});

describe('4. relacionamentos entre clientes diferentes são rejeitados', () => {
  it('unidade de um cliente não pode apontar para entidade de outro', async () => {
    const [sulOrg] = await withTenantContext(app.db, { tenantId: SUL }, (tx) =>
      tx.select().from(s.organizations),
    );
    await expectDbError(
      withTenantContext(app.db, { tenantId: NORTE }, (tx) =>
        tx
          .insert(s.organizationalUnits)
          .values({ tenantId: NORTE, organizationId: sulOrg!.id, name: 'Unidade cruzada' }),
      ),
      /organizational_units_organization_fk/,
    );
  });

  it('perfil de outro cliente não pode ser atribuído a um vínculo', async () => {
    const [sulRole] = await withTenantContext(app.db, { tenantId: SUL }, (tx) =>
      tx.select().from(s.roles).limit(1),
    );
    const [norteMembership] = await withTenantContext(app.db, { tenantId: NORTE }, (tx) =>
      tx.select().from(s.memberships).limit(1),
    );
    await expectDbError(
      withTenantContext(app.db, { tenantId: NORTE }, (tx) =>
        tx
          .insert(s.userRoles)
          .values({ tenantId: NORTE, membershipId: norteMembership!.id, roleId: sulRole!.id }),
      ),
      /user_roles_role_fk/,
    );
  });

  it('o superusuário confirma que a chave composta barra a relação mesmo sem RLS', async () => {
    const { rows } = await superuser.query<{ id: string }>(
      'select id from core.organizations where tenant_id = $1 limit 1',
      [SUL],
    );
    await expect(
      superuser.query(
        'insert into core.organizational_units (tenant_id, organization_id, name) values ($1, $2, $3)',
        [NORTE, rows[0]!.id, 'Cruzada'],
      ),
    ).rejects.toThrow(/organizational_units_organization_fk/);
  });
});

describe('5. o contexto não vaza entre requisições nem no pool', () => {
  it('a conexão reutilizada volta sem contexto depois do COMMIT', async () => {
    // O pool da aplicação tem uma única conexão: todas as chamadas abaixo a reutilizam.
    await withTenantContext(app.db, { tenantId: NORTE }, (tx) => tx.select().from(s.organizations));
    const { rows } = await app.pool.query(
      "select current_setting('app.tenant_id', true) as tenant",
    );
    expect(rows[0].tenant ?? '').toBe('');

    const sulRows = await withTenantContext(app.db, { tenantId: SUL }, (tx) =>
      tx.select().from(s.organizations),
    );
    expect(sulRows.every((r) => r.tenantId === SUL)).toBe(true);
  });

  it('a conexão volta sem contexto depois de um ROLLBACK por erro', async () => {
    await expect(
      withTenantContext(app.db, { tenantId: NORTE }, async (tx) => {
        await tx.select().from(s.organizations);
        throw new Error('falha no meio da requisição');
      }),
    ).rejects.toThrow('falha no meio');
    const { rows } = await app.pool.query(
      "select current_setting('app.tenant_id', true) as tenant",
    );
    expect(rows[0].tenant ?? '').toBe('');
    const leaked = await app.db.select().from(s.organizations);
    expect(leaked).toHaveLength(0);
  });

  it('requisições concorrentes de clientes diferentes não se misturam', async () => {
    const concurrent = createDatabase({ connectionString: inject('appUrl'), max: 3 });
    try {
      const runs = Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? NORTE : SUL)).map(
        (tenantId) =>
          withTenantContext(concurrent.db, { tenantId }, async (tx) => {
            await tx.execute(sql`select pg_sleep(0.01)`);
            const rows = await tx.select().from(s.organizations);
            return rows.every((r) => r.tenantId === tenantId);
          }),
      );
      expect((await Promise.all(runs)).every(Boolean)).toBe(true);
    } finally {
      await concurrent.pool.end();
    }
  });
});

describe('6. módulo inativo no plano bloqueia o acesso', () => {
  const enabled = (tenantId: string, code: string) =>
    withTenantContext(app.db, { tenantId }, async (tx) => {
      const result = await tx.execute<{ ok: boolean }>(
        sql`select core.module_enabled(${code}) as ok`,
      );
      return result.rows[0]!.ok;
    });

  it('respeita os módulos do plano de cada cliente', async () => {
    // Norte: plano Profissional (com fiscalização). Sul: plano Essencial (sem fiscalização).
    expect(await enabled(NORTE, 'contracts.inspection')).toBe(true);
    expect(await enabled(SUL, 'contracts.inspection')).toBe(false);
    expect(await enabled(SUL, 'contracts.core')).toBe(true);
  });

  it('desativar o módulo no Painel NexMind bloqueia na hora', async () => {
    const update = `
      update core.tenant_modules tm set enabled = $3
      from core.product_modules pm
      where pm.id = tm.product_module_id and tm.tenant_id = $1 and pm.code = $2`;
    await platform.query(update, [NORTE, 'contracts.finance', false]);
    try {
      expect(await enabled(NORTE, 'contracts.finance')).toBe(false);
    } finally {
      await platform.query(update, [NORTE, 'contracts.finance', true]);
    }
    expect(await enabled(NORTE, 'contracts.finance')).toBe(true);
  });

  it('cliente suspenso mantém leitura; encerrado perde o acesso a todos os módulos', async () => {
    await platform.query("update core.tenants set status = 'suspended' where id = $1", [SUL]);
    try {
      // Fase 14: suspenso fica em somente leitura (bloqueio de escrita na API).
      expect(await enabled(SUL, 'contracts.core')).toBe(true);
      await platform.query("update core.tenants set status = 'terminated' where id = $1", [SUL]);
      expect(await enabled(SUL, 'contracts.core')).toBe(false);
    } finally {
      await platform.query("update core.tenants set status = 'active' where id = $1", [SUL]);
    }
  });

  it('sem contexto nenhum módulo está ativo', async () => {
    const { rows } = await app.pool.query("select core.module_enabled('contracts.core') as ok");
    expect(rows[0].ok).toBe(false);
  });
});

describe('estrutura de segurança do banco', () => {
  it('toda tabela com tenant_id tem RLS habilitado e forçado', async () => {
    const { rows } = await superuser.query<{ table: string; rls: boolean; forced: boolean }>(`
      select format('%I.%I', n.nspname, c.relname) as table, c.relrowsecurity as rls, c.relforcerowsecurity as forced
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped
      where n.nspname in ('core', 'contracts') and c.relkind = 'r'`);
    const unprotected = rows.filter((r) => !r.rls || !r.forced).map((r) => r.table);
    expect(unprotected).toEqual([]);
  });

  it('toda visão dos schemas de domínio aplica o RLS de quem consulta', async () => {
    // Visão sem security_invoker roda com os direitos do dono e ignoraria o RLS das tabelas.
    const { rows } = await superuser.query<{ view: string; options: string[] | null }>(`
      select format('%I.%I', n.nspname, c.relname) as view, c.reloptions as options
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname in ('core', 'contracts') and c.relkind in ('v', 'm')
      order by 1`);
    expect(rows.length).toBeGreaterThan(0);
    const unsafe = rows
      .filter((r) => !(r.options ?? []).some((o) => /^security_invoker=(true|on|1)$/.test(o)))
      .map((r) => r.view);
    expect(unsafe).toEqual([]);
  });

  it('em toda tabela com tenant_id, as linhas de um cliente são invisíveis ao outro', async () => {
    // A lista é montada pelo catálogo: tabela nova entra no teste sem ninguém lembrar dela.
    const tables = await tenantTables();
    const checked: string[] = [];
    for (const table of tables) {
      const { rows: own } = await superuser.query<{ n: number }>(
        `select count(*)::int as n from ${table} where tenant_id = $1`,
        [NORTE],
      );
      if (own[0]!.n === 0) continue;
      checked.push(table);
      const leaked = await withTenantContext(app.db, { tenantId: SUL }, async (tx) => {
        const result = await tx.execute<{ n: number }>(
          sql.raw(`select count(*)::int as n from ${table} where tenant_id = '${NORTE}'`),
        );
        return result.rows[0]!.n;
      });
      expect({ table, leaked }).toEqual({ table, leaked: 0 });
    }
    // o seed precisa ter dados do Norte em boa parte das tabelas para o teste valer
    expect(checked.length).toBeGreaterThan(15);
  });

  it('nenhum papel da aplicação ignora RLS nem é superusuário', async () => {
    const { rows } = await superuser.query<{ rolname: string }>(
      "select rolname from pg_roles where rolname like 'nexmind%' and (rolbypassrls or rolsuper)",
    );
    expect(rows).toEqual([]);
  });

  it('a aplicação não cria clientes nem altera catálogos', async () => {
    await expect(
      app.pool.query(
        "insert into core.tenants (slug, name, sphere) values ('x', 'x', 'municipal')",
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(app.pool.query("update core.plans set name = 'x'")).rejects.toThrow(
      /permission denied/,
    );
    await expect(app.pool.query('select * from core.platform_users')).rejects.toThrow(
      /permission denied/,
    );
  });

  it('a trilha de auditoria é somente de inserção, até para o superusuário', async () => {
    const id = uuidv7();
    await withTenantContext(app.db, { tenantId: NORTE }, (tx) =>
      tx.insert(s.auditLogs).values({
        id,
        tenantId: NORTE,
        sequence: 1,
        actorType: 'system',
        action: 'test.insert',
        entityType: 'test',
      }),
    );
    await expectDbError(
      withTenantContext(app.db, { tenantId: NORTE }, (tx) =>
        tx.update(s.auditLogs).set({ action: 'adulterado' }).where(eq(s.auditLogs.id, id)),
      ),
      /permission denied/,
    );
    await expect(
      superuser.query("update core.audit_logs set action = 'adulterado' where id = $1", [id]),
    ).rejects.toThrow(/somente de inserção/);
    await expect(
      superuser.query('delete from core.audit_logs where id = $1', [id]),
    ).rejects.toThrow(/somente de inserção/);
  });

  it('o papel de plataforma não lê dados de negócio dos clientes', async () => {
    const { rows } = await platform.query('select count(*)::int as n from core.tenants');
    expect(rows[0].n).toBe(2);
    await expect(platform.query('select * from core.organizations')).rejects.toThrow(
      /permission denied/,
    );
  });

  it('a resolução de identidade devolve só os vínculos ativos do próprio usuário', async () => {
    const subject = `kc-${uuidv7()}`;
    await superuser.query(
      "update core.users set keycloak_subject = $1 where email = 'consulta@norte.exemplo.invalid'",
      [subject],
    );
    const { rows } = await app.pool.query<{ tenant_slug: string }>(
      'select tenant_slug from core.resolve_identity($1) order by tenant_slug',
      [subject],
    );
    expect(rows.map((r) => r.tenant_slug)).toEqual(['exemplo-norte', 'exemplo-sul']);

    const none = await app.pool.query('select * from core.resolve_identity($1)', [
      'subject-inexistente',
    ]);
    expect(none.rows).toHaveLength(0);
  });
});
