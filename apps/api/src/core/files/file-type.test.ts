import { describe, expect, it } from 'vitest';
import { MIME, detectFileType } from './file-type';
import {
  buildHeic,
  buildJpeg,
  buildPng,
  buildWebp,
  buildZip,
  docx,
  ods,
  odt,
  xlsx,
} from './testing/fixtures';

describe('reconhecimento do formato pelo conteúdo', () => {
  it.each([
    ['PDF', Buffer.from('%PDF-1.7\n'), MIME.pdf],
    ['PNG', buildPng(), MIME.png],
    ['JPEG', buildJpeg(), MIME.jpeg],
    ['WebP', buildWebp(), MIME.webp],
    ['HEIC', buildHeic(), MIME.heic],
    ['DOCX', docx(), MIME.docx],
    ['XLSX', xlsx(), MIME.xlsx],
    ['ODT', odt(), MIME.odt],
    ['ODS', ods(), MIME.ods],
  ])('%s', (_label, buf, mime) => {
    expect(detectFileType(buf)).toEqual({ mime, label: expect.any(String) });
  });

  it('recusa documentos com macros', () => {
    expect(detectFileType(docx(true))).toEqual({ rejected: 'macro', label: 'DOCX' });
    expect(detectFileType(ods(true))).toEqual({ rejected: 'macro', label: 'ODS' });
  });

  it('não aceita ZIP comum, executável nem AVIF', () => {
    expect(detectFileType(buildZip([{ name: 'a.txt', data: 'x' }]))).toEqual({
      rejected: 'unknown',
    });
    expect(detectFileType(Buffer.from('MZ\x90\x00binario', 'latin1'))).toEqual({
      rejected: 'unknown',
    });
    const avif = buildHeic();
    avif.write('avif', 8, 'latin1');
    avif.write('avif', 20, 'latin1');
    expect(detectFileType(avif)).toEqual({ rejected: 'unknown' });
    expect(detectFileType(Buffer.from('PK\x03\x04quebrado', 'latin1'))).toEqual({
      rejected: 'unknown',
    });
  });
});
