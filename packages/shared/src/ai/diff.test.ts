import { describe, expect, it } from 'vitest';
import { diffTexts, splitUnits } from './diff.js';

describe('diffTexts', () => {
  it('acha parágrafo alterado, incluído e removido, ignorando espaços', () => {
    const before = [
      'CLÁUSULA PRIMEIRA - DO OBJETO',
      'Prestação de serviços de limpeza.',
      'CLÁUSULA SEGUNDA - DO VALOR',
      'O valor global é de R$ 100.000,00.',
      'CLÁUSULA TERCEIRA - DA VIGÊNCIA',
      'Parágrafo que sai.',
      'Vigência de 12 meses.',
    ].join('\n');
    const after = [
      'CLÁUSULA PRIMEIRA - DO OBJETO',
      'Prestação de   serviços de limpeza.',
      'CLÁUSULA SEGUNDA - DO VALOR',
      'O valor global é de R$ 125.000,00.',
      'CLÁUSULA TERCEIRA - DA VIGÊNCIA',
      'Vigência de 12 meses.',
      'CLÁUSULA QUARTA - DA GARANTIA',
    ].join('\n');
    const blocks = diffTexts(before, after);
    expect(blocks.map((b) => b.change)).toEqual(['alterado', 'removido', 'incluido']);
    expect(blocks[0]!.before[0]!.text).toContain('100.000,00');
    expect(blocks[0]!.after[0]!.text).toContain('125.000,00');
    expect(blocks[2]!.after[0]!.text).toBe('CLÁUSULA QUARTA - DA GARANTIA');
  });

  it('textos iguais não têm diferença; posições apontam para o original', () => {
    expect(diffTexts('a\n\nb', 'a\nb')).toEqual([]);
    expect(splitUnits('x\n\n  y  z')).toEqual([
      { text: 'x', pos: 0 },
      { text: 'y z', pos: 3 },
    ]);
  });
});
