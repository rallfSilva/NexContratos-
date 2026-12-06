/**
 * Campos achados no texto por regra determinística (sem IA): CNPJ e CPF com dígito verificador,
 * datas, valores em reais, número de processo e número de contrato. Tudo sai marcado como
 * "extração automática" e só vale depois da confirmação de uma pessoa autorizada.
 */
export type FieldType = 'cnpj' | 'cpf' | 'data' | 'valor' | 'processo' | 'contrato';

export interface ExtractedField {
  fieldType: FieldType;
  /** Trecho como apareceu no texto. */
  rawValue: string;
  /** Forma normalizada (dígitos, data ISO, valor com ponto decimal). */
  value: string;
  occurrences: number;
}

/** Limite de campos por tipo (texto enorme não vira milhares de linhas). */
export const MAX_FIELDS_PER_TYPE = 50;

export function isValidCnpj(digits: string): boolean {
  if (!/^\d{14}$/.test(digits) || /^(\d)\1{13}$/.test(digits)) return false;
  const calc = (len: number) => {
    const weights =
      len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = weights.reduce((s, w, i) => s + w * Number(digits[i]), 0);
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return calc(12) === Number(digits[12]) && calc(13) === Number(digits[13]);
}

export function isValidCpf(digits: string): boolean {
  if (!/^\d{11}$/.test(digits) || /^(\d)\1{10}$/.test(digits)) return false;
  const calc = (len: number) => {
    let sum = 0;
    for (let i = 0; i < len; i++) sum += Number(digits[i]) * (len + 1 - i);
    const r = (sum * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return calc(9) === Number(digits[9]) && calc(10) === Number(digits[10]);
}

const MONTHS: Record<string, number> = {
  janeiro: 1,
  fevereiro: 2,
  marco: 3,
  abril: 4,
  maio: 5,
  junho: 6,
  julho: 7,
  agosto: 8,
  setembro: 9,
  outubro: 10,
  novembro: 11,
  dezembro: 12,
};

function isoDate(y: number, m: number, d: number): string | null {
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1) return null;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (d > last) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

const strip = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Acha os campos no texto. A ordem do resultado segue a primeira ocorrência de cada valor. */
export function extractFields(text: string): ExtractedField[] {
  const found = new Map<string, ExtractedField>();
  const counts = new Map<FieldType, number>();
  const add = (fieldType: FieldType, rawValue: string, value: string) => {
    const key = `${fieldType}:${value}`;
    const prev = found.get(key);
    if (prev) {
      prev.occurrences += 1;
      return;
    }
    const n = counts.get(fieldType) ?? 0;
    if (n >= MAX_FIELDS_PER_TYPE) return;
    counts.set(fieldType, n + 1);
    found.set(key, { fieldType, rawValue: rawValue.trim(), value, occurrences: 1 });
  };

  // CNPJ: 11.222.333/0001-81 ou 14 dígitos seguidos (com dígito verificador válido)
  for (const m of text.matchAll(/(?<!\d)(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})(?!\d|-\d)/g)) {
    const digits = m[1]!.replace(/\D/g, '');
    if (isValidCnpj(digits)) add('cnpj', m[1]!, digits);
  }
  // CPF: 123.456.789-09 ou 11 dígitos seguidos
  for (const m of text.matchAll(/(?<![\d./])(\d{3}\.?\d{3}\.?\d{3}-?\d{2})(?![\d/]|-\d)/g)) {
    const digits = m[1]!.replace(/\D/g, '');
    if (isValidCpf(digits)) add('cpf', m[1]!, digits);
  }
  // Datas: 10/03/2026, 10.03.2026, 10-03-2026 e "10 de março de 2026"
  for (const m of text.matchAll(/(?<!\d)(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?!\d)/g)) {
    const iso = isoDate(Number(m[3]), Number(m[2]), Number(m[1]));
    if (iso) add('data', m[0], iso);
  }
  for (const m of text.matchAll(/(?<!\d)(\d{1,2})º?\s+de\s+([A-Za-zÀ-ÿ]+)\s+de\s+(\d{4})(?!\d)/g)) {
    const month = MONTHS[strip(m[2]!)];
    const iso = month ? isoDate(Number(m[3]), month, Number(m[1])) : null;
    if (iso) add('data', m[0], iso);
  }
  // Valores em reais: R$ 1.234.567,89 (exige o símbolo, para não confundir com outros números)
  for (const m of text.matchAll(/R\$\s?(\d{1,3}(?:\.\d{3})*|\d+),(\d{2})(?!\d)/g)) {
    const value = `${m[1]!.replace(/\./g, '')}.${m[2]}`;
    add('valor', m[0], value.replace(/^0+(?=\d)/, ''));
  }
  // Processo: número precedido da palavra "processo" (formatos variados do órgão)
  for (const m of text.matchAll(
    /processo(?:\s+administrativo)?(?:\s+(?:n[º°o.]*|número))?\s*[:.]?\s*([0-9][0-9./-]{3,30}[0-9])/gi,
  )) {
    add('processo', m[1]!, m[1]!);
  }
  // Contrato: "contrato nº 001/2026"
  for (const m of text.matchAll(
    /contrato(?:\s+administrativo)?\s*(?:n[º°o.]*|número)?\s*[:.]?\s*(\d{1,6}\/\d{4})(?!\d)/gi,
  )) {
    add('contrato', m[1]!, m[1]!);
  }
  return [...found.values()];
}
