'use client';

import { FormDialog } from '@/components/form-dialog';
import { KitInput, KitTextarea } from '@/components/kit-field';
import type { FormState } from '@/lib/form-state';

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

/** Um passo da glosa: a fundamentação é obrigatória e fica no histórico e na auditoria. */
export function GlosaStepDialog({
  action,
  id,
  step,
  label,
  description,
  primary,
}: {
  action: Action;
  id: string;
  step: string;
  label: string;
  description: string;
  primary?: boolean;
}) {
  return (
    <FormDialog
      action={action}
      title={label}
      description={description}
      triggerLabel={label}
      triggerVariant={primary ? 'primary' : step === 'cancelar' ? 'ghost' : 'secondary'}
      submitLabel="Confirmar"
      hidden={{ id, action: step }}
    >
      {(kit) => (
        <>
          {step === 'reverter' ? (
            <KitInput
              kit={kit}
              name="reversalAmount"
              label="Valor revertido (R$)"
              hint="Em branco, reverte o valor total da glosa."
            />
          ) : null}
          <KitTextarea
            kit={kit}
            name="notes"
            label={step === 'contestar' ? 'Contestação da contratada' : 'Fundamentação'}
            required
            hint="Mínimo de 10 caracteres."
          />
        </>
      )}
    </FormDialog>
  );
}
