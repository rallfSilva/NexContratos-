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

/** Fase 08: atas de registro de preços no banco (livros, saldos, travas e isolamento). */
const tenants = inject('tenants');
const NORTE = tenants.find((t) => t.slug === 'exemplo-norte')!.id;
const SUL = tenants.find((t) => t.slug === 'exemplo-sul')!.id;
const ACTOR = uuidv7();

let app: { db: Database; pool: pg.Pool };
let parallel: { db: Database; pool: pg.Pool };

const norte = <T>(work: (tx: Transaction) => Promise<T>, db?: Database) =>
  withTenantContext(db ?? app.db, { tenantId: NORTE, userId: ACTOR }, work);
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

let seq = 0;

interface Ata {
  id: string;
  organizationId: string;
  itemId: string;
  managerPartyId: string;
  participantPartyId: string;
}

/** Órgão externo fictício com CNPJ de 14 dígitos único por chamada. */
async function agency(tx: Transaction, name: string) {
  seq += 1;
  const [row] = await tx
    .insert(s.externalAgencies)
    .values({
      tenantId: NORTE,
      name: `[FICTÍCIO] ${name} ${seq}`,
      cnpj: String(90000000000000 + seq * 7919).padStart(14, '0'),
      sphere: 'municipal',
      uf: 'RR',
      createdBy: ACTOR,
    })
    .returning();
  return row!;
}

/**
 * Ata gerenciada pelo órgão, em rascunho: um item de 100 unidades a R$ 10,00, distribuído 60 ao
 * gerenciador e 40 a um participante externo. `activate` coloca em vigor.
 */
async function draftAta(opts: { allocate?: boolean } = {}): Promise<Ata> {
  seq += 1;
  return norte(async (tx) => {
    const [org] = await tx.select().from(s.organizations).limit(1);
    const [supplier] = await tx.select().from(s.suppliers).limit(1);
    const [pr] = await tx
      .insert(s.priceRegistrations)
      .values({
        tenantId: NORTE,
        number: `ARP-${seq}`,
        year: 2026,
        role: 'gerenciador',
        organizationId: org!.id,
        object: '[FICTÍCIO] material de expediente',
        startsOn: '2026-01-10',
        endsOn: '2027-01-09',
        createdBy: ACTOR,
      })
      .returning();
    const [regSupplier] = await tx
      .insert(s.priceRegistrationSuppliers)
      .values({
        tenantId: NORTE,
        priceRegistrationId: pr!.id,
        supplierId: supplier!.id,
        createdBy: ACTOR,
      })
      .returning();
    const [item] = await tx
      .insert(s.priceRegistrationItems)
      .values({
        tenantId: NORTE,
        priceRegistrationId: pr!.id,
        number: 1,
        description: 'Resma de papel A4',
        unit: 'resma',
        registrationSupplierId: regSupplier!.id,
        registeredQuantity: '100',
        unitPrice: '10',
        createdBy: ACTOR,
      })
      .returning();
    const [manager] = await tx
      .insert(s.priceRegistrationParties)
      .values({
        tenantId: NORTE,
        priceRegistrationId: pr!.id,
        kind: 'gerenciador',
        organizationId: org!.id,
        createdBy: ACTOR,
      })
      .returning();
    const ext = await agency(tx, 'Secretaria participante');
    const [participant] = await tx
      .insert(s.priceRegistrationParties)
      .values({
        tenantId: NORTE,
        priceRegistrationId: pr!.id,
        kind: 'participante',
        externalAgencyId: ext.id,
        createdBy: ACTOR,
      })
      .returning();
    if (opts.allocate !== false) {
      await tx.insert(s.priceRegistrationItemAllocations).values([
        {
          tenantId: NORTE,
          priceRegistrationId: pr!.id,
          itemId: item!.id,
          partyId: manager!.id,
          quantity: '60',
        },
        {
          tenantId: NORTE,
          priceRegistrationId: pr!.id,
          itemId: item!.id,
          partyId: participant!.id,
          quantity: '40',
        },
      ]);
    }
    return {
      id: pr!.id,
      organizationId: org!.id,
      itemId: item!.id,
      managerPartyId: manager!.id,
      participantPartyId: participant!.id,
    };
  });
}

const activate = (ata: Ata) =>
  norte((tx) =>
    tx
      .update(s.priceRegistrations)
      .set({ status: 'vigente', updatedBy: ACTOR })
      .where(eq(s.priceRegistrations.id, ata.id)),
  );

async function activeAta(): Promise<Ata> {
  const ata = await draftAta();
  await activate(ata);
  return ata;
}

async function partyBalance(ata: Ata, partyId: string) {
  const { rows } = await norte((tx) =>
    tx.execute<{ distributed: string; reserved: string; consumed: string; available: string }>(
      sql`select distributed::text, reserved::text, consumed::text, available::text
          from contracts.price_registration_party_balances
          where item_id = ${ata.itemId} and party_id = ${partyId}`,
    ),
  );
  return rows[0]!;
}

async function itemBalance(ata: Ata) {
  const { rows } = await norte((tx) =>
    tx.execute<{
      distributed: string;
      accession_used: string;
      consumed: string;
      available: string;
    }>(
      sql`select distributed::text, accession_used::text, consumed::text, available::text
          from contracts.price_registration_item_balances where item_id = ${ata.itemId}`,
    ),
  );
  return rows[0]!;
}

/** Adesão de um órgão não participante, já com a parte criada. */
async function accession(ata: Ata) {
  return norte(async (tx) => {
    const ext = await agency(tx, 'Prefeitura aderente');
    const [party] = await tx
      .insert(s.priceRegistrationParties)
      .values({
        tenantId: NORTE,
        priceRegistrationId: ata.id,
        kind: 'nao_participante',
        externalAgencyId: ext.id,
        createdBy: ACTOR,
      })
      .returning();
    const [request] = await tx
      .insert(s.priceRegistrationRequests)
      .values({
        tenantId: NORTE,
        priceRegistrationId: ata.id,
        track: 'adesao_recebida',
        number: 0,
        year: 2026,
        partyId: party!.id,
        description: 'Pedido de adesão da prefeitura vizinha',
        justification: 'Vantagem demonstrada pela pesquisa de preços',
        requestedOn: '2026-03-01',
        createdBy: ACTOR,
      })
      .returning();
    return { partyId: party!.id, requestId: request!.id };
  });
}

function quantityEntry(
  ata: Ata,
  values: Partial<typeof s.priceRegistrationQuantityEntries.$inferInsert> & {
    partyId: string;
    kind: string;
    quantity: string;
  },
) {
  return {
    tenantId: NORTE,
    priceRegistrationId: ata.id,
    itemId: ata.itemId,
    effectiveOn: '2026-03-10',
    createdBy: ACTOR,
    ...values,
  };
}

/** Contrato decorrente em rascunho, com um item ligado ao item da ata. */
async function derivedContract(ata: Ata, quantity: string, requestId?: string) {
  seq += 1;
  return norte(async (tx) => {
    const [supplier] = await tx.select().from(s.suppliers).limit(1);
    const [category] = await tx
      .select()
      .from(s.contractCategories)
      .where(eq(s.contractCategories.code, 'servico_continuo'));
    const id = uuidv7();
    await tx.insert(s.contractRecords).values({
      id,
      tenantId: NORTE,
      organizationId: ata.organizationId,
      supplierId: supplier!.id,
      number: `ARP-C-${seq}/2026`,
      object: '[FICTÍCIO] contrato decorrente da ata',
      year: 2026,
      categoryId: category!.id,
      procurementOrigin: 'licitacao',
      startsOn: '2026-03-15',
      endsOn: '2026-12-31',
      globalValue: (Number(quantity) * 10).toFixed(2),
      priceRegistrationId: ata.id,
      priceRegistrationRequestId: requestId,
    });
    await tx.insert(s.contractItems).values({
      tenantId: NORTE,
      contractId: id,
      position: 1,
      description: 'Resma de papel A4',
      unit: 'resma',
      quantity,
      unitPrice: '10',
      priceRegistrationItemId: ata.itemId,
    });
    return id;
  });
}

const setContractStatus = (id: string, status: string) =>
  norte((tx) =>
    tx
      .update(s.contractRecords)
      .set(status === 'active' ? { status, approvedAt: new Date() } : { status })
      .where(eq(s.contractRecords.id, id)),
  );

beforeAll(() => {
  app = createDatabase({ connectionString: inject('appUrl'), max: 2 });
  parallel = createDatabase({ connectionString: inject('appUrl'), max: 2 });
});

afterAll(async () => {
  await app?.pool.end();
  await parallel?.pool.end();
});

describe('atas de registro de preços', () => {
  it('a ata nasce em rascunho e só entra em vigor com item, gerenciador e distribuição completa', async () => {
    expect(
      await dbError(
        norte(async (tx) => {
          const [org] = await tx.select().from(s.organizations).limit(1);
          await tx.insert(s.priceRegistrations).values({
            tenantId: NORTE,
            number: 'ARP-X',
            year: 2026,
            role: 'gerenciador',
            organizationId: org!.id,
            object: '[FICTÍCIO] ata direta',
            startsOn: '2026-01-01',
            endsOn: '2026-12-31',
            status: 'vigente',
          });
        }),
      ),
    ).toMatch(/price_registrations_transition/);

    const ata = await draftAta({ allocate: false });
    expect(await dbError(activate(ata))).toMatch(/distribuição.*difere/);
    await norte((tx) =>
      tx.insert(s.priceRegistrationItemAllocations).values({
        tenantId: NORTE,
        priceRegistrationId: ata.id,
        itemId: ata.itemId,
        partyId: ata.managerPartyId,
        quantity: '100',
      }),
    );
    await activate(ata);
    const [pr] = await norte((tx) =>
      tx.select().from(s.priceRegistrations).where(eq(s.priceRegistrations.id, ata.id)),
    );
    expect(pr!.status).toBe('vigente');
    expect(pr!.activatedAt).not.toBeNull();
  });

  it('a entrada em vigor abre os livros de vigência, preço e quantidade', async () => {
    const ata = await activeAta();
    const [terms, prices, quantities] = await norte((tx) =>
      Promise.all([
        tx
          .select()
          .from(s.priceRegistrationTermEntries)
          .where(eq(s.priceRegistrationTermEntries.priceRegistrationId, ata.id)),
        tx
          .select()
          .from(s.priceRegistrationPriceEntries)
          .where(eq(s.priceRegistrationPriceEntries.priceRegistrationId, ata.id)),
        tx
          .select()
          .from(s.priceRegistrationQuantityEntries)
          .where(eq(s.priceRegistrationQuantityEntries.priceRegistrationId, ata.id)),
      ]),
    );
    expect(terms.map((t) => [t.kind, t.endsOn])).toEqual([['original', '2027-01-09']]);
    expect(prices.map((p) => [p.kind, p.unitPrice])).toEqual([['original', '10.0000']]);
    expect(quantities.map((q) => [q.kind, q.quantity]).sort()).toEqual([
      ['registro', '40.0000'],
      ['registro', '60.0000'],
    ]);
    const item = await itemBalance(ata);
    expect(Number(item.distributed)).toBe(100);
    expect(Number(item.available)).toBe(100);
    expect(Number((await partyBalance(ata, ata.participantPartyId)).available)).toBe(40);
  });

  it('depois da entrada em vigor, itens, quantidade registrada e distribuição ficam travados', async () => {
    const ata = await activeAta();
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.priceRegistrationItems)
            .set({ registeredQuantity: '150' })
            .where(eq(s.priceRegistrationItems.id, ata.itemId)),
        ),
      ),
    ).toMatch(/price_registration_items_locked/);
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.priceRegistrationItems)
            .set({ unitPrice: '9' })
            .where(eq(s.priceRegistrationItems.id, ata.itemId)),
        ),
      ),
    ).toMatch(/price_registration_items_locked/);
    expect(
      await dbError(
        norte((tx) =>
          tx.delete(s.priceRegistrationItems).where(eq(s.priceRegistrationItems.id, ata.itemId)),
        ),
      ),
    ).toMatch(/price_registration_items_locked|permission denied/);
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.priceRegistrationItemAllocations)
            .set({ quantity: '70' })
            .where(
              and(
                eq(s.priceRegistrationItemAllocations.itemId, ata.itemId),
                eq(s.priceRegistrationItemAllocations.partyId, ata.managerPartyId),
              ),
            ),
        ),
      ),
    ).toMatch(/price_registration_item_allocations_locked/);
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.priceRegistrations)
            .set({ endsOn: '2027-06-30' })
            .where(eq(s.priceRegistrations.id, ata.id)),
        ),
      ),
    ).toMatch(/price_registrations_term_locked/);
    // a descrição do item continua editável
    await norte((tx) =>
      tx
        .update(s.priceRegistrationItems)
        .set({ description: 'Resma de papel A4, 75 g/m²' })
        .where(eq(s.priceRegistrationItems.id, ata.itemId)),
    );
  });

  it('o saldo de uma parte nunca fica negativo', async () => {
    const ata = await activeAta();
    expect(
      await dbError(
        norte((tx) =>
          tx.insert(s.priceRegistrationQuantityEntries).values(
            quantityEntry(ata, {
              partyId: ata.participantPartyId,
              kind: 'cancelamento',
              quantity: '41',
              reason: 'Cancelamento do item para o participante',
            }),
          ),
        ),
      ),
    ).toMatch(/price_registration_quantity_entries_balance/);
    await norte((tx) =>
      tx.insert(s.priceRegistrationQuantityEntries).values(
        quantityEntry(ata, {
          partyId: ata.participantPartyId,
          kind: 'cancelamento',
          quantity: '40',
          reason: 'Cancelamento do item para o participante',
        }),
      ),
    );
    expect(Number((await partyBalance(ata, ata.participantPartyId)).available)).toBe(0);
    // reserva é só de não participante; registro só na entrada em vigor
    expect(
      await dbError(
        norte(async (tx) => {
          const { requestId } = await accession(ata);
          await tx.insert(s.priceRegistrationQuantityEntries).values(
            quantityEntry(ata, {
              partyId: ata.managerPartyId,
              kind: 'reserva',
              quantity: '5',
              requestId,
            }),
          );
        }),
      ),
    ).toMatch(/price_registration_quantity_entries_party/);
    expect(
      await dbError(
        norte((tx) =>
          tx
            .insert(s.priceRegistrationQuantityEntries)
            .values(
              quantityEntry(ata, { partyId: ata.managerPartyId, kind: 'registro', quantity: '5' }),
            ),
        ),
      ),
    ).toMatch(/price_registration_quantity_entries_registro/);
  });

  it('dois lançamentos simultâneos no último saldo: um entra, o outro é recusado', async () => {
    const ata = await activeAta();
    const cancel = (db: Database) =>
      norte(async (tx) => {
        await tx.insert(s.priceRegistrationQuantityEntries).values(
          quantityEntry(ata, {
            partyId: ata.participantPartyId,
            kind: 'cancelamento',
            quantity: '30',
            reason: 'Cancelamento parcial',
          }),
        );
        await tx.execute(sql`select pg_sleep(0.2)`);
      }, db);
    const results = await Promise.allSettled([cancel(app.db), cancel(parallel.db)]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(Number((await partyBalance(ata, ata.participantPartyId)).available)).toBe(10);
  });

  it('adesão reserva, libera e conta no uso das adesões do item', async () => {
    const ata = await activeAta();
    const adh = await accession(ata);
    await norte((tx) =>
      tx.insert(s.priceRegistrationQuantityEntries).values(
        quantityEntry(ata, {
          partyId: adh.partyId,
          kind: 'reserva',
          quantity: '50',
          requestId: adh.requestId,
        }),
      ),
    );
    expect(Number((await partyBalance(ata, adh.partyId)).available)).toBe(50);
    expect(Number((await itemBalance(ata)).accession_used)).toBe(50);
    await norte((tx) =>
      tx.insert(s.priceRegistrationQuantityEntries).values(
        quantityEntry(ata, {
          partyId: adh.partyId,
          kind: 'liberacao',
          quantity: '20',
          requestId: adh.requestId,
          reason: 'Adesão autorizada parcialmente',
        }),
      ),
    );
    expect(Number((await partyBalance(ata, adh.partyId)).available)).toBe(30);
    expect(
      await dbError(
        norte((tx) =>
          tx.insert(s.priceRegistrationQuantityEntries).values(
            quantityEntry(ata, {
              partyId: adh.partyId,
              kind: 'liberacao',
              quantity: '31',
              requestId: adh.requestId,
            }),
          ),
        ),
      ),
    ).toMatch(/price_registration_quantity_entries_balance/);
  });

  it('os livros são somente de inserção', async () => {
    const ata = await activeAta();
    for (const [table, column] of [
      ['price_registration_quantity_entries', 'quantity'],
      ['price_registration_price_entries', 'unit_price'],
      ['price_registration_term_entries', 'ends_on'],
    ] as const) {
      expect(
        await dbError(
          norte((tx) =>
            tx.execute(
              sql`update contracts.${sql.raw(table)} set ${sql.raw(column)} = ${sql.raw(
                column === 'ends_on' ? `'2030-01-01'` : '1',
              )} where price_registration_id = ${ata.id}`,
            ),
          ),
        ),
      ).toMatch(/permission denied|imutável|forbid|não pode/i);
      expect(
        await dbError(
          norte((tx) =>
            tx.execute(
              sql`delete from contracts.${sql.raw(table)} where price_registration_id = ${ata.id}`,
            ),
          ),
        ),
      ).toMatch(/permission denied|imutável|forbid|não pode/i);
    }
    // a ata também não é apagada (sai por situação)
    expect(
      await dbError(
        norte((tx) => tx.delete(s.priceRegistrations).where(eq(s.priceRegistrations.id, ata.id))),
      ),
    ).toMatch(/permission denied/);
  });

  it('o preço vale por data; a revisão muda o preço vigente do item a partir dela', async () => {
    const ata = await activeAta();
    const { requestId } = await norte(async (tx) => {
      const [req] = await tx
        .insert(s.priceRegistrationRequests)
        .values({
          tenantId: NORTE,
          priceRegistrationId: ata.id,
          track: 'revisao_preco',
          number: 0,
          year: 2026,
          description: 'Revisão do preço do papel',
          justification: 'Fato superveniente que elevou o custo do insumo',
          requestedOn: '2026-05-01',
          createdBy: ACTOR,
        })
        .returning();
      return { requestId: req!.id };
    });
    expect(
      await dbError(
        norte((tx) =>
          tx.insert(s.priceRegistrationPriceEntries).values({
            tenantId: NORTE,
            priceRegistrationId: ata.id,
            itemId: ata.itemId,
            kind: 'original',
            unitPrice: '11',
            effectiveOn: '2026-01-10',
          }),
        ),
      ),
    ).toMatch(/price_registration_price_entries_original/);
    await norte((tx) =>
      tx.insert(s.priceRegistrationPriceEntries).values({
        tenantId: NORTE,
        priceRegistrationId: ata.id,
        itemId: ata.itemId,
        kind: 'revisao',
        unitPrice: '12',
        effectiveOn: '2026-06-01',
        requestId,
        createdBy: ACTOR,
      }),
    );
    const price = async (on: string) => {
      const { rows } = await norte((tx) =>
        tx.execute<{ p: string }>(
          sql`select contracts.pr_item_price_on(${NORTE}::uuid, ${ata.itemId}::uuid, ${on}::date)::text as p`,
        ),
      );
      return Number(rows[0]!.p);
    };
    expect(await price('2026-03-01')).toBe(10);
    expect(await price('2026-06-01')).toBe(12);
    const [item] = await norte((tx) =>
      tx.select().from(s.priceRegistrationItems).where(eq(s.priceRegistrationItems.id, ata.itemId)),
    );
    expect(item!.unitPrice).toBe('12.0000');
    // o pedido de revisão recebe número sequencial
    const [req] = await norte((tx) =>
      tx
        .select()
        .from(s.priceRegistrationRequests)
        .where(eq(s.priceRegistrationRequests.id, requestId)),
    );
    expect(req!.number).toBe(1);
  });

  it('prorrogação estende a vigência por até igual período (art. 84)', async () => {
    const ata = await activeAta();
    const extend = (endsOn: string, justification: string | null = 'Preço segue vantajoso') =>
      norte((tx) =>
        tx.insert(s.priceRegistrationTermEntries).values({
          tenantId: NORTE,
          priceRegistrationId: ata.id,
          kind: 'prorrogacao',
          endsOn,
          effectiveOn: '2026-12-01',
          justification,
          createdBy: ACTOR,
        }),
      );
    expect(await dbError(extend('2027-01-09'))).toMatch(/price_registration_term_entries_extend/);
    expect(await dbError(extend('2028-01-10'))).toMatch(/price_registration_term_entries_limit/);
    await extend('2028-01-09');
    const [pr] = await norte((tx) =>
      tx.select().from(s.priceRegistrations).where(eq(s.priceRegistrations.id, ata.id)),
    );
    expect(pr!.endsOn).toBe('2028-01-09');
  });

  it('a aprovação do contrato decorrente consome o saldo; o cancelamento estorna', async () => {
    const ata = await activeAta();
    const contractId = await derivedContract(ata, '25');
    // em rascunho o contrato não consome
    expect(Number((await partyBalance(ata, ata.managerPartyId)).consumed)).toBe(0);
    await setContractStatus(contractId, 'active');
    let manager = await partyBalance(ata, ata.managerPartyId);
    expect(Number(manager.consumed)).toBe(25);
    expect(Number(manager.available)).toBe(35);
    // o vínculo do item com a ata não muda depois da aprovação
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.contractItems)
            .set({ priceRegistrationItemId: null })
            .where(eq(s.contractItems.contractId, contractId)),
        ),
      ),
    ).toMatch(/contract_items_price_registration_locked|contracts_price_registration/);
    await setContractStatus(contractId, 'cancelled');
    manager = await partyBalance(ata, ata.managerPartyId);
    expect(Number(manager.consumed)).toBe(0);
    expect(Number(manager.available)).toBe(60);

    // contrato acima do saldo da parte não é aprovado
    const big = await derivedContract(ata, '61');
    expect(await dbError(setContractStatus(big, 'active'))).toMatch(
      /price_registration_quantity_entries_balance/,
    );
  });

  it('contrato de adesão consome a reserva do aderente e marca a adesão como contratada', async () => {
    const ata = await activeAta();
    const adh = await accession(ata);
    await norte(async (tx) => {
      await tx.insert(s.priceRegistrationQuantityEntries).values(
        quantityEntry(ata, {
          partyId: adh.partyId,
          kind: 'reserva',
          quantity: '20',
          requestId: adh.requestId,
        }),
      );
      await tx
        .update(s.priceRegistrationRequests)
        .set({
          status: 'autorizada',
          decision: 'autorizado',
          authorizedOn: '2026-03-05',
          decidedBy: ACTOR,
          decidedAt: new Date(),
        })
        .where(eq(s.priceRegistrationRequests.id, adh.requestId));
    });
    const contractId = await derivedContract(ata, '20', adh.requestId);
    await setContractStatus(contractId, 'active');
    const b = await partyBalance(ata, adh.partyId);
    expect(Number(b.consumed)).toBe(20);
    expect(Number(b.available)).toBe(0);
    expect(Number((await partyBalance(ata, ata.managerPartyId)).consumed)).toBe(0);
    const [req] = await norte((tx) =>
      tx
        .select()
        .from(s.priceRegistrationRequests)
        .where(eq(s.priceRegistrationRequests.id, adh.requestId)),
    );
    expect(req!.status).toBe('contratada');
  });

  it('registros ligados precisam ser da mesma ata', async () => {
    const a = await draftAta();
    const b = await draftAta();
    expect(
      await dbError(
        norte((tx) =>
          tx.insert(s.priceRegistrationItemAllocations).values({
            tenantId: NORTE,
            priceRegistrationId: a.id,
            itemId: b.itemId,
            partyId: a.managerPartyId,
            quantity: '1',
          }),
        ),
      ),
    ).toMatch(/same_registration/);
  });

  it('as regras e os fluxos padrão são semeados e a outra prefeitura não vê as atas', async () => {
    const ata = await activeAta();
    const rules = await norte((tx) => tx.select().from(s.priceRegistrationRules));
    const rule = rules.find((r) => r.code === 'lei_14133_art86');
    expect(rule?.perAgencyLimitPct).toBe('50.0000');
    expect(rule?.totalLimitMultiple).toBe('2.0000');
    const { rows: flows } = await norte((tx) =>
      tx.execute<{ track: string }>(
        sql`select track from contracts.change_workflow_templates
            where track in ('adesao_recebida', 'adesao_solicitada', 'remanejamento', 'revisao_preco', 'cancelamento')
              and is_default order by track`,
      ),
    );
    expect(flows.map((f) => f.track)).toEqual([
      'adesao_recebida',
      'adesao_solicitada',
      'cancelamento',
      'remanejamento',
      'revisao_preco',
    ]);
    const other = await sul(async (tx) => ({
      atas: await tx.select().from(s.priceRegistrations),
      entries: await tx.select().from(s.priceRegistrationQuantityEntries),
      agencies: await tx.select().from(s.externalAgencies),
    }));
    expect(other.atas.find((r) => r.id === ata.id)).toBeUndefined();
    expect(other.entries.find((e) => e.priceRegistrationId === ata.id)).toBeUndefined();
    expect(other.agencies).toHaveLength(0);
    // e não grava na ata alheia
    expect(
      await dbError(
        sul((tx) =>
          tx.insert(s.priceRegistrationParties).values({
            tenantId: SUL,
            priceRegistrationId: ata.id,
            kind: 'participante',
            organizationId: ata.organizationId,
          }),
        ),
      ),
    ).toMatch(/violates|row-level security|foreign key/i);
  });
});

describe('adesões no banco (fase 08, entrega 3)', () => {
  it('a adesão vencida libera a reserva não usada e a regra vigente dá os limites', async () => {
    const ata = await activeAta();
    const adh = await accession(ata);
    await norte(async (tx) => {
      await tx.insert(s.priceRegistrationQuantityEntries).values(
        quantityEntry(ata, {
          partyId: adh.partyId,
          kind: 'reserva',
          quantity: '30',
          requestId: adh.requestId,
        }),
      );
      await tx
        .update(s.priceRegistrationRequests)
        .set({
          status: 'autorizada',
          decision: 'autorizado',
          authorizedOn: '2026-03-05',
          expiresOn: '2026-06-03',
          decidedBy: ACTOR,
          decidedAt: new Date(),
        })
        .where(eq(s.priceRegistrationRequests.id, adh.requestId));
    });
    // contrato de 10 pela adesão: sobram 20 reservados
    const contractId = await derivedContract(ata, '10', adh.requestId);
    await setContractStatus(contractId, 'active');
    const { rows: open } = await norte((tx) =>
      tx.execute<{ open_quantity: string }>(
        sql`select open_quantity::text from contracts.pr_request_open_reserve(${NORTE}::uuid, ${adh.requestId}::uuid)`,
      ),
    );
    expect(Number(open[0]!.open_quantity)).toBe(20);
    // antes do prazo nada expira; depois, a sobra é liberada e a adesão contratada se encerra
    const run = async (today: string) => {
      const { rows } = await norte((tx) =>
        tx.execute<{ n: number }>(
          sql`select contracts.expire_price_registration_accessions(${NORTE}::uuid, ${today}::date) as n`,
        ),
      );
      return rows[0]!.n;
    };
    expect(await run('2026-06-03')).toBe(0);
    expect(await run('2026-06-04')).toBe(1);
    const b = await partyBalance(ata, adh.partyId);
    expect(Number(b.reserved)).toBe(10);
    expect(Number(b.consumed)).toBe(10);
    expect(Number(b.available)).toBe(0);
    const [req] = await norte((tx) =>
      tx
        .select()
        .from(s.priceRegistrationRequests)
        .where(eq(s.priceRegistrationRequests.id, adh.requestId)),
    );
    expect(req!.status).toBe('encerrada');
    expect(await run('2026-06-05')).toBe(0);

    const { rows: limits } = await norte((tx) =>
      tx.execute<{ per_agency_limit: string; total_limit: string; accession_used: string }>(
        sql`select per_agency_limit::text, total_limit::text, accession_used::text
            from contracts.price_registration_accession_limits where item_id = ${ata.itemId}`,
      ),
    );
    expect(limits[0]).toMatchObject({ per_agency_limit: '50.0000', total_limit: '200.0000' });
    expect(Number(limits[0]!.accession_used)).toBe(10);
  });
});
