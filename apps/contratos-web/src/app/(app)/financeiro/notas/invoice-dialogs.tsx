'use client';

import { FormDialog } from '@/components/form-dialog';
import { KitInput, KitSelect, KitTextarea } from '@/components/kit-field';
import type { FormState } from '@/lib/form-state';

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

/** Registro na conferência sem mudar a situação (conferência, inconsistência, observação). */
export function ReviewDialog({ action, id }: { action: Action; id: string }) {
  return (
    <FormDialog
      action={action}
      title="Registrar na conferência"
      triggerLabel="Registrar conferência"
      submitLabel="Registrar"
      hidden={{ id }}
    >
      {(kit) => (
        <>
          <KitSelect
            kit={kit}
            name="kind"
            label="Tipo"
            required
            initial="conferencia"
            options={{
              conferencia: 'Conferência',
              inconsistencia: 'Inconsistência encontrada',
              encaminhamento: 'Encaminhamento',
              observacao: 'Observação',
            }}
          />
          <KitTextarea kit={kit} name="notes" label="Descrição" required />
        </>
      )}
    </FormDialog>
  );
}

/** Atesto do gestor ou fiscal designado; quem registrou a nota não atesta. */
export function AttestDialog({
  action,
  id,
  hasMeasurements,
  suggested,
}: {
  action: Action;
  id: string;
  hasMeasurements: boolean;
  suggested: string;
}) {
  return (
    <FormDialog
      action={action}
      title="Atestar ou devolver a nota"
      description={
        hasMeasurements
          ? 'O valor atestado é a soma das medições cobradas pela nota.'
          : 'Informe o valor atestado (o que foi efetivamente entregue ou prestado).'
      }
      triggerLabel="Atestar ou devolver"
      triggerVariant="primary"
      submitLabel="Confirmar"
      hidden={{ id }}
    >
      {(kit) => (
        <>
          <KitSelect
            kit={kit}
            name="decision"
            label="Decisão"
            required
            initial="atestar"
            options={{ atestar: 'Atestar', devolver: 'Devolver ao financeiro' }}
          />
          {hasMeasurements ? null : (
            <KitInput
              kit={kit}
              name="attestedAmount"
              label="Valor atestado (R$)"
              initial={suggested}
              hint="Deixe em branco ao devolver."
            />
          )}
          <KitTextarea kit={kit} name="opinion" label="Manifestação" required />
        </>
      )}
    </FormDialog>
  );
}
