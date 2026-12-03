/**
 * Valores monetários trafegam como string decimal (ex.: "1234.56"), espelhando o
 * NUMERIC do PostgreSQL. Nunca use number para somar dinheiro.
 */

const DECIMAL_PATTERN = /^-?\d+(\.\d+)?$/;

export function isDecimalString(value: string): boolean {
  return DECIMAL_PATTERN.test(value);
}

/**
 * Formata um decimal em texto ("-1234567.891") no padrão brasileiro sem passar por `Number`
 * (nenhum arredondamento binário em valores grandes). Arredonda meio para cima nas casas pedidas.
 */
export function formatDecimalBR(value: string, places: number): string {
  const m = /^(-)?(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!m) return value;
  const negative = m[1] === '-';
  let int = m[2]!.replace(/^0+(?=\d)/, '');
  let frac = (m[3] ?? '').padEnd(places + 1, '0');
  const roundUp = Number(frac[places]) >= 5;
  frac = frac.slice(0, places);
  if (roundUp) {
    const digits = (int + frac).split('').map(Number);
    let i = digits.length - 1;
    while (i >= 0) {
      if (digits[i]! < 9) {
        digits[i]! += 1;
        break;
      }
      digits[i] = 0;
      i -= 1;
    }
    let joined = digits.join('');
    if (i < 0) joined = `1${joined}`;
    int = joined.slice(0, joined.length - places) || '0';
    frac = joined.slice(joined.length - places);
  }
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const isZero = /^0*$/.test(int + frac);
  return `${negative && !isZero ? '-' : ''}${grouped}${places ? `,${frac}` : ''}`;
}

/** Formata uma string decimal em BRL para exibição ("R$ 1.234,56"), sem passar por number. */
export function formatBRL(value: string): string {
  if (!isDecimalString(value)) throw new RangeError(`Valor monetário inválido: ${value}`);
  return `R$\u00a0${formatDecimalBR(value, 2)}`;
}
