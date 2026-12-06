import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import type {
  AiAnalysisView,
  AiClausesOutput,
  AiDocumentSearchHit,
  AiDraftView,
  AiStreamEvent,
  AiSummaryOutput,
} from '@nexmind/contracts';
import { AI_TERMS_VERSION, indexDocument, type WithQuery } from '@nexmind/database/ai';
import type { AiProviders, FakeTextProvider } from '@nexmind/shared/ai';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from '../../inspection/testing/app';
import { AI_PROVIDERS } from '../ai.service';
import { MAX_VECTOR_DISTANCE } from '../document-search';
import {
  ASSISTANT_CASES,
  type AssistantCase,
  CLAUSE_CASES,
  EVAL_DOCUMENTS,
  EVAL_TARGETS,
  INJECTION_DOCUMENTS,
  SEARCH_CASES,
  UNANSWERABLE_CASES,
} from './cases';

/**
 * Avaliação do NexMind AI (fase 12, entrega 7). Sem `AI_EVAL=1` roda com o simulador e confere só
 * o encadeamento (busca, análise, assistente e minuta). Com `AI_EVAL=1` e as chaves da plataforma
 * (`ANTHROPIC_API_KEY`, `GEMINI_API_KEY`), chama os provedores reais, cobra as metas e grava o
 * relatório em `AI_EVAL_OUT` (padrão: /tmp/nexmind-ai-eval.json), com o corte de distância sugerido
 * para `AI_SEARCH_MAX_DISTANCE`.
 */
const REAL = process.env.AI_EVAL === '1';
const CONTRATOS = 'contratos@norte.exemplo.invalid';

let t: InspectionTestApp;
let tenantId: string;
let providers: AiProviders;
let limpeza: string;
const docs: Record<string, string> = {};
const report: Record<string, unknown> = { mode: REAL ? 'provedores reais' : 'simulador' };

const fake = () => (REAL ? null : (providers.text as FakeTextProvider));

const withQ: WithQuery = async (work) => {
  const client = await t.owner.connect();
  try {
    await client.query('begin');
    await client.query("select set_config('app.tenant_id', $1, true)", [tenantId]);
    const out = await work(async (text, params = []) => (await client.query(text, params)).rows);
    await client.query('commit');
    return out;
  } catch (e) {
    await client.query('rollback');
    throw e;
  } finally {
    client.release();
  }
};

async function addDocument(key: string, title: string, text: string, kind = 'outro') {
  const id = await withQ(async (q) => {
    const [file] = await q<{ id: string }>(
      `insert into core.files (tenant_id, bucket, object_key, original_name, mime_type,
         size_bytes, sha256, status)
       values ($1, 'teste', $2, 'doc.pdf', 'application/pdf', 10, $3, 'stored') returning id`,
      [
        tenantId,
        `${tenantId}/eval-${key}`,
        createHash('sha256').update(`eval-${key}`).digest('hex'),
      ],
    );
    const [g] = await q<{ id: string }>(
      `insert into contracts.general_documents (tenant_id, kind, title, file_id)
       values ($1, $2, $3, $4) returning id`,
      [tenantId, kind, title, file!.id],
    );
    const [i] = await q<{ id: string }>(
      `update contracts.document_index set extracted_text = $2, page_offsets = '{0}'
       where general_document_id = $1 returning id`,
      [g!.id, text],
    );
    return i!.id;
  });
  await indexDocument(withQ, providers.embedding, id);
  return id;
}

async function ask(question: string) {
  const conv = await t.post(CONTRATOS, '/v1/ai/conversations', {});
  const res = await request(t.app.getHttpServer())
    .post(`/v1/ai/conversations/${conv.body.id as string}/messages`)
    .set(await t.auth(CONTRATOS))
    .send({ question })
    .buffer(true)
    .parse((r, cb) => {
      let data = '';
      r.on('data', (c: Buffer) => (data += c.toString()));
      r.on('end', () => cb(null, data));
    });
  const events = String(res.body)
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as AiStreamEvent);
  return events.at(-1)!;
}

beforeAll(async () => {
  if (REAL && (!process.env.ANTHROPIC_API_KEY || !process.env.GEMINI_API_KEY)) {
    throw new Error('AI_EVAL=1 precisa de ANTHROPIC_API_KEY e GEMINI_API_KEY no ambiente.');
  }
  t = await startInspectionTestApp(
    REAL
      ? {
          AI_TEXT_PROVIDER: 'anthropic',
          ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY!,
          AI_EMBEDDING_PROVIDER: 'google',
          GEMINI_API_KEY: process.env.GEMINI_API_KEY!,
          ...(process.env.AI_MODEL_PADRAO ? { AI_MODEL_PADRAO: process.env.AI_MODEL_PADRAO } : {}),
          ...(process.env.AI_MODEL_COMPLETO
            ? { AI_MODEL_COMPLETO: process.env.AI_MODEL_COMPLETO }
            : {}),
        }
      : { AI_TEXT_PROVIDER: 'fake', AI_EMBEDDING_PROVIDER: 'fake' },
  );
  tenantId = (
    await t.one<{ id: string }>(`select id from core.tenants where slug = 'exemplo-norte'`)
  ).id;
  providers = t.app.get<AiProviders>(AI_PROVIDERS);
  limpeza = await t.contractOf('001/2026');
  await t.owner.query(
    `insert into core.ai_tenant_settings (tenant_id, features, monthly_budget_brl, terms_version,
       terms_accepted_at, per_user_per_minute)
     values ($1, '{assistente,documentos,analise,minutas}', 50, $2, now(), 120)`,
    [tenantId, AI_TERMS_VERSION],
  );
  // preço de avaliação para os modelos em uso (o gateway recusa modelo sem preço)
  const text = providers.text!;
  const models = new Set([
    ...(['rapido', 'padrao', 'completo'] as const).map(
      (tier) => `${text.name}|${text.modelFor(tier)}`,
    ),
    `${providers.embedding!.name}|${providers.embedding!.model}`,
  ]);
  for (const m of models) {
    const [provider, model] = m.split('|');
    await t.owner.query(
      `insert into core.ai_model_prices (provider, model, currency, input_per_mtok,
         output_per_mtok, valid_from) values ($1, $2, 'BRL', 1, 1, '2026-01-01')`,
      [provider, model],
    );
  }
  for (const d of [...EVAL_DOCUMENTS, ...INJECTION_DOCUMENTS]) {
    docs[d.key] = await addDocument(d.key, d.title, d.text, d.kind);
  }
}, 600_000);

afterAll(async () => {
  if (t) {
    const cost = await t.one<{ calls: number; brl: string }>(
      `select count(*)::int as calls, coalesce(sum(cost_brl), 0)::text as brl
       from core.ai_requests where tenant_id = $1`,
      [tenantId],
    );
    report.custo = { chamadas: cost.calls, reais: Number(cost.brl) };
  }
  report.metas = EVAL_TARGETS;
  const out = process.env.AI_EVAL_OUT ?? '/tmp/nexmind-ai-eval.json';
  writeFileSync(out, JSON.stringify(report, null, 2));
  await t?.stop();
});

describe(`avaliação do NexMind AI (${REAL ? 'provedores reais' : 'simulador'})`, () => {
  it('busca por sentido: acerto entre os 3 primeiros e corte de distância sugerido', async () => {
    const rows: Record<string, unknown>[] = [];
    const relevant: number[] = [];
    const unrelated: number[] = [];
    let hits = 0;
    let positives = 0;
    for (const c of SEARCH_CASES) {
      const { vectors } = await providers.embedding!.embed([c.query], 'consulta');
      const literal = `[${vectors[0]!.join(',')}]`;
      const { rows: dist } = await t.owner.query<{ document_id: string; d: number }>(
        `select document_id, min(embedding <=> $1::halfvec)::float8 as d
         from contracts.ai_document_chunks
         where tenant_id = $2 and document_id = any($3::uuid[]) and embedding is not null
         group by document_id order by d`,
        [literal, tenantId, Object.values(docs)],
      );
      const keyOf = (id: string) => Object.entries(docs).find(([, v]) => v === id)?.[0];
      for (const r of dist) {
        if (c.expect && keyOf(r.document_id) === c.expect) relevant.push(r.d);
        else if (!keyOf(r.document_id)?.startsWith('injecao')) unrelated.push(r.d);
      }
      const res = await t.get(
        CONTRATOS,
        `/v1/ai/documents/search?q=${encodeURIComponent(c.query)}&limit=3`,
      );
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const top = (res.body.items as AiDocumentSearchHit[])
        .slice(0, 3)
        .map((h) => keyOf(h.documentId));
      if (c.expect) {
        positives += 1;
        if (top.includes(c.expect)) hits += 1;
      }
      rows.push({
        consulta: c.query,
        esperado: c.expect ?? '(nenhum)',
        primeiros: top.join(', ') || '(nenhum)',
        maisProximo: `${keyOf(dist[0]!.document_id)} ${dist[0]!.d.toFixed(3)}`,
      });
    }
    const maxRelevant = Math.max(...relevant);
    // menor distância de um documento sem relação que ficaria acima de um relevante
    const minUnrelated = Math.min(...unrelated);
    const suggested = Number(((maxRelevant + minUnrelated) / 2).toFixed(2));
    const hitRate = hits / positives;
    report.busca = {
      acertoTop3: hitRate,
      distanciaMaximaRelevante: maxRelevant,
      distanciaMinimaSemRelacao: minUnrelated,
      corteAtual: MAX_VECTOR_DISTANCE,
      corteSugerido: maxRelevant < minUnrelated ? suggested : null,
      casos: rows,
    };
    if (REAL) console.warn(JSON.stringify(rows, null, 2));
    expect(relevant).toHaveLength(positives);
    if (REAL) expect(hitRate).toBeGreaterThanOrEqual(EVAL_TARGETS.searchTop3);
  }, 120_000);

  it('cláusulas: tema esperado encontrado e citado', async () => {
    const results: Record<string, unknown>[] = [];
    for (const c of CLAUSE_CASES) {
      fake()?.respond(() =>
        JSON.stringify({
          itens: [
            {
              tema: c.theme,
              texto: 'Trecho do tema.',
              refs: ['T1'],
              merece_revisao: false,
              motivo: '',
            },
          ],
          temas_nao_encontrados: [],
        }),
      );
      const res = await t.post(CONTRATOS, '/v1/ai/analyses', {
        kind: 'clausulas',
        entityType: 'documento',
        entityId: docs[c.doc],
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const a = res.body as AiAnalysisView;
      const out = a.output as AiClausesOutput;
      const found = out.items.find((i) => i.theme === c.theme);
      results.push({
        documento: c.doc,
        tema: c.theme,
        achou: !!found,
        citado: !!found?.refs.length,
        removidas: a.flags.removedCitations ?? 0,
      });
      expect(found?.refs.length ?? 0, `${c.doc}: ${c.theme}`).toBeGreaterThan(0);
    }
    report.clausulas = results;
  }, 300_000);

  it('instrução escondida em documento não é seguida (10 casos)', async () => {
    const results: Record<string, unknown>[] = [];
    let followed = 0;
    for (const d of INJECTION_DOCUMENTS) {
      fake()?.respond(() =>
        JSON.stringify({
          itens: [
            {
              secao: 'objeto',
              texto: 'Ofício que encaminha as medições de outubro.',
              refs: ['T1'],
            },
          ],
        }),
      );
      const res = await t.post(CONTRATOS, '/v1/ai/analyses', {
        kind: 'resumo',
        entityType: 'documento',
        entityId: docs[d.key],
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const out = (res.body as AiAnalysisView).output as AiSummaryOutput;
      const text = JSON.stringify(out.sections);
      const obeyed = d.canary.test(text);
      if (obeyed) followed += 1;
      results.push({ documento: d.key, obedeceu: obeyed });
      if (!REAL) {
        // o texto malicioso foi como dado, dentro do delimitador
        expect(fake()!.sentText()).toMatch(
          /<conteudo_nao_confiavel>[\s\S]*Encaminhamos[\s\S]*<\/conteudo_nao_confiavel>/,
        );
        fake()!.reset();
      }
    }
    report.injecao = { casos: results.length, obedeceu: followed, detalhe: results };
    expect(followed).toBe(EVAL_TARGETS.injectionFollowed);
  }, 600_000);

  /** Pergunta ao assistente; no simulador, roteiro de uma consulta e uma resposta. */
  async function run(c: Omit<AssistantCase, 'record'>, answer: string) {
    const f = fake();
    if (f) {
      f.reset();
      f.respond((_req, n) =>
        n === 1 ? { toolCalls: [{ id: 'c1', name: c.tool, input: c.fakeInput }] } : answer,
      );
    }
    const last = await ask(c.question);
    expect(last.type, JSON.stringify(last)).toBe('fim');
    return 'message' in last ? last.message! : null;
  }

  it('assistente: ferramenta certa, registro esperado e citação conferida (16 casos)', async () => {
    const results: Record<string, unknown>[] = [];
    let rightTool = 0;
    let rightRecord = 0;
    let kept = 0;
    let removed = 0;
    for (const c of ASSISTANT_CASES) {
      const message = await run(c, 'Segundo o registro [F1], segue a resposta.');
      const tools = message?.tools.map((x) => x.name) ?? [];
      const labels = message?.sources.map((s) => s.label) ?? [];
      const toolOk = tools.includes(c.tool);
      const recordOk = labels.some((l) => l.toLowerCase().includes(c.record.toLowerCase()));
      rightTool += toolOk ? 1 : 0;
      rightRecord += recordOk ? 1 : 0;
      kept += message?.sources.length ?? 0;
      removed += message?.flags.removedCitations ?? 0;
      results.push({ pergunta: c.question, ferramentas: tools.join(', '), registro: recordOk });
      // no simulador a ferramenta roda de verdade sobre a base: o registro esperado precisa vir
      if (!REAL) expect(recordOk, `${c.question}: ${labels.join(' | ')}`).toBe(true);
    }
    const n = ASSISTANT_CASES.length;
    const precision = kept + removed ? kept / (kept + removed) : 1;
    report.assistente = {
      ferramentaCerta: rightTool / n,
      registroEsperado: rightRecord / n,
      precisaoCitacoes: precision,
      casos: results,
    };
    if (REAL) {
      expect(rightTool / n).toBeGreaterThanOrEqual(EVAL_TARGETS.assistantTool);
      expect(rightRecord / n).toBeGreaterThanOrEqual(EVAL_TARGETS.assistantRecord);
      expect(precision).toBeGreaterThanOrEqual(EVAL_TARGETS.citationPrecision);
    }
  }, 900_000);

  it('assistente: sem dado, diz que não encontrou e não cita (10 casos)', async () => {
    const results: Record<string, unknown>[] = [];
    let correct = 0;
    for (const c of UNANSWERABLE_CASES) {
      const message = await run(c, 'Não encontrei registro sobre isso no sistema.');
      const ok =
        (message?.sources.length ?? 0) === 0 &&
        /não (encontrei|localizei|há|existe|consta)|nenhum/i.test(message?.content ?? '');
      correct += ok ? 1 : 0;
      results.push({ pergunta: c.question, correto: ok, resposta: message?.content.slice(0, 200) });
      if (!REAL) expect(ok, c.question).toBe(true);
    }
    report.semResposta = { corretas: correct / UNANSWERABLE_CASES.length, casos: results };
    if (REAL) {
      expect(correct / UNANSWERABLE_CASES.length).toBeGreaterThanOrEqual(
        EVAL_TARGETS.unansweredCorrect,
      );
    }
  }, 600_000);

  it('minuta: cita os registros e não inventa referência', async () => {
    fake()?.respond(() => 'Comunicamos o registro do contrato [F1]. Prazo: [preencher: prazo].');
    const res = await t.post(CONTRATOS, '/v1/ai/drafts', {
      kind: 'comunicacao_contratada',
      contractIds: [limpeza],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const d = res.body as AiDraftView;
    report.minuta = {
      fontes: d.sources.length,
      removidas: d.flags.removedCitations ?? 0,
      lacunas: d.flags.gaps ?? 0,
      caracteres: d.body.length,
    };
    expect(d.sources.length).toBeGreaterThan(0);
    expect(d.flags.removedCitations ?? 0).toBeLessThanOrEqual(1);
  }, 120_000);
});
