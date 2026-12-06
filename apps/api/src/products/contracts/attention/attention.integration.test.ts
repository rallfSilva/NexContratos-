import type {
  AiAnalysisView,
  AiAttentionOutput,
  AttentionDashboard,
  AttentionPage,
  AttentionPointDetail,
} from '@nexmind/contracts';
import { AI_TERMS_VERSION } from '@nexmind/database/ai';
import type { AiProviders, FakeTextProvider } from '@nexmind/shared/ai';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AI_PROVIDERS } from '../ai/ai.service';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';

/** Fase 12, entrega 5: pontos de atenção (tratamento, alcance, painel e sugestão da IA). */
const CONTRATOS = 'contratos@norte.exemplo.invalid';
const GESTOR = 'gestor.saude@norte.exemplo.invalid';
const JURIDICO = 'juridico@norte.exemplo.invalid';
const SUL = 'admin@sul.exemplo.invalid';

let t: InspectionTestApp;
let tenantId: string;
let limpeza: string;
let fake: FakeTextProvider;
const ids: Record<string, string> = {};

async function point(
  key: string,
  values: { contractId?: string | null; level?: string; category?: string; rule?: string },
) {
  const { rows } = await t.owner.query<{ id: string }>(
    `insert into contracts.attention_points (tenant_id, origin, rule_code, subject_key, entity_type,
       entity_id, contract_id, category, level, title, criterion, evidence)
     values ($1, 'regra', $2, $3, $4, $5, $5, $6, $7, $8, 'Critério de teste', '{}')
     returning id`,
    [
      tenantId,
      values.rule ?? 'contrato_vencimento',
      key,
      values.contractId ? 'contrato' : 'periodo',
      values.contractId ?? null,
      values.category ?? 'prazo',
      values.level ?? 'moderado',
      `Ponto ${key}`,
    ],
  );
  ids[key] = rows[0]!.id;
  return rows[0]!.id;
}

beforeAll(async () => {
  t = await startInspectionTestApp({ AI_TEXT_PROVIDER: 'fake', AI_EMBEDDING_PROVIDER: 'fake' });
  tenantId = (
    await t.one<{ id: string }>(`select id from core.tenants where slug = 'exemplo-norte'`)
  ).id;
  limpeza = await t.contractOf('001/2026');
  fake = t.app.get<AiProviders>(AI_PROVIDERS).text as FakeTextProvider;
  await point(`contrato:${limpeza}`, { contractId: limpeza, level: 'alto' });
  await point('vencimentos:2027-03', { rule: 'concentracao_vencimentos', category: 'governanca' });
  await t.owner.query(
    `insert into core.ai_tenant_settings (tenant_id, features, monthly_budget_brl, terms_version,
       terms_accepted_at) values ($1, '{analise}', 100, $2, now())`,
    [tenantId, AI_TERMS_VERSION],
  );
  await t.owner.query(
    `insert into core.ai_model_prices (provider, model, currency, input_per_mtok, output_per_mtok,
       valid_from) values ('simulador', 'simulador-completo', 'BRL', 1, 1, '2026-01-01')`,
  );
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

describe('pontos de atenção', () => {
  it('lista no alcance da pessoa', async () => {
    const all = await t.get(CONTRATOS, '/v1/attention-points');
    expect(all.status, JSON.stringify(all.body)).toBe(200);
    // ponto de carteira (sem contrato) só para quem vê todos os contratos do órgão
    expect((all.body as AttentionPage).items.map((p) => p.id)).toEqual([
      ids[`contrato:${limpeza}`],
    ]);
    const item = (all.body as AttentionPage).items.find((p) => p.contract)!;
    expect(item).toMatchObject({ href: `/contratos/${limpeza}`, level: 'alto' });
    // gestor da saúde não vê o contrato da limpeza nem a carteira inteira
    const gestor = await t.get(GESTOR, '/v1/attention-points');
    expect(gestor.status).toBe(200);
    expect((gestor.body as AttentionPage).items).toEqual([]);
    const detail = await t.get(GESTOR, `/v1/attention-points/${ids[`contrato:${limpeza}`]}`);
    expect(detail.status).toBe(404);
    // órgão sem o módulo de gestão de riscos
    expect((await t.get(SUL, '/v1/attention-points')).status).toBe(403);
  });

  it('assume, comenta e descarta com justificativa, com histórico e auditoria', async () => {
    const id = ids[`contrato:${limpeza}`]!;
    const a = await t.post(CONTRATOS, `/v1/attention-points/${id}/actions`, { action: 'assumir' });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(a.body as AttentionPointDetail).toMatchObject({
      status: 'em_tratamento',
      responsible: expect.objectContaining({ name: expect.any(String) }),
      can: { manage: true },
    });
    const short = await t.post(CONTRATOS, `/v1/attention-points/${id}/actions`, {
      action: 'descartar',
      note: 'curto',
    });
    expect(short.status).toBe(422);
    const noPerm = await t.post(JURIDICO, `/v1/attention-points/${id}/actions`, {
      action: 'comentar',
      note: 'Comentário do jurídico.',
    });
    expect(noPerm.status).toBe(403);
    const d = await t.post(CONTRATOS, `/v1/attention-points/${id}/actions`, {
      action: 'descartar',
      note: 'Prorrogação já em instrução no processo 2026.0001.',
    });
    expect(d.status).toBe(201);
    const view = d.body as AttentionPointDetail;
    expect(view.status).toBe('descartado');
    expect(view.closedAt).not.toBeNull();
    expect(view.events.map((e) => e.kind)).toEqual(['assumido', 'descartado']);
    const again = await t.post(CONTRATOS, `/v1/attention-points/${id}/actions`, {
      action: 'resolver',
      note: 'Tentando resolver depois de descartado.',
    });
    expect(again.status).toBe(409);
    const audit = await t.one<{ n: number }>(
      `select count(*)::int as n from core.audit_logs
       where action = 'attention_point.descartar' and entity_id = $1`,
      [id],
    );
    expect(audit.n).toBe(1);
    await expect(
      t.owner.query(`update contracts.attention_points set status = 'aberto' where id = $1`, [id]),
    ).rejects.toThrow();
  });

  it('painel: contagens e tempo médio só com histórico', async () => {
    const res = await t.get(CONTRATOS, '/v1/attention-points/dashboard');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const d = res.body as AttentionDashboard;
    expect(d.open).toBe(0);
    expect(d.byStatus).toEqual([{ status: 'descartado', total: 1 }]);
    expect(d.evolution).toHaveLength(12);
    expect(d.averageTreatmentDays).toBeNull();
  });

  it('sugestão da IA só vira ponto quando aceita', async () => {
    await t.owner.query(
      `insert into contracts.contract_occurrences (tenant_id, contract_id, type, category,
         description, identified_on, severity)
       values ($1, $2, 'nao_conformidade', 'entrega_incompleta', 'Falta de material de limpeza nas escolas, terceira vez no mês.',
         current_date, 'media')`,
      [tenantId, limpeza],
    );
    fake.respond(() =>
      JSON.stringify({
        sugestoes: [
          {
            titulo: 'Falta recorrente de material',
            categoria: 'execucao',
            nivel: 'alto',
            texto: 'A falta de material se repete.',
            refs: ['O1'],
            providencia: 'Notificar a contratada.',
            confianca: 'media',
          },
          {
            titulo: 'Sem fonte',
            categoria: 'prazo',
            nivel: 'baixo',
            texto: 'Inventado.',
            refs: ['T50'],
            providencia: '',
            confianca: 'baixa',
          },
        ],
      }),
    );
    const res = await t.post(CONTRATOS, '/v1/ai/analyses', {
      kind: 'pontos_atencao',
      entityType: 'contrato',
      entityId: limpeza,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const a = res.body as AiAnalysisView;
    const out = a.output as AiAttentionOutput;
    expect(out.suggestions).toHaveLength(1);
    expect(out.suggestions[0]).toMatchObject({
      title: 'Falta recorrente de material',
      refs: ['O1'],
    });
    expect(a.sources[0]).toMatchObject({ ref: 'O1', type: 'ocorrencia' });
    expect(fake.sentText()).toContain('<conteudo_nao_confiavel>');
    // ainda não é ponto
    const before = await t.get(CONTRATOS, '/v1/attention-points?origin=ia');
    expect((before.body as AttentionPage).total).toBe(0);
    const ok = await t.post(CONTRATOS, '/v1/attention-points/accept', {
      analysisId: a.id,
      index: 0,
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body as AttentionPointDetail).toMatchObject({
      origin: 'ia',
      level: 'alto',
      category: 'execucao',
      confidence: 'media',
      analysisId: a.id,
      contract: expect.objectContaining({ id: limpeza }),
    });
    expect((ok.body as AttentionPointDetail).sources[0]).toMatchObject({ ref: 'O1' });
    const dup = await t.post(CONTRATOS, '/v1/attention-points/accept', {
      analysisId: a.id,
      index: 0,
    });
    expect(dup.status).toBe(409);
    const view = await t.get(CONTRATOS, `/v1/ai/analyses/${a.id}`);
    expect((view.body as AiAnalysisView).accepted).toEqual([
      { index: 0, pointId: (ok.body as AttentionPointDetail).id },
    ]);
  });
});
