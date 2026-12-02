'use client';

import { Button, type ButtonVariant, Dialog } from '@nexmind/ui';
import { Textarea } from '@nexmind/ui/next';
import { useActionState, useId } from 'react';
import { FormField, FormMessage, invalid } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';

/** Botão que abre um diálogo pedindo o motivo (ou só a confirmação) antes da ação. */
export function ReasonAction({
  action,
  fields,
  label,
  title,
  description,
  confirmLabel,
  variant = 'secondary',
  needsReason = true,
}: {
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  fields: Record<string, string>;
  label: string;
  title: string;
  description: string;
  confirmLabel: string;
  variant?: ButtonVariant;
  needsReason?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  // id próprio: a página pode ter outro campo "reason" (ex.: formulário de edição)
  const reasonId = `reason-${useId()}`;
  const err = state.fieldErrors?.reason;
  return (
    <Dialog
      title={title}
      description={description}
      trigger={
        <Button type="button" variant={variant}>
          {label}
        </Button>
      }
    >
      <form action={formAction} className="mt-4 space-y-4">
        {Object.entries(fields).map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={v} />
        ))}
        <FormMessage message={state.fieldErrors?.reason ? undefined : state.message} />
        {needsReason ? (
          <FormField
            label="Motivo"
            name={reasonId}
            required
            error={err}
            hint="Mínimo de 10 caracteres. Fica registrado na auditoria."
          >
            <Textarea
              id={reasonId}
              name="reason"
              defaultValue={state.values?.reason ?? ''}
              {...invalid(reasonId, err)}
            />
          </FormField>
        ) : null}
        <div className="flex justify-end">
          <Button
            type="submit"
            variant={variant === 'danger' ? 'danger' : 'primary'}
            disabled={pending}
          >
            {pending ? 'Enviando…' : confirmLabel}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
