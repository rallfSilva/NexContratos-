'use client';

import type { WithholdingType } from '@nexmind/contracts';
import { WITHHOLDING_TAXES } from '@nexmind/contracts';
import { Button } from '@nexmind/ui';
import { useState } from 'react';

export interface WithholdingRow {
  key: string;
  withholdingTypeId: string;
  baseAmount: string;
  rate: string;
  amount: string;
  notes: string;
}

const cell = 'block min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm';

/** Retenções na fonte: tipo, base, alíquota e valor (a API avisa se base × alíquota não bate). */
export function WithholdingEditor({
  types,
  name = 'withholdings',
  defaultBase = '',
  error,
}: {
  types: WithholdingType[];
  name?: string;
  defaultBase?: string;
  error?: string | undefined;
}) {
  const active = types.filter((t) => t.active);
  const blank = (): WithholdingRow => ({
    key: crypto.randomUUID(),
    withholdingTypeId: active[0]?.id ?? '',
    baseAmount: defaultBase,
    rate: '',
    amount: '',
    notes: '',
  });
  const [rows, setRows] = useState<WithholdingRow[]>([]);
  const set = (i: number, patch: Partial<WithholdingRow>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-medium text-fg">Retenções na fonte</legend>
      <input
        type="hidden"
        name={name}
        value={JSON.stringify(
          rows.map((r) => ({
            withholdingTypeId: r.withholdingTypeId,
            baseAmount: r.baseAmount,
            rate: r.rate,
            amount: r.amount,
            notes: r.notes,
          })),
        )}
      />
      {error ? <p className="text-sm text-critical">{error}</p> : null}
      {rows.length === 0 ? (
        <p className="text-sm text-fg-muted">Nenhuma retenção incluída.</p>
      ) : null}
      <ol className="space-y-3">
        {rows.map((r, i) => (
          <li key={r.key} className="rounded-xl border border-line p-4">
            <div className="grid gap-3 sm:grid-cols-4">
              <label className="text-sm sm:col-span-4">
                <span className="mb-1 block text-fg-muted">Tipo da retenção {i + 1}</span>
                <select
                  className={cell}
                  value={r.withholdingTypeId}
                  onChange={(e) => set(i, { withholdingTypeId: e.target.value })}
                >
                  {active.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({WITHHOLDING_TAXES[t.tax]})
                    </option>
                  ))}
                </select>
              </label>
              {(
                [
                  ['baseAmount', 'Base (R$)'],
                  ['rate', 'Alíquota (%)'],
                  ['amount', 'Valor retido (R$)'],
                ] as const
              ).map(([field, label]) => (
                <label key={field} className="text-sm">
                  <span className="mb-1 block text-fg-muted">
                    {label}
                    <span className="sr-only"> da retenção {i + 1}</span>
                  </span>
                  <input
                    className={cell}
                    inputMode="decimal"
                    value={r[field]}
                    onChange={(e) => set(i, { [field]: e.target.value })}
                  />
                </label>
              ))}
              <div className="flex items-end">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
                >
                  Remover retenção {i + 1}
                </Button>
              </div>
            </div>
          </li>
        ))}
      </ol>
      {active.length > 0 ? (
        <Button type="button" variant="secondary" onClick={() => setRows((rs) => [...rs, blank()])}>
          Incluir retenção
        </Button>
      ) : (
        <p className="text-sm text-fg-muted">Nenhum tipo de retenção ativo.</p>
      )}
    </fieldset>
  );
}
