import { createHash } from 'node:crypto';
import type {
  AiAnalysisView,
  AiClausesOutput,
  AiComparisonOutput,
  AiExtractionOutput,
  AiSummaryOutput,
  DocumentProcessing,
} from '@nexmind/contracts';
import { AI_TERMS_VERSION, type WithQuery } from '@nexmind/database/ai';
import type { AiProviders, FakeTextProvider } from '@nexmind/shared/ai';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type InspectionTestApp, startInspectionTestApp } from '../inspection/testing/app';
import { AI_PROVIDERS } from './ai.service';

/** Fase 12, entrega 4: resumo, cláusulas, comparação de versões e sugestão de campos. */
const CONTRATOS = 'contratos@norte.exemplo.invalid';
const GESTOR = 'gestor.saude@norte.exemplo.invalid';

let t: InspectionTestApp;
let tenantId: string;
let fake: FakeTextProvider;
let limpeza: string;
const docs: Record<string, string> = {};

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

const V1 = [
  'CLÁUSULA PRIMEIRA - DO OBJETO',
  'Prestação de serviços contínuos de limpeza predial nas escolas municipais.',
  'CLÁUSULA SEGUNDA - DO VALOR',
  'O valor global do contrato é de R$ 480.000,00, pago em parcelas mensais.',
  'CLÁUSULA TERCEIRA - DAS PENALIDADES',
  'Pelo atraso, multa a ser definida pela Administração.',
  'Contratada: Limpa Bem Ltda., CNPJ 11.222.333/0001-81, representada por João, CPF 529.982.247-25.',
  'Assinado em 10/03/2026, processo administrativo nº 2026.0001.',
].join('\n');

const V2 = V1.replace('R$ 480.000,00', 'R$ 520.000,00').concat(
  '\nCLÁUSULA QUARTA - DA GARANTIA\nGarantia de 5% do valor do contrato.',
);

let seq = 0;
async function contractDoc(
  title: string,
  text: string,
  opts: { kind?: string; supersedes?: string; version?: number; access?: string } = {},
) {
  seq += 1;
  return withQ(async (q) => {
    const [file] = await q<{ id: string }>(
      `insert into core.files (tenant_id, bucket, object_key, original_name, mime_type,
         size_bytes, sha256, status)
       values ($1, 'teste', $2, 'doc.pdf', 'application/pdf', 10, $3, 'stored') returning id`,
      [
        tenantId,
        `${tenantId}/analise-${seq}`,
        createHash('sha256').update(`a${seq}`).digest('hex'),
      ],
    );
    const prev = opts.supersedes
      ? (
          await q<{ id: string }>(
            `select contract_document_id as id from contracts.document_index where id = $1`,
            [opts.supersedes],
          )
        )[0]!.id
      : null;
    const [d] = await q<{ id: string }>(
      `insert into contracts.contract_documents (tenant_id, contract_id, kind, title, file_id,
         version, supersedes_id)
       values ($1, $2, $3, $4, $5, $6, $7) returning id`,
      [
        tenantId,
        limpeza,
        opts.kind ?? 'contrato_assinado',
        title,
        file!.id,
        opts.version ?? 1,
        prev,
      ],
    );
    if (opts.supersedes) {
      await q(`update contracts.contract_documents set status = 'superseded' where id = $1`, [
        prev,
      ]);
    }
    const [i] = await q<{ id: string }>(
      `update contracts.document_index set extracted_text = $2, page_offsets = '{0}',
         access_level = coalesce($3, access_level),
         access_basis = case when $3 is null then access_basis else 'Hipótese legal de teste' end
       where contract_document_id = $1 returning id`,
      [d!.id, text, opts.access ?? null],
    );
    return i!.id;
  });
}

const analyze = (email: string, body: Record<string, unknown>) =>
  t.post(email, '/v1/ai/analyses', body);

beforeAll(async () => {
  t = await startInspectionTestApp({ AI_TEXT_PROVIDER: 'fake', AI_EMBEDDING_PROVIDER: 'fake' });
  tenantId = (
    await t.one<{ id: string }>(`select id from core.tenants where slug = 'exemplo-norte'`)
  ).id;
  fake = t.app.get<AiProviders>(AI_PROVIDERS).text as FakeTextProvider;
  limpeza = await t.contractOf('001/2026');
  await t.owner.query(
    `insert into core.ai_tenant_settings (tenant_id, features, monthly_budget_brl, terms_version,
       terms_accepted_at) values ($1, '{analise}', 100, $2, now())`,
    [tenantId, AI_TERMS_VERSION],
  );
  await t.owner.query(
    `insert into core.ai_model_prices (provider, model, currency, input_per_mtok, output_per_mtok,
       valid_from) values ('simulador', 'simulador-padrao', 'BRL', 1, 1, '2026-01-01'),
       ('simulador', 'simulador-completo', 'BRL', 1, 1, '2026-01-01')`,
  );
  docs.v1 = await contractDoc('Contrato 001/2026', V1);
  docs.v2 = await contractDoc('Contrato 001/2026', V2, { supersedes: docs.v1, version: 2 });
}, 180_000);

afterAll(async () => {
  await t?.stop();
});

beforeEach(() => fake.reset());

describe('análises do NexMind AI', () => {
  it('resumo do contrato: dados do sistema, itens com trecho conferido e CPF mascarado', async () => {
    fake.respond(() =>
      JSON.stringify({
        itens: [
          {
            secao: 'penalidades',
            texto: 'Multa por atraso sem percentual definido.',
            refs: ['T1'],
          },
          { secao: 'prazos', texto: 'Item inventado.', refs: ['T99'] },
          { secao: 'objeto', texto: 'Limpeza predial nas escolas.', refs: ['t1', 'T7'] },
        ],
      }),
    );
    const res = await analyze(CONTRATOS, {
      kind: 'resumo',
      entityType: 'contrato',
      entityId: limpeza,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const a = res.body as AiAnalysisView;
    const out = a.output as AiSummaryOutput;
    expect(a.status).toBe('concluida');
    expect(out.document?.id).toBe(docs.v2);
    expect(out.facts.find((f) => f.label === 'Contrato')?.value).toBe('001/2026');
    expect(out.sections.map((s) => s.section)).toEqual(['objeto', 'penalidades']);
    expect(out.sections[0]!.items[0]!.refs).toEqual(['T1']);
    expect(a.flags).toMatchObject({ removedCitations: 2, removedItems: 1 });
    expect(a.sources).toEqual([
      expect.objectContaining({ ref: 'T1', id: docs.v2, pageStart: 1, type: 'documento' }),
    ]);
    // o que foi ao provedor: trecho delimitado, CPF mascarado, saída estruturada
    const req = fake.calls[0]!;
    expect(req.jsonSchema).toBeTruthy();
    const sent = fake.sentText();
    expect(sent).toContain('<conteudo_nao_confiavel>');
    expect(sent).toContain('***.***.***-25');
    expect(sent).not.toContain('529.982.247-25');
    const usage = await t.one<{ feature: string; operation: string }>(
      `select feature, operation from core.ai_requests order by created_at desc limit 1`,
    );
    expect(usage).toEqual({ feature: 'analise', operation: 'resumo' });
  });

  it('mesma entrada reaproveita a análise; refazer chama de novo', async () => {
    const again = await analyze(CONTRATOS, {
      kind: 'resumo',
      entityType: 'contrato',
      entityId: limpeza,
    });
    expect(again.status).toBe(201);
    expect((again.body as AiAnalysisView).reused).toBe(true);
    expect(fake.calls).toHaveLength(0);
    fake.respond(() => JSON.stringify({ itens: [] }));
    const redo = await analyze(CONTRATOS, {
      kind: 'resumo',
      entityType: 'contrato',
      entityId: limpeza,
      redo: true,
    });
    expect((redo.body as AiAnalysisView).reused).toBe(false);
    expect(fake.calls).toHaveLength(1);
    const list = await t.get(CONTRATOS, `/v1/ai/analyses?entityType=contrato&entityId=${limpeza}`);
    expect(list.status).toBe(200);
    expect((list.body as AiAnalysisView[]).map((a) => a.id)).toEqual([
      (redo.body as AiAnalysisView).id,
    ]);
  });

  it('cláusulas por tema: merece revisão com motivo, temas não achados', async () => {
    fake.respond(() =>
      JSON.stringify({
        itens: [
          {
            tema: 'penalidades',
            texto: 'Multa por atraso a ser definida pela Administração.',
            refs: ['T1'],
            merece_revisao: true,
            motivo: 'Multa sem percentual nem base de cálculo.',
          },
          {
            tema: 'pagamento',
            texto: 'Pagamento em parcelas mensais.',
            refs: ['T1'],
            merece_revisao: false,
            motivo: '',
          },
        ],
        temas_nao_encontrados: ['reajuste', 'pagamento', 'extincao'],
      }),
    );
    const res = await analyze(CONTRATOS, {
      kind: 'clausulas',
      entityType: 'documento',
      entityId: docs.v2,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const out = (res.body as AiAnalysisView).output as AiClausesOutput;
    expect(out.items[0]).toMatchObject({
      theme: 'penalidades',
      review: true,
      reviewReason: 'Multa sem percentual nem base de cálculo.',
    });
    expect(out.items[1]!.reviewReason).toBeNull();
    expect(out.missingThemes).toEqual(['reajuste', 'extincao']);
    expect(fake.calls[0]!.tier).toBe('completo');
    expect(fake.calls[0]!.system).toMatch(/Nunca diga que uma cláusula é ilegal/);
  });

  it('comparação: diferenças pelo algoritmo, resumo da IA só cita blocos', async () => {
    fake.respond((req) => {
      const text = JSON.stringify(req.messages);
      expect(text).toContain('[D1]');
      return JSON.stringify({
        resumo: [
          { texto: 'Valor global passou de R$ 480.000,00 para R$ 520.000,00.', refs: ['D1'] },
          { texto: 'Inventado.', refs: ['D9'] },
        ],
      });
    });
    const res = await analyze(CONTRATOS, {
      kind: 'comparacao',
      entityType: 'documento',
      entityId: docs.v2,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const out = (res.body as AiAnalysisView).output as AiComparisonOutput;
    expect(out.before.id).toBe(docs.v1);
    expect(out.after.id).toBe(docs.v2);
    expect(out.blocks.map((b) => b.change)).toEqual(['alterado', 'incluido']);
    expect(out.blocks[0]!.before).toContain('480.000,00');
    expect(out.blocks[0]!.after).toContain('520.000,00');
    expect(out.summary).toHaveLength(1);
    expect(out.facts.some((f) => f.label.includes('livro de valores'))).toBe(true);
    expect((res.body as AiAnalysisView).flags.removedItems).toBe(1);
  });

  it('extração: só sugestões conferidas no texto, aguardando confirmação', async () => {
    fake.respond(() =>
      JSON.stringify({
        campos: [
          {
            rotulo: 'CNPJ da contratada',
            tipo: 'cnpj',
            valor: '11222333000181',
            trecho: 'Contratada: Limpa Bem Ltda., CNPJ 11.222.333/0001-81',
            ref: 'T1',
            confianca: 'alta',
          },
          {
            rotulo: 'Data de assinatura',
            tipo: 'data',
            valor: '2026-03-10',
            trecho: 'Assinado em 10/03/2026',
            ref: 'T1',
            confianca: 'alta',
          },
          {
            rotulo: 'Valor global',
            tipo: 'valor',
            valor: '520000.00',
            trecho: 'O valor global do contrato é de R$ 520.000,00',
            ref: 'T1',
            confianca: 'media',
          },
          // trecho que não existe no documento
          {
            rotulo: 'Valor inventado',
            tipo: 'valor',
            valor: '999.00',
            trecho: 'O valor é de R$ 999,00',
            ref: 'T1',
            confianca: 'alta',
          },
          // valor que não está no trecho citado
          {
            rotulo: 'Data errada',
            tipo: 'data',
            valor: '2026-04-10',
            trecho: 'Assinado em 10/03/2026',
            ref: 'T1',
            confianca: 'baixa',
          },
        ],
      }),
    );
    const res = await analyze(CONTRATOS, {
      kind: 'extracao',
      entityType: 'documento',
      entityId: docs.v2,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const out = (res.body as AiAnalysisView).output as AiExtractionOutput;
    expect(out).toMatchObject({ suggested: 3, discarded: 2 });
    const proc = await t.get(CONTRATOS, `/v1/documents/${docs.v2}/processing`);
    expect(proc.status, JSON.stringify(proc.body)).toBe(200);
    const fields = (proc.body as DocumentProcessing).fields.filter((f) => f.method === 'ia');
    expect(fields.map((f) => [f.fieldType, f.value, f.status])).toEqual([
      ['cnpj', '11222333000181', 'automatico'],
      ['data', '2026-03-10', 'automatico'],
      ['valor', '520000.00', 'automatico'],
    ]);
    expect(fields[0]).toMatchObject({ label: 'CNPJ da contratada', page: 1, confidence: 'alta' });
    // confirmar usa a mesma conferência dos campos por regra; o valor sugerido não muda
    const ok = await t.patch(CONTRATOS, `/v1/document-fields/${fields[1]!.id}`, {
      action: 'confirmar',
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    await expect(
      t.owner.query(`update contracts.document_extracted_fields set label = 'x' where id = $1`, [
        fields[1]!.id,
      ]),
    ).rejects.toThrow(/não pode ser alterado/);
  });

  it('sigiloso nunca vai ao provedor; restrito só se o órgão permitir', async () => {
    const sig = await contractDoc('Parecer sigiloso', 'Texto sigiloso do parecer.', {
      kind: 'parecer_juridico',
      access: 'sigiloso',
    });
    const res = await analyze(CONTRATOS, {
      kind: 'resumo',
      entityType: 'documento',
      entityId: sig,
    });
    expect(res.status).toBe(404);
    const rest = await contractDoc('Parecer restrito', 'Texto restrito do parecer jurídico.', {
      kind: 'parecer_juridico',
      access: 'restrito',
    });
    const blocked = await analyze(CONTRATOS, {
      kind: 'resumo',
      entityType: 'documento',
      entityId: rest,
    });
    expect(blocked.status).toBe(409);
    expect(JSON.stringify(blocked.body)).toMatch(/restrito/);
    expect(fake.calls).toHaveLength(0);
  });

  it('fora do alcance e sem a funcionalidade ligada', async () => {
    const other = await analyze(GESTOR, {
      kind: 'resumo',
      entityType: 'contrato',
      entityId: limpeza,
    });
    expect([403, 404]).toContain(other.status);
    const list = await t.get(GESTOR, `/v1/ai/analyses?entityType=contrato&entityId=${limpeza}`);
    if (list.status === 200) expect(list.body).toEqual([]);
    await t.owner.query(
      `update core.ai_tenant_settings set features = '{assistente}' where tenant_id = $1`,
      [tenantId],
    );
    fake.respond(() => JSON.stringify({ itens: [] }));
    const off = await analyze(CONTRATOS, {
      kind: 'resumo',
      entityType: 'documento',
      entityId: docs.v1,
      redo: true,
    });
    expect(off.status).toBe(409);
    expect(fake.calls).toHaveLength(0);
    await t.owner.query(
      `update core.ai_tenant_settings set features = '{analise}' where tenant_id = $1`,
      [tenantId],
    );
  });
});
