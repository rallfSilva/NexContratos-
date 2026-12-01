/**
 * Valores monetários trafegam como string decimal (ex.: "1234.56"), espelhando o
 * NUMERIC do PostgreSQL. Nunca use number para somar dinheiro.
 */

const DECIMAL_PATTERN = /^-?\d+(\.\d+)?$/;

export function isDecimalString(value: string): boolean {
  return DECIMAL_PATTERN.test(value);
}

const brlFormatter = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

/**
 * Formata uma string decimal em BRL para exibição. A conversão para number é
 * aceitável só na exibição (até 15 dígitos significativos).
 */
export function formatBRL(value: string): string {
  if (!isDecimalString(value)) throw new RangeError(`Valor monetário inválido: ${value}`);
  return brlFormatter.format(Number(value));
}
