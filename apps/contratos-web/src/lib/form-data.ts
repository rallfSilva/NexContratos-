/** Leitura de campos de formulário para as ações de servidor. */
export const text = (fd: FormData, key: string): string => {
  const v = fd.get(key);
  return typeof v === 'string' ? v : '';
};

/** Campo opcional: vazio vira `null` (a API limpa o valor). */
export const orNull = (fd: FormData, key: string): string | null => text(fd, key).trim() || null;

/** Vários campos de texto de uma vez, como chegam do formulário. */
export const texts = <K extends string>(fd: FormData, keys: readonly K[]): Record<K, string> =>
  Object.fromEntries(keys.map((k) => [k, text(fd, k)])) as Record<K, string>;

export const checked = (fd: FormData, key: string): boolean => fd.get(key) === 'on';

/** Monta a URL de uma lista mantendo os filtros e trocando só o que mudou. */
export function listHref(
  base: string,
  params: Record<string, string | undefined>,
  change: Record<string, string | undefined>,
): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...params, ...change })) if (v) q.set(k, v);
  const s = q.toString();
  return s ? `${base}?${s}` : base;
}
