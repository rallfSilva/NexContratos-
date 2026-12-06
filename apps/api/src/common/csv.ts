import { neutralizeFormula } from './spreadsheet-safety';

/**
 * CSV para planilhas em português: separador `;`, decimal com vírgula, UTF-8 com BOM (o Excel
 * reconhece acentos) e quebra de linha CRLF. Texto passa pela proteção contra fórmula.
 */
export type CsvCell = string | number | null | { money: string } | { date: string };

const quote = (v: string) => (/[;"\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

function cellText(cell: CsvCell): string {
  if (cell === null) return '';
  if (typeof cell === 'number') return String(cell).replace('.', ',');
  if (typeof cell === 'object' && 'money' in cell) {
    return /^-?\d+(\.\d+)?$/.test(cell.money)
      ? cell.money.replace('.', ',')
      : quote(neutralizeFormula(cell.money));
  }
  if (typeof cell === 'object' && 'date' in cell) {
    return /^\d{4}-\d{2}-\d{2}$/.test(cell.date) ? cell.date.split('-').reverse().join('/') : '';
  }
  return quote(neutralizeFormula(cell));
}

export function buildCsv(rows: CsvCell[][]): Buffer {
  const body = rows.map((r) => r.map(cellText).join(';')).join('\r\n');
  return Buffer.from(`\uFEFF${body}\r\n`, 'utf8');
}
