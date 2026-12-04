'use client';

import { Button, type ButtonVariant } from '@nexmind/ui';
import { type ReactNode, useActionState } from 'react';
import { FormMessage } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';

/**
 * Formulário simples ligado a uma ação de servidor, com campos montados no servidor. Os erros por
 * campo aparecem numa lista acima do botão (os campos não guardam o valor digitado após erro).
 */
export function ActionForm({
  action,
  hidden = {},
  submitLabel,
  variant = 'primary',
  children,
  className,
}: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
  hidden?: Record<string, string>;
  submitLabel: string;
  variant?: ButtonVariant;
  children?: ReactNode;
  className?: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const errors = Object.entries(state.fieldErrors ?? {});
  return (
    <form action={formAction} className={className ?? 'space-y-4'} noValidate>
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <FormMessage message={state.message} />
      {errors.length ? (
        <ul role="alert" className="list-disc pl-5 text-sm text-critical-fg">
          {errors.map(([k, m]) => (
            <li key={k}>{m}</li>
          ))}
        </ul>
      ) : null}
      {children}
      <div className="flex justify-end">
        <Button type="submit" variant={variant} disabled={pending}>
          {pending ? 'Enviando…' : submitLabel}
        </Button>
      </div>
    </form>
  );
}
