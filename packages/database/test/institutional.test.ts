import { and, eq, isNull } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  createDatabase,
  withTenantContext,
  type Database,
  type Transaction,
} from '../src/client.js';
import * as s from '../src/schema/index.js';
import { SYSTEM_ROLES } from '../src/seed/index.js';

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

const norte = <T>(work: (tx: Transaction) => Promise<T>) =>
  withTenantContext(app.db, { tenantId: NORTE }, work);
const sul = <T>(work: (tx: Transaction) => Promise<T>) =>
  withTenantContext(app.db, { tenantId: SUL }, work);

beforeAll(() => {
  app = createDatabase({ connectionString: inject('appUrl'), max: 1 });
  superuser = new pg.Pool({ connectionString: inject('superuserUrl'), max: 1 });
});

afterAll(async () => {
  await app.pool.end();
  await superuser.end();
});

describe('estrutura institucional no banco (fase 03)', () => {
  it('a hierarquia de unidades não aceita ciclo', async () => {
    const units = await norte((tx) => tx.select().from(s.organizationalUnits));
    const child = units.find((u) => u.parentId)!;
    const message = await dbError(
      norte((tx) =>
        tx
          .update(s.organizationalUnits)
          .set({ parentId: child.id })
          .where(eq(s.organizationalUnits.id, child.parentId!)),
      ),
    );
    expect(message).toMatch(/organizational_units_no_cycle|ciclo/);
  });

  it('a unidade superior tem de ser da mesma entidade', async () => {
    const [orgs, units] = await norte(async (tx) => [
      await tx.select().from(s.organizations),
      await tx.select().from(s.organizationalUnits),
    ]);
    const other = orgs.find((o) => !o.isPrimary)!;
    const parent = units.find((u) => u.organizationId !== other.id)!;
    const message = await dbError(
      norte((tx) =>
        tx.insert(s.organizationalUnits).values({
          tenantId: NORTE,
          organizationId: other.id,
          parentId: parent.id,
          name: 'Setor de teste',
          kind: 'setor',
        }),
      ),
    );
    expect(message).toMatch(/organizational_units_parent_same_org|outra entidade/);
  });

  it('tipo de unidade fora da lista é recusado', async () => {
    const [org] = await norte((tx) => tx.select().from(s.organizations).limit(1));
    const message = await dbError(
      norte((tx) =>
        tx
          .insert(s.organizationalUnits)
          .values({ tenantId: NORTE, organizationId: org!.id, name: 'x', kind: 'gabinete' }),
      ),
    );
    expect(message).toMatch(/organizational_units_kind_check/);
  });

  it('a lotação do servidor não aponta para unidade de outro órgão', async () => {
    const [sulUnit] = await sul((tx) => tx.select().from(s.organizationalUnits).limit(1));
    const [membership] = await norte((tx) => tx.select().from(s.memberships).limit(1));
    const message = await dbError(
      norte((tx) =>
        tx
          .update(s.memberships)
          .set({ organizationalUnitId: sulUnit!.id })
          .where(eq(s.memberships.id, membership!.id)),
      ),
    );
    expect(message).toMatch(/memberships_unit_fk|foreign key/);
  });

  it('os perfis padrão incluem o Agente de contratação com os nomes do PROMPT 03', async () => {
    const roles = await norte((tx) =>
      tx
        .select()
        .from(s.roles)
        .where(and(eq(s.roles.isSystem, true), isNull(s.roles.archivedAt))),
    );
    expect(new Set(roles.map((r) => r.code))).toEqual(new Set(SYSTEM_ROLES.map((r) => r.code)));
    const byCode = new Map(roles.map((r) => [r.code, r.name]));
    expect(byCode.get('procurement_agent')).toBe('Agente de contratação');
    expect(byCode.get('tenant_admin')).toBe('Administrador institucional');
  });

  it('o administrador institucional recebe as permissões novas do core', async () => {
    const { rows } = await superuser.query<{ code: string }>(
      `select p.code from core.role_permissions rp
       join core.roles r on r.id = rp.role_id join core.permissions p on p.id = rp.permission_id
       where rp.tenant_id = $1 and r.code = 'tenant_admin'`,
      [NORTE],
    );
    const codes = rows.map((r) => r.code);
    expect(codes).toContain('core:organization:manage');
    expect(codes).toContain('core:user:read_sensitive');
  });
});

describe('cadastro completo de fornecedor no banco (fase 03)', () => {
  it('contatos, contas e documentos ficam isolados por órgão e não são apagados', async () => {
    const [supplier] = await norte((tx) => tx.select().from(s.suppliers).limit(1));
    await norte(async (tx) => {
      await tx.insert(s.supplierContacts).values({
        tenantId: NORTE,
        supplierId: supplier!.id,
        kind: 'representante_legal',
        name: '[FICTÍCIO] Representante',
      });
      await tx.insert(s.supplierBankAccounts).values({
        tenantId: NORTE,
        supplierId: supplier!.id,
        bankCode: '001',
        accountType: 'corrente',
        branchEncrypted: 'cifrado',
        accountEncrypted: 'cifrado',
        accountLast4: '1234',
        isPrimary: true,
      });
      await tx.insert(s.supplierDocuments).values({
        tenantId: NORTE,
        supplierId: supplier!.id,
        kind: 'cndt',
        issuedOn: '2026-11-01',
        validUntil: '2027-04-30',
      });
    });

    const leaked = await sul(async (tx) => [
      ...(await tx.select().from(s.supplierContacts)),
      ...(await tx.select().from(s.supplierBankAccounts)),
      ...(await tx.select().from(s.supplierDocuments)),
    ]);
    expect(leaked).toHaveLength(0);

    for (const table of [s.supplierContacts, s.supplierBankAccounts, s.supplierDocuments]) {
      const message = await dbError(norte((tx) => tx.delete(table)));
      expect(message).toMatch(/permission denied/);
    }
  });

  it('só uma conta bancária principal ativa por fornecedor', async () => {
    const [account] = await norte((tx) =>
      tx.select().from(s.supplierBankAccounts).where(eq(s.supplierBankAccounts.isPrimary, true)),
    );
    const message = await dbError(
      norte((tx) =>
        tx.insert(s.supplierBankAccounts).values({
          tenantId: NORTE,
          supplierId: account!.supplierId,
          bankCode: '104',
          accountType: 'poupanca',
          branchEncrypted: 'cifrado',
          accountEncrypted: 'cifrado',
          accountLast4: '9876',
          isPrimary: true,
        }),
      ),
    );
    expect(message).toMatch(/supplier_bank_accounts_primary_key|duplicate key/);
  });

  it('documento com validade anterior à emissão e tipo desconhecido são recusados', async () => {
    const [supplier] = await norte((tx) => tx.select().from(s.suppliers).limit(1));
    const period = await dbError(
      norte((tx) =>
        tx.insert(s.supplierDocuments).values({
          tenantId: NORTE,
          supplierId: supplier!.id,
          kind: 'crf_fgts',
          issuedOn: '2026-11-01',
          validUntil: '2026-10-01',
        }),
      ),
    );
    expect(period).toMatch(/supplier_documents_period_check/);
    const kind = await dbError(
      norte((tx) =>
        tx
          .insert(s.supplierDocuments)
          .values({ tenantId: NORTE, supplierId: supplier!.id, kind: 'alvara_x' }),
      ),
    );
    expect(kind).toMatch(/supplier_documents_kind_check/);
  });

  it('CEP e UF do fornecedor seguem o formato', async () => {
    const [supplier] = await norte((tx) => tx.select().from(s.suppliers).limit(1));
    const message = await dbError(
      norte((tx) =>
        tx
          .update(s.suppliers)
          .set({ postalCode: '69.300-000' })
          .where(eq(s.suppliers.id, supplier!.id)),
      ),
    );
    expect(message).toMatch(/suppliers_postal_code_format/);
  });
});
