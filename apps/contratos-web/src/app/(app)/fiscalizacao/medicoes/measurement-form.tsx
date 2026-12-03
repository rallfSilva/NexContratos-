'use client';

import type { MeasurementItemInput } from '@nexmind/contracts';
import { Button, Field, inputClass } from '@nexmind/ui';
import { useActionState, useState } from 'react';
import { FormMessage } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

export interface MeasurementRow {
  key: string;
  contractItemId: string | null;
  /** Rótulo do item do contrato (só leitura) ou vazio para item fora do contrato. */
  itemLabel: string;
  /** Quantidade contratada e já aceita, para orientar quem mede. */
  balance: string | null;
  description: string;
  unit: string;
  reportedQuantity: string;
  acceptedQuantity: string;
  rejectedQuantity: string;
  notes: string;
}

const cell = 'block min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm';
const qty = (s: string) => s.trim().replace(',', '.');

/** Medição: período, observações e itens com quantidades informadas, aceitas e recusadas. */
export function MeasurementForm({
  action,
  hidden,
  rows: initialRows,
  inspections,
  initial,
  submitLabel,
  idempotent,
}: {
  action: Action;
  hidden: Record<string, string>;
  rows: MeasurementRow[];
  inspections: Record<string, string>;
  initial: Record<string, string>;
  submitLabel: string;
  idempotent?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const [key] = useState(() => (idempotent ? crypto.randomUUID() : ''));
  const [rows, setRows] = useState(initialRows);
  const v = (name: string) => state.values?.[name] ?? initial[name] ?? '';
  const err = (name: string) => state.fieldErrors?.[name];
  const set = (i: number, patch: Partial<MeasurementRow>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const addFree = () =>
    setRows((rs) => [
      ...rs,
      {
        key: crypto.randomUUID(),
        contractItemId: null,
        itemLabel: '',
        balance: null,
        description: '',
        unit: '',
        reportedQuantity: '',
        acceptedQuantity: '',
        rejectedQuantity: '',
        notes: '',
      },
    ]);
  // Linha sem quantidade informada fica de fora da medição.
  const payload: MeasurementItemInput[] = rows
    .filter((r) => qty(r.reportedQuantity))
    .map((r) => ({
      contractItemId: r.contractItemId,
      description: r.description.trim(),
      unit: r.unit.trim() || null,
      reportedQuantity: qty(r.reportedQuantity),
      acceptedQuantity: qty(r.acceptedQuantity) || '0',
      rejectedQuantity: qty(r.rejectedQuantity) || '0',
      notes: r.notes.trim() || null,
    }));

  return (
    <form action={formAction} className="space-y-5 p-5" noValidate>
      {Object.entries(hidden).map(([k, val]) => (
        <input key={k} type="hidden" name={k} value={val} />
      ))}
      {idempotent ? <input type="hidden" name="idempotencyKey" value={key} /> : null}
      <input type="hidden" name="items" value={JSON.stringify(payload)} />
      <FormMessage message={state.message} />

      <div className="grid gap-4 sm:grid-cols-3">
        {(
          [
            ['periodStart', 'Início do período *'],
            ['periodEnd', 'Fim do período *'],
          ] as const
        ).map(([name, label]) => (
          <Field key={name} label={label} htmlFor={`m-${name}`}>
            <input
              id={`m-${name}`}
              name={name}
              type="date"
              required
              defaultValue={v(name)}
              aria-invalid={err(name) ? true : undefined}
              className={inputClass}
            />
            {err(name) ? <p className="text-sm text-critical">{err(name)}</p> : null}
          </Field>
        ))}
        <Field label="Inspeção de referência" htmlFor="m-inspectionId">
          <select
            id="m-inspectionId"
            name="inspectionId"
            defaultValue={v('inspectionId')}
            className={inputClass}
          >
            <option value="">Nenhuma</option>
            {Object.entries(inspections).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </Field>
      </div>

      <fieldset className="space-y-3">
        <legend className="text-sm font-medium text-fg">Itens medidos</legend>
        <p className="text-sm text-fg-muted">
          Preencha a quantidade informada dos itens executados no período. Itens sem quantidade
          ficam de fora. Use vírgula ou ponto como separador decimal.
        </p>
        {err('items') ? <p className="text-sm text-critical">{err('items')}</p> : null}
        <ol className="space-y-3">
          {rows.map((r, i) => (
            <li key={r.key} className="rounded-xl border border-line p-4">
              {r.contractItemId ? (
                <p className="mb-3 text-sm font-medium text-fg">
                  {r.itemLabel}
                  {r.balance ? (
                    <span className="block text-xs font-normal text-fg-muted">{r.balance}</span>
                  ) : null}
                </p>
              ) : (
                <div className="mb-3 grid gap-3 sm:grid-cols-[1fr_8rem]">
                  <label className="text-sm">
                    <span className="mb-1 block text-fg-muted">Descrição do item {i + 1}</span>
                    <input
                      className={cell}
                      value={r.description}
                      onChange={(e) => set(i, { description: e.target.value })}
                    />
                  </label>
                  <label className="text-sm">
                    <span className="mb-1 block text-fg-muted">Unidade do item {i + 1}</span>
                    <input
                      className={cell}
                      value={r.unit}
                      onChange={(e) => set(i, { unit: e.target.value })}
                    />
                  </label>
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-3">
                {(
                  [
                    ['reportedQuantity', 'Informada'],
                    ['acceptedQuantity', 'Aceita'],
                    ['rejectedQuantity', 'Recusada'],
                  ] as const
                ).map(([name, label]) => (
                  <label key={name} className="text-sm">
                    <span className="mb-1 block text-fg-muted">
                      {label}
                      <span className="sr-only"> do item {i + 1}</span>
                    </span>
                    <input
                      className={cell}
                      inputMode="decimal"
                      value={r[name]}
                      onChange={(e) => set(i, { [name]: e.target.value })}
                    />
                  </label>
                ))}
              </div>
              <label className="mt-3 block text-sm">
                <span className="mb-1 block text-fg-muted">
                  Observação<span className="sr-only"> do item {i + 1}</span>
                </span>
                <input
                  className={cell}
                  value={r.notes}
                  onChange={(e) => set(i, { notes: e.target.value })}
                />
              </label>
              {!r.contractItemId ? (
                <div className="mt-3 flex justify-end">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
                  >
                    Remover item {i + 1}
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ol>
        <Button type="button" variant="secondary" onClick={addFree}>
          Incluir item fora do contrato
        </Button>
      </fieldset>

      {(
        [
          ['notes', 'Observações'],
          ['pendingIssues', 'Pendências'],
        ] as const
      ).map(([name, label]) => (
        <Field key={name} label={label} htmlFor={`m-${name}`}>
          <textarea
            id={`m-${name}`}
            name={name}
            rows={3}
            defaultValue={v(name)}
            className={inputClass}
          />
        </Field>
      ))}

      <div className="flex justify-end">
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? 'Enviando…' : submitLabel}
        </Button>
      </div>
    </form>
  );
}
