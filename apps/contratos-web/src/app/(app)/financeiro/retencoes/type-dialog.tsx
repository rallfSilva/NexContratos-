'use client';

import { WITHHOLDING_TAXES } from '@nexmind/contracts';
import { FormDialog } from '@/components/form-dialog';
import { KitInput, KitSelect, KitTextarea } from '@/components/kit-field';
import type { FormState } from '@/lib/form-state';

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

export function WithholdingTypeDialog({ action }: { action: Action }) {
  return (
    <FormDialog
      action={action}
      title="Novo tipo de retenção"
      description="Para retenções que o órgão aplica além das já cadastradas (por exemplo, ISS de outro município)."
      triggerLabel="Novo tipo"
      triggerVariant="primary"
      submitLabel="Cadastrar"
    >
      {(kit) => (
        <>
          <KitInput kit={kit} name="name" label="Nome" required />
          <KitInput
            kit={kit}
            name="code"
            label="Código"
            required
            hint="Letras minúsculas, números e sublinhado (ex.: iss_boa_vista)."
          />
          <KitSelect
            kit={kit}
            name="tax"
            label="Tributo"
            required
            initial="iss"
            options={WITHHOLDING_TAXES}
          />
          <KitTextarea kit={kit} name="description" label="Descrição" />
        </>
      )}
    </FormDialog>
  );
}
