import { uuidv7 } from '@nexmind/shared';
import { and, eq, sql } from 'drizzle-orm';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  createDatabase,
  withTenantContext,
  type Database,
  type Transaction,
} from '../src/client.js';
import * as s from '../src/schema/index.js';
import { fictitiousCnpj } from '../src/seed/index.js';

const CHANGE_TRACKS: readonly string[] = s.CHANGE_TRACKS;

/** Fase 07: alterações contratuais no banco (livros, formalização, limites e isolamento). */
const tenants = inject('tenants');
const NORTE = tenants.find((t) => t.slug === 'exemplo-norte')!.id;
const SUL = tenants.find((t) => t.slug === 'exemplo-sul')!.id;
const ACTOR = uuidv7();
const AUTHORITY = uuidv7();

let app: { db: Database; pool: pg.Pool };
let parallel: { db: Database; pool: pg.Pool };

const norte = <T>(work: (tx: Transaction) => Promise<T>) =>
  withTenantContext(app.db, { tenantId: NORTE, userId: ACTOR }, work);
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

interface Fixture {
  contractId: string;
  itemId: string;
}

let seq = 0;

/** Contrato vigente de R$ 1.200,00 (01/01 a 31/12/2026) com um item de 12 meses a R$ 100,00. */
async function newContract(supplierId?: string): Promise<Fixture> {
  seq += 1;
  return norte(async (tx) => {
    const [org] = await tx.select().from(s.organizations).limit(1);
    const [supplier] = supplierId
      ? await tx.select().from(s.suppliers).where(eq(s.suppliers.id, supplierId))
      : await tx.select().from(s.suppliers).limit(1);
    const [category] = await tx
      .select()
      .from(s.contractCategories)
      .where(eq(s.contractCategories.code, 'servico_continuo'));
    const id = uuidv7();
    await tx.insert(s.contractRecords).values({
      id,
      tenantId: NORTE,
      organizationId: org!.id,
      supplierId: supplier!.id,
      number: `ALT-${seq}/2026`,
      object: '[FICTÍCIO] teste das alterações',
      year: 2026,
      categoryId: category!.id,
      procurementOrigin: 'dispensa',
      startsOn: '2026-01-01',
      endsOn: '2026-12-31',
      globalValue: '1200.00',
    });
    const [item] = await tx
      .insert(s.contractItems)
      .values({
        tenantId: NORTE,
        contractId: id,
        position: 1,
        description: 'Serviço mensal',
        unit: 'mês',
        quantity: '12',
        unitPrice: '100',
      })
      .returning({ id: s.contractItems.id });
    await tx
      .update(s.contractRecords)
      .set({ status: 'active', approvedAt: new Date() })
      .where(eq(s.contractRecords.id, id));
    return { contractId: id, itemId: item!.id };
  });
}

type Line = Omit<
  typeof s.contractChangeLines.$inferInsert,
  'tenantId' | 'contractId' | 'changeId' | 'position'
>;

/** Procedimento registrado com as linhas dadas e já levado à decisão. */
async function requestChange(f: Fixture, typeCode: string, lines: Line[]) {
  return norte(async (tx) => {
    const [type] = await tx
      .select()
      .from(s.contractChangeTypes)
      .where(eq(s.contractChangeTypes.code, typeCode));
    const [change] = await tx
      .insert(s.contractChanges)
      .values({
        tenantId: NORTE,
        contractId: f.contractId,
        changeTypeId: type!.id,
        track: 'ignorado',
        description: `Alteração ${typeCode}`,
        justification: 'Necessidade demonstrada nos autos',
        requestedOn: '2026-05-01',
        plannedInstrument: type!.defaultInstrument,
        createdBy: ACTOR,
      })
      .returning();
    if (lines.length > 0) {
      await tx.insert(s.contractChangeLines).values(
        lines.map((l, i) => ({
          ...l,
          tenantId: NORTE,
          contractId: f.contractId,
          changeId: change!.id,
          position: i + 1,
        })),
      );
    }
    await tx
      .update(s.contractChanges)
      .set({ status: 'aguardando_decisao' })
      .where(eq(s.contractChanges.id, change!.id));
    return change!;
  });
}

async function decide(changeId: string, decision = 'deferido') {
  await norte((tx) =>
    tx
      .update(s.contractChanges)
      .set({
        decision,
        status:
          decision === 'deferido'
            ? 'deferida'
            : decision === 'deferido_parcialmente'
              ? 'deferida_parcialmente'
              : 'indeferida',
        decisionBasis: 'Pareceres favoráveis nos autos',
        decidedAt: new Date(),
        decidedBy: AUTHORITY,
        authorizedOn: '2026-05-10',
      })
      .where(eq(s.contractChanges.id, changeId)),
  );
}

async function signedDocument(f: Fixture, kind = 'termo_aditivo') {
  return norte(async (tx) => {
    const fileId = uuidv7();
    await tx.insert(s.files).values({
      id: fileId,
      tenantId: NORTE,
      bucket: 'teste',
      objectKey: `f07/${fileId}.pdf`,
      originalName: 'instrumento.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 10,
      status: 'stored',
    });
    const [doc] = await tx
      .insert(s.contractDocuments)
      .values({
        tenantId: NORTE,
        contractId: f.contractId,
        kind,
        title: 'Instrumento assinado',
        fileId,
        stage: 'assinado',
      })
      .returning();
    return doc!.id;
  });
}

/** Instrumento assinado ligado aos procedimentos dados. */
async function instrumentFor(
  f: Fixture,
  changeIds: string[],
  kind = 'termo_aditivo',
  effectsStartOn = '2026-06-01',
) {
  const docId = await signedDocument(f, kind === 'apostila' ? 'apostila' : 'termo_aditivo');
  return norte(async (tx) => {
    const [inst] = await tx
      .insert(s.contractInstruments)
      .values({
        tenantId: NORTE,
        contractId: f.contractId,
        kind,
        signedOn: '2026-05-20',
        effectsStartOn,
        signedDocumentId: docId,
        createdBy: ACTOR,
      })
      .returning();
    for (const id of changeIds) {
      await tx
        .update(s.contractChanges)
        .set({ instrumentId: inst!.id })
        .where(eq(s.contractChanges.id, id));
    }
    return inst!;
  });
}

const formalize = (instrumentId: string, db = app.db) =>
  withTenantContext(db, { tenantId: NORTE, userId: ACTOR }, async (tx) => {
    const { rows } = await tx.execute<{ r: Record<string, unknown> }>(
      sql`select contracts.formalize_instrument(${instrumentId}::uuid) as r`,
    );
    return rows[0]!.r;
  });

async function state(f: Fixture) {
  return norte(async (tx) => {
    const [contract] = await tx
      .select()
      .from(s.contractRecords)
      .where(eq(s.contractRecords.id, f.contractId));
    const items = await tx
      .select()
      .from(s.contractItems)
      .where(eq(s.contractItems.contractId, f.contractId))
      .orderBy(s.contractItems.position);
    const {
      rows: [values],
    } = await tx.execute<Record<string, string>>(
      sql`select * from contracts.contract_values where contract_id = ${f.contractId}`,
    );
    const {
      rows: [limits],
    } = await tx.execute<Record<string, string>>(
      sql`select * from contracts.contract_change_limits where contract_id = ${f.contractId}`,
    );
    const {
      rows: [terms],
    } = await tx.execute<Record<string, unknown>>(
      sql`select original_ends_on::text, current_ends_on::text, changes
          from contracts.contract_terms where contract_id = ${f.contractId}`,
    );
    return { contract: contract!, items, values: values!, limits: limits!, terms: terms! };
  });
}

async function attestedMeasurement(f: Fixture, start: string, end: string, accepted: string) {
  return norte(async (tx) => {
    const [m] = await tx
      .insert(s.contractMeasurements)
      .values({ tenantId: NORTE, contractId: f.contractId, periodStart: start, periodEnd: end })
      .returning();
    await tx.insert(s.measurementItems).values({
      tenantId: NORTE,
      measurementId: m!.id,
      contractItemId: f.itemId,
      description: 'Serviço mensal',
      reportedQuantity: accepted,
      acceptedQuantity: accepted,
    });
    await tx
      .update(s.contractMeasurements)
      .set({
        status: 'registrada',
        registeredAt: new Date(),
        registeredBy: ACTOR,
        technicalOpinion: 'Executado conforme o contrato',
      })
      .where(eq(s.contractMeasurements.id, m!.id));
    await tx
      .update(s.contractMeasurements)
      .set({
        status: 'atestada',
        decidedAt: new Date(),
        decidedBy: AUTHORITY,
        decisionOpinion: 'Atesto a execução',
      })
      .where(eq(s.contractMeasurements.id, m!.id));
    return m!;
  });
}

beforeAll(() => {
  app = createDatabase({ connectionString: inject('appUrl'), max: 2 });
  parallel = createDatabase({ connectionString: inject('appUrl'), max: 2 });
});

afterAll(async () => {
  await app?.pool.end();
  await parallel?.pool.end();
});

describe('alterações contratuais (fase 07) no banco', () => {
  it('cada órgão recebe tipos, limites, fluxos e índices padrão, sem valores de índice', async () => {
    const counts = await norte(async (tx) => {
      const types = await tx.select().from(s.contractChangeTypes);
      const rules = await tx.select().from(s.changeLimitRules);
      const flows = await tx.select().from(s.changeWorkflowTemplates);
      const indices = await tx.select().from(s.adjustmentIndices);
      const values = await tx.select().from(s.adjustmentIndexValues);
      return { types, rules, flows, indices, values };
    });
    expect(counts.types.map((t) => t.code)).toEqual(
      expect.arrayContaining(['aditivo_prazo', 'reajuste', 'repactuacao', 'reequilibrio']),
    );
    expect(counts.types).toHaveLength(14);
    expect(
      counts.rules.find((r) => r.legalRegime === 'lei_14133' && r.scope === 'padrao'),
    ).toMatchObject({ additionsPct: '25.0000', suppressionsPct: '25.0000' });
    // 6 trilhas das alterações + 5 procedimentos das atas (fase 08), na mesma tabela de fluxos
    expect(counts.flows.filter((f) => f.isDefault)).toHaveLength(11);
    expect(counts.flows.filter((f) => f.isDefault && CHANGE_TRACKS.includes(f.track))).toHaveLength(
      6,
    );
    expect(counts.indices.map((i) => i.code).sort()).toEqual(['igpm', 'inpc', 'ipca']);
    expect(counts.values).toHaveLength(0);
  });

  it('o contrato aprovado abre os livros de vigência e de itens', async () => {
    const f = await newContract();
    const [terms, items] = await norte(async (tx) => [
      await tx
        .select()
        .from(s.contractTermEntries)
        .where(eq(s.contractTermEntries.contractId, f.contractId)),
      await tx
        .select()
        .from(s.contractItemEntries)
        .where(eq(s.contractItemEntries.contractId, f.contractId)),
    ]);
    expect(terms).toHaveLength(1);
    expect(terms[0]).toMatchObject({
      kind: 'original',
      startsOn: '2026-01-01',
      endsOn: '2026-12-31',
    });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      kind: 'original',
      quantityDelta: '12.0000',
      unitPrice: '100.0000',
    });
  });

  it('depois da aprovação, vigência, quantidade e preço não mudam por fora dos livros', async () => {
    const f = await newContract();
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.contractRecords)
            .set({ endsOn: '2027-12-31' })
            .where(eq(s.contractRecords.id, f.contractId)),
        ),
      ),
    ).toMatch(/contracts_term_locked/);
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.contractItems)
            .set({ quantity: '20' })
            .where(eq(s.contractItems.id, f.itemId)),
        ),
      ),
    ).toMatch(/contract_items_ledger_locked/);
    expect(
      await dbError(
        norte((tx) =>
          tx.insert(s.contractItems).values({
            tenantId: NORTE,
            contractId: f.contractId,
            position: 2,
            description: 'Item enxertado',
            unit: 'un',
            quantity: '1',
            unitPrice: '1',
          }),
        ),
      ),
    ).toMatch(/contract_items_ledger_locked/);
    // nem o livro aceita prorrogação ou acréscimo sem a formalização de um instrumento
    const change = await requestChange(f, 'aditivo_prazo', [
      { nature: 'prazo', termEndsAfter: '2027-12-31' },
    ]);
    await decide(change.id);
    const inst = await instrumentFor(f, [change.id]);
    expect(
      await dbError(
        norte((tx) =>
          tx.insert(s.contractTermEntries).values({
            tenantId: NORTE,
            contractId: f.contractId,
            kind: 'prorrogacao',
            endsOn: '2027-12-31',
            effectiveOn: '2026-06-01',
            instrumentId: inst.id,
          }),
        ),
      ),
    ).toMatch(/contract_term_entries_formalization/);
    expect(
      await dbError(
        norte((tx) =>
          tx.insert(s.contractItemEntries).values({
            tenantId: NORTE,
            contractId: f.contractId,
            contractItemId: f.itemId,
            kind: 'acrescimo',
            quantityDelta: '1',
            effectiveOn: '2026-06-01',
            instrumentId: inst.id,
          }),
        ),
      ),
    ).toMatch(/contract_item_entries_formalization/);
    // e o instrumento não vira "formalizado" por uma atualização direta
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.contractInstruments)
            .set({ status: 'formalizado', formalizedAt: new Date(), formalizedBy: ACTOR })
            .where(eq(s.contractInstruments.id, inst.id)),
        ),
      ),
    ).toMatch(/contract_instruments_formalization/);
  });

  it('termo aditivo de prazo e valor: vigência, itens, item novo, valor e limites numa só formalização', async () => {
    const f = await newContract();
    const change = await requestChange(f, 'aditivo_prazo_valor', [
      { nature: 'prazo', termEndsAfter: '2027-12-31', description: 'Prorrogação por 12 meses' },
      {
        nature: 'quantitativa',
        direction: 'acrescimo',
        contractItemId: f.itemId,
        quantityDelta: '2',
        description: 'Mais dois meses de serviço',
      },
      {
        nature: 'quantitativa',
        direction: 'acrescimo',
        newItemDescription: 'Limpeza de vidros',
        newItemUnit: 'serviço',
        quantityDelta: '2',
        unitPriceAfter: '50',
      },
    ]);
    // pedido aberto: a decisão ainda pode reduzir; depois dela, as linhas ficam congeladas
    await decide(change.id);
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.contractChangeLines)
            .set({ quantityDelta: '9' })
            .where(eq(s.contractChangeLines.changeId, change.id)),
        ),
      ),
    ).toMatch(/aberto|guard_parent_open|contract_change_lines/);

    const inst = await instrumentFor(f, [change.id]);
    expect(inst.number).toBe(1);
    const result = await formalize(inst.id);
    expect(result).toMatchObject({ changes: 1, termEntries: 1, itemEntries: 2, valueEntries: 2 });

    const st = await state(f);
    expect(st.contract.endsOn).toBe('2027-12-31');
    expect(st.terms).toMatchObject({
      original_ends_on: '2026-12-31',
      current_ends_on: '2027-12-31',
      changes: 1,
    });
    expect(st.items.map((i) => [i.description, i.quantity, i.unitPrice])).toEqual([
      ['Serviço mensal', '14.0000', '100.0000'],
      ['Limpeza de vidros', '2.0000', '50.0000'],
    ]);
    expect(st.values).toMatchObject({
      original_value: '1200.00',
      additions: '300.00',
      current_value: '1500.00',
      initial_updated_value: '1200.00',
    });
    expect(st.limits).toMatchObject({
      additions_pct: '25.0000',
      suppressions_pct: '0.0000',
      standard_additions_limit: '25.0000',
    });

    const [after] = await norte((tx) =>
      tx.select().from(s.contractChanges).where(eq(s.contractChanges.id, change.id)),
    );
    expect(after!.status).toBe('formalizada');
    const [formalized] = await norte((tx) =>
      tx.select().from(s.contractInstruments).where(eq(s.contractInstruments.id, inst.id)),
    );
    expect(formalized).toMatchObject({ status: 'formalizado', formalizedBy: ACTOR });

    // formalizar de novo é recusado, e os livros não mudam por fora
    expect(await dbError(formalize(inst.id))).toMatch(/contract_instruments_state/);
    for (const table of [
      'contracts.contract_term_entries',
      'contracts.contract_item_entries',
      'contracts.retroactive_differences',
    ]) {
      expect(
        await dbError(
          norte((tx) =>
            tx.execute(sql`delete from ${sql.raw(table)} where contract_id = ${f.contractId}`),
          ),
        ),
        table,
      ).toMatch(/permission denied|somente de inserção/);
    }
  });

  it('aditivos sucessivos: acréscimos e supressões somam separadamente, e a numeração segue', async () => {
    const f = await newContract();
    const first = await requestChange(f, 'acrescimo', [
      {
        nature: 'quantitativa',
        direction: 'acrescimo',
        contractItemId: f.itemId,
        quantityDelta: '1',
      },
    ]);
    await decide(first.id);
    await formalize((await instrumentFor(f, [first.id])).id);

    const second = await requestChange(f, 'supressao', [
      {
        nature: 'quantitativa',
        direction: 'supressao',
        contractItemId: f.itemId,
        quantityDelta: '-2',
      },
    ]);
    await decide(second.id);
    const inst2 = await instrumentFor(f, [second.id]);
    expect(inst2.number).toBe(2);
    await formalize(inst2.id);

    const third = await requestChange(f, 'acrescimo', [
      {
        nature: 'quantitativa',
        direction: 'acrescimo',
        contractItemId: f.itemId,
        quantityDelta: '2',
      },
    ]);
    await decide(third.id);
    await formalize((await instrumentFor(f, [third.id])).id);

    const st = await state(f);
    expect(st.items[0]!.quantity).toBe('13.0000');
    // a supressão não compensa os acréscimos: 300/1200 = 25%, supressão 200/1200
    expect(st.limits).toMatchObject({
      additions: '300.00',
      suppressions: '200.00',
      additions_pct: '25.0000',
      suppressions_pct: '16.6667',
    });
    expect(st.values.current_value).toBe('1300.00');
  });

  it('deferimento parcial aplica só os valores aprovados; o pedido fica registrado', async () => {
    const f = await newContract();
    const change = await requestChange(f, 'aditivo_prazo_valor', [
      { nature: 'prazo', termEndsAfter: '2027-12-31', approvedTermEnds: '2027-06-30' },
      {
        nature: 'quantitativa',
        direction: 'acrescimo',
        contractItemId: f.itemId,
        quantityDelta: '3',
        approvedQuantityDelta: '1',
      },
      // pedido sem valor aprovado: no deferimento parcial, não entra
      { nature: 'valor', direction: 'acrescimo', requestedAmount: '500.00' },
    ]);
    await decide(change.id, 'deferido_parcialmente');
    await formalize((await instrumentFor(f, [change.id])).id);
    const st = await state(f);
    expect(st.contract.endsOn).toBe('2027-06-30');
    expect(st.items[0]!.quantity).toBe('13.0000');
    expect(st.values.additions).toBe('100.00');
    const lines = await norte((tx) =>
      tx
        .select()
        .from(s.contractChangeLines)
        .where(eq(s.contractChangeLines.changeId, change.id))
        .orderBy(s.contractChangeLines.position),
    );
    expect(lines.map((l) => l.quantityDelta)).toEqual([null, '3.0000', null]);
  });

  it('supressão abaixo do já executado é recusada e nada é gravado', async () => {
    const f = await newContract();
    await attestedMeasurement(f, '2026-02-01', '2026-02-28', '5');
    const change = await requestChange(f, 'supressao', [
      {
        nature: 'quantitativa',
        direction: 'supressao',
        contractItemId: f.itemId,
        quantityDelta: '-8',
      },
    ]);
    await decide(change.id);
    const inst = await instrumentFor(f, [change.id]);
    expect(await dbError(formalize(inst.id))).toMatch(/contract_item_entries_below_executed/);
    const st = await state(f);
    expect(st.items[0]!.quantity).toBe('12.0000');
    expect(st.values.current_value).toBe('1200.00');
    const [again] = await norte((tx) =>
      tx.select().from(s.contractInstruments).where(eq(s.contractInstruments.id, inst.id)),
    );
    expect(again!.status).toBe('rascunho');
  });

  it('apostila de reajuste: preço por data de efeito, diferença retroativa e valor só do saldo', async () => {
    const f = await newContract();
    // fevereiro (antes do efeito) e março (depois) atestados a R$ 100,00
    await attestedMeasurement(f, '2026-02-01', '2026-02-28', '1');
    const march = await attestedMeasurement(f, '2026-03-01', '2026-03-31', '2');
    const change = await requestChange(f, 'reajuste', [
      { nature: 'preco', contractItemId: f.itemId, unitPriceAfter: '110', effectsOn: '2026-03-01' },
    ]);
    await decide(change.id);
    const inst = await instrumentFor(f, [change.id], 'apostila', '2026-03-01');
    expect(inst.number).toBe(1);
    const result = await formalize(inst.id);
    expect(result).toMatchObject({ itemEntries: 1, valueEntries: 1, retroactiveAmount: '20.00' });

    const st = await state(f);
    expect(st.items[0]!.unitPrice).toBe('110.0000');
    // reajuste só sobre o que falta executar a partir do efeito: (12 - 1) × 10
    expect(st.values).toMatchObject({
      readjustments: '110.00',
      current_value: '1310.00',
      initial_updated_value: '1310.00',
    });
    const diffs = await norte((tx) =>
      tx
        .select()
        .from(s.retroactiveDifferences)
        .where(eq(s.retroactiveDifferences.contractId, f.contractId)),
    );
    expect(diffs).toHaveLength(1);
    expect(diffs[0]).toMatchObject({
      measurementId: march.id,
      quantity: '2.0000',
      previousUnitPrice: '100.0000',
      newUnitPrice: '110.0000',
      amount: '20.00',
    });

    // períodos de preço e valoração de medição posterior ao reajuste
    const periods = await norte((tx) =>
      tx.execute<{ unit_price: string; valid_from: string; valid_to: string | null }>(
        sql`select unit_price, valid_from::text, valid_to::text from contracts.contract_item_price_periods
            where contract_item_id = ${f.itemId} order by valid_from`,
      ),
    );
    expect(periods.rows).toEqual([
      { unit_price: '100.0000', valid_from: '2026-01-01', valid_to: '2026-02-28' },
      { unit_price: '110.0000', valid_from: '2026-03-01', valid_to: null },
    ]);
    const april = await attestedMeasurement(f, '2026-04-01', '2026-04-30', '1');
    const [valuation] = await norte((tx) =>
      tx
        .select()
        .from(s.measurementValuations)
        .where(eq(s.measurementValuations.measurementId, april.id)),
    );
    expect(valuation).toMatchObject({ unitPrice: '110.0000', amount: '110.00' });
  });

  it('o livro de valores aceita estorno exato e o valor vigente volta', async () => {
    const f = await newContract();
    const change = await requestChange(f, 'aditivo_valor', [
      { nature: 'valor', direction: 'acrescimo', requestedAmount: '120.00' },
    ]);
    await decide(change.id);
    await formalize((await instrumentFor(f, [change.id])).id);
    const [entry] = await norte((tx) =>
      tx
        .select()
        .from(s.contractValueEntries)
        .where(
          and(
            eq(s.contractValueEntries.contractId, f.contractId),
            eq(s.contractValueEntries.kind, 'acrescimo'),
          ),
        ),
    );
    expect(entry).toMatchObject({ amount: '120.00', sourceType: 'contract_instrument' });
    await norte((tx) =>
      tx.insert(s.contractValueEntries).values({
        tenantId: NORTE,
        contractId: f.contractId,
        kind: 'estorno',
        amount: '0',
        effectiveOn: '2026-06-02',
        description: 'Lançamento em duplicidade',
        reversesEntryId: entry!.id,
        createdBy: ACTOR,
      }),
    );
    const st = await state(f);
    expect(st.values).toMatchObject({ additions: '0.00', current_value: '1200.00' });
    // um segundo estorno do mesmo lançamento é recusado
    expect(
      await dbError(
        norte((tx) =>
          tx.insert(s.contractValueEntries).values({
            tenantId: NORTE,
            contractId: f.contractId,
            kind: 'estorno',
            amount: '0',
            effectiveOn: '2026-06-02',
            description: 'De novo',
            reversesEntryId: entry!.id,
          }),
        ),
      ),
    ).toMatch(/reverses|duplicate|unique/);
  });

  it('procedimento indeferido não é formalizado; o instrumento precisa do tipo previsto', async () => {
    const f = await newContract();
    const denied = await requestChange(f, 'aditivo_prazo', [
      { nature: 'prazo', termEndsAfter: '2027-12-31' },
    ]);
    await decide(denied.id, 'indeferido');
    const inst = await instrumentFor(f, []);
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.contractChanges)
            .set({ instrumentId: inst.id })
            .where(eq(s.contractChanges.id, denied.id)),
        ),
      ),
    ).toMatch(/contract_changes_instrument_state/);
    expect(await dbError(formalize(inst.id))).toMatch(/contract_instruments_empty/);

    const apostille = await requestChange(f, 'reajuste', [
      { nature: 'preco', contractItemId: f.itemId, unitPriceAfter: '105' },
    ]);
    await decide(apostille.id);
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.contractChanges)
            .set({ instrumentId: inst.id })
            .where(eq(s.contractChanges.id, apostille.id)),
        ),
      ),
    ).toMatch(/contract_changes_instrument_kind/);
  });

  it('formalizações simultâneas do mesmo contrato são serializadas', async () => {
    const f = await newContract();
    const a = await requestChange(f, 'acrescimo', [
      {
        nature: 'quantitativa',
        direction: 'acrescimo',
        contractItemId: f.itemId,
        quantityDelta: '1',
      },
    ]);
    const b = await requestChange(f, 'acrescimo', [
      {
        nature: 'quantitativa',
        direction: 'acrescimo',
        contractItemId: f.itemId,
        quantityDelta: '2',
      },
    ]);
    await decide(a.id);
    await decide(b.id);
    const ia = await instrumentFor(f, [a.id]);
    const ib = await instrumentFor(f, [b.id]);
    // o mesmo instrumento duas vezes ao mesmo tempo: uma formaliza, a outra é recusada
    const same = await Promise.allSettled([formalize(ia.id), formalize(ia.id, parallel.db)]);
    expect(same.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    // instrumentos diferentes ao mesmo tempo: os dois entram, sem perder lançamento
    await formalize(ib.id, parallel.db);
    const st = await state(f);
    expect(st.items[0]!.quantity).toBe('15.0000');
    expect(st.values.additions).toBe('300.00');
  });

  it('diferença retroativa entra no alocável da medição para a nota complementar', async () => {
    const f = await newContract();
    const march = await attestedMeasurement(f, '2026-03-01', '2026-03-31', '2');
    const allocable = () =>
      norte(async (tx) => {
        const { rows } = await tx.execute<{ v: string }>(
          sql`select contracts.measurement_allocable(${NORTE}::uuid, ${march.id}::uuid)::text as v`,
        );
        return Number(rows[0]!.v);
      });
    expect(await allocable()).toBe(200);
    const change = await requestChange(f, 'reajuste', [
      { nature: 'preco', contractItemId: f.itemId, unitPriceAfter: '110', effectsOn: '2026-03-01' },
    ]);
    await decide(change.id);
    const inst = await instrumentFor(f, [change.id], 'apostila', '2026-03-01');
    await formalize(inst.id);
    expect(await allocable()).toBe(220);
  });

  it('apostila de razão social muda o fornecedor e guarda o nome anterior', async () => {
    seq += 1;
    const supplierId = uuidv7();
    await norte((tx) =>
      tx.insert(s.suppliers).values({
        id: supplierId,
        tenantId: NORTE,
        personType: 'pj',
        document: fictitiousCnpj(`99008${String(seq).padStart(7, '0')}`),
        name: '[FICTÍCIO] Nome Antigo Ltda',
      }),
    );
    const f = await newContract(supplierId);
    const change = await requestChange(f, 'apostilamento', [
      {
        nature: 'cadastral',
        cadastralField: 'razao_social',
        textBefore: '[FICTÍCIO] Nome Antigo Ltda',
        textAfter: '  [FICTÍCIO] Nome Novo S.A.  ',
        description: 'Alteração da razão social',
      },
    ]);
    await decide(change.id);
    const inst = await instrumentFor(f, [change.id], 'apostila');
    const result = await formalize(inst.id);
    expect(result).toMatchObject({ cadastralEntries: 1, valueEntries: 0 });
    const [supplier] = await norte((tx) =>
      tx.select().from(s.suppliers).where(eq(s.suppliers.id, supplierId)),
    );
    expect(supplier!.name).toBe('[FICTÍCIO] Nome Novo S.A.');
    const entries = await norte((tx) =>
      tx
        .select()
        .from(s.supplierNameEntries)
        .where(eq(s.supplierNameEntries.supplierId, supplierId)),
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      field: 'razao_social',
      valueBefore: '[FICTÍCIO] Nome Antigo Ltda',
      valueAfter: '[FICTÍCIO] Nome Novo S.A.',
      instrumentId: inst.id,
    });
    // o histórico é somente de inserção
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.supplierNameEntries)
            .set({ valueAfter: 'outro' })
            .where(eq(s.supplierNameEntries.id, entries[0]!.id)),
        ),
      ),
    ).toMatch(/permission denied|imutável|forbid|não pode/i);
    // a outra prefeitura não vê o histórico
    const other = await sul((tx) => tx.select().from(s.supplierNameEntries));
    expect(other.find((e) => e.id === entries[0]!.id)).toBeUndefined();
  });

  it('apostila de empenho exige um empenho do próprio contrato', async () => {
    const f = await newContract();
    const g = await newContract();
    const commitment = await norte(async (tx) => {
      const [c] = await tx
        .select()
        .from(s.contractRecords)
        .where(eq(s.contractRecords.id, g.contractId));
      const [row] = await tx
        .insert(s.commitments)
        .values({
          tenantId: NORTE,
          contractId: g.contractId,
          organizationId: c!.organizationId,
          supplierId: c!.supplierId,
          number: `E${seq}`,
          year: 2026,
          issuedOn: '2026-02-01',
          kind: 'ordinario',
          createdBy: ACTOR,
        })
        .returning();
      return row!;
    });
    // sem empenho: recusado pelo CHECK
    expect(
      await dbError(
        requestChange(f, 'apostilamento', [{ nature: 'cadastral', cadastralField: 'empenho' }]),
      ),
    ).toMatch(/contract_change_lines_cadastral_target_check/);
    // empenho de outro contrato: recusado pelo gatilho
    expect(
      await dbError(
        requestChange(f, 'apostilamento', [
          { nature: 'cadastral', cadastralField: 'empenho', commitmentId: commitment.id },
        ]),
      ),
    ).toMatch(/contrato|guard_same_contract/i);
    // empenho do próprio contrato: formaliza e conta a linha
    const change = await requestChange(g, 'apostilamento', [
      { nature: 'cadastral', cadastralField: 'empenho', commitmentId: commitment.id },
    ]);
    await decide(change.id);
    const inst = await instrumentFor(g, [change.id], 'apostila');
    expect(await formalize(inst.id)).toMatchObject({ cadastralEntries: 1 });
  });

  it('cada órgão só vê as próprias alterações, instrumentos e livros', async () => {
    const f = await newContract();
    const change = await requestChange(f, 'aditivo_prazo', [
      { nature: 'prazo', termEndsAfter: '2027-03-31' },
    ]);
    await decide(change.id);
    await formalize((await instrumentFor(f, [change.id])).id);
    const seen = await sul(async (tx) => ({
      changes: await tx
        .select()
        .from(s.contractChanges)
        .where(eq(s.contractChanges.contractId, f.contractId)),
      instruments: await tx
        .select()
        .from(s.contractInstruments)
        .where(eq(s.contractInstruments.contractId, f.contractId)),
      terms: await tx
        .select()
        .from(s.contractTermEntries)
        .where(eq(s.contractTermEntries.contractId, f.contractId)),
      items: await tx
        .select()
        .from(s.contractItemEntries)
        .where(eq(s.contractItemEntries.contractId, f.contractId)),
    }));
    expect(seen).toEqual({ changes: [], instruments: [], terms: [], items: [] });
    // e não formaliza instrumento de outro órgão
    const [other] = await norte((tx) =>
      tx
        .select()
        .from(s.contractInstruments)
        .where(eq(s.contractInstruments.contractId, f.contractId)),
    );
    expect(
      await dbError(
        withTenantContext(app.db, { tenantId: SUL, userId: ACTOR }, (tx) =>
          tx.execute(sql`select contracts.formalize_instrument(${other!.id}::uuid)`),
        ),
      ),
    ).toMatch(/contract_instruments_not_found|não encontrado/);
  });
});
