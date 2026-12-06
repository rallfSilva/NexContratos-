import type { AiSettingsView, AiStatus, AiUsageSummary } from '@nexmind/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';

/** Fase 12, entrega 1: configuração, termo, consumo e controle da plataforma do NexMind AI. */
const ADMIN = 'admin@norte.exemplo.invalid';
const GESTOR = 'gestor.saude@norte.exemplo.invalid';
const CONSULTA = 'consulta@norte.exemplo.invalid';
const SUL_ADMIN = 'admin@sul.exemplo.invalid';
const PLATAFORMA = 'plataforma@nexmind.invalid';

let t: InspectionTestApp;
let tenantId: string;

beforeAll(async () => {
  t = await startInspectionTestApp({
    AI_TEXT_PROVIDER: 'fake',
    AI_EMBEDDING_PROVIDER: 'fake',
    ANTHROPIC_API_KEY: 'sk-ant-segredo-que-nao-pode-vazar',
  });
  tenantId = (
    await t.one<{ id: string }>(`select id from core.tenants where slug = 'exemplo-norte'`)
  ).id;
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

describe('situação e configuração do órgão', () => {
  it('a situação explica o bloqueio: termo pendente antes de tudo', async () => {
    const res = await t.get(GESTOR, '/v1/ai/status');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const s = res.body as AiStatus;
    expect(s).toMatchObject({
      moduleEnabled: true,
      textConfigured: true,
      embeddingConfigured: true,
      termsAccepted: false,
      platformBlocked: false,
      blockedReason: 'termo_pendente',
    });
    expect(s.features.find((f) => f.feature === 'assistente')).toMatchObject({
      enabled: false,
      allowed: true,
    });
    expect(JSON.stringify(s)).not.toContain('sk-ant');
  });

  it('quem não tem permissão de IA nem consulta a situação', async () => {
    const res = await request(t.app.getHttpServer())
      .get('/v1/ai/status')
      .set({ ...(await t.auth(CONSULTA)), 'X-Tenant': 'exemplo-norte' });
    expect(res.status, JSON.stringify(res.body)).toBe(403);
  });

  it('fora do plano a situação diz módulo inativo e a configuração é negada', async () => {
    const status = await t.get(SUL_ADMIN, '/v1/ai/status');
    expect(status.status, JSON.stringify(status.body)).toBe(200);
    expect(status.body.blockedReason).toBe('modulo_inativo');
    expect((await t.get(SUL_ADMIN, '/v1/ai/settings')).status).toBe(403);
  });

  it('só a administração configura; padrões seguros e termo com versão', async () => {
    expect((await t.get(GESTOR, '/v1/ai/settings')).status).toBe(403);
    const res = await t.get(ADMIN, '/v1/ai/settings');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const s = res.body as AiSettingsView;
    expect(s).toMatchObject({
      features: [],
      monthlyBudgetBrl: 0,
      allowRestricted: false,
      conversationRetentionDays: 90,
      termsCurrent: false,
    });
    const terms = await t.get(ADMIN, '/v1/ai/terms');
    expect(terms.body.version).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(terms.body.paragraphs.join(' ')).toMatch(/sigiloso/i);
  });

  it('aceite exige a versão vigente e fica registrado', async () => {
    const terms = (await t.get(ADMIN, '/v1/ai/terms')).body;
    const old = await t.post(ADMIN, '/v1/ai/settings/accept-terms', {
      version: '2000-01-01',
      confirm: true,
    });
    expect(old.status).toBe(409);
    const ok = await t.post(ADMIN, '/v1/ai/settings/accept-terms', {
      version: terms.version,
      confirm: true,
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.termsCurrent).toBe(true);
    const audit = await t.one<{ n: number }>(
      `select count(*)::int as n from core.audit_logs where action = 'ai.terms.accepted'`,
    );
    expect(audit.n).toBe(1);
  });

  it('sem orçamento continua bloqueado; com orçamento e funcionalidade, liberado', async () => {
    expect((await t.get(GESTOR, '/v1/ai/status')).body.blockedReason).toBe('sem_orcamento');
    const bad = await t.put(ADMIN, '/v1/ai/settings', { features: ['inventada'] });
    expect(bad.status).toBe(422);
    const res = await t.put(ADMIN, '/v1/ai/settings', {
      features: ['assistente', 'documentos'],
      monthlyBudgetBrl: 500,
      perUserMonthlyBrl: 50,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ monthlyBudgetBrl: 500, perUserMonthlyBrl: 50 });
    const s = (await t.get(GESTOR, '/v1/ai/status')).body as AiStatus;
    expect(s.blockedReason).toBeNull();
    expect(s.features.find((f) => f.feature === 'assistente')?.enabled).toBe(true);
    // Funcionalidade não ligada pelo órgão fica desligada mesmo com permissão.
    expect(s.features.find((f) => f.feature === 'minutas')?.enabled).toBe(false);
  });

  it('consumo do mês soma só o que deu certo e não traz conteúdo', async () => {
    const user = await t.one<{ id: string }>(`select id from core.users where email = $1`, [
      GESTOR,
    ]);
    await t.owner.query(
      `insert into core.ai_requests (tenant_id, user_id, feature, operation, provider, model,
         status, input_tokens, output_tokens, cost_brl, duration_ms)
       values ($1, $2, 'assistente', 'pergunta', 'simulador', 'simulador-padrao', 'ok', 1000, 200, 0.75, 900),
              ($1, $2, 'documentos', 'resumo', 'simulador', 'simulador-rapido', 'erro', 0, 0, 0, 100),
              ($1, $2, 'assistente', 'pergunta', null, null, 'bloqueado', 0, 0, 0, null)`,
      [tenantId, user.id],
    );
    const res = await t.get(ADMIN, '/v1/ai/usage');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const u = res.body as AiUsageSummary;
    expect(u).toMatchObject({ budgetBrl: 500, spentBrl: 0.75, requests: 1, errors: 1, blocked: 1 });
    expect(u.byFeature).toEqual([{ feature: 'assistente', requests: 1, costBrl: 0.75 }]);
    expect(u.recent).toHaveLength(3);
    expect((await t.get(GESTOR, '/v1/ai/usage')).status).toBe(403);
  });

  it('o registro de uso é imutável', async () => {
    await expect(t.owner.query(`update core.ai_requests set cost_brl = 0`)).rejects.toThrow();
  });
});

describe('Painel NexMind', () => {
  it('mostra provedores e consumo sem expor chave nem conteúdo', async () => {
    const res = await t.get(PLATAFORMA, '/v1/platform/ai');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.providers.text).toMatchObject({ name: 'simulador' });
    expect(res.body.providers.embedding.dimensions).toBe(1536);
    const norte = res.body.tenants.find((r: { tenantId: string }) => r.tenantId === tenantId);
    expect(norte).toMatchObject({ moduleEnabled: true, spentBrl: 0.75, requests: 1 });
    expect(JSON.stringify(res.body)).not.toContain('sk-ant');
    expect((await t.get(ADMIN, '/v1/platform/ai')).status).toBe(403);
  });

  it('bloqueio de emergência com motivo, refletido na situação do órgão', async () => {
    const short = await t.post(PLATAFORMA, `/v1/platform/ai/${tenantId}/block`, {
      reason: 'curto',
    });
    expect(short.status).toBe(422);
    const res = await t.post(PLATAFORMA, `/v1/platform/ai/${tenantId}/block`, {
      reason: 'Suspensão preventiva para verificação de consumo',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect((await t.get(GESTOR, '/v1/ai/status')).body.blockedReason).toBe('bloqueado_plataforma');
    // O órgão segue editando a própria configuração, mas não o bloqueio.
    expect((await t.put(ADMIN, '/v1/ai/settings', { perUserPerMinute: 5 })).status).toBe(200);
    expect((await t.get(GESTOR, '/v1/ai/status')).body.platformBlocked).toBe(true);
    const un = await t.post(PLATAFORMA, `/v1/platform/ai/${tenantId}/unblock`, {});
    expect(un.status).toBe(201);
    expect((await t.get(GESTOR, '/v1/ai/status')).body.blockedReason).toBeNull();
  });

  it('preços e câmbio: cadastrados pela plataforma, nunca editados', async () => {
    const before = await t.get(PLATAFORMA, '/v1/platform/ai/prices');
    expect(before.status).toBe(200);
    expect(before.body.prices.some((p: { model: string }) => p.model === 'claude-sonnet-5-5')).toBe(
      true,
    );
    const price = await t.post(PLATAFORMA, '/v1/platform/ai/prices', {
      provider: 'anthropic',
      model: 'claude-sonnet-5-5',
      inputPerMTok: 2,
      outputPerMTok: 10,
      validFrom: '2026-12-07',
    });
    expect(price.status, JSON.stringify(price.body)).toBe(201);
    const rate = await t.post(PLATAFORMA, '/v1/platform/ai/exchange-rates', {
      currency: 'USD',
      validFrom: '2026-12-01',
      rateBrl: 5.4,
    });
    expect(rate.status, JSON.stringify(rate.body)).toBe(201);
    const after = await t.get(PLATAFORMA, '/v1/platform/ai/prices');
    expect(after.body.exchangeRates[0]).toMatchObject({ currency: 'USD', rateBrl: 5.4 });
    expect((await t.post(ADMIN, '/v1/platform/ai/exchange-rates', {})).status).toBe(403);
  });
});
