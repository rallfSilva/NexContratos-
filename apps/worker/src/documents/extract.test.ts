import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EXTRACT_OPTIONS,
  type ExtractOptions,
  extractContent,
  joinPages,
  pageAt,
} from './extract.js';
import { DOCX_MIME, XLSX_MIME, docx, pdfWithPages, pdfWithText, xlsx, zip } from './testing.js';
import { ZipLimitError, readZipEntries } from './zip.js';

const noOcr: ExtractOptions = { ...DEFAULT_EXTRACT_OPTIONS, ocr: null };
const fakeOcr: ExtractOptions = {
  ...DEFAULT_EXTRACT_OPTIONS,
  ocr: {
    image: async () => 'Texto lido pelo OCR na imagem',
    pdf: async () => ['Texto lido pelo OCR no PDF digitalizado com CNPJ 11.222.333/0001-81'],
  },
};

describe('extração de texto', () => {
  it('lê o texto do PDF sem OCR', async () => {
    const r = await extractContent(
      pdfWithText([
        'Contrato no 001/2026 - Prefeitura de Exemplo',
        'Contratada CNPJ 11.222.333/0001-81, valor de R$ 1.000,00, assinado em 10/03/2026.',
      ]),
      'application/pdf',
      noOcr,
    );
    expect(r.method).toBe('texto');
    expect(r.pages).toBe(1);
    expect(r.warnings).toEqual([]);
    expect(r.text).toContain('11.222.333/0001-81');
  });

  it('guarda onde começa cada página do PDF', async () => {
    const r = await extractContent(
      pdfWithPages([
        ['Clausula primeira - do objeto: prestação de serviços de limpeza'],
        ['Clausula segunda - do prazo: doze meses contados da assinatura'],
        ['Clausula terceira - das penalidades: multa de dez por cento'],
      ]),
      'application/pdf',
      noOcr,
    );
    expect(r.pages).toBe(3);
    expect(r.pageOffsets).toHaveLength(3);
    const second = r.text.indexOf('Clausula segunda');
    const third = r.text.indexOf('Clausula terceira');
    expect(r.pageOffsets).toEqual([0, second, third]);
    expect(pageAt(r.pageOffsets, third + 5)).toBe(3);
    expect(pageAt(r.pageOffsets, second - 1)).toBe(1);
  });

  it('página vazia começa onde começaria a seguinte; sem divisão não há página', () => {
    expect(joinPages(['  a  ', '', 'b'])).toEqual({ text: 'a\n\nb', offsets: [0, 1, 3] });
    expect(pageAt(null, 10)).toBeNull();
    expect(pageAt([0, 5], 0)).toBe(1);
  });

  it('PDF sem texto: OCR quando ligado, ressalva quando desligado', async () => {
    const scanned = pdfWithText([]);
    const off = await extractContent(scanned, 'application/pdf', noOcr);
    expect(off).toMatchObject({ method: 'sem_texto', warnings: ['ocr_desativado'], text: '' });
    const on = await extractContent(scanned, 'application/pdf', fakeOcr);
    expect(on.method).toBe('ocr');
    expect(on.text).toContain('digitalizado');
    expect(on.pageOffsets).toEqual([0]);
    expect(off.pageOffsets).toBeNull();
  });

  it('imagem só com OCR', async () => {
    const png = Buffer.from('89504e470d0a1a0a', 'hex');
    expect(await extractContent(png, 'image/png', noOcr)).toMatchObject({
      method: 'sem_texto',
      warnings: ['ocr_desativado'],
    });
    expect(await extractContent(png, 'image/png', fakeOcr)).toMatchObject({
      method: 'ocr',
      text: 'Texto lido pelo OCR na imagem',
    });
  });

  it('lê DOCX e XLSX', async () => {
    const d = await extractContent(
      docx(['Parecer jurídico', 'Processo nº 2026.0001 & anexos']),
      DOCX_MIME,
      noOcr,
    );
    expect(d.text).toBe('Parecer jurídico\nProcesso nº 2026.0001 & anexos');
    const x = await extractContent(
      xlsx([
        ['Item', 'Valor'],
        ['Arroz', 12.5],
      ]),
      XLSX_MIME,
      noOcr,
    );
    expect(x.text).toBe('Item Valor\nArroz 12.5');
  });

  it('formato sem extração, texto truncado e arquivo corrompido', async () => {
    expect(await extractContent(Buffer.from('x'), 'application/zip', noOcr)).toMatchObject({
      method: 'sem_texto',
      warnings: ['formato_sem_extracao'],
    });
    const long = await extractContent(Buffer.from('a'.repeat(50)), 'text/plain', {
      ...noOcr,
      maxTextChars: 10,
    });
    expect(long).toMatchObject({ text: 'a'.repeat(10), warnings: ['texto_truncado'] });
    await expect(
      extractContent(Buffer.from('%PDF-1.4 lixo'), 'application/pdf', noOcr),
    ).rejects.toThrow();
    await expect(extractContent(Buffer.from('PK lixo'), DOCX_MIME, noOcr)).rejects.toThrow();
  });

  it('barra arquivo-bomba pelo tamanho real descompactado', () => {
    const bomb = zip({ 'word/document.xml': Buffer.alloc(5 * 1024 * 1024) });
    expect(bomb.length).toBeLessThan(10_000);
    const limits = { maxEntries: 10, maxEntryBytes: 1024 * 1024, maxTotalBytes: 2 * 1024 * 1024 };
    expect(() => readZipEntries(bomb, () => true, limits)).toThrow(ZipLimitError);
    // tamanho declarado falso não engana o limite
    const lying = Buffer.from(bomb);
    const cd = lying.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    lying.writeUInt32LE(10, cd + 24);
    expect(() => readZipEntries(lying, () => true, limits)).toThrow(ZipLimitError);
  });
});
