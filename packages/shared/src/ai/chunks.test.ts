import { describe, expect, it } from 'vitest';
import { chunkText, maskCpf, pageAt } from './chunks.js';

describe('fragmentos', () => {
  it('texto curto vira um fragmento só, com página', () => {
    const c = chunkText('Cláusula primeira. Objeto do contrato.', [0]);
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ ordinal: 0, pageStart: 1, pageEnd: 1 });
    expect(c[0]!.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('corta entre parágrafos, com sobreposição, e acompanha as páginas', () => {
    const para = (n: number) => `Parágrafo ${n}. ` + 'texto do contrato '.repeat(40);
    const pages = [0, 1, 2, 3].map((p) => [para(p * 2), para(p * 2 + 1)].join('\n\n'));
    const offsets: number[] = [];
    let text = '';
    for (const p of pages) {
      offsets.push(text.length ? text.length + 2 : 0);
      text = text ? `${text}\n\n${p}` : p;
    }
    const chunks = chunkText(text, offsets, { target: 1000, max: 1500, overlap: 100 });
    expect(chunks.length).toBeGreaterThan(3);
    expect(chunks.every((c) => c.content.length <= 1500)).toBe(true);
    expect(chunks[0]!.pageStart).toBe(1);
    expect(chunks.at(-1)!.pageEnd).toBe(4);
    for (let i = 1; i < chunks.length; i++) {
      expect(chunks[i]!.pageStart!).toBeGreaterThanOrEqual(chunks[i - 1]!.pageStart!);
    }
    // nada do texto se perde
    const words = new Set(text.match(/Parágrafo \d+/g));
    const seen = new Set(chunks.flatMap((c) => c.content.match(/Parágrafo \d+/g) ?? []));
    expect(seen).toEqual(words);
  });

  it('texto sem quebra é cortado à força, sem laço infinito', () => {
    const chunks = chunkText('x'.repeat(10_000), null, { target: 1000, max: 1200 });
    expect(chunks.length).toBeGreaterThanOrEqual(8);
    expect(chunks[0]!.pageStart).toBeNull();
  });

  it('página de uma posição e CPF mascarado', () => {
    expect(pageAt([0, 10, 20], 0)).toBe(1);
    expect(pageAt([0, 10, 20], 15)).toBe(2);
    expect(pageAt([0, 10, 20], 99)).toBe(3);
    expect(maskCpf('CPF 123.456.789-09 e CNPJ 12.345.678/0001-90')).toBe(
      'CPF ***.***.***-09 e CNPJ 12.345.678/0001-90',
    );
  });
});
