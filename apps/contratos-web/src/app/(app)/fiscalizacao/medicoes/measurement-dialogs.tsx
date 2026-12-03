'use client';

import { FormDialog } from '@/components/form-dialog';
import { KitSelect, KitTextarea } from '@/components/kit-field';
import type { FormState } from '@/lib/form-state';

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

export function RegisterMeasurementDialog({ action, id }: { action: Action; id: string }) {
  return (
    <FormDialog
      action={action}
      title="Registrar a medição"
      description="Depois de registrada, a medição vai para o ateste do gestor e não pode ser editada, a não ser que volte devolvida."
      triggerLabel="Registrar"
      triggerVariant="primary"
      submitLabel="Registrar"
      hidden={{ id, op: 'register' }}
    >
      {(kit) => (
        <KitTextarea
          kit={kit}
          name="technicalOpinion"
          label="Manifestação técnica"
          required
          hint="O que foi verificado e por que as quantidades foram aceitas ou recusadas."
        />
      )}
    </FormDialog>
  );
}

export function DecideMeasurementDialog({ action, id }: { action: Action; id: string }) {
  return (
    <FormDialog
      action={action}
      title="Atestar ou devolver"
      description="Quem registrou a medição não pode atestá-la."
      triggerLabel="Atestar ou devolver"
      triggerVariant="primary"
      submitLabel="Confirmar"
      hidden={{ id, op: 'decision' }}
    >
      {(kit) => (
        <>
          <KitSelect
            kit={kit}
            name="decision"
            label="Decisão"
            required
            initial="atestar"
            options={{ atestar: 'Atestar', devolver: 'Devolver para correção' }}
          />
          <KitTextarea kit={kit} name="opinion" label="Manifestação do gestor" required />
        </>
      )}
    </FormDialog>
  );
}
