'use client';

import { Button, Dialog } from '@nexmind/ui';
import { Textarea } from '@nexmind/ui/next';
import { useActionState, useId } from 'react';
import { FormField, FormMessage, invalid } from '@/components/form-bits';
import type { FormState } from '@/lib/form-state';
import { GrantFields } from '../grant-fields';
import type { AccessOptions } from '../options';

/** Atribui mais um perfil ao servidor, com alcance, validade e motivo. */
export function GrantDialog({
  action,
  membershipId,
  options,
}: {
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  membershipId: string;
  options: Pick<AccessOptions, 'roles' | 'scopes'>;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  // id próprio: a página pode ter outro campo "reason" (ex.: formulário de edição)
  const reasonId = `reason-${useId()}`;
  const err = (k: string) => state.fieldErrors?.[k];
  return (
    <Dialog
      title="Atribuir perfil"
      description="O perfil passa a valer no alcance escolhido. A atribuição fica registrada na auditoria."
      trigger={
        <Button type="button" variant="secondary">
          Atribuir perfil
        </Button>
      }
    >
      <form action={formAction} className="space-y-4" noValidate>
        <input type="hidden" name="id" value={membershipId} />
        <FormMessage message={state.message} />
        <GrantFields
          options={options}
          errors={state.fieldErrors ?? {}}
          values={state.values ?? {}}
        />
        <FormField
          label="Motivo"
          name={reasonId}
          required
          error={err('reason')}
          hint="Mínimo de 10 caracteres."
        >
          <Textarea
            id={reasonId}
            name="reason"
            defaultValue={state.values?.reason ?? ''}
            {...invalid(reasonId, err('reason'))}
          />
        </FormField>
        <div className="flex justify-end">
          <Button type="submit" disabled={pending}>
            {pending ? 'Atribuindo…' : 'Atribuir'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
