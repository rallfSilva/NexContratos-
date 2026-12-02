import type { OrgUnit } from '@nexmind/contracts';

/** Unidades em ordem de árvore (pai antes dos filhos), com a profundidade de cada uma. */
export function flattenTree(units: OrgUnit[]): (OrgUnit & { depth: number })[] {
  const ids = new Set(units.map((u) => u.id));
  const byParent = new Map<string | null, OrgUnit[]>();
  for (const u of units) {
    // filho de unidade fora da lista (ex.: pai arquivado) aparece na raiz
    const key = u.parentId && ids.has(u.parentId) ? u.parentId : null;
    byParent.set(key, [...(byParent.get(key) ?? []), u]);
  }
  const out: (OrgUnit & { depth: number })[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const u of byParent.get(parent) ?? []) {
      out.push({ ...u, depth });
      walk(u.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}
