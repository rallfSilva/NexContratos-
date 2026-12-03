/**
 * Arquivos mínimos para os testes de formato e metadados: só a estrutura que o detector e o
 * leitor de EXIF olham (não são imagens ou documentos que um visualizador abriria).
 */

type Entry = { tag: number; type: number; count: number; data: Buffer };

const ascii = (tag: number, text: string): Entry => {
  const data = Buffer.from(`${text}\0`, 'latin1');
  return { tag, type: 2, count: data.length, data };
};

const rationals = (tag: number, values: [number, number][]): Entry => {
  const data = Buffer.alloc(values.length * 8);
  values.forEach(([n, d], i) => {
    data.writeUInt32LE(n, i * 8);
    data.writeUInt32LE(d, i * 8 + 4);
  });
  return { tag, type: 5, count: values.length, data };
};

const long = (tag: number, value = 0): Entry => {
  const data = Buffer.alloc(4);
  data.writeUInt32LE(value);
  return { tag, type: 4, count: 1, data };
};

export interface ExifInput {
  make?: string;
  model?: string;
  dateOriginal?: string;
  offset?: string;
  /** Graus, minutos e segundos (x100) com referência. */
  gps?: {
    lat: [number, number, number];
    latRef: 'N' | 'S';
    lon: [number, number, number];
    lonRef: 'E' | 'W';
  };
}

/** Bloco TIFF (little-endian) com IFD0, Exif IFD e GPS IFD. */
export function buildTiff(input: ExifInput): Buffer {
  const ifd0: Entry[] = [];
  if (input.make) ifd0.push(ascii(0x010f, input.make));
  if (input.model) ifd0.push(ascii(0x0110, input.model));
  const exif: Entry[] = [];
  if (input.dateOriginal) exif.push(ascii(0x9003, input.dateOriginal));
  if (input.offset) exif.push(ascii(0x9011, input.offset));
  const gps: Entry[] = [];
  if (input.gps) {
    const dms = (v: [number, number, number]): [number, number][] => [
      [v[0], 1],
      [v[1], 1],
      [v[2], 100],
    ];
    gps.push(ascii(1, input.gps.latRef), rationals(2, dms(input.gps.lat)));
    gps.push(ascii(3, input.gps.lonRef), rationals(4, dms(input.gps.lon)));
  }
  const exifPtr = exif.length ? long(0x8769) : null;
  const gpsPtr = gps.length ? long(0x8825) : null;
  if (exifPtr) ifd0.push(exifPtr);
  if (gpsPtr) ifd0.push(gpsPtr);

  const lists = [ifd0, exif, gps].filter((l) => l.length > 0);
  const size = (l: Entry[]) => 2 + 12 * l.length + 4;
  let offset = 8;
  const starts = lists.map((l) => {
    const s = offset;
    offset += size(l);
    return s;
  });
  if (exifPtr) exifPtr.data.writeUInt32LE(starts[lists.indexOf(exif)]!);
  if (gpsPtr) gpsPtr.data.writeUInt32LE(starts[lists.indexOf(gps)]!);

  const header = Buffer.from([0x49, 0x49, 0x2a, 0x00, 8, 0, 0, 0]);
  const tables: Buffer[] = [];
  const extra: Buffer[] = [];
  let dataAt = offset;
  for (const l of lists) {
    const t = Buffer.alloc(size(l));
    t.writeUInt16LE(l.length, 0);
    l.forEach((e, i) => {
      const o = 2 + i * 12;
      t.writeUInt16LE(e.tag, o);
      t.writeUInt16LE(e.type, o + 2);
      t.writeUInt32LE(e.count, o + 4);
      if (e.data.length <= 4) e.data.copy(t, o + 8);
      else {
        t.writeUInt32LE(dataAt, o + 8);
        extra.push(e.data);
        dataAt += e.data.length;
      }
    });
    tables.push(t);
  }
  return Buffer.concat([header, ...tables, ...extra]);
}

const segment = (marker: number, body: Buffer) => {
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
};

const IMAGE_DATA = Buffer.from([0xff, 0xda, 0x00, 0x04, 0x01, 0x02, 0x11, 0x22, 0xff, 0xd9]);

/** JPEG com APP0, EXIF, XMP, tabela de quantização e dados de imagem fictícios. */
export function buildJpeg(exif?: ExifInput): Buffer {
  const parts = [Buffer.from([0xff, 0xd8]), segment(0xe0, Buffer.from('JFIF\0\x01\x01', 'latin1'))];
  if (exif) {
    parts.push(segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), buildTiff(exif)])));
    parts.push(
      segment(
        0xe1,
        Buffer.from('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>gps</x:xmpmeta>', 'latin1'),
      ),
    );
  }
  parts.push(segment(0xdb, Buffer.alloc(65, 1)), IMAGE_DATA);
  return Buffer.concat(parts);
}

const pngChunk = (type: string, data: Buffer) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, data, Buffer.alloc(4)]);
};

export function buildPng(exif?: ExifInput): Buffer {
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', Buffer.alloc(13, 1)),
    ...(exif ? [pngChunk('eXIf', buildTiff(exif))] : []),
    pngChunk('IDAT', Buffer.alloc(10, 7)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const riffChunk = (fourcc: string, data: Buffer) => {
  const head = Buffer.alloc(8);
  head.write(fourcc, 0, 'latin1');
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data, data.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
};

export function buildWebp(exif?: ExifInput): Buffer {
  const vp8x = Buffer.alloc(10);
  vp8x[0] = exif ? 0x08 : 0;
  const body = Buffer.concat([
    Buffer.from('WEBP', 'latin1'),
    riffChunk('VP8X', vp8x),
    riffChunk('VP8 ', Buffer.alloc(11, 3)),
    ...(exif ? [riffChunk('EXIF', buildTiff(exif))] : []),
  ]);
  const head = Buffer.alloc(8);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

export function buildHeic(): Buffer {
  const ftyp = Buffer.alloc(24);
  ftyp.writeUInt32BE(24);
  ftyp.write('ftypheic', 4, 'latin1');
  ftyp.write('mif1heic', 16, 'latin1');
  return Buffer.concat([ftyp, Buffer.alloc(16)]);
}

/** ZIP sem compressão, com os arquivos na ordem dada. */
export function buildZip(entries: { name: string; data: string }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const data = Buffer.from(e.data, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + data.length;
  }
  const dir = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(dir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, eocd]);
}

export const docx = (macro = false) =>
  buildZip([
    { name: '[Content_Types].xml', data: '<Types/>' },
    { name: 'word/document.xml', data: '<w:document/>' },
    ...(macro ? [{ name: 'word/vbaProject.bin', data: 'vba' }] : []),
  ]);

export const xlsx = () =>
  buildZip([
    { name: '[Content_Types].xml', data: '<Types/>' },
    { name: 'xl/workbook.xml', data: '<workbook/>' },
  ]);

export const ods = (macro = false) =>
  buildZip([
    { name: 'mimetype', data: 'application/vnd.oasis.opendocument.spreadsheet' },
    { name: 'content.xml', data: '<office:document-content/>' },
    ...(macro ? [{ name: 'Basic/Standard/Module1.xml', data: 'Sub' }] : []),
  ]);

export const odt = () =>
  buildZip([
    { name: 'mimetype', data: 'application/vnd.oasis.opendocument.text' },
    { name: 'content.xml', data: '<office:document-content/>' },
  ]);

/** Foto de Boa Vista (RR): 2°49'10.2" N, 60°40'17.04" W. */
export const BOA_VISTA: ExifInput = {
  make: 'Câmera Teste',
  model: 'Modelo X',
  dateOriginal: '2026:05:10 14:32:05',
  offset: '-04:00',
  gps: { lat: [2, 49, 1020], latRef: 'N', lon: [60, 40, 1704], lonRef: 'W' },
};
