'use client';

import { COMMITMENT_KINDS, RP_STATUSES } from '@nexmind/contracts';
import { Button, Field, inputClass } from '@nexmind/ui';
import { useActionState, useState } from 'react';
import { FormMessage } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

export interface CommitmentItemRow {
  contractItemId: string;
  label: string;
  amount: string;
}

const TEXT_FIELDS = [
  ['processNumber', 'Processo'],
  ['budgetUnit', 'Unidade orçamentária'],
  ['programWork', 'Programa de trabalho'],
  ['expenseNature', 'Natureza da despesa', 'Ex.: 3.3.90.39 ou 3.3.90.39.01'],
  ['fundingSource', 'Fonte de recursos'],
  ['allocationCode', 'Dotação'],
] as const;

/**
 * Empenho: dados do documento emitido no sistema contábil. Na criação, o valor inicial e a
 * distribuição opcional por item; na edição, restos a pagar e motivo (o valor muda só por
 * movimento).
 */
export function CommitmentForm({
  action,
  hidden,
  initial,
  rows: initialRows,
  mode,
  submitLabel,
}: {
  action: Action;
  hidden: Record<string, string>;
  initial: Record<string, string>;
  rows?: CommitmentItemRow[];
  mode: 'create' | 'edit';
  submitLabel: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const [key] = useState(() => (mode === 'create' ? crypto.randomUUID() : ''));
  const [rows, setRows] = useState(initialRows ?? []);
  const [rp, setRp] = useState(state.values?.rpStatus ?? initial.rpStatus ?? 'nao_inscrito');
  const v = (name: string) => state.values?.[name] ?? initial[name] ?? '';
  const err = (name: string) => state.fieldErrors?.[name];
  const input = (name: string, label: string, opts: { type?: string; hint?: string } = {}) => (
    <Field
      key={name}
      label={label}
      htmlFor={`c-${name}`}
      {...(opts.hint ? { hint: opts.hint } : {})}
    >
      <input
        id={`c-${name}`}
        name={name}
        type={opts.type ?? 'text'}
        {...(opts.type === 'money' ? { type: 'text', inputMode: 'decimal' as const } : {})}
        defaultValue={v(name)}
        aria-invalid={err(name) ? true : undefined}
        aria-describedby={err(name) ? `c-${name}-erro` : undefined}
        className={inputClass}
      />
      {err(name) ? (
        <p id={`c-${name}-erro`} className="text-sm text-critical" role="alert">
          {err(name)}
        </p>
      ) : null}
    </Field>
  );

  return (
    <form action={formAction} className="space-y-5 p-5" noValidate>
      {Object.entries(hidden).map(([k, val]) => (
        <input key={k} type="hidden" name={k} value={val} />
      ))}
      {key ? <input type="hidden" name="idempotencyKey" value={key} /> : null}
      {mode === 'create' ? (
        <input
          type="hidden"
          name="items"
          value={JSON.stringify(
            rows.map((r) => ({ contractItemId: r.contractItemId, amount: r.amount })),
          )}
        />
      ) : null}
      <FormMessage message={state.message} />

      <div className="grid gap-4 sm:grid-cols-3">
        {input('number', 'Número do empenho *')}
        {input('issuedOn', 'Data de emissão *', { type: 'date' })}
        <Field label="Espécie *" htmlFor="c-kind">
          <select
            id="c-kind"
            name="kind"
            defaultValue={v('kind') || 'ordinario'}
            className={inputClass}
          >
            {Object.entries(COMMITMENT_KINDS).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        {mode === 'create' ? (
          <>
            {input('initialAmount', 'Valor inicial (R$) *', {
              type: 'money',
              hint: 'Ex.: 12.500,00',
            })}
            {input('documentNumber', 'Documento do sistema contábil')}
          </>
        ) : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        {TEXT_FIELDS.map(([name, label, hint]) => input(name, label, hint ? { hint } : {}))}
      </div>

      {mode === 'edit' ? (
        <fieldset className="grid gap-4 sm:grid-cols-3">
          <legend className="mb-2 text-sm font-medium text-fg">Restos a pagar</legend>
          <Field label="Situação" htmlFor="c-rpStatus">
            <select
              id="c-rpStatus"
              name="rpStatus"
              value={rp}
              onChange={(e) => setRp(e.target.value)}
              className={inputClass}
            >
              {Object.entries(RP_STATUSES).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          </Field>
          {rp !== 'nao_inscrito' ? (
            <>
              {input('rpInscribedOn', 'Data da inscrição *', { type: 'date' })}
              {input('rpDocument', 'Documento da inscrição')}
            </>
          ) : null}
        </fieldset>
      ) : null}

      <Field label="Descrição" htmlFor="c-description">
        <textarea
          id="c-description"
          name="description"
          rows={3}
          defaultValue={v('description')}
          className={inputClass}
        />
      </Field>

      {mode === 'create' && rows.length > 0 ? (
        <fieldset className="space-y-3">
          <legend className="text-sm font-medium text-fg">Distribuição por item (opcional)</legend>
          <p className="text-sm text-fg-muted">
            Informe quanto do empenho cobre cada item do contrato. Itens sem valor ficam de fora.
          </p>
          {err('items') ? <p className="text-sm text-critical">{err('items')}</p> : null}
          <ul className="space-y-2">
            {rows.map((r, i) => (
              <li
                key={r.contractItemId}
                className="grid items-center gap-2 sm:grid-cols-[1fr_12rem]"
              >
                <label htmlFor={`ci-${i}`} className="text-sm text-fg">
                  {r.label}
                </label>
                <input
                  id={`ci-${i}`}
                  inputMode="decimal"
                  className={inputClass}
                  value={r.amount}
                  onChange={(e) =>
                    setRows((rs) =>
                      rs.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)),
                    )
                  }
                />
              </li>
            ))}
          </ul>
        </fieldset>
      ) : null}

      {mode === 'edit' ? (
        <Field
          label="Motivo da alteração *"
          htmlFor="c-reason"
          hint="Mínimo de 10 caracteres. Fica registrado na auditoria."
        >
          <textarea
            id="c-reason"
            name="reason"
            rows={2}
            defaultValue={v('reason')}
            aria-invalid={err('reason') ? true : undefined}
            className={inputClass}
          />
          {err('reason') ? <p className="text-sm text-critical">{err('reason')}</p> : null}
        </Field>
      ) : null}

      <div className="flex justify-end">
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? 'Enviando…' : submitLabel}
        </Button>
      </div>
    </form>
  );
}
