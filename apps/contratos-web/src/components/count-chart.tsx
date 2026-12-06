'use client';

import { Card, CardHeader, EmptyState } from '@nexmind/ui';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

export interface CountRow {
  label: string;
  total: number;
}

const AXIS = { fill: 'var(--fg-muted)', fontSize: 12 };
const TOOLTIP = {
  contentStyle: {
    background: 'var(--surface)',
    border: '1px solid var(--line)',
    borderRadius: 8,
    fontSize: 13,
  },
  labelStyle: { color: 'var(--fg)', fontWeight: 600 },
  itemStyle: { color: 'var(--fg)' },
  cursor: { fill: 'var(--line)', opacity: 0.4 },
};

/**
 * Barras horizontais de uma contagem (documentos, tarefas, processos), com tabela para leitores
 * de tela. Os números vêm da API com o filtro de acesso de quem vê.
 */
export function CountChart({
  title,
  description,
  rows,
  unit,
  testId,
  empty = 'Nada para mostrar',
}: {
  title: string;
  description?: string;
  rows: CountRow[];
  /** Singular e plural da unidade (ex.: ['documento', 'documentos']). */
  unit: [string, string];
  testId?: string;
  empty?: string;
}) {
  const height = Math.max(120, rows.length * 44 + 24);
  const label = (n: number) => `${n} ${n === 1 ? unit[0] : unit[1]}`;
  return (
    <Card>
      <CardHeader title={title} description={description} />
      {rows.length === 0 ? (
        <EmptyState title={empty} />
      ) : (
        <div className="p-5" data-testid={testId}>
          <div aria-hidden="true" style={{ height }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={rows} layout="vertical" margin={{ left: 8, right: 32 }}>
                <CartesianGrid horizontal={false} stroke="var(--line)" />
                <XAxis type="number" allowDecimals={false} tick={AXIS} axisLine={false} />
                <YAxis
                  type="category"
                  dataKey="label"
                  width={170}
                  tick={AXIS}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip {...TOOLTIP} formatter={(v) => [label(Number(v)), title]} />
                <Bar
                  dataKey="total"
                  fill="var(--chart-1)"
                  radius={[0, 4, 4, 0]}
                  barSize={20}
                  label={{ position: 'right', fill: 'var(--fg-muted)', fontSize: 12 }}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <table className="sr-only">
            <caption>{title}</caption>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label}>
                  <th scope="row">{r.label}</th>
                  <td>{label(r.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
