import { MIME } from './file-type';

/**
 * Metadados de fotos (EXIF) e remoção da localização. Lê só o necessário para a evidência: data
 * da captura informada pela câmera, fabricante, modelo e coordenadas. Sem o consentimento de quem
 * envia, os blocos EXIF e XMP saem inteiros do arquivo guardado (levando junto a localização, o
 * número de série e a miniatura); a imagem em si não é recodificada.
 */

export interface ImageMetadata {
  /** Data e hora da câmera, sem fuso ("2026-05-10T14:32:05"); não é verificada. */
  capturedAt?: string;
  /** Deslocamento do fuso informado pela câmera ("-03:00"), quando houver. */
  capturedAtOffset?: string;
  make?: string;
  model?: string;
  gps?: { latitude: number; longitude: number };
  /** O arquivo trazia EXIF ou XMP embutido. */
  embedded: boolean;
}

type Reader = { u16: (o: number) => number; u32: (o: number) => number };

function tiffReader(tiff: Buffer): Reader | null {
  if (tiff.length < 8) return null;
  const order = tiff.toString('latin1', 0, 2);
  if (order === 'II') {
    return { u16: (o) => tiff.readUInt16LE(o), u32: (o) => tiff.readUInt32LE(o) };
  }
  if (order === 'MM') {
    return { u16: (o) => tiff.readUInt16BE(o), u32: (o) => tiff.readUInt32BE(o) };
  }
  return null;
}

type Entry = { type: number; count: number; valueAt: number };

/** Lê um IFD: posição de cada valor (embutido na entrada quando cabe em 4 bytes). */
function readIfd(tiff: Buffer, r: Reader, offset: number): Map<number, Entry> {
  const out = new Map<number, Entry>();
  if (offset <= 0 || offset + 2 > tiff.length) return out;
  const n = r.u16(offset);
  for (let i = 0; i < n && i < 512; i++) {
    const e = offset + 2 + i * 12;
    if (e + 12 > tiff.length) break;
    const type = r.u16(e + 2);
    const count = r.u32(e + 4);
    const unit = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 }[type] ?? 0;
    const size = unit * count;
    const valueAt = size <= 4 ? e + 8 : r.u32(e + 8);
    if (unit === 0 || valueAt + size > tiff.length) continue;
    out.set(r.u16(e), { type, count, valueAt });
  }
  return out;
}

function asciiValue(tiff: Buffer, e: Entry | undefined): string | undefined {
  if (!e || e.type !== 2) return undefined;
  const raw = tiff.toString('latin1', e.valueAt, e.valueAt + e.count);
  const text = raw.split('\0')[0]!.trim();
  return text ? text.slice(0, 100) : undefined;
}

function rationals(tiff: Buffer, r: Reader, e: Entry | undefined): number[] | undefined {
  if (!e || e.type !== 5) return undefined;
  const out: number[] = [];
  for (let i = 0; i < e.count; i++) {
    const den = r.u32(e.valueAt + i * 8 + 4);
    out.push(den === 0 ? Number.NaN : r.u32(e.valueAt + i * 8) / den);
  }
  return out;
}

function coordinate(dms: number[] | undefined, ref: string | undefined, max: number) {
  if (!dms || dms.length < 3 || dms.some((v) => !Number.isFinite(v))) return undefined;
  const value = dms[0]! + dms[1]! / 60 + dms[2]! / 3600;
  const signed = ref === 'S' || ref === 'W' ? -value : value;
  if (Math.abs(signed) > max) return undefined;
  return Math.round(signed * 1e6) / 1e6;
}

/** Interpreta o bloco TIFF do EXIF. */
export function parseExif(tiff: Buffer): Omit<ImageMetadata, 'embedded'> {
  const r = tiffReader(tiff);
  if (!r) return {};
  const ifd0 = readIfd(tiff, r, r.u32(4));
  const out: Omit<ImageMetadata, 'embedded'> = {};
  const make = asciiValue(tiff, ifd0.get(0x010f));
  const model = asciiValue(tiff, ifd0.get(0x0110));
  if (make) out.make = make;
  if (model) out.model = model;
  const exifPtr = ifd0.get(0x8769);
  const exif = exifPtr ? readIfd(tiff, r, r.u32(exifPtr.valueAt)) : new Map<number, Entry>();
  const date = asciiValue(tiff, exif.get(0x9003)) ?? asciiValue(tiff, ifd0.get(0x0132));
  const m = date?.match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/);
  if (m) out.capturedAt = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`;
  const offset = asciiValue(tiff, exif.get(0x9011));
  if (offset && /^[+-]\d{2}:\d{2}$/.test(offset)) out.capturedAtOffset = offset;
  const gpsPtr = ifd0.get(0x8825);
  if (gpsPtr) {
    const gps = readIfd(tiff, r, r.u32(gpsPtr.valueAt));
    const lat = coordinate(rationals(tiff, r, gps.get(2)), asciiValue(tiff, gps.get(1)), 90);
    const lon = coordinate(rationals(tiff, r, gps.get(4)), asciiValue(tiff, gps.get(3)), 180);
    if (lat !== undefined && lon !== undefined) out.gps = { latitude: lat, longitude: lon };
  }
  return out;
}

const EXIF_HEADER = Buffer.from('Exif\0\0', 'latin1');

interface Segment {
  start: number;
  end: number;
  /** Bloco TIFF do EXIF dentro do segmento, quando houver. */
  tiff?: Buffer;
  /** O segmento guarda metadados (EXIF, XMP, IPTC) e sai quando a localização é removida. */
  metadata: boolean;
}

function jpegSegments(buf: Buffer): Segment[] | null {
  const out: Segment[] = [];
  let o = 2;
  while (o + 4 <= buf.length) {
    if (buf[o] !== 0xff) return null;
    const marker = buf[o + 1]!;
    if (marker === 0xff) {
      o += 1;
      continue;
    }
    if (marker === 0xda || marker === 0xd9) break; // início da imagem comprimida
    const len = buf.readUInt16BE(o + 2);
    const end = o + 2 + len;
    if (len < 2 || end > buf.length) return null;
    const body = buf.subarray(o + 4, end);
    const isExif = marker === 0xe1 && body.subarray(0, 6).equals(EXIF_HEADER);
    out.push({
      start: o,
      end,
      tiff: isExif ? body.subarray(6) : undefined,
      metadata: marker === 0xe1 || marker === 0xed,
    });
    o = end;
  }
  return out;
}

function pngChunks(buf: Buffer): Segment[] | null {
  const out: Segment[] = [];
  let o = 8;
  while (o + 12 <= buf.length) {
    const len = buf.readUInt32BE(o);
    const type = buf.toString('latin1', o + 4, o + 8);
    const end = o + 12 + len;
    if (end > buf.length) return null;
    out.push({
      start: o,
      end,
      tiff: type === 'eXIf' ? buf.subarray(o + 8, o + 8 + len) : undefined,
      metadata: ['eXIf', 'iTXt', 'tEXt', 'zTXt'].includes(type),
    });
    if (type === 'IEND') break;
    o = end;
  }
  return out;
}

function webpChunks(buf: Buffer): (Segment & { fourcc: string })[] | null {
  const out: (Segment & { fourcc: string })[] = [];
  let o = 12;
  while (o + 8 <= buf.length) {
    const fourcc = buf.toString('latin1', o, o + 4);
    const len = buf.readUInt32LE(o + 4);
    const end = o + 8 + len + (len % 2);
    if (o + 8 + len > buf.length) return null;
    let tiff: Buffer | undefined;
    if (fourcc === 'EXIF') {
      const data = buf.subarray(o + 8, o + 8 + len);
      tiff = data.subarray(0, 6).equals(EXIF_HEADER) ? data.subarray(6) : data;
    }
    out.push({
      start: o,
      end: Math.min(end, buf.length),
      tiff,
      metadata: fourcc === 'EXIF' || fourcc === 'XMP ',
      fourcc,
    });
    o = end;
  }
  return out;
}

function segmentsOf(buf: Buffer, mime: string) {
  if (mime === MIME.jpeg) return jpegSegments(buf);
  if (mime === MIME.png) return pngChunks(buf);
  if (mime === MIME.webp) return webpChunks(buf);
  return null;
}

/** Lê os metadados de JPEG, PNG e WebP; HEIC e documentos não são lidos. */
export function readImageMetadata(buf: Buffer, mime: string): ImageMetadata | null {
  const segments = segmentsOf(buf, mime);
  if (!segments) return null;
  const tiff = segments.find((s) => s.tiff)?.tiff;
  return {
    ...(tiff ? parseExif(tiff) : {}),
    embedded: segments.some((s) => s.metadata),
  };
}

/** Indica se o formato permite tirar os metadados sem recodificar a imagem. */
export const canStripMetadata = (mime: string) =>
  mime === MIME.jpeg || mime === MIME.png || mime === MIME.webp;

/**
 * Devolve a imagem sem os blocos EXIF/XMP (e IPTC no JPEG, texto no PNG). Se não houver o que
 * tirar, devolve o mesmo buffer (o hash guardado fica igual ao recebido).
 */
export function stripImageMetadata(buf: Buffer, mime: string): Buffer {
  const segments = segmentsOf(buf, mime);
  if (!segments || !segments.some((s) => s.metadata)) return buf;
  const parts: Buffer[] = [];
  let cursor = 0;
  for (const s of segments) {
    if (!s.metadata) continue;
    parts.push(buf.subarray(cursor, s.start));
    cursor = s.end;
  }
  parts.push(buf.subarray(cursor));
  const out = Buffer.concat(parts);
  if (mime === MIME.webp) {
    out.writeUInt32LE(out.length - 8, 4);
    // VP8X avisa no cabeçalho que havia EXIF (bit 3) e XMP (bit 2): os dois saem.
    if (out.toString('latin1', 12, 16) === 'VP8X' && out.length > 20) out[20] = out[20]! & ~0x0c;
  }
  return out;
}
