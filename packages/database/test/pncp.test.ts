import { uuidv7 } from '@nexmind/shared';
import { eq, sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  createDatabase,
  withTenantContext,
  type Database,
  type Transaction,
} from '../src/client.js';
import * as s from '../src/schema/index.js';

/** Fase 11, entrega 1: núcleo de integrações e tabelas do PNCP. */
const tenants = inject('tenants');
const NORTE = tenants.find((t) => t.slug === 'exemplo-norte')!.id;
const SUL = tenants.find((t) => t.slug === 'exemplo-sul')!.id;
const ACTOR = uuidv7();

let app: { db: Database; pool: pg.Pool };
let platform: pg.Pool;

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

beforeAll(() => {
  app = createDatabase({ connectionString: inject('appUrl'), max: 1 });
  platform = new pg.Pool({ connectionString: inject('platformUrl'), max: 1 });
});

afterAll(async () => {
  await app.pool.end();
  await platform.end();
});

describe('conexão com o PNCP', () => {
  it('o órgão não libera produção; a plataforma libera', async () => {
    const [conn] = await norte((tx) =>
      tx
        .insert(s.integrationConnections)
        .values({ tenantId: NORTE, connector: 'pncp' })
        .returning(),
    );
    expect(conn).toMatchObject({ environment: 'treinamento', status: 'nao_configurado' });
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.integrationConnections)
            .set({ environment: 'producao' })
            .where(eq(s.integrationConnections.id, conn!.id)),
        ),
      ),
    ).toMatch(/integration_connections_production_check/);
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.integrationConnections)
            .set({ productionEnabledAt: new Date(), productionEnabledBy: 'alguém' })
            .where(eq(s.integrationConnections.id, conn!.id)),
        ),
      ),
    ).toMatch(/equipe NexMind/);
    await platform.query(
      `update core.integration_connections
       set production_enabled_at = now(), production_enabled_by = 'suporte@nexmind', production_evidence = 'teste'
       where id = $1`,
      [conn!.id],
    );
    const [after] = await norte((tx) =>
      tx
        .update(s.integrationConnections)
        .set({ environment: 'producao' })
        .where(eq(s.integrationConnections.id, conn!.id))
        .returning(),
    );
    expect(after!.environment).toBe('producao');
    expect(await sul((tx) => tx.select().from(s.integrationConnections))).toEqual([]);
  });
});

describe('domínios, autorizações e permissões', () => {
  it('as tabelas do manual sem serviço vêm na migração, nos dois ambientes', async () => {
    const rows = await norte((tx) =>
      tx
        .select()
        .from(s.pncpDomainValues)
        .where(eq(s.pncpDomainValues.domain, 'tipo_termo_contrato')),
    );
    expect(rows.map((r) => `${r.environment}:${r.code}`).sort()).toEqual([
      'producao:1',
      'producao:2',
      'producao:3',
      'treinamento:1',
      'treinamento:2',
      'treinamento:3',
    ]);
  });

  it('uma autorização ativa por entidade, com responsável e base', async () => {
    const [org] = await norte((tx) => tx.select().from(s.organizations).limit(1));
    const base = {
      tenantId: NORTE,
      organizationId: org!.id,
      basis: 'clausula_contratual',
      basisDescription: 'Cláusula 5 do contrato de serviço',
      responsibleName: 'Pessoa Responsável',
      authorizedOn: '2026-12-01',
    };
    await norte((tx) => tx.insert(s.pncpAuthorizations).values(base));
    expect(await dbError(norte((tx) => tx.insert(s.pncpAuthorizations).values(base)))).toMatch(
      /pncp_authorizations_active_key/,
    );
    expect(
      await dbError(
        norte((tx) => tx.insert(s.pncpAuthorizations).values({ ...base, revokedAt: new Date() })),
      ),
    ).toMatch(/pncp_authorizations_revoked_check/);
  });

  it('os perfis do setor de contratos recebem as permissões do PNCP', async () => {
    const rows = await norte((tx) =>
      tx.execute<{ code: string }>(sql`
        select p.code from core.role_permissions rp
        join core.roles r on r.id = rp.role_id
        join core.permissions p on p.id = rp.permission_id
        where r.code = 'contracts_office' and p.code like 'contracts:pncp:%'
        order by 1`),
    );
    expect(rows.rows.map((r) => r.code)).toEqual([
      'contracts:pncp:authorize',
      'contracts:pncp:consult',
      'contracts:pncp:delete',
      'contracts:pncp:import',
      'contracts:pncp:prepare',
      'contracts:pncp:read',
    ]);
  });
});

describe('operações e registros', () => {
  it('liga a operação ao registro certo, trava duplicidade e guarda tentativas imutáveis', async () => {
    const result = await norte(async (tx) => {
      const [contract] = await tx.select().from(s.contractRecords).limit(1);
      const base = {
        tenantId: NORTE,
        environment: 'treinamento',
        kind: 'incluir',
        recordType: 'contrato',
        entityKey: `contrato:${contract!.id}`,
        organizationId: contract!.organizationId,
        contractId: contract!.id,
        sourceStamp: 'v1',
        preparedBy: ACTOR,
      };
      const [op] = await tx.insert(s.pncpOperations).values(base).returning();
      return { contract: contract!, op: op!, base };
    });
    // Segunda operação aberta para o mesmo registro e ambiente: recusada.
    expect(await dbError(norte((tx) => tx.insert(s.pncpOperations).values(result.base)))).toMatch(
      /pncp_operations_open_key/,
    );
    // Tipo "termo" sem instrumento: recusado.
    expect(
      await dbError(
        norte((tx) =>
          tx.insert(s.pncpOperations).values({
            ...result.base,
            environment: 'producao',
            recordType: 'termo',
            entityKey: 'termo:x',
          }),
        ),
      ),
    ).toMatch(/pncp_operations_entity_check/);
    // Autorizada exige quem autorizou e o hash do conteúdo.
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.pncpOperations)
            .set({ status: 'autorizada' })
            .where(eq(s.pncpOperations.id, result.op.id)),
        ),
      ),
    ).toMatch(/pncp_operations_authorized_check/);
    // Retificação exige justificativa de 10 a 255 caracteres.
    expect(
      await dbError(
        norte((tx) =>
          tx.insert(s.pncpOperations).values({
            ...result.base,
            environment: 'producao',
            kind: 'retificar',
            recordId: uuidv7(),
            justification: 'curta',
          }),
        ),
      ),
    ).toMatch(/pncp_operations_(justification_check|record_fk)/);

    const [attempt] = await norte((tx) =>
      tx
        .insert(s.pncpOperationAttempts)
        .values({
          tenantId: NORTE,
          operationId: result.op.id,
          step: 'envio',
          outcome: 'incerta',
          startedAt: new Date(),
          error: 'tempo esgotado',
        })
        .returning(),
    );
    expect(
      await dbError(
        norte((tx) =>
          tx
            .update(s.pncpOperationAttempts)
            .set({ outcome: 'sucesso' })
            .where(eq(s.pncpOperationAttempts.id, attempt!.id)),
        ),
      ),
    ).toMatch(/./);

    const [record] = await norte((tx) =>
      tx
        .insert(s.pncpRecords)
        .values({
          tenantId: NORTE,
          environment: 'treinamento',
          recordType: 'contrato',
          entityKey: `contrato:${result.contract.id}`,
          organizationId: result.contract.organizationId,
          contractId: result.contract.id,
          cnpj: '00000000000191',
          year: 2026,
          sequence: 15,
          publishedAt: new Date(),
        })
        .returning(),
    );
    expect(record!.status).toBe('ativo');
    expect(await sul((tx) => tx.select().from(s.pncpRecords))).toEqual([]);
    expect(await sul((tx) => tx.select().from(s.pncpOperations))).toEqual([]);
  });
});
