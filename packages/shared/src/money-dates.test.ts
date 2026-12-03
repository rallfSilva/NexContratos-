import { describe, expect, it } from 'vitest';
import { formatBRL, formatDecimalBR, isDecimalString } from './money.js';
import { formatDate, formatIsoDate } from './dates.js';

describe('moeda', () => {
  it('valida strings decimais', () => {
    expect(isDecimalString('1234.56')).toBe(true);
    expect(isDecimalString('-10')).toBe(true);
    expect(isDecimalString('1,5')).toBe(false);
    expect(isDecimalString('1e3')).toBe(false);
  });

  it('formata em BRL', () => {
    expect(formatBRL('1234.5').replace(/\s/g, ' ')).toBe('R$ 1.234,50');
  });

  it('formata decimal sem passar por number e arredonda meio para cima', () => {
    expect(formatDecimalBR('1250000.5', 2)).toBe('1.250.000,50');
    expect(formatDecimalBR('999.995', 2)).toBe('1.000,00');
    expect(formatDecimalBR('-0.001', 2)).toBe('0,00');
    expect(formatDecimalBR('-12.345', 2)).toBe('-12,35');
    expect(formatDecimalBR('12345678901234567.89', 2)).toBe('12.345.678.901.234.567,89');
    expect(formatDecimalBR('0.5', 0)).toBe('1');
    expect(formatDecimalBR('7.1234', 4)).toBe('7,1234');
  });

  it('rejeita valor inválido', () => {
    expect(() => formatBRL('abc')).toThrow(RangeError);
  });
});

describe('datas', () => {
  it('formata no fuso de Brasília', () => {
    // 02:30 UTC de 02/01 ainda é 01/01 em Brasília (UTC-3)
    expect(formatDate(new Date('2026-01-02T02:30:00Z'))).toBe('01/01/2026');
  });

  it('formata data ISO sem deslocar o dia', () => {
    expect(formatIsoDate('2026-12-01')).toBe('01/12/2026');
  });
});
