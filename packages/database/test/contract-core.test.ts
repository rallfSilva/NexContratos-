import { uuidv7 } from '@nexmind/shared';
import { eq, sql } from 'drizzle-orm';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  createDatabase,
  withTenantContext,
  type Database,
  type Transaction,
} from '../src/client.js';
import * as s from '../src/schema/index.js';

const tenants = inject('tenants');
const NORTE = tenants.find((t) => t.slug === 'exemplo-norte')!.id;
const SUL = tenants.find((t) => t.slug === 'exemplo-sul')!.id;

let app: { db: Database; pool: pg.Pool };

const norte = <T>(work: (tx: Transaction) => Promise<T>) =>
  withTenantContext(app.db, { tenantId: NORTE }, work);
const sul = <T>(work: (tx: Transaction) => Promise<T>) =>
  withTenantContext(app.db, { tenantId: SUL }, work);

async function dbError(work: Promise<unknown>): Promise<string> {
  const error = await work.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error, 'a operação deveria ter falhado').toBeInstanceOf(Error);
  const cause = (error as { cause?: { message?: string; constraint?: string } }).cause;
  return [(error as Error).message, cause?.message, cause?.constraint].filter(Boolean).join(' | ');
}

/** Cria um rascunho no órgão do norte, com um item, e devolve o id. */
async function newDraft(number: string, globalValue = '1000.00'): Promise<string> {
  return norte(async (tx) => {
    const [org] = await tx.select().from(s.organizations).limit(1);
    const [supplier] = await tx.select().from(s.suppliers).limit(1);
    const [category] = await tx
      .select()
      .from(s.contractCategories)
      .where(eq(s.contractCategories.code, 'servico_nao_continuo'));
    const id = uuidv7();
    await tx.insert(s.contractRecords).values({
      id,
      tenantId: NORTE,
      organizationId: org!.id,
      supplierId: supplier!.id,
      number,
      object: '[FICTÍCIO] teste do núcleo contratual',
      year: 2026,
      categoryId: category!.id,
      procurementOrigin: 'dispensa',
      startsOn: '2026-03-01',
      endsOn: '2027-02-28',
      globalValue,
    });
    await tx.insert(s.contractItems).values({
      tenantId: NORTE,
      contractId: id,
      position: 1,
      description: 'Item de teste',
      unit: 'un',
      quantity: '3',
      unitPrice: '333.3333',
    });
    return id;
  });
}

async function approve(id: string): Promise<void> {
  await norte((tx) =>
    tx
      .update(s.contractRecords)
      .set({ status: 'active', approvedAt: new Date() })
      .where(eq(s.contractRecords.id, id)),
  );
}

beforeAll(() => {
  app = createDatabase({ connectionString: inject('appUrl'), max: 1 });
});

afterAll(async () => {
  await app.pool.end();
});

describe('núcleo contratual (fase 04) no banco', () => {
  it('cada órgão recebe o catálogo padrão de categorias e características, isolado', async () => {
    const cats = await norte((tx) => tx.select().from(s.contractCategories));
    const chars = await norte((tx) => tx.select().from(s.contractCharacteristics));
    expect(cats.map((c) => c.code)).toEqual(
      expect.arrayContaining(['servico_continuo', 'tecnologia_informacao', 'obra', 'outro']),
    );
    expect(cats).toHaveLength(8);
    expect(chars).toHaveLength(7);
    const leaked = await sul((tx) =>
      tx.select().from(s.contractCategories).where(eq(s.contractCategories.id, cats[0]!.id)),
    );
    expect(leaked).toHaveLength(0);
  });

  it('exercício, origem e categoria são obrigatórios e conferidos pelo banco', async () => {
    const id = await newDraft('F04-001/2026');
    const [c] = await norte((tx) =>
      tx
        .select({
          year: s.contractRecords.year,
          origin: s.contractRecords.procurementOrigin,
          category: s.contractCategories.code,
        })
        .from(s.contractRecords)
        .innerJoin(s.contractCategories, eq(s.contractCategories.id, s.contractRecords.categoryId))
        .where(eq(s.contractRecords.id, id)),
    );
    expect(c).toEqual({ year: 2026, origin: 'dispensa', category: 'servico_nao_continuo' });
    const invalid = await dbError(
      norte((tx) =>
        tx
          .update(s.contractRecords)
          .set({ procurementOrigin: 'pregao' })
          .where(eq(s.contractRecords.id, id)),
      ),
    );
    expect(invalid).toMatch(/contracts_procurement_origin_check/);
    const [sulCategory] = await sul((tx) => tx.select().from(s.contractCategories).limit(1));
    const crossTenant = await dbError(
      norte((tx) =>
        tx
          .update(s.contractRecords)
          .set({ categoryId: sulCategory!.id })
          .where(eq(s.contractRecords.id, id)),
      ),
    );
    expect(crossTenant).toMatch(/contracts_category_fk|foreign key/);
  });

  it('a secretaria de uma unidade é encontrada subindo a árvore', async () => {
    const { rows } = await norte((tx) =>
      tx.execute<{ unit: string; secretariat: string | null; kind: string | null }>(sql`
        select u.name as unit, sec.name as secretariat, sec.kind
        from core.organizational_units u
        left join core.organizational_units sec on sec.id = core.unit_secretariat(u.id)
        where u.parent_id is not null`),
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.secretariat, r.unit).not.toBeNull();
  });

  it('o item calcula total e saldo no banco, com arredondamento a centavos', async () => {
    const id = await newDraft('F04-002/2026');
    const [item] = await norte((tx) =>
      tx.select().from(s.contractItems).where(eq(s.contractItems.contractId, id)),
    );
    expect(item!.total).toBe('1000.00');
    expect(item!.remainingQuantity).toBe('3.0000');
    await norte((tx) =>
      tx
        .update(s.contractItems)
        .set({ executedQuantity: '1.5' })
        .where(eq(s.contractItems.id, item!.id)),
    );
    const [again] = await norte((tx) =>
      tx.select().from(s.contractItems).where(eq(s.contractItems.id, item!.id)),
    );
    expect(again!.remainingQuantity).toBe('1.5000');
  });

  it('a aprovação grava o valor original no livro e o histórico de situação', async () => {
    const id = await newDraft('F04-003/2026', '1000.00');
    await approve(id);
    const entries = await norte((tx) =>
      tx.select().from(s.contractValueEntries).where(eq(s.contractValueEntries.contractId, id)),
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: 'original', amount: '1000.00' });

    const history = await norte((tx) =>
      tx
        .select()
        .from(s.contractStatusHistory)
        .where(eq(s.contractStatusHistory.contractId, id))
        .orderBy(s.contractStatusHistory.changedAt),
    );
    expect(history.map((h) => [h.fromStatus, h.toStatus])).toEqual([
      [null, 'draft'],
      ['draft', 'active'],
    ]);

    // acréscimo posterior soma ao vigente sem tocar no original
    await norte((tx) =>
      tx.insert(s.contractValueEntries).values({
        tenantId: NORTE,
        contractId: id,
        kind: 'acrescimo',
        amount: '250.00',
        effectiveOn: '2026-06-01',
        description: 'Acréscimo de teste',
      }),
    );
    const { rows } = await norte((tx) =>
      tx.execute<{ original_value: string; additions: string; current_value: string }>(
        sql`select original_value, additions, current_value from contracts.contract_values where contract_id = ${id}`,
      ),
    );
    expect(rows[0]).toEqual({
      original_value: '1000.00',
      additions: '250.00',
      current_value: '1250.00',
    });
  });

  it('depois da aprovação o valor global não é sobrescrito', async () => {
    const id = await newDraft('F04-004/2026');
    await norte((tx) =>
      tx
        .update(s.contractRecords)
        .set({ globalValue: '2000.00' })
        .where(eq(s.contractRecords.id, id)),
    );
    await approve(id);
    const message = await dbError(
      norte((tx) =>
        tx
          .update(s.contractRecords)
          .set({ globalValue: '1.00' })
          .where(eq(s.contractRecords.id, id)),
      ),
    );
    expect(message).toMatch(/contracts_value_locked|livro de valores/);
  });

  it('o livro de valores confere sinais e aceita um único lançamento original', async () => {
    const id = await newDraft('F04-005/2026');
    await approve(id);
    const entry = (kind: string, amount: string) =>
      norte((tx) =>
        tx.insert(s.contractValueEntries).values({
          tenantId: NORTE,
          contractId: id,
          kind,
          amount,
          effectiveOn: '2026-06-01',
          description: 'teste',
        }),
      );
    expect(await dbError(entry('supressao', '10.00'))).toMatch(/contract_value_entries_sign_check/);
    expect(await dbError(entry('acrescimo', '-10.00'))).toMatch(
      /contract_value_entries_sign_check/,
    );
    expect(await dbError(entry('original', '10.00'))).toMatch(
      /contract_value_entries_original_key|duplicate/,
    );
  });

  it('cada alteração do contrato incrementa a versão', async () => {
    const id = await newDraft('F04-006/2026');
    const read = () =>
      norte((tx) =>
        tx
          .select({ version: s.contractRecords.version })
          .from(s.contractRecords)
          .where(eq(s.contractRecords.id, id)),
      );
    expect((await read())[0]!.version).toBe(1);
    await norte((tx) =>
      tx.update(s.contractRecords).set({ notes: 'a' }).where(eq(s.contractRecords.id, id)),
    );
    await norte((tx) =>
      tx.update(s.contractRecords).set({ notes: 'b' }).where(eq(s.contractRecords.id, id)),
    );
    expect((await read())[0]!.version).toBe(3);
  });

  it('itens só são excluídos enquanto o contrato é rascunho', async () => {
    const draft = await newDraft('F04-007/2026');
    await norte((tx) => tx.delete(s.contractItems).where(eq(s.contractItems.contractId, draft)));

    const active = await newDraft('F04-008/2026');
    await approve(active);
    const message = await dbError(
      norte((tx) => tx.delete(s.contractItems).where(eq(s.contractItems.contractId, active))),
    );
    expect(message).toMatch(/contract_items_locked|não podem ser excluídos/);
  });

  it('linha do tempo, livro de valores e histórico de situação não aceitam edição nem exclusão', async () => {
    const id = await newDraft('F04-009/2026');
    await approve(id);
    await norte((tx) =>
      tx.insert(s.contractEvents).values({
        tenantId: NORTE,
        contractId: id,
        type: 'note',
        description: 'Evento de teste',
      }),
    );
    for (const table of [
      'contracts.contract_events',
      'contracts.contract_value_entries',
      'contracts.contract_status_history',
    ]) {
      const update = await dbError(
        norte((tx) =>
          tx.execute(
            sql`update ${sql.raw(table)} set tenant_id = tenant_id where contract_id = ${id}`,
          ),
        ),
      );
      expect(update, table).toMatch(/permission denied/);
      const remove = await dbError(
        norte((tx) => tx.execute(sql`delete from ${sql.raw(table)} where contract_id = ${id}`)),
      );
      expect(remove, table).toMatch(/permission denied/);
    }
  });

  it('documentos: uma versão substitui só uma anterior e o arquivo é do mesmo órgão', async () => {
    const id = await newDraft('F04-010/2026');
    const file = (tenantId: string) => ({
      id: uuidv7(),
      tenantId,
      bucket: 'teste',
      objectKey: `f04/${uuidv7()}.pdf`,
      originalName: 'contrato.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 10,
      status: 'stored',
    });
    const norteFile = file(NORTE);
    await norte((tx) => tx.insert(s.files).values(norteFile));
    const first = uuidv7();
    await norte((tx) =>
      tx.insert(s.contractDocuments).values({
        id: first,
        tenantId: NORTE,
        contractId: id,
        kind: 'contrato_assinado',
        title: 'Contrato assinado',
        fileId: norteFile.id,
      }),
    );
    const second = {
      tenantId: NORTE,
      contractId: id,
      kind: 'contrato_assinado',
      title: 'Contrato assinado (v2)',
      fileId: norteFile.id,
      version: 2,
      supersedesId: first,
    };
    await norte((tx) => tx.insert(s.contractDocuments).values(second));
    expect(await dbError(norte((tx) => tx.insert(s.contractDocuments).values(second)))).toMatch(
      /contract_documents_supersedes_key|duplicate/,
    );

    const sulFile = file(SUL);
    await sul((tx) => tx.insert(s.files).values(sulFile));
    expect(
      await dbError(
        norte((tx) =>
          tx.insert(s.contractDocuments).values({
            tenantId: NORTE,
            contractId: id,
            kind: 'outro',
            title: 'Arquivo de outro órgão',
            fileId: sulFile.id,
          }),
        ),
      ),
    ).toMatch(/contract_documents_file_fk|foreign key/);
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.contractDocuments)
            .set({ status: 'cancelled' })
            .where(eq(s.contractDocuments.id, first)),
        ),
      ),
    ).toMatch(/contract_documents_cancel_reason_check/);
    expect(
      await dbError(
        norte((tx) => tx.delete(s.contractDocuments).where(eq(s.contractDocuments.id, first))),
      ),
    ).toMatch(/permission denied/);
  });

  it('designação: lotação e designação substituída precisam ser do mesmo órgão', async () => {
    const [d] = await norte((tx) => tx.select().from(s.contractDesignations).limit(1));
    const [sulUnit] = await sul((tx) => tx.select().from(s.organizationalUnits).limit(1));
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.contractDesignations)
            .set({ orgUnitId: sulUnit!.id })
            .where(eq(s.contractDesignations.id, d!.id)),
        ),
      ),
    ).toMatch(/contract_designations_org_unit_fk|foreign key/);
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.contractDesignations)
            .set({ replacesDesignationId: uuidv7() })
            .where(eq(s.contractDesignations.id, d!.id)),
        ),
      ),
    ).toMatch(/contract_designations_replaces_fk|foreign key/);
  });

  it('a visão de valores e a linha do tempo respeitam o isolamento entre órgãos', async () => {
    const id = await newDraft('F04-011/2026');
    await approve(id);
    const { rows } = await sul((tx) =>
      tx.execute(sql`select * from contracts.contract_values where contract_id = ${id}`),
    );
    expect(rows).toHaveLength(0);
    const events = await sul((tx) =>
      tx.select().from(s.contractStatusHistory).where(eq(s.contractStatusHistory.contractId, id)),
    );
    expect(events).toHaveLength(0);
    const entries = await sul((tx) =>
      tx.select().from(s.contractValueEntries).where(eq(s.contractValueEntries.contractId, id)),
    );
    expect(entries).toHaveLength(0);
  });

  it('característica de outro órgão não é vinculada ao contrato', async () => {
    const id = await newDraft('F04-012/2026');
    const [sulChar] = await sul((tx) => tx.select().from(s.contractCharacteristics).limit(1));
    const [norteChar] = await norte((tx) => tx.select().from(s.contractCharacteristics).limit(1));
    await norte((tx) =>
      tx
        .insert(s.contractCharacteristicLinks)
        .values({ tenantId: NORTE, contractId: id, characteristicId: norteChar!.id }),
    );
    expect(
      await dbError(
        norte((tx) =>
          tx
            .insert(s.contractCharacteristicLinks)
            .values({ tenantId: NORTE, contractId: id, characteristicId: sulChar!.id }),
        ),
      ),
    ).toMatch(/contract_characteristic_links_characteristic_fk|foreign key/);
  });
});

describe('fase 04, entrega 3: imutabilidade e órgãos da rotina de alertas', () => {
  it('nem um superusuário apaga linha do tempo, livro de valores ou histórico de situação', async () => {
    const owner = new (await import('pg')).default.Pool({
      connectionString: inject('superuserUrl'),
      max: 1,
    });
    try {
      for (const table of [
        'contracts.contract_events',
        'contracts.contract_value_entries',
        'contracts.contract_status_history',
      ]) {
        // O superusuário ignora o RLS; quem barra é o trigger.
        const client = await owner.connect();
        try {
          await client.query('begin');
          await client.query("select set_config('app.tenant_id', $1, true)", [NORTE]);
          const { rows } = await client.query<{ n: number }>(
            `select count(*)::int as n from ${table}`,
          );
          expect(rows[0]!.n, table).toBeGreaterThan(0);
          const err = await client.query(`delete from ${table}`).then(
            () => null,
            (e: Error) => e,
          );
          expect(err?.message, table).toMatch(/^A tabela contracts\.\w+ é/);
        } finally {
          await client.query('rollback');
          client.release();
        }
      }
    } finally {
      await owner.end();
    }
  });

  it('a aplicação só obtém os ids dos órgãos ativos para a rotina de alertas', async () => {
    const { rows } = await app.pool.query<{ id: string }>('select contracts.alert_tenants() as id');
    expect(rows.map((r) => r.id).sort()).toEqual(expect.arrayContaining([NORTE, SUL]));
  });
});
