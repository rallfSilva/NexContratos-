import type { AiDraftSummary, AiDraftView, ReportIssuance } from '@nexmind/contracts';
import { AI_TERMS_VERSION } from '@nexmind/database/ai';
import type { AiProviders, FakeTextProvider } from '@nexmind/shared/ai';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';
import { AI_PROVIDERS } from './ai.service';

/** Fase 12, entrega 6: minutas assistidas, revisadas e exportadas pela pessoa. */
const CONTRATOS = 'contratos@norte.exemplo.invalid';
const GESTOR = 'gestor.saude@norte.exemplo.invalid';
const JURIDICO = 'juridico@norte.exemplo.invalid';

let t: InspectionTestApp;
let tenantId: string;
let fake: FakeTextProvider;
let limpeza: string;
let merenda: string;
let draft: AiDraftView;

beforeAll(async () => {
  t = await startInspectionTestApp({ AI_TEXT_PROVIDER: 'fake', AI_EMBEDDING_PROVIDER: 'fake' });
  tenantId = (
    await t.one<{ id: string }>(`select id from core.tenants where slug = 'exemplo-norte'`)
  ).id;
  fake = t.app.get<AiProviders>(AI_PROVIDERS).text as FakeTextProvider;
  limpeza = await t.contractOf('001/2026');
  merenda = await t.contractOf('014/2026');
  await t.owner.query(
    `insert into core.ai_tenant_settings (tenant_id, features, monthly_budget_brl, terms_version,
       terms_accepted_at) values ($1, '{minutas}', 100, $2, now())`,
    [tenantId, AI_TERMS_VERSION],
  );
  await t.owner.query(
    `insert into core.ai_model_prices (provider, model, currency, input_per_mtok, output_per_mtok,
       valid_from) values ('simulador', 'simulador-padrao', 'BRL', 1, 1, '2026-01-01'),
       ('simulador', 'simulador-completo', 'BRL', 1, 1, '2026-01-01')`,
  );
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

beforeEach(() => fake.reset());

describe('minutas assistidas do NexMind AI', () => {
  it('redige a partir dos registros, confere as citações e guarda o texto gerado', async () => {
    fake.respond(() =>
      [
        '## Assunto',
        '',
        'Comunicamos o registro referente ao contrato [F1] e pedimos manifestação [F99].',
        'Veja https://exemplo.invalid/x e o representante CPF 529.982.247-25.',
        '',
        'Prazo para resposta: [preencher: prazo em dias].',
      ].join('\n'),
    );
    const res = await t.post(CONTRATOS, '/v1/ai/drafts', {
      kind: 'comunicacao_contratada',
      contractIds: [limpeza],
      guidance: 'Tom cordial; pedir resposta por escrito.',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    draft = res.body as AiDraftView;
    expect(draft.title).toBe('Comunicação à contratada: contrato 001/2026');
    expect(draft.contracts).toEqual([{ id: limpeza, number: '001/2026' }]);
    expect(draft.version).toBe(1);
    expect(draft.edited).toBe(false);
    expect(draft.body).toBe(draft.generatedBody);
    expect(draft.body).toContain('[F1]');
    expect(draft.body).not.toContain('F99');
    expect(draft.body).toContain('[link removido]');
    expect(draft.body).toContain('***.***.***-25');
    expect(draft.body).not.toContain('529.982.247-25');
    expect(draft.flags).toMatchObject({ removedCitations: 1, removedLinks: 1, gaps: 1 });
    expect(draft.sources).toEqual([
      expect.objectContaining({ ref: 'F1', type: 'contrato', id: limpeza }),
    ]);
    expect(draft.notice).toMatch(/Nada é enviado/);
    // o que foi ao provedor: registros do sistema com referências e a orientação delimitada
    const sent = fake.sentText();
    expect(sent).toContain('"ref":"F1"');
    expect(sent).toContain('<orientacao>');
    expect(fake.calls[0]!.jsonSchema).toBeFalsy();
    const usage = await t.one<{ feature: string; operation: string }>(
      `select feature, operation from core.ai_requests order by created_at desc limit 1`,
    );
    expect(usage).toEqual({ feature: 'minutas', operation: 'comunicacao_contratada' });
    const audit = await t.one<{ n: number }>(
      `select count(*)::int as n from core.audit_logs
       where action = 'ai.draft.generated' and entity_id = $1`,
      [draft.id],
    );
    expect(audit.n).toBe(1);
  });

  it('edição gera nova versão, mantém o texto gerado e recusa versão desatualizada', async () => {
    const body = draft.body.replace('[preencher: prazo em dias]', '10 dias úteis');
    const res = await t.put(CONTRATOS, `/v1/ai/drafts/${draft.id}`, {
      title: 'Notificação sobre a limpeza',
      body,
      version: 1,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const edited = res.body as AiDraftView;
    expect(edited.version).toBe(2);
    expect(edited.edited).toBe(true);
    expect(edited.body).toContain('10 dias úteis');
    expect(edited.generatedBody).toBe(draft.generatedBody);
    expect(edited.flags.gaps).toBeUndefined();
    const stale = await t.put(CONTRATOS, `/v1/ai/drafts/${draft.id}`, {
      title: 'Outro título',
      body,
      version: 1,
    });
    expect(stale.status).toBe(409);
    // o texto gerado não muda nem direto no banco
    await expect(
      t.owner.query(
        `update contracts.ai_drafts set generated_body = 'x', version = version + 1 where id = $1`,
        [draft.id],
      ),
    ).rejects.toThrow(/texto gerado/);
    const list = await t.get(CONTRATOS, `/v1/ai/drafts?contractId=${limpeza}`);
    expect((list.body as AiDraftSummary[]).map((d) => d.id)).toContain(draft.id);
    draft = edited;
  });

  it('exporta a versão revisada pela central de relatórios, uma vez por versão', async () => {
    const res = await t.post(CONTRATOS, `/v1/ai/drafts/${draft.id}/export`, {});
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const issuance = res.body as ReportIssuance;
    expect(issuance.kind).toBe('minuta_ia');
    expect(issuance.status).toBe('pendente');
    const row = await t.one<{ filters: { body: string; draftVersion: number }; title: string }>(
      `select filters, title from contracts.report_issuances where id = $1`,
      [issuance.id],
    );
    expect(row.filters.draftVersion).toBe(2);
    expect(row.filters.body).toContain('10 dias úteis');
    expect(row.title).toBe('Minuta: Notificação sobre a limpeza');
    const events = await t.one<{ n: number }>(
      `select count(*)::int as n from core.outbox_events
       where event_type = 'contracts.report.requested' and payload->>'reportId' = $1`,
      [issuance.id],
    );
    expect(events.n).toBe(1);
    const again = await t.post(CONTRATOS, `/v1/ai/drafts/${draft.id}/export`, {});
    expect((again.body as ReportIssuance).id).toBe(issuance.id);
    const center = await t.get(CONTRATOS, `/v1/reports/issuances/${issuance.id}`);
    expect(center.status).toBe(200);
    expect((center.body as ReportIssuance).downloadable).toBe(true);
  });

  it('relatório de acompanhamento aceita vários contratos; as demais minutas, um', async () => {
    fake.respond(() => 'Relatório de acompanhamento dos contratos [F1] e [F2].');
    const res = await t.post(CONTRATOS, '/v1/ai/drafts', {
      kind: 'relatorio_acompanhamento',
      contractIds: [limpeza, merenda],
      periodStart: '2026-01-01',
      periodEnd: '2026-06-30',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const d = res.body as AiDraftView;
    expect(d.contracts.map((c) => c.number)).toEqual(['001/2026', '014/2026']);
    expect(d.sources).toHaveLength(2);
    expect(fake.calls[0]!.tier).toBe('completo');
    expect(fake.sentText()).toContain('Período de referência: 01/01/2026 a 30/06/2026');
    const many = await t.post(CONTRATOS, '/v1/ai/drafts', {
      kind: 'pedido_esclarecimento',
      contractIds: [limpeza, merenda],
    });
    expect(many.status).toBe(422);
  });

  it('sem permissão, fora do alcance, minuta de outra pessoa e funcionalidade desligada', async () => {
    const legal = await t.post(JURIDICO, '/v1/ai/drafts', {
      kind: 'comunicacao_contratada',
      contractIds: [limpeza],
    });
    expect(legal.status).toBe(403);
    const other = await t.get(GESTOR, `/v1/ai/drafts/${draft.id}`);
    expect(other.status).toBe(404);
    const outOfScope = await t.post(GESTOR, '/v1/ai/drafts', {
      kind: 'comunicacao_contratada',
      contractIds: [limpeza],
    });
    expect([403, 404]).toContain(outOfScope.status);
    expect(fake.calls).toHaveLength(0);
    await t.owner.query(
      `update core.ai_tenant_settings set features = '{assistente}' where tenant_id = $1`,
      [tenantId],
    );
    fake.respond(() => 'Texto [F1].');
    const off = await t.post(CONTRATOS, '/v1/ai/drafts', {
      kind: 'resumo_alteracoes',
      contractIds: [limpeza],
    });
    expect(off.status).toBe(409);
    expect(fake.calls).toHaveLength(0);
    await t.owner.query(
      `update core.ai_tenant_settings set features = '{minutas}' where tenant_id = $1`,
      [tenantId],
    );
  });
});
