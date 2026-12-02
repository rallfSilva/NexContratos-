'use client';

import { Button, type ButtonVariant, Dialog } from '@nexmind/ui';
import { type ReactNode, useActionState, useId } from 'react';
import { FormMessage } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';

/** Helpers que os campos do diálogo recebem: valor anterior, erro e id único por campo. */
export interface DialogFieldKit {
  state: FormState;
  /** Valor digitado (após erro) ou o inicial. */
  v: (name: string, initial?: string | null) => string;
  err: (name: string) => string | undefined;
  /** id único na página (o mesmo formulário pode aparecer em vários diálogos). */
  id: (name: string) => string;
}

/** Botão que abre um diálogo com formulário ligado a uma ação de servidor. */
export function FormDialog({
  action,
  title,
  description,
  triggerLabel,
  triggerVariant = 'secondary',
  submitLabel,
  hidden = {},
  children,
}: {
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  title: string;
  description?: string;
  triggerLabel: string;
  triggerVariant?: ButtonVariant;
  submitLabel: string;
  hidden?: Record<string, string>;
  children: (kit: DialogFieldKit) => ReactNode;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const uid = useId();
  const kit: DialogFieldKit = {
    state,
    v: (name, initial) => state.values?.[name] ?? initial ?? '',
    err: (name) => state.fieldErrors?.[name],
    id: (name) => `${uid}-${name}`,
  };
  return (
    <Dialog
      title={title}
      {...(description ? { description } : {})}
      trigger={
        <Button type="button" variant={triggerVariant}>
          {triggerLabel}
        </Button>
      }
    >
      <form action={formAction} className="max-h-[70vh] space-y-4 overflow-y-auto pr-1" noValidate>
        {Object.entries(hidden).map(([k, val]) => (
          <input key={k} type="hidden" name={k} value={val} />
        ))}
        <FormMessage message={state.message} />
        {children(kit)}
        <div className="flex justify-end">
          <Button
            type="submit"
            variant={triggerVariant === 'danger' ? 'danger' : 'primary'}
            disabled={pending}
          >
            {pending ? 'Enviando…' : submitLabel}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
