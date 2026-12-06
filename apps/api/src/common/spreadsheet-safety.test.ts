import { describe, expect, it } from 'vitest';
import { buildCsv } from './csv';
import { neutralizeFormula } from './spreadsheet-safety';
import { buildXlsx } from './xlsx';
import { inflateRawSync } from 'node:zlib';

describe('proteção contra fórmula', () => {
  it('neutraliza texto que começa como fórmula e mantém números', () => {
    expect(neutralizeFormula('=HYPERLINK("http://x")')).toBe(`'=HYPERLINK("http://x")`);
    expect(neutralizeFormula('+cmd|calc')).toBe(`'+cmd|calc`);
    expect(neutralizeFormula('@SUM(A1)')).toBe(`'@SUM(A1)`);
    expect(neutralizeFormula('\t=1+1')).toBe(`'\t=1+1`);
    expect(neutralizeFormula('-2+3')).toBe(`'-2+3`);
    expect(neutralizeFormula('-12,50')).toBe('-12,50');
    expect(neutralizeFormula('- item')).toBe(`'- item`);
    expect(neutralizeFormula('Contrato 014/2026')).toBe('Contrato 014/2026');
  });

  it('gera CSV com BOM, separador ponto e vírgula, aspas e valores brasileiros', () => {
    const text = buildCsv([
      ['Fornecedor', 'Valor', 'Data'],
      ['ACME; Ltda "Filial"', { money: '1234.50' }, { date: '2026-11-30' }],
      ['=1+1', 3.5, null],
    ]).toString('utf8');
    expect(text.startsWith('﻿')).toBe(true);
    const lines = text.slice(1).split('\r\n');
    expect(lines[0]).toBe('Fornecedor;Valor;Data');
    expect(lines[1]).toBe('"ACME; Ltda ""Filial""";1234,50;30/11/2026');
    expect(lines[2]).toBe(`'=1+1;3,5;`);
  });

  it('XLSX grava texto com fórmula como texto neutralizado', () => {
    const buf = buildXlsx([{ name: 'A', rows: [['=cmd()']] }]);
    // Procura a planilha dentro do zip (entradas deflate) e confere o texto gravado.
    let found = '';
    let i = 0;
    while ((i = buf.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]), i)) !== -1) {
      const method = buf.readUInt16LE(i + 8);
      const size = buf.readUInt32LE(i + 18);
      const nameLen = buf.readUInt16LE(i + 26);
      const extra = buf.readUInt16LE(i + 28);
      const name = buf.subarray(i + 30, i + 30 + nameLen).toString();
      const data = buf.subarray(i + 30 + nameLen + extra, i + 30 + nameLen + extra + size);
      if (name.includes('sheet1')) {
        found = (method === 8 ? inflateRawSync(data) : data).toString();
      }
      i += 4;
    }
    expect(found).toContain(`'=cmd()`);
    expect(found).not.toContain('<f>');
  });
});
