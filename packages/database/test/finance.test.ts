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

/** Fase 06: acompanhamento financeiro no banco (limites, estornos, saldos e isolamento). */
const tenants = inject('tenants');
const NORTE = tenants.find((t) => t.slug === 'exemplo-norte')!.id;
const SUL = tenants.find((t) => t.slug === 'exemplo-sul')!.id;
const ACTOR = uuidv7();
const OTHER = uuidv7();

let app: { db: Database; pool: pg.Pool };
let parallel: { db: Database; pool: pg.Pool };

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

interface Fixture {
  contractId: string;
  supplierId: string;
  organizationId: string;
  itemId: string;
}

let seq = 0;

/** Contrato vigente de R$ 1.200,00 com um item de 12 meses a R$ 100,00. */
async function newContract(): Promise<Fixture> {
  seq += 1;
  return norte(async (tx) => {
    const [org] = await tx.select().from(s.organizations).limit(1);
    const [supplier] = await tx.select().from(s.suppliers).limit(1);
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
      number: `FIN-${seq}/2026`,
      object: '[FICTÍCIO] teste do financeiro',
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
    return { contractId: id, supplierId: supplier!.id, organizationId: org!.id, itemId: item!.id };
  });
}

async function newCommitment(f: Fixture, amount: string, number = `${seq}00001`, year = 2026) {
  return norte(async (tx) => {
    const [c] = await tx
      .insert(s.commitments)
      .values({
        tenantId: NORTE,
        contractId: f.contractId,
        organizationId: f.organizationId,
        supplierId: f.supplierId,
        number,
        year,
        issuedOn: `${year}-02-01`,
        kind: 'global',
        expenseNature: '3.3.90.39',
        fundingSource: '1500',
        createdBy: ACTOR,
      })
      .returning();
    await tx.insert(s.commitmentMovements).values({
      tenantId: NORTE,
      commitmentId: c!.id,
      contractId: f.contractId,
      kind: 'inicial',
      movedOn: `${year}-02-01`,
      amount,
      createdBy: ACTOR,
    });
    return c!;
  });
}

function move(
  f: Fixture,
  commitmentId: string,
  kind: string,
  amount: string,
  extra: Partial<typeof s.commitmentMovements.$inferInsert> = {},
) {
  return norte((tx) =>
    tx
      .insert(s.commitmentMovements)
      .values({
        tenantId: NORTE,
        commitmentId,
        contractId: f.contractId,
        kind,
        movedOn: '2026-03-01',
        amount,
        justification: 'Ajuste do valor empenhado',
        createdBy: ACTOR,
        ...extra,
      })
      .returning()
      .then((r) => r[0]!),
  );
}

/** Medição atestada com o item do contrato (quantidade aceita informada). */
async function attestedMeasurement(f: Fixture, accepted: string) {
  return norte(async (tx) => {
    const [m] = await tx
      .insert(s.contractMeasurements)
      .values({
        tenantId: NORTE,
        contractId: f.contractId,
        periodStart: '2026-03-01',
        periodEnd: '2026-03-31',
      })
      .returning();
    await tx.insert(s.measurementItems).values([
      {
        tenantId: NORTE,
        measurementId: m!.id,
        contractItemId: f.itemId,
        description: 'Serviço mensal',
        reportedQuantity: accepted,
        acceptedQuantity: accepted,
      },
      {
        tenantId: NORTE,
        measurementId: m!.id,
        description: 'Item sem vínculo com o contrato',
        reportedQuantity: '1',
        acceptedQuantity: '1',
      },
    ]);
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
        decidedBy: OTHER,
        decisionOpinion: 'Atesto a execução',
      })
      .where(eq(s.contractMeasurements.id, m!.id));
    return m!;
  });
}

async function newInvoice(
  f: Fixture,
  extra: Partial<typeof s.invoices.$inferInsert> = {},
): Promise<typeof s.invoices.$inferSelect> {
  return norte(async (tx) => {
    const [row] = await tx
      .insert(s.invoices)
      .values({
        tenantId: NORTE,
        contractId: f.contractId,
        supplierId: f.supplierId,
        kind: 'nfse',
        number: `NF-${++seq}`,
        issuedOn: '2026-04-01',
        receivedOn: '2026-04-02',
        grossAmount: '300.00',
        createdBy: ACTOR,
        ...extra,
      })
      .returning();
    return row!;
  });
}

/** Leva a nota até "atestada" com o valor informado. */
async function attestInvoice(id: string, amount: string) {
  await norte(async (tx) => {
    await tx.update(s.invoices).set({ status: 'em_conferencia' }).where(eq(s.invoices.id, id));
    await tx.update(s.invoices).set({ status: 'aguardando_atesto' }).where(eq(s.invoices.id, id));
    await tx
      .update(s.invoices)
      .set({
        status: 'atestada',
        attestedAmount: amount,
        attestOpinion: 'Atesto o recebimento',
        attestedAt: new Date(),
        attestedBy: OTHER,
      })
      .where(eq(s.invoices.id, id));
  });
}

function liquidate(
  f: Fixture,
  invoiceId: string,
  commitmentId: string,
  gross: string,
  extra: Partial<typeof s.liquidations.$inferInsert> = {},
) {
  return norte((tx) =>
    tx
      .insert(s.liquidations)
      .values({
        tenantId: NORTE,
        contractId: f.contractId,
        invoiceId,
        commitmentId,
        documentNumber: `NL-${++seq}`,
        liquidatedOn: '2026-04-10',
        grossAmount: gross,
        createdBy: ACTOR,
        ...extra,
      })
      .returning()
      .then((r) => r[0]!),
  );
}

function pay(f: Fixture, liquidationId: string, net: string, withheld = '0') {
  return norte((tx) =>
    tx
      .insert(s.payments)
      .values({
        tenantId: NORTE,
        contractId: f.contractId,
        liquidationId,
        documentNumber: `OB-${++seq}`,
        paidOn: '2026-04-20',
        netAmount: net,
        withheldAmount: withheld,
        createdBy: ACTOR,
      })
      .returning()
      .then((r) => r[0]!),
  );
}

const balances = (contractId: string) =>
  norte(async (tx) => {
    const { rows } = await tx.execute<Record<string, string>>(
      sql`select * from contracts.contract_financial_balances where contract_id = ${contractId}`,
    );
    return rows[0]!;
  });

const commitmentBalance = (id: string) =>
  norte(async (tx) => {
    const { rows } = await tx.execute<Record<string, string>>(
      sql`select * from contracts.commitment_balances where commitment_id = ${id}`,
    );
    return rows[0]!;
  });

beforeAll(() => {
  app = createDatabase({ connectionString: inject('appUrl'), max: 1 });
  parallel = createDatabase({ connectionString: inject('appUrl'), max: 2 });
});

afterAll(async () => {
  await app.pool.end();
  await parallel.pool.end();
});

describe('financeiro (fase 06) no banco', () => {
  it('cada órgão recebe os tipos de retenção padrão, sem alíquota', async () => {
    const norteTypes = await norte((tx) => tx.select().from(s.withholdingTypes));
    const sulTypes = await sul((tx) => tx.select().from(s.withholdingTypes));
    expect(norteTypes.map((t) => t.code).sort()).toEqual([
      'cbs',
      'csll_pis_cofins',
      'ibs',
      'inss',
      'irrf',
      'iss',
      'outra',
    ]);
    expect(norteTypes.every((t) => t.tenantId === NORTE && t.isSystem)).toBe(true);
    expect(sulTypes.every((t) => t.tenantId === SUL)).toBe(true);
  });

  it('o atesto da medição congela quantidade aceita e preço; a valoração não pode ser forjada', async () => {
    const f = await newContract();
    const m = await attestedMeasurement(f, '3');
    const rows = await norte((tx) =>
      tx
        .select()
        .from(s.measurementValuations)
        .where(eq(s.measurementValuations.measurementId, m.id)),
    );
    // só o item ligado ao contrato é valorado
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      acceptedQuantity: '3.0000',
      unitPrice: '100.0000',
      amount: '300.00',
    });

    // o preço do item só muda por instrumento formalizado (fase 07); a valoração fica igual
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.contractItems)
            .set({ unitPrice: '150' })
            .where(eq(s.contractItems.id, f.itemId)),
        ),
      ),
    ).toMatch(/contract_items_ledger_locked/);
    const [after] = await norte((tx) =>
      tx
        .select()
        .from(s.measurementValuations)
        .where(eq(s.measurementValuations.measurementId, m.id)),
    );
    expect(after!.amount).toBe('300.00');

    // uma inserção direta não escolhe o valor e não duplica o item
    expect(
      await dbError(
        norte((tx) =>
          tx.insert(s.measurementValuations).values({
            tenantId: NORTE,
            contractId: f.contractId,
            measurementId: m.id,
            measurementItemId: rows[0]!.measurementItemId,
            contractItemId: f.itemId,
            acceptedQuantity: '100',
            unitPrice: '1',
            amount: '99999',
          }),
        ),
      ),
    ).toMatch(/measurement_valuations_item_key/);
    expect(
      await dbError(norte((tx) => tx.update(s.measurementValuations).set({ amount: '1' }))),
    ).toMatch(/somente de inserção|permission denied/);

    const {
      rows: [exec],
    } = await norte((tx) =>
      tx.execute<Record<string, string>>(
        sql`select * from contracts.contract_item_execution where contract_item_id = ${f.itemId}`,
      ),
    );
    expect(exec).toMatchObject({ executed_quantity: '3.0000', executed_amount: '300.00' });
  });

  it('empenho: fornecedor do contrato, exercício da emissão e alteração com motivo', async () => {
    const f = await newContract();
    const otherSupplier = await norte(async (tx) => {
      const rows = await tx.select().from(s.suppliers);
      return rows.find((r) => r.id !== f.supplierId)!.id;
    });
    expect(
      await dbError(
        norte((tx) =>
          tx.insert(s.commitments).values({
            tenantId: NORTE,
            contractId: f.contractId,
            organizationId: f.organizationId,
            supplierId: otherSupplier,
            number: 'X1',
            year: 2026,
            issuedOn: '2026-02-01',
            kind: 'ordinario',
          }),
        ),
      ),
    ).toMatch(/commitments_supplier/);
    expect(
      await dbError(
        norte((tx) =>
          tx.insert(s.commitments).values({
            tenantId: NORTE,
            contractId: f.contractId,
            organizationId: f.organizationId,
            supplierId: f.supplierId,
            number: 'X2',
            year: 2025,
            issuedOn: '2026-02-01',
            kind: 'ordinario',
          }),
        ),
      ),
    ).toMatch(/commitments_year_check/);
    expect(
      await dbError(
        norte((tx) =>
          tx.insert(s.commitments).values({
            tenantId: NORTE,
            contractId: f.contractId,
            organizationId: f.organizationId,
            supplierId: f.supplierId,
            number: 'X3',
            year: 2026,
            issuedOn: '2026-02-01',
            kind: 'ordinario',
            expenseNature: '339039',
          }),
        ),
      ),
    ).toMatch(/commitments_expense_nature_format/);

    const c = await newCommitment(f, '1000.00');
    expect(
      await dbError(
        norte((tx) =>
          tx.update(s.commitments).set({ fundingSource: '1501' }).where(eq(s.commitments.id, c.id)),
        ),
      ),
    ).toMatch(/commitments_reason_required/);
    await norte((tx) =>
      tx
        .update(s.commitments)
        .set({ fundingSource: '1501', statusReason: 'Fonte corrigida conforme a nota de empenho' })
        .where(eq(s.commitments.id, c.id)),
    );
    const history = await norte((tx) =>
      tx
        .select()
        .from(s.inspectionRecordHistory)
        .where(eq(s.inspectionRecordHistory.recordId, c.id)),
    );
    expect(history.map((h) => h.action).sort()).toEqual(['created', 'updated']);
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.commitments)
            .set({ supplierId: otherSupplier, statusReason: 'Troca indevida' })
            .where(eq(s.commitments.id, c.id)),
        ),
      ),
    ).toMatch(/commitments_supplier|commitments_identity_locked/);
  });

  it('movimentos: inicial primeiro, sinais, anulação limitada ao saldo, estorno exato e somente inserção', async () => {
    const f = await newContract();
    const bare = await norte(async (tx) => {
      const [c] = await tx
        .insert(s.commitments)
        .values({
          tenantId: NORTE,
          contractId: f.contractId,
          organizationId: f.organizationId,
          supplierId: f.supplierId,
          number: 'SEM-INICIAL',
          year: 2026,
          issuedOn: '2026-02-01',
          kind: 'estimativo',
        })
        .returning();
      return c!;
    });
    expect(await dbError(move(f, bare.id, 'reforco', '10.00'))).toMatch(
      /commitment_movements_initial_first/,
    );

    const c = await newCommitment(f, '1000.00');
    expect(await dbError(move(f, c.id, 'inicial', '5.00'))).toMatch(
      /commitment_movements_initial_key/,
    );
    expect(await dbError(move(f, c.id, 'reforco', '-5.00'))).toMatch(
      /commitment_movements_sign_check/,
    );
    expect(await dbError(move(f, c.id, 'reforco', '5.00', { justification: ' ' }))).toMatch(
      /commitment_movements_justification_check/,
    );

    const reinforcement = await move(f, c.id, 'reforco', '200.00');
    expect(await dbError(move(f, c.id, 'anulacao_parcial', '-1200.01'))).toMatch(
      /commitment_movements_balance/,
    );
    const annul = await move(f, c.id, 'anulacao_parcial', '-150.00');
    expect(
      await dbError(move(f, c.id, 'estorno', '100.00', { reversesMovementId: annul.id })),
    ).toMatch(/commitment_movements_reversal/);
    await move(f, c.id, 'estorno', '150.00', { reversesMovementId: annul.id });
    expect(
      await dbError(move(f, c.id, 'estorno', '150.00', { reversesMovementId: annul.id })),
    ).toMatch(/commitment_movements_reversal_key/);

    expect(await commitmentBalance(c.id)).toMatchObject({
      initial_amount: '1000.00',
      reinforcements: '200.00',
      annulments: '150.00',
      reversals: '150.00',
      committed_amount: '1200.00',
      available_amount: '1200.00',
    });

    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.commitmentMovements)
            .set({ amount: '1.00' })
            .where(eq(s.commitmentMovements.id, reinforcement.id)),
        ),
      ),
    ).toMatch(/somente de inserção|permission denied/);
    expect(
      await dbError(
        norte((tx) =>
          tx.delete(s.commitmentMovements).where(eq(s.commitmentMovements.id, reinforcement.id)),
        ),
      ),
    ).toMatch(/somente de inserção|permission denied/);

    // anulação total precisa zerar o saldo exatamente
    expect(await dbError(move(f, c.id, 'anulacao_total', '-100.00'))).toMatch(
      /commitment_movements_total_annulment/,
    );
    await move(f, c.id, 'anulacao_total', '-1200.00');
    expect(await commitmentBalance(c.id)).toMatchObject({
      committed_amount: '0.00',
      balance_status: 'anulado',
    });
  });

  it('duas anulações simultâneas no mesmo empenho: só uma passa', async () => {
    const f = await newContract();
    const c = await newCommitment(f, '100.00');
    const attempt = () =>
      withTenantContext(parallel.db, { tenantId: NORTE }, async (tx) => {
        await tx.insert(s.commitmentMovements).values({
          tenantId: NORTE,
          commitmentId: c.id,
          contractId: f.contractId,
          kind: 'anulacao_parcial',
          movedOn: '2026-03-01',
          amount: '-70.00',
          justification: 'Anulação concorrente',
          createdBy: ACTOR,
        });
        await tx.execute(sql`select pg_sleep(0.2)`);
      });
    const results = await Promise.allSettled([attempt(), attempt()]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await commitmentBalance(c.id)).toMatchObject({ committed_amount: '30.00' });
  });

  it('nota fiscal: fornecedor do contrato, chave, duplicidade e fluxo de situação', async () => {
    const f = await newContract();
    expect(await dbError(newInvoice(f, { kind: 'nfe', accessKey: '123' }))).toMatch(
      /invoices_access_key_format/,
    );
    expect(await dbError(newInvoice(f, { kind: 'recibo', accessKey: '1'.repeat(44) }))).toMatch(
      /invoices_access_key_format/,
    );
    const key = '3'.repeat(44);
    const first = await newInvoice(f, { kind: 'nfe', number: '1001', series: '1', accessKey: key });
    expect(first.netAmount).toBe('300.00');
    expect(await dbError(newInvoice(f, { kind: 'nfe', number: '1001', series: '1' }))).toMatch(
      /invoices_number_key/,
    );
    expect(
      await dbError(newInvoice(f, { kind: 'nfe', number: '1002', series: '1', accessKey: key })),
    ).toMatch(/invoices_access_key_key/);
    expect(
      await dbError(newInvoice(f, { discountAmount: '200', reportedWithholdingsAmount: '101' })),
    ).toMatch(/invoices_amounts_check/);

    // pular a conferência não é permitido; atestar exige manifestação
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.invoices)
            .set({ status: 'aguardando_atesto' })
            .where(eq(s.invoices.id, first.id)),
        ),
      ),
    ).toMatch(/invoices_transition/);
    await norte((tx) =>
      tx.update(s.invoices).set({ status: 'em_conferencia' }).where(eq(s.invoices.id, first.id)),
    );
    await norte((tx) =>
      tx.update(s.invoices).set({ status: 'aguardando_atesto' }).where(eq(s.invoices.id, first.id)),
    );
    expect(
      await dbError(
        norte((tx) =>
          tx.update(s.invoices).set({ status: 'atestada' }).where(eq(s.invoices.id, first.id)),
        ),
      ),
    ).toMatch(/invoices_attested_check/);
    // fora da conferência o valor não muda
    expect(
      await dbError(
        norte((tx) =>
          tx.update(s.invoices).set({ grossAmount: '310.00' }).where(eq(s.invoices.id, first.id)),
        ),
      ),
    ).toMatch(/invoices_locked/);

    // cancelada libera o número para nova nota
    await norte((tx) =>
      tx
        .update(s.invoices)
        .set({ status: 'rejeitada', statusReason: 'Série incorreta' })
        .where(eq(s.invoices.id, first.id)),
    );
    await newInvoice(f, { kind: 'nfe', number: '1001', series: '1', accessKey: key });

    const reviews = await norte((tx) =>
      tx
        .insert(s.invoiceReviews)
        .values({
          tenantId: NORTE,
          invoiceId: first.id,
          contractId: f.contractId,
          kind: 'inconsistencia',
          notes: 'Série divergente do talão',
          createdBy: ACTOR,
        })
        .returning(),
    );
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.invoiceReviews)
            .set({ notes: 'x' })
            .where(eq(s.invoiceReviews.id, reviews[0]!.id)),
        ),
      ),
    ).toMatch(/somente de inserção|permission denied/);
  });

  it('nota x medição: só atestada, sem alocar duas vezes o mesmo valor', async () => {
    const f = await newContract();
    const draft = await norte(async (tx) => {
      const [m] = await tx
        .insert(s.contractMeasurements)
        .values({
          tenantId: NORTE,
          contractId: f.contractId,
          periodStart: '2026-04-01',
          periodEnd: '2026-04-30',
        })
        .returning();
      return m!;
    });
    const measurement = await attestedMeasurement(f, '3'); // R$ 300,00
    const a = await newInvoice(f, { grossAmount: '200.00' });
    const b = await newInvoice(f, { grossAmount: '200.00' });
    const link = (invoiceId: string, measurementId: string, amount: string) =>
      norte((tx) =>
        tx.insert(s.invoiceMeasurements).values({
          tenantId: NORTE,
          invoiceId,
          measurementId,
          contractId: f.contractId,
          amount,
        }),
      );
    expect(await dbError(link(a.id, draft.id, '10.00'))).toMatch(/invoice_measurements_attested/);
    expect(await dbError(link(a.id, measurement.id, '200.01'))).toMatch(
      /invoice_measurements_invoice_limit/,
    );
    await link(a.id, measurement.id, '200.00');
    expect(await dbError(link(b.id, measurement.id, '100.01'))).toMatch(
      /invoice_measurements_measurement_limit/,
    );
    await link(b.id, measurement.id, '100.00');

    // a nota com medição é atestada pela soma alocada
    await norte(async (tx) => {
      await tx.update(s.invoices).set({ status: 'em_conferencia' }).where(eq(s.invoices.id, a.id));
      await tx
        .update(s.invoices)
        .set({ status: 'aguardando_atesto' })
        .where(eq(s.invoices.id, a.id));
    });
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.invoices)
            .set({
              status: 'atestada',
              attestedAmount: '150.00',
              attestOpinion: 'Atesto',
              attestedAt: new Date(),
              attestedBy: OTHER,
            })
            .where(eq(s.invoices.id, a.id)),
        ),
      ),
    ).toMatch(/invoices_attested_allocation/);
    await norte((tx) =>
      tx
        .update(s.invoices)
        .set({
          status: 'atestada',
          attestedAmount: '200.00',
          attestOpinion: 'Atesto',
          attestedAt: new Date(),
          attestedBy: OTHER,
        })
        .where(eq(s.invoices.id, a.id)),
    );
    // depois do atesto os vínculos não mudam
    expect(
      await dbError(
        norte((tx) =>
          tx.delete(s.invoiceMeasurements).where(eq(s.invoiceMeasurements.invoiceId, a.id)),
        ),
      ),
    ).toMatch(/invoice_measurements_parent_locked/);
  });

  it('liquidação dentro do empenho e da nota; estorno devolve o saldo; pagamento dentro da liquidação', async () => {
    const f = await newContract();
    const c = await newCommitment(f, '500.00');
    const inv = await newInvoice(f, { grossAmount: '400.00' });
    expect(await dbError(liquidate(f, inv.id, c.id, '100.00'))).toMatch(
      /liquidations_invoice_attested/,
    );
    await attestInvoice(inv.id, '400.00');
    expect(await dbError(liquidate(f, inv.id, c.id, '400.01'))).toMatch(
      /liquidations_invoice_balance/,
    );
    const l1 = await liquidate(f, inv.id, c.id, '250.00', { deductionsAmount: '10.00' });
    // o empenho não pode ser anulado abaixo do liquidado
    expect(await dbError(move(f, c.id, 'anulacao_parcial', '-250.01'))).toMatch(
      /commitment_movements_balance/,
    );
    // outra nota não liquida além do saldo do empenho
    const inv2 = await newInvoice(f, { grossAmount: '400.00' });
    await attestInvoice(inv2.id, '400.00');
    expect(await dbError(liquidate(f, inv2.id, c.id, '250.01'))).toMatch(
      /liquidations_commitment_balance/,
    );

    // retenções e pagamentos
    const [iss] = await norte((tx) =>
      tx.select().from(s.withholdingTypes).where(eq(s.withholdingTypes.code, 'iss')),
    );
    await norte((tx) =>
      tx.insert(s.withholdings).values({
        tenantId: NORTE,
        contractId: f.contractId,
        liquidationId: l1.id,
        withholdingTypeId: iss!.id,
        baseAmount: '250.00',
        rate: '5',
        amount: '12.50',
        withheldOn: '2026-04-10',
        createdBy: ACTOR,
      }),
    );
    expect(await dbError(pay(f, l1.id, '200.00', '12.51'))).toMatch(/payments_withheld_limit/);
    expect(await dbError(pay(f, l1.id, '227.51', '12.50'))).toMatch(/payments_liquidation_balance/);
    const p1 = await pay(f, l1.id, '100.00', '12.50');
    expect(p1.grossAmount).toBe('112.50');

    // liquidação com pagamento não é estornada
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.liquidations)
            .set({
              status: 'estornada',
              statusReason: 'Erro',
              reversedAt: new Date(),
              reversedBy: ACTOR,
            })
            .where(eq(s.liquidations.id, l1.id)),
        ),
      ),
    ).toMatch(/liquidations_has_payment/);

    let b = await balances(f.contractId);
    expect(b).toMatchObject({
      committed_amount: '500.00',
      liquidated_amount: '250.00',
      deductions_amount: '10.00',
      withheld_amount: '12.50',
      paid_amount: '112.50',
      commitment_balance: '250.00',
      to_pay_amount: '127.50',
      attested_amount: '800.00',
      to_liquidate_amount: '550.00',
      to_commit_amount: '700.00',
      contract_balance: '400.00',
    });

    // estorno do pagamento e da liquidação devolve os saldos
    await norte((tx) =>
      tx
        .update(s.payments)
        .set({
          status: 'estornado',
          statusReason: 'OB cancelada',
          reversedAt: new Date(),
          reversedBy: ACTOR,
        })
        .where(eq(s.payments.id, p1.id)),
    );
    await norte((tx) =>
      tx
        .update(s.liquidations)
        .set({
          status: 'estornada',
          statusReason: 'Liquidação refeita',
          reversedAt: new Date(),
          reversedBy: ACTOR,
        })
        .where(eq(s.liquidations.id, l1.id)),
    );
    expect(await dbError(pay(f, l1.id, '1.00'))).toMatch(/payments_liquidation_registered/);
    b = await balances(f.contractId);
    expect(b).toMatchObject({
      liquidated_amount: '0.00',
      paid_amount: '0.00',
      commitment_balance: '500.00',
    });
    // o valor da liquidação estornada não muda
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.liquidations)
            .set({ grossAmount: '1.00' })
            .where(eq(s.liquidations.id, l1.id)),
        ),
      ),
    ).toMatch(/liquidations_locked/);

    const {
      rows: [ib],
    } = await norte((tx) =>
      tx.execute<Record<string, string>>(
        sql`select * from contracts.invoice_balances where invoice_id = ${inv.id}`,
      ),
    );
    expect(ib).toMatchObject({ liquidable_amount: '400.00', financial_status: 'sem_liquidacao' });
  });

  it('glosa: numerada, decidida com responsável, reduz o liquidável e não passa por cima de liquidação', async () => {
    const f = await newContract();
    const c = await newCommitment(f, '1000.00');
    const inv = await newInvoice(f, { grossAmount: '300.00' });
    await attestInvoice(inv.id, '300.00');
    const [g] = await norte((tx) =>
      tx
        .insert(s.glosas)
        .values({
          tenantId: NORTE,
          contractId: f.contractId,
          invoiceId: inv.id,
          reason: 'Posto descoberto por dois dias',
          amount: '50.00',
          createdBy: ACTOR,
        })
        .returning(),
    );
    expect(g!.number).toBe(1);
    expect(g!.effectiveAmount).toBe('0.00');
    expect(
      await dbError(
        norte((tx) =>
          tx.update(s.glosas).set({ status: 'efetivada' }).where(eq(s.glosas.id, g!.id)),
        ),
      ),
    ).toMatch(/glosas_transition/);
    await norte((tx) =>
      tx
        .update(s.glosas)
        .set({
          status: 'em_analise',
          analyzedAt: new Date(),
          analyzedBy: OTHER,
          analysisNotes: 'Procede',
        })
        .where(eq(s.glosas.id, g!.id)),
    );
    expect(
      await dbError(
        norte((tx) =>
          tx.update(s.glosas).set({ status: 'efetivada' }).where(eq(s.glosas.id, g!.id)),
        ),
      ),
    ).toMatch(/glosas_decided_check/);
    await norte((tx) =>
      tx
        .update(s.glosas)
        .set({
          status: 'efetivada',
          decidedAt: new Date(),
          decidedBy: OTHER,
          decisionNotes: 'Glosa mantida',
        })
        .where(eq(s.glosas.id, g!.id)),
    );
    // o liquidável cai para 250
    expect(await dbError(liquidate(f, inv.id, c.id, '250.01'))).toMatch(
      /liquidations_invoice_balance/,
    );
    await liquidate(f, inv.id, c.id, '250.00');

    // reverter a glosa é permitido (aumenta o liquidável); uma segunda glosa efetivada não
    await norte((tx) =>
      tx
        .update(s.glosas)
        .set({
          status: 'revertida',
          reversalAmount: '20.00',
          reversalReason: 'Um dos dias foi coberto',
          reversedAt: new Date(),
          reversedBy: OTHER,
        })
        .where(eq(s.glosas.id, g!.id)),
    );
    const [g2] = await norte((tx) =>
      tx
        .insert(s.glosas)
        .values({
          tenantId: NORTE,
          contractId: f.contractId,
          invoiceId: inv.id,
          reason: 'Uniformes incompletos',
          amount: '40.00',
          createdBy: ACTOR,
        })
        .returning(),
    );
    expect(g2!.number).toBe(2);
    await norte((tx) =>
      tx
        .update(s.glosas)
        .set({ status: 'em_analise', analyzedAt: new Date(), analyzedBy: OTHER })
        .where(eq(s.glosas.id, g2!.id)),
    );
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.glosas)
            .set({
              status: 'efetivada',
              decidedAt: new Date(),
              decidedBy: OTHER,
              decisionNotes: 'Procede',
            })
            .where(eq(s.glosas.id, g2!.id)),
        ),
      ),
    ).toMatch(/glosas_invoice_liquidated/);

    const b = await balances(f.contractId);
    expect(b).toMatchObject({
      attested_amount: '300.00',
      glosa_amount: '30.00',
      liquidated_amount: '250.00',
      to_liquidate_amount: '20.00',
      contract_balance: '930.00',
    });
  });

  it('isolamento: o outro órgão não vê nem grava no financeiro daqui', async () => {
    const f = await newContract();
    const c = await newCommitment(f, '10.00');
    const seen = await sul((tx) =>
      tx.select().from(s.commitments).where(eq(s.commitments.id, c.id)),
    );
    expect(seen).toHaveLength(0);
    const balancesSul = await sul((tx) =>
      tx.execute(
        sql`select * from contracts.contract_financial_balances where contract_id = ${f.contractId}`,
      ),
    );
    expect(balancesSul.rows).toHaveLength(0);
    expect(
      await dbError(
        sul((tx) =>
          tx.insert(s.commitmentMovements).values({
            tenantId: NORTE,
            commitmentId: c.id,
            contractId: f.contractId,
            kind: 'reforco',
            movedOn: '2026-03-01',
            amount: '1.00',
            justification: 'Tentativa de outro órgão',
          }),
        ),
      ),
    ).toMatch(/row-level security|violates|commitment_movements_initial_first/);
  });

  it('permissões do financeiro nos perfis padrão', async () => {
    const rows = await norte((tx) =>
      tx
        .select({ role: s.roles.code, permission: s.permissions.code })
        .from(s.rolePermissions)
        .innerJoin(s.roles, eq(s.roles.id, s.rolePermissions.roleId))
        .innerJoin(s.permissions, eq(s.permissions.id, s.rolePermissions.permissionId))
        .where(and(eq(s.permissions.moduleCode, 'contracts.finance'), eq(s.roles.isSystem, true))),
    );
    const of = (role: string) =>
      rows
        .filter((r) => r.role === role)
        .map((r) => r.permission)
        .sort();
    expect(of('finance')).toContain('contracts:settlement:create');
    expect(of('finance')).not.toContain('contracts:invoice:attest');
    expect(of('technical_inspector')).toEqual([
      'contracts:finance:read',
      'contracts:glosa:propose',
      'contracts:invoice:attest',
    ]);
    expect(of('contract_manager')).toContain('contracts:glosa:decide');
    expect(of('viewer')).toEqual(['contracts:finance:read']);
  });
});
