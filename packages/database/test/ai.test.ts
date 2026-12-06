import { uuidv7 } from '@nexmind/shared';
import { type SQL, sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { AiProviderError, FakeEmbeddingProvider, FakeTextProvider } from '@nexmind/shared/ai';
import {
  AiBlockedError,
  aiEmbed,
  aiGenerate,
  AI_TERMS_VERSION,
  checkAiAccess,
  costBrl,
  currentPrice,
  recordAiRequest,
} from '../src/ai/index.js';
import {
  createDatabase,
  withTenantContext,
  type Database,
  type Transaction,
} from '../src/client.js';
import type { ReportQuery } from '../src/reports/finance.js';

/** Fase 12, entrega 1: configuração, cota e registro de uso do NexMind AI. */
const tenants = inject('tenants');
const NORTE = tenants.find((t) => t.slug === 'exemplo-norte')!.id;
const SUL = tenants.find((t) => t.slug === 'exemplo-sul')!.id;
const ACTOR = uuidv7();

let app: { db: Database; pool: pg.Pool };
let platform: pg.Pool;
let su: pg.Pool;

const runner =
  (tx: Transaction): ReportQuery =>
  async <T>(text: string, params: unknown[]) => {
    const parts = text.split(/\$(\d+)/);
    const chunks: SQL[] = parts.map((p, i) =>
      i % 2 === 0 ? sql.raw(p) : sql`${params[Number(p) - 1] as string | number | null}`,
    );
    return (await tx.execute(sql.join(chunks, sql``))).rows as T[];
  };

const norte = <T>(work: (q: ReportQuery, tx: Transaction) => Promise<T>) =>
  withTenantContext(app.db, { tenantId: NORTE, userId: ACTOR }, (tx) => work(runner(tx), tx));
const sul = <T>(work: (q: ReportQuery) => Promise<T>) =>
  withTenantContext(app.db, { tenantId: SUL }, (tx) => work(runner(tx)));

async function failure(work: Promise<unknown>): Promise<string> {
  const error = await work.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error, 'a operação deveria ter falhado').toBeInstanceOf(Error);
  const cause = (error as { cause?: { message?: string } }).cause;
  return [(error as Error).message, cause?.message].filter(Boolean).join(' | ');
}

const check = (q: ReportQuery, userId: string | null = ACTOR) =>
  checkAiAccess(q, {
    feature: 'assistente',
    userId,
    provider: 'anthropic',
    model: 'claude-sonnet-5-5',
    estimate: { inputTokens: 10_000, outputTokens: 1_000 },
  });

beforeAll(() => {
  app = createDatabase({ connectionString: inject('appUrl'), max: 1 });
  platform = new pg.Pool({ connectionString: inject('platformUrl'), max: 1 });
  su = new pg.Pool({ connectionString: inject('superuserUrl'), max: 1 });
});

afterAll(async () => {
  await app.pool.end();
  await platform.end();
  await su.end();
});

describe('liberação do NexMind AI', () => {
  it('passa por módulo, configuração, termo, funcionalidade, orçamento e preço, nessa ordem', async () => {
    // O plano fictício do norte já traz o módulo: desliga para conferir o primeiro bloqueio.
    const toggle = (enabled: boolean) =>
      su.query(
        `update core.tenant_modules set enabled = $2 where tenant_id = $1
           and product_module_id = (select id from core.product_modules where code = 'contracts.ai')`,
        [NORTE, enabled],
      );
    await toggle(false);
    expect(await norte((q) => check(q))).toMatchObject({ ok: false, reason: 'modulo_inativo' });
    await toggle(true);
    expect(
      await norte((q) =>
        checkAiAccess(q, {
          feature: 'assistente',
          userId: ACTOR,
          provider: null,
          model: null,
          estimate: { inputTokens: 1, outputTokens: 1 },
        }),
      ),
    ).toMatchObject({ ok: false, reason: 'nao_configurado' });
    expect(await norte((q) => check(q))).toMatchObject({ ok: false, reason: 'termo_pendente' });

    await norte((q) =>
      q(
        `insert into core.ai_tenant_settings (tenant_id, terms_version, terms_accepted_at,
           terms_accepted_by)
         values (core.current_tenant_id(), $1, now(), $2)`,
        [AI_TERMS_VERSION, ACTOR],
      ),
    );
    expect(await norte((q) => check(q))).toMatchObject({
      ok: false,
      reason: 'funcionalidade_desligada',
    });
    await norte((q) => q(`update core.ai_tenant_settings set features = '{assistente}'`, []));
    expect(await norte((q) => check(q))).toMatchObject({ ok: false, reason: 'sem_orcamento' });
    await norte((q) => q(`update core.ai_tenant_settings set monthly_budget_brl = 1`, []));
    // preço em dólar sem câmbio cadastrado: sem controle de custo, sem chamada
    expect(await norte((q) => check(q))).toMatchObject({ ok: false, reason: 'sem_preco' });
    await platform.query(
      `insert into core.ai_exchange_rates (currency, valid_from, rate_brl, created_by)
       values ('USD', current_date - 1, 5.5, 'teste')`,
    );
    const ok = await norte((q) => check(q));
    expect(ok).toMatchObject({ ok: true });
    if (ok.ok) {
      expect(ok.price).toMatchObject({ inputPerMTok: 2, outputPerMTok: 10, rateBrl: 5.5 });
      // 10 mil de entrada e mil de saída no Sonnet: (0,02 + 0,01) dólar x 5,5
      expect(costBrl({ inputTokens: 10_000, outputTokens: 1_000 }, ok.price)).toBeCloseTo(0.165);
    }
  });

  it('orçamento do órgão, da pessoa e limite por minuto', async () => {
    await norte((q) =>
      recordAiRequest(q, {
        userId: ACTOR,
        feature: 'assistente',
        operation: 'conversa',
        provider: 'anthropic',
        model: 'claude-sonnet-5-5',
        usage: { inputTokens: 100, outputTokens: 10 },
        costBrl: 0.9,
        status: 'ok',
        sources: { contracts: [uuidv7()] },
      }),
    );
    // 0,90 gasto + 0,165 estimado passa de 1,00
    expect(await norte((q) => check(q))).toMatchObject({
      ok: false,
      reason: 'orcamento_esgotado',
    });
    await norte((q) =>
      q(
        `update core.ai_tenant_settings set monthly_budget_brl = 100, per_user_monthly_brl = 1`,
        [],
      ),
    );
    expect(await norte((q) => check(q))).toMatchObject({ ok: false, reason: 'limite_pessoa' });
    // o worker (sem pessoa) não tem limite por pessoa
    expect(await norte((q) => check(q, null))).toMatchObject({ ok: true });
    await norte((q) =>
      q(
        `update core.ai_tenant_settings set per_user_monthly_brl = null, per_user_per_minute = 1`,
        [],
      ),
    );
    expect(await norte((q) => check(q))).toMatchObject({ ok: false, reason: 'limite_minuto' });
    await norte((q) => q(`update core.ai_tenant_settings set per_user_per_minute = 10`, []));
  });

  it('o registro de uso não muda, não tem texto e não vaza entre órgãos', async () => {
    expect(await failure(norte((q) => q(`update core.ai_requests set cost_brl = 0`, [])))).toMatch(
      /permission denied|não pode/,
    );
    expect(await failure(norte((q) => q(`delete from core.ai_requests`, [])))).toMatch(
      /permission denied|não pode/,
    );
    expect(await sul((q) => q(`select * from core.ai_requests`, []))).toEqual([]);
    expect(await sul((q) => q(`select * from core.ai_tenant_settings`, []))).toEqual([]);
    const cols = await su.query<{ column_name: string }>(
      `select column_name from information_schema.columns
       where table_schema = 'core' and table_name = 'ai_requests'`,
    );
    expect(cols.rows.map((c) => c.column_name)).not.toEqual(expect.arrayContaining(['prompt']));
  });

  it('o bloqueio é da plataforma; a configuração é do órgão', async () => {
    expect(
      await failure(
        norte((q) => q(`update core.ai_tenant_settings set platform_blocked_at = now()`, [])),
      ),
    ).toMatch(/equipe NexMind/);
    await platform.query(
      `update core.ai_tenant_settings
       set platform_blocked_at = now(), platform_blocked_reason = 'teste de bloqueio'
       where tenant_id = $1`,
      [NORTE],
    );
    expect(await norte((q) => check(q))).toMatchObject({
      ok: false,
      reason: 'bloqueado_plataforma',
    });
    expect(
      await failure(
        platform.query(
          `update core.ai_tenant_settings set monthly_budget_brl = 999 where tenant_id = $1`,
          [NORTE],
        ),
      ),
    ).toMatch(/é do órgão/);
    await platform.query(
      `update core.ai_tenant_settings set platform_blocked_at = null, platform_blocked_reason = null
       where tenant_id = $1`,
      [NORTE],
    );
  });

  it('preço e câmbio: o órgão lê, só a plataforma grava; vale o mais recente', async () => {
    expect(
      await failure(
        norte((q) =>
          q(
            `insert into core.ai_model_prices (provider, model, input_per_mtok, output_per_mtok, valid_from)
             values ('anthropic', 'x', 1, 1, current_date)`,
            [],
          ),
        ),
      ),
    ).toMatch(/permission denied/);
    await platform.query(
      `insert into core.ai_model_prices (provider, model, input_per_mtok, output_per_mtok, valid_from, created_by)
       values ('anthropic', 'claude-sonnet-5-5', 3, 12, current_date, 'teste')`,
    );
    const p = await norte((q) => currentPrice(q, 'anthropic', 'claude-sonnet-5-5'));
    expect(p).toMatchObject({ inputPerMTok: 3, outputPerMTok: 12 });
    expect(await norte((q) => currentPrice(q, 'anthropic', 'modelo-sem-preco'))).toBeNull();
  });
});

describe('chamada pelo gateway', () => {
  const withNorte = <T>(work: (q: ReportQuery) => Promise<T>) => norte((q) => work(q));
  const ctx = { feature: 'assistente' as const, operation: 'conversa', userId: ACTOR };

  beforeAll(async () => {
    await platform.query(
      `insert into core.ai_model_prices (provider, model, input_per_mtok, output_per_mtok, valid_from, created_by)
       values ('simulador', 'simulador-padrao', 1, 2, current_date, 'teste'),
              ('simulador', 'simulador-embedding', 0.1, 0, current_date, 'teste')`,
    );
    await norte((q) =>
      q(`update core.ai_tenant_settings set features = '{assistente,documentos}'`, []),
    );
  });

  it('chama, grava uso, custo e fontes, sem o texto', async () => {
    const fake = new FakeTextProvider(() => ({
      text: 'resposta',
      usage: { inputTokens: 1_000_000, outputTokens: 500_000 },
    }));
    const r = await aiGenerate(
      withNorte,
      fake,
      { ...ctx, sources: { contracts: ['c1'] } },
      { tier: 'padrao', system: 'S', messages: [{ role: 'user', content: 'pergunta secreta' }] },
    );
    expect(r.result.text).toBe('resposta');
    // (1 + 1) dólar x 5,5
    expect(r.costBrl).toBeCloseTo(11);
    const [row] = await norte((q) =>
      q<Record<string, unknown>>(`select * from core.ai_requests where id = $1`, [r.requestId]),
    );
    expect(row).toMatchObject({
      status: 'ok',
      provider: 'simulador',
      model: 'simulador-padrao',
      input_tokens: 1_000_000,
      sources: { contracts: ['c1'] },
    });
    expect(JSON.stringify(row)).not.toContain('pergunta secreta');
  });

  it('falha do provedor fica registrada e sobe classificada', async () => {
    const fake = new FakeTextProvider();
    fake.fail(new AiProviderError('fora do ar', 'indisponivel', true));
    await expect(
      aiGenerate(withNorte, fake, ctx, {
        tier: 'padrao',
        system: 'S',
        messages: [{ role: 'user', content: 'x' }],
      }),
    ).rejects.toMatchObject({ kind: 'indisponivel' });
    const [row] = await norte((q) =>
      q<{ status: string; error_kind: string }>(
        `select status, error_kind from core.ai_requests order by created_at desc limit 1`,
        [],
      ),
    );
    expect(row).toEqual({ status: 'erro', error_kind: 'indisponivel' });
  });

  it('sem provedor, nada é chamado nem simulado', async () => {
    await expect(
      aiGenerate(withNorte, null, ctx, {
        tier: 'padrao',
        system: 'S',
        messages: [{ role: 'user', content: 'x' }],
      }),
    ).rejects.toBeInstanceOf(AiBlockedError);
  });

  it('funcionalidade desligada é barrada e anotada', async () => {
    const fake = new FakeTextProvider();
    await expect(
      aiGenerate(
        withNorte,
        fake,
        { ...ctx, feature: 'minutas' },
        { tier: 'padrao', system: 'S', messages: [{ role: 'user', content: 'x' }] },
      ),
    ).rejects.toMatchObject({ reason: 'funcionalidade_desligada' });
    expect(fake.calls).toHaveLength(0);
  });

  it('embeddings passam pela mesma liberação', async () => {
    const r = await aiEmbed(
      withNorte,
      new FakeEmbeddingProvider(),
      { feature: 'documentos', operation: 'indexacao', userId: null },
      ['um texto'],
      'documento',
    );
    expect(r.result.vectors[0]).toHaveLength(1536);
  });
});
