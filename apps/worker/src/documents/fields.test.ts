import { describe, expect, it } from 'vitest';
import { extractFields, isValidCnpj, isValidCpf } from './fields.js';

describe('campos por regra', () => {
  it('valida os dígitos de CNPJ e CPF', () => {
    expect(isValidCnpj('11222333000181')).toBe(true);
    expect(isValidCnpj('11222333000182')).toBe(false);
    expect(isValidCnpj('00000000000000')).toBe(false);
    expect(isValidCpf('52998224725')).toBe(true);
    expect(isValidCpf('52998224726')).toBe(false);
    expect(isValidCpf('11111111111')).toBe(false);
  });

  it('acha CNPJ, CPF, datas, valores, processo e contrato', () => {
    const text = `CONTRATO Nº 001/2026
      Processo Administrativo nº 2026.0001.15/2026
      Contratada: Exemplo Ltda, CNPJ 11.222.333/0001-81, representada por João, CPF 529.982.247-25.
      CNPJ inválido 11.222.333/0001-82. Valor global de R$ 1.234.567,89 e parcela de R$ 950,00.
      Assinado em 10/03/2026 e publicado em 5 de março de 2026. Data impossível 31/02/2026.
      O CNPJ 11222333000181 aparece de novo.`;
    const fields = extractFields(text);
    const of = (t: string) => fields.filter((f) => f.fieldType === t).map((f) => f.value);
    expect(of('cnpj')).toEqual(['11222333000181']);
    expect(fields.find((f) => f.fieldType === 'cnpj')!.occurrences).toBe(2);
    expect(of('cpf')).toEqual(['52998224725']);
    expect(of('data')).toEqual(['2026-03-10', '2026-03-05']);
    expect(of('valor')).toEqual(['1234567.89', '950.00']);
    expect(of('processo')).toEqual(['2026.0001.15/2026']);
    expect(of('contrato')).toEqual(['001/2026']);
  });

  it('não confunde CNPJ com CPF nem número solto com valor', () => {
    const fields = extractFields('CNPJ 11222333000181; total 1.234,56; código 52998224725-1');
    expect(fields.map((f) => f.fieldType)).toEqual(['cnpj']);
  });
});
