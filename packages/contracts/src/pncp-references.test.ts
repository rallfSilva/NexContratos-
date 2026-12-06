import { describe, expect, it } from 'vitest';
import { contractUpdateSchema, pncpPurchaseControlNumber } from './contracts-domain.js';
import { invoiceUpdateSchema } from './finance.js';
import { externalAgencyInputSchema } from './price-registrations.js';

describe('referências ao PNCP e CNPJ alfanumérico', () => {
  it('monta o número de controle da contratação', () => {
    expect(pncpPurchaseControlNumber('12ABC34501DE35', 2026, 45)).toBe(
      '12ABC34501DE35-1-000045/2026',
    );
    expect(pncpPurchaseControlNumber(null, 2026, 45)).toBeNull();
  });

  it('exige CNPJ, ano e sequencial da contratação juntos na edição', () => {
    const base = { version: 1 };
    expect(
      contractUpdateSchema.safeParse({
        ...base,
        pncpPurchaseCnpj: '00000000000191',
        pncpPurchaseYear: 2026,
        pncpPurchaseSequence: null,
      }).success,
    ).toBe(false);
    expect(
      contractUpdateSchema.safeParse({
        ...base,
        pncpPurchaseCnpj: '00.000.000/0001-91',
        pncpPurchaseYear: 2026,
        pncpPurchaseSequence: 7,
        pncpAtaSequence: 1,
      }).success,
    ).toBe(true);
    expect(
      contractUpdateSchema.safeParse({
        ...base,
        pncpPurchaseCnpj: '',
        pncpPurchaseYear: null,
        pncpPurchaseSequence: null,
        pncpAtaSequence: 3,
      }).success,
    ).toBe(false);
  });

  it('aceita CNPJ alfanumérico no órgão externo e no emitente da nota', () => {
    const agency = externalAgencyInputSchema.parse({
      name: 'Autarquia de exemplo',
      cnpj: '12.abc.345/01de-35',
      sphere: 'federal',
    });
    expect(agency.cnpj).toBe('12ABC34501DE35');
    const nota = invoiceUpdateSchema.safeParse({ issuerTaxId: '12.ABC.345/01DE-35' });
    expect(nota.success && nota.data.issuerTaxId).toBe('12ABC34501DE35');
    expect(invoiceUpdateSchema.safeParse({ issuerTaxId: '1234' }).success).toBe(false);
  });
});
