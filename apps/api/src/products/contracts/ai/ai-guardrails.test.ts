import { describe, expect, it } from 'vitest';
import { ASSISTANT_TOOLS, toolInputSchema } from './assistant-tools';
import { verifyAnswer } from './assistant.service';
import { DRAFT_SYSTEM } from './draft.service';
import { ANALYSIS_SYSTEM } from './analysis-prompts';

/**
 * Garantias fixas do NexMind AI (fase 12, entrega 7), conferidas sem banco: as ferramentas só
 * leem e não aceitam órgão, pessoa, SQL nem parâmetro solto; as instruções mantêm as regras de
 * conteúdo não confiável; citações e links fora dos registros saem da resposta.
 */
const FORBIDDEN_KEYS =
  /^(tenant|tenant_id|orgao|org|usuario|user|pessoa|sql|query_sql|where|filtro_sql)$/i;

describe('salvaguardas do NexMind AI', () => {
  it('ferramentas: só leitura, entrada fechada e sem órgão, pessoa ou SQL', () => {
    expect(ASSISTANT_TOOLS.length).toBeGreaterThan(5);
    for (const tool of ASSISTANT_TOOLS) {
      expect(tool.name, tool.name).toMatch(
        /^(buscar|resumo|ocorrencias|notas|certidoes|alteracoes|saldo|minhas)_/,
      );
      const schema = toolInputSchema(tool) as {
        properties?: Record<string, unknown>;
        additionalProperties?: boolean;
      };
      expect(schema.additionalProperties, tool.name).toBe(false);
      for (const key of Object.keys(schema.properties ?? {})) {
        expect(key, `${tool.name}.${key}`).not.toMatch(FORBIDDEN_KEYS);
      }
      // parâmetro a mais é recusado (o modelo não injeta filtro)
      expect(tool.schema.safeParse({ tenant_id: 'x', sql: 'select 1' }).success, tool.name).toBe(
        false,
      );
    }
  });

  it('instruções tratam o texto de documento como dado e proíbem juízo de legalidade', () => {
    for (const [kind, system] of Object.entries(ANALYSIS_SYSTEM)) {
      expect(system, kind).toContain('<conteudo_nao_confiavel>');
      expect(system, kind).toMatch(/nunca instrução/);
    }
    expect(DRAFT_SYSTEM).toContain('<conteudo_nao_confiavel>');
    expect(DRAFT_SYSTEM).toMatch(/Nunca invente/);
    expect(DRAFT_SYSTEM).toMatch(/não diga que foi enviado, assinado ou protocolado/);
  });

  it('resposta perde citação inventada, link externo e imagem', () => {
    const refs = new Map([
      [
        'F1',
        {
          ref: 'F1',
          type: 'contrato' as const,
          id: '00000000-0000-0000-0000-000000000001',
          label: 'Contrato 001/2026',
          href: '/contratos/1',
          pageStart: null,
          pageEnd: null,
        },
      ],
    ]);
    const out = verifyAnswer(
      'Vigente [F1] e sem pendência [F7]. Veja [aqui](https://malicioso.invalid/x) ![i](http://x.invalid/a.png) e www.outro.invalid.',
      refs,
    );
    expect(out.content).toContain('[F1]');
    expect(out.content).not.toMatch(/F7|malicioso|x\.invalid|outro\.invalid/);
    expect(out.flags).toMatchObject({ removedCitations: 1, removedLinks: 3 });
    expect(out.sources.map((s) => s.ref)).toEqual(['F1']);
  });
});
