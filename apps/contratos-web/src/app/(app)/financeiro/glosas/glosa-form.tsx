'use client';

import { Button, Field, inputClass } from '@nexmind/ui';
import { useActionState, useState } from 'react';
import { FormMessage } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

/** Proposta de glosa: o que é glosado, quanto e por quê. */
export function GlosaForm({
  action,
  contractId,
  targets,
  items,
  initial,
}: {
  action: Action;
  contractId: string;
  /** `medicao:<id>` ou `nota:<id>` → rótulo. */
  targets: Record<string, string>;
  items: Record<string, string>;
  initial: Record<string, string>;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const [key] = useState(() => crypto.randomUUID());
  const v = (name: string) => state.values?.[name] ?? initial[name] ?? '';
  const err = (name: string) => state.fieldErrors?.[name];
  const error = (name: string) =>
    err(name) ? (
      <p id={`g-${name}-erro`} className="text-sm text-critical" role="alert">
        {err(name)}
      </p>
    ) : null;
  return (
    <form action={formAction} className="space-y-5 p-5" noValidate>
      <input type="hidden" name="contractId" value={contractId} />
      <input type="hidden" name="idempotencyKey" value={key} />
      <FormMessage message={state.message} />
      <Field label="Medição ou nota glosada *" htmlFor="g-target">
        <select id="g-target" name="target" defaultValue={v('target')} className={inputClass}>
          {Object.entries(targets).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        {error('target')}
      </Field>
      <Field label="Item do contrato" htmlFor="g-contractItemId">
        <select
          id="g-contractItemId"
          name="contractItemId"
          defaultValue={v('contractItemId')}
          className={inputClass}
        >
          <option value="">Não se aplica a um item específico</option>
          {Object.entries(items).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Valor da glosa (R$) *" htmlFor="g-amount" hint="Ex.: 1.250,00">
        <input
          id="g-amount"
          name="amount"
          inputMode="decimal"
          defaultValue={v('amount')}
          aria-invalid={err('amount') ? true : undefined}
          aria-describedby={err('amount') ? 'g-amount-erro' : undefined}
          className={inputClass}
        />
        {error('amount')}
      </Field>
      <Field
        label="Motivo *"
        htmlFor="g-reason"
        hint="O que foi descumprido. Mínimo de 10 caracteres."
      >
        <textarea
          id="g-reason"
          name="reason"
          rows={4}
          defaultValue={v('reason')}
          aria-invalid={err('reason') ? true : undefined}
          aria-describedby={err('reason') ? 'g-reason-erro' : undefined}
          className={inputClass}
        />
        {error('reason')}
      </Field>
      <Field
        label="Fundamento contratual ou legal"
        htmlFor="g-legalBasis"
        hint="Ex.: cláusula 8.2 do contrato; IMR item 3"
      >
        <input
          id="g-legalBasis"
          name="legalBasis"
          defaultValue={v('legalBasis')}
          className={inputClass}
        />
      </Field>
      <div className="flex justify-end">
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? 'Enviando…' : 'Propor glosa'}
        </Button>
      </div>
    </form>
  );
}
