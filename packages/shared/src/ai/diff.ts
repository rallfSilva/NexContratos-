/**
 * Comparação de textos por parágrafo (fase 12, entrega 4). As diferenças saem deste algoritmo,
 * nunca do modelo: a IA só resume os blocos já achados.
 */

export interface TextUnit {
  /** Texto com espaços normalizados (é o que se compara). */
  text: string;
  /** Posição do início no texto original (para achar a página). */
  pos: number;
}

export interface DiffBlock {
  change: 'incluido' | 'removido' | 'alterado';
  before: TextUnit[];
  after: TextUnit[];
}

/** Acima disso (células da tabela de LCS) compara só por presença do parágrafo. */
const MAX_CELLS = 4_000_000;

/** Divide em parágrafos (linhas não vazias), com espaços normalizados. */
export function splitUnits(text: string): TextUnit[] {
  const out: TextUnit[] = [];
  const re = /[^\n]+/g;
  for (const m of text.matchAll(re)) {
    const t = m[0].replace(/\s+/g, ' ').trim();
    if (t) out.push({ text: t, pos: m.index });
  }
  return out;
}

type Op = { op: 'eq' | 'del' | 'ins'; a: number; b: number };

function lcsOps(a: string[], b: string[]): Op[] {
  const n = a.length;
  const m = b.length;
  if (n * m > MAX_CELLS) {
    // texto grande demais para a tabela: parágrafo presente dos dois lados conta como igual
    const inB = new Set(b);
    const inA = new Set(a);
    const ops: Op[] = [];
    let j = 0;
    for (let i = 0; i < n; i += 1) {
      if (inB.has(a[i]!)) continue;
      ops.push({ op: 'del', a: i, b: -1 });
    }
    for (; j < m; j += 1) if (!inA.has(b[j]!)) ops.push({ op: 'ins', a: -1, b: j });
    return ops;
  }
  const w = m + 1;
  const t = new Int32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      t[i * w + j] =
        a[i] === b[j]
          ? t[(i + 1) * w + j + 1]! + 1
          : Math.max(t[(i + 1) * w + j]!, t[i * w + j + 1]!);
    }
  }
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ op: 'eq', a: i, b: j });
      i += 1;
      j += 1;
    } else if (t[(i + 1) * w + j]! >= t[i * w + j + 1]!) {
      ops.push({ op: 'del', a: i, b: -1 });
      i += 1;
    } else {
      ops.push({ op: 'ins', a: -1, b: j });
      j += 1;
    }
  }
  for (; i < n; i += 1) ops.push({ op: 'del', a: i, b: -1 });
  for (; j < m; j += 1) ops.push({ op: 'ins', a: -1, b: j });
  return ops;
}

/**
 * Blocos de diferença entre duas versões: parágrafos removidos e incluídos vizinhos formam um
 * bloco "alterado". Prefixo e sufixo comuns saem antes da comparação.
 */
export function diffTexts(before: string, after: string): DiffBlock[] {
  const a = splitUnits(before);
  const b = splitUnits(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start]!.text === b[start]!.text) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1]!.text === b[endB - 1]!.text) {
    endA -= 1;
    endB -= 1;
  }
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const ops = lcsOps(
    midA.map((u) => u.text),
    midB.map((u) => u.text),
  );
  const blocks: DiffBlock[] = [];
  let cur: { before: TextUnit[]; after: TextUnit[] } | null = null;
  const flush = () => {
    if (!cur) return;
    const change =
      cur.before.length && cur.after.length
        ? 'alterado'
        : cur.before.length
          ? 'removido'
          : 'incluido';
    blocks.push({ change, before: cur.before, after: cur.after });
    cur = null;
  };
  for (const o of ops) {
    if (o.op === 'eq') {
      flush();
      continue;
    }
    cur ??= { before: [], after: [] };
    if (o.op === 'del') cur.before.push(midA[o.a]!);
    else cur.after.push(midB[o.b]!);
  }
  flush();
  return blocks;
}
