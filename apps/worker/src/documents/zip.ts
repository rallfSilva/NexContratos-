import { inflateRawSync } from 'node:zlib';

/**
 * Leitor mínimo de ZIP (DOCX e XLSX) com proteção contra arquivo-bomba: lê o diretório central,
 * limita o número de entradas, o tamanho declarado e o tamanho real descompactado de cada uma e
 * do total. Só entradas armazenadas (0) ou deflate (8).
 */
export interface ZipLimits {
  maxEntries: number;
  maxEntryBytes: number;
  maxTotalBytes: number;
}

export const DEFAULT_ZIP_LIMITS: ZipLimits = {
  maxEntries: 5_000,
  maxEntryBytes: 30 * 1024 * 1024,
  maxTotalBytes: 100 * 1024 * 1024,
};

export class ZipLimitError extends Error {}

interface Entry {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  localOffset: number;
}

function centralDirectory(buf: Buffer, limits: ZipLimits): Entry[] {
  // fim do diretório central: assinatura 0x06054b50 nos últimos 64 KiB + 22 bytes
  let eocd = -1;
  for (let p = buf.length - 22; p >= Math.max(0, buf.length - 65_557); p--) {
    if (buf.readUInt32LE(p) === 0x06054b50) {
      eocd = p;
      break;
    }
  }
  if (eocd < 0) throw new Error('arquivo compactado inválido');
  const count = buf.readUInt16LE(eocd + 10);
  if (count > limits.maxEntries) throw new ZipLimitError('arquivo compactado com entradas demais');
  let p = buf.readUInt32LE(eocd + 16);
  const entries: Entry[] = [];
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) {
      throw new Error('arquivo compactado inválido');
    }
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    entries.push({
      method: buf.readUInt16LE(p + 10),
      compressedSize: buf.readUInt32LE(p + 20),
      size: buf.readUInt32LE(p + 24),
      localOffset: buf.readUInt32LE(p + 42),
      name: buf.subarray(p + 46, p + 46 + nameLen).toString('utf8'),
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** Lê as entradas cujo nome passa no filtro, respeitando os limites. */
export function readZipEntries(
  buf: Buffer,
  wanted: (name: string) => boolean,
  limits: ZipLimits = DEFAULT_ZIP_LIMITS,
): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  let total = 0;
  for (const e of centralDirectory(buf, limits)) {
    if (!wanted(e.name)) continue;
    if (e.size > limits.maxEntryBytes) {
      throw new ZipLimitError(`entrada ${e.name} grande demais depois de descompactada`);
    }
    const p = e.localOffset;
    if (p + 30 > buf.length || buf.readUInt32LE(p) !== 0x04034b50) {
      throw new Error('arquivo compactado inválido');
    }
    const start = p + 30 + buf.readUInt16LE(p + 26) + buf.readUInt16LE(p + 28);
    const data = buf.subarray(start, start + e.compressedSize);
    let content: Buffer;
    if (e.method === 0) content = Buffer.from(data);
    else if (e.method === 8) {
      try {
        // o tamanho declarado pode mentir: o limite vale para o que sai de fato
        content = inflateRawSync(data, { maxOutputLength: limits.maxEntryBytes });
      } catch (err) {
        if ((err as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') {
          throw new ZipLimitError(`entrada ${e.name} grande demais depois de descompactada`);
        }
        throw err;
      }
    } else throw new Error(`compressão não suportada em ${e.name}`);
    total += content.length;
    if (total > limits.maxTotalBytes) {
      throw new ZipLimitError('conteúdo descompactado grande demais');
    }
    out.set(e.name, content);
  }
  return out;
}
