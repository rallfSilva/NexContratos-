/**
 * Reconhece o formato pelo conteúdo (assinaturas e, nos pacotes ZIP, pelos arquivos internos), sem
 * confiar no nome nem no tipo informado pelo navegador. Documentos do Office com macros são
 * recusados: o pacote traz `vbaProject.bin` (OOXML) ou as pastas `Basic/` e `Scripts/` (ODF).
 */

export const MIME = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  heic: 'image/heic',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
} as const;

export type DetectedType =
  { mime: string; label: string } | { rejected: 'macro' | 'unknown'; label?: string };

const LABELS: Record<string, string> = {
  [MIME.pdf]: 'PDF',
  [MIME.png]: 'PNG',
  [MIME.jpeg]: 'JPEG',
  [MIME.webp]: 'WebP',
  [MIME.heic]: 'HEIC',
  [MIME.docx]: 'DOCX',
  [MIME.xlsx]: 'XLSX',
  [MIME.odt]: 'ODT',
  [MIME.ods]: 'ODS',
};

export const mimeLabel = (mime: string) => LABELS[mime] ?? mime;

const startsWith = (buf: Buffer, bytes: number[], offset = 0) =>
  buf.length >= offset + bytes.length && bytes.every((b, i) => buf[offset + i] === b);

const ascii = (buf: Buffer, start: number, end: number) =>
  buf.subarray(start, Math.min(end, buf.length)).toString('latin1');

const HEIC_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx']);

function detectHeic(buf: Buffer): boolean {
  if (buf.length < 16 || ascii(buf, 4, 8) !== 'ftyp') return false;
  const boxSize = Math.min(buf.readUInt32BE(0), buf.length, 256);
  const brands = [ascii(buf, 8, 12)];
  for (let i = 16; i + 4 <= boxSize; i += 4) brands.push(ascii(buf, i, i + 4));
  if (brands.includes('avif') || brands.includes('avis')) return false;
  return brands.some((b) => HEIC_BRANDS.has(b));
}

/** Nomes dos arquivos de um ZIP, pelo diretório central (sem descompactar nada). */
export function zipEntryNames(buf: Buffer): string[] | null {
  const min = Math.max(0, buf.length - 22 - 0xffff);
  let eocd = -1;
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const count = buf.readUInt16LE(eocd + 10);
  let offset = buf.readUInt32LE(eocd + 16);
  const names: string[] = [];
  for (let n = 0; n < count; n++) {
    if (offset + 46 > buf.length || buf.readUInt32LE(offset) !== 0x02014b50) return null;
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    if (offset + 46 + nameLen > buf.length) return null;
    names.push(buf.subarray(offset + 46, offset + 46 + nameLen).toString('utf8'));
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}

/** O ODF guarda o tipo no primeiro arquivo do pacote, `mimetype`, sem compressão. */
function odfMimetype(buf: Buffer): string | null {
  if (buf.length < 30 || buf.readUInt32LE(0) !== 0x04034b50) return null;
  const method = buf.readUInt16LE(8);
  const size = buf.readUInt32LE(18);
  const nameLen = buf.readUInt16LE(26);
  const extraLen = buf.readUInt16LE(28);
  if (method !== 0 || ascii(buf, 30, 30 + nameLen) !== 'mimetype') return null;
  const start = 30 + nameLen + extraLen;
  return ascii(buf, start, start + Math.min(size, 100)).trim();
}

function detectZip(buf: Buffer): DetectedType {
  const names = zipEntryNames(buf);
  if (!names) return { rejected: 'unknown' };
  const lower = names.map((n) => n.toLowerCase());
  const odf = odfMimetype(buf);
  if (odf === MIME.odt || odf === MIME.ods) {
    const label = mimeLabel(odf);
    if (lower.some((n) => n.startsWith('basic/') || n.startsWith('scripts/'))) {
      return { rejected: 'macro', label };
    }
    return { mime: odf, label };
  }
  const hasContentTypes = names.includes('[Content_Types].xml');
  const mime = !hasContentTypes
    ? null
    : names.includes('word/document.xml')
      ? MIME.docx
      : names.includes('xl/workbook.xml')
        ? MIME.xlsx
        : null;
  if (!mime) return { rejected: 'unknown' };
  if (lower.some((n) => n.endsWith('vbaproject.bin') || n.endsWith('vbadata.xml'))) {
    return { rejected: 'macro', label: mimeLabel(mime) };
  }
  return { mime, label: mimeLabel(mime) };
}

export function detectFileType(buf: Buffer): DetectedType {
  const simple: [string, number[], number?][] = [
    [MIME.pdf, [0x25, 0x50, 0x44, 0x46, 0x2d]],
    [MIME.png, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
    [MIME.jpeg, [0xff, 0xd8, 0xff]],
  ];
  for (const [mime, bytes] of simple) {
    if (startsWith(buf, bytes)) return { mime, label: mimeLabel(mime) };
  }
  if (ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 12) === 'WEBP') {
    return { mime: MIME.webp, label: 'WebP' };
  }
  if (detectHeic(buf)) return { mime: MIME.heic, label: 'HEIC' };
  if (startsWith(buf, [0x50, 0x4b, 0x03, 0x04])) return detectZip(buf);
  return { rejected: 'unknown' };
}
