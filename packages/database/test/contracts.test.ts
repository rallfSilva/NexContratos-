import { uuidv7 } from '@nexmind/shared';
import { eq } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createDatabase, withTenantContext, type Database } from '../src/client.js';
import * as s from '../src/schema/index.js';
import { CONTRACTS_ROLE_GRANTS, fictitiousCnpj } from '../src/seed/index.js';

const tenants = inject('tenants');
const NORTE = tenants.find((t) => t.slug === 'exemplo-norte')!.id;
const SUL = tenants.find((t) => t.slug === 'exemplo-sul')!.id;

let app: { db: Database; pool: pg.Pool };
let superuser: pg.Pool;

async function dbError(work: Promise<unknown>): Promise<string> {
  const error = await work.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error, 'a operação deveria ter falhado').toBeInstanceOf(Error);
  const cause = (error as { cause?: { message?: string; constraint?: string } }).cause;
  return [(error as Error).message, cause?.message, cause?.constraint].filter(Boolean).join(' | ');
}

beforeAll(() => {
  app = createDatabase({ connectionString: inject('appUrl'), max: 1 });
  superuser = new pg.Pool({ connectionString: inject('superuserUrl'), max: 1 });
});

afterAll(async () => {
  await app.pool.end();
  await superuser.end();
});

describe('módulo de contratos no banco', () => {
  it('cada órgão vê só os próprios fornecedores e contratos', async () => {
    const norte = await withTenantContext(app.db, { tenantId: NORTE }, (tx) =>
      tx.select().from(s.contractRecords),
    );
    expect(norte.length).toBeGreaterThan(0);
    const sul = await withTenantContext(app.db, { tenantId: SUL }, (tx) =>
      tx.select().from(s.contractRecords),
    );
    expect(sul).toHaveLength(0);
    const leaked = await withTenantContext(app.db, { tenantId: SUL }, (tx) =>
      tx.select().from(s.suppliers).where(eq(s.suppliers.id, norte[0]!.supplierId)),
    );
    expect(leaked).toHaveLength(0);
  });

  it('contrato não aponta para fornecedor de outro órgão', async () => {
    const sulSupplier = uuidv7();
    await withTenantContext(app.db, { tenantId: SUL }, (tx) =>
      tx.insert(s.suppliers).values({
        id: sulSupplier,
        tenantId: SUL,
        personType: 'pj',
        document: fictitiousCnpj('990009000001'),
        name: '[FICTÍCIO] Fornecedor do Sul',
      }),
    );
    const [org] = await withTenantContext(app.db, { tenantId: NORTE }, (tx) =>
      tx.select().from(s.organizations).limit(1),
    );
    const [category] = await withTenantContext(app.db, { tenantId: NORTE }, (tx) =>
      tx.select().from(s.contractCategories).limit(1),
    );
    const message = await dbError(
      withTenantContext(app.db, { tenantId: NORTE }, (tx) =>
        tx.insert(s.contractRecords).values({
          tenantId: NORTE,
          organizationId: org!.id,
          supplierId: sulSupplier,
          number: '999/2026',
          object: 'teste',
          year: 2026,
          categoryId: category!.id,
          procurementOrigin: 'licitacao',
          biddingModality: 'pregao',
          startsOn: '2026-01-01',
          endsOn: '2026-12-31',
          globalValue: '1.00',
        }),
      ),
    );
    expect(message).toMatch(/contracts_supplier_fk|foreign key/);
  });

  it('vigência invertida e documento inválido são recusados pelo banco', async () => {
    // em rascunho a vigência ainda é editável; depois só pelo livro de vigências (fase 07)
    const [c] = await withTenantContext(app.db, { tenantId: NORTE }, (tx) =>
      tx.select().from(s.contractRecords).where(eq(s.contractRecords.status, 'draft')).limit(1),
    );
    const period = await dbError(
      withTenantContext(app.db, { tenantId: NORTE }, (tx) =>
        tx
          .update(s.contractRecords)
          .set({ endsOn: '2000-01-01' })
          .where(eq(s.contractRecords.id, c!.id)),
      ),
    );
    expect(period).toMatch(/contracts_period_check/);

    const doc = await dbError(
      withTenantContext(app.db, { tenantId: NORTE }, (tx) =>
        tx.insert(s.suppliers).values({
          tenantId: NORTE,
          personType: 'pf',
          document: '123',
          name: 'x',
        }),
      ),
    );
    expect(doc).toMatch(/suppliers_document_format/);
  });

  it('a aplicação não apaga contratos fisicamente', async () => {
    const message = await dbError(
      withTenantContext(app.db, { tenantId: NORTE }, (tx) => tx.delete(s.contractRecords)),
    );
    expect(message).toMatch(/permission denied/);
  });

  it('os perfis padrão recebem as permissões contratuais da matriz', async () => {
    const { rows } = await superuser.query<{ role: string; code: string }>(
      `select r.code as role, p.code
       from core.role_permissions rp
       join core.roles r on r.id = rp.role_id
       join core.permissions p on p.id = rp.permission_id
       where rp.tenant_id = $1 and p.code like 'contracts:%'`,
      [NORTE],
    );
    const byRole = new Map<string, string[]>();
    for (const r of rows) byRole.set(r.role, [...(byRole.get(r.role) ?? []), r.code]);
    for (const [role, codes] of Object.entries(CONTRACTS_ROLE_GRANTS)) {
      expect(new Set(byRole.get(role)), role).toEqual(new Set(codes));
    }
    // fiscal lê só o que lhe foi designado; administrador do órgão não registra contratos
    expect(byRole.get('technical_inspector')).not.toContain('contracts:contract:read');
    expect(byRole.get('tenant_admin')).not.toContain('contracts:contract:create');
  });
});
