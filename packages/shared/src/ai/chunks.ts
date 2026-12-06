import { createHash } from 'node:crypto';

/** Fragmento de um documento para a busca por sentido. */
export interface TextChunk {
  ordinal: number;
  /** Páginas (base 1) onde o fragmento começa e termina; nulo sem marcação de página. */
  pageStart: number | null;
  pageEnd: number | null;
  content: string;
  hash: string;
}

export interface ChunkOptions {
  /** Tamanho alvo, em caracteres (~400 tokens). */
  target?: number;
  /** Tamanho máximo antes de cortar à força. */
  max?: number;
  /** Sobreposição entre fragmentos vizinhos. */
  overlap?: number;
}

const BREAKS = ['\n\n', '\n', '. ', '; ', ', ', ' '];

/** Página (base 1) de uma posição do texto, pelos inícios de página gravados na extração. */
export function pageAt(offsets: readonly number[] | null | undefined, pos: number): number | null {
  if (!offsets?.length) return null;
  let lo = 0;
  let hi = offsets.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offsets[mid]! <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/**
 * Divide o texto extraído em fragmentos de tamanho parecido, cortando de preferência entre
 * parágrafos, depois linhas, frases e palavras, com sobreposição para não perder contexto na
 * divisa. Cada fragmento sabe em que página começa e termina.
 */
export function chunkText(
  text: string,
  pageOffsets: readonly number[] | null | undefined,
  opts: ChunkOptions = {},
): TextChunk[] {
  const target = opts.target ?? 1600;
  const max = opts.max ?? 2400;
  const overlap = Math.min(opts.overlap ?? 200, Math.floor(target / 4));
  const chunks: TextChunk[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + max);
    if (end < text.length) {
      const floor = start + Math.floor(target * 0.6);
      const ceil = Math.min(text.length, start + target);
      let cut = -1;
      for (const b of BREAKS) {
        // procura a quebra mais perto do alvo, primeiro antes, depois até o máximo
        const before = text.lastIndexOf(b, ceil);
        if (before >= floor) {
          cut = before + b.length;
          break;
        }
        const after = text.indexOf(b, ceil);
        if (after !== -1 && after + b.length <= end) {
          cut = after + b.length;
          break;
        }
      }
      if (cut > start) end = cut;
    }
    const raw = text.slice(start, end);
    const content = raw.trim();
    if (content) {
      const lead = raw.length - raw.trimStart().length;
      const from = start + lead;
      const to = from + content.length - 1;
      chunks.push({
        ordinal: chunks.length,
        pageStart: pageAt(pageOffsets, from),
        pageEnd: pageAt(pageOffsets, to),
        content,
        hash: sha256(content),
      });
    }
    if (end >= text.length) break;
    // volta a sobreposição, começando numa palavra inteira
    let next = Math.max(start + 1, end - overlap);
    const space = text.indexOf(' ', next);
    if (space !== -1 && space < end) next = space + 1;
    start = next;
  }
  return chunks;
}

/** CPF mascarado em tudo o que vai ao provedor (LGPD). CNPJ é público e fica como está. */
export function maskCpf(text: string): string {
  return text.replace(
    /(?<!\d|\d[./-])(\d{3})\.?(\d{3})\.?(\d{3})-?(\d{2})(?!\d|[./-]\d)/g,
    (_m, _a: string, _b: string, _c: string, d: string) => `***.***.***-${d}`,
  );
}
