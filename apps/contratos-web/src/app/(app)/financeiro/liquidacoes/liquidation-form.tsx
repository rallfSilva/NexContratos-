'use client';

import type { WithholdingType } from '@nexmind/contracts';
import { Button, Field, inputClass } from '@nexmind/ui';
import { useActionState, useState } from 'react';
import { FileField } from '@/components/file-field';
import { FormMessage } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';
import { WithholdingEditor } from '../withholding-editor';

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

/** Liquidação da nota atestada: empenho, documento, valores e retenções na fonte. */
export function LiquidationForm({
  action,
  invoiceId,
  contractId,
  commitments,
  types,
  initial,
}: {
  action: Action;
  invoiceId: string;
  contractId: string;
  commitments: Record<string, string>;
  types: WithholdingType[];
  initial: Record<string, string>;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const [key] = useState(() => crypto.randomUUID());
  const v = (name: string) => state.values?.[name] ?? initial[name] ?? '';
  const err = (name: string) => state.fieldErrors?.[name];
  const input = (
    name: string,
    label: string,
    opts: { type?: string; decimal?: boolean; hint?: string } = {},
  ) => (
    <Field
      key={name}
      label={label}
      htmlFor={`l-${name}`}
      {...(opts.hint ? { hint: opts.hint } : {})}
    >
      <input
        id={`l-${name}`}
        name={name}
        type={opts.type ?? 'text'}
        {...(opts.decimal ? { inputMode: 'decimal' as const } : {})}
        defaultValue={v(name)}
        aria-invalid={err(name) ? true : undefined}
        aria-describedby={err(name) ? `l-${name}-erro` : undefined}
        className={inputClass}
      />
      {err(name) ? (
        <p id={`l-${name}-erro`} className="text-sm text-critical" role="alert">
          {err(name)}
        </p>
      ) : null}
    </Field>
  );
  return (
    <form action={formAction} className="space-y-5 p-5" noValidate>
      <input type="hidden" name="invoiceId" value={invoiceId} />
      <input type="hidden" name="contractId" value={contractId} />
      <input type="hidden" name="idempotencyKey" value={key} />
      <FormMessage message={state.message} />
      <Field
        label="Empenho *"
        htmlFor="l-commitmentId"
        hint="Empenhos do contrato com saldo disponível."
      >
        <select
          id="l-commitmentId"
          name="commitmentId"
          defaultValue={v('commitmentId')}
          aria-invalid={err('commitmentId') ? true : undefined}
          className={inputClass}
        >
          {Object.entries(commitments).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
        {err('commitmentId') ? (
          <p className="text-sm text-critical">{err('commitmentId')}</p>
        ) : null}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        {input('documentNumber', 'Documento de liquidação *', {
          hint: 'Número no sistema contábil',
        })}
        {input('liquidatedOn', 'Data da liquidação *', { type: 'date' })}
        {input('grossAmount', 'Valor liquidado (R$) *', { decimal: true })}
        {input('deductionsAmount', 'Deduções (R$)', {
          decimal: true,
          hint: 'Descontos e glosas abatidos na liquidação',
        })}
      </div>
      <WithholdingEditor
        types={types}
        defaultBase={initial.grossAmount ?? ''}
        error={err('withholdings')}
      />
      <FileField
        id="l-arquivo"
        label="Comprovante da liquidação (PDF, PNG ou JPEG até 10 MB)"
        error={err('arquivo')}
      />
      <Field label="Observações" htmlFor="l-notes">
        <textarea
          id="l-notes"
          name="notes"
          rows={3}
          defaultValue={v('notes')}
          className={inputClass}
        />
      </Field>
      <div className="flex justify-end">
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? 'Enviando…' : 'Registrar liquidação'}
        </Button>
      </div>
    </form>
  );
}
