'use client';

import { Button, Field, inputClass } from '@nexmind/ui';
import { useActionState } from 'react';
import { FormMessage } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';

/** Envio do brasão: PNG ou JPEG de até 1 MB, com motivo para a auditoria. */
export function CoatOfArmsForm({
  action,
}: {
  action: (prev: FormState, fd: FormData) => Promise<FormState>;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const err = (k: string) => state.fieldErrors?.[k];
  return (
    <form action={formAction} className="grid gap-3" noValidate>
      <FormMessage message={state.message} />
      <Field label="Imagem do brasão" htmlFor="brasao-arquivo" hint="PNG ou JPEG, até 1 MB.">
        <input
          id="brasao-arquivo"
          name="arquivo"
          type="file"
          accept="image/png,image/jpeg"
          aria-invalid={err('arquivo') ? true : undefined}
          className={inputClass}
        />
        {err('arquivo') ? <p className="text-sm text-critical">{err('arquivo')}</p> : null}
      </Field>
      <Field label="Motivo" htmlFor="brasao-motivo" hint="Mínimo de 10 caracteres.">
        <input
          id="brasao-motivo"
          name="reason"
          defaultValue={state.values?.reason ?? ''}
          aria-invalid={err('reason') ? true : undefined}
          className={inputClass}
        />
        {err('reason') ? <p className="text-sm text-critical">{err('reason')}</p> : null}
      </Field>
      <div>
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? 'Enviando…' : 'Enviar brasão'}
        </Button>
      </div>
    </form>
  );
}
