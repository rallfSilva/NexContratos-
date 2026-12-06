import { type CsvCell, buildCsv } from './csv.js';
import { type XlsxCell, type XlsxSheet, buildXlsx } from './xlsx.js';

/** Seção tabular de relatório (mesmo formato dos PDFs), exportada em XLSX ou CSV. */
export interface TabularSection {
  title: string;
  columns: { label: string; kind?: string }[];
  rows: (string | number | null)[][];
  empty: string;
}

const cell = (kind: string | undefined, v: string | number | null): XlsxCell => {
  if (v === null) return null;
  if (kind === 'money') return { money: String(v) };
  if (kind === 'date') return { date: String(v) };
  if (kind === 'number') return typeof v === 'number' ? v : String(v);
  return String(v);
};

/** Planilha com a aba "Resumo" (cabeçalho e aviso) e uma aba por seção. */
export function reportToXlsx(
  header: [string, string][],
  sections: TabularSection[],
  notice: string,
): Buffer {
  const sheets: XlsxSheet[] = [
    {
      name: 'Resumo',
      headerRows: [0],
      widths: [24, 80],
      rows: [...header.map(([k, v]): XlsxCell[] => [k, v]), [], [notice]],
    },
    ...sections.map((s) => ({
      name: s.title,
      headerRows: [0],
      widths: s.columns.map((c) => (!c.kind || c.kind === 'text' ? 30 : 16)),
      rows: [
        s.columns.map((c) => c.label),
        ...s.rows.map((row) => row.map((v, i) => cell(s.columns[i]?.kind, v))),
      ],
    })),
  ];
  return buildXlsx(sheets);
}

/** CSV com o cabeçalho, as seções em sequência e o aviso no fim. */
export function reportToCsv(
  header: [string, string][],
  sections: TabularSection[],
  notice: string,
): Buffer {
  const rows: CsvCell[][] = [...header.map(([k, v]) => [k, v])];
  for (const s of sections) {
    rows.push(
      [],
      [s.title],
      s.columns.map((c) => c.label),
    );
    for (const row of s.rows) rows.push(row.map((v, i) => cell(s.columns[i]?.kind, v)));
    if (s.rows.length === 0) rows.push([s.empty]);
  }
  rows.push([], [notice]);
  return buildCsv(rows);
}
