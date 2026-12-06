import { getDocumentProxy } from 'unpdf';
import { readZipEntries } from './zip.js';

export type ExtractionMethod = 'texto' | 'ocr' | 'sem_texto';

/** Códigos das ressalvas mostradas na tela (rótulos em @nexmind/contracts). */
export type ExtractionWarning =
  | 'ocr_desativado'
  | 'ocr_paginas_limitadas'
  | 'paginas_excedidas'
  | 'texto_truncado'
  | 'formato_sem_extracao'
  | 'sem_texto';

export interface Extraction {
  method: ExtractionMethod;
  text: string;
  pages: number | null;
  /**
   * Posição (em caracteres de `text`) em que começa cada página lida: a página N começa em
   * `pageOffsets[N - 1]`. Só para PDF (com texto ou OCR); serve para citar a página (fase 12).
   */
  pageOffsets: number[] | null;
  warnings: ExtractionWarning[];
}

/**
 * Junta as páginas com uma linha em branco e guarda onde cada uma começa. Página vazia começa
 * onde começaria a seguinte.
 */
export function joinPages(pages: string[]): { text: string; offsets: number[] } {
  let text = '';
  const offsets: number[] = [];
  for (const raw of pages) {
    const page = tidy(raw);
    if (page && text) text += '\n\n';
    offsets.push(text.length);
    text += page;
  }
  return { text, offsets };
}

/** Página (1 em diante) em que fica a posição `pos` do texto, ou null sem divisão por página. */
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

/** OCR (Tesseract) por trás de uma interface, para o teste e para o modo desligado. */
export interface OcrEngine {
  image(content: Buffer, mimeType: string): Promise<string>;
  /** Rasteriza e lê as primeiras `maxPages` páginas do PDF (um texto por página). */
  pdf(content: Buffer, maxPages: number): Promise<string[]>;
}

export interface ExtractOptions {
  /** Páginas lidas com texto (as demais ficam de fora, com ressalva). */
  maxPages: number;
  /** Páginas passadas no OCR. */
  ocrMaxPages: number;
  maxTextChars: number;
  /** Abaixo desta média de caracteres por página, o PDF é tratado como digitalizado. */
  minCharsPerPage: number;
  ocr: OcrEngine | null;
}

export const DEFAULT_EXTRACT_OPTIONS: Omit<ExtractOptions, 'ocr'> = {
  maxPages: 300,
  ocrMaxPages: 30,
  maxTextChars: 1_000_000,
  minCharsPerPage: 25,
};

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/tiff', 'image/webp']);
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};
function decodeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** Normaliza espaços sem perder as quebras de parágrafo. */
export function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[\t\u00a0 ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function docxText(content: Buffer): string {
  const parts = readZipEntries(content, (n) =>
    /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/.test(n),
  );
  const order = [...parts.keys()].sort((a, b) =>
    a === 'word/document.xml' ? -1 : b === 'word/document.xml' ? 1 : a.localeCompare(b),
  );
  if (!parts.has('word/document.xml')) throw new Error('DOCX sem word/document.xml');
  return order
    .map((name) =>
      decodeXml(
        parts
          .get(name)!
          .toString('utf8')
          .replace(/<w:tab\/>/g, '\t')
          .replace(/<w:br\/>/g, '\n')
          .replace(/<\/w:p>/g, '\n')
          .replace(/<[^>]+>/g, ''),
      ),
    )
    .join('\n');
}

export function xlsxText(content: Buffer): string {
  const parts = readZipEntries(content, (n) =>
    /^xl\/(sharedStrings\.xml|worksheets\/sheet\d+\.xml)$/.test(n),
  );
  const shared: string[] = [];
  const sst = parts.get('xl/sharedStrings.xml')?.toString('utf8') ?? '';
  for (const si of sst.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
    shared.push(
      decodeXml([...si[1]!.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')),
    );
  }
  const sheets = [...parts.keys()]
    .filter((n) => n.startsWith('xl/worksheets/'))
    .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
  const lines: string[] = [];
  for (const name of sheets) {
    const xml = parts.get(name)!.toString('utf8');
    for (const row of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells: string[] = [];
      for (const c of row[1]!.matchAll(/<c([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = c[1] ?? '';
        const body = c[2] ?? '';
        const type = attrs.match(/\bt="([^"]+)"/)?.[1];
        if (type === 's') {
          const idx = Number(body.match(/<v>(\d+)<\/v>/)?.[1]);
          if (Number.isInteger(idx) && shared[idx] !== undefined) cells.push(shared[idx]!);
        } else if (type === 'inlineStr') {
          cells.push(
            decodeXml([...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')),
          );
        } else {
          const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
          if (v !== undefined) cells.push(decodeXml(v));
        }
      }
      if (cells.length) lines.push(cells.join('\t'));
    }
    lines.push('');
  }
  return lines.join('\n');
}

async function pdfText(
  content: Buffer,
  maxPages: number,
): Promise<{ pages: string[]; total: number }> {
  const doc = await getDocumentProxy(new Uint8Array(content), {
    verbosity: 0,
    disableFontFace: true,
  });
  try {
    const pages: string[] = [];
    for (let i = 1; i <= Math.min(doc.numPages, maxPages); i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      pages.push(
        tc.items.map((it) => ('str' in it ? it.str + (it.hasEOL ? '\n' : ' ') : '')).join(''),
      );
      page.cleanup();
    }
    return { pages, total: doc.numPages };
  } finally {
    await doc.loadingTask.destroy();
  }
}

/**
 * Extrai o texto conforme o tipo: PDF com texto, DOCX, XLSX e texto puro sem OCR; imagem e PDF
 * digitalizado com OCR quando ligado. Formato sem extração ou OCR desligado viram ressalva.
 */
export async function extractContent(
  content: Buffer,
  mimeType: string,
  opts: ExtractOptions,
): Promise<Extraction> {
  const warnings: ExtractionWarning[] = [];
  let method: ExtractionMethod = 'texto';
  let text = '';
  let pages: number | null = null;
  let pageOffsets: number[] | null = null;

  if (mimeType === 'application/pdf') {
    const r = await pdfText(content, opts.maxPages);
    pages = r.total;
    if (r.total > opts.maxPages) warnings.push('paginas_excedidas');
    const joined = joinPages(r.pages);
    text = joined.text;
    pageOffsets = joined.offsets;
    const read = Math.min(r.total, opts.maxPages);
    if (text.replace(/\s/g, '').length < opts.minCharsPerPage * Math.max(1, read)) {
      // digitalizado (ou quase sem texto): OCR, se ligado
      if (opts.ocr) {
        const ocr = joinPages(await opts.ocr.pdf(content, opts.ocrMaxPages));
        if (r.total > opts.ocrMaxPages) warnings.push('ocr_paginas_limitadas');
        if (ocr.text.length > text.length) {
          text = ocr.text;
          pageOffsets = ocr.offsets;
          method = 'ocr';
        }
      } else warnings.push('ocr_desativado');
    }
  } else if (IMAGE_TYPES.has(mimeType)) {
    pages = 1;
    if (opts.ocr) {
      text = tidy(await opts.ocr.image(content, mimeType));
      method = 'ocr';
    } else {
      warnings.push('ocr_desativado');
      method = 'sem_texto';
    }
  } else if (mimeType === DOCX) {
    text = tidy(docxText(content));
  } else if (mimeType === XLSX) {
    text = tidy(xlsxText(content));
  } else if (mimeType.startsWith('text/')) {
    text = tidy(content.toString('utf8'));
  } else {
    warnings.push('formato_sem_extracao');
    method = 'sem_texto';
  }

  if (text.length > opts.maxTextChars) {
    text = text.slice(0, opts.maxTextChars);
    if (pageOffsets) pageOffsets = pageOffsets.filter((o) => o < opts.maxTextChars);
    warnings.push('texto_truncado');
  }
  if (!text) pageOffsets = null;
  if (!text && method !== 'sem_texto') {
    if (!warnings.includes('ocr_desativado')) warnings.push('sem_texto');
    method = 'sem_texto';
  } else if (!text && !warnings.length) warnings.push('sem_texto');
  return { method, text, pages, pageOffsets, warnings };
}
