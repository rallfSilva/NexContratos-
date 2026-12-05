'use client';

import { Card, CardHeader, EmptyState } from '@nexmind/ui';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

export interface CountRow {
  label: string;
  total: number;
}

export interface ValueRow {
  label: string;
  consumed: number;
  available: number;
  consumedText: string;
  availableText: string;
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

const plural = (n: number) => `${n} ata${n === 1 ? '' : 's'}`;

/** Barras horizontais de uma série (quantidade de atas), com tabela para leitores de tela. */
export function CountChart({
  title,
  description,
  rows,
  testId,
}: {
  title: string;
  description: string;
  rows: CountRow[];
  testId: string;
}) {
  const height = Math.max(120, rows.length * 44 + 24);
  return (
    <Card>
      <CardHeader title={title} description={description} />
      {rows.length === 0 ? (
        <EmptyState title="Nenhuma ata" />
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
                  width={150}
                  tick={AXIS}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip {...TOOLTIP} formatter={(v) => [plural(Number(v)), 'Atas']} />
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
                  <td>{plural(r.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/**
 * Consumo dos saldos: barra empilhada (contratado e disponível) em valor. Os números exibidos
 * saem do texto decimal da API; `Number` só dá a geometria.
 */
export function ConsumptionChart({ rows }: { rows: ValueRow[] }) {
  return (
    <Card>
      <CardHeader
        title="Consumo das atas em vigor"
        description="Valor já contratado e valor ainda disponível (quantidade × preço registrado)."
      />
      <div className="p-5" data-testid="atas-consumption">
        <div aria-hidden="true" style={{ height: 140 }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} layout="vertical" margin={{ left: 8, right: 16 }}>
              <XAxis type="number" hide />
              <YAxis type="category" dataKey="label" hide />
              <Tooltip
                {...TOOLTIP}
                formatter={(_v, name, item) => {
                  const row = item.payload as ValueRow;
                  return name === 'Contratado'
                    ? [row.consumedText, name]
                    : [row.availableText, name];
                }}
              />
              <Legend
                verticalAlign="bottom"
                iconType="square"
                wrapperStyle={{ fontSize: 13, color: 'var(--fg)' }}
              />
              <Bar
                dataKey="consumed"
                name="Contratado"
                stackId="v"
                fill="var(--chart-1)"
                barSize={28}
                radius={[4, 0, 0, 4]}
                stroke="var(--surface)"
                strokeWidth={2}
              />
              <Bar
                dataKey="available"
                name="Disponível"
                stackId="v"
                fill="var(--chart-2)"
                barSize={28}
                radius={[0, 4, 4, 0]}
                stroke="var(--surface)"
                strokeWidth={2}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
          {rows.map((r) => (
            <div key={r.label} className="contents">
              <div>
                <dt className="text-fg-muted">Contratado</dt>
                <dd className="font-medium tabular-nums text-fg">{r.consumedText}</dd>
              </div>
              <div>
                <dt className="text-fg-muted">Disponível</dt>
                <dd className="font-medium tabular-nums text-fg">{r.availableText}</dd>
              </div>
            </div>
          ))}
        </dl>
      </div>
    </Card>
  );
}
