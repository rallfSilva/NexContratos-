import { describe, expect, it } from 'vitest';
import {
  buildAtaBody,
  buildContractBody,
  buildInvoiceBody,
  buildTermBody,
  canonicalJson,
  checkFile,
  checkJustification,
  type PncpContractSource,
} from './payloads.js';

const contract: PncpContractSource = {
  cnpj: '12345678000190',
  unitCode: '1001',
  purchase: { cnpj: '12345678000190', year: 2026, sequence: 45 },
  ataSequence: null,
  typeCode: '1',
  categoryCode: '8',
  number: '12/2026',
  year: 2026,
  processNumber: '23/2026',
  supplier: { document: '11222333000181', personType: 'pj', name: 'Fornecedor Ltda' },
  object: 'Serviço de limpeza predial',
  complementaryInfo: null,
  initialValue: '1000.00',
  globalValue: '1200.50',
  accumulatedValue: null,
  signedOn: '2026-01-02',
  startsOn: '2026-01-02',
  endsOn: '2026-12-31',
  fruitOfAccession: false,
  status: 'active',
};

describe('conteúdo enviado ao PNCP', () => {
  it('contrato completo não tem pendência e segue os nomes do manual', () => {
    const { body, issues } = buildContractBody(contract);
    expect(issues).toEqual([]);
    expect(body).toMatchObject({
      cnpjCompra: '12345678000190',
      sequencialCompra: 45,
      tipoContratoId: 1,
      categoriaProcessoId: 8,
      tipoPessoaFornecedor: 'PJ',
      valorInicial: 1000,
      valorGlobal: 1200.5,
      receita: false,
    });
    expect(body).not.toHaveProperty('sequencialAta');
    expect(body).not.toHaveProperty('informacaoComplementar');
  });

  it('sem contratação, correspondência ou unidade: pendências que bloqueiam', () => {
    const { issues } = buildContractBody({
      ...contract,
      purchase: null,
      typeCode: null,
      categoryCode: null,
      unitCode: null,
      status: 'draft',
    });
    expect(issues.filter((i) => i.blocking).map((i) => i.field)).toEqual([
      'status',
      'pncpPurchase',
      'instrumentType',
      'categoryId',
      'unitCode',
    ]);
  });

  it('termo informativo quando não há outra qualificação', () => {
    const { body, issues } = buildTermBody({
      kind: 'apostila',
      status: 'formalizado',
      number: 2,
      summary: 'Apostila de atualização do empenho',
      legalBasis: 'art. 136',
      signedOn: '2026-05-02',
      qualifications: {
        acrescimoSupressao: false,
        vigencia: false,
        fornecedor: false,
        reajuste: false,
      },
      addedValue: null,
      newGlobalValue: null,
      addedDays: null,
      newEndsOn: null,
      supplier: null,
    });
    expect(issues).toEqual([]);
    expect(body).toMatchObject({ tipoTermoContratoId: 3, qualificacaoInformativo: true });
  });

  it('NF-e sem chave é bloqueada; arquivo grande também', () => {
    const { issues } = buildInvoiceBody({
      kind: 'nfe',
      typeCode: '1',
      number: '10',
      series: '1',
      accessKey: null,
      issuedOn: '2026-03-01',
      description: null,
      status: 'atestada',
    });
    expect(issues.map((i) => i.field)).toEqual(['accessKey']);
    const file = checkFile('arquivo', {
      fileId: 'x',
      title: 'Contrato',
      typeCode: '12',
      mimeType: 'application/pdf',
      sizeBytes: 31 * 1024 * 1024,
      status: 'stored',
      sha256: null,
    });
    expect(file.map((i) => i.message)).toEqual(['arquivo maior que 30 MB']);
    expect(checkJustification('curta')).toHaveLength(1);
  });

  it('ata só do gerenciador, com partes', () => {
    const { body, issues } = buildAtaBody({
      role: 'participante',
      status: 'vigente',
      purchase: { cnpj: '12345678000190', year: 2026, sequence: 45 },
      number: '3/2026',
      year: 2026,
      signedOn: '2026-02-01',
      startsOn: '2026-02-01',
      endsOn: '2027-01-31',
      allowsAccession: true,
      parties: [{ kind: 1, cnpj: '12345678000190', unitCode: '1001' }],
    });
    expect(issues.map((i) => i.field)).toEqual(['role']);
    expect(body).toMatchObject({
      possibilidadeAdesao: true,
      partesEnvolvidas: [{ tipoParteEnvolvidaId: 1 }],
    });
  });

  it('JSON canônico não depende da ordem das chaves', () => {
    expect(canonicalJson({ b: 1, a: { d: [2, { y: 1, x: 2 }], c: null } })).toBe(
      canonicalJson({ a: { c: null, d: [2, { x: 2, y: 1 }] }, b: 1 }),
    );
  });
});
