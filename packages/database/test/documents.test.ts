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

/** Fase 10, entrega 1: índice documental, cadeia de versões, calendário e isolamento. */
const tenants = inject('tenants');
const NORTE = tenants.find((t) => t.slug === 'exemplo-norte')!.id;
const SUL = tenants.find((t) => t.slug === 'exemplo-sul')!.id;
const ACTOR = uuidv7();

let app: { db: Database; pool: pg.Pool };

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

let seq = 0;
async function file(tx: Transaction, tenantId = NORTE, name = 'documento.pdf') {
  seq += 1;
  const [row] = await tx
    .insert(s.files)
    .values({
      tenantId,
      bucket: 'documentos',
      objectKey: `${tenantId}/${uuidv7()}`,
      originalName: name,
      mimeType: 'application/pdf',
      sizeBytes: 1000 + seq,
      sha256: 'b'.repeat(64),
      status: 'stored',
    })
    .returning();
  return row!;
}

async function indexOf(
  tx: Transaction,
  column: 'contract_document_id' | 'general_document_id' | 'supplier_document_id',
  id: string,
) {
  const { rows } = await tx.execute<{
    id: string;
    chain_id: string;
    protocol: string;
    version: number;
    origin_status: string;
    is_current: boolean;
    category: string | null;
    tags: string[];
    access_level: string;
    review_status: string;
    organizational_unit_id: string | null;
    title: string;
  }>(sql`
    select i.id, i.chain_id, i.protocol, i.version, i.origin_status, i.is_current, c.code as category,
      i.tags, i.access_level, i.review_status, i.organizational_unit_id, i.title
    from contracts.document_index i
    left join contracts.document_categories c on c.id = i.category_id
    where ${sql.identifier(column)} = ${id}`);
  return rows[0];
}

beforeAll(() => {
  app = createDatabase({ connectionString: inject('appUrl'), max: 2 });
});

afterAll(async () => {
  await app.pool.end();
});

describe('categorias padrão', () => {
  it('todo órgão recebe as categorias e a correspondência com os tipos', async () => {
    for (const run of [norte, sul]) {
      const counts = await run(async (tx) => {
        const { rows } = await tx.execute<{ categories: number; kinds: number }>(sql`
          select (select count(*)::int from contracts.document_categories) as categories,
                 (select count(*)::int from contracts.document_kind_categories) as kinds`);
        return rows[0]!;
      });
      expect(counts.categories).toBe(24);
      expect(counts.kinds).toBeGreaterThan(60);
    }
  });
});

describe('índice documental', () => {
  it('documento do contrato entra no índice com protocolo, categoria e unidade do contrato', async () => {
    const result = await norte(async (tx) => {
      const [contract] = await tx.select().from(s.contractRecords).limit(1);
      const f = await file(tx);
      const [doc] = await tx
        .insert(s.contractDocuments)
        .values({
          tenantId: NORTE,
          contractId: contract!.id,
          kind: 'parecer_juridico',
          title: 'Parecer jurídico sobre a prorrogação',
          fileId: f.id,
          createdBy: ACTOR,
        })
        .returning();
      return { contract: contract!, row: await indexOf(tx, 'contract_document_id', doc!.id) };
    });
    expect(result.row).toBeDefined();
    expect(result.row!.protocol).toMatch(/^DOC-\d{4}-\d{6}$/);
    expect(result.row!.category).toBe('pareceres_juridicos');
    expect(result.row!.is_current).toBe(true);
    expect(result.row!.chain_id).toBe(result.row!.id);
    expect(result.row!.organizational_unit_id).toBe(result.contract.managingUnitId);
  });

  it('a versão nova herda cadeia, protocolo e dados transversais, e a anterior deixa de ser vigente', async () => {
    const r = await norte(async (tx) => {
      const [contract] = await tx.select().from(s.contractRecords).limit(1);
      const f1 = await file(tx);
      const [v1] = await tx
        .insert(s.contractDocuments)
        .values({
          tenantId: NORTE,
          contractId: contract!.id,
          kind: 'termo_referencia',
          title: 'Termo de referência',
          fileId: f1.id,
          createdBy: ACTOR,
        })
        .returning();
      const first = await indexOf(tx, 'contract_document_id', v1!.id);
      await tx.execute(sql`
        update contracts.document_index
        set tags = array['obra', 'escola'], access_level = 'restrito', review_status = 'aprovado'
        where id = ${first!.id}`);
      // Substituição como a API faz: a anterior vira superseded e a nova aponta a anterior.
      await tx
        .update(s.contractDocuments)
        .set({ status: 'superseded' })
        .where(eq(s.contractDocuments.id, v1!.id));
      const f2 = await file(tx);
      const [v2] = await tx
        .insert(s.contractDocuments)
        .values({
          tenantId: NORTE,
          contractId: contract!.id,
          kind: 'termo_referencia',
          title: 'Termo de referência revisado',
          fileId: f2.id,
          version: 2,
          supersedesId: v1!.id,
          createdBy: ACTOR,
        })
        .returning();
      return {
        first: await indexOf(tx, 'contract_document_id', v1!.id),
        second: await indexOf(tx, 'contract_document_id', v2!.id),
      };
    });
    expect(r.first!.is_current).toBe(false);
    expect(r.first!.origin_status).toBe('superseded');
    expect(r.second!.is_current).toBe(true);
    expect(r.second!.chain_id).toBe(r.first!.id);
    expect(r.second!.protocol).toBe(r.first!.protocol);
    expect(r.second!.version).toBe(2);
    expect(r.second!.tags).toEqual(['obra', 'escola']);
    expect(r.second!.access_level).toBe('restrito');
    // Versão nova pede análise nova.
    expect(r.second!.review_status).toBe('nao_submetido');
  });

  it('a aplicação não altera dados de origem do índice', async () => {
    const message = await dbError(
      norte(async (tx) => {
        const [row] = await tx.select().from(s.documentIndex).limit(1);
        await tx
          .update(s.documentIndex)
          .set({ title: 'Título trocado por fora' })
          .where(eq(s.documentIndex.id, row!.id));
      }),
    );
    expect(message).toMatch(/só mudam pelo cadastro de origem/);
  });

  it('a aplicação não apaga linhas do índice', async () => {
    const message = await dbError(
      norte(async (tx) => {
        await tx.execute(sql`delete from contracts.document_index`);
      }),
    );
    expect(message).toMatch(/permission denied/);
  });

  it('documento sigiloso exige fundamentação', async () => {
    const message = await dbError(
      norte(async (tx) => {
        const [row] = await tx.select().from(s.documentIndex).limit(1);
        await tx
          .update(s.documentIndex)
          .set({ accessLevel: 'sigiloso' })
          .where(eq(s.documentIndex.id, row!.id));
      }),
    );
    expect(message).toMatch(/document_index_access_check/);
  });

  it('a busca textual ignora acentos e maiúsculas', async () => {
    const hits = await norte(async (tx) => {
      const f = await file(tx);
      const [doc] = await tx
        .insert(s.generalDocuments)
        .values({
          tenantId: NORTE,
          kind: 'oficio',
          title: 'Ofício sobre manutenção predial',
          description: 'Solicitação de vistoria',
          fileId: f.id,
          createdBy: ACTOR,
        })
        .returning();
      const { rows } = await tx.execute<{ id: string }>(sql`
        select general_document_id as id from contracts.document_index
        where search_vector @@ plainto_tsquery('portuguese', core.immutable_unaccent('MANUTENCAO predial'))`);
      return { id: doc!.id, rows };
    });
    expect(hits.rows.map((r) => r.id)).toContain(hits.id);
  });
});

describe('documentos avulsos', () => {
  it('substituição exige justificativa, numera a versão e encerra a anterior', async () => {
    const r = await norte(async (tx) => {
      const f1 = await file(tx);
      const [v1] = await tx
        .insert(s.generalDocuments)
        .values({ tenantId: NORTE, kind: 'memorando', title: 'Memorando 12', fileId: f1.id })
        .returning();
      const f2 = await file(tx);
      const noReason = await dbError(
        tx.transaction(async (inner) => {
          await inner.insert(s.generalDocuments).values({
            tenantId: NORTE,
            kind: 'memorando',
            title: 'Memorando 12',
            fileId: f2.id,
            supersedesId: v1!.id,
          });
        }),
      );
      const [v2] = await tx
        .insert(s.generalDocuments)
        .values({
          tenantId: NORTE,
          kind: 'memorando',
          title: 'Memorando 12 (corrigido)',
          fileId: f2.id,
          supersedesId: v1!.id,
          versionReason: 'Correção do destinatário',
        })
        .returning();
      const [old] = await tx
        .select()
        .from(s.generalDocuments)
        .where(eq(s.generalDocuments.id, v1!.id));
      const again = await dbError(
        tx.transaction(async (inner) => {
          await inner.insert(s.generalDocuments).values({
            tenantId: NORTE,
            kind: 'memorando',
            title: 'Outra versão da mesma base',
            fileId: f2.id,
            supersedesId: v1!.id,
            versionReason: 'Tentativa de bifurcar',
          });
        }),
      );
      return {
        noReason,
        again,
        v2: v2!,
        old: old!,
        idx: await indexOf(tx, 'general_document_id', v2!.id),
      };
    });
    expect(r.noReason).toMatch(/general_documents_version_reason_check/);
    expect(r.again).toMatch(/só a versão vigente/);
    expect(r.v2.version).toBe(2);
    expect(r.old.status).toBe('superseded');
    expect(r.idx!.category).toBe('processos_administrativos');
    expect(r.idx!.version).toBe(2);
  });
});

describe('certidões do fornecedor', () => {
  it('a certidão nova encadeia a anterior no índice', async () => {
    const r = await norte(async (tx) => {
      const [supplier] = await tx.select().from(s.suppliers).limit(1);
      const [c1] = await tx
        .insert(s.supplierDocuments)
        .values({
          tenantId: NORTE,
          supplierId: supplier!.id,
          kind: 'crf_fgts',
          validUntil: '2026-01-31',
        })
        .returning();
      await tx
        .update(s.supplierDocuments)
        .set({ status: 'superseded' })
        .where(eq(s.supplierDocuments.id, c1!.id));
      const [c2] = await tx
        .insert(s.supplierDocuments)
        .values({
          tenantId: NORTE,
          supplierId: supplier!.id,
          kind: 'crf_fgts',
          validUntil: '2026-06-30',
          version: 2,
          supersedesId: c1!.id,
        })
        .returning();
      return {
        first: await indexOf(tx, 'supplier_document_id', c1!.id),
        second: await indexOf(tx, 'supplier_document_id', c2!.id),
      };
    });
    expect(r.second!.chain_id).toBe(r.first!.id);
    expect(r.second!.category).toBe('certidoes');
    expect(r.second!.title).toBe('Certificado de regularidade do FGTS');
    expect(r.first!.is_current).toBe(false);
  });
});

describe('isolamento', () => {
  it('outro órgão não vê o índice nem liga documento a arquivo alheio', async () => {
    const norteCount = await norte(async (tx) => (await tx.select().from(s.documentIndex)).length);
    expect(norteCount).toBeGreaterThan(0);
    const sulRows = await sul(async (tx) =>
      tx.select().from(s.documentIndex).where(eq(s.documentIndex.tenantId, NORTE)),
    );
    expect(sulRows).toHaveLength(0);

    const foreignFile = await norte(async (tx) => file(tx));
    const message = await dbError(
      sul(async (tx) => {
        await tx.insert(s.generalDocuments).values({
          tenantId: SUL,
          kind: 'oficio',
          title: 'Ofício com arquivo de outro órgão',
          fileId: foreignFile.id,
        });
      }),
    );
    expect(message).toMatch(/general_documents_file_fk|violates/);
  });

  it('vínculo e concessão de acesso não apontam entidade de outro órgão', async () => {
    const norteContract = await norte(
      async (tx) => (await tx.select().from(s.contractRecords).limit(1))[0]!,
    );
    const norteMembership = await norte(
      async (tx) => (await tx.select().from(s.memberships).limit(1))[0]!,
    );
    const sulChain = await sul(async (tx) => {
      const f = await file(tx, SUL);
      const [doc] = await tx
        .insert(s.generalDocuments)
        .values({ tenantId: SUL, kind: 'oficio', title: 'Ofício do Sul', fileId: f.id })
        .returning();
      const { rows } = await tx.execute<{ chain_id: string }>(sql`
        select chain_id from contracts.document_index where general_document_id = ${doc!.id}`);
      return rows[0]!.chain_id;
    });
    const link = await dbError(
      sul(async (tx) => {
        await tx
          .insert(s.documentLinks)
          .values({ tenantId: SUL, chainId: sulChain, contractId: norteContract.id });
      }),
    );
    expect(link).toMatch(/document_links_contract_fk|violates/);
    const grant = await dbError(
      sul(async (tx) => {
        await tx
          .insert(s.documentAccessGrants)
          .values({ tenantId: SUL, chainId: sulChain, membershipId: norteMembership.id });
      }),
    );
    expect(grant).toMatch(/document_access_grants_membership_fk|violates/);
  });
});

describe('calendário institucional', () => {
  it('conta dias úteis com feriados nacionais e do órgão, e prorroga o vencimento', async () => {
    const r = await norte(async (tx) => {
      await tx.insert(s.holidays).values({
        tenantId: NORTE,
        day: '2027-02-09',
        name: 'Carnaval',
        scope: 'ponto_facultativo',
      });
      const { rows } = await tx.execute<Record<string, string | number | boolean>>(sql`
        select
          core.deadline_on('2026-12-23', 3, true)::text as uteis,
          core.deadline_on('2026-12-23', 2, false)::text as corridos,
          core.business_days_between('2026-12-23', '2027-01-04') as entre,
          core.is_business_day('2027-02-09') as carnaval,
          core.is_business_day('2024-11-20') as consciencia_negra,
          core.is_business_day('2023-11-20') as antes_da_lei`);
      return rows[0]!;
    });
    expect(r.uteis).toBe('2026-12-29');
    expect(r.corridos).toBe('2026-12-28');
    expect(r.entre).toBe(6);
    expect(r.carnaval).toBe(false);
    expect(r.consciencia_negra).toBe(false);
    expect(r.antes_da_lei).toBe(true);
  });

  it('o feriado de um órgão não vale para outro', async () => {
    const sulCarnaval = await sul(async (tx) => {
      const { rows } = await tx.execute<{ v: boolean }>(
        sql`select core.is_business_day('2027-02-09') as v`,
      );
      return rows[0]!.v;
    });
    expect(sulCarnaval).toBe(true);
  });
});
